import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { CaseStore } from '../lib/cases.js'
import { EvidenceManager, normalizeEvidence } from '../lib/evidence.js'
import { MissingDataManager } from '../lib/missing.js'

async function tmpStore() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-case-'))
  const store = new CaseStore({ dataDir: dir })
  await store.init()
  return { dir, store }
}

test('case store creates isolated cases with sequential ids and persists state', async () => {
  const { dir, store } = await tmpStore()
  const a = await store.create({ problem: '问题 A', sessionId: 'session-1' })
  const b = await store.create({ problem: '问题 B', sessionId: 'session-2' })
  assert.match(a.id, /^CASE-\d{8}-0001$/)
  assert.match(b.id, /^CASE-\d{8}-0002$/)
  a.inputs.push({ path: 'D:/x', kind: 'dir' })
  a.userFacts.push({ id: 'F001', text: '驱动版本不同' })
  await store.save(a)
  const reloaded = await store.load(a.id, { force: true })
  assert.equal(reloaded.inputs.length, 1)
  assert.equal(reloaded.userFacts[0].text, '驱动版本不同')
  // isolation: B does not see A's data
  const bReloaded = await store.load(b.id, { force: true })
  assert.equal(bReloaded.inputs.length, 0)
  const list = await store.list({ sessionId: 'session-1' })
  assert.equal(list.length, 1)
  assert.equal(list[0].id, a.id)
  // agent dir path traversal is rejected
  assert.throws(() => store.agentDir(a.id, '../evil'))
  assert.throws(() => store.dir('not-a-case'))
  // report versions never overwrite
  assert.equal(await store.nextReportVersion(a.id), 1)
  a.reportVersions.push({ version: 1, files: {} })
  await store.save(a)
  assert.equal(await store.nextReportVersion(a.id), 2)
  // delete only removes the requested case
  await store.remove(a.id)
  assert.equal(await store.exists(a.id), false)
  assert.equal(await store.exists(b.id), true)
  await fsp.rm(dir, { recursive: true, force: true })
})

test('evidence manager numbers, dedupes and enforces origin rules', async () => {
  const { dir, store } = await tmpStore()
  const kase = await store.create({ problem: 'p' })
  const evidence = await new EvidenceManager(store, kase.id).load()
  const e1 = evidence.add({ origin: 'file', source: { file: 'a.log', location: 'L1', skill: 'issue-analyzer', agentName: '日志分析 Agent', taskId: 'T01' }, summary: 'HCCL timeout', supports: ['H001'], confidence: 'high' })
  const dup = evidence.add({ origin: 'file', source: { file: 'a.log', location: 'L1' }, summary: 'HCCL timeout', refutes: ['H002'] })
  assert.equal(e1.id, 'E001')
  assert.equal(dup.deduped, true)
  assert.equal(dup.id, 'E001')
  assert.deepEqual(dup.entry.refutes, ['H002'])
  const user = evidence.add({ origin: 'user_statement', summary: '驱动版本不一样', confidence: 'high', supports: ['H002'] })
  assert.equal(user.entry.confidence, 'medium', 'user statements cannot be high confidence')
  const noFile = evidence.add({ origin: 'file', summary: '缺少来源文件' })
  assert.equal(noFile.entry.origin, 'agent_inference')
  evidence.add({ origin: 'tool', source: { skill: 'cluster-compare' }, summary: 'step 800ms', metric: { name: 'step', value: 800, unit: 'ms' }, supports: ['H001'], refutes: ['H002'] })
  await evidence.save()
  const conflicts = evidence.conflicts()
  assert.deepEqual(conflicts.map(c => c.hypothesis), ['H002'], 'H002 has both supporting and refuting evidence')
  assert.equal(evidence.verifiable().length, 2)
  const reloaded = await new EvidenceManager(store, kase.id).load()
  assert.equal(reloaded.list().length, 4)
  assert.match(reloaded.toPromptText(), /E001 \(file/)
  // secrets are redacted
  const secret = normalizeEvidence({ origin: 'tool', summary: 'token=abcdef1234567890' })
  assert.ok(!secret.summary.includes('abcdef1234567890'))
  await fsp.rm(dir, { recursive: true, force: true })
})

test('missing data manager merges requests, respects unavailable and finds existing data', async () => {
  const { dir, store } = await tmpStore()
  const kase = await store.create({ problem: 'p' })
  const missing = await new MissingDataManager(store, kase.id).load()
  const a = missing.request({ name: '正常环境 Profiling 数据', priority: 'P1', reason: '基线', dataKinds: ['profiling'], requestedBy: ['T01'] })
  const b = missing.request({ name: '基线 Profiling', priority: 'P0', reason: '对比', dataKinds: ['profiling'], requestedBy: ['T02'] })
  assert.equal(a.id, b.id, 'same data kind merges')
  assert.equal(a.priority, 'P0')
  assert.deepEqual(a.requestedBy, ['T01', 'T02'])
  missing.request({ name: 'BMC 日志', priority: 'P2', dataKinds: ['bmc-log'] })
  assert.deepEqual(missing.top(3).map(m => m.name), ['正常环境 Profiling 数据', 'BMC 日志'], 'merged item keeps its first name and the higher priority')
  // existing data satisfies the request
  const dataResult = { items: [{ path: 'D:/logs', exists: true, datasets: [{ kind: 'bmc-log', path: 'D:/logs/dump_info' }], topLevel: [], largestFiles: [] }] }
  const found = missing.findExistingIn(dataResult, missing.find('BMC 日志'))
  assert.equal(found.found, true)
  missing.resolve('BMC 日志', 'provided', '已找到', found.where)
  // unavailable data is never re-requested (even under another name with the same data kind)
  missing.resolve(a.name, 'unavailable', '用户表示无法提供')
  assert.equal(missing.isUnavailable('基线 Profiling'), false, 'different wording is only matched through data kinds')
  const again = missing.request({ name: '正常环境 Profiling 数据', dataKinds: ['profiling'] })
  assert.equal(again.status, 'unavailable')
  const other = missing.request({ name: '宿主机采集包', dataKinds: ['host-snapshot'] })
  assert.equal(other.status, 'requested', 'a different kind of data is still requested')
  assert.equal(missing.pending().length, 1)
  // a paraphrase of unavailable data (different punctuation) is recognised and never re-requested
  missing.request({ name: 'OS 侧掉卡时间线（dmesg、npu-smi、驱动日志）', dataKinds: ['device-log'] })
  missing.resolve('OS 侧掉卡时间线（dmesg、npu-smi、驱动日志）', 'unavailable', '用户表示无法提供')
  const paraphrase = missing.request({ name: 'OS 侧掉卡时间线（dmesg / npu-smi / 驱动日志）', dataKinds: ['host-snapshot'] })
  assert.equal(paraphrase.status, 'unavailable')
  // similar but distinct data (cluster A vs cluster B) is not merged
  const other2 = missing.request({ name: '集群 A 的 Host 采集数据', dataKinds: ['host-snapshot'] })
  const other3 = missing.request({ name: '集群 B 的 Host 采集数据', dataKinds: ['host-snapshot'] })
  assert.notEqual(other2.id, other3.id)
  await missing.save()
  const rows = missing.toRows(missing.list())
  assert.equal(rows.length, 6)
  await fsp.rm(dir, { recursive: true, force: true })
})
