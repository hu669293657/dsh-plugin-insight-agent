// Report Generator：生成 Markdown / 单文件离线 HTML / JSON 三种诊断报告。
// 原则：先展示最重要的结论；所有结论必须能追溯到证据编号；日志原文一律转义后作为文本渲染；
//       图表只使用真实分析数据；不虚构指标、根因与优化收益。
import { escapeHtml, formatBytes, formatDuration, nowIso, redact, toArray, toStr, truncate } from './util.js'
import { computeOverlap } from './planner.js'

const STATUS_LABEL = {
  pending: '待执行',
  running: '分析中',
  completed: '已完成',
  partial: '部分完成',
  waiting_for_data: '等待数据',
  failed: '失败',
  cancelled: '已取消',
  timeout: '超时',
  reused: '复用历史结果',
}

const ORIGIN_LABEL = {
  file: '文件/日志直接证据',
  tool: '工具计算结果',
  user_statement: '用户陈述（未验证）',
  agent_inference: 'Agent 推断',
}

const CONF_LABEL = { confirmed: '已确认', likely: '高可能', hypothesis: '待验证', excluded: '已排除', unknown: '无法判断' }

function bullet(lines, empty = '- （无）') {
  const list = toArray(lines).map(x => toStr(x)).filter(Boolean)
  return list.length ? list.map(x => `- ${x}`).join('\n') : empty
}

function evidenceRefs(ids, evidence) {
  const known = new Set(evidence.map(e => e.id))
  return toArray(ids).filter(id => known.has(id))
}

/** 校验根因是否具备可追溯依据；用户陈述不能单独支撑“已确认”。 */
export function lintConclusions(conclusion, evidence) {
  const byId = new Map(evidence.map(e => [e.id, e]))
  const issues = []
  const fix = (item, kind) => {
    const ids = evidenceRefs(item.evidenceIds ?? item.evidence, evidence)
    item.evidenceIds = ids
    const verifiable = ids.filter(id => ['file', 'tool'].includes(byId.get(id)?.origin))
    if (!ids.length) {
      issues.push(`${kind}“${item.title}”没有关联证据，已降级为待验证假设`)
      item.confidence = 'hypothesis'
      item.lintNote = '缺少证据引用'
    } else if (item.confidence === 'confirmed' && !verifiable.length) {
      issues.push(`${kind}“${item.title}”仅由用户陈述或 Agent 推断支撑，不能标为已确认`)
      item.confidence = 'likely'
      item.lintNote = '缺少文件/工具直接证据'
    }
    return item
  }
  // “无法判断”本身不需要证据支撑；其余分级结论必须能追溯到证据。
  for (const key of ['confirmed', 'likely', 'hypotheses', 'excluded']) {
    conclusion[key] = toArray(conclusion[key]).map(item => fix(typeof item === 'string' ? { title: item } : item, CONF_LABEL[key] ?? key))
  }
  conclusion.unknown = toArray(conclusion.unknown).map(item => (typeof item === 'string' ? { title: item } : { title: toStr(item?.title), reason: toStr(item?.reason) || undefined, evidenceIds: evidenceRefs(item?.evidenceIds ?? item?.evidence, evidence) })).filter(i => i.title)
  conclusion.rootCauses = toArray(conclusion.rootCauses).map(item => {
    const rc = fix(item, '根因')
    for (const field of ['fix', 'risk', 'verification', 'impact']) if (!toStr(rc[field])) rc[field] = rc[field] ?? '（未提供）'
    return rc
  })
  conclusion.lintIssues = issues
  return conclusion
}

export function buildReportModel({ kase, plan, evidence, missing, conclusion, dataResult, version }) {
  const tasks = plan?.tasks ?? []
  const overlap = computeOverlap(tasks)
  const timeline = []
  timeline.push({ time: kase.createdAt, type: 'case', title: '建立诊断任务', detail: kase.title })
  for (const round of kase.rounds ?? []) {
    timeline.push({ time: round.startedAt, type: 'round', title: `第 ${round.n} 轮开始`, detail: round.route?.intent ?? '' })
    if (round.endedAt) timeline.push({ time: round.endedAt, type: 'round', title: `第 ${round.n} 轮结束`, detail: round.outcome ?? '' })
  }
  for (const t of tasks) {
    if (t.startedAt) timeline.push({ time: t.startedAt, type: 'task', title: `${t.agentName} 开始`, detail: `${t.id} · ${t.skill ?? '通用分析'} · ${t.objective}` })
    if (t.endedAt) timeline.push({ time: t.endedAt, type: 'task', title: `${t.agentName} ${STATUS_LABEL[t.status] ?? t.status}`, detail: `${t.id} · 用时 ${formatDuration(t.durationMs ?? 0)}` })
  }
  for (const m of missing ?? []) timeline.push({ time: m.requestedAt, type: 'missing', title: `需要补充：${m.name}`, detail: `${m.priority} · ${m.reason ?? ''}` })
  for (const v of kase.reportVersions ?? []) timeline.push({ time: v.at, type: 'report', title: `生成报告 v${v.version}`, detail: v.kind ?? '' })
  timeline.sort((a, b) => Date.parse(a.time) - Date.parse(b.time))

  return {
    schema: 'insight-agent/report-model@1',
    caseId: kase.id,
    version,
    generatedAt: nowIso(),
    title: kase.title,
    problem: kase.problem,
    goal: kase.goal,
    status: kase.status,
    createdAt: kase.createdAt,
    concludedAt: kase.concludedAt,
    sessions: kase.sessions,
    inputs: kase.inputs ?? [],
    userFacts: kase.userFacts ?? [],
    exclusions: kase.exclusions ?? [],
    rounds: kase.rounds ?? [],
    tasks,
    overlap,
    evidence,
    missing: missing ?? [],
    conclusion,
    dataItems: dataResult?.items ?? [],
    timeline,
    stats: kase.stats ?? {},
  }
}

