// SKILL.md 元数据解析：YAML frontmatter 子集 + Markdown 标题/分节提取。
// 只做只读解析，不执行任何脚本。

/** 解析 --- 包裹的 frontmatter；返回 data、body 及 body 起始行号（1-based）。 */
export function parseFrontmatter(text) {
  const normalized = String(text ?? '').replace(/^\uFEFF/, '')
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(normalized)
  if (!match) return { hasFrontmatter: false, data: {}, body: normalized, bodyStartLine: 1, raw: '' }
  const raw = match[1]
  const body = normalized.slice(match[0].length)
  const bodyStartLine = normalized.slice(0, match[0].length).split(/\r?\n/).length
  let data = {}
  let error
  try {
    data = parseSimpleYaml(raw)
  } catch (e) {
    error = e?.message ?? String(e)
  }
  return { hasFrontmatter: true, data, body, bodyStartLine, raw, error }
}

function stripComment(value) {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(value[i - 1]))) return value.slice(0, i).trimEnd()
  }
  return value.trimEnd()
}

function parseScalar(raw) {
  const value = stripComment(String(raw ?? '').trim())
  if (value === '') return ''
  if (value === '~' || value === 'null' || value === 'Null' || value === 'NULL') return null
  if (value === 'true' || value === 'True' || value === 'TRUE') return true
  if (value === 'false' || value === 'False' || value === 'FALSE') return false
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      return JSON.parse(value)
    } catch {
      return value.slice(1, -1)
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) return value.slice(1, -1).replace(/''/g, "'")
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim()
    if (!inner) return []
    return splitFlow(inner).map(item => parseScalar(item))
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    const inner = value.slice(1, -1).trim()
    const out = {}
    if (!inner) return out
    for (const part of splitFlow(inner)) {
      const idx = part.indexOf(':')
      if (idx < 0) continue
      out[parseScalar(part.slice(0, idx))] = parseScalar(part.slice(idx + 1))
    }
    return out
  }
  if (/^-?\d+$/.test(value)) return Number(value)
  if (/^-?\d*\.\d+$/.test(value)) return Number(value)
  return value
}

