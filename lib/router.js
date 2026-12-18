// Router：用户消息理解（意图解释）与动态 Skill 路由。
// 路由采用「语义理解（模型）+ Skill 元数据 + 输入数据识别 + 规则约束」：
//   - 模型负责语义判断并输出结构化路由结果；
//   - 规则层负责：候选召回（不是最终路由）、非法/禁用/被排除 Skill 的剔除、用户指定 Skill 的优先、
//     适配度上限、重复任务抑制；
//   - 适配程度只使用 high / medium / low。
import { INTERPRETER_SYSTEM, ROUTER_SYSTEM, buildInterpreterUser, buildRouterUser } from './prompts.js'
import { applyUserDirectives, normalizeRoute } from './planner.js'
import { extractPathsFromText, toArray, toStr, uniq } from './util.js'

const PRIMARY = new Set(['new_diagnosis', 'continue', 'provide_data', 'add_fact', 'exclude', 'cannot_provide', 'skip_data', 'rerun', 'view', 'report', 'end', 'unrelated'])

export function validateInterpreter(data) {
  const errors = []
  if (!PRIMARY.has(data?.primary)) errors.push('primary 必须是枚举值之一')
  return errors
}

export function validateRoute(data) {
  const errors = []
  if (!toStr(data?.intent)) errors.push('缺少 intent')
  if (!['dispatch', 'ask_user', 'generic_analysis', 'conclude', 'stop'].includes(data?.next_action)) errors.push('next_action 必须是枚举值之一')
  if (!Array.isArray(data?.selected_skills)) errors.push('selected_skills 必须是数组')
  for (const s of toArray(data?.selected_skills)) {
    if (!toStr(s?.name)) errors.push('selected_skills[].name 缺失')
    else if (!toStr(s?.reason)) errors.push(`selected_skills 中 ${s.name} 缺少 reason`)
  }
  return errors
}

/** 面向召回的轻量分词：英文单词 + 中文二元组。 */
function tokens(text) {
  const out = new Set()
  const lower = String(text ?? '').toLowerCase()
  for (const m of lower.matchAll(/[a-z0-9_.-]{2,}/g)) out.add(m[0])
  const cjk = lower.replace(/[^\u4e00-\u9fff]/g, '')
  for (let i = 0; i + 1 < cjk.length; i++) out.add(cjk.slice(i, i + 2))
  return out
}

/**
 * 候选召回（第二阶段筛选）：在全部可路由 Skill 中选出与问题/数据最相关的若干个，
 * 只用于控制提示词规模；最终选择由模型在候选中做出。
 */
export function shortlist(registry, { text, dataKinds = [], limit = 24 }) {
  const routable = registry.routable()
  if (routable.length <= limit) return { names: routable.map(e => e.name), recalled: routable.length, total: routable.length }
  const query = tokens(`${text} ${dataKinds.join(' ')}`)
  const scored = routable.map(entry => {
    const inf = entry.inferred ?? {}
    const doc = tokens([
      entry.name,
      entry.declared?.description ?? '',
      (inf.triggers ?? []).map(t => t.text).join(' '),
      (inf.inputTypes ?? []).map(t => t.type).join(' '),
      (inf.relatedSkills ?? []).map(r => r.name).join(' '),
    ].join(' '))
    let score = 0
    for (const t of query) if (doc.has(t)) score += t.length >= 4 ? 2 : 1
    for (const kind of dataKinds) if ((inf.inputTypes ?? []).some(t => t.type === kind)) score += 3
    if (String(text).includes(entry.name)) score += 50
    return { entry, score }
  })
  scored.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
  const picked = scored.filter(s => s.score > 0).slice(0, limit).map(s => s.entry)
  const names = uniq([...picked.map(e => e.name), ...scored.filter(s => String(text).includes(s.entry.name)).map(s => s.entry.name)])
  return { names: names.slice(0, limit), recalled: names.length, total: routable.length }
}

export class Router {
  constructor({ llm, registry, settings, logger = console }) {
    this.llm = llm
    this.registry = registry
    this.settings = settings
    this.logger = logger
  }

