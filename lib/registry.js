// Skill Registry：插件内置 Skill 的索引、启用/禁用与渐进式加载。
// 设计要点：
//   唯一来源：随插件发布的 skills/ 目录（bundledDir），运行时不扫描用户本地 Skill 目录。
//   阶段 1（scan）：只读取内置 SKILL.md 的 frontmatter、标题结构与目录文件清单，绝不执行任何脚本。
//   阶段 2（getSections）：对候选 Skill 按需读取“触发/输入/输出/风险”等分节。
//   阶段 3（getInstructions）：按需加载候选 Skill 的完整指令。
//   阶段 4：脚本、知识库、参考资料由子 Agent 按路径直接只读访问。
// 索引中 declared（Skill 原始声明）与 inferred（自动推断）严格分离。
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { parseFrontmatter, extractHeadings, extractSections } from './frontmatter.js'
import { ensureDir, nowIso, readJson, sha256, writeJsonAtomic, writeTextAtomic, formatBytes, uniq } from './util.js'
import { BUNDLED_SKILLS_SOURCE } from './bundled-skills.js'

export const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '__pycache__', '.venv', 'venv', '.tox',
  'dist', 'build', 'out', 'output', 'outputs', 'cache', '.cache', 'tmp', 'temp',
  '.idea', '.vscode', '.next', '.turbo', 'coverage', '.pytest_cache', '.mypy_cache',
  'site-packages', 'target', 'vendor', '.pnpm', '.yarn', '.gradle', '.m2',
])

const SCRIPT_EXT = new Set(['.py', '.sh', '.ps1', '.bat', '.cmd', '.js', '.mjs', '.cjs', '.ts', '.pl', '.rb', '.exe'])
const TEMPLATE_EXT = new Set(['.html', '.htm', '.jinja', '.j2', '.hbs', '.ejs', '.mustache'])
const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico', '.ttf', '.otf', '.woff', '.woff2', '.css', '.pdf'])
const DEP_FILES = [/^requirements.*\.txt$/i, /^pyproject\.toml$/i, /^environment\.ya?ml$/i, /^Pipfile$/i, /^setup\.py$/i]

const MAX_SKILL_MD_BYTES = 2 * 1024 * 1024
const MAX_TREE_ENTRIES = 4000
const MAX_TREE_DEPTH = 5

const EXT_TO_TYPE = {
  '.db': 'sqlite-db', '.sqlite': 'sqlite-db', '.json': 'json', '.jsonl': 'json', '.csv': 'table', '.tsv': 'table',
  '.xlsx': 'table', '.xls': 'table', '.html': 'report', '.htm': 'report', '.md': 'document',
  '.txt': 'text-log', '.log': 'text-log', '.gz': 'archive', '.zip': 'archive', '.tar': 'archive', '.tgz': 'archive',
  '.pt': 'tensor-dump', '.npy': 'tensor-dump', '.bin': 'tensor-dump', '.pb': 'tensor-dump', '.onnx': 'tensor-dump',
  '.py': 'script', '.sh': 'script', '.trace': 'trace', '.ftrace': 'trace', '.yaml': 'config', '.yml': 'config',
}

const DIR_HINTS = [
  [/cluster_analysis_output|cluster\.db|cluster_step_trace_time|cluster_analysis\.db/i, 'cluster-analysis-output'],
  [/_ascend_pt\b|^PROF_|profiler|msprof|trace_view|kernel_details|op_summary|step_trace_time|analysis\.db/i, 'profiling'],
  [/dump_info|\bbmc\b|ibmc|\bsel\b|eventlog|hdm\b/i, 'bmc-log'],
  [/hostbound|ftrace|cpuinfo|interrupts|cpufreq|\bnuma\b|collection_manifest/i, 'host-snapshot'],
  [/\bplog\b|\bslog\b|dmesg|syslog|\bmessages\b|npu-smi|\bhccl\b|\bubm\b|driver|firmware/i, 'device-log'],
  [/\bdump\b|\.npy\b|\.pt\b/i, 'dump-data'],
  [/version|\bcann\b|\bhdk\b|torch_npu|\bvllm\b|环境|env\b/i, 'env-info'],
  [/compare|comparison/i, 'compare-result'],
  [/gpu.*trace|trace.*gpu|\.trace\.json/i, 'gpu-trace'],
]

