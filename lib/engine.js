// Insight Engine：诊断主控引擎。
// 架构：主控 Agent（会话 Agent + 本引擎的语义决策）+ 专项子 Agent（真实 DSH 子 Agent）+ 动态 Skill + 诊断状态管理。
// 每一轮：理解问题与数据 → 路由 Skill → 制定计划 → 调度子 Agent → 收集结构化结果与证据 → 复核综合 → 决定下一步。
// 引擎不是固定 Workflow：每一轮都重新路由，诊断方向可以随证据改变。
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import {
  ensureDir, extractPathsFromText, formatDuration, normalizePath, nowIso, pathExists, redact, toArray, toStr, truncate, uniq, writeTextAtomic, writeJsonAtomic,
} from './util.js'
import { DataInspector } from './inspector.js'
import { CaseStore } from './cases.js'
import { EvidenceManager } from './evidence.js'
import { MissingDataManager } from './missing.js'
import { buildTasks, computeOverlap } from './planner.js'
import { buildReportModel, lintConclusions, renderHtml, renderJson, renderMarkdown } from './report.js'
import { SubAgentManager } from './subagents.js'
import { Router } from './router.js'
import { Reviewer } from './reviewer.js'
import { LlmHelper } from './llm.js'
import { detectPython } from './config.js'

const CONTINUATION = new Set(['continue', 'provide_data', 'add_fact', 'exclude', 'cannot_provide', 'skip_data', 'rerun', 'view', 'report', 'end'])

function emptyConclusion(kase) {
  return {
    summary: `诊断任务「${kase.title}」尚未形成结论。`,
    confirmed: [],
    likely: [],
    hypotheses: [],
    excluded: [],
    unknown: [],
    contradictions: [],
    rootCauses: [],
    recommendations: [],
    verification: [],
    lintIssues: [],
  }
}

// 带限定词的请求（归属、映射、同步、多 step、对照……）不能仅凭“数据形态相同”判定为已满足。
const QUALIFIER_RE = /归属|映射|同步|对齐|同窗|时间窗|发生时|发生后|当时|现场|多\s*step|多个\s*step|多迭代|算子级|完整|全量|标准|原始|对照|清单|版本|配置|时间线|trace|窗口|稳态|连续|矩阵|拓扑|策略|参数|基线|正常环境|异常环境|可比较|可比|A\/B|两侧|双集群|集群\s*A|集群\s*B/i

export function isGenericRequest(item) {
  return !QUALIFIER_RE.test(`${item?.name ?? ''} ${item?.reason ?? ''}`)
}

/** 是否存在“子 Agent 之间”尚未解决的分歧（between 中至少有两个任务 ID）。 */
export function hasUnresolvedTaskConflicts(contradictions) {
  return toArray(contradictions).some(c => c?.resolution !== 'resolved' && toArray(c?.between).filter(id => /^T\d+$/.test(String(id))).length >= 2)
}

export class InsightEngine {
  constructor({ ctx, settings, logger = console, registry }) {
    this.ctx = ctx
    this.settings = settings
    this.logger = logger
    this.registry = registry
    this.store = new CaseStore({ dataDir: settings.dataDir, logger })
    this.inspector = new DataInspector({ logger })
    this.llm = new LlmHelper({ ctx, config: settings, logger })
    this.subagents = new SubAgentManager({ ctx, settings, logger, registry, store: this.store })
    this.router = new Router({ llm: this.llm, registry, settings, logger })
    this.reviewer = new Reviewer({ llm: this.llm, registry, settings, logger })
    this.locks = new Map()
    this.sessionHints = new Map() // sessionId -> { caseId, status }
    this.python = undefined
    this.startedAt = Date.now()
  }

  /** 探测一次 Python 解释器（只执行 --version），结果缓存。 */
  async _detectPython() {
    if (this.python === undefined) {
      try {
        this.python = await detectPython(this.settings.pythonPath)
      } catch (error) {
        this.python = { path: null, version: null, error: error.message }
      }
      if (this.python?.path) this.logger.info?.(`[insight] Python 解释器：${this.python.path}（${this.python.version ?? '未知版本'}）`)
      else this.logger.warn?.('[insight] 未探测到可用的 Python 解释器，依赖 Python 的 Skill 脚本可能无法运行')
    }
    return this.python
  }

  async init() {
    await this.store.init()
  }

  /** 供系统提示段落使用的会话级提示（进行中的诊断任务）。 */
  sessionHint(sessionId) {
    return this.sessionHints.get(sessionId)
  }

  _rememberCase(kase) {
    for (const sessionId of kase.sessions ?? []) {
      if (kase.status === 'active' || kase.status === 'waiting_for_data') this.sessionHints.set(sessionId, { caseId: kase.id, status: kase.status })
      else this.sessionHints.delete(sessionId)
    }
  }

  // ------------------------------------------------------------------ 主入口

