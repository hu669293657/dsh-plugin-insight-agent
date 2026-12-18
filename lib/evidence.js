// Evidence Manager：证据编号、来源记录、去重与交叉验证。
// 证据来源类型（origin）严格区分：
//   file            文件或日志中的直接证据（必须带来源文件与位置）
//   tool            工具/脚本的确定性计算结果
//   user_statement  用户陈述（未经日志验证，只能作为线索）
//   agent_inference 子 Agent 的推断（需与其他证据交叉验证）
import { nowIso, redact, shortHash, toArray, toStr, truncate } from './util.js'

const ORIGINS = new Set(['file', 'tool', 'user_statement', 'agent_inference'])
const CONFIDENCE = new Set(['high', 'medium', 'low'])

export function normalizeEvidence(raw, { defaultOrigin = 'agent_inference' } = {}) {
  const origin = ORIGINS.has(raw?.origin) ? raw.origin : defaultOrigin
  let confidence = CONFIDENCE.has(raw?.confidence) ? raw.confidence : 'medium'
  const source = raw?.source ?? {}
  const file = toStr(source.file ?? raw?.file)
  const location = toStr(source.location ?? raw?.location)
  // 规则：用户陈述不能标为高可信；缺少来源文件的“文件证据”降级为推断。
  let originAdjusted = origin
  const notes = []
  if (origin === 'user_statement' && confidence === 'high') {
    confidence = 'medium'
    notes.push('用户陈述未经日志验证，可信度上限为 medium')
  }
  if (origin === 'file' && !file) {
    originAdjusted = 'agent_inference'
    notes.push('缺少来源文件，已降级为 Agent 推断')
  }
  const metric = raw?.metric && typeof raw.metric === 'object' ? { name: toStr(raw.metric.name), value: raw.metric.value, unit: toStr(raw.metric.unit) } : undefined
  const entry = {
    origin: originAdjusted,
    source: {
      file: file || undefined,
      location: location || undefined,
      skill: toStr(source.skill ?? raw?.skill) || undefined,
      agentId: toStr(source.agentId ?? raw?.agent_id) || undefined,
      agentName: toStr(source.agentName ?? raw?.agent_name) || undefined,
      taskId: toStr(source.taskId ?? raw?.task_id) || undefined,
    },
    summary: truncate(redact(toStr(raw?.summary, '(无摘要)')), 600),
    excerpt: raw?.excerpt ? truncate(redact(toStr(raw.excerpt)), 1200) : undefined,
    metric: metric && metric.name ? metric : undefined,
    supports: toArray(raw?.supports).map(s => toStr(s)).filter(Boolean),
    refutes: toArray(raw?.refutes).map(s => toStr(s)).filter(Boolean),
    confidence,
    capturedAt: toStr(raw?.capturedAt) || undefined,
    analyzedAt: toStr(raw?.analyzedAt) || nowIso(),
    notes: notes.length ? notes : undefined,
  }
  entry.digest = shortHash(`${entry.origin}|${entry.source.file ?? ''}|${entry.source.location ?? ''}|${entry.summary}|${entry.metric ? `${entry.metric.name}=${entry.metric.value}` : ''}`, 16)
  return entry
}

export class EvidenceManager {
  constructor(store, caseId) {
    this.store = store
    this.caseId = caseId
    this.data = null
  }

  async load() {
    this.data = await this.store.loadEvidence(this.caseId)
    return this
  }

  list() {
    return this.data?.items ?? []
  }

  get(id) {
    return this.list().find(e => e.id === id)
  }

  /** 新增证据；重复证据返回已有编号。 */
  add(raw) {
    const entry = normalizeEvidence(raw)
    const existing = this.data.items.find(e => e.digest === entry.digest)
    if (existing) {
      // 合并支持/反对的假设与来源信息
      for (const h of entry.supports) if (!existing.supports.includes(h)) existing.supports.push(h)
      for (const h of entry.refutes) if (!existing.refutes.includes(h)) existing.refutes.push(h)
      return { id: existing.id, deduped: true, entry: existing }
    }
    const id = `E${String(this.data.nextSeq).padStart(3, '0')}`
    this.data.nextSeq++
    const record = { id, ...entry }
    this.data.items.push(record)
    return { id, deduped: false, entry: record }
  }

  /** 批量新增；defaults（如来源 Skill / 子 Agent / 任务）会与每条证据自带的来源合并，而不是被覆盖。 */
  addMany(list, defaults = {}) {
    return toArray(list).map(raw => this.add({ ...defaults, ...raw, source: { ...(defaults.source ?? {}), ...(raw?.source ?? {}) } }))
  }

  async save() {
    await this.store.saveEvidence(this.caseId, this.data)
  }

  /** 同一假设同时存在支持与反对证据 → 矛盾候选。 */
  conflicts() {
    const byHypothesis = new Map()
    for (const e of this.list()) {
      for (const h of e.supports) {
        const cur = byHypothesis.get(h) ?? { supports: [], refutes: [] }
        cur.supports.push(e.id)
        byHypothesis.set(h, cur)
      }
      for (const h of e.refutes) {
        const cur = byHypothesis.get(h) ?? { supports: [], refutes: [] }
        cur.refutes.push(e.id)
        byHypothesis.set(h, cur)
      }
    }
    return [...byHypothesis.entries()]
      .filter(([, v]) => v.supports.length && v.refutes.length)
      .map(([hypothesis, v]) => ({ hypothesis, supporting: v.supports, refuting: v.refutes }))
  }

  /** 可用于“已确认”结论的证据（直接文件证据或工具计算结果）。 */
  verifiable() {
    return this.list().filter(e => e.origin === 'file' || e.origin === 'tool')
  }

  toPromptText({ limit = 60 } = {}) {
    const items = this.list().slice(-limit)
    if (!items.length) return '(暂无证据)'
    return items
      .map(e => {
        const src = [e.source.file, e.source.location].filter(Boolean).join(':')
        const meta = [e.origin, `可信度 ${e.confidence}`, e.source.skill, e.source.agentName].filter(Boolean).join(' | ')
        const links = [...e.supports.map(h => `支持 ${h}`), ...e.refutes.map(h => `反对 ${h}`)].join('，')
        const metric = e.metric ? ` [${e.metric.name}=${e.metric.value}${e.metric.unit ? ' ' + e.metric.unit : ''}]` : ''
        return `${e.id} (${meta}) ${e.summary}${metric}${src ? ` @ ${src}` : ''}${links ? ` {${links}}` : ''}`
      })
      .join('\n')
  }
}
