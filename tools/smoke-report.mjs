// 临时冒烟脚本：验证 cases / evidence / missing / planner / report 纯逻辑模块（构造数据）
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { CaseStore } from '../lib/cases.js'
import { EvidenceManager, normalizeEvidence } from '../lib/evidence.js'
import { MissingDataManager } from '../lib/missing.js'
import { normalizeRoute, applyUserDirectives, buildTasks, cancelBlocked, pickRunnable, computeOverlap } from '../lib/planner.js'
import { buildReportModel, lintConclusions, renderMarkdown, renderHtml, renderJson } from '../lib/report.js'

const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-smoke-'))
const store = new CaseStore({ dataDir })
const kase = await store.create({ problem: '同一个训练任务两个集群性能不一致', goal: '定位差异根因', sessionId: 'session-x' })
console.log('case', kase.id)

const evidence = await new EvidenceManager(store, kase.id).load()
const e1 = evidence.add({ origin: 'file', source: { file: 'D:/logs/a.log', location: 'L120-L140', skill: 'issue-analyzer', agentName: '日志分析 Agent', taskId: 'T01' }, summary: 'rank 3 在 10:02:15 出现 HCCL 超时', supports: ['H001'], confidence: 'high', excerpt: '<script>alert(1)</script> timeout' })
const e2 = evidence.add({ origin: 'user_statement', summary: '驱动版本不一样', confidence: 'high', supports: ['H002'] })
const e3 = evidence.add({ origin: 'tool', source: { skill: 'cluster-compare', agentName: '集群比对 Agent', taskId: 'T02' }, summary: '集群 B 单步中位数 800ms，集群 A 500ms', metric: { name: 'step_time', value: 800, unit: 'ms' }, supports: ['H001'], confidence: 'high' })
const e4 = evidence.add({ origin: 'file', source: { file: 'D:/logs/a.log', location: 'L120-L140' }, summary: 'rank 3 在 10:02:15 出现 HCCL 超时', supports: ['H001'] })
console.log('evidence', e1.id, e2.id, e3.id, 'deduped:', e4.deduped, e4.id, '| e2 confidence:', e2.entry.confidence, e2.entry.notes)

const missing = await new MissingDataManager(store, kase.id).load()
missing.request({ name: '正常环境的 Profiling 数据', priority: 'P1', reason: '需要基线', hypothesis: 'H001', dataKinds: ['profiling'], requestedBy: ['T01'] })
missing.request({ name: '正常环境 Profiling数据', priority: 'P0', reason: '需要基线做对比', requestedBy: ['T02'] })
missing.request({ name: 'BMC 日志', priority: 'P2', reason: '排查硬件', dataKinds: ['bmc-log'] })
console.log('missing items', missing.list().length, missing.top(3).map(m => `${m.id}:${m.name}:${m.priority}`))
console.log('findExisting (profiling absent):', missing.findExistingIn({ items: [] }, missing.list()[0]))
missing.resolve('BMC 日志', 'unavailable', '用户表示无法提供')
console.log('pending after unavailable:', missing.pending().map(m => m.name))

const routeRaw = {
  intent: '定位集群训练性能下降原因',
  scenario: '训练',
  candidate_skills: [{ name: 'cluster-compare', fit: 'high', reason: '两份集群数据' }, { name: 'nope', fit: 'low', reason: 'x' }],
  selected_skills: [
    { name: 'cluster-compare', fit: 'high', reason: '有两套可比较的集群数据', objective: '比对两个集群', input_paths: ['D:/a'] },
    { name: 'cpu-host-performance', fit: 'medium', reason: '疑似 Host 下发延迟', depends_on: ['cluster-compare'] },
    { name: 'ghost-skill', fit: 'low', reason: '不存在' },
  ],
  missing_required_data: [{ name: '正常环境 Profiling 数据', priority: 'P0', reason: '需要基线' }],
  next_action: 'dispatch',
}
const registry = { get: name => ({ dir: `D:/dsh-plugin/${name}`, inferred: { heavy: { value: name === 'cluster-compare' }, parallelSafe: { value: 'caution' } } }) }
let route = normalizeRoute(routeRaw, { knownSkills: new Set(['cluster-compare', 'cpu-host-performance']), enabledSkills: new Set(['cluster-compare', 'cpu-host-performance']) })
route = applyUserDirectives(route, { preferredSkills: ['issue-analyzer'], excludedSkills: [] })
console.log('route selected', route.selected_skills.map(s => s.name), 'excluded', route.excluded_skills.map(s => s.name), 'notes', route.notes)