// 描述中的格式关键词（DB/TEXT/CSV 等没有扩展名写法的数据形态）。
const FORMAT_HINTS = [
  [/cluster_analysis_output/i, 'cluster-analysis-output'],
  [/JSON\s*trace|trace\.json/i, 'gpu-trace'],
  [/\bDB\b|sqlite/i, 'sqlite-db'],
  [/\bCSV\b|\bxlsx\b/i, 'table'],
  [/文本导出|TEXT\s*格式|文本格式/i, 'text-export'],
  [/ftrace|Host\s*快照/i, 'host-snapshot'],
  [/plog|slog|dmesg/i, 'device-log'],
  [/dump_info|BMC\s*日志|iBMC/i, 'bmc-log'],
  [/Profiling|Prof\s*数据|\bProf\b/i, 'profiling'],
  [/环境变量|版本信息|版本配套|配置漂移/i, 'env-info'],
  [/dump\s*数据|Dump\s*数据/i, 'dump-data'],
]

const TOOL_DICTIONARY = [
  'msprof-analyze', 'msProf', 'msprof', 'npu-smi', 'taskset', 'ftrace', 'perf', 'py-spy', 'torch_npu', 'torch',
  'vllm-ascend', 'vllm', 'pandas', 'openpyxl', 'numpy', 'sqlite3', 'jinja2', 'matplotlib', 'chokidar',
]

const RISK_DICTIONARY = [
  { flag: 'install', re: /安装|install|pip\s+install|自动安装/i },
  { flag: 'delete', re: /删除|清理|rm\s+-rf|remove|清空/i },
  { flag: 'write', re: /写入|修改|生成文件|输出到|write|落盘/i },
  { flag: 'system-change', re: /绑核|重启|修改配置|环境变量|taskset|irqbalance|migratepages|--execute|rollback|回滚/i },
  { flag: 'root', re: /\broot\b|sudo/i },
  { flag: 'load-test', re: /压力测试|负载测试|压测|benchmark|同负载/i },
  { flag: 'production', re: /生产|现网/i },
  { flag: 'network', re: /上传|联网|下载|download|远程/i },
]

function matchTerms(text, re) {
  const found = []
  const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')
  let m
  while ((m = global.exec(text))) {
    found.push(m[0])
    if (found.length >= 6) break
  }
  return uniq(found)
}

