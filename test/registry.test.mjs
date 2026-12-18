import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { SkillRegistry } from '../lib/registry.js'

async function fixture() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-reg-'))
  const skills = path.join(root, '技能 目录')
  const data = path.join(root, 'data')
  await fsp.mkdir(skills, { recursive: true })
  const write = async (rel, content) => {
    const file = path.join(skills, rel)
    await fsp.mkdir(path.dirname(file), { recursive: true })
    await fsp.writeFile(file, content, 'utf8')
  }
  await write('alpha/SKILL.md', '---\nname: alpha\ndescription: "分析 profiling 数据，生成 report.html。适用于单卡分析；不用于故障日志（用 beta）。"\n---\n\n# Alpha\n\n## 触发场景\n当用户提供 Prof 目录。\n\n## 输入\nProf 目录或 analysis.db。\n')
  await write('alpha/scripts/run.py', 'import pandas\nprint("x")\n')
  await write('alpha/references/pipeline.md', '# pipeline')
  await write('alpha/templates/report.html', '<html></html>')
  await write('alpha/node_modules/pkg/SKILL.md', '---\nname: ignored\ndescription: should be excluded\n---\n')
  await write('beta/SKILL.md', '---\nname: beta\ndescription: 故障日志取证分析。用户提供 plog/slog 日志时使用。\n---\n\n# Beta\n')
  await write('broken/SKILL.md', '---\ndescription: 缺少 name\n---\n# broken')
  await write('dup/SKILL.md', '---\nname: alpha\ndescription: 同名冲突副本\n---\n')
  await write('nested/deep/gamma/SKILL.md', '---\nname: gamma\ndescription: 深层目录中的 Skill。\n---\n# Gamma')
  return { root, skills, data }
}

test('registry scans real files, excludes node_modules, detects conflicts and errors', async () => {
  const { root, skills, data } = await fixture()
  const registry = new SkillRegistry({ roots: [skills, path.join(root, 'missing-root')], dataDir: data })
  await registry.init()
  const summary = registry.summary()
  assert.equal(summary.total, 5, 'alpha, beta, broken, dup, gamma')
  assert.equal(summary.ok, 3)
  assert.equal(summary.conflicts, 1)
  assert.equal(summary.errors, 1)
  assert.equal(summary.scanErrors.length, 1, 'missing root is reported')
  const alpha = registry.get('alpha')
  assert.ok(alpha)
  assert.equal(alpha.status, 'ok')
  assert.match(alpha.declared.description, /profiling/)
  assert.equal(alpha.files.scripts.length, 1)
  assert.equal(alpha.files.references.length, 1)
  assert.equal(alpha.files.templates.length, 1)
  assert.ok(!registry.list().some(e => e.name === 'ignored'), 'node_modules excluded')
  const dup = registry.all.find(e => e.status === 'conflict')
  assert.equal(dup.name, 'alpha')
  assert.ok(dup.conflictWith.endsWith(path.join('alpha', 'SKILL.md')))
  const broken = registry.all.find(e => e.name === 'broken')
  assert.ok(broken.errors.some(x => x.includes('name')))
  // declared vs inferred separation
  assert.ok(alpha.declared && alpha.inferred)
  assert.ok(alpha.inferred.inputTypes.some(t => t.type === 'profiling'))
  assert.ok(alpha.inferred.relatedSkills.some(r => r.name === 'beta'))
  // inventory files
  const inv = JSON.parse(await fsp.readFile(path.join(data, 'registry', 'skill_inventory.json'), 'utf8'))
  assert.equal(inv.skills.length, 5)
  const md = await fsp.readFile(path.join(data, 'registry', 'skill_inventory.md'), 'utf8')
  assert.match(md, /原始声明（declared）/)
  assert.match(md, /自动推断（inferred/)
  await fsp.rm(root, { recursive: true, force: true })
})

test('registry supports progressive loading, enable/disable, refresh diff and stale cleanup', async () => {
  const { root, skills, data } = await fixture()
  const registry = new SkillRegistry({ roots: [skills], dataDir: data })
  await registry.init()
  assert.deepEqual(registry.routable().map(e => e.name).sort(), ['alpha', 'beta', 'gamma'])
  const sections = await registry.getSections('alpha')
  assert.ok(sections.triggers?.length)
  const instructions = await registry.getInstructions('alpha')
  assert.match(instructions.content, /# Alpha/)
  assert.ok(!instructions.content.includes('name: alpha'), 'frontmatter removed')
  // disable
  await registry.setEnabled('beta', false)
  assert.ok(!registry.routable().some(e => e.name === 'beta'))
  const catalog = registry.catalogForPrompt()
  assert.ok(!catalog.includes('beta'))
  await registry.setEnabled('beta', true)
  // add a new skill → refresh detects
  await fsp.mkdir(path.join(skills, 'delta'), { recursive: true })
  await fsp.writeFile(path.join(skills, 'delta', 'SKILL.md'), '---\nname: delta\ndescription: 新增 Skill。\n---\n# Delta', 'utf8')
  const diff = await registry.scan()
  assert.deepEqual(diff.added, ['delta'])
  assert.ok(registry.get('delta'))
  // modify → changed
  await fsp.writeFile(path.join(skills, 'delta', 'SKILL.md'), '---\nname: delta\ndescription: 新增 Skill（已修改）。\n---\n# Delta', 'utf8')
  const diff2 = await registry.scan()
  assert.deepEqual(diff2.changed, ['delta'])
  // delete → removed and purged from index
  await fsp.rm(path.join(skills, 'delta'), { recursive: true, force: true })
  const diff3 = await registry.scan()
  assert.deepEqual(diff3.removed, ['delta'])
  assert.equal(registry.get('delta'), undefined)
  await fsp.rm(root, { recursive: true, force: true })
})

test('registry handles multiple roots and duplicate names across roots', async () => {
  const { root, skills, data } = await fixture()
  const second = path.join(root, 'second')
  await fsp.mkdir(path.join(second, 'alpha'), { recursive: true })
  await fsp.writeFile(path.join(second, 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: 第二个根目录中的 alpha。\n---\n', 'utf8')
  const registry = new SkillRegistry({ roots: [skills, second], dataDir: data })
  await registry.init()
  assert.equal(registry.get('alpha').root, skills, 'first root wins')
  assert.equal(registry.summary().conflicts, 2, 'dup in first root + alpha in second root')
  await fsp.rm(root, { recursive: true, force: true })
})
