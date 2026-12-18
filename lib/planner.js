// Diagnosis Planner：把路由结果转换为带依赖关系的子 Agent 任务图，并提供调度辅助函数。
// 纯逻辑模块（不依赖 DSH 服务），便于单元测试。
import { nowIso, shortHash, toArray, toStr, intervalsOverlap } from './util.js'

export const TASK_STATUSES = ['pending', 'running', 'completed', 'partial', 'waiting_for_data', 'failed', 'cancelled', 'timeout', 'reused']
const TERMINAL_OK = new Set(['completed', 'partial', 'reused'])
const TERMINAL_BAD = new Set(['failed', 'cancelled', 'timeout'])
const FITS = new Set(['high', 'medium', 'low'])
const FIT_RANK = { high: 3, medium: 2, low: 1 }

/** 规范化路由模型的输出；缺失字段补默认值，非法字段被丢弃并记录。 */
export function normalizeRoute(raw, { knownSkills = new Set(), enabledSkills = new Set() } = {}) {
  const notes = []
  const route = {
    intent: toStr(raw?.intent),
    scenario: toStr(raw?.scenario, '未指定'),
    domain: toStr(raw?.domain, '通用'),
    available_data: toArray(raw?.available_data).map(d => (typeof d === 'string' ? { path: d } : { path: toStr(d?.path), kind: toStr(d?.kind), note: toStr(d?.note) })).filter(d => d.path || d.kind),
    candidate_skills: [],
    selected_skills: [],
    selection_reason: toArray(raw?.selection_reason).map(toStr).filter(Boolean),
    missing_required_data: [],
    parallel_tasks: toArray(raw?.parallel_tasks).map(toStr).filter(Boolean),
    dependent_tasks: toArray(raw?.dependent_tasks).map(d => ({ skill: toStr(d?.skill), depends_on: toArray(d?.depends_on).map(toStr).filter(Boolean) })).filter(d => d.skill),
    excluded_skills: toArray(raw?.excluded_skills).map(d => (typeof d === 'string' ? { name: d, reason: '' } : { name: toStr(d?.name), reason: toStr(d?.reason) })).filter(d => d.name),
    hypotheses: toArray(raw?.hypotheses).map(h => (typeof h === 'string' ? { text: h } : { text: toStr(h?.text), verify_with: toStr(h?.verify_with) })).filter(h => h.text),
    next_action: ['dispatch', 'ask_user', 'generic_analysis', 'conclude', 'stop'].includes(raw?.next_action) ? raw.next_action : 'dispatch',
    notes: toStr(raw?.notes),
  }
  for (const c of toArray(raw?.candidate_skills)) {
    const name = toStr(c?.name)
    if (!name) continue
    route.candidate_skills.push({ name, fit: FITS.has(c?.fit) ? c.fit : 'medium', reason: toStr(c?.reason) })
  }
  for (const s of toArray(raw?.selected_skills)) {
    const name = toStr(s?.name)
    if (!name) continue
    if (knownSkills.size && !knownSkills.has(name)) {
      notes.push(`路由选择的 Skill “${name}” 不在已索引清单中，已排除`)
      route.excluded_skills.push({ name, reason: '不在 Skill 索引中' })
      continue
    }
    if (enabledSkills.size && !enabledSkills.has(name)) {
      notes.push(`路由选择的 Skill “${name}” 已被禁用，已排除`)
      route.excluded_skills.push({ name, reason: 'Skill 已被禁用' })
      continue
    }
    const fit = FITS.has(s?.fit) ? s.fit : 'medium'
    const reason = toStr(s?.reason)
    if (!reason) notes.push(`Skill “${name}” 缺少选择理由`)
    route.selected_skills.push({
      name,
      fit,
      reason: reason || '(模型未给出理由)',
      reasonProvided: !!reason,
      objective: toStr(s?.objective) || `使用 ${name} 对现有数据开展专项分析`,
      input_paths: toArray(s?.input_paths).map(toStr).filter(Boolean),
      depends_on: toArray(s?.depends_on).map(toStr).filter(Boolean),
      hypotheses: toArray(s?.hypotheses).map(toStr).filter(Boolean),
      agent_name: toStr(s?.agent_name) || `${name} 分析 Agent`,
    })
  }
  for (const m of toArray(raw?.missing_required_data)) {
    const name = toStr(m?.name)
    if (!name) continue
    route.missing_required_data.push({
      name,
      priority: ['P0', 'P1', 'P2'].includes(m?.priority) ? m.priority : 'P1',
      reason: toStr(m?.reason),
      hypothesis: toStr(m?.hypothesis),
      for_skill: toStr(m?.for_skill),
      data_kinds: toArray(m?.data_kinds).map(toStr).filter(Boolean),
      name_patterns: toArray(m?.name_patterns).map(toStr).filter(Boolean),
      how_to_collect: toStr(m?.how_to_collect),
      alternatives: toArray(m?.alternatives).map(toStr).filter(Boolean),
    })
  }
  route.notes = [route.notes, ...notes].filter(Boolean).join('；')
  return route
}

