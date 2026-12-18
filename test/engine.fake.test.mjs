// 引擎集成测试（模拟接口）：用假的 llm / subagents / sessions 服务驱动完整的诊断循环。
// 目的：在不启动 DSH 的情况下验证多轮动态诊断、并行调度、缺失数据追问、续诊、证据链、
//       防无限循环、失败隔离、限流重试、取消、完整性校验与报告输出。
// 说明：这是“模拟接口测试”，不是真实 DSH 子 Agent 运行；真实运行验证见 docs/TEST_REPORT.md。
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { InsightEngine } from '../lib/engine.js'
import { SkillRegistry } from '../lib/registry.js'
import { SettingsManager } from '../lib/config.js'
import { SubAgentManager } from '../lib/subagents.js'

const silent = { debug() {}, info() {}, warn() {}, error() {} }

function fakeLlm(responses) {
  const api = {
    calls: [],
    stream(options) {
      const response = responses[this.calls.length]
      this.calls.push(options)
      if (!response) throw new Error(`fake llm: no scripted response for call #${this.calls.length}`)
      const body = typeof response === 'string' ? response : JSON.stringify(response)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: body }
        yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 20 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  return api
}

function fakeSubagents({ results = {}, delay = 60, limit = 8, onStart, sequence = {}, pick } = {}) {
  const active = new Set()
  const started = []
  const attempts = new Map()
  const api = {
    started,
    attempts,
    capacityOf: () => ({ running: active.size, limit }),
    async startActivation(spec) {
      const text = spec.prompt[0].text
      const taskId = /任务 ID[：:】]?\s*(T\d+)/.exec(text)?.[1] ?? 'T?'
      const attempt = (attempts.get(taskId) ?? 0) + 1
      attempts.set(taskId, attempt)
      const childId = `child-${taskId}-${attempt}`
      started.push({ taskId, childId, at: Date.now(), name: spec.name, label: spec.label, cwd: spec.cwd, maxDepth: spec.maxDepth, delivery: spec.delivery, provider: spec.provider, hasSchema: !!spec.outputSchema, prompt: text })
      active.add(childId)
      onStart?.(spec, taskId)
      let settle
      const result = new Promise(resolve => {
        settle = resolve
      })
      const timer = setTimeout(() => {
        active.delete(childId)
        const scripted = pick ? pick(spec, taskId, attempt) : Array.isArray(sequence[taskId]) ? sequence[taskId][attempt - 1] : results[taskId]
        settle(scripted ?? { output: [{ type: 'text', text: '' }], structured: { status: 'completed', analysis_target: '默认目标', findings: [`${taskId} 默认发现`] }, stopReason: 'completed' })
      }, delay)
      return {
        childId,
        name: spec.name,
        result,
        dispose: async () => {
          clearTimeout(timer)
          if (active.delete(childId)) settle({ output: [], stopReason: 'aborted' })
        },
      }
    },
  }
  return api
}

async function harness({ responses, subagents, rowConfig = {} } = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-engine-'))
  const skills = path.join(root, 'skills')
  const data = path.join(root, 'data')
  const logs = path.join(root, 'logs')
  const host = path.join(root, 'host data')
  await fsp.mkdir(path.join(skills, 'alpha'), { recursive: true })
  await fsp.mkdir(path.join(skills, 'beta'), { recursive: true })
  await fsp.writeFile(path.join(skills, 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: 集群比对分析。用户提供两份集群输出时使用。\n---\n# Alpha\n按步骤分析。', 'utf8')
  await fsp.writeFile(path.join(skills, 'beta', 'SKILL.md'), '---\nname: beta\ndescription: 日志取证分析。用户提供 plog/slog 日志时使用。\n---\n# Beta\n按步骤分析。', 'utf8')
  await fsp.mkdir(path.join(logs, 'plog'), { recursive: true })
  await fsp.writeFile(path.join(logs, 'plog', 'device.log'), '2026-11-01 10:00:00 ERROR HCCL timeout\n')
  await fsp.mkdir(host, { recursive: true })
  await fsp.writeFile(path.join(host, 'cpuinfo.txt'), 'processor : 0\n')
  const registry = new SkillRegistry({ bundledDir: skills, dataDir: data })
  await registry.init()
  const settings = new SettingsManager({ rowConfig: { dataDir: data, maxParallelAgents: 3, maxHeavyScripts: 2, maxAutoRounds: 5, maxRetries: 1, rateLimitBackoffMs: 1, ...rowConfig }, logger: silent })
  await settings.init()
  const llm = fakeLlm(responses ?? [])
  const subs = subagents ?? fakeSubagents()
  const session = id => ({ id, requestHeader: () => ({ config: { provider: 'fake', model: 'fake-model' } }) })
  const services = { llm, subagents: subs, sessions: { get: id => session(id) }, agents: { get: () => undefined, list: () => [] } }
  const listeners = []
  const ctx = {
    get: name => services[name],
    on: (event, listener) => {
      listeners.push({ event, listener })
      return () => listeners.splice(listeners.indexOf(listener), 1)
    },
  }
  const engine = new InsightEngine({ ctx, settings, logger: silent, registry })
  await engine.init()
  const parent = id => ({ id, session: session(id), ctx: { tools: { restrict: () => () => {} } } })
  return { root, skills, data, logs, host, registry, settings, llm, subs, engine, parent, listeners, cleanup: () => fsp.rm(root, { recursive: true, force: true }) }
}

const interpret = (primary, extra = {}) => ({ primary, summary: `意图:${primary}`, ...extra })
const route = (overrides = {}) => ({ intent: '定位性能差异', scenario: '训练', domain: 'AI 计算', selected_skills: [], next_action: 'dispatch', ...overrides })
const review = (overrides = {}) => ({ summary: '阶段结论', confirmed: [], likely: [], hypotheses: [], excluded: [], unknown: [], contradictions: [], root_causes: [], recommendations: [], verification: [], missing_data: [], next: { action: 'conclude', reason: '证据充分' }, ...overrides })
const skill = (name, extra = {}) => ({ name, fit: 'high', reason: `有${name}需要的数据`, objective: `使用 ${name} 分析`, ...extra })

test('multi-skill parallel diagnosis: real overlap, evidence chain and reports', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'),
      route({ selected_skills: [skill('alpha'), skill('beta')], parallel_tasks: ['alpha', 'beta'], selection_reason: ['两个独立方向'] }),
      review({
        summary: '集群 B 慢主要由 rank 3 引起。',
        confirmed: [{ title: 'rank 3 存在下发空窗', evidenceIds: ['E001'] }],
        root_causes: [{ title: 'rank 3 Host 下发延迟', confidence: 'confirmed', evidenceIds: ['E001'], impact: '+300ms', fix: '调整绑核', risk: '需授权', verification: '复测' }],
        recommendations: ['调整绑核'],
        verification: ['同负载复测'],
      }),
    ],
    subagents: fakeSubagents({
      delay: 80,
      results: {
        T01: { output: [], structured: { status: 'completed', analysis_target: '集群比对', findings: ['集群 B 单步 800ms'], evidence: [{ origin: 'tool', file: 'cluster.db', location: 'step 表', summary: '集群 B 单步 800ms', metric_name: 'step', metric_value: '800', metric_unit: 'ms', confidence: 'high' }], confirmed_facts: ['集群 B 更慢'], hypotheses: [{ text: 'rank 3 慢', needs: 'Host 数据' }], confidence: 'high', output_files: ['D:/case/T01/report.html'] }, stopReason: 'completed' },
        T02: { output: [], structured: { status: 'completed', analysis_target: '日志取证', findings: ['rank 3 HCCL 超时'], evidence: [{ origin: 'file', file: 'plog/device.log', location: 'L1', summary: 'rank 3 HCCL 超时', excerpt: 'ERROR HCCL timeout', confidence: 'high' }], excluded_causes: ['驱动崩溃'], limitations: ['仅覆盖一台设备'], confidence: 'medium' }, stopReason: 'completed' },
      },
    }),
  })
  const result = await h.engine.analyze({ message: '帮我分析这个集群为什么训练慢', dataPaths: [h.logs], parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.equal(result.status, 'concluded')
  assert.equal(result.outcome, 'concluded')
  assert.equal(result.subagents.length, 2)
  assert.notEqual(result.subagents[0].agent_id, result.subagents[1].agent_id)
  assert.equal(result.parallelism.max_concurrent, 2, 'two subagents ran at the same time')
  assert.equal(result.parallelism.overlaps.length, 1)
  assert.ok(result.parallelism.overlaps[0].overlapMs > 0)
  assert.equal(result.evidence_count, 2)
  const detail = await h.engine.caseDetail(result.case_id)
  const toolEvidence = detail.evidence.find(e => e.origin === 'tool')
  assert.equal(toolEvidence.source.skill, 'alpha', 'evidence keeps the originating skill')
  assert.equal(toolEvidence.source.agentName, 'alpha 分析 Agent', 'evidence keeps the originating subagent')
  assert.equal(toolEvidence.source.taskId, 'T01')
  assert.equal(toolEvidence.source.file, 'cluster.db')
  assert.deepEqual(result.selected_skills.sort(), ['alpha', 'beta'])
  assert.equal(result.root_causes[0].confidence, 'confirmed')
  // real subagent activation parameters
  assert.equal(h.subs.started.length, 2)
  for (const s of h.subs.started) {
    assert.equal(s.provider, 'spawn')
    assert.equal(s.delivery, 'caller')
    assert.equal(s.maxDepth, 1)
    assert.equal(s.hasSchema, true)
    assert.ok(s.cwd.includes(path.join('agents', s.taskId)), 'each subagent has its own output dir')
    assert.match(s.prompt, /执行纪律/)
    assert.match(s.prompt, /不得创建下级 Agent/)
  }
  // persisted artifacts
  assert.equal(detail.case.status, 'concluded')
  assert.equal(detail.evidence.length, 2)
  assert.equal(detail.case.hypotheses.some(x => x.text === 'rank 3 慢'), true)
  for (const file of Object.values(result.report_files)) assert.ok(await fsp.stat(file).then(s => s.size > 0))
  assert.match(await fsp.readFile(result.report_files.html, 'utf8'), /智析诊断报告/)
  assert.ok(await fsp.stat(path.join(result.case_dir, 'agents', 'T01', 'prompt.md')))
  assert.ok(await fsp.stat(path.join(result.case_dir, 'agents', 'T01', 'result.json')))
  assert.ok(await fsp.stat(path.join(result.case_dir, 'evidence.json')))
  assert.ok(await fsp.stat(path.join(result.case_dir, 'task_plan.json')))
  assert.match(result.text, /【当前诊断进展】/)
  await h.cleanup()
})

test('missing data is requested, then continuation with new data reuses the case', async () => {
  const responses = [
    interpret('new_diagnosis'),
    route({ next_action: 'ask_user', missing_required_data: [{ name: 'Host 采集数据', priority: 'P0', reason: '验证下发延迟', hypothesis: 'Host 下发慢', data_kinds: ['host-snapshot'], name_patterns: ['cpuinfo|interrupts'] }] }),
    review({ summary: '需要 Host 数据验证下发延迟。', next: { action: 'ask_user', reason: '缺少 Host 数据' }, missing_data: [{ name: 'Host 采集数据', priority: 'P0', reason: '验证下发延迟', data_kinds: ['host-snapshot'], how_to_collect: '在目标 Linux 主机执行采集脚本（需 root）' }] }),
  ]
  const h = await harness({
    responses,
    subagents: fakeSubagents({
      results: { T01: { output: [], structured: { status: 'completed', analysis_target: 'Host 分析', findings: ['存在下发空窗'], evidence: [{ origin: 'file', file: 'cpuinfo.txt', location: 'L1', summary: 'CPU 频率未达标', confidence: 'high' }] }, stopReason: 'completed' } },
    }),
  })
  responses.push(interpret('provide_data', { data_paths: [h.host] }), route({ selected_skills: [skill('beta', { input_paths: [h.host], objective: '分析 Host 数据' })] }), review({ summary: 'Host 存在下发空窗。', confirmed: [{ title: 'Host 下发空窗', evidenceIds: ['E001'] }] }))
  const parent = h.parent('session-1')
  const first = await h.engine.analyze({ message: '训练很慢，帮我分析', dataPaths: [h.logs], parent, signal: new AbortController().signal })
  assert.equal(first.status, 'waiting_for_data')
  assert.equal(first.missing_data.length, 1)
  assert.equal(first.missing_data[0].name, 'Host 采集数据')
  assert.equal(first.missing_data[0].priority, 'P0')
  assert.match(first.missing_data[0].howToCollect, /Linux/)
  assert.ok(first.ask_user_question?.questions?.[0]?.options?.length === 5)
  assert.equal(first.subagents.length, 0, 'nothing to run before data arrives')

  const second = await h.engine.analyze({ message: `新的日志在 ${h.host}`, parent, signal: new AbortController().signal })
  assert.equal(second.case_id, first.case_id, 'continues the same case')
  assert.equal(second.created, false)
  assert.equal(second.status, 'concluded')
  assert.equal(second.rounds_run, 2)
  assert.equal(second.subagents.length, 1, 'only the new task ran')
  const detail = await h.engine.caseDetail(first.case_id)
  assert.equal(detail.case.inputs.length, 2)
  assert.equal(detail.missingData.find(m => m.name === 'Host 采集数据').status, 'provided')
  assert.equal(detail.evidence.length, 1)
  await h.cleanup()
})

test('data that already exists satisfies a request without asking the user', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'),
      route({ next_action: 'ask_user', missing_required_data: [{ name: '设备日志', priority: 'P1', data_kinds: ['device-log'] }] }),
      review({ next: { action: 'ask_user', reason: '缺少日志' }, missing_data: [{ name: '设备日志', data_kinds: ['device-log'] }] }),
    ],
  })
  const result = await h.engine.analyze({ message: '分析这个目录', dataPaths: [h.logs], parent: h.parent('session-1'), signal: new AbortController().signal })
  const detail = await h.engine.caseDetail(result.case_id)
  const item = detail.missingData.find(m => m.name === '设备日志')
  assert.equal(item.status, 'provided')
  assert.ok(item.foundAt)
  assert.equal(result.missing_data.length, 0)
  await h.cleanup()
})

