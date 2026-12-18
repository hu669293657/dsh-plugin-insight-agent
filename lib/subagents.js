// SubAgent Manager：真实 DSH 子 Agent 的创建、有界并发调度、依赖管理、超时、有限重试、
// 异常隔离、取消、状态查询与用量统计。
// 全部通过 DSH 原生 `ctx.subagents.startActivation`（provider: spawn）创建，不使用任何模拟。
import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { backoffMs, ensureDir, extractJson, formatDuration, nowIso, redact, sleep, truncate } from './util.js'
import { SUBAGENT_OUTPUT_SCHEMA, normalizeSubagentResult } from './schema.js'
import { buildChildPrompt, buildReviewChildPrompt } from './prompts.js'
import { cancelBlocked, pickRunnable } from './planner.js'

/** 子 Agent 中禁止使用的工具：委派类（防止递归与并发失控）、插件自身工具、用户交互与插件管理。 */
export const CHILD_DENIED_TOOLS = [
  'subagent', 'subagent_fork', 'workflow', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent',
  'insight_analyze', 'insight_case', 'insight_skills', 'insight_status', 'insight_config',
  'ask_user_question', 'plugin_manager',
]

const CAPACITY_CODE = 'ACTIVATION_LIMIT_REACHED'

function isCapacityError(error) {
  return error?.code === CAPACITY_CODE || /ACTIVATION_LIMIT_REACHED|limit reached/i.test(String(error?.message ?? error))
}

function diagnosticFailure(diagnostic) {
  if (!diagnostic) return null
  const status = /HTTP status:\s*(\d{3})/.exec(diagnostic)?.[1]
  const code = /code:\s*([^;)]+)/.exec(diagnostic)?.[1]?.trim()
  const rateLimited = status === '429' || /rate|limit|overload|throttl/i.test(`${code ?? ''} ${diagnostic}`)
  return { code, status: status ? Number(status) : undefined, rateLimited }
}

export class SubAgentManager {
  constructor({ ctx, settings, logger = console, registry, store }) {
    this.ctx = ctx
    this.settings = settings
    this.logger = logger
    this.registry = registry
    this.store = store
    this.pendingChildren = new Map() // childId -> { caseId, taskId }
    this.childDisposers = new Map() // childId -> disposer
    this.active = new Map() // childId -> { caseId, taskId, agentName, skill, startedAt }
    this.limit = settings.maxParallelAgents
    this.pauseUntil = 0
    this.rateLimitEvents = 0
  }

  /** 在插件 apply 中安装：子 Agent 创建完成、开始第一步之前，限制其工具。 */
  install() {
    return this.ctx.on('agent/created', ({ agent }) => {
      const pending = this.pendingChildren.get(agent.id)
      if (!pending) return
      this.pendingChildren.delete(agent.id)
      this._restrictChild(agent, pending)
    })
  }

  _restrictChild(agent, info) {
    try {
      const dispose = agent.ctx.tools.restrict({ deny: CHILD_DENIED_TOOLS })
      this.childDisposers.set(agent.id, () => {
        try {
          dispose()
        } catch {
          /* ignore */
        }
        this.childDisposers.delete(agent.id)
      })
    } catch (error) {
      this.logger.warn?.(`[insight] 无法限制子 Agent ${info?.taskId ?? agent.id} 的工具: ${error.message}`)
    }
  }

  /** 兜底：若 agent/created 事件未送达，启动后立即限制。 */
  _restrictAfterStart(childId, info) {
    if (this.childDisposers.has(childId)) return
    const agent = this.ctx.get('agents')?.get?.(childId)
    if (agent) this._restrictChild(agent, info)
  }

  capacity(parent) {
    try {
      const subagents = this.ctx.get('subagents')
      if (!subagents?.capacityOf) return { running: 0, limit: Number.MAX_SAFE_INTEGER }
      return subagents.capacityOf(parent)
    } catch {
      return { running: 0, limit: Number.MAX_SAFE_INTEGER }
    }
  }

  hostLimit(parent) {
    return this.capacity(parent).limit
  }

  _parentDepth(parent) {
    const d = parent?.session?.header?.delegationDepth
    return Number.isSafeInteger(d) && d >= 0 ? d : 0
  }