  /**
   * 开始或继续一次诊断。
   * @param {object} input
   * @param {string} input.message 用户本轮消息
   * @param {string[]} [input.dataPaths] 用户提供的数据路径
   * @param {string} [input.caseId] 指定 Case
   * @param {'auto'|'new'|'continue'} [input.action]
   * @param {string[]} [input.preferredSkills] 用户明确指定的 Skill
   * @param {string[]} [input.excludedSkills] 用户明确排除的 Skill
   * @param {string[]} [input.facts] 用户陈述的事实
   */
  async analyze({ message, dataPaths = [], caseId, action = 'auto', preferredSkills = [], excludedSkills = [], facts = [], parent, signal, onProgress = () => {} }) {
    const session = parent ? this.ctx.get('sessions')?.get?.(parent.id) : undefined
    if (!parent || !session) return { status: 'error', error: 'insight_analyze 必须在 Agent 会话中调用（缺少 exec.agent）' }
    if (signal?.aborted) return { status: 'cancelled', message: '诊断已取消' }
    const text = toStr(message).trim()
    if (!text && !dataPaths.length && !caseId) return { status: 'error', error: '请提供问题描述、数据路径或 Case ID' }
    await this.registry.ensureFresh()

    const explicitPaths = uniq(toArray(dataPaths).map(normalizePath).filter(Boolean))
    const messagePaths = extractPathsFromText(text).map(normalizePath)
    const sessionCases = await this.store.list({ sessionId: parent.id, limit: 50 })
    const openCases = sessionCases.filter(c => c.status === 'active' || c.status === 'waiting_for_data')

    let target = null
    let targetSummary = null
    if (caseId) {
      if (!(await this.store.exists(caseId))) return { status: 'error', error: `未找到诊断任务 ${caseId}` }
      target = await this.store.load(caseId)
    } else if (action !== 'new' && openCases.length === 1) {
      target = await this.store.load(openCases[0].id)
    }
    if (target) {
      const missing = await this.store.loadMissing(target.id)
      targetSummary = {
        id: target.id,
        title: target.title,
        problem: target.problem,
        status: target.status,
        updatedAt: target.updatedAt,
        pendingMissing: missing.items.filter(m => m.status === 'requested').map(m => ({ name: m.name, priority: m.priority, reason: m.reason })),
      }
    }

    let turn
    try {
      turn = await this.router.interpret({ message: text, openCases, currentCase: targetSummary, session, signal })
    } catch (error) {
      if (signal?.aborted) return { status: 'cancelled', message: '诊断已取消' }
      return { status: 'error', error: `用户消息理解失败: ${error.message}` }
    }

    if (turn.primary === 'unrelated') {
      return { status: 'not_a_diagnosis', message: '该消息与诊断无关，未创建或修改诊断任务。', turn: { primary: turn.primary, summary: turn.summary } }
    }

    // 多个进行中的任务且无法确定继续哪一个 → 询问用户
    if (!caseId && openCases.length > 1 && CONTINUATION.has(turn.primary)) {
      const picked = openCases.find(c => c.id === turn.caseId)
      if (picked) {
        target = await this.store.load(picked.id)
      } else {
        return {
          status: 'needs_case_selection',
          message: '当前会话有多个进行中的诊断任务，请指定要继续哪一个（case_id）。',
          cases: openCases.map(c => ({ id: c.id, title: c.title, status: c.status, updatedAt: c.updatedAt })),
          turn: { primary: turn.primary, summary: turn.summary },
        }
      }
    }

    let kase = target
    let created = false
    if (turn.primary === 'new_diagnosis' || !kase) {
      if (!text) return { status: 'error', error: '开始新的诊断需要问题描述' }
      kase = await this.store.create({ title: truncate(text.replace(/\s+/g, ' '), 60), problem: text, goal: '', sessionId: parent.id })
      created = true
    }
    if (!kase.sessions.includes(parent.id)) kase.sessions.push(parent.id)
    this._rememberCase(kase)
    if (this.locks.has(kase.id)) return { status: 'busy', case_id: kase.id, message: '该诊断任务正在运行中，请等待其完成或先取消。' }

    // 控制类请求
    if (turn.primary === 'view' || turn.primary === 'report' || turn.primary === 'end') {
      const command = turn.primary === 'view' ? `view_${['evidence', 'agents', 'status', 'report'].includes(turn.view) ? turn.view : 'status'}` : turn.primary
      const result = await this.caseCommand({ caseId: kase.id, command, sessionId: parent.id })
      return { ...result, status: result.status ?? 'ok', case_id: kase.id, turn: { primary: turn.primary, summary: turn.summary } }
    }

    const release = await this._lock(kase.id)
    try {
      const plan = await this.store.loadPlan(kase.id)
      const evidence = await new EvidenceManager(this.store, kase.id).load()
      const missing = await new MissingDataManager(this.store, kase.id).load()

      // 应用本轮用户输入
      const candidatePaths = uniq([...explicitPaths, ...messagePaths, ...turn.dataPaths.map(normalizePath)])
      const { dataResult, added, invalid, manifests } = await this._applyInputs(kase, candidatePaths)
      for (const fact of uniq([...toArray(facts).map(toStr).filter(Boolean), ...turn.facts])) this._addFact(kase, fact)
      for (const s of uniq([...toArray(excludedSkills).map(toStr).filter(Boolean), ...turn.excludedSkills])) this._addExclusion(kase, 'skill', s)
      for (const d of turn.excludedDirections) this._addExclusion(kase, 'direction', d)
      for (const s of uniq([...toArray(preferredSkills).map(toStr).filter(Boolean), ...turn.preferredSkills])) this._addDirective(kase, 'prefer_skill', s)
      if (turn.rerunTask) this._addDirective(kase, 'rerun', turn.rerunTask)
      for (const name of turn.unavailableData) this._resolveDataStatement(missing, name, 'unavailable', '用户表示无法提供')
      for (const name of turn.skippedData) this._resolveDataStatement(missing, name, 'skipped', '用户要求暂时跳过')
      // 追问前检查：已有（含本轮新增）数据中是否已经包含此前请求的数据
      this._recheckPending(missing, dataResult)
      if (added.length) kase.notes.push(`${nowIso()} 用户补充数据：${added.map(i => i.path).join('；')}`)
      await this.store.save(kase)
      await evidence.save()
      await missing.save()
      onProgress({ type: 'turn', caseId: kase.id, turn })

      const loop = await this._runLoop({ kase, plan, evidence, missing, dataResult, manifests, parent, session, signal, message: text, turn, onProgress })
      const report = await this.generateReport({ kase, plan, evidence, missing, dataResult, kind: loop.outcome === 'concluded' ? 'final' : 'stage' })
      const result = this._buildResult({ kase, plan, evidence, missing, outcome: loop.outcome, report, turn, invalidPaths: invalid, integrity: loop.integrity, created })
      return result
    } catch (error) {
      if (signal?.aborted) return { status: 'cancelled', case_id: kase.id, message: '诊断已取消，状态已保存，可稍后恢复。' }
      this.logger.error?.(`[insight] 诊断失败: ${error.stack ?? error.message}`)
      return { status: 'error', case_id: kase.id, error: error.message }
    } finally {
      release()
    }
  }

  // ------------------------------------------------------------------ 诊断循环

