// 维护者脚本：将指定的 Skill 源目录同步到插件包内的 skills/。
// 插件发布后运行时只读取 skills/；用户本机不需要也不存在 Skill 根目录配置。
// 用法：node scripts/sync-bundled-skills.mjs <skills-source-dir>
// 也可用环境变量 INSIGHT_SKILLS_SOURCE 指定源目录。
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = path.join(root, 'skills')
const source = path.resolve(process.argv[2] ?? process.env.INSIGHT_SKILLS_SOURCE ?? '')

if (!process.argv[2] && !process.env.INSIGHT_SKILLS_SOURCE) {
  console.error('用法：node scripts/sync-bundled-skills.mjs <skills-source-dir>')
  console.error('或设置环境变量 INSIGHT_SKILLS_SOURCE 指向 Skill 源目录。')
  process.exit(1)
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '__pycache__', '.venv', 'venv', '.tox',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.cache', '.idea', '.vscode',
])
const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db'])
const SKIP_EXTENSIONS = ['.pyc', '.pyo', '.pdb', '.tmp']
const TEXT_EXTENSIONS = new Set(['.py', '.sh', '.js', '.mjs', '.cjs', '.ts', '.md', '.txt', '.json', '.html', '.htm', '.css', '.yml', '.yaml', '.toml', '.cfg', '.ini', '.gitattributes'])

let files = 0
let bytes = 0
let normalized = 0

function normalizeNewlines(buf) {
  if (!buf.includes(Buffer.from('\r\n'))) return buf
  const out = Buffer.allocUnsafe(buf.length)
  let j = 0
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 13 && buf[i + 1] === 10) continue
    out[j++] = buf[i]
  }
  return out.subarray(0, j)
}

async function copyDir(from, to, rel = '') {
  await fsp.mkdir(to, { recursive: true })
  const entries = (await fsp.readdir(from, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    const relPath = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isSymbolicLink()) throw new Error(`不允许符号链接：${relPath}`)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name.toLowerCase())) continue
      await copyDir(src, dst, relPath)
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name) || SKIP_EXTENSIONS.some(ext => entry.name.toLowerCase().endsWith(ext))) continue
      await fsp.copyFile(src, dst)
      if (TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) || entry.name === '.gitattributes') {
        const original = await fsp.readFile(dst)
        const normalizedText = normalizeNewlines(original)
        if (normalizedText !== original) {
          await fsp.writeFile(dst, normalizedText)
          normalized++
        }
      }
      files++
      bytes += (await fsp.stat(dst)).size
    }
  }
}

const sourceStat = await fsp.stat(source).catch(() => null)
if (!sourceStat?.isDirectory()) {
  console.error(`Skill 源目录不存在或不是目录：${source}`)
  process.exit(1)
}

const top = await fsp.readdir(source, { withFileTypes: true })
const skillDirs = top.filter(e => e.isDirectory() && !SKIP_DIRS.has(e.name.toLowerCase())).map(e => e.name)
if (!skillDirs.length) {
  console.error(`Skill 源目录中没有 Skill：${source}`)
  process.exit(1)
}

await fsp.rm(target, { recursive: true, force: true })
await copyDir(source, target)

let ok = 0
const summary = []
for (const name of skillDirs) {
  const skillDir = path.join(target, name)
  const skillFile = path.join(skillDir, 'SKILL.md')
  const st = await fsp.stat(skillFile).catch(() => null)
  if (!st?.isFile()) {
    summary.push(`- ${name}: 缺少 SKILL.md`)
    continue
  }
  ok++
  const subtreeFiles = await countFiles(skillDir)
  summary.push(`- ${name}: ${subtreeFiles} 个文件（含 SKILL.md）`)
}

async function countFiles(dir) {
  let n = 0
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) n += await countFiles(path.join(dir, entry.name))
    else if (entry.isFile()) n++
  }
  return n
}

console.log(`已同步 ${ok}/${skillDirs.length} 个 Skill 到 ${target}`)
console.log(`文件数 ${files}，总大小 ${(bytes / 1024 / 1024).toFixed(2)} MiB`)
if (normalized) console.log(`已将 ${normalized} 个文本文件的 CRLF 规范化为 LF（便于跨平台脚本执行）`)
for (const line of summary) console.log(line)
if (ok !== skillDirs.length) process.exit(1)