test('user says data is unavailable: it is never requested again', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'),
      route({ next_action: 'ask_user', missing_required_data: [{ name: 'Host 采集数据', priority: 'P0', data_kinds: ['host-snapshot'] }] }),
      review({ next: { action: 'ask_user', reason: '缺少 Host 数据' } }),
      interpret('cannot_provide', { unavailable_data: ['Host 采集数据'] }),
      route({ next_action: 'ask_user', missing_required_data: [{ name: '宿主机采集包', priority: 'P0', data_kinds: ['host-snapshot'] }] }),
      review({ summary: '基于现有信息给出阶段性结论。', next: { action: 'ask_user', reason: '仍缺 Host 数据' }, missing_data: [{ name: 'Host 采集数据', data_kinds: ['host-snapshot'] }] }),
    ],
  })
  const parent = h.parent('session-1')
  const first = await h.engine.analyze({ message: '训练慢', parent, signal: new AbortController().signal })
  assert.equal(first.status, 'waiting_for_data')
  const second = await h.engine.analyze({ message: 'Host 数据我无法提供', parent, signal: new AbortController().signal })
  assert.equal(second.missing_data.length, 0, 'no repeated request')
  assert.equal(second.status, 'paused')
  const detail = await h.engine.caseDetail(first.case_id)
  assert.equal(detail.missingData.filter(m => m.status === 'requested').length, 0)
  assert.ok(detail.missingData.some(m => m.status === 'unavailable'))
  await h.cleanup()
})

