// Data Inspector：只读识别用户提供的文件/目录，判断数据形态、时间范围与可能的业务场景。
// 约束：只读取文件头部少量字节用于类型嗅探；不把超大日志整体读入内存；不执行任何脚本。
import { promises as fsp } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { EXCLUDED_DIRS } from './registry.js'
import { fileFingerprint, formatBytes, readHead, truncate, uniq } from './util.js'

const MAX_FILES = 60000
const MAX_DEPTH = 12
const MAX_SNIFF = 400
const SNIFF_BYTES = 4096

const DATASET_LABELS = {
  'cluster-analysis-output': '集群分析输出 (cluster_analysis_output)',
  profiling: 'Profiling 数据',
  'gpu-trace': 'GPU/Chrome Trace',
  'compare-result': 'Prof 比对结果',
  'bmc-log': 'BMC/带外日志',
  'device-log': '设备/系统/框架日志',
  'host-snapshot': 'Host 快照/Trace',
  'env-info': '环境与版本信息',
  'dump-data': 'Dump/精度数据',
  'comm-test': '通信/网络测试结果',
  report: '既有报告',
  archive: '压缩包',
  table: '表格数据',
  text: '文本文件',
  binary: '二进制文件',
  script: '脚本',
  unknown: '未识别数据',
}

const DIR_PATTERNS = [
  { kind: 'cluster-analysis-output', re: /^cluster_analysis_output$/i, confidence: 'high' },
  { kind: 'profiling', re: /_ascend_pt$|^PROF_|^profiler|^msprof/i, confidence: 'high' },
  { kind: 'bmc-log', re: /^dump_info$|bmc|ibmc/i, confidence: 'high' },
  { kind: 'host-snapshot', re: /^hostbound$|^ftrace|cpu_trace|^trace/i, confidence: 'medium' },
  { kind: 'device-log', re: /^plog$|^slog$|^host$|^device$|^framework$|^driver$|^firmware$|^hccn$|^ubm$|^dmesg/i, confidence: 'medium' },
  { kind: 'device-log', re: /^logs?$/i, confidence: 'low' },
  { kind: 'dump-data', re: /^dump/i, confidence: 'medium' },
  { kind: 'env-info', re: /^env$|version|inspect|dump_env/i, confidence: 'medium' },
  { kind: 'comm-test', re: /hccl|nettest|bandwidth|ib_test|ping/i, confidence: 'medium' },
  { kind: 'report', re: /^reports?$|^out$|^output$|^outputs$/i, confidence: 'low' },
]

const FILE_PATTERNS = [
  { kind: 'cluster-analysis-output', re: /^cluster\.db$|^cluster_analysis\.db$|^cluster_step_trace_time\.csv$|^communication_group\.json$/i, confidence: 'high' },
  { kind: 'profiling', re: /^trace_view\.json$|^kernel_details\.csv$|^op_summary\.csv$|^step_trace_time\.csv$|^analysis\.db$|^communication\.json$/i, confidence: 'high' },
  { kind: 'profiling', re: /\.db$|\.sqlite$/i, confidence: 'medium' },
  { kind: 'compare-result', re: /compare.*\.xlsx$|performance_comparison.*\.xlsx$|^compare_analysis_result\.json$|^compare_analysis_report\.html$/i, confidence: 'high' },
  { kind: 'host-snapshot', re: /^collection_manifest\.json$|^cpuinfo(\.txt)?$|^interrupts(\.txt)?$|^cpufreq(\.txt)?$|^meminfo(\.txt)?$|^loadavg(\.txt)?$|^numa_.*\.txt$|\.ftrace$|^trace\.txt$/i, confidence: 'high' },
  { kind: 'gpu-trace', re: /gpu.*trace.*\.json$|\.trace\.json$|^trace\.json$/i, confidence: 'medium' },
  { kind: 'device-log', re: /^dmesg|^messages$|^syslog|plog|slog|npu-smi|\.log$/i, confidence: 'medium' },
  { kind: 'bmc-log', re: /bmc|ibmc|^sel$|eventlog|\.hdm$/i, confidence: 'medium' },
  { kind: 'env-info', re: /version|cann|hdk|torch_npu|vllm|^env.*\.txt$|npu-smi.*\.txt$/i, confidence: 'low' },
  { kind: 'dump-data', re: /\.npy$|\.pt$|\.bin$|\.pb$|\.onnx$|\.safetensors$/i, confidence: 'medium' },
  { kind: 'comm-test', re: /hccl|nettest|bandwidth/i, confidence: 'medium' },
  { kind: 'archive', re: /\.zip$|\.tar$|\.tar\.gz$|\.tgz$|\.gz$|\.7z$|\.rar$/i, confidence: 'low' },
  { kind: 'table', re: /\.xlsx$|\.xls$|\.csv$|\.tsv$/i, confidence: 'low' },
  { kind: 'report', re: /\.html$|\.htm$|\.md$/i, confidence: 'low' },
  { kind: 'script', re: /\.py$|\.sh$|\.ps1$|\.bat$/i, confidence: 'low' },
]

