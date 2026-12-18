# 配置文件与参数说明

## 1. 配置来源与优先级

```
默认值  ←  插件行配置（cordis.patch.yml 的 insight-agent 行 config）  ←  用户设置文件（<dataDir>/config/settings.json）
```

- 插件行配置：在 profile 的 `cordis.patch.yml` 中覆盖 `insight-agent` 行（用户层优先于 bundle patch）。修改后 DSH 会重启该插件。
- 用户设置文件：通过插件设置界面（或 `insight_config` 工具）保存，立即生效；不会被 DSH 升级覆盖。
- 环境变量：`DSH_INSIGHT_DATA_DIR` 覆盖数据目录（测试用）。

> 本插件不导出 schemastery `Config`（保持零 DSH 运行时依赖），行配置由插件自身做默认值补全与范围校验。

## 2. 参数

| 参数 | 类型 | 默认值 | 范围 | 说明 |
|---|---|---|---|---|
| `skillRoots` | string[] | `["D:\\dsh-plugin"]`（Linux：`~/dsh-plugin`） | — | 本地 Skill 根目录，可多个 |
| `dataDir` | string | `D:\dsh-insight-data`（Linux：`~/dsh-insight-data`） | — | 插件数据目录（Case、证据、报告、缓存） |
| `maxParallelAgents` | number | 3 | 1–8 | 最大并行子 Agent 数；实际并发不超过宿主 `maxActiveSubagents` |
| `maxHeavyScripts` | number | 2 | 1–4 | 重型解析任务并行上限；作用于同一份输入的重型任务始终串行 |
| `maxAutoRounds` | number | 5 | 1–20 | 单次调用的最大自动诊断轮数（单个 Case 总上限为其 3 倍） |
| `maxSkillsPerRound` | number | 4 | 1–8 | 单轮最多选择的 Skill 数 |
| `maxAskItems` | number | 3 | 1–5 | 每轮最多向用户索要的数据项数 |
| `taskTimeoutMs` | number | 1200000 | 30000–7200000 | 单个子 Agent 任务超时（毫秒） |
| `toolTimeoutMs` | number | 3600000 | 60000–14400000 | `insight_analyze` 工具调用超时（毫秒） |
| `maxRetries` | number | 1 | 0–5 | 子 Agent 任务最大重试次数 |
| `llmMaxRetries` | number | 2 | 0–5 | 主控决策调用（意图 / 路由 / 复核）最大重试次数 |
| `llmTimeoutMs` | number | 600000 | — | 主控决策单次模型请求超时（毫秒） |
| `rateLimitBackoffMs` | number | 3000 | 0–120000 | 触发限流时的基础退避（毫秒） |
| `pythonPath` | string | `""` | — | Python 解释器路径；留空自动探测（`python`、`python3`、`py`） |
| `reportFormats` | string[] | `["markdown","html","json"]` | — | 报告输出格式 |
| `enableReview` | boolean | true | — | 子 Agent 结论矛盾时是否启动结果复核 Agent |
| `autoHtmlReport` | boolean | true | — | 是否自动生成 HTML 报告 |
| `logLevel` | string | `info` | debug/info/warn/error | 日志级别 |
| `historyKeep` | number | 50 | ≥0 | 清理历史时保留的已结束 Case 数（0 表示不按数量） |
| `historyMaxAgeDays` | number | 0 | ≥0 | 清理历史时的保留天数（0 表示不按天数） |
| `autoRefreshSkills` | boolean | true | — | 路由前自动检查 Skill 目录变化 |
| `registerSkillsWithHost` | boolean | true | — | 把扫描到的 Skill 注册为 DSH 原生 Skill 提供方 |
| `routerModel` | {provider, model} | `{}` | — | 主控决策使用的模型；留空跟随会话当前模型 |
| `subagentModel` | {provider, model} | `{}` | — | 子 Agent 使用的模型；留空继承主 Agent |

## 3. 行配置示例

```yaml
# profile 的 cordis.patch.yml
- id: insight-agent
  name: 'dsh-plugin-insight-agent'
  config:
    skillRoots:
      - 'D:\dsh-plugin'
      - 'E:\team-skills'
    dataDir: 'D:\dsh-insight-data'
    maxParallelAgents: 4
    maxAutoRounds: 6
    taskTimeoutMs: 1800000
    pythonPath: 'C:\Python312\python.exe'
```

## 4. 数据目录结构

```
<dataDir>/
├── config/settings.json          用户设置
├── config/skills-state.json      Skill 启用/禁用
├── registry/skill_inventory.json 真实 Skill 清单
├── registry/skill_inventory.md
└── cases/CASE-YYYYMMDD-NNNN/     每个诊断任务一个独立目录（见 docs/ARCHITECTURE.md）
```

## 5. 宿主侧相关设置

- DSH “Plugins → Subagent” 页：`maxActiveSubagents`（默认 8）与 `maxDepth`（默认 1）决定宿主允许的并发与深度；插件并发不会超过它。
- 会话权限预设：子 Agent 继承沙箱模式，审批固定为 `never`。建议使用 `danger-full-access` 或 `workspace-write`。
- 子 Agent 模型路由：`subagentModelSelection`（DSH 设置）控制允许的子 Agent 模型路由。
