// 智析 · Insight Agent —— 通用工具函数（零第三方依赖，仅使用 Node 内置模块）
import { createHash, randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const PLUGIN_NAME = 'dsh-plugin-insight-agent'
export const PLUGIN_VERSION = '1.1.0'

export const nowIso = () => new Date().toISOString()

export function uid(prefix = '') {
  return prefix + randomUUID().replace(/-/g, '').slice(0, 12)
}

export function sha256(input) {
  return createHash('sha256').update(input).digest('hex')
}

export function shortHash(input, len = 12) {
  return sha256(typeof input === 'string' ? input : JSON.stringify(input)).slice(0, len)
}

export async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true })
  return dir
}

export async function pathExists(p) {
  try {
    await fsp.access(p)
    return true
  } catch {
    return false
  }
}

export async function statOrNull(p) {
  try {
    return await fsp.stat(p)
  } catch {
    return null
  }
}

let tmpCounter = 0

/** 唯一的临时文件名（同一进程同一毫秒内的并发写入也不能重名）。 */
function tmpName(file) {
  tmpCounter = (tmpCounter + 1) % 1000000
  return `${file}.${process.pid}.${Date.now()}.${tmpCounter}.${Math.random().toString(36).slice(2, 8)}.tmp`
}

/** 原子写入 JSON：先写临时文件再 rename，避免中断产生半截文件。 */
export async function writeJsonAtomic(file, data) {
  await ensureDir(path.dirname(file))
  const tmp = tmpName(file)
  const text = JSON.stringify(data, null, 2)
  await fsp.writeFile(tmp, text, 'utf8')
  await fsp.rename(tmp, file)
  return file
}

export async function writeTextAtomic(file, text) {
  await ensureDir(path.dirname(file))
  const tmp = tmpName(file)
  await fsp.writeFile(tmp, text, 'utf8')
  await fsp.rename(tmp, file)
  return file
}

export async function readJson(file, fallback = undefined) {
  try {
    const text = await fsp.readFile(file, 'utf8')
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    if (fallback !== undefined) return fallback
    throw error
  }
}

