// 智析 · Insight Agent —— DSH 原生插件入口（Host 侧）。
// 插件能力：
//   1. 插件内置 Skill 的索引（lib/registry.js，来源仅为随包 skills/），并注册为 DSH 原生 Skill 提供方；
//   2. 主控 Agent 工具（lib/tools.js）：意图理解、动态 Skill 路由、诊断计划、真实子 Agent 调度、
//      证据链、缺失数据追问、多轮续诊、报告生成；
//   3. Web UI 数据通道（lib/api.js，RPC '/insight'）。
import { SettingsManager } from './lib/config.js'
import { SkillRegistry } from './lib/registry.js'
import { InsightEngine } from './lib/engine.js'
import { registerInsightSkillProvider } from './lib/skills-provider.js'
import { registerTools } from './lib/tools.js'
import { registerApi } from './lib/api.js'
import { createLogger } from './lib/util.js'
import { BUNDLED_SKILLS_DIR } from './lib/bundled-skills.js'

export const name = 'insight-agent'
export const inject = ['tools', 'systemPrompt']
// 说明：本插件不导出 `Config`（schemastery），以保持零 DSH 运行时依赖；
//       行配置由 lib/config.js 的 SettingsManager 做默认值补全、范围校验与用户设置合并。

function buildGuidance(hint) {
  const lines = [
    '智析 · Insight Agent（智能分析诊断）已启用。',
    '- 用户描述需要诊断/分析的问题，或提供日志/文件/目录要求分析，或对已有诊断补充信息（“继续分析”“补充日志在…”“排除…方向”“无法提供…”“先跳过”“换一个方向”“查看证据”“生成报告”）时，调用 insight_analyze：message 传用户原话，data_paths 传路径。',
    '- 工具会自动识别数据、选择 Skill、调度真实子 Agent、汇总证据并生成报告；不要自行猜测 Skill 名称或手动安排子 Agent。',
    '- 返回 waiting_for_data 时，按 ask_user_question 字段向用户提问（每轮 1~3 项）；用户回复后再次调用 insight_analyze 继续同一诊断，无需用户重述问题。',
    '- 返回 concluded 时，说明结论、证据编号、解决措施与验证方法，并给出报告路径。',
    '- insight_status / insight_case / insight_skills / insight_config 用于查看进度、证据、子 Agent 结果、报告、Skill 与设置。',
    '- 普通的非诊断对话不要调用这些工具。',
  ]
  if (hint) lines.push(`- 当前会话有进行中的诊断任务 ${hint.caseId}（${hint.status}）；用户补充信息时默认继续它。`)
  return lines.join('\n')
}

export async function apply(ctx, config) {
  const logger = createLogger(config.logLevel)
  const settings = new SettingsManager({ rowConfig: config, logger })
  await settings.init()
  const registry = new SkillRegistry({
    bundledDir: BUNDLED_SKILLS_DIR,
    dataDir: settings.dataDir,
    logger,
  })
  await registry.init()
  const engine = new InsightEngine({ ctx, settings, logger, registry })
  await engine.init()

  ctx.effect(() => engine.subagents.install(), 'insight-agent: subagent tool guard')
  if (settings.registerSkillsWithHost) {
    ctx.effect(() => {
      const provider = registerInsightSkillProvider({ ctx, registry, logger })
      return () => provider.dispose()
    }, 'insight-agent: native skill provider')
  }
  ctx.effect(() => registerTools({ ctx, engine, settings, logger }), 'insight-agent: tools')
  ctx.effect(() => registerApi({ ctx, engine, settings, registry, logger }), 'insight-agent: rpc channel')
  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: 'insight-agent',
        order: ctx.systemPrompt.getSectionOrder('TOOLS_SDK'),
        text: assemble => buildGuidance(assemble?.session ? engine.sessionHint(assemble.session.id) : undefined),
      }),
    'insight-agent: system prompt section',
  )

  const summary = registry.summary()
  logger.info(
    `[insight] 智析 · Insight Agent 已启动：内置 Skill ${summary.ok}/${summary.total}（随插件打包，运行时来源 ${BUNDLED_SKILLS_DIR}），数据目录 ${settings.dataDir}，最大并行 ${settings.maxParallelAgents}`,
  )
  if (summary.scanErrors.length) logger.warn?.(`[insight] 内置 Skill 索引告警：${summary.scanErrors.map(e => e.error).join('；')}`)
}