const dataResult = { items: [{ path: 'D:/a', exists: true, digest: 'd1', bytes: 10, datasets: [] }] }
const config = { maxSkillsPerRound: 4, maxRetries: 1, taskTimeoutMs: 1000 }
const built = buildTasks({ route, plan: { tasks: [] }, registry, dataResult, config, round: 1, caseInputs: [{ path: 'D:/a' }] })
console.log('tasks', built.tasks.map(t => `${t.id}:${t.skill}:deps=${t.dependsOn.join(',')}:heavy=${t.heavy}`), 'notes', built.notes)
const plan = { tasks: built.tasks }
console.log('runnable first', pickRunnable(plan.tasks, { running: 0, limit: 3, heavyRunning: 0, heavyLimit: 1 }).map(t => t.id))
// 模拟执行：T01 completed, T02 running→completed, T03 cancelled
const now = Date.now()
plan.tasks[0].status = 'completed'; plan.tasks[0].startedAt = new Date(now).toISOString(); plan.tasks[0].endedAt = new Date(now + 5000).toISOString(); plan.tasks[0].durationMs = 5000; plan.tasks[0].childId = 'child-1'
plan.tasks[1].status = 'completed'; plan.tasks[1].startedAt = new Date(now + 1000).toISOString(); plan.tasks[1].endedAt = new Date(now + 4000).toISOString(); plan.tasks[1].durationMs = 3000; plan.tasks[1].childId = 'child-2'
plan.tasks[2].status = 'pending'
console.log('runnable after T01', pickRunnable(plan.tasks, { running: 0, limit: 3, heavyRunning: 0, heavyLimit: 1 }).map(t => t.id))
const again = buildTasks({ route: { ...route, selected_skills: [route.selected_skills[0]] }, plan, registry, dataResult, config, round: 2, caseInputs: [{ path: 'D:/a' }] })
console.log('reuse on rerun:', again.reused, 'new tasks:', again.tasks.length)
console.log('overlap', JSON.stringify(computeOverlap(plan.tasks)))
console.log('cancelBlocked', cancelBlocked(plan.tasks), plan.tasks.map(t => t.status))

const conclusion = lintConclusions({
  summary: '集群 B 的单步耗时高于集群 A，主要差异来自 rank 3 的 Host 下发延迟。',
  confirmed: [{ title: '集群 B 存在 Host 下发空窗', evidenceIds: [e1.id, e3.id] }],
  likely: [{ title: '驱动版本差异导致', evidenceIds: [e2.id], confidence: 'confirmed' }],
  hypotheses: [{ title: 'NUMA 跨节点访问', evidenceIds: [], needs: 'NUMA 拓扑' }],
  excluded: [{ title: '网络链路故障', evidenceIds: [e3.id] }],
  unknown: [],
  rootCauses: [{ title: 'rank 3 Host 下发延迟', evidenceIds: [e1.id], confidence: 'confirmed', impact: '单步 +300ms', fix: '调整绑核', risk: '需授权', verification: '同负载复测' }],
  recommendations: ['调整 rank 3 的绑核策略'],
  verification: ['同负载复采 3 轮'],
  contradictions: [],
}, evidence.list())
console.log('lint', conclusion.lintIssues, '| likely[0].confidence:', conclusion.likely[0].confidence, '| hyp[0].confidence:', conclusion.hypotheses[0].confidence)

kase.rounds.push({ n: 1, startedAt: new Date(now).toISOString(), endedAt: new Date(now + 6000).toISOString(), route, outcome: 'concluded' })
kase.inputs.push({ path: 'D:/a', kind: 'dir', addedAt: new Date(now).toISOString(), digest: 'd1' })
kase.conclusions = conclusion
const model = buildReportModel({ kase, plan, evidence: evidence.list(), missing: missing.list(), conclusion, dataResult: { items: [{ path: 'D:/a', exists: true, kind: 'dir', bytes: 123456, fileCount: 3, timeRange: { from: new Date(now).toISOString(), to: new Date(now).toISOString() }, datasets: [{ kind: 'profiling', label: 'Profiling 数据', confidence: 'high', path: 'D:/a' }], notes: [] }] }, version: 1 })
const md = renderMarkdown(model)
const html = renderHtml(model)
const json = renderJson(model)
const out = path.join(dataDir, 'out')
await fsp.mkdir(out, { recursive: true })
await fsp.writeFile(path.join(out, 'diagnosis_report.md'), md)
await fsp.writeFile(path.join(out, 'diagnosis_report.html'), html)
await fsp.writeFile(path.join(out, 'diagnosis_result.json'), JSON.stringify(json, null, 2))
console.log('md chars', md.length, 'html chars', html.length, 'json keys', Object.keys(json).length)
console.log('script escaped:', !html.includes('<script>alert(1)</script>'), '| has CSP:', html.includes('Content-Security-Policy'))
console.log('output dir:', out)
await fsp.rm(dataDir, { recursive: true, force: true })