function splitFlow(text) {
  const parts = []
  let depth = 0
  let inSingle = false
  let inDouble = false
  let current = ''
  for (const ch of text) {
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++
      else if (ch === ']' || ch === '}') depth--
      else if (ch === ',' && depth === 0) {
        parts.push(current.trim())
        current = ''
        continue
      }
    }
    current += ch
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

/**
 * 极简 YAML 解析：支持顶层/嵌套键、块标量（| >）、短横线列表、引号与流式集合。
 * 足以覆盖 SKILL.md frontmatter 的常见写法；遇到无法解析的结构保留为字符串。
 */
export function parseSimpleYaml(source) {
  const lines = String(source ?? '').split(/\r?\n/)
  let i = 0
  const indentOf = line => line.match(/^[ \t]*/)[0].replace(/\t/g, '  ').length

  function parseBlockScalar(marker, parentIndent) {
    const collected = []
    let blockIndent = null
    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim()) {
        collected.push('')
        i++
        continue
      }
      const ind = indentOf(line)
      if (ind <= parentIndent) break
      if (blockIndent === null) blockIndent = ind
      collected.push(line.slice(Math.min(ind, blockIndent)))
      i++
    }
    while (collected.length && collected[collected.length - 1] === '') collected.pop()
    const folded = marker.startsWith('>')
    const chomp = marker.endsWith('-')
    let text
    if (folded) {
      const parts = []
      let buffer = ''
      for (const line of collected) {
        if (line === '') {
          parts.push(buffer)
          buffer = ''
          parts.push('')
        } else if (buffer) buffer += ' ' + line
        else buffer = line
      }
      if (buffer) parts.push(buffer)
      text = parts.join('\n').replace(/\n{3,}/g, '\n\n')
    } else {
      text = collected.join('\n')
    }
    if (!chomp && text) text += '\n'
    return text
  }

  function parseList(indent) {
    const items = []
    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim() || /^\s*#/.test(line)) {
        i++
        continue
      }
      const ind = indentOf(line)
      if (ind < indent) break
      const m = /^\s*-\s*(.*)$/.exec(line)
      if (!m) break
      const rest = m[1]
      i++
      if (rest === '') {
        const next = lines[i]
        if (next !== undefined && indentOf(next) > ind) items.push(parseBlock(indentOf(next)))
        else items.push(null)
      } else if (/^[^:#]+:\s*(.*)$/.test(rest) && !/^["'[{]/.test(rest)) {
        // 列表项是对象：- key: value
        const obj = {}
        const km = /^([^:#]+):\s*(.*)$/.exec(rest)
        obj[km[1].trim()] = km[2] === '' ? null : parseScalar(km[2])
        const next = lines[i]
        if (next !== undefined && indentOf(next) > ind) Object.assign(obj, parseBlock(indentOf(next)))
        items.push(obj)
      } else {
        items.push(parseScalar(rest))
      }
    }
    return items
  }

  function parseBlock(indent) {
    const obj = {}
    while (i < lines.length) {
      const line = lines[i]
      if (!line.trim() || /^\s*#/.test(line)) {
        i++
        continue
      }
      const ind = indentOf(line)
      if (ind < indent) break
      if (ind > indent) {
        i++
        continue
      }
      const m = /^([^:#][^:]*?)\s*:\s*(.*)$/.exec(line)
      if (!m) {
        i++
        continue
      }
      const key = m[1].trim().replace(/^["']|["']$/g, '')
      const rest = m[2]
      i++
      if (rest === '') {
        const next = lines[i]
        if (next !== undefined && indentOf(next) > ind) {
          if (/^\s*-\s*/.test(next)) obj[key] = parseList(indentOf(next))
          else obj[key] = parseBlock(indentOf(next))
        } else obj[key] = null
      } else if (/^[|>][-+]?$/.test(rest.trim())) {
        obj[key] = parseBlockScalar(rest.trim(), ind)
      } else {
        obj[key] = parseScalar(rest)
      }
    }
    return obj
  }

  const root = parseBlock(0)
  return root
}

/** 提取 Markdown 标题（跳过代码块），返回 [{ level, text, line }]，line 为文件内 1-based 行号。 */
export function extractHeadings(text, bodyStartLine = 1) {
  const lines = String(text ?? '').split(/\r?\n/)
  const headings = []
  let inFence = false
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (m) headings.push({ level: m[1].length, text: m[2].trim(), line: idx + bodyStartLine })
  }
  return headings
}

const SECTION_PATTERNS = [
  { key: 'notApplicable', re: /不适用|不用于|禁止|限制|边界|limitation|not\s*for/i },
  { key: 'triggers', re: /触发|场景|适用|何时|when\s*to\s*use|usage|用法/i },
  { key: 'inputs', re: /输入|数据|参数|input|前置|准备|依赖|环境/i },
  { key: 'collect', re: /采集|收集|获取|collect|capture|gather/i },
  { key: 'outputs', re: /输出|产物|报告|交付|output|deliverable|report/i },
  { key: 'risks', re: /风险|注意|安全|授权|回滚|risk|caution|warning/i },
  { key: 'parallel', re: /并行|并发|parallel/i },
]

/** 按标题分节，返回 { [key]: [{ title, line, text }] }（每节文本有上限）。 */
export function extractSections(text, bodyStartLine = 1, { maxChars = 1600, maxSectionsPerKey = 3 } = {}) {
  const lines = String(text ?? '').split(/\r?\n/)
  const headings = extractHeadings(text, bodyStartLine)
  const result = {}
  for (const h of headings) {
    if (h.level > 3) continue
    const key = SECTION_PATTERNS.find(p => p.re.test(h.text))?.key
    if (!key) continue
    const startIdx = h.line - bodyStartLine + 1
    const next = headings.find(x => x.line > h.line && x.level <= h.level)
    const endIdx = next ? next.line - bodyStartLine : lines.length
    const body = lines
      .slice(startIdx, endIdx)
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (!body) continue
    result[key] ??= []
    if (result[key].length >= maxSectionsPerKey) continue
    result[key].push({ title: h.text, line: h.line, text: body.length > maxChars ? body.slice(0, maxChars) + '…' : body })
  }
  return result
}