  async _runLoop({ kase, plan, evidence, missing, dataResult, manifests, parent, session, signal, message, turn, onProgress }) {
    const maxRounds = this.settings.maxAutoRounds
    const maxTotal = maxRounds * 3
    let roundsThisCall = 0
    let noEvidenceStreak = Number(kase.stats?.noEvidenceStreak ?? 0)
    let outcome = 'stopped'
    let integrity = []
    const dataText = dataResult.text
    const dataKinds = dataResult.kinds
    const rerunIds = turn.rerunTask ? [turn.rerunTask] : []

    while (true) {
      if (signal?.aborted) {
        outcome = 'cancelled'
        break
      }
      if (roundsThisCall >= maxRounds) {
        outcome = 'round_limit'
        break
      }
      if (kase.rounds.length >= maxTotal) {
        outcome = 'round_limit_total'
        break
      }
      roundsThisCall++
      const roundNo = kase.rounds.length + 1
      const round = { n: roundNo, startedAt: nowIso(), route: null, tasks: [], reused: [], review: null, outcome: null, newEvidence: 0 }
      kase.rounds.push(round)
      kase.stats.rounds = kase.rounds.length

      // 1) 路由
      let route
      try {
        route = await this.router.route({
          kase,
          plan,
          evidence,
          missing,
          dataText,
          dataKinds,
          message,
          round: roundNo,
          session,
          signal,
          directives: {
            preferredSkills: kase.directives.filter(d => d.type === 'prefer_skill').map(d => d.value),
            excludedSkills: kase.exclusions.filter(e => e.kind === 'skill').map(e => e.target),
            excludedDirections: kase.exclusions.filter(e => e.kind === 'direction').map(e => e.target),
          },
        })
      } catch (error) {
        if (signal?.aborted) throw error
        round.outcome = 'route_failed'
        round.error = error.message
        outcome = 'route_failed'
        await this._persist(kase, plan, evidence, missing)
        break
      }
      round.route = route
      await this.store.writeIntermediate(kase.id, `route-round-${roundNo}.json`, route)
      onProgress({ type: 'route', caseId: kase.id, round: roundNo, route })

      // 2) 缺失数据登记（合并去重；已有数据中能找到的自动标记为已提供）
      this._registerMissing(route.missing_required_data, missing, dataResult, ['router'])
      for (const h of route.hypotheses ?? []) this._ensureHypothesis(kase, h.text, roundNo, h.verify_with)

      // 3) 计划
      const built = buildTasks({ route, plan, registry: this.registry, dataResult, config: this.settings, round: roundNo, caseInputs: kase.inputs, rerunTaskIds: rerunIds })
      for (const t of built.tasks) plan.tasks.push(t)
      round.tasks = built.tasks.map(t => t.id)
      round.reused = built.reused
      if (built.notes.length) round.notes = built.notes
      await this._persist(kase, plan, evidence, missing)

      // 4) 调度子 Agent
      const evidenceBefore = evidence.list().length
      if (built.tasks.length) {
        const python = await this._detectPython()
        await this.subagents.runTasks({ kase, plan, parent, signal, evidence, round: roundNo, onUpdate: task => this._onTaskUpdate(kase, plan, task, onProgress), python })
        await this._collectResults({ kase, tasks: built.tasks, evidence, missing, dataResult })
        for (const t of built.tasks) await this.subagents.saveResult(kase, t)
        integrity = integrity.concat(await this._verifyIntegrity(kase, manifests))
      }
      const newEvidence = evidence.list().length - evidenceBefore
      round.newEvidence = newEvidence
      noEvidenceStreak = newEvidence > 0 ? 0 : noEvidenceStreak + 1
      kase.stats.noEvidenceStreak = noEvidenceStreak
      await this._persist(kase, plan, evidence, missing)
      onProgress({ type: 'dispatched', caseId: kase.id, round: roundNo, tasks: round.tasks, newEvidence })

      // 5) 复核综合（含一次矛盾专项复核）
      let review
      let reviewWaveUsed = false
      try {
        const pendingRequests = missing.pending().map(item => ({ name: item.name, priority: item.priority, reason: item.reason, candidate: missing.findExistingIn(dataResult, item) }))
        review = await this.reviewer.review({ kase, plan, evidence, missing, dataText, round: roundNo, roundTasks: built.tasks, session, signal, pendingRequests })
        // 子 Agent 之间仍有未解决的分歧时，即使复核模型选择 conclude，也先做一次专项复核
        if ((review.next.action === 'review_conflict' || hasUnresolvedTaskConflicts(review.conclusion.contradictions)) && this.settings.enableReview && !reviewWaveUsed) {
          const reviewTasks = this._buildReviewTasks({ kase, plan, review, round: roundNo })
          if (reviewTasks.length) {
            reviewWaveUsed = true
            round.reviewTasks = reviewTasks.map(t => t.id)
            await this.subagents.runTasks({ kase, plan, parent, signal, evidence, round: roundNo, contradictions: review.conclusion.contradictions, onUpdate: task => this._onTaskUpdate(kase, plan, task, onProgress) })
            await this._collectResults({ kase, tasks: reviewTasks, evidence, missing, dataResult })
            for (const t of reviewTasks) await this.subagents.saveResult(kase, t)
            review = await this.reviewer.review({ kase, plan, evidence, missing, dataText, round: roundNo, roundTasks: [...built.tasks, ...reviewTasks], session, signal, pendingRequests: missing.pending().map(item => ({ name: item.name, priority: item.priority, reason: item.reason, candidate: missing.findExistingIn(dataResult, item) })) })
          }
        }
      } catch (error) {
        if (signal?.aborted) throw error
        round.reviewError = error.message
        outcome = built.tasks.length ? 'review_failed' : 'no_tasks'
        round.outcome = outcome
        round.endedAt = nowIso()
        await this._persist(kase, plan, evidence, missing)
        break
      }
      round.review = { next: review.next, summary: review.conclusion.summary }
      kase.conclusions = review.conclusion
      this.reviewer.applyHypotheses(kase, review.conclusion.hypotheses, roundNo, evidence)
      // 复核模型判断“现有数据已满足”的请求直接标记为已提供，不再向用户索要
      for (const judgment of review.dataSufficiency ?? []) {
        if (judgment.sufficient !== true) continue
        const item = missing.find(judgment.name)
        if (!item || item.status !== 'requested') continue
        const found = missing.findExistingIn(dataResult, item)
        item.autoResolved = false
        missing.resolve(item.name, 'provided', `复核判断现有数据已满足该请求${judgment.note ? `（${judgment.note}）` : ''}`, found.where)
      }
      this._registerMissing(review.missingData, missing, dataResult, ['reviewer'])
      await this.store.writeIntermediate(kase.id, `review-round-${roundNo}.json`, review)
      round.endedAt = nowIso()

      // 6) 决定下一步
      const decision = this._decideNext({ review, built, newEvidence, noEvidenceStreak, missing, unresolvedTaskConflicts: hasUnresolvedTaskConflicts(review.conclusion.contradictions) })
      round.outcome = decision.outcome
      outcome = decision.outcome
      await this._persist(kase, plan, evidence, missing)
      onProgress({ type: 'review', caseId: kase.id, round: roundNo, outcome, next: review.next })
      if (decision.action !== 'continue') break
    }

    // 收尾
    if (outcome === 'concluded') {
      kase.status = 'concluded'
      kase.concludedAt = nowIso()
    } else if (outcome === 'waiting_for_data' && missing.pending().length) {
      kase.status = 'waiting_for_data'
    } else if (outcome === 'waiting_for_data') {
      // 没有待补充数据却要求追问（例如用户已表示无法提供）：保持进行中，等待用户下一步指示
      kase.status = 'active'
      outcome = 'paused'
    } else if (outcome === 'cancelled') {
      kase.status = kase.status === 'concluded' ? 'concluded' : 'active'
    } else {
      kase.status = 'active'
    }
    if (!kase.conclusions) kase.conclusions = emptyConclusion(kase)
    if (integrity.length) {
      kase.conclusions.limitations = [...(kase.conclusions.limitations ?? []), ...integrity.map(i => `输入数据完整性：${i.path} 在分析期间发生变化（${i.diff?.counts ? `新增 ${i.diff.counts.added}、修改 ${i.diff.counts.modified}、删除 ${i.diff.counts.removed}` : '摘要变化'}）`)]
    }
    kase.stats.tasksRun = plan.tasks.filter(t => t.childId).length
    kase.stats.subagents = plan.tasks.filter(t => t.childId).length
    kase.stats.tokens = this._sumTokens(plan.tasks)
    kase.stats.engineLlmCalls = (kase.stats.engineLlmCalls ?? 0) + this.llm.calls
    this._rememberCase(kase)
    await this._persist(kase, plan, evidence, missing)
    return { outcome, integrity }
  }