function decodeHead(buf) {
  if (!buf.length) return ''
  if (buf.includes(0)) return ''
  const utf8 = buf.toString('utf8')
  const bad = (utf8.match(/\uFFFD/g) ?? []).length
  if (bad > 0 && bad / utf8.length > 0.01) {
    try {
      return new TextDecoder('gbk').decode(buf)
    } catch {
      return utf8
    }
  }
  return utf8
}

function sniffKind(name, head) {
  if (head.length >= 16 && head.subarray(0, 15).toString('latin1') === 'SQLite format 3') return { kind: 'profiling', basis: 'SQLite 文件头', confidence: 'high' }
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return { kind: 'archive', basis: 'ZIP 文件头', confidence: 'high' }
  if (head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b) return { kind: 'archive', basis: 'GZIP 文件头', confidence: 'high' }
  const text = decodeHead(head)
  if (!text) return { kind: 'binary', basis: '包含 NUL 字节', confidence: 'low' }
  if (/"traceEvents"\s*:/.test(text)) return { kind: 'gpu-trace', basis: 'JSON 含 traceEvents', confidence: 'high' }
  if (/^Linux version|^\s*processor\s*:|cpu MHz/i.test(text)) return { kind: 'host-snapshot', basis: 'Linux 主机信息格式', confidence: 'medium' }
  if (/iBMC|BMC\b|SEL Event|Event Log/i.test(text)) return { kind: 'bmc-log', basis: 'BMC 日志特征词', confidence: 'medium' }
  if (/HCCL|aclInit|Ascend|NPU|torch_npu|CANN|msprof/i.test(text)) return { kind: 'device-log', basis: '昇腾相关特征词', confidence: 'medium' }
  if (/^\s*[{[]/.test(text)) return { kind: 'text', basis: 'JSON 文本', confidence: 'low' }
  if (/^\d{4}[-/]\d{2}[-/]\d{2}[ T]\d{2}:\d{2}/m.test(text) || /\b(ERROR|WARN|INFO|DEBUG|FATAL)\b/.test(text)) return { kind: 'device-log', basis: '带时间戳/级别的日志文本', confidence: 'low' }
  return { kind: 'text', basis: '文本文件', confidence: 'low' }
}

function classifyByName(name) {
  for (const p of FILE_PATTERNS) if (p.re.test(name)) return { kind: p.kind, basis: `文件名匹配 ${p.re.source.slice(0, 48)}`, confidence: p.confidence }
  return null
}

function classifyByDir(dirName) {
  for (const p of DIR_PATTERNS) if (p.re.test(dirName)) return { kind: p.kind, basis: `目录名匹配 ${p.re.source.slice(0, 48)}`, confidence: p.confidence }
  return null
}

const RANK = { high: 3, medium: 2, low: 1 }

export class DataInspector {
  constructor({ logger = console } = {}) {
    this.logger = logger
  }

  async inspectPath(rawPath, { manifest = false } = {}) {
    const p = path.resolve(rawPath)
    const item = {
      path: p,
      exists: false,
      kind: 'missing',
      bytes: 0,
      fileCount: 0,
      dirCount: 0,
      extHistogram: [],
      largestFiles: [],
      timeRange: null,
      topLevel: [],
      datasets: [],
      notes: [],
      truncated: false,
      symlinks: 0,
      digest: null,
    }
    let st
    try {
      st = await fsp.lstat(p)
    } catch (error) {
      item.notes.push(`路径不存在或不可访问: ${error.code ?? error.message}`)
      return item
    }
    item.exists = true
    if (st.isSymbolicLink()) {
      item.notes.push('该路径是符号链接，未跟随')
      return item
    }
    if (st.isFile()) {
      item.kind = 'file'
      item.bytes = st.size
      item.fileCount = 1
      item.timeRange = { from: new Date(st.mtimeMs).toISOString(), to: new Date(st.mtimeMs).toISOString() }
      const head = await readHead(p, SNIFF_BYTES).catch(() => Buffer.alloc(0))
      const byName = classifyByName(path.basename(p))
      const sniffed = sniffKind(path.basename(p), head)
      const chosen = byName && (RANK[byName.confidence] >= RANK[sniffed.confidence] || sniffed.kind === 'text' || sniffed.kind === 'binary') ? byName : sniffed
      item.datasets.push({
        kind: chosen.kind,
        label: DATASET_LABELS[chosen.kind] ?? chosen.kind,
        path: p,
        fileCount: 1,
        bytes: st.size,
        confidence: chosen.confidence,
        basis: [chosen.basis],
        samples: [path.basename(p)],
      })
      try {
        item.digest = (await fileFingerprint(p)).digest
      } catch {
        /* ignore */
      }
      if (manifest) item.manifest = [`${path.basename(p)}\t${st.size}\t${st.mtimeMs}`]
      return item
    }
    if (!st.isDirectory()) {
      item.notes.push('既不是文件也不是目录')
      return item
    }

    item.kind = 'dir'
    const files = []
    let dirCount = 0
    let minMtime = Infinity
    let maxMtime = 0
    let sniffs = 0
    const walk = async (dir, rel, depth) => {
      if (depth > MAX_DEPTH || files.length >= MAX_FILES) {
        item.truncated = true
        return
      }
      let entries
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true })
      } catch (error) {
        item.notes.push(`无法读取 ${rel || '.'}: ${error.code ?? error.message}`)
        return
      }
      for (const entry of entries) {
        if (files.length >= MAX_FILES) {
          item.truncated = true
          return
        }
        const name = entry.name
        if (EXCLUDED_DIRS.has(name.toLowerCase())) continue
        const full = path.join(dir, name)
        const relPath = rel ? `${rel}/${name}` : name
        if (entry.isSymbolicLink()) {
          item.symlinks++
          continue
        }
        if (entry.isDirectory()) {
          dirCount++
          await walk(full, relPath, depth + 1)
          continue
        }
        if (!entry.isFile()) continue
        let fst
        try {
          fst = await fsp.stat(full)
        } catch {
          continue
        }
        let kindInfo = classifyByName(name)
        if ((!kindInfo || kindInfo.confidence === 'low') && sniffs < MAX_SNIFF && fst.size > 0) {
          const head = await readHead(full, SNIFF_BYTES).catch(() => null)
          if (head) {
            sniffs++
            const sniffed = sniffKind(name, head)
            if (!kindInfo || RANK[sniffed.confidence] > RANK[kindInfo.confidence]) kindInfo = sniffed
          }
        }
        files.push({ rel: relPath, dir: rel, name, bytes: fst.size, mtimeMs: fst.mtimeMs, kind: kindInfo?.kind ?? 'unknown', basis: kindInfo?.basis ?? '', confidence: kindInfo?.confidence ?? 'low' })
        if (fst.mtimeMs < minMtime) minMtime = fst.mtimeMs
        if (fst.mtimeMs > maxMtime) maxMtime = fst.mtimeMs
      }
    }
    await walk(p, '', 0)

    item.fileCount = files.length
    item.dirCount = dirCount
    item.bytes = files.reduce((s, f) => s + f.bytes, 0)
    if (files.length) item.timeRange = { from: new Date(minMtime).toISOString(), to: new Date(maxMtime).toISOString() }
    const extMap = new Map()
    for (const f of files) {
      const ext = path.extname(f.name).toLowerCase() || '(无扩展名)'
      const cur = extMap.get(ext) ?? { ext, count: 0, bytes: 0 }
      cur.count++
      cur.bytes += f.bytes
      extMap.set(ext, cur)
    }
    item.extHistogram = [...extMap.values()].sort((a, b) => b.count - a.count || b.bytes - a.bytes).slice(0, 20)
    item.largestFiles = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 10).map(f => ({ path: f.rel, bytes: f.bytes, kind: f.kind }))
    try {
      const top = await fsp.readdir(p, { withFileTypes: true })
      item.topLevel = top.slice(0, 40).map(e => ({ name: e.name, kind: e.isDirectory() ? 'dir' : 'file' }))
    } catch {
      /* ignore */
    }

    // 数据集归并：以“命中规则的目录”或“命中规则的文件所在目录”为锚点。
    const anchors = new Map()
    const addTo = (anchor, kind, confidence, basis, file) => {
      const key = `${anchor}::${kind}`
      const ds = anchors.get(key) ?? { kind, label: DATASET_LABELS[kind] ?? kind, path: path.join(p, anchor), anchor, fileCount: 0, bytes: 0, confidence, basis: [], samples: [], _rank: 0 }
      ds.fileCount++
      ds.bytes += file.bytes
      if (!ds.basis.includes(basis)) ds.basis.push(basis)
      if (RANK[confidence] > ds._rank) {
        ds._rank = RANK[confidence]
        ds.confidence = confidence
      }
      if (ds.samples.length < 6) ds.samples.push(file.rel)
      anchors.set(key, ds)
    }
    const dirKindCache = new Map()
    const dirKind = rel => {
      if (!rel) return null
      if (dirKindCache.has(rel)) return dirKindCache.get(rel)
      let found = null
      const parts = rel.split('/')
      for (let i = parts.length - 1; i >= 0; i--) {
        const info = classifyByDir(parts[i])
        if (info) {
          found = { ...info, anchor: parts.slice(0, i + 1).join('/') }
          break
        }
      }
      dirKindCache.set(rel, found)
      return found
    }
    for (const f of files) {
      const dk = dirKind(f.dir)
      if (dk) addTo(dk.anchor, dk.kind, dk.confidence, dk.basis, f)
      if (f.kind !== 'unknown' && f.kind !== 'text' && f.kind !== 'binary' && !(dk && dk.kind === f.kind)) {
        addTo(f.dir, f.kind, f.confidence, f.basis || '文件名规则', f)
      }
    }
    item.datasets = [...anchors.values()]
      .map(({ _rank, ...ds }) => ds)
      .sort((a, b) => (RANK[b.confidence] - RANK[a.confidence]) || b.bytes - a.bytes)
      .slice(0, 30)
    // 目录指纹：用于判断“输入数据是否真正发生变化”，避免重复分析。
    const sig = createHash('sha256')
    for (const f of files) sig.update(`${f.rel}:${f.bytes}:${f.mtimeMs}\n`)
    item.digest = sig.digest('hex')
    if (manifest) item.manifest = files.slice(0, 30000).map(f => `${f.rel}\t${f.bytes}\t${f.mtimeMs}`)
    if (!item.datasets.length && files.length) {
      const kinds = uniq(files.map(f => f.kind)).slice(0, 5)
      item.datasets.push({ kind: 'unknown', label: DATASET_LABELS.unknown, path: p, anchor: '', fileCount: files.length, bytes: item.bytes, confidence: 'low', basis: [`未命中已知模式；文件类型: ${kinds.join(', ')}`], samples: files.slice(0, 6).map(f => f.rel) })
    }
    if (item.truncated) item.notes.push(`文件数超过 ${MAX_FILES} 或目录过深，已截断统计`)
    if (item.symlinks) item.notes.push(`发现 ${item.symlinks} 个符号链接，未跟随`)
    return item
  }

  async inspect(paths, { manifest = false } = {}) {
    const items = []
    for (const p of paths) items.push(await this.inspectPath(p, { manifest }))
    return { items, text: this.toText(items), kinds: uniq(items.flatMap(i => i.datasets.map(d => d.kind))) }
  }

  /** 比较两次目录清单，返回新增/删除/修改的文件（相对路径）。 */
  static diffManifests(before = [], after = []) {
    const parse = list => {
      const map = new Map()
      for (const line of list) {
        const [rel, bytes, mtime] = line.split('\t')
        map.set(rel, `${bytes}:${mtime}`)
      }
      return map
    }
    const a = parse(before)
    const b = parse(after)
    const added = []
    const removed = []
    const modified = []
    for (const [rel, sig] of b) {
      if (!a.has(rel)) added.push(rel)
      else if (a.get(rel) !== sig) modified.push(rel)
    }
    for (const rel of a.keys()) if (!b.has(rel)) removed.push(rel)
    const cap = list => list.slice(0, 50)
    return { added: cap(added), removed: cap(removed), modified: cap(modified), counts: { added: added.length, removed: removed.length, modified: modified.length } }
  }

  /** 在已识别的数据里查找某类数据（用于“追问前必须检查是否已经存在”）。 */
  static findKind(result, kinds) {
    const wanted = Array.isArray(kinds) ? kinds : [kinds]
    return result.items.flatMap(i => i.datasets.filter(d => wanted.includes(d.kind)).map(d => ({ ...d, itemPath: i.path })))
  }

  toText(items, { maxCharsPerItem = 1400, maxTotal = 7000 } = {}) {
    const chunks = []
    items.forEach((item, idx) => {
      const lines = []
      if (!item.exists) {
        lines.push(`[数据 ${idx + 1}] ${item.path} —— 不可用：${item.notes.join('；')}`)
        chunks.push(lines.join('\n'))
        return
      }
      if (item.kind === 'file') {
        const ds = item.datasets[0]
        lines.push(`[数据 ${idx + 1}] ${item.path}（文件，${formatBytes(item.bytes)}，修改于 ${item.timeRange?.to ?? '未知'}）`)
        lines.push(`  识别：${ds?.label ?? '未识别'}（置信度 ${ds?.confidence ?? 'low'}；${ds?.basis?.join('；') ?? ''}）`)
      } else {
        lines.push(`[数据 ${idx + 1}] ${item.path}（目录，${item.fileCount} 个文件 / ${item.dirCount} 个子目录，${formatBytes(item.bytes)}）`)
        if (item.timeRange) lines.push(`  时间范围：${item.timeRange.from.slice(0, 19)} ~ ${item.timeRange.to.slice(0, 19)}`)
        if (item.extHistogram.length) lines.push(`  扩展名：${item.extHistogram.slice(0, 10).map(e => `${e.ext}×${e.count}`).join('，')}`)
        if (item.datasets.length) {
          lines.push('  识别到的数据集：')
          for (const ds of item.datasets.slice(0, 10)) {
            lines.push(`   - ${ds.label} @ ${ds.path}（${ds.fileCount} 文件，${formatBytes(ds.bytes)}，置信度 ${ds.confidence}；依据：${ds.basis.slice(0, 2).join('；')}）`)
            if (ds.samples.length) lines.push(`     样例：${ds.samples.slice(0, 4).join('，')}`)
          }
        }
        if (item.largestFiles.length) lines.push(`  最大文件：${item.largestFiles.slice(0, 4).map(f => `${f.path} (${formatBytes(f.bytes)})`).join('；')}`)
        if (item.topLevel.length) lines.push(`  顶层：${item.topLevel.slice(0, 16).map(t => (t.kind === 'dir' ? `${t.name}/` : t.name)).join('，')}`)
      }
      for (const note of item.notes) lines.push(`  注意：${note}`)
      chunks.push(truncate(lines.join('\n'), maxCharsPerItem))
    })
    return truncate(chunks.join('\n\n'), maxTotal)
  }
}

export { DATASET_LABELS }