export function renderMarkdown(model) {
  const { conclusion: c, evidence, tasks, missing } = model
  const L = []
  L.push(`# 智析诊断报告 · ${model.caseId}`)
  L.push('')
  L.push(`> 报告版本 v${model.version} · 生成时间 ${model.generatedAt} · 状态：${model.status}`)
  L.push('')
  L.push('## 一、问题概述')
  L.push('')
  L.push(`- 用户问题：${model.problem}`)
  if (model.goal) L.push(`- 诊断目标：${model.goal}`)
  L.push(`- 建立时间：${model.createdAt}`)
  L.push(`- 诊断轮次：${model.rounds.length}；子 Agent 任务：${tasks.length}；证据：${evidence.length} 条`)
  L.push('')
  L.push('## 二、诊断结论摘要')
  L.push('')
  L.push(c.summary || '（尚未形成结论）')
  L.push('')
  if (c.rootCauses.length) {
    L.push('| 根因 | 确认程度 | 证据 | 影响范围 |')
    L.push('|---|---|---|---|')
    for (const rc of c.rootCauses) L.push(`| ${rc.title} | ${CONF_LABEL[rc.confidence] ?? rc.confidence} | ${rc.evidenceIds.join(', ') || '-'} | ${rc.impact ?? '-'} |`)
    L.push('')
  }
  if (c.lintIssues?.length) {
    L.push('> 结论校验提示：')
    for (const issue of c.lintIssues) L.push(`> - ${issue}`)
    L.push('')
  }
  L.push('## 三、用户环境及业务信息')
  L.push('')
  L.push('用户陈述（未经日志验证，仅作为线索）：')
  L.push(bullet(model.userFacts.map(f => `${f.text}（${f.at}）`)))
  if (model.exclusions.length) {
    L.push('')
    L.push('用户排除的方向：')
    L.push(bullet(model.exclusions.map(e => `${e.target}${e.reason ? ` —— ${e.reason}` : ''}`)))
  }
  L.push('')
  L.push('## 四、输入数据与完整性说明')
  L.push('')
  if (!model.dataItems.length) L.push('- （未提供数据文件，仅基于用户描述分析）')
  for (const item of model.dataItems) {
    if (!item.exists) {
      L.push(`- ${item.path}：不可用（${item.notes.join('；')}）`)
      continue
    }
    if (item.kind === 'file') L.push(`- ${item.path}（文件，${formatBytes(item.bytes)}，识别为 ${item.datasets[0]?.label ?? '未识别'}）`)
    else {
      L.push(`- ${item.path}（目录，${item.fileCount} 个文件，${formatBytes(item.bytes)}，时间范围 ${item.timeRange?.from?.slice(0, 19) ?? '?'} ~ ${item.timeRange?.to?.slice(0, 19) ?? '?'}）`)
      for (const ds of item.datasets.slice(0, 8)) L.push(`  - ${ds.label} @ ${ds.path}（${ds.fileCount} 文件，${formatBytes(ds.bytes)}，置信度 ${ds.confidence}）`)
      for (const note of item.notes) L.push(`  - 注意：${note}`)
    }
  }
  L.push('')
  L.push('## 五、诊断流程')
  L.push('')
  for (const round of model.rounds) {
    L.push(`### 第 ${round.n} 轮（${round.startedAt} ~ ${round.endedAt ?? '进行中'}）`)
    L.push('')
    L.push(`- 意图：${round.route?.intent ?? '-'}`)
    L.push(`- 场景：${round.route?.scenario ?? '-'}；领域：${round.route?.domain ?? '-'}`)
    if (round.route?.selected_skills?.length) L.push(`- 选择的 Skill：${round.route.selected_skills.map(s => `${s.name}（${s.fit}：${s.reason}）`).join('；')}`)
    if (round.route?.missing_required_data?.length) L.push(`- 识别到缺失数据：${round.route.missing_required_data.map(m => m.name).join('、')}`)
    L.push(`- 结果：${round.outcome ?? '-'}`)
    L.push('')
  }
  if (!model.rounds.length) L.push('（无）')
  L.push('')
  L.push('## 六、使用的 Skill 及子 Agent')
  L.push('')
  if (!tasks.length) L.push('（无）')
  else {
    L.push('| 任务 | Agent | Skill | 状态 | 用时 | Agent ID | 开始 | 结束 |')
    L.push('|---|---|---|---|---|---|---|---|')
    for (const t of tasks) L.push(`| ${t.id} | ${t.agentName} | ${t.skill ?? '通用分析'} | ${STATUS_LABEL[t.status] ?? t.status} | ${t.durationMs ? formatDuration(t.durationMs) : '-'} | ${t.childId ?? '-'} | ${t.startedAt ?? '-'} | ${t.endedAt ?? '-'} |`)
    L.push('')
    if (model.overlap.pairs.length) {
      L.push(`并行执行证据：最大同时运行 ${model.overlap.maxConcurrent} 个子 Agent；重叠区间 ${model.overlap.pairs.length} 对。`)
      for (const p of model.overlap.pairs) L.push(`- ${p.a} 与 ${p.b} 重叠 ${formatDuration(p.overlapMs)}`)
      L.push('')
    }
    for (const t of tasks) {
      L.push(`### ${t.id} · ${t.agentName}`)
      L.push('')
      L.push(`- 目标：${t.objective}`)
      L.push(`- 选择理由：${t.reason ?? '-'}`)
      L.push(`- 输入：${t.inputPaths.join('；') || '-'}`)
      if (t.result?.findings?.length) {
        L.push('- 关键发现：')
        for (const f of t.result.findings) L.push(`  - ${toStr(f)}`)
      }
      if (t.result?.limitations?.length) L.push(`- 局限：${t.result.limitations.join('；')}`)
      if (t.result?.output_files?.length) L.push(`- 产出文件：${t.result.output_files.join('；')}`)
      if (t.error) L.push(`- 错误：${t.error}`)
      L.push('')
    }
  }
  L.push('## 七、关键发现')
  L.push('')
  const findings = tasks.flatMap(t => toArray(t.result?.findings).map(f => `${toStr(f)}（${t.id}）`))
  L.push(bullet(findings))
  L.push('')
  L.push('## 八、证据链')
  L.push('')
  if (!evidence.length) L.push('（无）')
  else {
    L.push('| 编号 | 来源类型 | 可信度 | 摘要 | 来源 | 位置 | 支持/反对 |')
    L.push('|---|---|---|---|---|---|---|')
    for (const e of evidence) {
      const links = [...e.supports.map(h => `支持 ${h}`), ...e.refutes.map(h => `反对 ${h}`)].join('，')
      L.push(`| ${e.id} | ${ORIGIN_LABEL[e.origin] ?? e.origin} | ${e.confidence} | ${e.summary.replace(/\|/g, '\\|')}${e.metric ? ` [${e.metric.name}=${e.metric.value}${e.metric.unit ? ' ' + e.metric.unit : ''}]` : ''} | ${[e.source.skill, e.source.agentName].filter(Boolean).join(' / ') || '-'} | ${[e.source.file, e.source.location].filter(Boolean).join(':') || '-'} | ${links || '-'} |`)
    }
    L.push('')
    for (const e of evidence) {
      if (!e.excerpt) continue
      L.push(`<details><summary>${e.id} 原始片段</summary>`)
      L.push('')
      L.push('```text')
      L.push(e.excerpt)
      L.push('```')
      L.push('')
      L.push('</details>')
      L.push('')
    }
  }
  L.push('## 九、根因分析')
  L.push('')
  if (!c.rootCauses.length) L.push('（未形成根因结论）')
  for (const rc of c.rootCauses) {
    L.push(`### ${rc.title}`)
    L.push('')
    L.push(`- 确认程度：${CONF_LABEL[rc.confidence] ?? rc.confidence}`)
    L.push(`- 证据编号：${rc.evidenceIds.join(', ') || '（无）'}`)
    L.push(`- 影响范围：${rc.impact ?? '-'}`)
    L.push(`- 解决措施：${rc.fix ?? '-'}`)
    L.push(`- 操作风险：${rc.risk ?? '-'}`)
    L.push(`- 验证方法：${rc.verification ?? '-'}`)
    if (rc.lintNote) L.push(`- 校验提示：${rc.lintNote}`)
    L.push('')
  }
  L.push('> 说明：相关性不等于因果关系。算子耗时长、通信等待时间长、BMC 告警、CPU 锁等待等单一现象，均需结合时间关联、业务依赖与关键路径确认后才能作为根因。')
  L.push('')
  L.push('## 十、已排除的问题')
  L.push('')
  L.push(bullet(c.excluded.map(i => `${i.title}${i.evidenceIds?.length ? `（证据 ${i.evidenceIds.join(', ')}）` : ''}`)))
  L.push('')
  L.push('## 十一、待验证的问题')
  L.push('')
  L.push(bullet([...c.likely, ...c.hypotheses].map(i => `${i.title}${i.evidenceIds?.length ? `（证据 ${i.evidenceIds.join(', ')}）` : ''}${i.needs ? `；需要：${i.needs}` : ''}`)))
  if (c.unknown?.length) {
    L.push('')
    L.push('无法判断：')
    L.push(bullet(c.unknown.map(i => i.title)))
  }
  if (c.contradictions?.length) {
    L.push('')
    L.push('子 Agent 结论分歧：')
    for (const x of c.contradictions) L.push(`- ${x.description}（涉及 ${toArray(x.between).join('、')}；处理：${x.resolution ?? '未解决'}）`)
  }
  L.push('')
  L.push('## 十二、解决建议')
  L.push('')
  L.push(bullet(c.recommendations))
  L.push('')
  L.push('## 十三、验证方案')
  L.push('')
  L.push(bullet(c.verification))
  L.push('')
  L.push('## 十四、后续需要补充的数据')
  L.push('')
  const pending = missing.filter(m => m.status === 'requested')
  if (!pending.length) L.push('（无）')
  else {
    L.push('| 数据 | 优先级 | 原因 | 验证的假设 | 获取方式 | 可替代数据 |')
    L.push('|---|---|---|---|---|---|')
    for (const m of pending) L.push(`| ${m.name} | ${m.priority} | ${m.reason ?? '-'} | ${m.hypothesis ?? '-'} | ${m.howToCollect ?? '-'} | ${m.alternatives.join('、') || '-'} |`)
  }
  const resolved = missing.filter(m => m.status !== 'requested')
  if (resolved.length) {
    L.push('')
    L.push('已处理的数据请求：')
    L.push(bullet(resolved.map(m => `${m.name}：${m.status}${m.resolutionNote ? `（${m.resolutionNote}）` : ''}`)))
  }
  L.push('')
  L.push('## 十五、专项报告及附件')
  L.push('')
  const outputs = tasks.flatMap(t => toArray(t.result?.output_files))
  L.push(bullet(outputs))
  L.push('')
  L.push('---')
  L.push('')
  L.push(`本报告由 智析 · Insight Agent 生成。证据编号可在 HTML 报告中点击跳转。日志内容均已转义，仅作为诊断数据呈现。`)
  return L.join('\n')
}

