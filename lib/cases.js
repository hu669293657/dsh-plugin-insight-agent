// Case Store：诊断任务的持久化、隔离与恢复。
// 目录结构（每个 Case 独立目录，互不共享可写文件）：
//   <dataDir>/cases/CASE-YYYYMMDD-NNNN/
//     case.json            用户问题、目标、输入、用户陈述、排除项、轮次、假设、结论、报告版本
//     task_plan.json       子 Agent 任务及依赖、状态、耗时
//     evidence.json        证据链
//     missing_data.json    缺失数据请求及状态
//     agents/<taskId>/     每个子 Agent 的 prompt、结果、原始输出、工具执行摘要
//     intermediate/        每轮路由/复核/数据摘要
//     reports/             报告版本（diagnosis_report_vN.md/html、diagnosis_result_vN.json）
//     logs/engine.jsonl    引擎日志
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { ensureDir, localDateStamp, nowIso, readJson, writeJsonAtomic, writeTextAtomic, isSubPath } from './util.js'

const CASE_ID_RE = /^CASE-\d{8}-\d{4}$/

export class CaseStore {
  constructor({ dataDir, logger = console }) {
    this.dataDir = dataDir
    this.casesDir = path.join(dataDir, 'cases')
    this.logger = logger
    this.cache = new Map()
  }

  async init() {
    await ensureDir(this.casesDir)
  }

  dir(id) {
    if (!CASE_ID_RE.test(id)) throw new Error(`非法 Case ID: ${id}`)
    return path.join(this.casesDir, id)
  }

  async create({ title, problem, goal, sessionId }) {
    await this.init()
    const stamp = localDateStamp()
    for (let n = 1; n <= 9999; n++) {
      const id = `CASE-${stamp}-${String(n).padStart(4, '0')}`
      const dir = path.join(this.casesDir, id)
      try {
        await fsp.mkdir(dir, { recursive: false })
      } catch (error) {
        if (error.code === 'EEXIST') continue
        throw error
      }
      for (const sub of ['agents', 'intermediate', 'reports', 'logs']) await ensureDir(path.join(dir, sub))
      const now = nowIso()
      const kase = {
        schema: 'insight-agent/case@1',
        id,
        title: title || problem.slice(0, 60),
        problem,
        goal: goal || '',
        status: 'active',
        createdAt: now,
        updatedAt: now,
        concludedAt: null,
        sessions: sessionId ? [sessionId] : [],
        inputs: [],
        userFacts: [],
        exclusions: [],
        directives: [],
        rounds: [],
        hypotheses: [],
        conclusions: null,
        reportVersions: [],
        stats: { rounds: 0, tasksRun: 0, subagents: 0, tokens: null, engineLlmCalls: 0 },
        notes: [],
      }
      await this.save(kase)
      await this.savePlan(id, { schema: 'insight-agent/task-plan@1', caseId: id, updatedAt: now, tasks: [] })
      await this.saveEvidence(id, { schema: 'insight-agent/evidence@1', caseId: id, nextSeq: 1, items: [] })
      await this.saveMissing(id, { schema: 'insight-agent/missing-data@1', caseId: id, items: [] })
      this.cache.set(id, kase)
      return kase
    }
    throw new Error('无法分配 Case ID（当日序号已用尽）')
  }

  async save(kase) {
    kase.updatedAt = nowIso()
    await writeJsonAtomic(path.join(this.dir(kase.id), 'case.json'), kase)
    this.cache.set(kase.id, kase)
    return kase
  }

  async load(id, { force = false } = {}) {
    if (!force && this.cache.has(id)) return this.cache.get(id)
    const kase = await readJson(path.join(this.dir(id), 'case.json'))
    if (kase?.id !== id) throw new Error(`Case 文件损坏: ${id}`)
    this.cache.set(id, kase)
    return kase
  }

  async exists(id) {
    if (!CASE_ID_RE.test(id)) return false
    try {
      await fsp.access(path.join(this.dir(id), 'case.json'))
      return true
    } catch {
      return false
    }
  }

  async savePlan(id, plan) {
    plan.updatedAt = nowIso()
    await writeJsonAtomic(path.join(this.dir(id), 'task_plan.json'), plan)
    return plan
  }

  async loadPlan(id) {
    return readJson(path.join(this.dir(id), 'task_plan.json'), { schema: 'insight-agent/task-plan@1', caseId: id, tasks: [] })
  }

  async saveEvidence(id, evidence) {
    await writeJsonAtomic(path.join(this.dir(id), 'evidence.json'), evidence)
    return evidence
  }

