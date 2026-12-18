// 配置：插件行配置（cordis.patch.yml）+ 用户设置文件（<dataDir>/config/settings.json）。
// 生效顺序：默认值 ← 插件行配置 ← 用户设置文件（通过插件设置界面保存）。
// 注意：本文件不依赖 DSH 运行时包，便于在纯 Node 下做单元测试；
//       插件行配置的 schemastery Schema 定义在 lib/schema-config.js。
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { clamp, ensureDir, normalizePath, nowIso, readJson, writeJsonAtomic } from './util.js'

export const DEFAULT_SKILL_ROOT = process.platform === 'win32' ? 'D:\\dsh-plugin' : path.join(os.homedir(), 'dsh-plugin')
export const DEFAULT_DATA_DIR = process.platform === 'win32' ? 'D:\\dsh-insight-data' : path.join(os.homedir(), 'dsh-insight-data')

/** 插件行配置的默认值（同时用于生成 schemastery Schema）。 */
export const CONFIG_DEFAULTS = {
  skillRoots: [DEFAULT_SKILL_ROOT],
  dataDir: DEFAULT_DATA_DIR,
  maxParallelAgents: 3,
  maxHeavyScripts: 2,
  maxAutoRounds: 5,
  maxSkillsPerRound: 4,
  maxAskItems: 3,
  taskTimeoutMs: 1200000,
  toolTimeoutMs: 3600000,
  maxRetries: 1,
  llmMaxRetries: 2,
  llmTimeoutMs: 600000,
  rateLimitBackoffMs: 3000,
  pythonPath: '',
  reportFormats: ['markdown', 'html', 'json'],
  enableReview: true,
  autoHtmlReport: true,
  logLevel: 'info',
  historyKeep: 50,
  historyMaxAgeDays: 0,
  autoRefreshSkills: true,
  registerSkillsWithHost: true,
  routerModel: { provider: '', model: '' },
  subagentModel: { provider: '', model: '' },
}

export const CONFIG_DESCRIPTIONS = {
  skillRoots: '本地 Skill 根目录（可配置多个）',
  dataDir: '插件数据目录（Case、证据、报告、缓存）',
  maxParallelAgents: '最大并行子 Agent 数量（1-8，实际并发不超过宿主上限）',
  maxHeavyScripts: '重型解析任务的最大并行数（与子 Agent 并行分开控制；作用于同一份输入的重型任务始终串行）',
  maxAutoRounds: '单次调用的最大自动诊断轮数',
  maxSkillsPerRound: '单轮最多选择的 Skill 数',
  maxAskItems: '每轮最多向用户索要的数据项数',
  taskTimeoutMs: '单个子 Agent 任务超时时间（毫秒）',
  toolTimeoutMs: 'insight_analyze 工具调用超时时间（毫秒）',
  maxRetries: '子 Agent 任务最大重试次数',
  llmMaxRetries: '主控决策调用的最大重试次数',
  llmTimeoutMs: '主控决策单次模型请求超时（毫秒）',
  rateLimitBackoffMs: '触发模型网关限流时的基础退避时间（毫秒）',
  pythonPath: 'Python 解释器路径（留空则自动探测）',
  reportFormats: '报告输出格式',
  enableReview: '子 Agent 结论矛盾时是否启动结果复核',
  autoHtmlReport: '是否自动生成 HTML 报告',
  logLevel: '日志级别',
  historyKeep: '历史诊断保留数量（0 表示不按数量清理）',
  historyMaxAgeDays: '历史诊断保留天数（0 表示不按天数清理）',
  autoRefreshSkills: '路由前自动检查 Skill 目录变化',
  registerSkillsWithHost: '把扫描到的 Skill 注册到 DSH 原生 Skill 服务（供子 Agent 使用 skill 工具加载）',
  routerModel: '主控决策使用的模型（留空则跟随会话当前模型）',
  subagentModel: '子 Agent 使用的模型（留空则继承主 Agent）',
}

