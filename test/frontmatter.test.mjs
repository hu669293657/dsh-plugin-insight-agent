import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFrontmatter, parseSimpleYaml, extractHeadings, extractSections } from '../lib/frontmatter.js'

test('parseFrontmatter reads name and description', () => {
  const text = '---\nname: cluster-analysis\ndescription: 分析单份昇腾 NPU 卡级 Prof。\n---\n\n# 标题\n正文'
  const fm = parseFrontmatter(text)
  assert.equal(fm.hasFrontmatter, true)
  assert.equal(fm.data.name, 'cluster-analysis')
  assert.equal(fm.data.description, '分析单份昇腾 NPU 卡级 Prof。')
  assert.equal(fm.body.trim(), '# 标题\n正文')
  assert.equal(fm.bodyStartLine, 5)
})

test('parseFrontmatter handles quoted values and CRLF', () => {
  const text = '---\r\nname: "cluster-compare"\r\ndescription: "对比两个集群，例如 \'对比正常和异常环境\'。"\r\n---\r\nbody'
  const fm = parseFrontmatter(text)
  assert.equal(fm.data.name, 'cluster-compare')
  assert.match(fm.data.description, /对比正常和异常环境/)
})

test('parseSimpleYaml supports block scalars, lists and nested maps', () => {
  const data = parseSimpleYaml('name: x\ndescription: |\n  line1\n  line2\ntags:\n  - a\n  - b\nmeta:\n  owner: me\n  level: 2\nflag: true\n')
  assert.equal(data.name, 'x')
  assert.equal(data.description, 'line1\nline2\n')
  assert.deepEqual(data.tags, ['a', 'b'])
  assert.deepEqual(data.meta, { owner: 'me', level: 2 })
  assert.equal(data.flag, true)
})

test('extractHeadings skips code fences and records line numbers', () => {
  const text = '# A\n```\n# not heading\n```\n## B\n### C'
  const headings = extractHeadings(text, 1)
  assert.deepEqual(headings.map(h => [h.level, h.text, h.line]), [[1, 'A', 1], [2, 'B', 5], [3, 'C', 6]])
})

test('extractSections groups sections by purpose', () => {
  const text = '# T\n## 触发场景\n当用户要求对比时触发。\n## 输入\n两份 Prof。\n## 不适用\n单卡分析。'
  const sections = extractSections(text, 1)
  assert.ok(sections.triggers?.some(s => s.title === '触发场景'))
  assert.ok(sections.inputs?.some(s => s.title === '输入'))
  assert.ok(sections.notApplicable?.some(s => s.title === '不适用'))
})

test('missing frontmatter is reported, not thrown', () => {
  const fm = parseFrontmatter('# no frontmatter')
  assert.equal(fm.hasFrontmatter, false)
  assert.deepEqual(fm.data, {})
})
