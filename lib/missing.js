// Missing Data Manager：缺失数据识别、合并去重、状态跟踪与“追问前检查”。
// 原则：最小必要数据；每轮优先索要 1~3 项最有价值的数据；用户明确表示无法提供的数据不再重复索要。
import { nowIso, toArray, toStr } from './util.js'

const PRIORITIES = ['P0', 'P1', 'P2']
const STATUSES = new Set(['requested', 'provided', 'unavailable', 'skipped', 'superseded'])

export function normalizeKey(name) {
  return toStr(name)
    .toLowerCase()
    .replace(/[\s_\-—–·.,;:!?()（）【】\[\]{}"'“”‘’、/\\|+&]+/g, '')
    .slice(0, 80)
}

/** 名称相似度（二元组 Jaccard；公共前缀占比很高时直接视为相似）。用于识别“同一份数据的不同说法”。 */
export function keySimilarity(a, b) {
  if (!a || !b) return 0
  if (a === b) return 1
  const min = Math.min(a.length, b.length)
  if (min < 6) return 0
  let prefix = 0
  while (prefix < min && a[prefix] === b[prefix]) prefix++
  if (prefix / min >= 0.7) return 0.9
  const grams = s => {
    const out = new Set()
    for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2))
    return out
  }
  const A = grams(a)
  const B = grams(b)
  let inter = 0
  for (const g of A) if (B.has(g)) inter++
  return inter / (A.size + B.size - inter)
}

/** 名称中的区分标记（集群 A/B、节点号、正常/异常/基线……）。同形态但区分标记不同的请求不是同一份数据。 */
export function discriminators(name) {
  const text = toStr(name)
  const out = []
  for (const m of text.matchAll(/集群\s*([A-Za-z0-9]+)|节点\s*(\d+)|rank\s*(\d+)/gi)) out.push(`id:${(m[1] ?? m[2] ?? m[3]).toLowerCase()}`)
  if (/正常|基线/.test(text)) out.push('baseline')
  if (/异常/.test(text)) out.push('abnormal')
  if (/生产/.test(text)) out.push('prod')
  if (/测试/.test(text)) out.push('test')
  if (/训练/.test(text)) out.push('train')
  if (/推理/.test(text)) out.push('infer')
  if (/两侧|A\/B|双集群/i.test(text)) out.push('both')
  return out.sort().join('|')
}

export class MissingDataManager {
  constructor(store, caseId) {
    this.store = store
    this.caseId = caseId
    this.data = null
  }

  async load() {
    this.data = await this.store.loadMissing(this.caseId)
    return this
  }

  list() {
    return this.data?.items ?? []
  }

  find(nameOrKey) {
    const key = normalizeKey(nameOrKey)
    const items = this.list()
    const exact = items.find(i => i.key === key)
    if (exact) return exact
    if (key.length < 4) return undefined
    const contained = items.find(i => i.key.includes(key) || key.includes(i.key))
    if (contained) return contained
    let best
    let bestScore = 0
    for (const item of items) {
      const score = keySimilarity(key, item.key)
      if (score > bestScore) {
        best = item
        bestScore = score
      }
    }
    return bestScore >= 0.8 ? best : undefined
  }