const FIELDS = [
  { key: 'skillRoots', label: 'Skill 根目录', type: 'string[]', description: '本地 Skill 根目录，可配置多个；新增 Skill 后刷新即可识别。' },
  { key: 'maxParallelAgents', label: '最大并行 Agent 数量', type: 'number', min: 1, max: 8, description: '默认 3；实际并发不超过宿主与模型网关允许的上限。' },
  { key: 'maxHeavyScripts', label: '重型解析并行上限', type: 'number', min: 1, max: 4, description: '对大体量数据做高 CPU/内存/IO 解析的任务单独限流；作用于同一份输入的重型任务始终串行。' },
  { key: 'maxAutoRounds', label: '最大自动诊断轮数', type: 'number', min: 1, max: 20, description: '单次调用的自动诊断轮次上限，默认 5。' },
  { key: 'maxSkillsPerRound', label: '单轮最多 Skill 数', type: 'number', min: 1, max: 8 },
  { key: 'maxAskItems', label: '每轮最多索要数据项', type: 'number', min: 1, max: 5, description: '遵循最小必要数据原则，默认 1~3 项。' },
  { key: 'taskTimeoutMs', label: '单任务超时（毫秒）', type: 'number', min: 30000, max: 7200000 },
  { key: 'toolTimeoutMs', label: '工具调用超时（毫秒）', type: 'number', min: 60000, max: 14400000 },
  { key: 'maxRetries', label: '最大重试次数', type: 'number', min: 0, max: 5 },
  { key: 'llmMaxRetries', label: '主控决策重试次数', type: 'number', min: 0, max: 5 },
  { key: 'llmTimeoutMs', label: '主控决策超时（毫秒）', type: 'number', min: 10000, max: 1800000, description: '意图 / 路由 / 复核单次模型请求的超时时间。' },
  { key: 'rateLimitBackoffMs', label: '限流退避（毫秒）', type: 'number', min: 0, max: 120000, description: '模型网关限流时的基础退避时间。' },
  { key: 'pythonPath', label: 'Python 解释器', type: 'string', description: '留空自动探测；Skill 脚本依赖的 Python。' },
  { key: 'reportFormats', label: '报告输出格式', type: 'string[]', options: ['markdown', 'html', 'json'] },
  { key: 'enableReview', label: '启用结果复核', type: 'boolean', description: '子 Agent 结论矛盾时启动结果复核 Agent。' },
  { key: 'autoHtmlReport', label: '自动生成 HTML 报告', type: 'boolean' },
  { key: 'logLevel', label: '日志级别', type: 'string', options: ['debug', 'info', 'warn', 'error'] },
  { key: 'historyKeep', label: '历史任务保留数量', type: 'number', min: 0 },
  { key: 'historyMaxAgeDays', label: '历史任务保留天数', type: 'number', min: 0 },
  { key: 'autoRefreshSkills', label: '自动刷新 Skill', type: 'boolean' },
  { key: 'registerSkillsWithHost', label: '注册到 DSH Skill 服务', type: 'boolean' },
  { key: 'routerModel', label: '主控决策模型', type: 'model', description: '留空跟随会话当前模型。' },
  { key: 'subagentModel', label: '子 Agent 模型', type: 'model', description: '留空继承主 Agent。' },
]

function sanitize(key, value, field) {
  switch (key) {
    case 'skillRoots':
      return (Array.isArray(value) ? value : String(value).split(/[;\n]/)).map(normalizePath).filter(Boolean)
    case 'reportFormats': {
      const list = (Array.isArray(value) ? value : [value]).map(v => String(v).toLowerCase()).filter(v => ['markdown', 'html', 'json'].includes(v))
      return list.length ? [...new Set(list)] : ['markdown', 'html', 'json']
    }
    case 'pythonPath':
      return normalizePath(String(value ?? ''))
    case 'logLevel':
      return ['debug', 'info', 'warn', 'error'].includes(value) ? value : 'info'
    case 'routerModel':
    case 'subagentModel':
      return { provider: String(value?.provider ?? ''), model: String(value?.model ?? '') }
    case 'enableReview':
    case 'autoHtmlReport':
    case 'autoRefreshSkills':
    case 'registerSkillsWithHost':
      return value === true || value === 'true' || value === 1
    default:
      if (field?.type === 'number') return clamp(Number(value), field.min ?? 0, field.max ?? Number.MAX_SAFE_INTEGER)
      return value
  }
}

