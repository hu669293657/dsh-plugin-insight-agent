import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeRoute, applyUserDirectives, buildTasks, cancelBlocked, pickRunnable, computeOverlap, taskKey } from '../lib/planner.js'

const known = new Set(['cluster-compare', 'cpu-host-performance', 'issue-analyzer', 'prof-compare'])
const enabled = new Set(['cluster-compare', 'cpu-host-performance', 'issue-analyzer'])
const registry = {
  get: name => ({ dir: `D:/skills/${name}`, inferred: { heavy: { value: name === 'cluster-compare' }, parallelSafe: { value: name === 'cluster-compare' ? 'caution' : 'yes' } } }),
}
const config = { maxSkillsPerRound: 4, maxRetries: 1, taskTimeoutMs: 1000 }
const dataResult = { items: [{ path: 'D:/a', exists: true, digest: 'd1', bytes: 1, datasets: [] }] }

test('normalizeRoute drops unknown/disabled skills and records reasons', () => {
  const route = normalizeRoute({
    intent: '定位性能差异',
    scenario: '训练',
    selected_skills: [
      { name: 'cluster-compare', fit: 'high', reason: '两份集群数据' },
      { name: 'ghost', fit: 'low', reason: '不存在' },
      { name: 'prof-compare', fit: 'medium', reason: '被禁用' },
      { name: 'cpu-host-performance', reason: '' },
    ],
    next_action: 'dispatch',
  }, { knownSkills: known, enabledSkills: enabled })
  assert.deepEqual(route.selected_skills.map(s => s.name), ['cluster-compare', 'cpu-host-performance'])
  assert.ok(route.excluded_skills.some(e => e.name === 'ghost'))
  assert.ok(route.excluded_skills.some(e => e.name === 'prof-compare'))
  assert.equal(route.selected_skills[1].reasonProvided, false)
  assert.match(route.notes, /缺少选择理由/)
  assert.equal(route.next_action, 'dispatch')
})

test('applyUserDirectives honours explicit include and exclude', () => {
  let route = normalizeRoute({ intent: 'x', selected_skills: [{ name: 'cluster-compare', fit: 'medium', reason: 'r' }], next_action: 'dispatch' }, { knownSkills: known, enabledSkills: enabled })
  route = applyUserDirectives(route, { preferredSkills: ['issue-analyzer'], excludedSkills: ['cluster-compare'], knownSkills: enabled })
  assert.deepEqual(route.selected_skills.map(s => s.name), ['issue-analyzer'])
  assert.equal(route.selected_skills[0].fit, 'high')
  assert.ok(route.excluded_skills.some(e => e.name === 'cluster-compare' && e.reason === '用户明确排除'))
  // a tool name or unknown skill is never forced in
  const other = applyUserDirectives(normalizeRoute({ intent: 'x', selected_skills: [], next_action: 'dispatch' }, { knownSkills: known, enabledSkills: enabled }), { preferredSkills: ['insight_analyze', 'ghost'], knownSkills: enabled })
  assert.deepEqual(other.selected_skills, [])
  assert.match(other.notes, /不是已索引的 Skill/)
})

test('buildTasks creates dependency graph, heavy flags and reuses completed tasks', () => {
  const route = normalizeRoute({
    intent: 'x',
    selected_skills: [
      { name: 'cluster-compare', fit: 'high', reason: 'r1', objective: '比对集群', input_paths: ['D:/a'] },
      { name: 'cpu-host-performance', fit: 'medium', reason: 'r2', objective: 'Host 分析', depends_on: ['cluster-compare'] },
    ],
    dependent_tasks: [{ skill: 'cpu-host-performance', depends_on: ['cluster-compare'] }],
    next_action: 'dispatch',
  }, { knownSkills: known, enabledSkills: enabled })
  const plan = { tasks: [] }
  const built = buildTasks({ route, plan, registry, dataResult, config, round: 1, caseInputs: [{ path: 'D:/a' }] })
  assert.equal(built.tasks.length, 2)
  const [t1, t2] = built.tasks
  assert.equal(t1.heavy, true)
  assert.deepEqual(t2.dependsOn, [t1.id])
  assert.equal(t1.inputsDigest, t2.inputsDigest)
  // reuse: same objective + inputs + digest → not re-run
  t1.status = 'completed'
  const again = buildTasks({ route: { ...route, selected_skills: [route.selected_skills[0]] }, plan: { tasks: [t1] }, registry, dataResult, config, round: 2, caseInputs: [{ path: 'D:/a' }] })
  assert.equal(again.tasks.length, 0)
  assert.equal(again.reused[0].id, t1.id)
  // changed inputs → re-run
  const changed = { items: [{ path: 'D:/a', exists: true, digest: 'd2', bytes: 2, datasets: [] }] }
  const rerun = buildTasks({ route: { ...route, selected_skills: [route.selected_skills[0]] }, plan: { tasks: [t1] }, registry, dataResult: changed, config, round: 2, caseInputs: [{ path: 'D:/a' }] })
  assert.equal(rerun.tasks.length, 1)
  // explicit rerun overrides reuse
  const forced = buildTasks({ route: { ...route, selected_skills: [route.selected_skills[0]] }, plan: { tasks: [t1] }, registry, dataResult, config, round: 2, caseInputs: [{ path: 'D:/a' }], rerunTaskIds: [t1.id] })
  assert.equal(forced.tasks.length, 1)
})