/** 应用用户指令：强制包含/排除指定 Skill。preferredSkills 必须是已索引且启用的 Skill，否则忽略并记录。 */
export function applyUserDirectives(route, { preferredSkills = [], excludedSkills = [], excludedDirections = [], knownSkills } = {}) {
  const excluded = new Set(excludedSkills)
  if (excluded.size) {
    const before = route.selected_skills.length
    route.selected_skills = route.selected_skills.filter(s => !excluded.has(s.name))
    for (const name of excluded) if (!route.excluded_skills.some(e => e.name === name)) route.excluded_skills.push({ name, reason: '用户明确排除' })
    if (before !== route.selected_skills.length) route.notes = [route.notes, `已按用户要求排除 ${[...excluded].join('、')}`].filter(Boolean).join('；')
  }
  for (const name of preferredSkills) {
    if (excluded.has(name)) continue
    if (knownSkills instanceof Set && !knownSkills.has(name)) {
      route.notes = [route.notes, `用户指定的 “${name}” 不是已索引的 Skill，已忽略`].filter(Boolean).join('；')
      continue
    }
    const existing = route.selected_skills.find(s => s.name === name)
    if (existing) {
      existing.fit = 'high'
      existing.reason = `用户明确指定优先使用；${existing.reason}`
      existing.reasonProvided = true
    } else {
      route.selected_skills.unshift({
        name,
        fit: 'high',
        reason: '用户明确指定优先使用',
        reasonProvided: true,
        objective: `按用户要求使用 ${name} 开展专项分析`,
        input_paths: [],
        depends_on: [],
        hypotheses: [],
        agent_name: `${name} 分析 Agent`,
      })
      route.notes = [route.notes, `已按用户要求加入 ${name}`].filter(Boolean).join('；')
    }
  }
  if (excludedDirections.length) route.notes = [route.notes, `用户排除的方向：${excludedDirections.join('、')}`].filter(Boolean).join('；')
  return route
}

function inputsDigest(inputPaths, dataResult) {
  const items = dataResult?.items ?? []
  const chosen = inputPaths.length ? items.filter(i => inputPaths.includes(i.path)) : items
  const basis = chosen.map(i => `${i.path}:${i.digest ?? i.bytes}:${i.exists}`).sort()
  return shortHash(basis.join('|') || 'no-inputs', 16)
}

export function taskKey({ skill, objective, inputPaths }) {
  return shortHash(`${skill ?? 'generic'}|${objective.trim().toLowerCase()}|${[...inputPaths].sort().join('|')}`, 16)
}

/**
 * 由路由结果生成任务。已完成且输入未变化的任务会被复用（避免重复分析）。
 */