function classifyFile(rel) {
  const ext = path.extname(rel).toLowerCase()
  const base = path.basename(rel)
  if (DEP_FILES.some(re => re.test(base))) return 'deps'
  if (SCRIPT_EXT.has(ext)) return 'scripts'
  if (TEMPLATE_EXT.has(ext)) return 'templates'
  if (ASSET_EXT.has(ext)) return 'assets'
  if (/^references?\//i.test(rel) || /\.mdx?$/i.test(ext)) return 'references'
  if (/^tests?\//i.test(rel) || /(^|[._-])test/i.test(base)) return 'tests'
  if (/^docs?\//i.test(rel)) return 'docs'
  return 'other'
}

async function walkSkillDir(dir, relBase, state, depth) {
  if (depth > MAX_TREE_DEPTH || state.entries >= MAX_TREE_ENTRIES) return
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (state.entries >= MAX_TREE_ENTRIES) return
    const name = entry.name
    if (EXCLUDED_DIRS.has(name.toLowerCase())) continue
    const full = path.join(dir, name)
    const rel = relBase ? `${relBase}/${name}` : name
    if (entry.isSymbolicLink()) {
      state.links.push(rel)
      continue
    }
    if (entry.isDirectory()) {
      await walkSkillDir(full, rel, state, depth + 1)
      continue
    }
    if (!entry.isFile()) continue
    if (name.toUpperCase() === 'SKILL.MD') continue // Skill 定义文件本身不计入参考资料
    let st
    try {
      st = await fsp.stat(full)
    } catch {
      continue
    }
    state.entries++
    state.bytes += st.size
    const kind = classifyFile(rel)
    state.counts[kind] = (state.counts[kind] ?? 0) + 1
    state.bytesByKind[kind] = (state.bytesByKind[kind] ?? 0) + st.size
    const record = { path: rel, bytes: st.size }
    if (kind === 'scripts') state.scripts.push(record)
    else if (kind === 'references') state.references.push(record)
    else if (kind === 'assets') state.assets.push(record)
    else if (kind === 'templates') state.templates.push(record)
    else if (kind === 'tests') state.tests.push(record)
    else if (kind === 'docs') state.docs.push(record)
    else if (kind === 'deps') state.deps.push(record)
  }
}

async function parseDeps(dir, depFiles) {
  const out = []
  for (const dep of depFiles.slice(0, 6)) {
    const full = path.join(dir, dep.path)
    let text
    try {
      text = (await fsp.readFile(full, 'utf8')).slice(0, 64 * 1024)
    } catch {
      continue
    }
    const packages = []
    if (/requirements/i.test(dep.path)) {
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim()
        if (!t || t.startsWith('#') || t.startsWith('-')) continue
        const name = t.split(/[<>=!~\[;\s]/)[0].trim()
        if (name) packages.push(name)
      }
    } else if (/pyproject\.toml$/i.test(dep.path)) {
      const m = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(text)
      if (m) for (const part of m[1].split(',')) {
        const name = part.replace(/["'\s]/g, '').split(/[<>=!~\[]/)[0]
        if (name) packages.push(name)
      }
    } else if (/environment\.ya?ml$/i.test(dep.path)) {
      for (const line of text.split(/\r?\n/)) {
        const m = /^\s*-\s*([A-Za-z0-9_.-]+)/.exec(line)
        if (m) packages.push(m[1])
      }
    }
    out.push({ path: dep.path, packages: uniq(packages).slice(0, 60) })
  }
  return out
}

function inferMetadata({ description, headings, files, allNames, selfName }) {
  const text = `${description}\n${headings.map(h => h.text).join('\n')}`
  const fileNames = files.scripts.map(s => s.path).join(' ') + ' ' + files.references.map(s => s.path).join(' ')
  const outputPhraseRe = /(?:生成|输出|产出|交付|produce|generate)[^。；;]{0,60}?[A-Za-z0-9_\-/]+\.(?:html|md|json|xlsx|csv|txt|py)/gi

  const triggers = []
  for (const re of [/'([^'\n]{2,40})'/g, /“([^”\n]{2,40})”/g, /「([^」\n]{2,40})」/g, /"([^"\n]{2,40})"/g]) {
    let m
    while ((m = re.exec(description)) && triggers.length < 12) {
      const phrase = m[1].trim()
      if (phrase && !triggers.some(t => t.text === phrase)) triggers.push({ text: phrase, basis: 'description 中的引号短语' })
    }
  }
  for (const m of description.matchAll(/当用户([^。；;]{4,80})/g)) {
    if (triggers.length < 16) triggers.push({ text: `当用户${m[1].trim()}`, basis: 'description 中的“当用户…”从句' })
  }
  const useWhen = /Use when\s+([^。；;]{4,120})/i.exec(description)
  if (useWhen && triggers.length < 16) triggers.push({ text: useWhen[1].trim(), basis: 'description 中的 “Use when …” 从句' })

  // 输入扩展名只从“声明文本”推断，并剔除“生成/输出 xxx.html”这类输出短语，避免把产物当成输入。
  const inputText = `${description}\n${headings.filter(h => !/输出|产物|报告|交付|output|deliverable/i.test(h.text)).map(h => h.text).join('\n')}`.replace(outputPhraseRe, ' ')
  const extSet = new Map()
  for (const m of inputText.matchAll(/\.([A-Za-z][A-Za-z0-9]{0,5})\b/g)) {
    const ext = '.' + m[1].toLowerCase()
    if (EXT_TO_TYPE[ext] && !extSet.has(ext)) extSet.set(ext, 'description/标题中出现的扩展名')
  }
  const inputExtensions = [...extSet].map(([ext, basis]) => ({ ext, type: EXT_TO_TYPE[ext], basis }))

  const inputTypes = new Map()
  for (const item of inputExtensions) inputTypes.set(item.type, `扩展名 ${item.ext}`)
  for (const [re, type] of FORMAT_HINTS) {
    const m = re.exec(inputText)
    if (m && !inputTypes.has(type)) inputTypes.set(type, `描述关键词 “${m[0]}”`)
  }
  for (const [re, type] of DIR_HINTS) {
    const m = re.exec(inputText) || re.exec(fileNames)
    if (m && !inputTypes.has(type)) inputTypes.set(type, `关键词 “${m[0]}”`)
  }

  const outputs = []
  for (const m of description.matchAll(/(?:生成|输出|产出|交付|produce|generate)[^。；;]{0,40}?([A-Za-z0-9_\-]+\.(?:html|md|json|xlsx|csv|txt|py))/gi)) {
    outputs.push({ name: m[1], basis: 'description 中的“生成/输出”短语' })
  }
  for (const t of files.templates.slice(0, 8)) outputs.push({ name: t.path, basis: '模板文件' })
  if (!outputs.length && /报告|report/i.test(text)) outputs.push({ name: '(未指明文件名的报告)', basis: 'description 提到报告' })

  const heavyBasis = []
  for (const type of ['profiling', 'cluster-analysis-output', 'host-snapshot', 'gpu-trace', 'trace']) {
    if (inputTypes.has(type)) heavyBasis.push(`输入类型 ${type}`)
  }
  if (files.scripts.length && /解析|分析|analy[sz]e|parse/i.test(fileNames)) heavyBasis.push('附带解析脚本')
  const heavy = { value: heavyBasis.length > 0, basis: heavyBasis }
  const parallelSafe = heavy.value
    ? { value: 'caution', basis: '可能对大体量数据做高 CPU/内存/IO 解析，需限制并发' }
    : { value: 'yes', basis: '未发现大体量解析特征' }

  const linuxTerms = matchTerms(text, /Linux|宿主机|root|taskset|ftrace|msprof|npu-smi|python3|服务器/i)
  const requiresLinux = { value: linuxTerms.length > 0, basis: linuxTerms }

  const externalTools = TOOL_DICTIONARY.filter(t => new RegExp(`(^|[^A-Za-z0-9_-])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_-]|$)`, 'i').test(text))

  const riskFlags = []
  for (const { flag, re } of RISK_DICTIONARY) {
    const terms = matchTerms(text, re)
    if (terms.length) riskFlags.push({ flag, basis: terms })
  }
  if (heavy.value) riskFlags.push({ flag: 'heavy-io', basis: heavyBasis })

  const relatedSkills = []
  for (const other of allNames) {
    if (other === selfName) continue
    const idx = description.indexOf(other)
    if (idx < 0) continue
    const before = description.slice(Math.max(0, idx - 40), idx)
    const sentence = description.slice(Math.max(0, description.lastIndexOf('。', idx) + 1), description.indexOf('。', idx) >>> 0 || description.length)
    let relation = 'related'
    if (/不用于|不适用|不属于|而不是|不用|改用|用\s*$|使用\s*$/.test(before)) relation = 'alternative-for'
    else if (/先|前置|依赖|需要|配合/.test(before)) relation = 'prerequisite'
    else if (/后|再|然后/.test(before)) relation = 'follow-up'
    relatedSkills.push({ name: other, relation, basis: sentence.trim().slice(0, 160) })
  }

  const standalone = /必须先|需要先|依赖|前提|安装/.test(description)
    ? { value: 'conditional', basis: 'description 含“必须先/需要先/依赖/前提/安装”等前置条件词' }
    : { value: true, basis: '未发现前置条件词' }

  return {
    triggers,
    inputExtensions,
    inputTypes: [...inputTypes].map(([type, basis]) => ({ type, basis })),
    outputs,
    heavy,
    parallelSafe,
    requiresLinux,
    externalTools,
    riskFlags,
    relatedSkills,
    standalone,
  }
}

export class SkillRegistry {
  constructor({ bundledDir, dataDir, logger = console }) {
    if (!bundledDir) throw new Error('SkillRegistry 需要 bundledDir（插件内置 Skill 目录）')
    this.source = BUNDLED_SKILLS_SOURCE
    this.bundledDir = path.resolve(bundledDir)
    this.dataDir = dataDir
    this.logger = logger
    this.entries = new Map() // name -> entry
    this.all = [] // 含冲突/失败项
    this.lastScanAt = null
    this.lastScanDurationMs = null
    this.lastDiff = null
    this.scanErrors = []
    this.stateFile = path.join(dataDir, 'config', 'skills-state.json')
    this.enabledState = {}
    this._scanPromise = null
  }

  async init() {
    this.enabledState = await readJson(this.stateFile, {})
    await this.scan()
  }

  async _findSkillFiles(root) {
    const found = []
    const state = { count: 0 }
    const walk = async (dir, depth) => {
      if (depth > 8 || state.count > 5000) return
      let entries
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true })
      } catch (error) {
        this.scanErrors.push({ root, path: dir, error: `无法读取目录: ${error.code ?? error.message}` })
        return
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (EXCLUDED_DIRS.has(entry.name.toLowerCase())) continue
          await walk(full, depth + 1)
        } else if (entry.isFile() && entry.name.toUpperCase() === 'SKILL.MD') {
          state.count++
          found.push(full)
        }
      }
    }
    await walk(root, 0)
    return found
  }

  async _buildEntry(skillFile, root) {
    const dir = path.dirname(skillFile)
    const dirName = path.basename(dir)
    const errors = []
    let st
    try {
      st = await fsp.stat(skillFile)
    } catch (error) {
      return { name: dirName, dir, skillFile, root, status: 'error', errors: [`无法读取 SKILL.md: ${error.message}`], enabled: true }
    }
    let text = ''
    let truncated = false
    try {
      const buf = await fsp.readFile(skillFile)
      if (buf.length > MAX_SKILL_MD_BYTES) {
        text = buf.subarray(0, MAX_SKILL_MD_BYTES).toString('utf8')
        truncated = true
        errors.push(`SKILL.md 超过 ${formatBytes(MAX_SKILL_MD_BYTES)}，仅索引前部内容`)
      } else text = buf.toString('utf8')
    } catch (error) {
      return { name: dirName, dir, skillFile, root, status: 'error', errors: [`读取失败: ${error.message}`], enabled: true }
    }

    const fm = parseFrontmatter(text)
    if (fm.error) errors.push(`frontmatter 解析失败: ${fm.error}`)
    const declaredName = typeof fm.data.name === 'string' ? fm.data.name.trim() : ''
    const description = typeof fm.data.description === 'string' ? fm.data.description.trim() : ''
    const name = declaredName || dirName
    if (!fm.hasFrontmatter) errors.push('SKILL.md 缺少 YAML frontmatter')
    if (!declaredName) errors.push('frontmatter 缺少 name')
    if (!description) errors.push('frontmatter 缺少 description')
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) errors.push(`name “${name}” 不符合 kebab-case 规范`)

    const headings = extractHeadings(text, fm.bodyStartLine)
    const tree = { entries: 0, bytes: 0, counts: {}, bytesByKind: {}, scripts: [], references: [], assets: [], templates: [], tests: [], docs: [], deps: [], links: [] }
    await walkSkillDir(dir, '', tree, 0)
    const pythonDeps = await parseDeps(dir, tree.deps)

    const entry = {
      name,
      dir,
      skillFile,
      root,
      status: errors.length ? 'error' : 'ok',
      errors,
      enabled: true,
      declared: {
        hasFrontmatter: fm.hasFrontmatter,
        frontmatter: fm.data,
        name: declaredName,
        description,
        whenToUse: typeof fm.data.whenToUse === 'string' ? fm.data.whenToUse : undefined,
        bodyStartLine: fm.bodyStartLine,
        headings,
        truncated,
      },
      files: {
        fileCount: tree.entries,
        totalBytes: tree.bytes,
        counts: tree.counts,
        bytesByKind: tree.bytesByKind,
        scripts: tree.scripts.sort((a, b) => b.bytes - a.bytes).slice(0, 80),
        references: tree.references.sort((a, b) => b.bytes - a.bytes).slice(0, 80),
        assets: tree.assets.slice(0, 40),
        templates: tree.templates.slice(0, 40),
        tests: tree.tests.slice(0, 40),
        docs: tree.docs.slice(0, 40),
        pythonDeps,
        symlinks: tree.links.slice(0, 20),
        treeTruncated: tree.entries >= MAX_TREE_ENTRIES,
      },
      digest: sha256(text),
      bytes: st.size,
      mtimeMs: st.mtimeMs,
      scannedAt: nowIso(),
    }
    return entry
  }

  /** 重新索引插件内置 Skill（供 insight_skills refresh / 工作台“重新加载”使用）。 */
  async scan() {
    if (this._scanPromise) return this._scanPromise
    this._scanPromise = (async () => {
      const started = Date.now()
      this.scanErrors = []
      const previous = new Map(this.all.map(e => [e.skillFile, e]))
      const built = []
      const root = this.bundledDir
      let st
      try {
        st = await fsp.stat(root)
      } catch {
        this.scanErrors.push({ root, path: root, error: '插件内置 Skill 目录不存在或不可访问，请重新安装插件' })
      }
      if (st && !st.isDirectory()) {
        this.scanErrors.push({ root, path: root, error: '插件内置 Skill 路径不是目录，请重新安装插件' })
      } else if (st) {
        const files = await this._findSkillFiles(root)
        for (const file of files) {
          try {
            built.push(await this._buildEntry(file, root))
          } catch (error) {
            this.scanErrors.push({ root, path: file, error: `索引失败: ${error.message}` })
          }
        }
      }

      // 冲突检测：同名 Skill 以路径顺序的第一个为准，其余标记 conflict。
      const winners = new Map()
      for (const entry of built) {
        const winner = winners.get(entry.name)
        if (!winner) {
          winners.set(entry.name, entry)
          continue
        }
        entry.status = 'conflict'
        entry.conflictWith = winner.skillFile
        entry.errors = [...entry.errors, `与 ${winner.skillFile} 重名，已被其遮蔽`]
      }

      const allNames = [...winners.keys()]
      for (const entry of built) {
        if (entry.status === 'ok' || entry.status === 'error') {
          entry.inferred = inferMetadata({
            description: entry.declared?.description ?? '',
            headings: entry.declared?.headings ?? [],
            files: entry.files ?? { scripts: [], references: [], templates: [] },
            allNames,
            selfName: entry.name,
          })
        }
        const state = this.enabledState[entry.name]
        entry.enabled = state?.enabled !== false
        entry.note = state?.note
      }

      const diff = { added: [], changed: [], removed: [], unchanged: [] }
      const currentFiles = new Set(built.map(e => e.skillFile))
      for (const entry of built) {
        const old = previous.get(entry.skillFile)
        if (!old) diff.added.push(entry.name)
        else if (old.digest !== entry.digest || old.status !== entry.status) diff.changed.push(entry.name)
        else diff.unchanged.push(entry.name)
      }
      for (const [file, old] of previous) if (!currentFiles.has(file)) diff.removed.push(old.name)

      this.all = built
      this.entries = new Map()
      for (const entry of built) {
        if (entry.status === 'conflict') continue
        if (!this.entries.has(entry.name)) this.entries.set(entry.name, entry)
      }
      this.lastScanAt = nowIso()
      this.lastScanDurationMs = Date.now() - started
      this.lastDiff = diff
      await this.writeInventory()
      try {
        this.onChange?.()
      } catch (error) {
        this.logger?.debug?.(`[insight] Skill 变更通知失败: ${error.message}`)
      }
      return diff
    })()
    try {
      return await this._scanPromise
    } finally {
      this._scanPromise = null
    }
  }

  list({ includeDisabled = true, includeConflicts = false } = {}) {
    return this.all.filter(e => {
      if (!includeConflicts && e.status === 'conflict') return false
      if (!includeDisabled && !e.enabled) return false
      return true
    })
  }

  /** 可参与路由的 Skill（启用、加载成功）。 */
  routable() {
    return this.all.filter(e => e.status === 'ok' && e.enabled)
  }

  get(name) {
    return this.entries.get(name)
  }

  async setEnabled(name, enabled, note) {
    const entry = this.get(name)
    if (!entry) throw new Error(`未找到 Skill: ${name}`)
    this.enabledState[name] = { enabled: !!enabled, note, updatedAt: nowIso() }
    await writeJsonAtomic(this.stateFile, this.enabledState)
    for (const e of this.all) if (e.name === name) e.enabled = !!enabled
    await this.writeInventory()
    try {
      this.onChange?.()
    } catch (error) {
      this.logger?.debug?.(`[insight] Skill 变更通知失败: ${error.message}`)
    }
    return entry
  }

  /** 阶段 2：按需读取候选 Skill 的关键分节。 */
  async getSections(name) {
    const entry = this.get(name)
    if (!entry) return undefined
    const text = await fsp.readFile(entry.skillFile, 'utf8')
    const fm = parseFrontmatter(text)
    return extractSections(text, fm.bodyStartLine)
  }

  /** 阶段 3：按需加载完整指令（去掉 frontmatter）。 */
  async getInstructions(name, { maxChars = 120000 } = {}) {
    const entry = this.get(name)
    if (!entry) return undefined
    const text = await fsp.readFile(entry.skillFile, 'utf8')
    const fm = parseFrontmatter(text)
    const body = fm.body.trim()
    return {
      name: entry.name,
      dir: entry.dir,
      skillFile: entry.skillFile,
      content: body.length > maxChars ? body.slice(0, maxChars) + '\n…[指令过长已截断，请直接读取 SKILL.md 获取完整内容]' : body,
      truncated: body.length > maxChars,
    }
  }

  /** 面向路由模型的紧凑目录（只含声明信息 + 少量推断，不含全文）。 */
  catalogForPrompt({ names } = {}) {
    const list = this.routable().filter(e => !names || names.includes(e.name))
    return list.map(e => {
      const inf = e.inferred ?? {}
      const inputs = (inf.inputTypes ?? []).map(t => t.type).join(', ')
      const outputs = (inf.outputs ?? []).slice(0, 3).map(o => o.name).join(', ')
      const related = (inf.relatedSkills ?? []).map(r => `${r.relation}:${r.name}`).join(', ')
      const flags = [
        inf.heavy?.value ? 'heavy' : null,
        inf.parallelSafe?.value === 'caution' ? 'parallel-caution' : null,
        inf.requiresLinux?.value ? 'needs-linux' : null,
        ...(inf.riskFlags ?? []).map(r => `risk:${r.flag}`),
      ].filter(Boolean).join(', ')
      return [
        `- ${e.name}`,
        `  description: ${e.declared.description}`,
        inputs ? `  inferred_inputs: ${inputs}` : null,
        outputs ? `  inferred_outputs: ${outputs}` : null,
        related ? `  related: ${related}` : null,
        flags ? `  flags: ${flags}` : null,
        `  dir: ${e.dir}`,
      ].filter(Boolean).join('\n')
    })
  }

  describe(name) {
    const entry = this.get(name) ?? this.all.find(e => e.name === name)
    if (!entry) return undefined
    return {
      name: entry.name,
      status: entry.status,
      enabled: entry.enabled,
      errors: entry.errors,
      conflictWith: entry.conflictWith,
      dir: entry.dir,
      skillFile: entry.skillFile,
      root: entry.root,
      description: entry.declared?.description,
      frontmatter: entry.declared?.frontmatter,
      headings: entry.declared?.headings,
      files: entry.files,
      inferred: entry.inferred,
      digest: entry.digest,
      bytes: entry.bytes,
      scannedAt: entry.scannedAt,
      note: entry.note,
    }
  }

  summary() {
    const ok = this.all.filter(e => e.status === 'ok')
    return {
      source: this.source,
      bundledDir: this.bundledDir,
      total: this.all.length,
      ok: ok.length,
      enabled: ok.filter(e => e.enabled).length,
      disabled: ok.filter(e => !e.enabled).length,
      conflicts: this.all.filter(e => e.status === 'conflict').length,
      errors: this.all.filter(e => e.status === 'error').length,
      scanErrors: this.scanErrors,
      lastScanAt: this.lastScanAt,
      lastScanDurationMs: this.lastScanDurationMs,
      lastDiff: this.lastDiff,
    }
  }

  inventoryObject() {
    return {
      schema: 'insight-agent/skill-inventory@2',
      generatedAt: nowIso(),
      plugin: '智析 · Insight Agent',
      source: this.source,
      bundledDir: this.bundledDir,
      summary: this.summary(),
      skills: this.all.map(e => ({
        name: e.name,
        status: e.status,
        enabled: e.enabled,
        errors: e.errors,
        conflictWith: e.conflictWith,
        dir: e.dir,
        skillFile: e.skillFile,
        root: e.root,
        digest: e.digest,
        bytes: e.bytes,
        modifiedAt: e.mtimeMs ? new Date(e.mtimeMs).toISOString() : undefined,
        declared: e.declared,
        files: e.files,
        inferred: e.inferred,
        note: e.note,
      })),
    }
  }

  inventoryMarkdown() {
    const s = this.summary()
    const lines = []
    lines.push('# 内置 Skill 清单（智析 · Insight Agent）')
    lines.push('')
    lines.push(`- 生成时间：${nowIso()}`)
    lines.push('- 来源：插件内置（随插件版本发布，运行时不扫描本机 Skill 目录）')
    lines.push(`- 内置目录：\`${this.bundledDir}\``)
    lines.push(`- 识别总数：${s.total}（可用 ${s.ok}，其中启用 ${s.enabled}、禁用 ${s.disabled}；冲突 ${s.conflicts}；加载失败 ${s.errors}）`)
    if (s.scanErrors.length) {
      lines.push(`- 索引告警：${s.scanErrors.length} 条`)
      for (const err of s.scanErrors) lines.push(`  - ${err.path}: ${err.error}`)
    }
    lines.push('')
    lines.push('> 说明：`declared` 为 Skill 原始声明（frontmatter、标题、文件清单）；`inferred` 为插件自动推断，仅用于辅助路由，不等同于 Skill 的正式声明。')
    lines.push('')
    lines.push('## 概览')
    lines.push('')
    lines.push('| Skill | 状态 | 启用 | 目录 | 文件数 | 脚本 | 参考资料 | 模板 | 摘要(前 12 位) |')
    lines.push('|---|---|---|---|---|---|---|---|---|')
    for (const e of this.all) {
      lines.push(`| ${e.name} | ${e.status}${e.conflictWith ? '（被遮蔽）' : ''} | ${e.enabled ? '是' : '否'} | \`${e.dir}\` | ${e.files?.fileCount ?? 0} | ${e.files?.scripts?.length ?? 0} | ${e.files?.references?.length ?? 0} | ${e.files?.templates?.length ?? 0} | ${(e.digest ?? '').slice(0, 12)} |`)
    }
    lines.push('')
    for (const e of this.all) {
      lines.push(`## ${e.name}`)
      lines.push('')
      lines.push(`- 目录：\`${e.dir}\``)
      lines.push(`- SKILL.md：\`${e.skillFile}\`（${formatBytes(e.bytes ?? 0)}，SHA-256 \`${e.digest ?? ''}\`）`)
      lines.push(`- 状态：${e.status}${e.enabled ? '' : '（已禁用）'}`)
      if (e.errors?.length) for (const err of e.errors) lines.push(`- 加载问题：${err}`)
      lines.push('')
      lines.push('### 原始声明（declared）')
      lines.push('')
      lines.push(`- name：${e.declared?.name || '(缺失)'}`)
      lines.push(`- description：${e.declared?.description || '(缺失)'}`)
      const otherKeys = Object.keys(e.declared?.frontmatter ?? {}).filter(k => !['name', 'description'].includes(k))
      if (otherKeys.length) lines.push(`- 其他 frontmatter 字段：${otherKeys.join(', ')}`)
      if (e.declared?.headings?.length) {
        lines.push('- 标题结构：')
        for (const h of e.declared.headings.slice(0, 40)) lines.push(`  - L${h.line} ${'#'.repeat(h.level)} ${h.text}`)
      }
      if (e.files) {
        lines.push(`- 文件：共 ${e.files.fileCount} 个，${formatBytes(e.files.totalBytes)}`)
        if (e.files.scripts.length) lines.push(`- 脚本（不执行，仅登记）：${e.files.scripts.slice(0, 20).map(s => `\`${s.path}\``).join('、')}`)
        if (e.files.references.length) lines.push(`- 参考资料：${e.files.references.slice(0, 20).map(s => `\`${s.path}\``).join('、')}`)
        if (e.files.templates.length) lines.push(`- 模板：${e.files.templates.slice(0, 20).map(s => `\`${s.path}\``).join('、')}`)
        if (e.files.assets.length) lines.push(`- 资源：${e.files.assets.slice(0, 20).map(s => `\`${s.path}\``).join('、')}`)
        if (e.files.pythonDeps?.length) lines.push(`- Python 依赖：${e.files.pythonDeps.map(d => `\`${d.path}\` → ${d.packages.join(', ') || '(未解析出包名)'}`).join('；')}`)
        if (e.files.symlinks?.length) lines.push(`- 符号链接（未跟随）：${e.files.symlinks.join('、')}`)
      }
      lines.push('')
      lines.push('### 自动推断（inferred，非 Skill 正式声明）')
      lines.push('')
      const inf = e.inferred
      if (!inf) lines.push('- （加载失败，未推断）')
      else {
        if (inf.triggers?.length) lines.push(`- 触发短语：${inf.triggers.map(t => `“${t.text}”`).join('、')}`)
        if (inf.inputTypes?.length) lines.push(`- 输入类型：${inf.inputTypes.map(t => `${t.type}（${t.basis}）`).join('；')}`)
        if (inf.outputs?.length) lines.push(`- 输出：${inf.outputs.map(o => `${o.name}（${o.basis}）`).join('；')}`)
        lines.push(`- 重型解析：${inf.heavy.value ? '是' : '否'}（${inf.heavy.basis.join('；') || '无依据'}）`)
        lines.push(`- 并行建议：${inf.parallelSafe.value}（${inf.parallelSafe.basis}）`)
        lines.push(`- 依赖 Linux/目标主机：${inf.requiresLinux.value ? '是' : '否'}（${inf.requiresLinux.basis.join('、') || '无依据'}）`)
        if (inf.externalTools?.length) lines.push(`- 可能涉及的外部工具：${inf.externalTools.join('、')}`)
        if (inf.riskFlags?.length) lines.push(`- 风险标记：${inf.riskFlags.map(r => `${r.flag}（${r.basis.join('/')}）`).join('；')}`)
        if (inf.relatedSkills?.length) lines.push(`- 关联 Skill：${inf.relatedSkills.map(r => `${r.name} [${r.relation}]`).join('、')}`)
        lines.push(`- 独立运行：${inf.standalone.value === true ? '是' : inf.standalone.value}（${inf.standalone.basis}）`)
      }
      lines.push('')
    }
    return lines.join('\n')
  }

  async writeInventory() {
    const dir = path.join(this.dataDir, 'registry')
    await ensureDir(dir)
    await writeJsonAtomic(path.join(dir, 'skill_inventory.json'), this.inventoryObject())
    await writeTextAtomic(path.join(dir, 'skill_inventory.md'), this.inventoryMarkdown())
  }
}