export async function readText(file, maxBytes = 1024 * 1024) {
  const handle = await fsp.open(file, 'r')
  try {
    const buf = Buffer.alloc(maxBytes)
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0)
    return buf.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

/** 读取文件头部若干字节（不把大文件整体读入内存）。 */
export async function readHead(file, maxBytes = 4096) {
  const handle = await fsp.open(file, 'r')
  try {
    const buf = Buffer.alloc(maxBytes)
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** 对超大文件做“大小 + mtime + 头部摘要”的轻量指纹，避免全量哈希。 */
export async function fileFingerprint(file, headBytes = 256 * 1024) {
  const st = await fsp.stat(file)
  const hash = createHash('sha256')
  hash.update(`${st.size}:${Math.trunc(st.mtimeMs)}:`)
  if (st.size <= headBytes) {
    hash.update(await fsp.readFile(file))
    return { digest: hash.digest('hex'), mode: 'full', bytes: st.size, mtimeMs: st.mtimeMs }
  }
  const handle = await fsp.open(file, 'r')
  try {
    const buf = Buffer.alloc(headBytes)
    const { bytesRead } = await handle.read(buf, 0, headBytes, 0)
    hash.update(buf.subarray(0, bytesRead))
    // 尾部 4KB 一起参与，覆盖“只追加”类日志的变化
    const tail = Buffer.alloc(Math.min(4096, st.size))
    await handle.read(tail, 0, tail.length, Math.max(0, st.size - tail.length))
    hash.update(tail)
  } finally {
    await handle.close()
  }
  return { digest: hash.digest('hex'), mode: 'head+tail', bytes: st.size, mtimeMs: st.mtimeMs }
}

export function truncate(text, max, marker = '…[已截断]') {
  if (typeof text !== 'string') text = String(text ?? '')
  if (text.length <= max) return text
  return text.slice(0, Math.max(0, max - marker.length)) + marker
}

export function clamp(n, lo, hi) {
  const v = Number(n)
  if (!Number.isFinite(v)) return lo
  return Math.min(hi, Math.max(lo, v))
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'))
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

/** 指数退避（带抖动）。 */
export function backoffMs(attempt, base = 1000, max = 30000) {
  const raw = Math.min(max, base * 2 ** Math.max(0, attempt - 1))
  return Math.round(raw * (0.75 + Math.random() * 0.5))
}

export function expandHome(p) {
  if (!p) return p
  if (p === '~') return os.homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2))
  return p
}

export function normalizePath(p) {
  if (!p) return p
  let out = String(p).trim()
  // 去掉包裹的引号（Windows“复制为路径”常见）
  if ((out.startsWith('"') && out.endsWith('"')) || (out.startsWith("'") && out.endsWith("'"))) out = out.slice(1, -1)
  out = expandHome(out)
  return path.normalize(out)
}

export function isSubPath(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** 只允许在 base 下拼接，防止 .. 逃逸。 */
export function safeJoin(base, ...parts) {
  const target = path.resolve(base, ...parts)
  if (!isSubPath(base, target)) throw new Error(`路径越界: ${target}`)
  return target
}

/** 识别路径中看起来像 Windows 绝对路径或 UNC 路径的片段（用于从自然语言里抽取数据路径）。 */
export function extractPathsFromText(text) {
  if (!text) return []
  const found = new Set()
  // 路径到空白、引号或全角标点为止（中文路径本身允许包含汉字）。
  const patterns = [
    /[A-Za-z]:[\\/][^\s"'<>|?*\r\n，。；、！？（）()【】\[\]“”]+/g, // C:\foo bar\baz
    /\\\\[A-Za-z0-9_.-]+\\[^\s"'<>|?*\r\n，。；、！？（）()【】\[\]“”]+/g, // UNC
    /(?:^|\s)(\/[A-Za-z0-9_.\-\/]{3,})/g, // /var/log/xxx
    /(?:^|\s)(~\/[A-Za-z0-9_.\-\/]{2,})/g, // ~/logs
  ]
  for (const re of patterns) {
    let m
    while ((m = re.exec(text))) {
      const raw = (m[1] ?? m[0]).trim().replace(/[，。；、,.;:!?）)\]】]+$/u, '')
      if (raw.length >= 3) found.add(raw)
    }
  }
  return [...found]
}

const SECRET_PATTERNS = [
  [/\b(sk-[A-Za-z0-9_-]{16,})\b/g, '[REDACTED:api-key]'],
  [/\b(AKIA[0-9A-Z]{16})\b/g, '[REDACTED:access-key]'],
  [/\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, '[REDACTED:jwt]'],
  [/\b(Bearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, '$1[REDACTED:token]'],
  [/((?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|secret|password|passwd|pwd|token)\s*[:=]\s*)(["']?)[^\s"'&,;]{6,}\2/gi, '$1[REDACTED]'],
  [/(-----BEGIN [A-Z ]*PRIVATE KEY-----)([\s\S]*?)(-----END [A-Z ]*PRIVATE KEY-----)/g, '$1\n[REDACTED]\n$3'],
  [/\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, (m, u, d) => `${u.slice(0, 2)}***@${d}`],
]

/** 脱敏：掩码常见凭据，避免把密钥写入证据、报告或模型上下文。 */
export function redact(text) {
  if (typeof text !== 'string' || !text) return text
  let out = text
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep)
  return out
}

export function redactDeep(value, depth = 0) {
  if (depth > 6) return value
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map(v => redactDeep(v, depth + 1))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, depth + 1)
    return out
  }
  return value
}

/** HTML 转义：日志原文永远作为文本渲染，防止被当作可执行页面代码。 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 从模型输出中稳健提取第一个 JSON 对象/数组。 */
export function extractJson(text) {
  if (typeof text !== 'string') return null
  const fenced = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(text)
  const candidates = []
  if (fenced) candidates.push(fenced[1])
  candidates.push(text)
  for (const candidate of candidates) {
    const start = candidate.search(/[{[]/)
    if (start < 0) continue
    const open = candidate[start]
    const close = open === '{' ? '}' : ']'
    let depth = 0
    let inString = false
    let escaped = false
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') inString = true
      else if (ch === open) depth++
      else if (ch === close) {
        depth--
        if (depth === 0) {
          const slice = candidate.slice(start, i + 1)
          try {
            return JSON.parse(slice)
          } catch {
            break
          }
        }
      }
    }
  }
  return null
}

export function toArray(v) {
  if (v === undefined || v === null) return []
  return Array.isArray(v) ? v : [v]
}

export function toStr(v, fallback = '') {
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return fallback
}

export function uniq(list) {
  return [...new Set(list)]
}

export function pick(obj, keys) {
  const out = {}
  for (const k of keys) if (obj && obj[k] !== undefined) out[k] = obj[k]
  return out
}

/**
 * 转换为“无损 JSON”值：移除 undefined / 函数 / 符号属性，非有限数字转为 null。
 * DSH 工具管线要求工具返回值是 lossless JSON，否则整个工具结果会被判为无效。
 */
export function toJsonSafe(value, depth = 0) {
  if (value === null) return null
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value
  if (type === 'number') return Number.isFinite(value) ? value : null
  if (type === 'undefined' || type === 'function' || type === 'symbol' || type === 'bigint') return undefined
  if (depth > 14) return null
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) {
    const out = []
    for (const item of value) {
      const converted = toJsonSafe(item, depth + 1)
      out.push(converted === undefined ? null : converted)
    }
    return out
  }
  if (type === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      const converted = toJsonSafe(item, depth + 1)
      if (converted !== undefined) out[key] = converted
    }
    return out
  }
  return undefined
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

export function formatDuration(ms) {
  const n = Math.max(0, Math.round(Number(ms) || 0))
  if (n < 1000) return `${n} ms`
  const s = n / 1000
  if (s < 60) return `${s.toFixed(1)} s`
  const m = Math.floor(s / 60)
  const rest = Math.round(s - m * 60)
  return `${m} min ${rest} s`
}

export function localDateStamp(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}${m}${d}`
}

/** 简单并发池：返回按输入顺序排列的结果，异常被隔离为 { error }。 */
export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length)
  let next = 0
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (true) {
      const i = next++
      if (i >= items.length) return
      try {
        results[i] = await worker(items[i], i)
      } catch (error) {
        results[i] = { error }
      }
    }
  })
  await Promise.all(runners)
  return results
}

export function createLogger(level = 'info') {
  const order = { debug: 10, info: 20, warn: 30, error: 40 }
  const threshold = order[level] ?? 20
  const emit = (lvl, msg, extra) => {
    if ((order[lvl] ?? 20) < threshold) return
    const line = { time: nowIso(), level: lvl, msg, ...(extra ? { extra } : {}) }
    const text = `[insight][${lvl}] ${msg}${extra ? ' ' + JSON.stringify(extra) : ''}`
    if (lvl === 'error') console.error(text)
    else if (lvl === 'warn') console.warn(text)
    else console.log(text)
    return line
  }
  return {
    debug: (m, e) => emit('debug', m, e),
    info: (m, e) => emit('info', m, e),
    warn: (m, e) => emit('warn', m, e),
    error: (m, e) => emit('error', m, e),
  }
}

/** 两个时间区间是否重叠（用于证明并行执行）。 */
export function intervalsOverlap(a, b) {
  if (!Number.isFinite(a?.start) || !Number.isFinite(a?.end) || !Number.isFinite(b?.start) || !Number.isFinite(b?.end)) return false
  return Math.max(a.start, b.start) < Math.min(a.end, b.end)
}