export function buildTasks({ route, plan, registry, dataResult, config, round, caseInputs = [], rerunTaskIds = [] }) {
  const existing = plan.tasks ?? []
  const created = []
  const reused = []
  const notes = []
  const rerun = new Set(rerunTaskIds)
  let seq = existing.length
  const nameToId = new Map()
  for (const t of existing) if (t.skill) nameToId.set(`${t.skill}@${t.round}`, t.id)

  const selected = [...route.selected_skills].sort((a, b) => FIT_RANK[b.fit] - FIT_RANK[a.fit]).slice(0, config.maxSkillsPerRound)
  if (route.selected_skills.length > selected.length) notes.push(`本轮选择 ${route.selected_skills.length} 个 Skill，超过上限 ${config.maxSkillsPerRound}，已按适配度截断`)

  // 通用分析任务（没有合适 Skill 时）
  const specs = selected.map(s => ({ skill: s.name, objective: s.objective, inputPaths: s.input_paths, dependsOn: s.depends_on, hypotheses: s.hypotheses, agentName: s.agent_name, fit: s.fit, reason: s.reason }))
  if (route.next_action === 'generic_analysis') {
    specs.push({ skill: null, objective: route.intent || '基于现有数据开展通用分析', inputPaths: [], dependsOn: [], hypotheses: route.hypotheses.map(h => h.text), agentName: '通用分析 Agent', fit: 'medium', reason: '没有匹配合适的 Skill，进行通用分析' })
  }

  const thisRound = []
  for (const spec of specs) {
    seq++
    const id = `T${String(seq).padStart(2, '0')}`
    const entry = spec.skill ? registry.get(spec.skill) : undefined
    const inputPaths = spec.inputPaths.length ? spec.inputPaths : caseInputs.map(i => i.path)
    const digest = inputsDigest(inputPaths, dataResult)
    const key = taskKey({ skill: spec.skill, objective: spec.objective, inputPaths })
    const prior = existing.find(t => t.key === key && TERMINAL_OK.has(t.status) && t.inputsDigest === digest && !rerun.has(t.id))
    if (prior) {
      reused.push({ id: prior.id, skill: prior.skill, objective: prior.objective, reason: '相同目标与输入的任务已完成且输入未变化' })
      continue
    }
    const task = {
      id,
      round,
      title: spec.objective.slice(0, 80),
      agentName: spec.agentName,
      skill: spec.skill,
      skillDir: entry?.dir,
      objective: spec.objective,
      reason: spec.reason,
      fit: spec.fit,
      inputPaths,
      inputsDigest: digest,
      hypotheses: spec.hypotheses,
      dependsOn: [],
      heavy: entry?.inferred?.heavy?.value === true,
      parallelSafe: entry?.inferred?.parallelSafe?.value ?? 'yes',
      status: 'pending',
      attempts: 0,
      maxAttempts: Math.max(1, (config.maxRetries ?? 1) + 1),
      timeoutMs: config.taskTimeoutMs,
      createdAt: nowIso(),
      startedAt: null,
      endedAt: null,
      durationMs: null,
      childId: null,
      result: null,
      error: null,
      tokens: null,
      key,
    }
    thisRound.push({ task, dependsOn: spec.dependsOn })
    created.push(task)
  }

  // 解析依赖：可引用本轮 Skill 名、历史任务 ID，或 “skill@round”。
  const idSet = new Set(existing.map(t => t.id))
  const thisRoundBySkill = new Map(thisRound.filter(x => x.task.skill).map(x => [x.task.skill, x.task.id]))
  for (const { task, dependsOn } of thisRound) {
    const resolved = []
    for (const ref of dependsOn) {
      if (thisRoundBySkill.has(ref) && thisRoundBySkill.get(ref) !== task.id) resolved.push(thisRoundBySkill.get(ref))
      else if (idSet.has(ref)) resolved.push(ref)
      else if (nameToId.has(ref)) resolved.push(nameToId.get(ref))
      else notes.push(`任务 ${task.id} 的依赖 “${ref}” 无法解析，已忽略`)
    }
    // 合并 dependent_tasks 中声明的依赖
    const declared = route.dependent_tasks.find(d => d.skill === task.skill)
    if (declared) {
      for (const ref of declared.depends_on) {
        if (thisRoundBySkill.has(ref) && thisRoundBySkill.get(ref) !== task.id && !resolved.includes(thisRoundBySkill.get(ref))) resolved.push(thisRoundBySkill.get(ref))
      }
    }
    task.dependsOn = [...new Set(resolved)]
  }

  // 环检测：发现环时移除成环的依赖边
  const graph = new Map(created.map(t => [t.id, t.dependsOn]))
  const state = new Map()
  const inCycle = new Set()
  const visit = (id, stack) => {
    if (state.get(id) === 'done') return
    if (state.get(id) === 'visiting') {
      const idx = stack.indexOf(id)
      for (const x of stack.slice(idx)) inCycle.add(x)
      return
    }
    state.set(id, 'visiting')
    stack.push(id)
    for (const dep of graph.get(id) ?? []) if (graph.has(dep)) visit(dep, stack)
    stack.pop()
    state.set(id, 'done')
  }
  for (const t of created) visit(t.id, [])
  for (const t of created) {
    if (!inCycle.has(t.id)) continue
    const before = t.dependsOn.length
    t.dependsOn = t.dependsOn.filter(d => !inCycle.has(d))
    if (before !== t.dependsOn.length) notes.push(`任务 ${t.id} 的依赖存在环，已移除成环依赖`)
  }

  return { tasks: created, reused, notes }
}

