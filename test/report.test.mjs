import test from 'node:test'
import assert from 'node:assert/strict'
import { buildReportModel, lintConclusions, renderMarkdown, renderHtml, renderJson, redactModel } from '../lib/report.js'
import { normalizeSubagentResult, SUBAGENT_OUTPUT_SCHEMA } from '../lib/schema.js'

const evidence = [
  { id: 'E001', origin: 'file', confidence: 'high', summary: 'rank 3 HCCL 超时', source: { file: 'D:/logs/a.log', location: 'L120', skill: 'issue-analyzer', agentName: '日志分析 Agent', taskId: 'T01' }, supports: ['H001'], refutes: [], excerpt: '<script>alert(1)</script> timeout', metric: { name: 'step', value: 800, unit: 'ms' }, analyzedAt: '2026-01-01T00:00:00.000Z' },
  { id: 'E002', origin: 'user_statement', confidence: 'medium', summary: '驱动版本不一样', source: {}, supports: ['H002'], refutes: [], analyzedAt: '2026-01-01T00:00:00.000Z' },
  { id: 'E003', origin: 'tool', confidence: 'high', summary: '集群 B 单步 800ms', source: { skill: 'cluster-compare', agentName: '集群比对 Agent', taskId: 'T02' }, supports: ['H001'], refutes: [], analyzedAt: '2026-01-01T00:00:00.000Z' },
]

