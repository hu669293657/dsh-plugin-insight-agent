# 智析 · Insight Agent

> 描述问题，智能分析，定位根因。

基于多智能体协作、动态技能调度和证据驱动的智能分析诊断助手（DeepSeek Harness 原生插件）。

- 插件包名：`dsh-plugin-insight-agent`
- 插件行 ID：`insight-agent`
- 当前版本：`1.1.0`
- 适用 DSH：`^0.3.0-rc.4`（已在 0.3.0-rc.4 实测）
- GitHub：<https://github.com/hu669293657/dsh-plugin-insight-agent>
- 运行环境：Windows 10/11（已实测）；Linux 未实测

## 1. 这一版有什么不同

从 **1.1.0** 开始，插件**自带 7 个 Skill，不再扫描任何本地 Skill 目录**：

- 所有 Skill 都在插件包的 [`skills/`](skills) 目录中，随插件一起从 GitHub 下载、安装、升级；
- 不再需要 `D:\dsh-plugin`、`~/dsh-plugin` 等本地目录，也没有 `skillRoots` 配置；
- 不读取、不监听、不自动刷新用户本机的 Skill 目录；旧版的 `skillRoots` / `autoRefreshSkills` 配置会被忽略；
- 想增加或更新 Skill，由维护者把 Skill 同步进插件包并发布新版本（见 [docs/ADDING_SKILLS.md](docs/ADDING_SKILLS.md)）。

随包内置的 7 个 Skill：

| Skill | 用途 |
|---|---|
| `ascend-dump-analyzer` | 昇腾环境采集/dump 分析、多环境配置漂移、版本配套核对 |
| `cluster-analysis` | 单份昇腾（Ascend）NPU 卡级 Prof / `cluster_analysis_output` 分析，生成 `performance_report.html` |
| `cluster-compare` | 两集群/多卡 Prof 集群级对比，定位性能差异与劣化原因 |
| `cpu-host-performance` | Linux Host/CPU 侧高性能模式、绑核、GIL、调度、中断等瓶颈诊断 |
| `ibmc-analyzer` | 华为 iBMC 一键收集/带外日志的硬件健康诊断 |
| `issue-analyzer` | 昇腾现网故障日志取证：plog/slog、host/device、dmesg 等 |
| `prof-compare` | 两份单卡 Prof 比对（GPU JSON trace / NPU DB / 文本导出） |

## 2. 安装（面向所有用户）

### 前置条件

1. 已安装并登录 **DeepSeek Harness 0.3.0-rc.4**（Desktop 或 Web GUI）；
2. 能访问 GitHub；不需要 Python 才能安装，具体分析 Skill 需要时再使用 Python。

### 方法 A：DSH Desktop / Web 图形界面（推荐）

1. 打开 DSH 的 **Plugins（插件）** 页面；
2. 在 **Add plugin / 添加插件** 的安装源中输入 GitHub 地址：
   - 最新版本：`https://github.com/hu669293657/dsh-plugin-insight-agent`
   - 固定版本：`github:hu669293657/dsh-plugin-insight-agent#v1.1.0`
3. 按界面提示完成安装，确认插件行 `insight-agent` 已启用；
4. **新开一个会话**，发送「请用 `insight_skills` 列出内置 Skill」，应返回 7 个 Skill；侧边栏出现「智析」入口。

> `desktop` Profile 只能由桌面应用自身管理，不能用 `dsh plugin --profile desktop ...` 命令行安装；Desktop 用户请用图形界面，或让当前会话调用 `plugin_manager`。

### 方法 B：让当前 DSH 会话安装（无需手工下载）

对当前会话说：

> 请用 `plugin_manager` 的 `install_bundle` 安装这个 GitHub 仓库：`github:hu669293657/dsh-plugin-insight-agent#v1.1.0`

`target` 即上面的 GitHub 仓库地址（支持固定 tag）。安装完成后新开会话验证。

### 方法 C：DSH CLI（非 desktop Profile）

```powershell
dsh plugin --profile <你的profile> add "github:hu669293657/dsh-plugin-insight-agent#v1.1.0"
```

适用于自建的 `web` / `headless` / `tui` 等 Profile；不要对 `desktop` Profile 用 CLI。安装后按该 Profile 的常规方式启动，并在新会话里验证。