  /**
   * 解释用户本轮消息。LLM 不可用时降级为保守规则（仅用于判断是否继续/新建，不做 Skill 路由）。
   */
  async interpret({ message, openCases = [], currentCase, session, signal }) {
    const pathsInMessage = extractPathsFromText(message)
    try {
      const { data, attempts } = await this.llm.completeJson({
        system: INTERPRETER_SYSTEM,
        user: buildInterpreterUser({ message, openCases, currentCase, pathsInMessage }),
        session,
        signal,
        validate: validateInterpreter,
        label: 'interpret',
      })
      return {
        primary: data.primary,
        caseId: toStr(data.case_id) || null,
        dataPaths: uniq([...pathsInMessage, ...toArray(data.data_paths).map(toStr).filter(Boolean)]),
        facts: toArray(data.facts).map(toStr).filter(Boolean),
        excludedSkills: toArray(data.excluded_skills).map(toStr).filter(Boolean),
        excludedDirections: toArray(data.excluded_directions).map(toStr).filter(Boolean),
        preferredSkills: toArray(data.preferred_skills).map(toStr).filter(Boolean),
        unavailableData: toArray(data.unavailable_data).map(toStr).filter(Boolean),
        skippedData: toArray(data.skipped_data).map(toStr).filter(Boolean),
        view: toStr(data.view) || null,
        rerunTask: toStr(data.rerun_task) || null,
        summary: toStr(data.summary),
        source: 'model',
        attempts,
      }
    } catch (error) {
      if (signal?.aborted) throw error
      this.logger.warn?.(`[insight] 意图解释失败，降级为保守规则: ${error.message}`)
      return {
        primary: currentCase ? (pathsInMessage.length ? 'provide_data' : 'continue') : pathsInMessage.length || message.trim() ? 'new_diagnosis' : 'unrelated',
        caseId: currentCase?.id ?? null,
        dataPaths: pathsInMessage,
        facts: [],
        excludedSkills: [],
        excludedDirections: [],
        preferredSkills: [],
        unavailableData: [],
        skippedData: [],
        view: null,
        rerunTask: null,
        summary: '模型不可用，使用保守规则判断',
        source: 'fallback',
        degraded: true,
        error: error.message,
      }
    }
  }

  /** 动态 Skill 路由：输出结构化路由结果。 */
  async route({ kase, plan, evidence, missing, dataText, dataKinds, message, round, session, signal, directives = {} }) {
    await this.registry.ensureFresh()
    const known = new Set(this.registry.list({ includeDisabled: true }).map(e => e.name))
    const enabled = new Set(this.registry.routable().map(e => e.name))
    const queryText = [kase.problem, kase.goal, message, ...(kase.userFacts ?? []).map(f => f.text)].filter(Boolean).join('\n')
    const recall = shortlist(this.registry, { text: queryText, dataKinds })
    const catalog = this.registry.catalogForPrompt({ names: recall.names })
    const sections = await this._candidateSections(recall.names)
    const user = `${buildRouterUser({ kase, plan, evidence, missing, dataText, catalog, message, round })}${sections ? `\n\n【候选 Skill 的关键分节（Skill 原文节选）】\n${sections}` : ''}`
    const { data, model, attempts } = await this.llm.completeJson({
      system: ROUTER_SYSTEM,
      user,
      session,
      signal,
      validate: validateRoute,
      label: 'route',
    })
    let route = normalizeRoute(data, { knownSkills: known, enabledSkills: enabled })
    route = applyUserDirectives(route, { ...directives, knownSkills: enabled })
    route.round = round
    route.model = model
    route.llmAttempts = attempts
    route.recall = { names: recall.names, recalled: recall.recalled, total: recall.total }
    route.routedAt = new Date().toISOString()
    return route
  }

  /** 第二阶段：按需读取候选 Skill 的“触发/输入/不适用”分节。 */
  async _candidateSections(names) {
    const blocks = []
    for (const name of names.slice(0, 12)) {
      try {
        const sections = await this.registry.getSections(name)
        if (!sections) continue
        const parts = []
        for (const key of ['triggers', 'inputs', 'notApplicable']) {
          for (const sec of sections[key] ?? []) parts.push(`- [${key}] ${sec.title}：${sec.text.slice(0, 500)}`)
        }
        if (parts.length) blocks.push(`## ${name}\n${parts.join('\n')}`)
      } catch {
        /* 分节读取失败不影响路由 */
      }
    }
    return blocks.join('\n').slice(0, 12000)
  }
}
