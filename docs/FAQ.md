# 常见问题与排障（1.1.0）

## 1. 插件没有加载

| 现象 | 排查 |
|---|---|
| 启动日志 `N entry did not activate` | 看 DSH 启动输出里 `insight-agent` 的原因；本插件只硬依赖 `tools` 与 `systemPrompt` 服务 |
| `failed to import` | 插件是 ESM（`"type": "module"`），入口 `index.js`；不要把 `lib/client.js` 当作 Node 模块加载（它依赖 `window.__ModuleLoader__`） |
| 插件已加载但工具不可见 | 工具在 Host 侧注册（`ctx.tools.register`），与 Client 加载无关；用 `cordis_inspect` 的 `Tool.listTools` 或在**新会话**中询问 `insight_skills` 确认 |
| 安装 GitHub 地址失败 | 确认 DSH 为 `0.3.0-rc.4`，并能直接访问 GitHub；或从 Releases 下载 TGZ 后安装本地绝对路径。安装详见 `INSTALL.md` |

## 2. 工具返回 `value is not lossless JSON`

工具返回值必须是纯 JSON。插件已在 `lib/tools.js` 用 `toJsonSafe()` 清洗返回值；若自行扩展工具，请避免返回 `undefined`、函数、`NaN`、`Infinity`。

## 3. 子 Agent 无法执行脚本

```
Error: sandbox-local: windows-acl workspace grant failed: Win32Error: SetNamedSecurityInfoW failed (Win32 5): grantWrite(...)
```

这是 DSH 在 Windows 上的沙箱授权失败，与插件无关。处理：

- 使用 `danger-full-access` 权限预设（推荐；headless 下设置 `DSH_PERMISSION_MODE=danger-full-access`）；
- 或按 DSH 自带的 `diagnose-windows-sandbox-acl` skill 修复工作区 ACL；
- 修好前子 Agent 会降级为只读分析，并在 `limitations` 中说明。

## 4. 子 Agent 报「需要审批的操作被拒绝」

DSH 将子 Agent 的审批策略固定为 `never`。需要审批的工具调用会被拒绝。请在权限更高的预设下运行诊断，或让子 Agent 把该步骤列入 `recommended_actions` 由你手动执行。

## 5. Skill 脚本跑不起来

- Python：插件会探测 `python` / `python3` / `py`，并在任务书中告知子 Agent；也可在设置里填写 `pythonPath`。
- 依赖缺失：查看「Skill 管理 → 详情 → Python 依赖 / 外部工具」；部分 Skill 需要 `openpyxl`、`msprof-analyze` 等。
- 仅 Linux 可用：如 Host 采集与绑核脚本只能在目标 Linux 主机（可能需要 root）运行；Windows 上只能做离线分析。

## 6. 没有识别到内置 Skill / 内置 Skill 加载失败

1.1.0 起，Skill **全部随插件包发布**，不再从 `skillRoots` 或任何本地目录读取。正常应识别 7 个：

`ascend-dump-analyzer`、`cluster-analysis`、`cluster-compare`、`cpu-host-performance`、`ibmc-analyzer`、`issue-analyzer`、`prof-compare`

排障步骤：

- 在插件页确认安装版本为 `1.1.0`，依赖包完整（可重新安装或从 Release 重新下载 TGZ）；
- 调用 `insight_skills(action: list)` 查看各项状态。`error` 表示内置 SKILL.md 缺 name / description、名称不合规、文件过大或无法读取，通常是安装包损坏；
- `conflict` 表示内置目录中存在重名 Skill（只在维护者误把重复目录打进包时出现）；
- 数据目录下 `registry/skill_inventory.md` 会显示内置目录、来源与逐项状态。
- 想要更多或不同的 Skill：当前版本不支持运行时添加本地 Skill；需由维护者更新 `skills/` 并发布新版本，流程见 `docs/ADDING_SKILLS.md`。

## 7. 诊断停在 `waiting_for_data`

这是正常的最小必要数据追问。提供路径后再次调用即可继续；若无法提供，选择「暂时无法提供」，插件不会再重复索要同一份数据。

## 8. 诊断很久没有结果

- 主控决策（意图 / 路由 / 复核）是模型调用，单次可能需要数分钟；超过 `llmTimeoutMs` 会超时重试。
- 子 Agent 超过 `taskTimeoutMs` 会被中止并标记 `timeout`。
- 可在「诊断进度」页查看子 Agent 正在执行的工具。

## 9. 模型网关限流

插件会退避重试并降低并发；子 Agent 任务在限流时最多重试 `maxRetries` 次。频繁限流时请降低 `maxParallelAgents`。

## 10. 报告在哪里

默认在 `<用户主目录>/dsh-insight-data/cases/<CASE-ID>/reports/`（Windows 如 `C:\Users\<你>\dsh-insight-data\cases\...\reports\`）：`diagnosis_report_vN.md` / `.html`、`diagnosis_result_vN.json`，以及最新副本 `diagnosis_report.md` / `.html`、`diagnosis_result.json`。每个子 Agent 的产物在 `agents/<任务ID>/`。

1.0.0 的旧数据目录（如 `D:\dsh-insight-data`）不会自动迁移；如需继续使用，在插件行配置 `dataDir` 指回旧目录。设置页或 `insight_config(action:"get")` 会显示当前实际 `dataDir`。

## 11. 原始数据被改动了

插件在分析前后对输入做指纹校验，发现变化会在报告与工具结果中给出 `integrity_warnings`。请让子 Agent 遵循「只读原始数据，必要时先复制到输出目录」的纪律。

## 12. Web UI 没有出现

- Client 插件需要 Web/Desktop GUI（headless Profile 没有界面）；
- 打开浏览器控制台检查是否有 `slot entry crashed in '...'`；确认插件的 client 模块可访问；
- 界面数据依赖 `ctx.connection.rpc.call('/insight', …)`；Host 侧通道在 `connection` 服务存在时注册；
- 插件修改 `lib/client.js` 后需要重新加载插件；必要时刷新页面或重启 DSH。

## 13. 旧配置项为什么不见了

`skillRoots` 与 `autoRefreshSkills` 在 1.1.0 已删除。旧 Profile 行配置或旧 `settings.json` 中的对应值会被忽略；通过 `insight_config(action:"update")` 再写入它们会返回「未知配置项」。这是为了避免插件读取或定时重扫本地 Skill 目录。

## 14. 卸载与升级

- 升级：先在插件页移除旧版，再按 `INSTALL.md` 安装新版；
- 卸载：插件页卸载 `insight-agent`，或 `plugin_manager` 的 `remove_bundle`，或非 desktop Profile 下 `dsh plugin --profile <profile> remove dsh-plugin-insight-agent`；
- 卸载不会删除 `<dataDir>` 的历史诊断与报告；需要彻底清理请另备份后删除该数据目录。