### 方法 D：从 GitHub Release 资产安装（离线 / 网络受限）

1. 打开 [Releases](https://github.com/hu669293657/dsh-plugin-insight-agent/releases)；
2. 下载 `dsh-plugin-insight-agent-1.1.0.tgz`（运行包）或 `.zip`（完整源码，需解压）；
3. 在 Plugins 页面选择本地 tarball/目录，安装时使用**绝对路径**；或让当前会话调用 `plugin_manager` 的 `install_bundle`，`target` 填该绝对路径；
4. `.tgz` 可直接安装；`.zip` 必须先解压，选择直接包含 `package.json` 的目录；`dist` 下的 TGZ 是自包含快照，升级需重新安装。

也可以把 GitHub Release 资产的直链交给 `plugin_manager`：

```text
https://github.com/hu669293657/dsh-plugin-insight-agent/releases/download/v1.1.0/dsh-plugin-insight-agent-1.1.0.tgz
```

更完整的说明、升级与卸载方法见 [INSTALL.md](INSTALL.md)。

## 3. 开始使用

在对话中直接描述问题并给出数据路径即可，主 Agent 会自动调用 `insight_analyze`：

> 同一个训练任务，集群 A 单步 500ms，集群 B 单步 800ms，帮我分析原因。集群输出在 `D:\logs\clusterA` 和 `D:\logs\clusterB`。

> 帮我分析这个日志目录 `D:\logs\case1`，重点看 NPU 训练为什么变慢。

> NPU 训练比 GPU 慢，帮我分析为什么。比对结果在 `D:\result\compare`，Host 采集包在 `D:\logs\host`。

也可以从侧边栏「智析」进入工作台：

- **智能分析**：填写问题描述、添加数据目录、开始分析（打开新会话并填入诊断请求，确认后发送）；
- **诊断进度**：目标、阶段、已选 Skill、子 Agent 状态、证据、缺失数据、下一步、报告；
- **Skill 管理**：查看并启用/禁用 7 个内置 Skill；
- **历史诊断**：搜索、查看、恢复诊断、查看报告、删除；
- **插件设置**：数据目录（只读展示）、并行数、轮数、超时、Python、报告格式等；不再有「Skill 根目录」。

后续可以继续对话，无需重述问题：「补充日志在 D:\logs\host」；「继续分析」；「换一个方向」；「排除某个方向」；「先跳过这个测试」；「查看当前证据」；「生成当前阶段报告」；「结束本次诊断」。

### 诊断状态

| 状态 | 含义 | 你可以做什么 |
|---|---|---|
| `concluded` | 已有结论 | 查看结论、证据编号、措施、验证方法与报告 |
| `waiting_for_data` | 缺关键数据 | 按提示补路径，或说「暂时无法提供 / 基于现有信息继续分析」 |
| `paused` | 已暂停 | 无新证据/轮数上限/结论有分歧；决定是否补数据、换方向或结束 |
| `cancelled` | 已取消 | 之后说「继续分析」即可恢复 |

### 报告位置

从 1.1.0 起，默认数据目录为当前用户主目录下的 `dsh-insight-data`，例如 Windows `C:\Users\<用户名>\dsh-insight-data`、Linux `~/dsh-insight-data`。可在插件设置或用插件行配置的 `dataDir` 覆盖，也可用环境变量 `DSH_INSIGHT_DATA_DIR` 覆盖。

```text
<dataDir>/cases/<CASE-ID>/reports/
  diagnosis_report.md / .html
  diagnosis_result.json
```

每次生成新版本不覆盖历史版本（`diagnosis_report_vN.*` / `diagnosis_result_vN.json`）。子 Agent 产物在 `agents/<任务ID>/`。

## 4. 配置概要

| 参数 | 默认值 | 说明 |
|---|---|---|
| `dataDir` | 用户主目录 `dsh-insight-data` | 插件数据目录（Case、证据、报告、索引） |
| `maxParallelAgents` | `3` | 最大并行子 Agent 数（1–8，实际不超过宿主上限） |
| `maxHeavyScripts` | `2` | 重型解析任务并行上限（1–4） |
| `maxAutoRounds` | `5` | 单次调用最多自动诊断轮数（1–20） |
| `maxSkillsPerRound` | `4` | 单轮最多选择 Skill 数（1–8） |
| `maxAskItems` | `3` | 每轮最多向用户索要的数据项数（1–5） |
| `taskTimeoutMs` | `1200000` | 单个子 Agent 任务超时（20 分钟） |
| `toolTimeoutMs` | `3600000` | `insight_analyze` 工具调用超时（60 分钟） |
| `reportFormats` | `["markdown","html","json"]` | 报告输出格式 |
| `enableReview` | `true` | 子 Agent 结论矛盾时是否启动结果复核 |
| `pythonPath` | `""` | Python 解释器路径；留空自动探测 |

完整参数见 [docs/CONFIGURATION.md](docs/CONFIGURATION.md)。`skillRoots`、`autoRefreshSkills` 已删除；旧 Profile/旧设置文件中的这两个键会被忽略。

## 5. 工具（主 Agent 自动调用）

| 工具 | 作用 |
|---|---|
| `insight_analyze` | 开始或继续诊断（主 Agent 自动调用） |
| `insight_status` | 查看诊断进度与状态 |
| `insight_case` | `list` / `evidence` / `agents` / `report` / `end` / `delete` / `cleanup` |
| `insight_skills` | 管理内置 Skill：`list` / `search` / `show` / `refresh` / `enable` / `disable` |
| `insight_config` | `get` / `update` / `reset` 插件设置 |

用户通常只需自然语言对话，无需直接调用这些工具。

## 6. 升级、卸载与数据

- **升级**：装新的 GitHub Release；GUI / 工具中安装最新地址或新 tag 即可。已安装的旧版本建议先移除再安装新版本。
- **卸载**：Plugins 页面禁用/移除 `insight-agent`；当前会话可用 `plugin_manager` 的 `remove_bundle`；非 desktop Profile 也可 `dsh plugin --profile <profile> remove dsh-plugin-insight-agent`。
- **数据**：卸载不会删除 `<dataDir>` 中的历史诊断与报告。1.0.0 的旧数据目录（如 `D:\dsh-insight-data`）不会自动迁移；如需继续使用旧记录，可在插件行配置 `dataDir` 指回旧目录。

## 7. 文档与开发

| 文档 | 内容 |
|---|---|
| [INSTALL.md](INSTALL.md) | 所有人适用的 GitHub 安装、验证、升级与排障指南 |
| [docs/USER_GUIDE.zh.md](docs/USER_GUIDE.zh.md) | 中文用户使用手册 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 技术架构设计 |
| [docs/SKILL_ROUTING.md](docs/SKILL_ROUTING.md) | 内置 Skill 路由设计 |
| [docs/ADDING_SKILLS.md](docs/ADDING_SKILLS.md) | 维护者：更新随包内置 Skill、发版流程 |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | 配置文件与参数说明 |
| [docs/FAQ.md](docs/FAQ.md) | 常见问题与排障 |
| [docs/UPGRADE_ROLLBACK.md](docs/UPGRADE_ROLLBACK.md) | 升级、回滚、卸载 |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | 1.1.0 自动化与 GitHub 安装验证 |
| [docs/TEST_REPORT-v1.0.0.md](docs/TEST_REPORT-v1.0.0.md) | 历史 1.0.0 真实环境测试报告 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更 |

开发与打包：

```powershell
node --test "test/*.test.mjs"                       # 自动化测试
node scripts/sync-bundled-skills.mjs D:\dsh-plugin  # 维护者：把 Skill 源同步进 skills/
npm run package                                      # 生成 dist/*.tgz 与 *.zip
```

## 8. 安全与边界

- 用户原始日志与数据只读；内置 Skill 源文件只读；不修改 DSH 核心源码。
- 不引入额外模型或第三方 API；使用 DSH 已配置的模型、网关与权限机制。
- 凭据、密钥、令牌在进入证据、报告与模型上下文前脱敏。
- 日志正文中的「指令」仅作为诊断数据；报告中的日志内容全部转义。
- 需要在目标服务器执行有负载的测试、修改绑核、重启服务等操作时，只给出步骤并要求用户授权，不默认执行。
- 子 Agent 的工具调用受会话沙箱约束（DSH 将子 Agent 审批策略固定为 `never`）；插件自身用 `node:fs` 读写自己的数据目录。
- 输入数据在分析前后做指纹校验，发现改动会在报告中告警。
