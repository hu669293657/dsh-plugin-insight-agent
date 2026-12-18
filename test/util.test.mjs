import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { toJsonSafe, extractJson, redact, extractPathsFromText, fileFingerprint, formatBytes, formatDuration, intervalsOverlap, isSubPath, safeJoin } from '../lib/util.js'
import { defineTool, compileParameters, validateValue, ToolArgsError } from '../lib/tool-kit.js'
import { pickRunnable, pathsOverlap } from '../lib/planner.js'
import { isGenericRequest } from '../lib/engine.js'

test('toJsonSafe removes undefined and non-JSON values', () => {
  const out = toJsonSafe({ a: 1, b: undefined, c: () => 1, d: NaN, e: Infinity, f: [1, undefined, 'x'], g: { h: undefined, i: new Date('2026-01-01T00:00:00Z') }, j: null })
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { a: 1, d: null, e: null, f: [1, null, 'x'], g: { i: '2026-01-01T00:00:00.000Z' }, j: null })
  assert.equal('b' in out, false)
  assert.equal('c' in out, false)
  assert.equal(JSON.stringify(toJsonSafe(undefined)), undefined)
})

test('extractJson finds the first balanced object in noisy text', () => {
  assert.deepEqual(extractJson('前缀 {"a": {"b": "}"}} 后缀'), { a: { b: '}' } })
  assert.deepEqual(extractJson('```json\n[1,2]\n```'), [1, 2])
  assert.equal(extractJson('no json here'), null)
  assert.equal(extractJson('{bad}'), null)
})

test('redact masks credentials but keeps ordinary text', () => {
  const text = 'api_key=sk-abcdefghijklmnopqrstuvwxyz password: hunter2secret user@example.com normal'
  const out = redact(text)
  assert.ok(!out.includes('sk-abcdefghijklmnopqrstuvwxyz'))
  assert.ok(!out.includes('hunter2secret'))
  assert.ok(!out.includes('user@example.com'))
  assert.ok(out.includes('normal'))
})

test('extractPathsFromText finds Windows, UNC and POSIX paths', () => {
  const paths = extractPathsFromText('日志在 D:\\logs\\host 目录，另一份 \\\\server\\share\\a.log，还有 /var/log/syslog。')
  assert.ok(paths.some(p => p.startsWith('D:\\logs\\host')))
  assert.ok(paths.some(p => p.startsWith('\\\\server\\share')))
  assert.ok(paths.some(p => p === '/var/log/syslog'))
})

test('fileFingerprint changes when content changes and handles large files by head+tail', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-util-'))
  const small = path.join(dir, 'small.txt')
  await fsp.writeFile(small, 'hello')
  const a = await fileFingerprint(small)
  await fsp.writeFile(small, 'hello world')
  const b = await fileFingerprint(small)
  assert.notEqual(a.digest, b.digest)
  assert.equal(a.mode, 'full')
  const big = path.join(dir, 'big.bin')
  await fsp.writeFile(big, Buffer.alloc(400 * 1024, 1))
  const c = await fileFingerprint(big, 64 * 1024)
  assert.equal(c.mode, 'head+tail')
  assert.equal(c.bytes, 400 * 1024)
  await fsp.rm(dir, { recursive: true, force: true })
})

test('formatting and path helpers', () => {
  assert.equal(formatBytes(1536), '1.5 KB')
  assert.equal(formatDuration(65000), '1 min 5 s')
  assert.equal(intervalsOverlap({ start: 0, end: 10 }, { start: 5, end: 15 }), true)
  assert.equal(intervalsOverlap({ start: 0, end: 10 }, { start: 10, end: 15 }), false)
  assert.equal(isSubPath('D:\\a', 'D:\\a\\b'), true)
  assert.equal(isSubPath('D:\\a', 'D:\\b'), false)
  assert.throws(() => safeJoin('D:\\a', '..\\b'))
})