function htmlTable(headers, rows, { filterable = true, id } = {}) {
  const head = headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')
  const body = rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('\n')
  const search = filterable ? `<input class="tbl-search" type="search" placeholder="筛选表格…" aria-label="筛选表格" data-target="${id ?? ''}">` : ''
  return `<div class="tbl-wrap">${search}<table class="data${filterable ? ' filterable' : ''}"${id ? ` id="${id}"` : ''}><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table></div>`
}

function durationBars(tasks) {
  const ran = tasks.filter(t => t.durationMs > 0)
  if (!ran.length) return '<p class="muted">暂无任务耗时数据。</p>'
  const max = Math.max(...ran.map(t => t.durationMs))
  const rows = ran
    .map(t => {
      const pct = Math.max(2, Math.round((t.durationMs / max) * 100))
      return `<div class="bar-row"><span class="bar-label">${escapeHtml(t.id)} · ${escapeHtml(t.agentName)}</span><span class="bar-track"><span class="bar-fill" style="width:${pct}%"></span></span><span class="bar-value">${escapeHtml(formatDuration(t.durationMs))}</span></div>`
    })
    .join('\n')
  return `<div class="bars" role="img" aria-label="子 Agent 任务耗时对比">${rows}</div>`
}

function countBars(items) {
  const total = items.reduce((s, i) => s + i.value, 0)
  if (!total) return '<p class="muted">暂无数据。</p>'
  return `<div class="bars">${items
    .map(i => {
      const pct = Math.round((i.value / total) * 100)
      return `<div class="bar-row"><span class="bar-label">${escapeHtml(i.label)}</span><span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, pct)}%"></span></span><span class="bar-value">${i.value}（${pct}%）</span></div>`
    })
    .join('')}</div>`
}

export function renderHtml(model) {
  const { conclusion: c, evidence, tasks, missing } = model
  const esc = escapeHtml
  const pendingMissing = missing.filter(m => m.status === 'requested')
  const originCounts = Object.keys(ORIGIN_LABEL).map(k => ({ label: ORIGIN_LABEL[k], value: evidence.filter(e => e.origin === k).length }))
  const confCounts = ['high', 'medium', 'low'].map(k => ({ label: `可信度 ${k}`, value: evidence.filter(e => e.confidence === k).length }))

  const rootCauseRows = c.rootCauses.map(rc => [
    `<strong>${esc(rc.title)}</strong>`,
    `<span class="badge badge-${esc(rc.confidence)}">${esc(CONF_LABEL[rc.confidence] ?? rc.confidence)}</span>`,
    rc.evidenceIds.map(id => `<a href="#${esc(id)}">${esc(id)}</a>`).join(' ') || '—',
    esc(rc.impact ?? '—'),
    esc(rc.fix ?? '—'),
    esc(rc.risk ?? '—'),
    esc(rc.verification ?? '—'),
  ])

  const evidenceRows = evidence.map(e => [
    `<a id="${esc(e.id)}"></a><strong>${esc(e.id)}</strong>`,
    esc(ORIGIN_LABEL[e.origin] ?? e.origin),
    esc(e.confidence),
    `${esc(e.summary)}${e.metric ? `<div class="metric">${esc(e.metric.name)} = ${esc(String(e.metric.value))}${e.metric.unit ? ' ' + esc(e.metric.unit) : ''}</div>` : ''}${e.excerpt ? `<details><summary>原始片段</summary><pre>${esc(e.excerpt)}</pre></details>` : ''}`,
    esc([e.source.skill, e.source.agentName, e.source.taskId].filter(Boolean).join(' / ') || '—'),
    esc([e.source.file, e.source.location].filter(Boolean).join(':') || '—'),
    esc([...e.supports.map(h => `支持 ${h}`), ...e.refutes.map(h => `反对 ${h}`)].join('，') || '—'),
  ])

  const taskRows = tasks.map(t => [
    esc(t.id),
    esc(t.agentName),
    esc(t.skill ?? '通用分析'),
    `<span class="badge badge-${esc(t.status)}">${esc(STATUS_LABEL[t.status] ?? t.status)}</span>`,
    esc(t.durationMs ? formatDuration(t.durationMs) : '—'),
    `<code>${esc(t.childId ?? '—')}</code>`,
    esc(t.startedAt ?? '—'),
    esc(t.endedAt ?? '—'),
  ])

  const taskCards = tasks
    .map(t => {
      const r = t.result ?? {}
      const list = (title, arr) => (toArray(arr).length ? `<h4>${esc(title)}</h4><ul>${toArray(arr).map(x => `<li>${esc(toStr(x))}</li>`).join('')}</ul>` : '')
      return `<article class="card">
  <header><h3>${esc(t.id)} · ${esc(t.agentName)}</h3><span class="badge badge-${esc(t.status)}">${esc(STATUS_LABEL[t.status] ?? t.status)}</span></header>
  <p class="muted">Skill：${esc(t.skill ?? '通用分析')} · 用时 ${esc(t.durationMs ? formatDuration(t.durationMs) : '—')} · Agent ID <code>${esc(t.childId ?? '—')}</code></p>
  <p><strong>目标：</strong>${esc(t.objective)}</p>
  <p><strong>选择理由：</strong>${esc(t.reason ?? '—')}</p>
  <p><strong>输入：</strong>${esc(t.inputPaths.join('；') || '—')}</p>
  ${t.error ? `<p class="error"><strong>错误：</strong>${esc(t.error)}</p>` : ''}
  ${list('关键发现', r.findings)}
  ${list('已确认事实', r.confirmed_facts)}
  ${list('假设', toArray(r.hypotheses).map(h => (typeof h === 'string' ? h : h.text)))}
  ${list('已排除原因', r.excluded_causes)}
  ${list('缺失数据', r.missing_data)}
  ${list('建议的下一步 Skill', r.recommended_next_skills)}
  ${list('建议动作', r.recommended_actions)}
  ${list('局限', r.limitations)}
  ${list('产出文件', r.output_files)}
  ${r.confidence ? `<p><strong>自评置信度：</strong>${esc(r.confidence)}</p>` : ''}