test('generic analysis when no skill matches, with explicit boundary', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'),
      route({ next_action: 'generic_analysis', notes: '没有匹配合适的 Skill', candidate_skills: [{ name: 'alpha', fit: 'low', reason: '不匹配' }] }),
      review({ summary: '通用分析结论。' }),
    ],
  })
  const result = await h.engine.analyze({ message: '帮我看看这个陌生系统的问题', parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.equal(result.status, 'concluded')
  assert.equal(result.subagents.length, 1)
  assert.equal(result.subagents[0].skill, null)
  assert.match(h.subs.started[0].prompt, /没有匹配合适的 Skill/)
  await h.cleanup()
})

test('unrelated message does not create a case', async () => {
  const h = await harness({ responses: [interpret('unrelated', { summary: '普通对话' })] })
  const result = await h.engine.analyze({ message: '你好，今天天气怎么样？', parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.equal(result.status, 'not_a_diagnosis')
  assert.equal((await h.engine.store.list({})).length, 0)
  assert.equal(h.llm.calls.length, 1)
  await h.cleanup()
})

test('contradicting subagent conclusions trigger a review agent', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'),
      route({ selected_skills: [skill('alpha'), skill('beta')] }),
      review({ summary: '存在分歧。', contradictions: [{ between: ['T01', 'T02'], description: 'rank 3 是否为慢卡结论相反', resolution: 'unresolved' }], next: { action: 'review_conflict', reason: '需要复核' } }),
      review({ summary: '分歧已解决：T01 的统计口径不包含 warmup。', contradictions: [{ between: ['T01', 'T02'], description: 'rank 3 是否为慢卡结论相反', resolution: 'resolved', note: '口径差异' }] }),
    ],
    subagents: fakeSubagents({
      results: {
        T03: { output: [], structured: { status: 'completed', analysis_target: '复核分歧', findings: ['T01 未排除 warmup'], evidence: [{ origin: 'tool', file: 'cluster.db', location: 'step 表', summary: '排除 warmup 后 rank 3 不慢', confidence: 'medium' }] }, stopReason: 'completed' },
      },
    }),
  })
  const result = await h.engine.analyze({ message: '分析集群差异', parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.equal(result.status, 'concluded')
  assert.equal(result.subagents.length, 3)
  assert.equal(result.subagents[2].agent_name, '结果复核 Agent')
  assert.match(h.subs.started[2].prompt, /结果复核子 Agent/)
  assert.equal(result.contradictions[0].resolution, 'resolved')
  await h.cleanup()
})

