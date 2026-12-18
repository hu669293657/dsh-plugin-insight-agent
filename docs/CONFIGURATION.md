# 配置文件与参数说明（1.1.0）

## 1. 配置来源与优先级

- **Skill 来源**：固定为插件包内的 `skills/`（7 个内置 Skill），没有配置项，也不扫描用户本地 Skill 目录。
- **普通参数**：默认值 ← 插件行配置（profile 的 `cordis.patch.yml` 中 `insight-agent` 行 `config`）← 用户设置文件（`<dataDir>/config/settings.json`，由插件设置页或 `insight_config` 保存）。
- **数据目录**：`DSH_INSIGHT_DATA_DIR` 环境变量（测试/临时覆盖）→ 插件行 `config.dataDir` → 默认 `~/dsh-insight-data`。设置文件里的 `dataDir` 不生效；在插件设置页可以看到实际路径。
- 旧版本的 `skillRoots`、`autoRefreshSkills` 已移除：旧 Profile 行配置或旧 `settings.json` 中的同名键会被忽略，`insight_config(update)` 传入它们会返回「未知配置项」。

> 本插件不导出 schemastery `Config`，保持零 DSH 运行时依赖；行配置由插件自身做默认值补全与范围校验。

## 2. 参数

| 参数 | 类型 | 默认值 | 范围 | 说明 |
|---|---|---|---|---|
| `dataDir` | string | `<用户主目录>/dsh-insight-data`（Windows 如 `C:\Users\<你>\dsh-insight-data`；Linux `~/dsh-insight-data`） | — | 插件数据目录（Case、证据、报告、Skill 索引）；仅通过行配置或环境变量修改 |
| `maxParallelAgents` | number | 3 | 1–8 | 最大并行子 Agent 数；实际并发不超过宿主 `maxActiveSubagents` |
| `maxHeavyScripts` | number | 2 | 1–4 | 重型解析任务并行上限；同一份输入的重型任务始终串行 |
| `maxAutoRounds` | number | 5 | 1–20 | 单次调用的最大自动诊断轮数（单个 Case 总上限为其 3 倍） |
| `maxSkillsPerRound` | number | 4 | 1–8 | 单轮最多选择的 Skill 数 |
| `maxAskItems` | number | 3 | 1–5 | 每轮最多向用户索要的数据项数 |
| `taskTimeoutMs` | number | 1200000 | 30000–7200000 | 单个子 Agent 任务超时（毫秒） |
| `toolTimeoutMs` | number | 3600000 | 60000–14400000 | `insight_analyze` 工具调用超时（毫秒） |
| `maxRetries` | number | 1 | 0–5 | 子 Agent 任务最大重试次数 |
| `llmMaxRetries` | number | 2 | 0–5 | 主控决策调用（意图 / 路由 / 复核）最大重试次数 |
| `llmTimeoutMs` | number | 600000 | 10000–1800000 | 主控决策单次模型请求超时（毫秒） |
| `rateLimitBackoffMs` | number | 3000 | 0–120000 | 触发限流时的基础退避（毫秒） |
| `pythonPath` | string | `""` | — | Python 解释器路径；留空自动探测（`python`、`python3`、`py`） |
| `reportFormats` | string[] | `["markdown","html","json"]` | — | 报告输出格式 |
| `enableReview` | boolean | true | — | 子 Agent 结论矛盾时是否启动结果复核 Agent |
| `autoHtmlReport` | boolean | true | — | 是否自动生成 HTML 报告 |
| `logLevel` | string | `info` | debug / info / warn / error | 日志级别 |
| `historyKeep` | number | 50 | ≥0 | 清理历史时保留的已结束 Case 数（0 表示不按数量） |
| `historyMaxAgeDays` | number | 0 | ≥0 | 清理历史时的保留天数（0 表示不按天数） |
| `registerSkillsWithHost` | boolean | true | — | 把插件内置 Skill 注册为 DSH 原生 Skill 提供方 |
| `routerModel` | {provider, model} | `{}` | — | 主控决策使用的模型；留空跟随会话当前模型 |
| `subagentModel` | {provider, model} | `{}` | — | 子 Agent 使用的模型；留空继承主 Agent |

已移除的参数：`skillRoots`（本地 Skill 根目录）与 `autoRefreshSkills`（路由前重扫本地目录）。

## 3. 行配置示例

```yaml
# profile 的 cordis.patch.yml 中覆盖 insight-agent 行
- id: insight-agent
  name: 'dsh-plugin-insight-agent'
  config:
    dataDir: 'E:\my-insight-data'
    maxParallelAgents: 4
    maxAutoRounds: 6
    taskTimeoutMs: 1800000
    pythonPath: 'C:\Python312\python.exe'
```

修改插件行配置后需重载 DSH（或按界面提示重启）。普通设置项推荐在「智析 → 插件设置」或通过 `insight_config(action:"update", patch:{...})` 修改。

## 4. 内置 Skill

- 唯一来源：`<插件安装目录>/skills/`，共 7 个：`ascend-dump-analyzer`、`cluster-analysis`、`cluster-compare`、`cpu-host-performance`、`ibmc-analyzer`、`issue-analyzer`、`prof-compare`。
- 启动时读取这些随包文件的 SKILL.md 与文件清单并建立索引；路由前、定时器或文件变化时都不会重新扫描用户目录。
- `insight_skills(action:"refresh")` / 工作台「重新加载内置 Skill」会重新索引同一个内置目录。对通过 GitHub / TGZ 安装的只读运行包，重新加载通常没有差异。
- 启用/禁用状态保存在 `<dataDir>/config/skills-state.json`；按 Skill 名称保存，升级插件后仍生效（若新版本删除了该 Skill，该状态会被忽略）。
- 想新增/替换内置 Skill 的用户需更新插件版本，维护者流程见 [ADDING_SKILLS.md](ADDING_SKILLS.md)。

## 5. 数据目录结构

```text
<dataDir>/
├── config/settings.json            用户设置（UI 或 insight_config 保存）
├── config/skills-state.json        内置 Skill 的启用/禁用状态
├── registry/skill_inventory.json   内置 Skill 索引
├── registry/skill_inventory.md
└── cases/CASE-YYYYMMDD-NNNN/       每个诊断任务一个独立目录
```

## 6. 宿主侧相关设置

- DSH「Plugins → Subagent」页：`maxActiveSubagents`（默认 8）与 `maxDepth`（默认 1）决定宿主允许的并发与深度；插件并发不会超过它。
- 会话权限预设：子 Agent 继承沙箱模式，审批固定为 `never`。建议使用 `danger-full-access` 或 `workspace-write`。
- 子 Agent 模型路由：`subagentModelSelection`（DSH 设置）控制允许的子 Agent 模型路由。