  _decideNext({ review, built, newEvidence, noEvidenceStreak, missing, unresolvedTaskConflicts = false }) {
    const next = review.next
    if (next.action === 'conclude') return { action: 'stop', outcome: unresolvedTaskConflicts ? 'unresolved_conflict' : 'concluded' }
    if (next.action === 'ask_user') return { action: 'stop', outcome: 'waiting_for_data' }
    if (next.action === 'stop_no_progress') return { action: 'stop', outcome: 'no_progress' }
    if (next.action === 'review_conflict') return { action: 'stop', outcome: 'unresolved_conflict' }
    // dispatch：继续下一轮前检查防无限循环条件
    if (!built.tasks.length && newEvidence === 0) return { action: 'stop', outcome: 'no_new_tasks' }
    if (noEvidenceStreak >= 2) return { action: 'stop', outcome: 'no_progress' }
    if (!built.tasks.length && missing.pending().length) return { action: 'stop', outcome: 'waiting_for_data' }
    return { action: 'continue', outcome: 'continue' }
  }

  _buildReviewTasks({ kase, plan, review, round }) {
    const open = review.conclusion.contradictions.filter(c => c.resolution !== 'resolved').slice(0, 2)
    const tasks = []
    for (const c of open) {
      const id = `T${String(plan.tasks.length + 1).padStart(2, '0')}`
      const task = {
        id,
        round,
        kind: 'review',
        title: `复核分歧：${truncate(c.description, 60)}`,
        agentName: '结果复核 Agent',
        skill: null,
        objective: `复核子 Agent 之间的结论分歧：${c.description}`,
        reason: '不同子 Agent 的结论相互矛盾，需要专项复核',
        fit: 'high',
        inputPaths: kase.inputs.map(i => i.path),
        inputsDigest: 'review',
        hypotheses: [],
        dependsOn: [],
        heavy: false,
        parallelSafe: 'yes',
        status: 'pending',
        attempts: 0,
        maxAttempts: 1,
        timeoutMs: Math.min(this.settings.taskTimeoutMs, 10 * 60 * 1000),
        createdAt: nowIso(),
        startedAt: null,
        endedAt: null,
        durationMs: null,
        childId: null,
        result: null,
        error: null,
        tokens: null,
        key: `review-${id}`,
      }
      plan.tasks.push(task)
      tasks.push(task)
    }
    return tasks
  }

  // ------------------------------------------------------------------ 状态与输入

  async _lock(caseId) {
    let release
    const gate = new Promise(resolve => {
      release = resolve
    })
    this.locks.set(caseId, gate)
    return () => {
      this.locks.delete(caseId)
      release()
    }
  }

  async _persist(kase, plan, evidence, missing) {
    await this.store.save(kase)
    await this.store.savePlan(kase.id, plan)
    await evidence.save()
    await missing.save()
  }

  _onTaskUpdate(kase, plan, task, onProgress) {
    // 串行化计划保存，避免并发写同一文件（每个子 Agent 的状态变化都会触发保存）
    this._planSaves ??= new Map()
    const previous = this._planSaves.get(kase.id) ?? Promise.resolve()
    const next = previous.then(() => this.store.savePlan(kase.id, plan)).catch(error => this.logger.warn?.(`[insight] 保存任务计划失败: ${error.message}`))
    this._planSaves.set(kase.id, next)
    onProgress?.({ type: 'task', caseId: kase.id, task: { id: task.id, status: task.status, agentName: task.agentName, skill: task.skill, childId: task.childId } })
  }

