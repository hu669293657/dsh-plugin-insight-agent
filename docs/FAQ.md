# 常见问题与排障

## 1. 插件没有加载

| 现象 | 排查 |
|---|---|
| 启动日志 `N entry did not activate` | 看 DSH 启动输出里 `insight-agent` 的原因；本插件只硬依赖 `tools` 与 `systemPrompt` 服务 |
| `failed to import` | 插件是 ESM（`"type": "module"`），入口 `index.js`；不要把 `lib/client.js` 当作 Node 模块加载（它依赖 `window.__ModuleLoader__`） |
| 插件已加载但工具不可见 | 工具在 Host 侧注册（`ctx.tools.register`），与 Client 加载无关；用 `cordis_inspect` 的 `Tool.listTools` 确认 `insight_*` 是否存在 |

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

## 4. 子 Agent 报“需要审批的操作被拒绝”

DSH 将子 Agent 的审批策略固定为 `never`。需要审批的工具调用会被拒绝。请在权限更高的预设下运行诊断，或让子 Agent 把该步骤列入 `recommended_actions` 由你手动执行。

## 5. Skill 脚本跑不起来

- Python：插件会探测 `python` / `python3` / `py`，并在任务书中告知子 Agent；也可在设置里填写 `pythonPath`。
- 依赖缺失：查看 “Skill 管理 → 详情 → Python 依赖 / 外部工具”；部分 Skill 需要 `openpyxl`、`msprof-analyze` 等。
- 仅 Linux 可用：如 Host 采集与绑核脚本只能在目标 Linux 主机（可能需要 root）运行；Windows 上只能做离线分析。

## 6. 没有识别到 Skill

- 确认目录在 `skillRoots` 中，且每个 Skill 目录内有 `SKILL.md`；
- `insight_skills(action: refresh)` 后看状态：`error` 表示缺 name / description、名称不是 kebab-case、文件过大或无法读取；`conflict` 表示重名；
- 被排除的目录（`node_modules`、`.git`、`__pycache__`、`output` 等）不会被扫描。

## 7. 诊断停在 `waiting_for_data`

这是正常的最小必要数据追问。提供路径后再次调用即可继续；若无法提供，选择“暂时无法提供”，插件不会再重复索要同一份数据。

## 8. 诊断很久没有结果

- 主控决策（意图 / 路由 / 复核）是模型调用，单次可能需要数分钟；超过 `llmTimeoutMs` 会超时重试。
- 子 Agent 超过 `taskTimeoutMs` 会被中止并标记 `timeout`。
- 可在 “诊断进度” 页查看子 Agent 正在执行的工具。

## 9. 模型网关限流

插件会退避重试并降低并发；子 Agent 任务在限流时最多重试 `maxRetries` 次。频繁限流时请降低 `maxParallelAgents`。

## 10. 报告在哪里

`<dataDir>/cases/<CASE-ID>/reports/`：`diagnosis_report_vN.md` / `.html`、`diagnosis_result_vN.json`，以及最新副本 `diagnosis_report.md` / `.html`、`diagnosis_result.json`。每个子 Agent 的产物在 `agents/<任务ID>/`。

## 11. 原始数据被改动了

插件在分析前后对输入做指纹校验，发现变化会在报告与工具结果中给出 `integrity_warnings`。请让子 Agent 遵循“只读原始数据，必要时先复制到输出目录”的纪律。

## 12. Web UI 没有出现

- Client 插件需要 Web/Desktop GUI（headless Profile 没有界面）。
- 打开浏览器控制台检查是否有 `slot entry crashed in '...'`；确认 `<plugin>/client.js` 可访问（网络面板 `plugins/…/client.js` 返回 200）。
- 界面数据依赖 `ctx.connection.rpc.call('/insight', …)`；Host 侧通道在 `connection` 服务存在时注册。
- 插件修改 `lib/client.js` 后，DSH 的 Client HMR 会把更新推送到已打开页面；必要时刷新页面。

## 13. 卸载

见 [UPGRADE_ROLLBACK.md](UPGRADE_ROLLBACK.md)。