test('loop stops when no new tasks or evidence appear (anti-infinite-loop)', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'),
      route({ selected_skills: [skill('alpha')] }),
      review({ next: { action: 'dispatch', reason: '继续' }, summary: '证据不足' }),
      route({ selected_skills: [skill('alpha')] }),
      review({ next: { action: 'dispatch', reason: '继续' }, summary: '仍不足' }),
    ],
    subagents: fakeSubagents({ results: { T01: { output: [], structured: { status: 'completed', analysis_target: 'x', findings: ['没有证据的发现'] }, stopReason: 'completed' } } }),
  })
  const result = await h.engine.analyze({ message: '分析', parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.equal(result.outcome, 'no_new_tasks')
  assert.equal(result.rounds_run, 2)
  assert.equal(result.subagents.length, 1, 'same task with unchanged inputs is not repeated')
  assert.equal(h.llm.calls.length, 5)
  await h.cleanup()
})

test('one failing subagent does not stop the others', async () => {
  const h = await harness({
    responses: [interpret('new_diagnosis'), route({ selected_skills: [skill('alpha'), skill('beta')] }), review({ summary: '部分完成。' })],
    subagents: fakeSubagents({
      results: {
        T01: { output: [], stopReason: 'error', diagnostic: 'Subagent failure (code: SERVER; HTTP status: 500)' },
        T02: { output: [], structured: { status: 'completed', analysis_target: '日志', findings: ['发现异常'], evidence: [{ origin: 'file', file: 'a.log', location: 'L1', summary: '异常', confidence: 'high' }] }, stopReason: 'completed' },
      },
    }),
  })
  const result = await h.engine.analyze({ message: '分析', parent: h.parent('session-1'), signal: new AbortController().signal })
  const byId = Object.fromEntries(result.subagents.map(s => [s.task_id, s]))
  assert.equal(byId.T01.status, 'failed')
  assert.match(byId.T01.error, /500/)
  assert.equal(byId.T02.status, 'completed')
  assert.equal(result.status, 'concluded')
  assert.equal(result.evidence_count, 1)
  await h.cleanup()
})

