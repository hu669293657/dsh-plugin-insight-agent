import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { DataInspector } from '../lib/inspector.js'

async function fixture() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-insp-'))
  const mk = async (rel, content = 'x') => {
    const file = path.join(root, rel)
    await fsp.mkdir(path.dirname(file), { recursive: true })
    await fsp.writeFile(file, content)
    return file
  }
  await mk('集群 A/cluster_analysis_output/cluster_analysis.db', 'SQLite format 3\0')
  await mk('集群 A/cluster_analysis_output/cluster_step_trace_time.csv', 'rank,step\n')
  await mk('集群 B/rank_0_ascend_pt/ASCEND_PROFILER_OUTPUT/trace_view.json', '{"traceEvents":[]}')
  await mk('集群 B/rank_0_ascend_pt/ASCEND_PROFILER_OUTPUT/kernel_details.csv', 'a,b\n')
  await mk('logs/plog/device-0.log', '2026-11-01 10:00:00 ERROR HCCL timeout\n')
  await mk('bmc/dump_info/eventlog.txt', 'iBMC Event Log\n')
  await mk('compare/performance_comparison_result_1.xlsx', 'PK\u0003\u0004')
  await mk('host/collection_manifest.json', '{}')
  await mk('host/cpuinfo.txt', 'processor\t: 0\n')
  await mk('host/interrupts.txt', 'IRQ\n')
  await mk('script/run.py', 'print(1)')
  await mk('big/report_data.json', '{"a":' + '0'.repeat(200000) + '}')
  await mk('node_modules/pkg/index.js', 'x')
  return root
}

test('inspector classifies datasets without reading whole files', async () => {
  const root = await fixture()
  const inspector = new DataInspector()
  const result = await inspector.inspect([
    path.join(root, '集群 A'),
    path.join(root, '集群 B'),
    path.join(root, 'logs'),
    path.join(root, 'bmc'),
    path.join(root, 'compare'),
    path.join(root, 'host'),
    path.join(root, 'big'),
    path.join(root, 'does-not-exist'),
  ], { manifest: true })
  const kinds = result.kinds
  for (const expected of ['cluster-analysis-output', 'profiling', 'device-log', 'bmc-log', 'compare-result', 'host-snapshot']) {
    assert.ok(kinds.includes(expected), `expected kind ${expected} in ${kinds.join(',')}`)
  }
  const missing = result.items.at(-1)
  assert.equal(missing.exists, false)
  const big = result.items.find(i => i.path.endsWith('big'))
  assert.ok(big.bytes > 100000)
  assert.ok(big.largestFiles[0].path.endsWith('report_data.json'))
  assert.ok(result.text.includes('cluster_analysis_output'))
  assert.ok(!result.text.includes('node_modules'))
  // manifest diff detects modifications
  const before = { digest: result.items[0].digest, manifest: result.items[0].manifest }
  await fsp.writeFile(path.join(root, '集群 A', 'cluster_analysis_output', 'new.txt'), 'added')
  const after = await inspector.inspectPath(path.join(root, '集群 A'), { manifest: true })
  assert.notEqual(after.digest, before.digest)
  const diff = DataInspector.diffManifests(before.manifest, after.manifest)
  assert.deepEqual(diff.added, ['cluster_analysis_output/new.txt'])
  await fsp.rm(root, { recursive: true, force: true })
})

test('inspector handles single files and Chinese/space paths', async () => {
  const root = await fixture()
  const inspector = new DataInspector()
  const file = await inspector.inspectPath(path.join(root, '集群 A', 'cluster_analysis_output', 'cluster_analysis.db'))
  assert.equal(file.kind, 'file')
  assert.equal(file.datasets[0].kind, 'cluster-analysis-output')
  assert.ok(file.digest)
  const found = DataInspector.findKind(await inspector.inspect([path.join(root, 'host')]), 'host-snapshot')
  assert.equal(found.length, 1)
  await fsp.rm(root, { recursive: true, force: true })
})
