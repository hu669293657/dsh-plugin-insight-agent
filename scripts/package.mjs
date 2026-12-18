// 打包脚本：生成完整源码工程 ZIP 与 npm 可安装包 TGZ（含随包内置的 skills/）。
// 用法：node scripts/package.mjs
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await fsp.readFile(path.join(root, 'package.json'), 'utf8'))
const dist = path.join(root, 'dist')
const base = `${pkg.name}-${pkg.version}`
const zipFile = path.join(dist, `${base}.zip`)
const expectedSkills = [
  'ascend-dump-analyzer', 'cluster-analysis', 'cluster-compare', 'cpu-host-performance',
  'ibmc-analyzer', 'issue-analyzer', 'prof-compare',
]

await fsp.rm(dist, { recursive: true, force: true })
await fsp.mkdir(dist, { recursive: true })

// 1) npm 可安装包（在 Windows 上通过 cmd.exe 调用 npm.cmd，避免 Node 的 shell 参数拼接告警）
const pack = process.platform === 'win32'
  ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm pack --pack-destination dist'], { cwd: root, encoding: 'utf8' })
  : spawnSync('npm', ['pack', '--pack-destination', dist], { cwd: root, encoding: 'utf8' })
if (pack.status !== 0) {
  console.error('npm pack 失败：', pack.stdout, pack.stderr)
  process.exit(1)
}
const tgz = path.join(dist, `${base}.tgz`)
console.log('TGZ:', tgz, (await fsp.stat(tgz)).size, 'bytes')

// 2) 源码工程 ZIP（排除 dist / node_modules / .git / 临时文件）
const staging = await fsp.mkdtemp(path.join(os.tmpdir(), 'insight-pkg-'))
const target = path.join(staging, base)
const skip = new Set(['dist', 'node_modules', '.git', '.DS_Store'])
async function copyDir(from, to) {
  await fsp.mkdir(to, { recursive: true })
  for (const entry of await fsp.readdir(from, { withFileTypes: true })) {
    if (skip.has(entry.name) || entry.name.endsWith('.tmp')) continue
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isDirectory()) await copyDir(src, dst)
    else if (entry.isFile()) await fsp.copyFile(src, dst)
  }
}
await copyDir(root, target)

const tar = spawnSync('tar', ['-a', '-c', '-f', zipFile, '-C', staging, base], { encoding: 'utf8', shell: false })
if (tar.status !== 0) {
  console.error('tar 创建 ZIP 失败：', tar.stdout, tar.stderr)
  process.exit(1)
}
await fsp.rm(staging, { recursive: true, force: true })
console.log('ZIP:', zipFile, (await fsp.stat(zipFile)).size, 'bytes')

// 3) 校验
const list = spawnSync('tar', ['-t', '-f', zipFile], { encoding: 'utf8', shell: false })
const files = (list.stdout || '').split(/\r?\n/).filter(Boolean)
console.log('ZIP 文件数:', files.length)
for (const must of ['index.js', 'cordis.patch.yml', 'package.json', 'lib/client.js', 'lib/engine.js', 'lib/bundled-skills.js', 'locale/zh.json', 'icon.svg', 'README.md', 'INSTALL.md']) {
  if (!files.some(f => f.endsWith(must))) {
    console.error('ZIP 缺少文件:', must)
    process.exit(1)
  }
}
for (const skill of expectedSkills) {
  if (!files.some(f => f.endsWith(`skills/${skill}/SKILL.md`))) {
    console.error('ZIP 缺少内置 Skill:', skill)
    process.exit(1)
  }
}
const tgzList = spawnSync('tar', ['-t', '-z', '-f', tgz], { encoding: 'utf8', shell: false })
const tgzFiles = (tgzList.stdout || '').split(/\r?\n/).filter(Boolean)
console.log('TGZ 文件数:', tgzFiles.length)
for (const must of ['package/index.js', 'package/cordis.patch.yml', 'package/lib/client.js', 'package/lib/bundled-skills.js', 'package/locale/zh.json', 'package/icon.svg']) {
  if (!tgzFiles.some(f => f === must)) {
    console.error('TGZ 缺少文件:', must)
    process.exit(1)
  }
}
for (const skill of expectedSkills) {
  if (!tgzFiles.some(f => f === `package/skills/${skill}/SKILL.md`)) {
    console.error('TGZ 缺少内置 Skill:', skill)
    process.exit(1)
  }
}
if (tgzFiles.some(f => f.includes('__pycache__') || f.endsWith('.pyc'))) {
  console.error('TGZ 不应包含 Python 缓存文件')
  process.exit(1)
}
console.log('打包完成')
