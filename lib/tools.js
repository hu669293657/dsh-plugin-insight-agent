// 工具定义：主控 Agent（会话 Agent）通过这些工具驱动智析引擎。
// 说明写在 description 与参数 description 中；工具输出同时提供结构化 JSON 与可读文本。
// 使用本地 tool-kit 的 defineTool（零 DSH 依赖），入参在 execute 前校验。
import { defineTool } from './tool-kit.js'
import { formatBytes, formatDuration, toArray, toJsonSafe, toStr, truncate } from './util.js'

const JSON_OUTPUT = (description) => ({
  schema: { type: 'json', description },
  render: (_args, value) => [{ type: 'text', text: toStr(value?.text) || JSON.stringify(value) }],
})

function textResult(text, value = {}) {
  return toJsonSafe({ ...value, text })
}

export function registerTools({ ctx, engine, settings, logger = console }) {
  const disposers = []

  disposers.push(
    ctx.tools.register(
      defineTool({
        name: 'insight_analyze',
        host: 'independent',
        description: [
          '智析 · Insight Agent：自动完成问题诊断。用户提供问题描述或日志/文件/目录后，工具会自动识别数据、发现并选择 Skill、制定计划、调度真实的 DSH 子 Agent（可并行）、多轮动态分析、管理证据链、主动识别缺失数据并生成诊断报告。',
          '何时调用：用户描述需要分析/诊断的问题（性能、故障、精度、环境差异、硬件等）；用户提供日志、Profiling、Dump、目录等要求分析；用户对已有诊断补充信息或下达指令（继续分析、补充日志在…、排除…方向、无法提供…、先跳过、换一个方向、重新分析某模块）。',
          '不要调用：与诊断无关的普通对话、通用编程或问答任务。',
          'message 传用户原话，data_paths 传用户给出的路径；不要自行猜测 Skill 名称或手动安排子 Agent。',
          '返回 status=concluded 时说明结论、证据编号、措施与报告路径；waiting_for_data 时按 ask_user_question 字段向用户提问（每轮 1~3 项），用户回复后再次调用本工具即可继续同一诊断，无需用户重述；paused 时说明原因。',
        ].join('\n'),
        parameters: {
          message: { type: 'string', required: true, description: '用户本轮消息原文（问题描述、补充信息或指令）。' },
          data_paths: { type: 'array', description: '用户提供的文件或目录路径（Windows/Linux 绝对路径均可）。', items: { type: 'string' } },
          case_id: { type: 'string', description: '要继续的诊断任务 ID（CASE-…）。仅当会话中有多个进行中的任务或用户明确指定时填写。' },
          action: { type: 'string', enum: ['auto', 'new', 'continue'], description: 'auto（默认，自动判断新建或继续）；new 强制开始新的诊断；continue 继续指定的任务。' },
          preferred_skills: { type: 'array', description: '用户明确指定优先使用的 Skill 名称（必须是 Skill 名称，不是工具名；不存在或已禁用的会被忽略）。', items: { type: 'string' } },
          excluded_skills: { type: 'array', description: '用户明确排除的 Skill 名称。', items: { type: 'string' } },
          facts: { type: 'array', description: '用户陈述的事实（未经日志验证，仅作为线索）。', items: { type: 'string' } },
        },
        output: JSON_OUTPUT('诊断结果：status、case_id、summary、root_causes、subagents、parallelism、evidence_count、missing_data、ask_user_question、report_files、text。'),
        timeoutMs: settings.toolTimeoutMs,
        isConcurrencySafe: () => false,
        async execute(args, exec) {
          if (!exec.agent) throw new Error('insight_analyze 必须在 Agent 会话中调用')
          const result = await engine.analyze({
            message: args.message,
            dataPaths: args.data_paths ?? [],
            caseId: args.case_id,
            action: args.action ?? 'auto',
            preferredSkills: args.preferred_skills ?? [],
            excludedSkills: args.excluded_skills ?? [],
            facts: args.facts ?? [],
            parent: exec.agent,
            signal: exec.signal,
          })
          if (result.status === 'error') throw new Error(result.error ?? '诊断失败')
          if (result.status === 'not_a_diagnosis' || result.status === 'needs_case_selection' || result.status === 'busy' || result.status === 'cancelled') {
            return textResult(result.message ?? result.status, result)
          }
          return toJsonSafe(result)
        },
        presentCall: args => ({ card: 'generic', title: '智析诊断', kind: 'other', rawInput: { message: truncate(args.message, 300), data_paths: args.data_paths, case_id: args.case_id } }),
        presentResult: (_args, result) => {
          const value = result?.value ?? {}
          return { card: 'generic', title: `智析诊断 · ${value.case_id ?? ''} · ${value.status ?? ''}`, content: result?.content }
        },
      }),
    ),
  )

  disposers.push(
    ctx.tools.register(
      defineTool({
        name: 'insight_status',
        host: 'independent',
        description: '查看诊断进度与状态：当前会话最近的诊断任务（或指定的 case_id）的目标、轮次、已选择 Skill、子 Agent 状态、证据、缺失数据与报告版本。只读。',
        parameters: {
          case_id: { type: 'string', description: '诊断任务 ID；留空则取当前会话最近的诊断任务。' },
        },
        output: JSON_OUTPUT('诊断任务详情。'),
        isConcurrencySafe: () => true,
        async execute(args, exec) {
          const result = await engine.status({ caseId: args.case_id, sessionId: exec.agent?.id })
          if (result.status === 'error') throw new Error(result.error)
          if (result.status === 'no_case') return textResult(result.message, result)
          const c = result.case
          const L = [`【诊断任务】${c.id} · ${c.title} —— ${c.status}`, `目标：${c.problem}`, `轮次：${c.rounds.length}；子 Agent：${result.tasks.length}；证据：${result.evidence.length}；最大并行：${result.parallelism.maxConcurrent}`]
          for (const t of result.tasks) L.push(`- ${t.id} ${t.agentName}（${t.skill ?? '通用分析'}）：${t.status}${t.durationMs ? `，用时 ${formatDuration(t.durationMs)}` : ''}${t.activity?.lastTool ? `，正在执行 ${t.activity.lastTool.name}` : ''}`)
          if (c.conclusions?.summary) L.push(`结论摘要：${c.conclusions.summary}`)
          const pending = result.missingData.filter(m => m.status === 'requested')
          if (pending.length) L.push(`待补充数据：${pending.map(m => m.name).join('、')}`)
          if (c.reportVersions.length) L.push(`报告：${Object.values(c.reportVersions.at(-1).latest ?? {}).join(' ； ')}`)
          return textResult(L.join('\n'), result)
        },
      }),
    ),
  )

  disposers.push(
    ctx.tools.register(
      defineTool({
        name: 'insight_case',
        host: 'independent',
        description: '诊断任务管理：list 列出历史诊断；evidence 查看证据链；agents 查看各子 Agent 结果；report 生成当前阶段报告；end 结束诊断；delete 删除指定历史记录（需 confirm=true）；cleanup 按保留策略清理已结束的历史记录。',
        parameters: {
          command: { type: 'string', required: true, enum: ['list', 'evidence', 'agents', 'report', 'end', 'delete', 'cleanup'], description: '要执行的操作。' },
          case_id: { type: 'string', description: '诊断任务 ID；list 与 cleanup 可不填。' },
          confirm: { type: 'boolean', description: 'delete 时必须为 true。' },
          all: { type: 'boolean', description: 'list 时为 true 则列出所有会话的诊断任务。' },
        },
        output: JSON_OUTPUT('操作结果。'),
        isConcurrencySafe: () => true,
        async execute(args, exec) {
          const result = await engine.caseCommand({ caseId: args.case_id, command: args.command, args: { confirm: args.confirm, all: args.all }, sessionId: exec.agent?.id })
          if (result.status === 'error') throw new Error(result.error)
          const L = []
          if (args.command === 'list') {
            L.push(`共 ${result.cases.length} 个诊断任务：`)
            for (const c of result.cases) L.push(`- ${c.id} · ${c.title}（${c.status}，${c.rounds} 轮，${c.tasks} 个任务，更新于 ${c.updatedAt}）`)
          } else if (args.command === 'evidence') {
            L.push(`证据 ${result.evidence.length} 条：`)
            for (const e of result.evidence) L.push(`- ${e.id} [${e.origin}/${e.confidence}] ${e.summary}`)
            if (result.conflicts?.length) L.push(`矛盾候选：${result.conflicts.map(c => `${c.hypothesis}（支持 ${c.supporting.join(',')} / 反对 ${c.refuting.join(',')}）`).join('；')}`)
          } else if (args.command === 'agents') {
            for (const a of result.agents) {
              L.push(`- ${a.task_id} ${a.agent_name}（${a.skill ?? '通用分析'}）：${a.status}，Agent ID ${a.agent_id ?? '-'}`)
              for (const f of toArray(a.result?.findings).slice(0, 4)) L.push(`  - ${truncate(toStr(f), 200)}`)
            }
          } else if (args.command === 'report') {
            L.push(`已生成阶段报告 v${result.report.version}：${Object.values(result.report.latest).join(' ； ')}`)
          } else L.push(result.message ?? JSON.stringify(result))
          return textResult(L.join('\n') || '（无内容）', result)
        },
      }),
    ),
  )

  disposers.push(
    ctx.tools.register(
      defineTool({
        name: 'insight_skills',
        host: 'independent',
        description: 'Skill 管理：list 列出插件已识别的全部 Skill；search 按关键词搜索；show 查看某个 Skill 的功能、输入要求、目录与依赖；refresh 重新扫描 Skill 根目录（新增/修改/删除 Skill 后生效）；enable/disable 启用或禁用指定 Skill。',
        parameters: {
          action: { type: 'string', required: true, enum: ['list', 'search', 'show', 'refresh', 'enable', 'disable'], description: '要执行的操作。' },
          name: { type: 'string', description: 'Skill 名称（show/enable/disable 必填）。' },
          query: { type: 'string', description: '搜索关键词（search）。' },
        },
        output: JSON_OUTPUT('Skill 列表或详情。'),
        isConcurrencySafe: () => true,
        async execute(args) {
          const result = await engine.skillsCommand({ action: args.action, name: args.name, query: args.query })
          if (result.status === 'error') throw new Error(result.error)
          const L = []
          if (args.action === 'list' || args.action === 'search') {
            const s = result.summary
            if (s) L.push(`Skill 根目录：${s.roots.join('；')}；识别 ${s.total} 个（可用 ${s.ok}，启用 ${s.enabled}，冲突 ${s.conflicts}，失败 ${s.errors}）`)
            for (const k of result.skills) L.push(`- ${k.name} [${k.status}${k.enabled ? '' : '，已禁用'}] ${truncate(k.description ?? '', 120)}`)
          } else if (args.action === 'show') {
            const k = result.skill
            L.push(`${k.name}（${k.status}）`, `目录：${k.dir}`, `描述：${k.description}`, `脚本 ${k.files?.scripts?.length ?? 0} 个；参考资料 ${k.files?.references?.length ?? 0} 个；模板 ${k.files?.templates?.length ?? 0} 个；总大小 ${formatBytes(k.files?.totalBytes ?? 0)}`)
            if (k.inferred?.inputTypes?.length) L.push(`推断输入类型：${k.inferred.inputTypes.map(t => t.type).join('、')}`)
            if (k.inferred?.externalTools?.length) L.push(`可能涉及的外部工具：${k.inferred.externalTools.join('、')}`)
            if (k.inferred?.riskFlags?.length) L.push(`风险标记：${k.inferred.riskFlags.map(r => r.flag).join('、')}`)
            if (k.errors?.length) L.push(`加载问题：${k.errors.join('；')}`)
          } else if (args.action === 'refresh') {
            L.push(`刷新完成：新增 ${result.diff.added.length}，修改 ${result.diff.changed.length}，删除 ${result.diff.removed.length}，未变 ${result.diff.unchanged.length}`)
            if (result.diff.added.length) L.push(`新增：${result.diff.added.join('、')}`)
            if (result.diff.removed.length) L.push(`删除：${result.diff.removed.join('、')}`)
          } else L.push(`${result.name} 已${result.enabled ? '启用' : '禁用'}`)
          return textResult(L.join('\n') || '（无内容）', result)
        },
      }),
    ),
  )

  disposers.push(
    ctx.tools.register(
      defineTool({
        name: 'insight_config',
        host: 'independent',
        description: '查看或修改智析插件设置：Skill 根目录、数据目录、最大并行 Agent 数、最大自动诊断轮数、单任务超时、最大重试次数、Python 解释器、报告格式、是否启用结果复核、是否自动生成 HTML 报告、日志级别、历史保留策略等。',
        parameters: {
          action: { type: 'string', required: true, enum: ['get', 'update', 'reset'], description: 'get 查看；update 修改；reset 恢复默认。' },
          patch: { type: 'json', description: 'update 时的配置对象，例如 {"maxParallelAgents": 4, "skillRoots": ["D:\\\\dsh-plugin"]}。' },
        },
        output: JSON_OUTPUT('当前设置。'),
        isConcurrencySafe: () => true,
        async execute(args) {
          if (args.action === 'get') return textResult(renderSettings(settings.describe()), { settings: settings.describe() })
          const result = args.action === 'reset' ? await settings.reset() : await settings.update(args.patch ?? {})
          if (!result.ok) throw new Error(result.errors.join('；'))
          if (args.patch && Object.prototype.hasOwnProperty.call(args.patch, 'skillRoots')) {
            engine.registry.setRoots(settings.skillRoots)
            await engine.registry.scan()
          }
          return textResult(renderSettings(result.settings), { settings: result.settings })
        },
      }),
    ),
  )

  logger.debug?.(`[insight] 已注册 ${disposers.length} 个工具`)
  return () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        /* ignore */
      }
    }
  }
}

function renderSettings(described) {
  const L = [`数据目录：${described.dataDir}`, `设置文件：${described.settingsFile}`, '']
  for (const f of described.fields) L.push(`- ${f.label}（${f.key}）：${JSON.stringify(f.value)}　[${f.source}]`)
  return L.join('\n')
}