function model(overrides = {}) {
  const kase = {
    id: 'CASE-20260101-0001',
    title: '集群性能不一致',
    problem: '同一个训练任务两个集群性能不一致',
    goal: '定位根因',
    status: 'concluded',
    createdAt: '2026-01-01T00:00:00.000Z',
    concludedAt: '2026-01-01T01:00:00.000Z',
    sessions: ['session-1'],
    inputs: [{ path: 'D:/logs', kind: 'dir', addedAt: '2026-01-01T00:00:00.000Z', digest: 'd1' }],
    userFacts: [{ id: 'F001', text: '驱动版本不一样', at: '2026-01-01T00:00:00.000Z' }],
    exclusions: [{ kind: 'direction', target: '网络链路', at: '2026-01-01T00:00:00.000Z' }],
    rounds: [{ n: 1, startedAt: '2026-01-01T00:00:00.000Z', endedAt: '2026-01-01T00:30:00.000Z', route: { intent: '定位差异', scenario: '训练', domain: 'AI 计算', selected_skills: [{ name: 'cluster-compare', fit: 'high', reason: '两份集群数据' }] }, outcome: 'concluded' }],
    hypotheses: [{ id: 'H001', text: 'rank 3 通信异常', status: 'open', evidenceIds: ['E001'] }],
    reportVersions: [],
    stats: { rounds: 1 },
    notes: [],
  }
  const plan = {
    tasks: [
      { id: 'T01', round: 1, agentName: '日志分析 Agent', skill: 'issue-analyzer', objective: '分析日志', reason: '有设备日志', status: 'completed', childId: 'child-1', startedAt: '2026-01-01T00:01:00.000Z', endedAt: '2026-01-01T00:11:00.000Z', durationMs: 600000, inputPaths: ['D:/logs'], result: { findings: ['rank 3 超时'], output_files: ['D:/case/agents/T01/report.html'], limitations: ['仅覆盖 rank 3'] } },
      { id: 'T02', round: 1, agentName: '集群比对 Agent', skill: 'cluster-compare', objective: '比对集群', reason: '两份集群数据', status: 'partial', childId: 'child-2', startedAt: '2026-01-01T00:02:00.000Z', endedAt: '2026-01-01T00:08:00.000Z', durationMs: 360000, inputPaths: ['D:/logs'], result: { findings: ['集群 B 慢 300ms'] } },
    ],
  }
  const missing = [{ id: 'M001', key: 'host', name: 'Host 采集数据', priority: 'P0', reason: '验证下发延迟', hypothesis: 'H001', howToCollect: '在目标 Linux 主机执行 …', alternatives: ['msprof'], status: 'requested', requestedAt: '2026-01-01T00:20:00.000Z', requestedBy: ['T01'] }]
  const conclusion = lintConclusions({
    summary: '集群 B 的 rank 3 存在 Host 下发延迟。',
    confirmed: [{ title: 'rank 3 存在下发空窗', evidenceIds: ['E001', 'E003'] }],
    likely: [{ title: '驱动版本差异', evidenceIds: ['E002'], confidence: 'confirmed' }],
    hypotheses: [{ title: 'NUMA 跨节点', evidenceIds: [] }],
    excluded: [{ title: '网络链路故障', evidenceIds: ['E003'] }],
    unknown: [{ title: '存储瓶颈', reason: '无数据' }],
    contradictions: [{ between: ['T01', 'T02'], description: '对 rank 3 是否慢卡结论不一致', resolution: 'unresolved' }],
    rootCauses: [{ title: 'rank 3 Host 下发延迟', confidence: 'confirmed', evidenceIds: ['E001'], impact: '单步 +300ms', fix: '调整绑核', risk: '需授权', verification: '同负载复测' }],
    recommendations: ['调整 rank 3 绑核'],
    verification: ['同负载复采 3 轮'],
  }, evidence)
  const dataResult = { items: [{ path: 'D:/logs', exists: true, kind: 'dir', bytes: 1024, fileCount: 3, timeRange: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T00:10:00.000Z' }, datasets: [{ kind: 'device-log', label: '设备/系统/框架日志', confidence: 'medium', path: 'D:/logs' }], notes: [], digest: 'd1' }] }
  return buildReportModel({ kase, plan, evidence, missing, conclusion, dataResult, version: 1, ...overrides })
}

test('lint downgrades conclusions without verifiable evidence', () => {
  const m = model()
  const c = m.conclusion
  assert.equal(c.likely[0].confidence, 'likely', 'user statement alone cannot confirm')
  assert.equal(c.hypotheses[0].confidence, 'hypothesis', 'no evidence → hypothesis')
  assert.ok(c.lintIssues.length >= 2)
  assert.deepEqual(c.rootCauses[0].evidenceIds, ['E001'])
})

test('markdown report has all required sections and evidence references', () => {
  const md = renderMarkdown(model())
  for (const title of ['一、问题概述', '二、诊断结论摘要', '三、用户环境及业务信息', '四、输入数据与完整性说明', '五、诊断流程', '六、使用的 Skill 及子 Agent', '七、关键发现', '八、证据链', '九、根因分析', '十、已排除的问题', '十一、待验证的问题', '十二、解决建议', '十三、验证方案', '十四、后续需要补充的数据', '十五、专项报告及附件']) {
    assert.ok(md.includes(title), `missing section ${title}`)
  }
  assert.ok(md.includes('E001'))
  assert.ok(md.includes('并行执行证据'))
  assert.ok(md.includes('相关性不等于因果关系'))
  // conclusion first
  assert.ok(md.indexOf('二、诊断结论摘要') < md.indexOf('八、证据链'))
})

test('html report is single-file, offline, escaped and theme aware', () => {
  const html = renderHtml(model())
  assert.ok(html.startsWith('<!DOCTYPE html>'))
  assert.ok(html.includes('Content-Security-Policy'))
  assert.ok(!html.includes('<script>alert(1)</script>'), 'log content must be escaped')
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(!/https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')), 'no external resources')
  assert.ok(html.includes('prefers-color-scheme: dark'))
  assert.ok(html.includes('data-theme="dark"'))
  assert.ok(html.includes('<details'))
  assert.ok(html.includes('tbl-search'))
  assert.ok(html.includes('class="timeline"'))
  assert.ok(html.includes('href="#E001"'))
  assert.ok(html.includes('bar-fill'))
})

test('json result is structured and complete', () => {
  const json = renderJson(model())
  assert.equal(json.schema, 'insight-agent/diagnosis-result@1')
  assert.equal(json.caseId, 'CASE-20260101-0001')
  assert.deepEqual(json.skillsUsed.sort(), ['cluster-compare', 'issue-analyzer'])
  assert.equal(json.subagents.length, 2)
  assert.equal(json.parallelism.maxConcurrent, 2)
  assert.equal(json.evidence.length, 3)
  assert.equal(json.conclusions.rootCauses[0].title, 'rank 3 Host 下发延迟')
  assert.equal(json.missingData.length, 1)
})

test('redactModel masks secrets in report model', () => {
  const m = model()
  m.conclusion.summary = 'api_key=sk-abcdefghijklmnopqrstuvwxyz'
  const redacted = redactModel(m)
  assert.ok(!redacted.conclusion.summary.includes('sk-abcdefghijklmnopqrstuvwxyz'))
})

test('subagent result normalization fills defaults and never fabricates', () => {
  const task = { id: 'T07', agentName: '集群分析 Agent', skill: 'cluster-analysis', objective: '分析集群' }
  const empty = normalizeSubagentResult(null, { task, childId: 'child-9', durationMs: 1234, rawText: '一些文本' })
  assert.equal(empty.task_id, 'T07')
  assert.equal(empty.agent_id, 'child-9')
  assert.equal(empty.skill_name, 'cluster-analysis')
  assert.equal(empty.duration_ms, 1234)
  assert.equal(empty.status, 'partial')
  assert.ok(empty.limitations.some(l => l.includes('未提交结构化结果')))
  const full = normalizeSubagentResult({
    status: 'completed',
    analysis_target: '慢卡定位',
    findings: ['rank 3 慢'],
    evidence: [{ origin: 'file', file: 'a.db', location: 'table step', summary: 'rank 3 800ms', metric_name: 'step', metric_value: '800', metric_unit: 'ms', confidence: 'high' }],
    missing_data: [{ name: 'Host 数据', reason: '验证下发', data_kinds: ['host-snapshot'] }],
    recommended_next_skills: [{ name: 'cpu-host-performance', reason: 'Host 下发延迟' }],
    confidence: 'high',
  }, { task, childId: 'child-9', durationMs: 10 })
  assert.equal(full.status, 'completed')
  assert.equal(full.evidence[0].metric.value, 800)
  assert.deepEqual(full.missing_data[0].dataKinds, ['host-snapshot'])
  assert.equal(full.recommended_next_skills[0].name, 'cpu-host-performance')
  // schema is an object root using only the enforced subset
  assert.equal(SUBAGENT_OUTPUT_SCHEMA.type, 'object')
  assert.ok(SUBAGENT_OUTPUT_SCHEMA.required.includes('status'))
})