/** 依赖已失败/取消/超时的任务直接取消，不浪费并发。 */
export function cancelBlocked(tasks) {
  const byId = new Map(tasks.map(t => [t.id, t]))
  let changed = true
  const cancelled = []
  while (changed) {
    changed = false
    for (const t of tasks) {
      if (t.status !== 'pending') continue
      const badDep = t.dependsOn.find(d => TERMINAL_BAD.has(byId.get(d)?.status))
      if (badDep) {
        t.status = 'cancelled'
        t.error = `前置任务 ${badDep} 未成功（${byId.get(badDep)?.status}），已跳过`
        t.endedAt = nowIso()
        cancelled.push(t.id)
        changed = true
      }
    }
  }
  return cancelled
}

/** 两个任务是否作用于同一份输入（路径相同或存在父子关系）。 */
export function pathsOverlap(a = [], b = []) {
  const norm = p => String(p).replace(/[\\/]+$/, '').toLowerCase()
  for (const x of a) {
    for (const y of b) {
      const nx = norm(x)
      const ny = norm(y)
      if (!nx || !ny) continue
      if (nx === ny || nx.startsWith(ny + '/') || nx.startsWith(ny + '\\') || ny.startsWith(nx + '/') || ny.startsWith(nx + '\\')) return true
    }
  }
  return false
}

/**
 * 选择当前可启动的任务：依赖全部成功、状态 pending、未超出并发上限；
 * 重型任务受单独限流，且与正在运行的其它重型任务作用于同一份输入时串行。
 */
export function pickRunnable(tasks, { running, limit, heavyRunning, heavyLimit, runningTasks = [], allTasks }) {
  // 依赖可能指向更早轮次的任务，因此用完整任务表解析依赖状态
  const byId = new Map((allTasks ?? tasks).map(t => [t.id, t]))
  const chosenHeavy = runningTasks.filter(t => t.heavy && t.status === 'running')
  const out = []
  let slots = limit - running
  let heavySlots = heavyLimit - heavyRunning
  for (const t of tasks) {
    if (slots <= 0) break
    if (t.status !== 'pending') continue
    if (!t.dependsOn.every(d => TERMINAL_OK.has(byId.get(d)?.status))) continue
    if (t.heavy) {
      if (heavySlots <= 0) continue
      if (chosenHeavy.some(r => pathsOverlap(r.inputPaths, t.inputPaths))) continue
      chosenHeavy.push(t)
      heavySlots--
    }
    out.push(t)
    slots--
  }
  return out
}

export function isTerminal(task) {
  return TERMINAL_OK.has(task.status) || TERMINAL_BAD.has(task.status) || task.status === 'waiting_for_data'
}

/** 计算任务执行时间的实际重叠（用于证明真实并行）。 */
export function computeOverlap(tasks) {
  const ran = tasks
    .filter(t => t.startedAt && t.endedAt)
    .map(t => ({ id: t.id, agentName: t.agentName, skill: t.skill, childId: t.childId, start: Date.parse(t.startedAt), end: Date.parse(t.endedAt) }))
  const pairs = []
  for (let i = 0; i < ran.length; i++) {
    for (let j = i + 1; j < ran.length; j++) {
      if (intervalsOverlap(ran[i], ran[j])) {
        pairs.push({
          a: ran[i].id,
          b: ran[j].id,
          overlapMs: Math.min(ran[i].end, ran[j].end) - Math.max(ran[i].start, ran[j].start),
        })
      }
    }
  }
  const maxConcurrent = (() => {
    const events = ran.flatMap(t => [{ t: t.start, d: 1 }, { t: t.end, d: -1 }]).sort((a, b) => a.t - b.t || a.d - b.d)
    let cur = 0
    let max = 0
    for (const e of events) {
      cur += e.d
      max = Math.max(max, cur)
    }
    return max
  })()
  return { pairs, maxConcurrent, ran }
}