  /** 登记/合并一条缺失数据请求。同一数据的多来源请求会被合并，而不是重复追问。 */
  request(raw) {
    const name = toStr(raw?.name).trim()
    if (!name) return null
    const key = normalizeKey(raw?.dedupeKey ?? name)
    // 同时接受 camelCase 与 snake_case（路由模型输出使用 snake_case）。
    const incomingKinds = toArray(raw?.dataKinds ?? raw?.data_kinds).map(toStr).filter(Boolean)
    const incomingPatterns = toArray(raw?.namePatterns ?? raw?.name_patterns).map(toStr).filter(Boolean)
    const howToCollect = toStr(raw?.howToCollect ?? raw?.how_to_collect)
    const forSkill = toStr(raw?.forSkill ?? raw?.for_skill) || undefined
    // 同名 / 近似名称（同一份数据的不同说法），或同一数据形态（dataKinds）且面向同一 Skill 的请求，视为同一份数据。
    // 已标记为无法提供/跳过的数据同样参与匹配，确保不会换一种说法重复索要。
    const existing = this.find(key)
      ?? (incomingKinds.length
        ? this.data.items.find(i => ['requested', 'unavailable', 'skipped'].includes(i.status) && (i.forSkill ?? undefined) === forSkill && discriminators(i.name) === discriminators(name) && (i.dataKinds ?? []).some(k => incomingKinds.includes(k)))
        : undefined)
    const priority = PRIORITIES.includes(raw?.priority) ? raw.priority : 'P1'
    const now = nowIso()
    if (existing) {
      if (existing.status === 'unavailable' || existing.status === 'skipped') return existing
      if (existing.status === 'provided') {
        // 之前仅按“数据形态”自动判定为已提供的请求，被再次明确索要时重新打开
        if (existing.autoResolved) {
          existing.status = 'requested'
          existing.resolvedAt = null
          existing.resolutionNote = null
          existing.foundAt = null
          existing.reopenedAt = now
        } else return existing
      }
      const rank = p => PRIORITIES.indexOf(p)
      if (rank(priority) < rank(existing.priority)) existing.priority = priority
      for (const field of ['reason', 'hypothesis']) {
        if (raw?.[field] && !existing[field]) existing[field] = toStr(raw[field])
      }
      if (howToCollect && !existing.howToCollect) existing.howToCollect = howToCollect
      for (const alt of toArray(raw?.alternatives).map(toStr).filter(Boolean).slice(0, 6)) if (!existing.alternatives.includes(alt) && existing.alternatives.length < 6) existing.alternatives.push(alt.slice(0, 200))
      for (const kind of incomingKinds) if (!existing.dataKinds.includes(kind)) existing.dataKinds.push(kind)
      for (const pat of incomingPatterns) if (!existing.namePatterns.includes(pat)) existing.namePatterns.push(pat)
      for (const t of toArray(raw?.requestedBy)) if (!existing.requestedBy.includes(toStr(t))) existing.requestedBy.push(toStr(t))
      existing.updatedAt = now
      return existing
    }
    const item = {
      id: `M${String(this.data.items.length + 1).padStart(3, '0')}`,
      key,
      name,
      priority,
      reason: toStr(raw?.reason),
      hypothesis: toStr(raw?.hypothesis),
      forSkill,
      howToCollect: howToCollect || undefined,
      alternatives: toArray(raw?.alternatives).map(toStr).filter(Boolean).slice(0, 6).map(a => a.slice(0, 200)),
      dataKinds: incomingKinds,
      namePatterns: incomingPatterns,
      requestedBy: toArray(raw?.requestedBy).map(toStr).filter(Boolean),
      status: 'requested',
      requestedAt: now,
      updatedAt: now,
      resolvedAt: null,
      resolutionNote: null,
      foundAt: null,
    }
    this.data.items.push(item)
    return item
  }

  resolve(nameOrKey, status, note, foundAt) {
    const item = this.find(nameOrKey)
    if (!item) return null
    if (!STATUSES.has(status)) throw new Error(`非法状态: ${status}`)
    item.status = status
    item.resolvedAt = nowIso()
    item.updatedAt = item.resolvedAt
    if (note) item.resolutionNote = toStr(note)
    if (foundAt) item.foundAt = toStr(foundAt)
    return item
  }

  isUnavailable(nameOrKey) {
    const item = this.find(nameOrKey)
    return item?.status === 'unavailable' || item?.status === 'skipped'
  }

  pending() {
    return this.list().filter(i => i.status === 'requested').sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.id.localeCompare(b.id))
  }

  top(n = 3) {
    return this.pending().slice(0, n)
  }

  /**
   * 追问前检查：已有数据里是否已经包含该数据。
   * 返回 { found, where?, basis?, match? }。match=kind 表示仅“数据形态”命中（粗粒度），
   * match=pattern 表示按名称/路径命中（更具体）；是否据此判定“已满足”由调用方结合请求语义决定。
   */
  findExistingIn(dataResult, item) {
    const kinds = item.dataKinds ?? []
    const patterns = (item.namePatterns ?? []).map(p => {
      try {
        return new RegExp(p, 'i')
      } catch {
        return null
      }
    }).filter(Boolean)
    for (const dataItem of dataResult?.items ?? []) {
      if (!dataItem.exists) continue
      for (const ds of dataItem.datasets ?? []) {
        const text = `${ds.path} ${(ds.samples ?? []).join(' ')} ${(dataItem.topLevel ?? []).map(t => t.name).join(' ')}`
        for (const re of patterns) if (re.test(text)) return { found: true, where: ds.path, basis: `名称匹配 ${re.source}`, match: 'pattern' }
      }
      const names = `${dataItem.path} ${(dataItem.topLevel ?? []).map(t => t.name).join(' ')} ${(dataItem.largestFiles ?? []).map(f => f.path).join(' ')}`
      for (const re of patterns) if (re.test(names)) return { found: true, where: dataItem.path, basis: `路径匹配 ${re.source}`, match: 'pattern' }
      for (const ds of dataItem.datasets ?? []) {
        // 数据形态命中只接受中高置信度的数据集，避免把低置信度的“带时间戳文本”当成所需日志
        if (kinds.includes(ds.kind) && ds.confidence !== 'low') return { found: true, where: ds.path, basis: `数据集类型 ${ds.kind}`, match: 'kind' }
      }
    }
    return { found: false }
  }

  /** 供界面/对话展示的表格行。 */
  toRows(items = this.top(3)) {
    return items.map(i => ({
      id: i.id,
      name: i.name,
      priority: i.priority,
      reason: i.reason,
      hypothesis: i.hypothesis,
      howToCollect: i.howToCollect,
      alternatives: i.alternatives,
      requestedBy: i.requestedBy,
      status: i.status,
    }))
  }

  async save() {
    await this.store.saveMissing(this.caseId, this.data)
  }
}