  /** 子 Agent 实时活动（用于进度展示；读取真实会话事件，不伪造进度）。 */
  liveActivity(childId) {
    const sessions = this.ctx.get('sessions')
    const session = sessions?.get?.(childId)
    if (!session) return null
    try {
      const events = session.snapshotEvents()
      let toolCalls = 0
      let lastTool = null
      let lastText = null
      for (const event of events) {
        if (event.type === 'tool/call') {
          toolCalls++
          lastTool = { name: event.data.name, args: truncate(redact(event.data.arguments ?? ''), 200), at: new Date(event.time).toISOString() }
        } else if (event.type === 'assistant/message') {
          const text = (event.data.message.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('')
          if (text) lastText = truncate(redact(text), 300)
        }
      }
      return { toolCalls, lastTool, lastText }
    } catch {
      return null
    }
  }

  running() {
    return [...this.active.values()]
  }

  /** 取消某个 Case 的全部运行中子 Agent。 */
  async cancelCase(caseId, reason = 'cancelled') {
    const jobs = this._jobs ? [...this._jobs.values()].filter(j => j.caseId === caseId) : []
    for (const job of jobs) job.cancel(reason)
    await Promise.allSettled(jobs.map(j => j.settled))
  }

  async _buildPrompt({ task, kase, evidence, outputDir, contradictions, python }) {
    if (task.kind === 'review') {
      return buildReviewChildPrompt({ task, kase, contradictions, evidenceText: evidence.toPromptText({ limit: 150 }), outputDir, timeoutMs: task.timeoutMs })
    }
    const instructions = task.skill ? await this.registry.getInstructions(task.skill) : undefined
    return buildChildPrompt({ task, kase, skillInstructions: instructions, evidenceText: evidence.toPromptText({ limit: 80 }), outputDir, timeoutMs: task.timeoutMs, python })
  }

  async _start({ task, kase, parent, signal, prompt, outputDir }) {
    const childId = randomUUID()
    this.pendingChildren.set(childId, { caseId: kase.id, taskId: task.id })
    const name = `insight-${task.id.toLowerCase()}-${randomUUID().slice(0, 6)}`
    const model = this.settings.subagentModel
    const agentOptions = model?.provider && model?.model ? { provider: model.provider, model: model.model } : undefined
    const spec = {
      provider: 'spawn',
      label: task.agentName,
      name,
      childId,
      prompt: [{ type: 'text', text: prompt }],
      parent,
      signal,
      delivery: 'caller',
      maxDepth: this._parentDepth(parent) + 1,
      cwd: outputDir,
      outputSchema: SUBAGENT_OUTPUT_SCHEMA,
      ...(agentOptions ? { agentOptions } : {}),
    }
    try {
      const subagents = this.ctx.get('subagents')
      if (!subagents?.startActivation) throw new Error('当前 DSH 未提供 subagents 服务，无法创建子 Agent')
      const activation = await subagents.startActivation(spec)
      this.pendingChildren.delete(childId)
      this._restrictAfterStart(activation.childId, { caseId: kase.id, taskId: task.id })
      return activation
    } catch (error) {
      this.pendingChildren.delete(childId)
      throw error
    }
  }

  async _collectTranscript(childId, signal) {
    const query = this.ctx.get('sessionQuery')
    if (!query) return { tokens: null, transcript: null }
    let tokens = null
    try {
      const obs = await query.observeSession(childId, { signal })
      const usage = obs?.projections?.values?.tokenUsage
      if (usage) tokens = { inputTokens: usage.uncachedInputTokens ?? 0, outputTokens: usage.outputTokens ?? 0, cacheReadTokens: usage.cacheReadTokens ?? 0, cacheWriteTokens: usage.cacheWriteTokens ?? 0 }
      obs?.[Symbol.dispose]?.()
    } catch (error) {
      this.logger.debug?.(`[insight] 读取子 Agent 用量失败: ${error.message}`)
    }
    let transcript = null
    try {
      const snapshot = await query.readSession(childId)
      const events = snapshot?.events ?? []
      const toolCalls = []
      const byCallId = new Map()
      const errors = []
      let finalText = ''
      let assistantMessages = 0
      for (const event of events) {
        if (event.type === 'tool/call') {
          const item = { seq: event.seq, at: new Date(event.time).toISOString(), name: event.data.name, args: truncate(redact(event.data.arguments ?? ''), 300), ok: null, result: null }
          byCallId.set(event.data.callId, item)
          toolCalls.push(item)
        } else if (event.type === 'tool/result') {
          const item = byCallId.get(event.data.message?.toolCallId)
          if (item) {
            item.ok = !event.data.message?.isError
            const text = (event.data.message?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('')
            item.result = truncate(redact(text), 300)
          }
        } else if (event.type === 'assistant/message') {
          const text = (event.data.message?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('')
          if (text) {
            assistantMessages++
            finalText = text
          }
        } else if (event.type === 'turn/end' && event.data.reason?.kind === 'error') {
          errors.push({ at: new Date(event.time).toISOString(), code: event.data.reason.error?.code, status: event.data.reason.error?.status, message: truncate(redact(event.data.reason.error?.message ?? ''), 400) })
        }
      }
      transcript = { eventCount: events.length, assistantMessages, toolCalls: toolCalls.slice(-80), finalText: truncate(redact(finalText), 4000), errors: errors.slice(-5) }
      if (!tokens) {
        // 投影不可用时，从事件里累计 usage
        const sum = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
        for (const event of events) {
          if (event.type !== 'assistant/message' || !event.data.usage) continue
          sum.inputTokens += event.data.usage.inputTokens ?? 0
          sum.outputTokens += event.data.usage.outputTokens ?? 0
          sum.cacheReadTokens += event.data.usage.cacheReadTokens ?? 0
          sum.cacheWriteTokens += event.data.usage.cacheWriteTokens ?? 0
        }
        if (sum.inputTokens || sum.outputTokens) tokens = sum
      }
    } catch (error) {
      this.logger.debug?.(`[insight] 读取子 Agent 会话失败: ${error.message}`)
    }
    return { tokens, transcript }
  }

  async _execute({ task, kase, parent, signal, evidence, contradictions, onUpdate, python }) {
    const outputDir = await ensureDir(this.store.agentDir(kase.id, task.id))
    task.outputDir = outputDir
    task.status = 'running'
    task.attempts += 1
    task.startedAt = nowIso()
    task.error = null
    onUpdate?.(task)
    let activation
    try {
      const prompt = await this._buildPrompt({ task, kase, evidence, outputDir, contradictions, python })
      await this.store.writeAgentArtifact(kase.id, task.id, 'prompt.md', prompt)
      activation = await this._start({ task, kase, parent, signal, prompt, outputDir })
    } catch (error) {
      if (isCapacityError(error)) {
        task.attempts -= 1
        task.status = 'pending'
        task.retryAfter = Date.now() + 1500
        task.startedAt = null
        return
      }
      task.status = 'failed'
      task.error = `子 Agent 启动失败: ${error.code ?? ''} ${error.message ?? error}`
      task.endedAt = nowIso()
      task.durationMs = Date.now() - Date.parse(task.startedAt)
      onUpdate?.(task)
      return
    }

    task.childId = activation.childId
    const startedMs = Date.now()
    task.startedAt = new Date(startedMs).toISOString()
    this.active.set(activation.childId, { caseId: kase.id, taskId: task.id, agentName: task.agentName, skill: task.skill, startedAt: task.startedAt })
    onUpdate?.(task)

    let timedOut = false
    let cancelled = false
    const disposeSafely = () => {
      try {
        const p = activation.dispose()
        return p && typeof p.catch === 'function' ? p.catch(() => {}) : Promise.resolve()
      } catch {
        return Promise.resolve()
      }
    }
    const timer = setTimeout(() => {
      timedOut = true
      void disposeSafely()
    }, task.timeoutMs)
    const onAbort = () => {
      cancelled = true
      void disposeSafely()
    }
    signal.addEventListener('abort', onAbort, { once: true })

    let result
    let failure
    try {
      result = await activation.result
    } catch (error) {
      failure = error
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      this.active.delete(activation.childId)
      await disposeSafely()
      const disposer = this.childDisposers.get(activation.childId)
      if (disposer) disposer()
    }

    const endedMs = Date.now()
    task.endedAt = new Date(endedMs).toISOString()
    task.durationMs = endedMs - startedMs
    const rawText = (result?.output ?? []).filter(b => b.type === 'text').map(b => b.text).join('')
    const { tokens, transcript } = await this._collectTranscript(activation.childId, signal)
    task.tokens = tokens
    if (transcript) await this.store.writeAgentArtifact(kase.id, task.id, 'transcript.json', transcript).catch(() => {})
    if (rawText) await this.store.writeAgentArtifact(kase.id, task.id, 'raw_output.txt', redact(rawText)).catch(() => {})

    if (failure) {
      task.status = 'failed'
      task.error = `子 Agent 结果捕获失败: ${failure.message ?? failure}`
      task.result = normalizeSubagentResult({}, { task, childId: activation.childId, durationMs: task.durationMs })
      onUpdate?.(task)
      return
    }

    let structured = result.structured
    let fromText = false
    if (structured === undefined || structured === null) {
      const parsed = extractJson(rawText)
      if (parsed && typeof parsed === 'object') {
        structured = parsed
        fromText = true
      }
    }
    const normalized = normalizeSubagentResult(structured ?? {}, { task, childId: activation.childId, durationMs: task.durationMs, rawText })
    const diag = diagnosticFailure(result.diagnostic)
    const turnError = transcript?.errors?.at(-1)
    const rateLimited = diag?.rateLimited || turnError?.status === 429 || /rate|limit|overload/i.test(turnError?.code ?? '')

    let status
    if (cancelled || signal.aborted) status = 'cancelled'
    else if (timedOut) status = 'timeout'
    else if (result.stopReason === 'aborted') status = 'cancelled'
    else if (structured && !fromText && result.stopReason === 'completed') status = normalized.status
    else if (structured) status = normalized.status === 'failed' ? 'failed' : 'partial'
    else if (result.stopReason === 'max-tokens') status = 'partial'
    else status = 'failed'

    task.result = normalized
    task.stopReason = result.stopReason
    if (result.diagnostic) task.diagnostic = result.diagnostic
    if (fromText) task.result.limitations.push('子 Agent 未通过 structured_output 提交结果，结构化内容来自最终文本解析，需复核。')
    if (status === 'timeout') task.error = `超过任务时限 ${formatDuration(task.timeoutMs)}，已中止`
    else if (status === 'cancelled') task.error = '任务被取消'
    else if (status === 'failed') task.error = result.diagnostic ?? turnError?.message ?? '子 Agent 未产出可用结果'
    else if (status === 'partial' && result.stopReason !== 'completed') task.error = `子 Agent 结束原因: ${result.stopReason}${result.diagnostic ? `（${result.diagnostic}）` : ''}`

    // 有限重试：限流与明确的瞬时错误可重试；取消/超时/等待数据不重试。
    const retryable = rateLimited || (status === 'failed' && result.stopReason === 'error' && !/refus|DEPTH|UNAUTHORIZED/i.test(`${diag?.code ?? ''} ${task.error}`))
    if (retryable && task.attempts < task.maxAttempts && !signal.aborted) {
      if (rateLimited) {
        this.rateLimitEvents++
        this.limit = Math.max(1, this.limit - 1)
        const wait = backoffMs(task.attempts, this.settings.rateLimitBackoffMs ?? 3000, 60000)
        this.pauseUntil = Math.max(this.pauseUntil, Date.now() + wait)
        this.logger.warn?.(`[insight] 子 Agent ${task.id} 触发限流，降低并发到 ${this.limit}，退避 ${wait} ms`)
      }
      task.status = 'pending'
      task.retryAfter = Date.now() + (rateLimited ? this.pauseUntil - Date.now() : backoffMs(task.attempts, 2000, 15000))
      task.error = `${task.error ?? '失败'}（将重试 ${task.attempts}/${task.maxAttempts}）`
      onUpdate?.(task)
      return
    }
    if (status === 'completed' || status === 'partial') this.limit = Math.min(this.settings.maxParallelAgents, this.limit + 1)
    task.status = status
    onUpdate?.(task)
  }

  /**
   * 运行本轮任务：有界并发 + 依赖 + 重型任务限流 + 队列。
   * 返回 { started, cancelled }。
   */
  async runTasks({ kase, plan, parent, signal, evidence, round, contradictions, onUpdate, python }) {
    const all = plan.tasks
    const roundTasks = all.filter(t => t.round === round && (t.status === 'pending' || t.status === 'running'))
    const heavyLimit = Math.max(1, this.settings.maxHeavyScripts)
    const jobs = new Map()
    this._jobs ??= new Map()
    const jobKey = task => `${kase.id}:${task.id}`
    let heavyRunning = 0
    let cancelled = false

    const onAbort = () => {
      cancelled = true
      for (const job of jobs.values()) job.cancel('cancelled')
    }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      while (true) {
        cancelBlocked(all)
        const cap = this.capacity(parent)
        const hostFree = cap.limit - cap.running
        const limit = Math.min(this.settings.maxParallelAgents, this.limit, Math.max(1, cap.limit))
        const ready = pickRunnable(roundTasks, { running: jobs.size, limit, heavyRunning, heavyLimit, runningTasks: [...jobs.values()].map(j => j.task), allTasks: all })
        let startedNow = 0
        for (const task of ready) {
          if (cancelled || signal.aborted) break
          if (Date.now() < this.pauseUntil) break
          if (task.retryAfter && Date.now() < task.retryAfter) continue
          if (this.capacity(parent).limit - this.capacity(parent).running <= 0) break
          const job = { caseId: kase.id, taskId: task.id, task, settled: null, cancel: null }
          if (task.heavy) heavyRunning++
          job.settled = this._execute({ task, kase, parent, signal, evidence, contradictions, onUpdate, python }).finally(() => {
            jobs.delete(task.id)
            this._jobs.delete(jobKey(task))
            if (task.heavy) heavyRunning--
          })
          job.cancel = () => {
            // 取消信号已由 _execute 监听（父 signal）；此处仅标记
            task.error ??= '任务被取消'
          }
          jobs.set(task.id, job)
          this._jobs.set(jobKey(task), job)
          startedNow++
        }
        if (jobs.size === 0) {
          const waiting = roundTasks.filter(t => t.status === 'pending' && t.retryAfter && Date.now() < t.retryAfter)
          if (waiting.length && !cancelled && !signal.aborted) {
            const wait = Math.min(...waiting.map(t => t.retryAfter)) - Date.now()
            await sleep(Math.max(200, Math.min(wait, 30000)), signal).catch(() => {})
            continue
          }
          break
        }
        await Promise.race([...jobs.values()].map(j => j.settled))
      }
    } finally {
      signal.removeEventListener('abort', onAbort)
    }

    // 仍未启动的任务（依赖未满足/被取消/无并发额度）标记为取消
    for (const task of roundTasks) {
      if (task.status === 'pending') {
        task.status = 'cancelled'
        task.error = cancelled || signal.aborted ? '诊断被中止' : '前置条件未满足，未执行'
        task.endedAt = nowIso()
        onUpdate?.(task)
      }
    }
    await Promise.allSettled([...jobs.values()].map(j => j.settled))
    return { started: roundTasks.filter(t => t.childId).length, cancelled: cancelled || signal.aborted }
  }

  /** 写入子 Agent 产物文件（供引擎在结果收集后保存标准化结果）。 */
  async saveResult(kase, task) {
    if (!task.result) return
    await this.store.writeAgentArtifact(kase.id, task.id, 'result.json', task.result).catch(() => {})
    const outputDir = task.outputDir ?? this.store.agentDir(kase.id, task.id)
    const resultMd = path.join(outputDir, 'result.md')
    try {
      await fsp.access(resultMd)
    } catch {
      const r = task.result
      const md = [
        `# ${task.id} · ${task.agentName}`,
        '',
        `- Skill：${task.skill ?? '通用分析'}`,
        `- 状态：${task.status}`,
        `- 分析目标：${r.analysis_target}`,
        `- 用时：${formatDuration(task.durationMs ?? 0)}`,
        `- Agent ID：${task.childId ?? '-'}`,
        '',
        '## 关键发现',
        ...(r.findings ?? []).map(f => `- ${f}`),
        '',
        '## 局限',
        ...(r.limitations ?? []).map(f => `- ${f}`),
        '',
      ].join('\n')
      await this.store.writeAgentArtifact(kase.id, task.id, 'result.md', md).catch(() => {})
    }
  }
}