</article>`
    })
    .join('\n')

  const timelineItems = model.timeline.map(x => `<li class="tl tl-${esc(x.type)}"><time>${esc(String(x.time).replace('T', ' ').slice(0, 19))}</time><div><strong>${esc(x.title)}</strong><div class="muted">${esc(truncate(toStr(x.detail), 240))}</div></div></li>`).join('\n')

  const dataRows = model.dataItems.map(item => [
    `<code>${esc(item.path)}</code>`,
    esc(item.exists ? (item.kind === 'file' ? '文件' : '目录') : '不可用'),
    esc(item.exists ? formatBytes(item.bytes) : '—'),
    esc(item.exists ? String(item.fileCount) : '—'),
    esc(item.datasets.map(d => `${d.label}（${d.confidence}）`).join('；') || '—'),
    esc(item.timeRange ? `${item.timeRange.from.slice(0, 19)} ~ ${item.timeRange.to.slice(0, 19)}` : '—'),
  ])

  const missingRows = pendingMissing.map(m => [esc(m.name), `<span class="badge badge-${esc(m.priority)}">${esc(m.priority)}</span>`, esc(m.reason ?? '—'), esc(m.hypothesis ?? '—'), esc(m.howToCollect ?? '—'), esc(m.alternatives.join('、') || '—')])

  const section = (id, title, body, open = false) => `<section id="${id}"><details${open ? ' open' : ''}><summary><h2>${esc(title)}</h2></summary><div class="sec-body">${body}</div></details></section>`

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>智析诊断报告 · ${esc(model.caseId)}</title>
<style>
:root{color-scheme:light dark;--bg:#f6f8fb;--panel:#ffffff;--text:#16202c;--muted:#5b6b7c;--line:#d9e1ea;--accent:#1f6feb;--accent-soft:#e6f0ff;--ok:#1a7f4b;--warn:#a66a00;--bad:#c0362c;--code:#eef2f7}
[data-theme="dark"]{--bg:#0f141b;--panel:#161d27;--text:#e6edf5;--muted:#97a6b8;--line:#2a3542;--accent:#5aa2ff;--accent-soft:#17304f;--ok:#4cc38a;--warn:#e0a84a;--bad:#f0736a;--code:#1d2632}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0f141b;--panel:#161d27;--text:#e6edf5;--muted:#97a6b8;--line:#2a3542;--accent:#5aa2ff;--accent-soft:#17304f;--ok:#4cc38a;--warn:#e0a84a;--bad:#f0736a;--code:#1d2632}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.6 -apple-system,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif}
main{max-width:1180px;margin:0 auto;padding:24px 20px 64px}
header.top{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:16px}
h1{font-size:22px;margin:0}
h2{font-size:17px;margin:0;display:inline}
h3{font-size:15px;margin:0}
h4{font-size:13px;margin:10px 0 4px;color:var(--muted)}
p{margin:6px 0}
.muted{color:var(--muted)}
.error{color:var(--bad)}
code{background:var(--code);padding:1px 5px;border-radius:4px;font-size:12px;word-break:break-all}
pre{background:var(--code);padding:10px;border-radius:6px;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:12px;max-height:320px}
button{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:6px 10px;cursor:pointer;font:inherit}
button:hover{border-color:var(--accent)}
section{background:var(--panel);border:1px solid var(--line);border-radius:10px;margin:12px 0;overflow:hidden}
summary{cursor:pointer;padding:12px 14px;list-style:none;display:flex;align-items:center;gap:8px}
summary::-webkit-details-marker{display:none}
summary::before{content:"▸";color:var(--accent)}
details[open]>summary::before{content:"▾"}
.sec-body{padding:0 14px 14px}
.tbl-wrap{overflow:auto;margin:8px 0}
table.data{border-collapse:collapse;width:100%;font-size:13px}
table.data th,table.data td{border:1px solid var(--line);padding:6px 8px;vertical-align:top;text-align:left}
table.data th{background:var(--accent-soft);position:sticky;top:0}
.tbl-search{width:220px;max-width:100%;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--text);margin-bottom:6px}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;border:1px solid var(--line);font-size:12px;white-space:nowrap}
.badge-confirmed,.badge-completed{color:var(--ok);border-color:var(--ok)}
.badge-likely,.badge-partial,.badge-waiting_for_data,.badge-P1{color:var(--warn);border-color:var(--warn)}
.badge-hypothesis,.badge-pending,.badge-running{color:var(--accent);border-color:var(--accent)}
.badge-failed,.badge-timeout,.badge-cancelled,.badge-P0{color:var(--bad);border-color:var(--bad)}
.card{border:1px solid var(--line);border-radius:8px;padding:12px;margin:10px 0;background:var(--bg)}
.card header{display:flex;justify-content:space-between;align-items:center;gap:8px}
.card ul{margin:4px 0 4px 18px;padding:0}
.bars{margin:8px 0}
.bar-row{display:grid;grid-template-columns:minmax(140px,260px) 1fr 110px;gap:8px;align-items:center;margin:4px 0}
.bar-track{height:10px;background:var(--code);border-radius:999px;overflow:hidden}
.bar-fill{display:block;height:100%;background:var(--accent)}
.bar-value{text-align:right;color:var(--muted);font-size:12px}
ol.timeline{list-style:none;margin:8px 0;padding:0 0 0 14px;border-left:2px solid var(--line)}
li.tl{position:relative;padding:4px 0 10px 12px}
li.tl::before{content:"";position:absolute;left:-21px;top:9px;width:10px;height:10px;border-radius:50%;background:var(--accent)}
li.tl-missing::before{background:var(--warn)}li.tl-report::before{background:var(--ok)}
li.tl time{display:block;font-size:12px;color:var(--muted)}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
.kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:10px 0}
.kpi div{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px}
.kpi strong{display:block;font-size:20px}
.notice{border-left:3px solid var(--warn);background:var(--bg);padding:8px 12px;margin:8px 0}
footer{margin-top:24px;color:var(--muted);font-size:12px}
@media print{button,.tbl-search{display:none}section{break-inside:avoid}}
</style>
</head>
<body>
<main>
<header class="top">
  <div><h1>智析诊断报告 · ${esc(model.caseId)}</h1><div class="muted">v${esc(String(model.version))} · 生成于 ${esc(model.generatedAt)} · 状态 ${esc(model.status)}</div></div>
  <div><button id="theme-toggle" type="button">切换深浅色</button></div>
</header>

<div class="kpi">
  <div><span class="muted">诊断轮次</span><strong>${model.rounds.length}</strong></div>
  <div><span class="muted">子 Agent 任务</span><strong>${tasks.length}</strong></div>
  <div><span class="muted">最大并行</span><strong>${model.overlap.maxConcurrent}</strong></div>
  <div><span class="muted">证据</span><strong>${evidence.length}</strong></div>
  <div><span class="muted">待补充数据</span><strong>${pendingMissing.length}</strong></div>
</div>

${section('summary', '诊断结论摘要', `<p>${esc(c.summary || '（尚未形成结论）')}</p>${c.rootCauses.length ? htmlTable(['根因', '确认程度', '证据', '影响范围', '解决措施', '操作风险', '验证方法'], rootCauseRows, { id: 'tbl-rootcauses' }) : '<p class="muted">未形成根因结论。</p>'}${c.lintIssues?.length ? `<div class="notice"><strong>结论校验提示</strong><ul>${c.lintIssues.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>` : ''}`, true)}

${section('problem', '问题概述', `<p><strong>用户问题：</strong>${esc(model.problem)}</p>${model.goal ? `<p><strong>诊断目标：</strong>${esc(model.goal)}</p>` : ''}<p class="muted">建立时间 ${esc(model.createdAt)}${model.concludedAt ? ` · 结束时间 ${esc(model.concludedAt)}` : ''}</p>`, true)}

${section('data', '输入数据与完整性', model.dataItems.length ? htmlTable(['路径', '类型', '大小', '文件数', '识别到的数据集', '时间范围'], dataRows, { id: 'tbl-data' }) : '<p class="muted">未提供数据文件，仅基于用户描述分析。</p>')}

${section('flow', '诊断流程与时间线', `<ol class="timeline">${timelineItems}</ol>${model.rounds.map(r => `<h3>第 ${esc(String(r.n))} 轮</h3><p>意图：${esc(r.route?.intent ?? '—')}；场景：${esc(r.route?.scenario ?? '—')}；结果：${esc(r.outcome ?? '—')}</p>${r.route?.selected_skills?.length ? `<ul>${r.route.selected_skills.map(s => `<li><code>${esc(s.name)}</code>（${esc(s.fit)}）${esc(s.reason)}</li>`).join('')}</ul>` : ''}`).join('')}`)}

${section('agents', 'Skill 与子 Agent', `${tasks.length ? htmlTable(['任务', 'Agent', 'Skill', '状态', '用时', 'Agent ID', '开始', '结束'], taskRows, { id: 'tbl-tasks' }) : '<p class="muted">无任务。</p>'}<h3>任务耗时（真实执行数据）</h3>${durationBars(tasks)}${model.overlap.pairs.length ? `<p class="muted">并行执行：最大同时运行 ${model.overlap.maxConcurrent} 个；${model.overlap.pairs.map(p => `${esc(p.a)}∩${esc(p.b)} ${esc(formatDuration(p.overlapMs))}`).join('，')}。</p>` : ''}${taskCards}`)}

${section('evidence', '证据链', `${evidence.length ? htmlTable(['编号', '来源类型', '可信度', '摘要 / 原始片段', '来源', '位置', '支持/反对'], evidenceRows, { id: 'tbl-evidence' }) : '<p class="muted">无证据。</p>'}<div class="grid2"><div><h3>按来源类型</h3>${countBars(originCounts)}</div><div><h3>按可信度</h3>${countBars(confCounts)}</div></div>`)}

${section('rootcause', '根因分析', `${c.rootCauses.length ? c.rootCauses.map(rc => `<article class="card"><header><h3>${esc(rc.title)}</h3><span class="badge badge-${esc(rc.confidence)}">${esc(CONF_LABEL[rc.confidence] ?? rc.confidence)}</span></header><p><strong>证据：</strong>${rc.evidenceIds.map(id => `<a href="#${esc(id)}">${esc(id)}</a>`).join(' ') || '—'}</p><p><strong>影响范围：</strong>${esc(rc.impact ?? '—')}</p><p><strong>解决措施：</strong>${esc(rc.fix ?? '—')}</p><p><strong>操作风险：</strong>${esc(rc.risk ?? '—')}</p><p><strong>验证方法：</strong>${esc(rc.verification ?? '—')}</p>${rc.lintNote ? `<p class="muted">校验提示：${esc(rc.lintNote)}</p>` : ''}</article>`).join('') : '<p class="muted">未形成根因结论。</p>'}<div class="notice">相关性不等于因果关系。算子耗时长、通信等待时间长、BMC 告警、CPU 锁等待等单一现象，需结合时间关联、业务依赖与关键路径确认后才能作为根因。</div>`)}

${section('excluded', '已排除的问题', `<ul>${toArray(c.excluded).map(i => `<li>${esc(i.title)}${i.evidenceIds?.length ? `（${i.evidenceIds.map(id => `<a href="#${esc(id)}">${esc(id)}</a>`).join(' ')}）` : ''}</li>`).join('') || '<li class="muted">（无）</li>'}</ul>`)}

${section('pending', '待验证的问题与分歧', `<ul>${[...toArray(c.likely), ...toArray(c.hypotheses)].map(i => `<li>${esc(i.title)}${i.evidenceIds?.length ? `（${i.evidenceIds.map(id => `<a href="#${esc(id)}">${esc(id)}</a>`).join(' ')}）` : ''}${i.needs ? `；需要：${esc(i.needs)}` : ''}</li>`).join('') || '<li class="muted">（无）</li>'}</ul>${toArray(c.unknown).length ? `<h3>无法判断</h3><ul>${toArray(c.unknown).map(i => `<li>${esc(i.title)}</li>`).join('')}</ul>` : ''}${toArray(c.contradictions).length ? `<h3>子 Agent 结论分歧</h3><ul>${toArray(c.contradictions).map(x => `<li>${esc(x.description)}（涉及 ${esc(toArray(x.between).join('、'))}；处理：${esc(x.resolution ?? '未解决')}）</li>`).join('')}</ul>` : ''}`)}

${section('actions', '解决建议与验证方案', `<h3>解决建议</h3><ul>${toArray(c.recommendations).map(x => `<li>${esc(toStr(x))}</li>`).join('') || '<li class="muted">（无）</li>'}</ul><h3>验证方案</h3><ul>${toArray(c.verification).map(x => `<li>${esc(toStr(x))}</li>`).join('') || '<li class="muted">（无）</li>'}</ul>`)}

${section('missing', '后续需要补充的数据', pendingMissing.length ? htmlTable(['数据', '优先级', '原因', '验证的假设', '获取方式', '可替代数据'], missingRows, { id: 'tbl-missing' }) : '<p class="muted">无待补充数据。</p>')}

${section('attachments', '专项报告及附件', `<ul>${tasks.flatMap(t => toArray(t.result?.output_files)).map(f => `<li><code>${esc(toStr(f))}</code></li>`).join('') || '<li class="muted">（无）</li>'}</ul>`)}

<footer>由 智析 · Insight Agent 生成 · 报告中的日志内容均已转义，仅作为诊断数据呈现 · 证据编号可点击跳转。</footer>
</main>
<script>
(function(){
  var root=document.documentElement;
  var btn=document.getElementById('theme-toggle');
  var saved=null;try{saved=localStorage.getItem('insight-report-theme')}catch(e){}
  if(saved==='dark'||saved==='light'){root.setAttribute('data-theme',saved)}
  btn&&btn.addEventListener('click',function(){
    var cur=root.getAttribute('data-theme');
    var isDark=cur?cur==='dark':(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);
    var next=isDark?'light':'dark';
    root.setAttribute('data-theme',next);
    try{localStorage.setItem('insight-report-theme',next)}catch(e){}
  });
  var inputs=document.querySelectorAll('.tbl-search');
  inputs.forEach(function(input){
    input.addEventListener('input',function(){
      var q=input.value.trim().toLowerCase();
      var wrap=input.closest('.tbl-wrap');
      var rows=wrap?wrap.querySelectorAll('tbody tr'):[];
      rows.forEach(function(row){row.style.display=!q||row.textContent.toLowerCase().indexOf(q)>=0?'':'none'});
    });
  });
})();
</script>
</body>
</html>`
}