  async _applyInputs(kase, paths) {
    const added = []
    const invalid = []
    const known = new Set(kase.inputs.map(i => i.path))
    const allPaths = uniq([...kase.inputs.map(i => i.path), ...paths])
    const dataResult = await this.inspector.inspect(allPaths, { manifest: true })
    const manifests = new Map()
    for (const item of dataResult.items) {
      manifests.set(item.path, { digest: item.digest, manifest: item.manifest })
      if (!item.exists) {
        if (!known.has(item.path)) invalid.push({ path: item.path, reason: item.notes.join('；') || '路径不可用' })
        continue
      }
      const existing = kase.inputs.find(i => i.path === item.path)
      const record = {
        path: item.path,
        kind: item.kind,
        addedAt: existing?.addedAt ?? nowIso(),
        updatedAt: nowIso(),
        digest: item.digest,
        bytes: item.bytes,
        fileCount: item.fileCount,
        timeRange: item.timeRange,
        datasets: item.datasets.map(d => ({ kind: d.kind, label: d.label, path: d.path, fileCount: d.fileCount, bytes: d.bytes, confidence: d.confidence })),
        notes: item.notes,
        providedBy: 'user',
      }
      if (existing) Object.assign(existing, record)
      else {
        kase.inputs.push(record)
        added.push(record)
      }
    }
    return { dataResult, added, invalid, manifests }
  }