test('tool-kit validates arguments and compiles schemas', async () => {
  const tool = defineTool({
    name: 'demo',
    description: 'd',
    parameters: {
      message: { type: 'string', required: true, description: 'm' },
      count: { type: 'integer' },
      mode: { type: 'string', enum: ['a', 'b'] },
      list: { type: 'array', items: { type: 'string' } },
      any: { type: 'json' },
    },
    output: { schema: { type: 'json', description: 'o' }, render: (_a, v) => [{ type: 'text', text: String(v.text) }] },
    async execute(args) {
      return { text: args.message }
    },
    presentCall: () => {
      throw new Error('presentation must never throw')
    },
  })
  const schema = compileParameters({ message: { type: 'string', required: true } })
  assert.deepEqual(schema.required, ['message'])
  assert.deepEqual(tool.output.schema, { description: 'o' })
  await assert.rejects(() => tool.execute({}, {}), error => error instanceof ToolArgsError && error.violations[0].includes('message'))
  await assert.rejects(() => tool.execute({ message: 'x', count: 1.5, mode: 'c', list: [1] }, {}), error => error.violations.length === 3)
  assert.deepEqual(await tool.execute({ message: 'ok', any: { a: 1 } }, {}), { text: 'ok' })
  assert.equal(tool.presentCall({ message: 'x' }), undefined, 'presentCall failures fall back to generic rendering')
  assert.deepEqual(validateValue({ type: 'object', properties: { a: { type: 'number' } }, required: ['a'] }, { a: 1 }), [])
})

test('heavy tasks on the same input are serialized even when the heavy limit allows parallelism', () => {
  const tasks = [
    { id: 'T01', status: 'pending', heavy: true, dependsOn: [], inputPaths: ['D:/data/prof'] },
    { id: 'T02', status: 'pending', heavy: true, dependsOn: [], inputPaths: ['D:/data/prof/rank0'] },
    { id: 'T03', status: 'pending', heavy: true, dependsOn: [], inputPaths: ['D:/other'] },
  ]
  assert.equal(pathsOverlap(['D:/data/prof'], ['D:/data/prof/rank0']), true)
  assert.equal(pathsOverlap(['D:/data/prof'], ['D:/other']), false)
  assert.deepEqual(pickRunnable(tasks, { running: 0, limit: 3, heavyRunning: 0, heavyLimit: 2 }).map(t => t.id), ['T01', 'T03'])
  tasks[0].status = 'running'
  assert.deepEqual(pickRunnable(tasks, { running: 1, limit: 3, heavyRunning: 1, heavyLimit: 2, runningTasks: [tasks[0]] }).map(t => t.id), ['T03'])
})

test('only unqualified requests can be satisfied by data kind alone', () => {
  assert.equal(isGenericRequest({ name: 'Host 采集数据', reason: '验证下发延迟' }), true)
  assert.equal(isGenericRequest({ name: 'BMC 日志', reason: '排查硬件' }), true)
  assert.equal(isGenericRequest({ name: '集群 A/B 主机快照归属及节点-Rank-设备映射', reason: '需要映射' }), false)
  assert.equal(isGenericRequest({ name: '正常环境的 Profiling 数据', reason: '基线' }), false)
  assert.equal(isGenericRequest({ name: '多 step Profiling', reason: '' }), false)
  assert.equal(isGenericRequest({ name: '故障时间窗内的 Ascend NPU、驱动及 HCCL 原始日志', reason: '' }), false)
  assert.equal(isGenericRequest({ name: '掉卡发生后的主机与 NPU 状态快照', reason: '' }), false)
})

test('dependencies on tasks from earlier rounds are resolved against the full task table', () => {
  const t1 = { id: 'T01', round: 1, status: 'partial', heavy: false, dependsOn: [], inputPaths: [] }
  const t2 = { id: 'T02', round: 2, status: 'pending', heavy: true, dependsOn: ['T01'], inputPaths: ['D:/logs'] }
  assert.deepEqual(pickRunnable([t2], { running: 0, limit: 3, heavyRunning: 0, heavyLimit: 2 }), [], 'without the full table the dependency cannot be resolved')
  assert.deepEqual(pickRunnable([t2], { running: 0, limit: 3, heavyRunning: 0, heavyLimit: 2, allTasks: [t1, t2] }).map(t => t.id), ['T02'])
  const t3 = { id: 'T03', round: 2, status: 'pending', heavy: false, dependsOn: ['T99'], inputPaths: [] }
  assert.deepEqual(pickRunnable([t3], { running: 0, limit: 3, heavyRunning: 0, heavyLimit: 2, allTasks: [t1, t2, t3] }), [])
})