test('buildTasks breaks dependency cycles and caps skills per round', () => {
  const route = normalizeRoute({
    intent: 'x',
    selected_skills: [
      { name: 'cluster-compare', fit: 'high', reason: 'r', depends_on: ['cpu-host-performance'] },
      { name: 'cpu-host-performance', fit: 'high', reason: 'r', depends_on: ['cluster-compare'] },
      { name: 'issue-analyzer', fit: 'low', reason: 'r' },
    ],
    next_action: 'dispatch',
  }, { knownSkills: known, enabledSkills: enabled })
  const built = buildTasks({ route, plan: { tasks: [] }, registry, dataResult, config: { ...config, maxSkillsPerRound: 2 }, round: 1, caseInputs: [] })
  assert.equal(built.tasks.length, 2)
  assert.ok(built.tasks.every(t => t.dependsOn.length === 0))
  assert.ok(built.notes.some(n => n.includes('上限')))
})

test('generic analysis task is created when no skill matches', () => {
  const route = normalizeRoute({ intent: '通用问题', next_action: 'generic_analysis', notes: '没有匹配合适的 Skill' }, { knownSkills: known, enabledSkills: enabled })
  const built = buildTasks({ route, plan: { tasks: [] }, registry, dataResult, config, round: 1, caseInputs: [] })
  assert.equal(built.tasks.length, 1)
  assert.equal(built.tasks[0].skill, null)
  assert.equal(built.tasks[0].agentName, '通用分析 Agent')
})

test('scheduler respects dependencies, concurrency and heavy limits', () => {
  const tasks = [
    { id: 'T01', status: 'pending', heavy: true, dependsOn: [] },
    { id: 'T02', status: 'pending', heavy: true, dependsOn: [] },
    { id: 'T03', status: 'pending', heavy: false, dependsOn: ['T01'] },
  ]
  // heavy limit 1 → only one heavy task starts, light task blocked by dependency
  assert.deepEqual(pickRunnable(tasks, { running: 0, limit: 3, heavyRunning: 0, heavyLimit: 1 }).map(t => t.id), ['T01'])
  // at limit → nothing
  assert.deepEqual(pickRunnable(tasks, { running: 3, limit: 3, heavyRunning: 0, heavyLimit: 1 }), [])
  tasks[0].status = 'completed'
  assert.deepEqual(pickRunnable(tasks, { running: 0, limit: 3, heavyRunning: 0, heavyLimit: 1 }).map(t => t.id), ['T02', 'T03'])
  // dependency failure cancels dependents
  tasks[0].status = 'failed'
  const cancelled = cancelBlocked(tasks)
  assert.deepEqual(cancelled, ['T03'])
  assert.equal(tasks[2].status, 'cancelled')
})

test('computeOverlap proves real parallel execution', () => {
  const tasks = [
    { id: 'T01', agentName: 'A', startedAt: '2026-01-01T00:00:00.000Z', endedAt: '2026-01-01T00:00:10.000Z' },
    { id: 'T02', agentName: 'B', startedAt: '2026-01-01T00:00:02.000Z', endedAt: '2026-01-01T00:00:08.000Z' },
    { id: 'T03', agentName: 'C', startedAt: '2026-01-01T00:00:20.000Z', endedAt: '2026-01-01T00:00:25.000Z' },
  ]
  const overlap = computeOverlap(tasks)
  assert.equal(overlap.maxConcurrent, 2)
  assert.equal(overlap.pairs.length, 1)
  assert.equal(overlap.pairs[0].overlapMs, 6000)
})

test('taskKey is stable for same skill/objective/inputs', () => {
  assert.equal(taskKey({ skill: 'a', objective: 'X', inputPaths: ['b', 'c'] }), taskKey({ skill: 'a', objective: 'x', inputPaths: ['c', 'b'] }))
  assert.notEqual(taskKey({ skill: 'a', objective: 'X', inputPaths: ['b'] }), taskKey({ skill: 'a', objective: 'Y', inputPaths: ['b'] }))
})