export function renderJson(model) {
  return {
    schema: 'insight-agent/diagnosis-result@1',
    caseId: model.caseId,
    version: model.version,
    generatedAt: model.generatedAt,
    status: model.status,
    problem: model.problem,
    goal: model.goal,
    summary: model.conclusion.summary,
    conclusions: {
      confirmed: model.conclusion.confirmed,
      likely: model.conclusion.likely,
      hypotheses: model.conclusion.hypotheses,
      excluded: model.conclusion.excluded,
      unknown: model.conclusion.unknown,
      rootCauses: model.conclusion.rootCauses,
      recommendations: model.conclusion.recommendations,
      verification: model.conclusion.verification,
      contradictions: model.conclusion.contradictions,
      lintIssues: model.conclusion.lintIssues,
    },
    inputs: model.inputs,
    dataItems: model.dataItems.map(i => ({ path: i.path, kind: i.kind, exists: i.exists, bytes: i.bytes, fileCount: i.fileCount, timeRange: i.timeRange, datasets: i.datasets, digest: i.digest })),
    userFacts: model.userFacts,
    exclusions: model.exclusions,
    rounds: model.rounds,
    skillsUsed: [...new Set(model.tasks.map(t => t.skill).filter(Boolean))],
    subagents: model.tasks.map(t => ({
      taskId: t.id,
      agentId: t.childId,
      agentName: t.agentName,
      skill: t.skill,
      status: t.status,
      objective: t.objective,
      startedAt: t.startedAt,
      endedAt: t.endedAt,
      durationMs: t.durationMs,
      tokens: t.tokens,
      result: t.result,
      error: t.error,
    })),
    parallelism: model.overlap,
    evidence: model.evidence,
    missingData: model.missing,
    timeline: model.timeline,
    stats: model.stats,
  }
}

export function redactModel(model) {
  return JSON.parse(redact(JSON.stringify(model)))
}

export { STATUS_LABEL, ORIGIN_LABEL, CONF_LABEL }