  _addFact(kase, text) {
    const value = toStr(text).trim()
    if (!value) return
    const norm = s => s.toLowerCase().replace(/[\s，。；、,.;:()（）【】\[\]“”"']+/g, '')
    const target = norm(value)
    // 去重：完全相同，或与已有陈述互相包含（同一事实的不同措辞）
    if (kase.userFacts.some(f => {
      const existing = norm(f.text)
      return existing === target || (target.length >= 6 && existing.length >= 6 && (existing.includes(target) || target.includes(existing)))
    })) return
    kase.userFacts.push({ id: `F${String(kase.userFacts.length + 1).padStart(3, '0')}`, text: value, at: nowIso(), source: 'user_statement', verified: false })
  }

  _addExclusion(kase, kind, target) {
    const value = toStr(target).trim()
    if (!value) return
    if (kase.exclusions.some(e => e.kind === kind && e.target === value)) return
    kase.exclusions.push({ kind, target: value, at: nowIso() })
  }

  _addDirective(kase, type, value) {
    kase.directives.push({ type, value: toStr(value), at: nowIso() })
  }

  _resolveDataStatement(missing, name, status, note) {
    const key = toStr(name).trim()
    if (!key) return
    let item = missing.find(key)
    if (!item) {
      // 名称不完全一致时做包含匹配
      const norm = s => s.toLowerCase().replace(/[\s_.\-]+/g, '')
      const target = norm(key)
      item = missing.list().find(i => i.status === 'requested' && (norm(i.name).includes(target) || target.includes(norm(i.name))))
    }
    if (!item) {
      item = missing.request({ name: key, priority: 'P1', reason: note })
    }
    if (item) missing.resolve(item.name, status, note)
  }

  _registerMissing(items, missing, dataResult, requestedBy) {
    for (const raw of toArray(items)) {
      if (!raw?.name) continue
      if (missing.isUnavailable(raw.name)) continue
      const item = missing.request({ ...raw, requestedBy })
      if (!item || item.status !== 'requested') continue
      this._trySatisfy(item, missing, dataResult)
    }
  }

  /** 重新检查所有待补充的数据请求：现有数据里已经包含的，直接标记为已提供，不再追问。 */
  _recheckPending(missing, dataResult) {
    for (const item of missing.pending()) this._trySatisfy(item, missing, dataResult)
  }

  /**
   * 判断现有数据是否已经满足某项请求。
   * 规则：按名称/路径命中（具体）→ 满足；仅“数据形态”命中（粗粒度）时，只有请求本身是泛指（不带
   * 归属/映射/同步/多 step/对照等限定词）才判定满足；其余交由复核模型在 data_sufficiency 中判断。
   */
  _trySatisfy(item, missing, dataResult) {
    const found = missing.findExistingIn(dataResult, item)
    if (!found.found) return false
    if (found.match === 'pattern' || isGenericRequest(item)) {
      item.autoResolved = true
      missing.resolve(item.name, 'provided', `已在现有数据中找到（${found.basis}）`, found.where)
      return true
    }
    return false
  }

  _ensureHypothesis(kase, text, round, needs) {
    const value = toStr(text).trim()
    if (!value) return
    kase.hypotheses ??= []
    const norm = s => s.toLowerCase().replace(/[\s，。；、,.;:()（）【】\[\]]+/g, '')
    if (kase.hypotheses.some(h => norm(h.text) === norm(value))) return
    kase.hypotheses.push({ id: `H${String(kase.hypotheses.length + 1).padStart(3, '0')}`, text: value, status: 'open', needs: toStr(needs) || undefined, evidenceIds: [], createdRound: round, updatedRound: round })
  }

  async _collectResults({ kase, tasks, evidence, missing, dataResult }) {
    for (const task of tasks) {
      const r = task.result
      if (!r) continue
      const added = evidence.addMany(r.evidence, { source: { skill: task.skill ?? undefined, agentId: task.childId ?? undefined, agentName: task.agentName, taskId: task.id } })
      for (const a of added) {
        if (a.deduped) continue
        task.result.evidenceIds = [...(task.result.evidenceIds ?? []), a.id]
      }
      this._registerMissing(r.missing_data, missing, dataResult, [task.id])
      for (const h of r.hypotheses ?? []) this._ensureHypothesis(kase, h.text, task.round, h.needs)
    }
  }

  /** 输入数据完整性校验：分析期间原始数据是否被改动。 */
  async _verifyIntegrity(kase, manifests) {
    const changed = []
    for (const input of kase.inputs) {
      const before = manifests.get(input.path)
      if (!before?.digest) continue
      let item
      try {
        item = await this.inspector.inspectPath(input.path, { manifest: true })
      } catch {
        continue
      }
      if (!item.exists) {
        changed.push({ path: input.path, change: 'missing' })
        continue
      }
      if (item.digest !== before.digest) {
        changed.push({ path: input.path, change: 'modified', before: before.digest, after: item.digest, diff: DataInspector.diffManifests(before.manifest ?? [], item.manifest ?? []) })
      }
    }
    if (changed.length) {
      kase.notes.push(`${nowIso()} 输入数据完整性告警：${changed.map(c => c.path).join('；')}`)
      this.logger.warn?.(`[insight] 输入数据在分析期间发生变化: ${changed.map(c => c.path).join('; ')}`)
    }
    return changed
  }

  _sumTokens(tasks) {
    const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
    let any = false
    for (const t of tasks) {
      if (!t.tokens) continue
      any = true
      for (const k of Object.keys(total)) total[k] += t.tokens[k] ?? 0
    }
    return any ? total : null
  }

  // ------------------------------------------------------------------ 报告

  async generateReport({ kase, plan, evidence, missing, dataResult, kind = 'stage' }) {
    const version = await this.store.nextReportVersion(kase.id)
    const conclusion = kase.conclusions ?? emptyConclusion(kase)
    lintConclusions(conclusion, evidence.list())
    kase.conclusions = conclusion
    const model = buildReportModel({ kase, plan, evidence: evidence.list(), missing: missing.list(), conclusion, dataResult, version })
    const dir = await ensureDir(this.store.reportsDir(kase.id))
    const formats = this.settings.reportFormats
    const files = {}
    if (formats.includes('markdown')) {
      files.markdown = path.join(dir, `diagnosis_report_v${version}.md`)
      await writeTextAtomic(files.markdown, renderMarkdown(model))
    }
    if (formats.includes('html') && this.settings.autoHtmlReport) {
      files.html = path.join(dir, `diagnosis_report_v${version}.html`)
      await writeTextAtomic(files.html, renderHtml(model))
    }
    if (formats.includes('json')) {
      files.json = path.join(dir, `diagnosis_result_v${version}.json`)
      await writeJsonAtomic(files.json, renderJson(model))
    }
    // 最新版本副本（历史版本文件保持不变）
    const latest = {}
    if (files.markdown) {
      latest.markdown = path.join(dir, 'diagnosis_report.md')
      await fsp.copyFile(files.markdown, latest.markdown)
    }
    if (files.html) {
      latest.html = path.join(dir, 'diagnosis_report.html')
      await fsp.copyFile(files.html, latest.html)
    }
    if (files.json) {
      latest.json = path.join(dir, 'diagnosis_result.json')
      await fsp.copyFile(files.json, latest.json)
    }
    kase.reportVersions.push({ version, kind, at: nowIso(), files, latest })
    await this.store.save(kase)
    return { version, kind, files, latest, dir }
  }

  // ------------------------------------------------------------------ 结果

  _buildResult({ kase, plan, evidence, missing, outcome, report, turn, invalidPaths, integrity, created }) {
    const c = kase.conclusions ?? emptyConclusion(kase)
    const tasks = plan.tasks
    const overlap = computeOverlap(tasks)
    const pending = missing.top(this.settings.maxAskItems)
    const status = outcome === 'concluded' ? 'concluded' : outcome === 'waiting_for_data' ? 'waiting_for_data' : outcome === 'cancelled' ? 'cancelled' : 'paused'
    const result = {
      status,
      case_id: kase.id,
      title: kase.title,
      created,
      outcome,
      rounds_run: kase.rounds.length,
      summary: c.summary,
      root_causes: c.rootCauses.map(rc => ({ title: rc.title, confidence: rc.confidence, evidence: rc.evidenceIds, impact: rc.impact, fix: rc.fix, risk: rc.risk, verification: rc.verification })),
      confirmed: c.confirmed.map(i => ({ title: i.title, evidence: i.evidenceIds })),
      likely: c.likely.map(i => ({ title: i.title, evidence: i.evidenceIds, needs: i.needs })),
      hypotheses: (kase.hypotheses ?? []).filter(h => h.status === 'open').map(h => ({ id: h.id, text: h.text, needs: h.needs })),
      excluded: c.excluded.map(i => ({ title: i.title, evidence: i.evidenceIds })),
      contradictions: c.contradictions,
      selected_skills: uniq(tasks.filter(t => t.skill).map(t => t.skill)),
      subagents: tasks.filter(t => t.childId).map(t => ({
        task_id: t.id,
        agent_id: t.childId,
        agent_name: t.agentName,
        skill: t.skill,
        status: t.status,
        started_at: t.startedAt,
        ended_at: t.endedAt,
        duration_ms: t.durationMs,
        findings: (t.result?.findings ?? []).slice(0, 3),
        error: t.error ?? undefined,
      })),
      parallelism: { max_concurrent: overlap.maxConcurrent, overlaps: overlap.pairs },
      evidence_count: evidence.list().length,
      key_evidence: evidence.list().slice(-8).map(e => ({ id: e.id, origin: e.origin, confidence: e.confidence, summary: e.summary })),
      missing_data: missing.toRows(pending),
      ask_user_question: pending.length ? this._askPayload(kase, c, pending) : undefined,
      next_step: this._nextStepText({ outcome, pending, c }),
      report_files: report?.latest ?? {},
      report_version: report?.version,
      case_dir: this.store.dir(kase.id),
      invalid_paths: invalidPaths?.length ? invalidPaths : undefined,
      integrity_warnings: integrity?.length ? integrity.map(i => ({ path: i.path, change: i.change, counts: i.diff?.counts })) : undefined,
      turn: { primary: turn.primary, summary: turn.summary, source: turn.source },
      notes: kase.notes.slice(-6),
    }
    result.text = renderToolText(result)
    return result
  }

  _askPayload(kase, conclusion, pending) {
    const names = pending.map(m => m.name).join('、')
    return {
      questions: [
        {
          id: 'insight_missing_data',
          header: '需要补充数据',
          question: `诊断「${kase.title}」需要补充：${names}。你希望如何继续？`,
          detail: `${conclusion.summary}\n\n${pending.map(m => `- ${m.name}（${m.priority}）：${m.reason || '用于验证当前假设'}`).join('\n')}`,
          multiSelect: false,
          options: [
            { label: '我已经有日志，提供文件或目录', description: '直接回复文件或目录路径，诊断会自动继续。' },
            { label: '告诉我如何采集', description: '给出可复制执行的采集命令、执行位置与成功判据。' },
            { label: '我只能提供部分数据', description: '说明能提供哪些，其余先跳过。' },
            { label: '暂时无法提供', description: '标记为无法提供，后续不再重复索要。' },
            { label: '继续基于现有信息分析', description: '不补充数据，基于现有证据给出阶段性结论。' },
          ],
        },
      ],
    }
  }

  _nextStepText({ outcome, pending, c }) {
    if (outcome === 'concluded') return '证据已充分，已生成最终诊断报告。请向用户说明结论、证据编号、解决措施与验证方法。'
    if (outcome === 'waiting_for_data') return `需要用户补充数据：${pending.map(m => m.name).join('、')}。请使用 ask_user_question 询问（可直接使用 ask_user_question 字段），用户补充后再次调用本工具继续诊断。`
    if (outcome === 'no_progress' || outcome === 'no_new_tasks') return '连续没有新的有效证据，已停止重复分析。请向用户说明当前进展与原因，并询问是否补充数据或调整方向。'
    if (outcome === 'round_limit' || outcome === 'round_limit_total') return '已达到自动诊断轮次上限。请向用户说明当前进展，询问是否补充数据后继续。'
    if (outcome === 'unresolved_conflict') return '子 Agent 的结论存在未解决的分歧，已在报告中列出。请向用户说明分歧内容与各方证据。'
    if (outcome === 'route_failed' || outcome === 'review_failed') return '主控决策调用失败，诊断已暂停。请向用户说明原因，可稍后重试。'
    if (c?.rootCauses?.length) return '已形成阶段性结论，请向用户说明并询问下一步。'
    return '诊断已暂停，可继续分析或补充数据。'
  }

  // ------------------------------------------------------------------ 查询与管理

  async status({ caseId, sessionId }) {
    let id = caseId
    if (!id && sessionId) {
      const cases = await this.store.list({ sessionId, limit: 20 })
      const open = cases.find(c => c.status === 'active' || c.status === 'waiting_for_data')
      id = open?.id ?? cases[0]?.id
    }
    if (!id) return { status: 'no_case', message: '当前没有诊断任务。' }
    if (!(await this.store.exists(id))) return { status: 'error', error: `未找到诊断任务 ${id}` }
    return this.caseDetail(id)
  }

  async caseDetail(caseId, { live = true } = {}) {
    const kase = await this.store.load(caseId, { force: true })
    const plan = await this.store.loadPlan(caseId)
    const evidence = await this.store.loadEvidence(caseId)
    const missing = await this.store.loadMissing(caseId)
    const overlap = computeOverlap(plan.tasks ?? [])
    const tasks = (plan.tasks ?? []).map(t => ({
      id: t.id,
      round: t.round,
      kind: t.kind ?? 'analysis',
      agentName: t.agentName,
      skill: t.skill,
      objective: t.objective,
      reason: t.reason,
      status: t.status,
      attempts: t.attempts,
      childId: t.childId,
      startedAt: t.startedAt,
      endedAt: t.endedAt,
      durationMs: t.durationMs,
      inputPaths: t.inputPaths,
      tokens: t.tokens,
      error: t.error,
      result: t.result,
      activity: live && t.status === 'running' && t.childId ? this.subagents.liveActivity(t.childId) : null,
    }))
    return {
      status: 'ok',
      case: {
        id: kase.id,
        title: kase.title,
        problem: kase.problem,
        goal: kase.goal,
        status: kase.status,
        createdAt: kase.createdAt,
        updatedAt: kase.updatedAt,
        concludedAt: kase.concludedAt,
        sessions: kase.sessions,
        inputs: kase.inputs,
        userFacts: kase.userFacts,
        exclusions: kase.exclusions,
        rounds: kase.rounds.map(r => ({ n: r.n, startedAt: r.startedAt, endedAt: r.endedAt, outcome: r.outcome, route: r.route, tasks: r.tasks, review: r.review, newEvidence: r.newEvidence })),
        hypotheses: kase.hypotheses,
        conclusions: kase.conclusions,
        reportVersions: kase.reportVersions,
        stats: kase.stats,
        notes: kase.notes,
        dir: this.store.dir(kase.id),
      },
      tasks,
      evidence: evidence.items,
      missingData: missing.items,
      parallelism: overlap,
      running: this.locks.has(caseId),
      capacity: { configured: this.settings.maxParallelAgents, current: this.subagents.limit, host: this.subagents.hostLimit(this.ctx.get('agents')?.list?.()[0]) },
    }
  }

  async caseCommand({ caseId, command, args = {}, sessionId }) {
    const aliases = { evidence: 'view_evidence', agents: 'view_agents', status: 'view_status' }
    command = aliases[command] ?? command
    if (command === 'list') {
      const cases = await this.store.list({ sessionId: args.all ? undefined : sessionId, limit: args.limit ?? 20 })
      return { status: 'ok', cases }
    }
    if (!caseId) return { status: 'error', error: '需要 case_id' }
    if (!(await this.store.exists(caseId))) return { status: 'error', error: `未找到诊断任务 ${caseId}` }
    const kase = await this.store.load(caseId, { force: true })
    switch (command) {
      case 'view_status':
        return this.caseDetail(caseId)
      case 'view_evidence': {
        const manager = await new EvidenceManager(this.store, caseId).load()
        return { status: 'ok', case_id: caseId, evidence: manager.list(), conflicts: manager.conflicts() }
      }
      case 'view_agents': {
        const plan = await this.store.loadPlan(caseId)
        return { status: 'ok', case_id: caseId, agents: (plan.tasks ?? []).map(t => ({ task_id: t.id, agent_id: t.childId, agent_name: t.agentName, skill: t.skill, status: t.status, duration_ms: t.durationMs, result: t.result, error: t.error })) }
      }
      case 'report':
      case 'view_report': {
        const plan = await this.store.loadPlan(caseId)
        const evidence = await new EvidenceManager(this.store, caseId).load()
        const missing = await new MissingDataManager(this.store, caseId).load()
        const dataResult = await this.inspector.inspect(kase.inputs.map(i => i.path))
        const report = await this.generateReport({ kase, plan, evidence, missing, dataResult, kind: 'stage' })
        return { status: 'ok', case_id: caseId, report, summary: kase.conclusions?.summary }
      }
      case 'end':
        kase.status = 'ended'
        kase.concludedAt = kase.concludedAt ?? nowIso()
        await this.store.save(kase)
        this._rememberCase(kase)
        return { status: 'ok', case_id: caseId, message: '诊断任务已结束。' }
      case 'delete':
        if (!args.confirm) return { status: 'error', error: '删除历史诊断需要 confirm=true' }
        await this.store.remove(caseId)
        for (const sessionId of kase.sessions ?? []) this.sessionHints.delete(sessionId)
        return { status: 'ok', case_id: caseId, message: '诊断任务已删除。' }
      case 'cleanup': {
        const result = await this.store.cleanup({ keep: args.keep ?? this.settings.historyKeep, maxAgeDays: args.maxAgeDays ?? this.settings.historyMaxAgeDays })
        return { status: 'ok', ...result }
      }
      default:
        return { status: 'error', error: `未知命令: ${command}` }
    }
  }

  async skillsCommand({ action = 'list', name, query, enabled }) {
    switch (action) {
      case 'list': {
        const items = this.registry.list({ includeDisabled: true, includeConflicts: true }).map(e => ({
          name: e.name,
          status: e.status,
          enabled: e.enabled,
          description: e.declared?.description,
          dir: e.dir,
          scripts: e.files?.scripts?.length ?? 0,
          references: e.files?.references?.length ?? 0,
          templates: e.files?.templates?.length ?? 0,
          heavy: e.inferred?.heavy?.value,
          parallelSafe: e.inferred?.parallelSafe?.value,
          inputs: (e.inferred?.inputTypes ?? []).map(t => t.type),
          errors: e.errors,
          digest: e.digest?.slice(0, 12),
        }))
        return { status: 'ok', summary: this.registry.summary(), skills: items }
      }
      case 'search': {
        const q = toStr(query).toLowerCase()
        const items = this.registry.list({ includeDisabled: true, includeConflicts: true }).filter(e => !q || e.name.toLowerCase().includes(q) || (e.declared?.description ?? '').toLowerCase().includes(q))
        return { status: 'ok', skills: items.map(e => ({ name: e.name, status: e.status, enabled: e.enabled, description: e.declared?.description, dir: e.dir })) }
      }
      case 'show': {
        const detail = this.registry.describe(name)
        if (!detail) return { status: 'error', error: `未找到 Skill: ${name}` }
        const sections = await this.registry.getSections(name).catch(() => undefined)
        return { status: 'ok', skill: detail, sections }
      }
      case 'refresh': {
        const diff = await this.registry.scan()
        return { status: 'ok', diff, summary: this.registry.summary() }
      }
      case 'enable':
      case 'disable': {
        if (!name) return { status: 'error', error: '需要 Skill 名称' }
        const entry = await this.registry.setEnabled(name, action === 'enable')
        return { status: 'ok', name: entry.name, enabled: entry.enabled }
      }
      default:
        return { status: 'error', error: `未知操作: ${action}` }
    }
  }

  overview({ sessionId } = {}) {
    return {
      plugin: { name: '智析 · Insight Agent', package: 'dsh-plugin-insight-agent', version: '1.0.0' },
      skills: this.registry.summary(),
      capacity: { configured: this.settings.maxParallelAgents, current: this.subagents.limit, heavy: this.settings.maxHeavyScripts },
      activeCases: this.locks.size,
      uptimeMs: Date.now() - this.startedAt,
    }
  }
}

/** 面向主控 Agent 的可读输出（工具结果文本）。 */
export function renderToolText(result) {
  const L = []
  const statusLabel = { concluded: '已完成', waiting_for_data: '等待补充数据', paused: '已暂停', cancelled: '已取消' }[result.status] ?? result.status
  L.push(`【智析诊断】${result.case_id} · ${result.title} —— ${statusLabel}（${result.outcome}）`)
  L.push('')
  L.push('【当前诊断进展】')
  L.push(`- 已运行 ${result.rounds_run} 轮；子 Agent ${result.subagents.length} 个；证据 ${result.evidence_count} 条；最大并行 ${result.parallelism.max_concurrent}`)
  for (const a of result.subagents) {
    L.push(`- ${a.task_id} ${a.agent_name}（${a.skill ?? '通用分析'}）：${a.status}，用时 ${formatDuration(a.duration_ms ?? 0)}，Agent ID ${a.agent_id}${a.error ? `，错误：${a.error}` : ''}`)
    for (const f of a.findings ?? []) L.push(`  - ${truncate(toStr(f), 200)}`)
  }
  if (result.parallelism.overlaps.length) L.push(`- 并行执行重叠：${result.parallelism.overlaps.map(o => `${o.a}∩${o.b} ${formatDuration(o.overlapMs)}`).join('；')}`)
  L.push('')
  L.push('【当前判断】')
  L.push(result.summary || '（暂无）')
  if (result.root_causes.length) {
    L.push('根因：')
    for (const rc of result.root_causes) L.push(`- [${rc.confidence}] ${rc.title}（证据 ${rc.evidence.join(', ') || '无'}）`)
  }
  if (result.confirmed.length) L.push(`已确认：${result.confirmed.map(i => `${i.title}（${i.evidence.join(',')}）`).join('；')}`)
  if (result.likely.length) L.push(`高可能：${result.likely.map(i => i.title).join('；')}`)
  if (result.excluded.length) L.push(`已排除：${result.excluded.map(i => i.title).join('；')}`)
  if (result.contradictions.length) L.push(`分歧：${result.contradictions.map(c => c.description).join('；')}`)
  if (result.integrity_warnings?.length) L.push(`数据完整性告警：${result.integrity_warnings.map(w => w.path).join('；')}`)
  if (result.invalid_paths?.length) L.push(`不可用路径：${result.invalid_paths.map(p => p.path).join('；')}`)
  L.push('')
  if (result.missing_data.length) {
    L.push('【需要补充的数据】')
    L.push('| 数据名称 | 优先级 | 需要原因 | 验证的假设 | 获取方式 | 可替代数据 |')
    L.push('|---|---|---|---|---|---|')
    for (const m of result.missing_data) L.push(`| ${m.name} | ${m.priority} | ${m.reason || '-'} | ${m.hypothesis || '-'} | ${m.howToCollect || '-'} | ${m.alternatives.join('、') || '-'} |`)
    L.push('')
  }
  L.push('【下一步分析计划】')
  L.push(result.next_step)
  if (result.report_files && Object.keys(result.report_files).length) {
    L.push('')
    L.push(`报告：${Object.values(result.report_files).join(' ； ')}`)
  }
  return redact(L.join('\n'))
}

export { emptyConclusion, pathExists }
