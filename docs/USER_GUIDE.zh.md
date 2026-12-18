# 智析 · Insight Agent —— 用户使用手册（1.1.0）

## 1. 它能帮你做什么

你只需要描述问题，或者把日志、文件、目录交给它。插件自带 7 个昇腾 / 性能诊断 Skill，会自动判断该用哪些、安排子 Agent 并行分析、汇总证据，并在缺数据时告诉你最少需要补什么。

你不需要：知道有哪些 Skill、手动选择 Skill、配置 Skill 根目录、准备本地 Skill 文件、手动安排子 Agent、补充日志后重述问题。

> 1.1.0 起，插件不再扫描本机 Skill 目录；所有 Skill 随插件包发布，安装插件即安装 Skill。安装与升级见仓库根目录的 `INSTALL.md`。

## 2. 开始诊断

在对话里直接说，例如：

> 同一个训练任务，两个集群性能不一致，集群 A 单步 500ms，集群 B 单步 800ms。集群输出在 D:\logs\clusterA 和 D:\logs\clusterB。

> NPU 训练比 GPU 慢，帮我分析为什么。比对结果在 D:\result\compare，Host 采集包在 D:\logs\host。

> 帮我分析这个日志目录 D:\logs\case1。

也可以从侧边栏的「智析」图标进入工作台，在「智能分析」页填写问题描述、添加数据目录后点「开始分析」（会打开一个新会话并填入诊断请求，确认后发送）。

## 3. 诊断过程中

插件会返回以下几种状态：

| 状态 | 含义 | 你需要做什么 |
|---|---|---|
| `concluded` 已得出结论 | 证据足以回答问题 | 查看结论、证据编号、解决措施、验证方法与报告 |
| `waiting_for_data` 等待补充数据 | 缺关键数据 | 按提示提供文件/目录，或选择「告诉我如何采集」「只能提供部分」「暂时无法提供」「继续基于现有信息分析」 |
| `paused` 已暂停 | 没有新证据可挖 / 达到轮次上限 / 结论有分歧 | 决定是否补充数据、调整方向或结束 |
| `cancelled` 已取消 | 你中止了本轮 | 之后说「继续分析」即可恢复 |

### 补充数据

直接回复路径即可，插件会自动识别并继续原来的诊断：

> 新的日志在 D:\logs\host

> 驱动版本不一样，另外两台机器用的是不同的 CANN 版本。

### 你可以随时说的话

- 继续分析
- 补充日志在 …
- 换一个方向分析
- 排除某个方向 / 不要用某个 Skill
- 先跳过这个测试
- 重新分析某个模块
- 查看当前证据
- 查看各个子 Agent 结果
- 生成当前阶段报告
- 结束本次诊断
- 开始新的诊断

如果同一会话有多个进行中的诊断，插件会请你指定继续哪一个。

## 4. 读懂结果

- **结论分级**：已确认（有文件/工具直接证据）、高可能、待验证、已排除、无法判断。插件不会把「算子耗时长」「通信等待长」「BMC 告警」「CPU 锁等待」直接当作根因。
- **证据编号**：E001、E002… 每条证据标明来源类型（文件/日志直接证据、工具计算结果、用户陈述、Agent 推断）、可信度、来源文件与位置。HTML 报告中可点击跳转。
- **子 Agent**：每个子 Agent 有独立的任务 ID、Agent ID、Skill、状态、用时与产出文件。
- **报告**：Markdown、HTML（离线单文件，支持深浅色、折叠、表格筛选、时间线）、JSON；每次生成新版本，不覆盖旧版本。

## 5. 工作台

| 页签 | 用途 |
|---|---|
| 智能分析 | 填写问题、添加数据目录、开始分析；查看最近诊断 |
| 诊断进度 | 当前目标、阶段、已选 Skill、子 Agent 卡片（状态、正在执行的工具、发现、局限、产出）、缺失数据、关键证据、下一步、报告 |
| Skill 管理 | 搜索、查看功能与输入要求、启用/禁用 7 个内置 Skill、重新加载内置 Skill；显示来源与内置目录 |
| 历史诊断 | 搜索、查看、恢复诊断、查看报告、删除 |
| 插件设置 | 数据目录展示、并行数、轮数、超时、Python、报告格式等；不再有 Skill 根目录 |

会话右侧的「智析」标签页显示当前会话的诊断进度。

### 内置 Skill

随包内置 7 个，无需任何本地配置：

`ascend-dump-analyzer`、`cluster-analysis`、`cluster-compare`、`cpu-host-performance`、`ibmc-analyzer`、`issue-analyzer`、`prof-compare`。

插件不会读取或扫描你电脑上的 Skill 目录。若你想新增 Skill，需要由维护者将 Skill 同步进插件并发布新版本；参见仓库的 `docs/ADDING_SKILLS.md`。

## 6. 常用命令（对话中）

| 工具 | 作用 |
|---|---|
| `insight_analyze` | 开始或继续诊断（主 Agent 自动调用） |
| `insight_status` | 查看诊断进度 |
| `insight_case` | list / evidence / agents / report / end / delete / cleanup |
| `insight_skills` | list / search / show / refresh / enable / disable（操作对象均为内置 Skill） |
| `insight_config` | get / update / reset |

## 7. 数据与报告位置

从 1.1.0 起，默认数据目录是当前用户主目录下的 `dsh-insight-data`：

- Windows: `C:\Users\<你的用户名>\dsh-insight-data`
- Linux: `~/dsh-insight-data`

可以在 profile 的 `cordis.patch.yml` 中为 `insight-agent` 行配置 `dataDir`，或用环境变量 `DSH_INSIGHT_DATA_DIR` 覆盖。设置页可查看实际数据目录与设置文件路径。

```text
<dataDir>/cases/<CASE-ID>/reports/
  diagnosis_report.md / .html
  diagnosis_result.json
```

每次生成新版本不覆盖旧版本；子 Agent 产物在 `agents/<任务ID>/`。

> 从 1.0.0 升级：旧的 `D:\dsh-insight-data` 等目录不会被删除，但也不会自动迁移。如需继续使用旧 Case，请在插件行配置 `dataDir` 指回旧目录。旧配置项 `skillRoots`、`autoRefreshSkills` 会被忽略。

## 8. 注意事项

- 原始日志与数据只读；插件不会修改内置 Skill 源文件，不会上传数据；模型调用走 DSH 已配置的网关。
- 需要在目标服务器执行压力测试、修改绑核、重启服务等操作时，插件只给步骤并要求你授权，不会默认执行。
- 采集指导会说明在哪台机器、容器内还是容器外、是否需要 root、预期产物与成功判据；涉及敏感信息请先脱敏。
- 建议在 `danger-full-access` 或 `workspace-write` 权限预设下使用；子 Agent 的审批策略固定为 `never`。
- 大型 Profiling / 日志只会被登记路径与摘要，不会被整体读入内存或复制。