test('rate-limited subagent is retried with reduced concurrency', async () => {
  const h = await harness({
    responses: [interpret('new_diagnosis'), route({ selected_skills: [skill('alpha')] }), review({ summary: '完成。' })],
    subagents: fakeSubagents({
      delay: 10,
      sequence: {
        T01: [
          { output: [], stopReason: 'error', diagnostic: 'Subagent failure (code: RATE_LIMIT; HTTP status: 429)' },
          { output: [], structured: { status: 'completed', analysis_target: 'x', findings: ['重试后成功'] }, stopReason: 'completed' },
        ],
      },
    }),
  })
  const result = await h.engine.analyze({ message: '分析', parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.equal(result.subagents.length, 1)
  assert.equal(result.subagents[0].status, 'completed')
  assert.equal(h.subs.attempts.get('T01'), 2)
  await h.cleanup()
})

test('heavy tasks are throttled separately from subagent concurrency', async () => {
  const h = await harness({
    rowConfig: { maxHeavyScripts: 1 },
    responses: [interpret('new_diagnosis'), route({ selected_skills: [skill('alpha'), skill('beta')] }), review({ summary: '完成。' })],
    subagents: fakeSubagents({ delay: 60 }),
  })
  // mark both skills heavy
  for (const e of h.registry.routable()) e.inferred.heavy = { value: true, basis: ['test'] }
  const result = await h.engine.analyze({ message: '分析', parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.equal(result.subagents.length, 2)
  assert.equal(result.parallelism.max_concurrent, 1, 'heavy tasks run one at a time')
  await h.cleanup()
})

test('cancellation stops subagents and keeps the case resumable', async () => {
  const controller = new AbortController()
  const h = await harness({
    responses: [interpret('new_diagnosis'), route({ selected_skills: [skill('alpha')] })],
    subagents: fakeSubagents({ delay: 1000 }),
  })
  const promise = h.engine.analyze({ message: '分析', parent: h.parent('session-1'), signal: controller.signal })
  setTimeout(() => controller.abort(), 50)
  const result = await promise
  assert.equal(result.status, 'cancelled')
  const detail = await h.engine.caseDetail(result.case_id)
  assert.equal(detail.case.status, 'active')
  assert.equal(detail.tasks[0].status, 'cancelled')
  await h.cleanup()
})

test('input modification during analysis is detected', async () => {
  const h = await harness({
    responses: [interpret('new_diagnosis'), route({ selected_skills: [skill('beta')] }), review({ summary: '完成。' })],
    subagents: fakeSubagents({
      delay: 20,
      onStart: async () => {
        await fsp.writeFile(path.join(h.logs, 'plog', 'device.log'), 'modified by script\n')
      },
    }),
  })
  const result = await h.engine.analyze({ message: '分析', dataPaths: [h.logs], parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.ok(result.integrity_warnings?.length >= 1)
  assert.equal(result.integrity_warnings[0].path, h.logs)
  assert.ok(result.integrity_warnings[0].counts.modified >= 1)
  await h.cleanup()
})

test('cases are isolated between sessions', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'), route({ selected_skills: [skill('alpha')] }), review({ summary: 'A 结论。' }),
      interpret('new_diagnosis'), route({ selected_skills: [skill('beta')] }), review({ summary: 'B 结论。' }),
    ],
    subagents: fakeSubagents({
      pick: spec => (spec.label.startsWith('alpha')
        ? { output: [], structured: { status: 'completed', analysis_target: 'A', findings: ['A 发现'], evidence: [{ origin: 'tool', file: 'a', location: 'x', summary: 'A 证据', confidence: 'high' }] }, stopReason: 'completed' }
        : { output: [], structured: { status: 'completed', analysis_target: 'B', findings: ['B 发现'], evidence: [{ origin: 'tool', file: 'b', location: 'x', summary: 'B 证据', confidence: 'high' }] }, stopReason: 'completed' }),
    }),
  })
  const a = await h.engine.analyze({ message: '问题 A', dataPaths: [h.logs], parent: h.parent('session-A'), signal: new AbortController().signal })
  const b = await h.engine.analyze({ message: '问题 B', parent: h.parent('session-B'), signal: new AbortController().signal })
  assert.notEqual(a.case_id, b.case_id)
  const da = await h.engine.caseDetail(a.case_id)
  const db = await h.engine.caseDetail(b.case_id)
  assert.equal(da.evidence.some(e => e.summary === 'B 证据'), false)
  assert.equal(db.evidence.some(e => e.summary === 'A 证据'), false)
  assert.equal(da.case.inputs.length, 1)
  assert.equal(db.case.inputs.length, 0)
  const listA = await h.engine.caseCommand({ command: 'list', sessionId: 'session-A' })
  assert.equal(listA.cases.length, 1)
  await h.cleanup()
})

test('subagent timeout is enforced', async () => {
  const h = await harness({})
  const manager = new SubAgentManager({ ctx: { get: name => (name === 'subagents' ? h.subs : name === 'sessions' ? { get: () => undefined } : undefined), on: () => () => {} }, settings: h.settings, logger: silent, registry: h.registry, store: h.engine.store })
  const kase = await h.engine.store.create({ problem: 'p' })
  const evidence = await (async () => {
    const { EvidenceManager } = await import('../lib/evidence.js')
    return new EvidenceManager(h.engine.store, kase.id).load()
  })()
  const task = { id: 'T99', round: 1, agentName: '超时 Agent', skill: null, objective: 'x', reason: 'r', inputPaths: [], hypotheses: [], dependsOn: [], heavy: false, status: 'pending', attempts: 0, maxAttempts: 1, timeoutMs: 30, key: 'k' }
  h.subs.startActivation = () => {
    let settle
    const result = new Promise(resolve => {
      settle = resolve
    })
    return Promise.resolve({ childId: 'child-timeout', name: 'n', result, dispose: async () => settle({ output: [], stopReason: 'aborted' }) })
  }
  await manager._execute({ task, kase, parent: h.parent('session-1'), signal: new AbortController().signal, evidence })
  assert.equal(task.status, 'timeout')
  assert.match(task.error, /时限/)
  await h.cleanup()
})

test('qualified data requests are only closed by the reviewer judgement', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'),
      route({ next_action: 'ask_user', missing_required_data: [{ name: '集群 A/B 主机快照归属及节点-Rank-设备映射', priority: 'P1', reason: '需要把 host 数据归属到集群', data_kinds: ['host-snapshot'] }] }),
      review({ summary: '现有 host 文件无法归属到 A/B。', next: { action: 'ask_user', reason: '缺少归属映射' }, data_sufficiency: [{ name: '集群 A/B 主机快照归属及节点-Rank-设备映射', sufficient: false, note: 'host 文件无主机名与集群标签' }], missing_data: [{ name: '集群 A/B 主机快照归属及节点-Rank-设备映射', priority: 'P1', data_kinds: ['host-snapshot'] }] }),
      interpret('continue'),
      route({ next_action: 'ask_user' }),
      review({ summary: '已能从现有数据判断归属。', next: { action: 'ask_user', reason: '确认' }, data_sufficiency: [{ name: '集群 A/B 主机快照归属及节点-Rank-设备映射', sufficient: true, note: '日志中包含主机名与集群标签' }] }),
    ],
  })
  const parent = h.parent('session-1')
  const first = await h.engine.analyze({ message: '分析集群差异', dataPaths: [h.host], parent, signal: new AbortController().signal })
  assert.equal(first.missing_data.length, 1, 'kind match alone does not satisfy a qualified request')
  const second = await h.engine.analyze({ message: '继续分析', parent, signal: new AbortController().signal })
  assert.equal(second.missing_data.length, 0)
  const detail = await h.engine.caseDetail(first.case_id)
  assert.equal(detail.missingData[0].status, 'provided')
  assert.match(detail.missingData[0].resolutionNote, /复核判断/)
  await h.cleanup()
})

