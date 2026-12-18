// 把插件扫描到的 Skill 注册为 DSH 原生 Skill 提供方，使主 Agent 与子 Agent 都能用原生 `skill` 工具加载。
// 优先级：rank 900（最低）。同名 Skill 由 DSH 官方文件系统提供方（project-dsh/custom/bundled/user）优先，
// 本提供方只补齐官方提供方没有覆盖到的根目录（例如用户配置的 D:\dsh-plugin）。
import { truncate } from './util.js'

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PROVIDER_NAME = 'insight-agent'
const RANK = 900

function invocationOf(entry) {
  const fm = entry.declared?.frontmatter ?? {}
  return {
    modelInvocable: fm['disable-model-invocation'] !== true,
    userInvocable: fm['user-invocable'] !== false,
  }
}

export function registerInsightSkillProvider({ ctx, registry, logger = console }) {
  const skills = ctx.get('skills')
  if (!skills?.registerProvider) {
    logger.warn?.('[insight] 当前 DSH 未提供 skills 服务，跳过原生 Skill 注册（插件自身索引仍可用）')
    return { dispose: () => {}, invalidate: () => {} }
  }
  let control
  const dispose = skills.registerProvider(c => {
    control = c
    return {
      name: PROVIDER_NAME,
      async list() {
        const candidates = []
        for (const entry of registry.routable()) {
          const description = entry.declared?.description
          if (!SKILL_NAME.test(entry.name) || !description) continue
          candidates.push({
            name: entry.name,
            description,
            ...(entry.declared?.whenToUse ? { whenToUse: entry.declared.whenToUse } : {}),
            invocation: invocationOf(entry),
            source: 'custom',
            provider: PROVIDER_NAME,
            rank: RANK,
            locator: { dir: entry.dir, skillFile: entry.skillFile },
            resourceBase: { kind: 'directory', path: entry.dir },
            path: entry.skillFile,
          })
        }
        return { candidates, complete: true }
      },
      async get(candidate) {
        const entry = registry.get(candidate.name)
        if (!entry) return undefined
        const instructions = await registry.getInstructions(candidate.name)
        if (!instructions) return undefined
        return {
          name: entry.name,
          description: entry.declared.description,
          ...(entry.declared?.whenToUse ? { whenToUse: entry.declared.whenToUse } : {}),
          invocation: invocationOf(entry),
          source: 'custom',
          provider: PROVIDER_NAME,
          content: instructions.content,
          resourceBase: { kind: 'directory', path: entry.dir },
          path: entry.skillFile,
        }
      },
    }
  })
  const invalidate = () => {
    try {
      control?.invalidate?.()
    } catch (error) {
      logger.debug?.(`[insight] Skill 目录缓存失效失败: ${truncate(error.message, 200)}`)
    }
  }
  registry.onChange = invalidate
  return { dispose, invalidate }
}
