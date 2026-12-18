// LlmHelper：通过 DSH 已配置的模型（ctx.llm）完成主控 Agent 的语义决策调用。
// 说明：这些调用是“单次模型请求”（意图解释、Skill 路由、结果复核、结论综合），
//       不是子 Agent；真正的分析工作由真实的 DSH 子 Agent 完成。
import { backoffMs, extractJson, redact, sleep, toStr, truncate } from './util.js'

export class LlmError extends Error {
  constructor(message, { code, status, retryAfterMs } = {}) {
    super(message)
    this.name = 'LlmError'
    this.code = code
    this.status = status
    this.retryAfterMs = retryAfterMs
  }

  get isRateLimit() {
    return this.status === 429 || /rate|limit|overload|throttl|429/i.test(`${this.code ?? ''} ${this.message}`)
  }
}

export class LlmHelper {
  constructor({ ctx, config, logger = console }) {
    this.ctx = ctx
    this.config = config
    this.logger = logger
    this.calls = 0
    this.tokens = { inputTokens: 0, outputTokens: 0 }
  }

  get available() {
    return typeof this.ctx.get('llm') === 'object' && this.ctx.get('llm') !== null
  }

  /** 解析路由/复核调用使用的模型：优先插件配置，其次会话当前模型，最后 DSH 默认模型。 */
  resolveModel(session) {
    const override = this.config.routerModel
    if (override?.provider && override?.model) return { provider: override.provider, model: override.model, source: 'config' }
    const header = session?.requestHeader?.()?.config
    if (header?.provider && header?.model) return { provider: header.provider, model: header.model, reasoningEffort: header.reasoningEffort, source: 'session' }
    const fallback = this.ctx.get('agentDefaultModel')?.currentSelection?.()
    if (fallback?.provider && fallback?.model) return { provider: fallback.provider, model: fallback.model, reasoningEffort: fallback.reasoningEffort, source: 'default' }
    return null
  }

  /** 单次补全：返回 { text, usage, finish }。 */
  async complete({ system, user, session, signal, maxTokens, temperature = 0, timeoutMs }) {
    const llm = this.ctx.get('llm')
    if (!llm) throw new LlmError('当前 DSH 未提供 llm 服务，无法进行语义路由', { code: 'LLM_UNAVAILABLE' })
    const model = this.resolveModel(session)
    if (!model) throw new LlmError('无法解析可用模型（会话未开始请求且没有默认模型）', { code: 'MODEL_UNRESOLVED' })
    const messages = [{ role: 'user', content: [{ type: 'text', text: redact(user) }] }]
    const budget = Number(timeoutMs ?? this.config.llmTimeoutMs ?? 300000)
    const controller = new AbortController()
    let timedOut = false
    const onOuterAbort = () => controller.abort()
    if (signal) {
      if (signal.aborted) throw new LlmError('模型请求被中止', { code: 'ABORTED' })
      signal.addEventListener('abort', onOuterAbort, { once: true })
    }
    const timer = budget > 0 ? setTimeout(() => {
      timedOut = true
      controller.abort()
    }, budget) : undefined
    let text = ''
    let usage
    let finish
    try {
      const stream = llm.stream({
        provider: model.provider,
        model: model.model,
        ...(model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : {}),
        messages,
        system: redact(system),
        ...(maxTokens ? { maxTokens } : {}),
        ...(temperature === undefined ? {} : { temperature }),
        signal: controller.signal,
      })
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') text += chunk.text
        else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && !text) text = chunk.block.text
        else if (chunk.type === 'usage') usage = chunk.usage
        else if (chunk.type === 'finish') finish = chunk.reason
      }
    } catch (error) {
      if (timedOut) throw new LlmError(`模型请求超时（${budget} ms）`, { code: 'LLM_TIMEOUT' })
      throw error
    } finally {
      if (timer) clearTimeout(timer)
      signal?.removeEventListener?.('abort', onOuterAbort)
    }
    this.calls++
    if (usage) {
      this.tokens.inputTokens += usage.inputTokens ?? 0
      this.tokens.outputTokens += usage.outputTokens ?? 0
    }
    if (finish?.kind === 'error') {
      const f = finish.failure ?? {}
      throw new LlmError(f.message ?? '模型请求失败', { code: f.code, status: f.status, retryAfterMs: f.providerRetryAfterMs })
    }
    if (finish?.kind === 'aborted' || controller.signal.aborted) {
      if (timedOut) throw new LlmError(`模型请求超时（${budget} ms）`, { code: 'LLM_TIMEOUT' })
      throw new LlmError('模型请求被中止', { code: 'ABORTED' })
    }
    return { text, usage, finish, model }
  }

  /**
   * 结构化 JSON 输出：解析失败或校验失败时进行一次“修复”重试；限流时退避重试。
   * validate(data) 返回错误字符串数组（空数组表示通过）。
   */
  async completeJson({ system, user, session, signal, validate = () => [], maxTokens, label = 'json' }) {
    const maxAttempts = Math.max(1, (this.config.llmMaxRetries ?? 2) + 1)
    let lastError
    let prompt = user
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { text, model } = await this.complete({ system, user: prompt, session, signal, maxTokens })
        const data = extractJson(text)
        if (data === null || typeof data !== 'object') throw new LlmError('模型未返回可解析的 JSON 对象', { code: 'JSON_PARSE_FAILED' })
        const errors = validate(data) ?? []
        if (errors.length) throw new LlmError(`JSON 字段校验失败: ${errors.slice(0, 5).join('; ')}`, { code: 'JSON_INVALID' })
        return { data, text, model, attempts: attempt }
      } catch (error) {
        lastError = error
        if (error instanceof LlmError && error.code === 'ABORTED') throw error
        const rateLimited = error instanceof LlmError && error.isRateLimit
        this.logger.warn?.(`[insight][llm] ${label} 第 ${attempt} 次失败: ${error.message}`)
        if (attempt >= maxAttempts) break
        if (rateLimited) {
          const wait = error.retryAfterMs ?? backoffMs(attempt, 2000, 30000)
          this.logger.warn?.(`[insight][llm] 触发限流，退避 ${wait} ms`)
          await sleep(wait, signal)
          continue
        }
        if (error instanceof LlmError && error.code === 'JSON_PARSE_FAILED' || error instanceof LlmError && error.code === 'JSON_INVALID') {
          prompt = `${user}\n\n【重要】上一次输出无法被解析或缺少必需字段（${truncate(toStr(error.message), 300)}）。请只输出一个合法的 JSON 对象，不要输出任何解释文字或 Markdown 代码块之外的内容。`
          continue
        }
        if (error instanceof LlmError && error.code === 'LLM_TIMEOUT') {
          this.logger.warn?.(`[insight][llm] ${label} 超时，${attempt < maxAttempts ? '重试' : '放弃'}`)
          continue
        }
        // 其他错误：短暂退避后重试
        await sleep(backoffMs(attempt, 1000, 8000), signal)
      }
    }
    throw lastError ?? new LlmError('模型调用失败', { code: 'LLM_FAILED' })
  }
}