export class SettingsManager {
  constructor({ rowConfig = {}, env = process.env, logger = console }) {
    this.rowConfig = rowConfig
    this.env = env
    this.logger = logger
    this.overrides = {}
    this.dataDir = normalizePath(env.DSH_INSIGHT_DATA_DIR || rowConfig.dataDir || DEFAULT_DATA_DIR)
    this.settingsFile = path.join(this.dataDir, 'config', 'settings.json')
    this.defaults = {
      skillRoots: [DEFAULT_SKILL_ROOT],
      maxParallelAgents: 3,
      maxHeavyScripts: 2,
      maxAutoRounds: 5,
      maxSkillsPerRound: 4,
      maxAskItems: 3,
      taskTimeoutMs: 1200000,
      toolTimeoutMs: 3600000,
      maxRetries: 1,
      llmMaxRetries: 2,
      llmTimeoutMs: 600000,
      rateLimitBackoffMs: 3000,
      pythonPath: '',
      reportFormats: ['markdown', 'html', 'json'],
      enableReview: true,
      autoHtmlReport: true,
      logLevel: 'info',
      historyKeep: 50,
      historyMaxAgeDays: 0,
      autoRefreshSkills: true,
      registerSkillsWithHost: true,
      routerModel: { provider: '', model: '' },
      subagentModel: { provider: '', model: '' },
    }
    this._apply()
  }

  async init() {
    await ensureDir(path.join(this.dataDir, 'config'))
    this.overrides = await readJson(this.settingsFile, {})
    this._apply()
    return this
  }

  _apply() {
    for (const field of FIELDS) {
      const key = field.key
      let value = this.defaults[key]
      let source = 'default'
      const row = this.rowConfig[key]
      if (row !== undefined && JSON.stringify(row) !== JSON.stringify(this.defaults[key])) {
        value = row
        source = 'plugin-config'
      }
      if (this.overrides[key] !== undefined) {
        value = this.overrides[key]
        source = 'user-settings'
      }
      this[key] = sanitize(key, value, field)
      this._sources ??= {}
      this._sources[key] = source
    }
    this.dataDir = normalizePath(this.env.DSH_INSIGHT_DATA_DIR || this.rowConfig.dataDir || DEFAULT_DATA_DIR)
    this.settingsFile = path.join(this.dataDir, 'config', 'settings.json')
  }

  describe() {
    return {
      dataDir: this.dataDir,
      settingsFile: this.settingsFile,
      fields: FIELDS.map(f => ({
        ...f,
        value: this[f.key],
        default: this.defaults[f.key],
        source: this._sources?.[f.key] ?? 'default',
      })),
    }
  }

  async update(patch) {
    const next = { ...this.overrides }
    const errors = []
    for (const [key, value] of Object.entries(patch ?? {})) {
      const field = FIELDS.find(f => f.key === key)
      if (!field) {
        errors.push(`未知配置项: ${key}`)
        continue
      }
      next[key] = sanitize(key, value, field)
    }
    if (errors.length) return { ok: false, errors }
    await ensureDir(path.dirname(this.settingsFile))
    await writeJsonAtomic(this.settingsFile, { ...next, _updatedAt: nowIso() })
    this.overrides = next
    this._apply()
    return { ok: true, settings: this.describe() }
  }

  async reset() {
    await writeJsonAtomic(this.settingsFile, { _updatedAt: nowIso() })
    this.overrides = {}
    this._apply()
    return { ok: true, settings: this.describe() }
  }
}

let pythonProbe = null

/** 探测可用的 Python 解释器（只执行 `--version`，不执行任何 Skill 脚本）。 */
export async function detectPython(configured = '') {
  if (pythonProbe && !configured) return pythonProbe
  const candidates = [configured, process.env.DSH_INSIGHT_PYTHON, 'python', 'python3', 'py'].filter(Boolean)
  const tried = []
  for (const candidate of candidates) {
    const args = candidate === 'py' ? ['-3', '--version'] : ['--version']
    const result = await new Promise(resolve => {
      let child
      try {
        child = spawn(candidate, args, { windowsHide: true, shell: false })
      } catch (error) {
        resolve({ ok: false, error: error.message })
        return
      }
      let out = ''
      let err = ''
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        resolve({ ok: false, error: 'timeout' })
      }, 8000)
      child.stdout?.on('data', d => (out += d))
      child.stderr?.on('data', d => (err += d))
      child.on('error', error => {
        clearTimeout(timer)
        resolve({ ok: false, error: error.message })
      })
      child.on('close', code => {
        clearTimeout(timer)
        resolve({ ok: code === 0, output: (out || err).trim() })
      })
    })
    tried.push({ candidate, ...result })
    if (result.ok && /Python\s+\d+\.\d+/.test(result.output)) {
      const found = { path: candidate, version: result.output.replace(/^Python\s+/, '').trim(), tried }
      if (!configured) pythonProbe = found
      return found
    }
  }
  return { path: null, version: null, tried }
}
