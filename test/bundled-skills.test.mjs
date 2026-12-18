import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { BUNDLED_SKILLS_DIR } from '../lib/bundled-skills.js'
import { SkillRegistry } from '../lib/registry.js'
import { CONFIG_DEFAULTS, DEFAULT_DATA_DIR, SettingsManager } from '../lib/config.js'

const EXPECTED = [
  'ascend-dump-analyzer',
  'cluster-analysis',
  'cluster-compare',
  'cpu-host-performance',
  'ibmc-analyzer',
  'issue-analyzer',
  'prof-compare',
]
const silent = { debug() {}, info() {}, warn() {}, error() {} }

test('the plugin ships exactly the seven expected skills inside its own package', async () => {
  const data = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-bundled-'))
  const registry = new SkillRegistry({ bundledDir: BUNDLED_SKILLS_DIR, dataDir: data })
  await registry.init()
  const summary = registry.summary()
  assert.equal(summary.source, 'bundled')
  assert.equal(summary.bundledDir, path.resolve(BUNDLED_SKILLS_DIR))
  assert.equal(summary.scanErrors.length, 0)
  assert.equal(summary.total, 7)
  assert.equal(summary.ok, 7)
  assert.equal(summary.errors, 0)
  assert.equal(summary.conflicts, 0)
  assert.equal(summary.enabled, 7)
  assert.deepEqual(registry.routable().map(e => e.name).sort(), EXPECTED)
  for (const entry of registry.all) {
    assert.ok(!path.relative(path.resolve(BUNDLED_SKILLS_DIR), entry.dir).startsWith('..'), `${entry.name} must live inside the bundled skills directory`)
    assert.equal(entry.root, path.resolve(BUNDLED_SKILLS_DIR))
    assert.equal(entry.skillFile, path.join(BUNDLED_SKILLS_DIR, entry.name, 'SKILL.md'))
    assert.equal(entry.declared.name, entry.name)
    assert.ok(entry.declared.description.length > 10)
    assert.ok(entry.files.fileCount > 0)
    assert.ok((await registry.getInstructions(entry.name)).content.length > 20)
  }
  const inv = JSON.parse(await fsp.readFile(path.join(data, 'registry', 'skill_inventory.json'), 'utf8'))
  assert.equal(inv.source, 'bundled')
  assert.equal(inv.bundledDir, path.resolve(BUNDLED_SKILLS_DIR))
  assert.deepEqual(inv.skills.map(s => s.name).sort(), EXPECTED)
  for (const s of inv.skills) assert.ok(!path.relative(BUNDLED_SKILLS_DIR, s.dir).startsWith('..'))
  await fsp.rm(data, { recursive: true, force: true })
})

test('package manifest publishes the bundled skills and no JS dependency is needed', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const pkg = JSON.parse(await fsp.readFile(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.version, '1.1.0')
  assert.ok(pkg.files.includes('skills'), 'npm pack must include skills/')
  assert.ok(pkg.files.includes('lib'))
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.repository.url, 'git+https://github.com/hu669293657/dsh-plugin-insight-agent.git')
})

test('settings no longer expose skillRoots or autoRefreshSkills, and legacy values are ignored', async () => {
  const data = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-settings-'))
  assert.equal('skillRoots' in CONFIG_DEFAULTS, false)
  assert.equal('autoRefreshSkills' in CONFIG_DEFAULTS, false)
  assert.equal(DEFAULT_DATA_DIR, path.join(os.homedir(), 'dsh-insight-data'))
  await fsp.mkdir(path.join(data, 'config'), { recursive: true })
  await fsp.writeFile(path.join(data, 'config', 'settings.json'), JSON.stringify({
    skillRoots: ['D:\\dsh-plugin'],
    autoRefreshSkills: true,
    maxAutoRounds: 3,
  }))
  const settings = new SettingsManager({
    rowConfig: { dataDir: data, skillRoots: ['D:\\dsh-plugin'], autoRefreshSkills: true, maxAutoRounds: 5 },
    env: {},
    logger: silent,
  })
  await settings.init()
  assert.equal('skillRoots' in settings, false)
  assert.equal('autoRefreshSkills' in settings, false)
  assert.equal(settings.maxAutoRounds, 3)
  assert.equal(settings.dataDir, data)
  const described = settings.describe()
  assert.equal(described.skillSource, 'bundled')
  assert.ok(!described.fields.some(f => f.key === 'skillRoots'))
  assert.ok(!described.fields.some(f => f.key === 'autoRefreshSkills'))
  const update = await settings.update({ skillRoots: ['D:\\dsh-plugin'] })
  assert.equal(update.ok, false)
  assert.match(update.errors[0], /未知配置项/)
  await fsp.rm(data, { recursive: true, force: true })
})