  async loadEvidence(id) {
    return readJson(path.join(this.dir(id), 'evidence.json'), { schema: 'insight-agent/evidence@1', caseId: id, nextSeq: 1, items: [] })
  }

  async saveMissing(id, missing) {
    await writeJsonAtomic(path.join(this.dir(id), 'missing_data.json'), missing)
    return missing
  }

  async loadMissing(id) {
    return readJson(path.join(this.dir(id), 'missing_data.json'), { schema: 'insight-agent/missing-data@1', caseId: id, items: [] })
  }

  agentDir(id, taskId) {
    const base = path.join(this.dir(id), 'agents')
    const target = path.resolve(base, taskId)
    if (!isSubPath(base, target)) throw new Error(`非法任务 ID: ${taskId}`)
    return target
  }

  async writeAgentArtifact(id, taskId, name, content) {
    const dir = await ensureDir(this.agentDir(id, taskId))
    const file = path.join(dir, name)
    if (typeof content === 'string') await writeTextAtomic(file, content)
    else await writeJsonAtomic(file, content)
    return file
  }

  async writeIntermediate(id, name, data) {
    const dir = await ensureDir(path.join(this.dir(id), 'intermediate'))
    const file = path.join(dir, name)
    await writeJsonAtomic(file, data)
    return file
  }

  async appendLog(id, entry) {
    const dir = await ensureDir(path.join(this.dir(id), 'logs'))
    await fsp.appendFile(path.join(dir, 'engine.jsonl'), JSON.stringify({ time: nowIso(), ...entry }) + '\n', 'utf8')
  }

  reportsDir(id) {
    return path.join(this.dir(id), 'reports')
  }

  /** 分配下一个报告版本号（报告只增不改，历史版本不被覆盖）。 */
  async nextReportVersion(id) {
    const kase = await this.load(id)
    const versions = kase.reportVersions ?? []
    const next = versions.reduce((m, v) => Math.max(m, v.version), 0) + 1
    return next
  }

  async list({ sessionId, status, limit = 100 } = {}) {
    await this.init()
    let entries = []
    try {
      entries = await fsp.readdir(this.casesDir, { withFileTypes: true })
    } catch {
      return []
    }
    const out = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !CASE_ID_RE.test(entry.name)) continue
      try {
        const kase = await readJson(path.join(this.casesDir, entry.name, 'case.json'))
        if (sessionId && !(kase.sessions ?? []).includes(sessionId)) continue
        if (status && kase.status !== status) continue
        const plan = await this.loadPlan(entry.name)
        const tasks = plan.tasks ?? []
        out.push({
          id: kase.id,
          title: kase.title,
          problem: kase.problem,
          status: kase.status,
          createdAt: kase.createdAt,
          updatedAt: kase.updatedAt,
          concludedAt: kase.concludedAt,
          sessions: kase.sessions,
          rounds: kase.rounds?.length ?? 0,
          inputs: kase.inputs?.length ?? 0,
          tasks: tasks.length,
          reportVersions: (kase.reportVersions ?? []).length,
          skills: [...new Set(tasks.map(t => t.skill).filter(Boolean))],
          summary: kase.conclusions?.summary ?? null,
        })
      } catch {
        /* 跳过损坏的 Case */
      }
    }
    out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    return out.slice(0, limit)
  }

  /** 删除指定 Case（只允许删除 cases 目录下的 Case 目录）。 */
  async remove(id) {
    const dir = this.dir(id)
    if (!isSubPath(this.casesDir, dir)) throw new Error(`非法 Case 路径: ${id}`)
    await fsp.rm(dir, { recursive: true, force: true })
    this.cache.delete(id)
    return true
  }

  /** 清理历史：按保留数量与天数删除已结束/已归档的 Case。 */
  async cleanup({ keep = 50, maxAgeDays = 0 } = {}) {
    const all = await this.list({ limit: 10000 })
    const removable = all.filter(c => c.status === 'ended' || c.status === 'concluded')
    const now = Date.now()
    const toDelete = []
    removable.forEach((c, idx) => {
      const ageDays = (now - Date.parse(c.updatedAt)) / 86400000
      if (idx >= keep || (maxAgeDays > 0 && ageDays > maxAgeDays)) toDelete.push(c.id)
    })
    for (const id of toDelete) await this.remove(id)
    return { deleted: toDelete, kept: all.length - toDelete.length }
  }
}

export { CASE_ID_RE }