test('unresolved subagent conflicts are reviewed even when the reviewer chooses conclude', async () => {
  const h = await harness({
    responses: [
      interpret('new_diagnosis'),
      route({ selected_skills: [skill('alpha'), skill('beta')] }),
      review({ summary: '存在分歧但模型选择结束。', contradictions: [{ between: ['T01', 'T02'], description: 'rank 3 是否为慢卡结论相反', resolution: 'unresolved' }], next: { action: 'conclude', reason: '证据充分' } }),
      review({ summary: '分歧已解决。', contradictions: [{ between: ['T01', 'T02'], description: 'rank 3 是否为慢卡结论相反', resolution: 'resolved', note: '口径差异' }] }),
    ],
    subagents: fakeSubagents({ results: { T03: { output: [], structured: { status: 'completed', analysis_target: '复核', findings: ['口径差异'] }, stopReason: 'completed' } } }),
  })
  const result = await h.engine.analyze({ message: '分析集群差异', parent: h.parent('session-1'), signal: new AbortController().signal })
  assert.equal(result.subagents.length, 3, 'a review agent was dispatched')
  assert.equal(result.subagents[2].agent_name, '结果复核 Agent')
  assert.equal(result.status, 'concluded')
  await h.cleanup()
})

test('skills and case management commands work', async () => {
  const h = await harness({})
  const list = await h.engine.skillsCommand({ action: 'list' })
  assert.equal(list.skills.length, 2)
  const show = await h.engine.skillsCommand({ action: 'show', name: 'alpha' })
  assert.equal(show.skill.name, 'alpha')
  const disable = await h.engine.skillsCommand({ action: 'disable', name: 'alpha' })
  assert.equal(disable.enabled, false)
  assert.equal(h.registry.routable().length, 1)
  const kase = await h.engine.store.create({ problem: 'p', sessionId: 'session-1' })
  const viewEvidence = await h.engine.caseCommand({ caseId: kase.id, command: 'evidence' })
  assert.equal(viewEvidence.status, 'ok')
  assert.deepEqual(viewEvidence.evidence, [])
  const viewAgents = await h.engine.caseCommand({ caseId: kase.id, command: 'agents' })
  assert.equal(viewAgents.status, 'ok')
  const ended = await h.engine.caseCommand({ caseId: kase.id, command: 'end' })
  assert.equal(ended.status, 'ok')
  const status = await h.engine.status({ sessionId: 'session-1' })
  assert.equal(status.case.status, 'ended')
  const removed = await h.engine.caseCommand({ caseId: kase.id, command: 'delete', args: { confirm: true } })
  assert.equal(removed.status, 'ok')
  assert.equal((await h.engine.store.list({})).length, 0)
  await h.cleanup()
})
