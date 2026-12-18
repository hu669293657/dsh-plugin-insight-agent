# 智析 · Insight Agent

> 描述问题，智能分析，定位根因。

基于多智能体协作、动态技能调度和证据驱动的智能分析诊断助手（DeepSeek Harness 原生插件）。

- 插件包名：`dsh-plugin-insight-agent`
- 插件 ID：`insight-agent`
- 版本：`1.0.0`
- 适用 DSH：`^0.3.0-rc.4`（已在 0.3.0-rc.4 实测）
- 运行环境：Windows 10/11（已实测）；Linux 可迁移（路径默认值按平台区分，未在 Linux 实测）

## 它做什么

用户只需用自然语言描述问题，或提供日志、文件、目录，插件会自动：

1. 理解诉求、识别问题领域与场景；
2. 只读识别用户提供的数据（日志、Profiling、集群输出、BMC、Host 快照、Dump 等）；
3. 自动发现本地 Skill（默认 `D:\dsh-plugin`，可配置多个根目录），建立索引；
4. 动态选择 0~N 个 Skill，给出适配程度（high / medium / low）与可验证的选择理由；
5. 制定诊断计划（并行 / 依赖），调度**真实的 DSH 子 Agent**并行分析；
6. 汇总结构化结果，管理证据链（E001…），识别矛盾并可启动结果复核；
7. 多轮动态诊断：证据否定原方向时自动转向；缺少关键数据时按最小必要原则向用户提问；
8. 用户补充数据或事实后，自动续诊同一任务，无需重述问题；
9. 输出 Markdown / 单文件离线 HTML / JSON 诊断报告（版本化，不覆盖历史版本）。

## 快速开始

### 安装（独立 Profile，推荐）

```powershell
# 1) 创建测试 Profile（基于 headless 模板）
$exe = 'C:\Users\<user>\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe'
$bin = 'C:\Users\<user>\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js'
$env:ELECTRON_RUN_AS_NODE = '1'
& $exe $bin --profile insight-test --from-default-profile headless -h

# 2) 通过官方插件管理机制安装本地 bundle（pnpm 链接，不复制）
& $exe $bin plugin --profile insight-test add D:\dsh-plugin-insight-agent
```

在 Desktop / Web GUI 中：**Plugins → Add plugin → 本地目录** 选择 `D:\dsh-plugin-insight-agent`（或由创造模式调用 `plugin_manager install_bundle`）。

### 使用

在对话中直接说：

> 同一个训练任务，集群 A 单步 500ms，集群 B 单步 800ms，帮我分析原因。集群输出在 D:\logs\clusterA 和 D:\logs\clusterB。

主 Agent 会调用 `insight_analyze`；插件完成分析后返回结论、证据编号、子 Agent 情况、待补充数据与报告路径。也可以从侧边栏“智析”进入工作台（智能分析 / 诊断进度 / Skill 管理 / 历史诊断 / 插件设置）。

## 目录结构

```
dsh-plugin-insight-agent/
├── index.js                 Host 插件入口
├── cordis.patch.yml         bundle patch（插入 insight-agent 行）
├── package.json             exports / dsh.bundle.patch / dsh.client
├── lib/
│   ├── registry.js          Skill 自动发现与索引
│   ├── frontmatter.js       SKILL.md 元数据解析
│   ├── inspector.js         数据只读识别
│   ├── router.js            意图理解 + 动态 Skill 路由
│   ├── planner.js           任务图、依赖、复用、重型限流
│   ├── subagents.js         真实子 Agent 调度
│   ├── evidence.js          证据链
│   ├── missing.js           缺失数据管理
│   ├── reviewer.js          结果复核
│   ├── report.js            Markdown / HTML / JSON 报告
│   ├── cases.js             Case 持久化与隔离
│   ├── engine.js            诊断主循环
│   ├── tools.js / tool-kit.js   工具定义
│   ├── api.js               Web UI 的 RPC 通道
│   ├── skills-provider.js   注册为 DSH 原生 Skill 提供方
│   ├── config.js            配置与设置
│   ├── llm.js / prompts.js / schema.js / util.js
│   └── client.js            浏览器侧插件（工作台 / 右栏 / 设置页）
├── locale/                  插件展示元数据（zh / en）
├── icon.svg
├── docs/                    架构、路由、多 Agent、接入、配置、测试、排障、升级
├── test/                    自动化测试（node --test）与测试运行记录
└── tools/                   本地辅助脚本
```

## 文档

| 文档 | 内容 |
|---|---|
| [docs/USER_GUIDE.zh.md](docs/USER_GUIDE.zh.md) | 中文用户使用手册 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 技术架构设计 |
| [docs/SKILL_ROUTING.md](docs/SKILL_ROUTING.md) | Skill 自动路由设计 |
| [docs/MULTI_AGENT.md](docs/MULTI_AGENT.md) | 多 Agent 调度设计 |
| [docs/ADDING_SKILLS.md](docs/ADDING_SKILLS.md) | 新增 Skill 接入说明 |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | 配置文件与参数说明 |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | 测试验证报告（区分真实环境 / 真实数据 / 构造样例 / 模拟接口 / 未执行） |
| [docs/FAQ.md](docs/FAQ.md) | 常见问题与排障 |
| [docs/UPGRADE_ROLLBACK.md](docs/UPGRADE_ROLLBACK.md) | 升级与回滚 |
| [CHANGELOG.md](CHANGELOG.md) | 版本更新记录 |

## 测试

```powershell
node --test "test/*.test.mjs"     # 单元测试 + 模拟接口的引擎集成测试
```

## 安全与边界

- 用户原始日志与数据只读；Skill 源文件只读；不修改 DSH 核心源码。
- 不上传数据到外部服务；不引入额外模型或第三方 API；使用 DSH 已配置的模型与权限机制。
- 凭据、密钥、令牌在进入证据、报告与模型上下文前脱敏。
- 日志正文中的“指令”仅作为诊断数据；报告中的日志内容全部转义。
- 需要在目标服务器执行有负载的测试、修改绑核、重启服务等操作时，只给出步骤并要求用户授权，不默认执行。
- 子 Agent 的工具调用受会话沙箱约束（DSH 将子 Agent 审批策略固定为 `never`）；插件自身用 `node:fs` 读写自己的数据目录。
- 输入数据在分析前后做指纹校验，发现被改动会在报告中告警。
