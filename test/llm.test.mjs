import test from 'node:test'
import assert from 'node:assert/strict'
import { LlmHelper, LlmError } from '../lib/llm.js'

function fakeLlm(responses) {
  const api = {
    calls: [],
    stream(options) {
      const response = responses[this.calls.length]
      this.calls.push(options)
      if (!response) throw new Error('fake llm: no scripted response left')
      return (async function* () {
        if (response.error) {
          yield { type: 'finish', reason: { kind: 'error', failure: response.error } }
          return
        }
        yield { type: 'text-delta', index: 0, text: response.text }
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  return api
}

const session = { id: 's1', requestHeader: () => ({ config: { provider: 'p1', model: 'm1' } }) }
const silent = { debug() {}, info() {}, warn() {}, error() {} }

test('complete resolves model from session and redacts secrets', async () => {
  const llm = fakeLlm([{ text: 'hello' }])
  const helper = new LlmHelper({ ctx: { get: name => (name === 'llm' ? llm : undefined) }, config: { llmMaxRetries: 1 }, logger: silent })
  const result = await helper.complete({ system: 'sys api_key=secretvalue123456', user: 'token: abcdefghijklmnop', session })
  assert.equal(result.text, 'hello')
  assert.equal(result.model.provider, 'p1')
  assert.equal(llm.calls[0].provider, 'p1')
  assert.equal(llm.calls[0].model, 'm1')
  assert.ok(!llm.calls[0].system.includes('secretvalue123456'))
  assert.ok(!llm.calls[0].messages[0].content[0].text.includes('abcdefghijklmnop'))
  assert.equal(helper.tokens.inputTokens, 10)
})

test('config routerModel overrides session model', async () => {
  const llm = fakeLlm([{ text: 'x' }])
  const helper = new LlmHelper({ ctx: { get: () => llm }, config: { routerModel: { provider: 'p2', model: 'm2' } }, logger: silent })
  const result = await helper.complete({ system: 's', user: 'u', session })
  assert.equal(result.model.source, 'config')
  assert.equal(llm.calls[0].model, 'm2')
})

test('completeJson parses fenced JSON and repairs invalid output', async () => {
  const llm = fakeLlm([{ text: '这是结果：\n```json\n{"a": 1}\n```' }, { text: 'not json' }, { text: '{"a": 2}' }])
  const helper = new LlmHelper({ ctx: { get: () => llm }, config: { llmMaxRetries: 2 }, logger: silent })
  const first = await helper.completeJson({ system: 's', user: 'u', session, validate: () => [] })
  assert.deepEqual(first.data, { a: 1 })
  const second = await helper.completeJson({ system: 's', user: 'u', session, validate: () => [] })
  assert.deepEqual(second.data, { a: 2 })
  assert.equal(second.attempts, 2)
  assert.match(llm.calls[2].messages[0].content[0].text, /上一次输出无法被解析/)
})

test('completeJson backs off on rate limit and surfaces failure', async () => {
  const llm = fakeLlm([{ error: { message: 'rate limited', code: 'RATE_LIMIT', status: 429, providerRetryAfterMs: 5 } }, { text: '{"ok": true}' }])
  const helper = new LlmHelper({ ctx: { get: () => llm }, config: { llmMaxRetries: 2 }, logger: silent })
  const result = await helper.completeJson({ system: 's', user: 'u', session, validate: () => [] })
  assert.deepEqual(result.data, { ok: true })
  const failing = fakeLlm([{ error: { message: 'boom', code: 'SERVER', status: 500 } }, { error: { message: 'boom', code: 'SERVER', status: 500 } }])
  const helper2 = new LlmHelper({ ctx: { get: () => failing }, config: { llmMaxRetries: 1 }, logger: silent })
  await assert.rejects(() => helper2.completeJson({ system: 's', user: 'u', session, validate: () => [] }), error => {
    assert.ok(error instanceof LlmError)
    assert.equal(error.status, 500)
    return true
  })
})

test('completeJson fails fast on validation errors after retries', async () => {
  const llm = fakeLlm([{ text: '{"a":1}' }, { text: '{"a":1}' }])
  const helper = new LlmHelper({ ctx: { get: () => llm }, config: { llmMaxRetries: 1 }, logger: silent })
  await assert.rejects(() => helper.completeJson({ system: 's', user: 'u', session, validate: () => ['缺少字段'] }), /JSON 字段校验失败/)
})

test('missing llm service yields a clear error', async () => {
  const helper = new LlmHelper({ ctx: { get: () => undefined }, config: {}, logger: silent })
  assert.equal(helper.available, false)
  await assert.rejects(() => helper.complete({ system: 's', user: 'u', session }), /llm 服务/)
})
