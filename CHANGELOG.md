# 版本更新记录

## 1.1.0（2026-12-18）

### 重要变更：内置 Skill，不再扫描本地目录
- **内置 7 个 Skill**：`skills/` 随插件包发布（`ascend-dump-analyzer`、`cluster-analysis`、`cluster-compare`、`cpu-host-performance`、`ibmc-analyzer`、`issue-analyzer`、`prof-compare`），安装插件即安装 Skill。
- **移除本地 Skill 扫描**：`SkillRegistry` 只接受 `bundledDir`；删除 `skillRoots`、`autoRefreshSkills`、`ensureFresh()`、`setRoots()` 以及相关设置/API/UI。旧配置值被忽略，不再读取、监听或定时重扫用户本地目录。
- **可移植的默认数据目录**：由 Windows 专用的 `D:\dsh-insight-data` 改为所有平台统一使用 `<用户主目录>/dsh-insight-data`；仍可用 `DSH_INSIGHT_DATA_DIR` 或插件行 `dataDir` 覆盖。1.0.0 的旧数据目录不会自动迁移或删除。
- 修复禁用/启用内置 Skill 时未通知 DSH 原生 Skill 提供方缓存失效的问题。
- UI 文案更新为「内置 Skill / 重新加载内置 Skill」；Skill 管理显示来源与内置目录，不再显示本地根目录；设置页移除 Skill 根目录并显示 Skill 来源说明。
- 新增维护者脚本 `scripts/sync-bundled-skills.mjs`，从指定源目录同步内置 Skill（默认忽略 Python 缓存与依赖目录，不跟随符号链接）。
- 新增 `INSTALL.md` 面向所有用户的 GitHub 安装指南；README / FAQ / CONFIGURATION / USER_GUIDE / ADDING_SKILLS / UPGRADE_ROLLBACK 全面更新为内置 Skill 流程。
- 自动化测试扩展至 65 项，新增内置 7 个 Skill 的完整性断言、旧配置忽略断言与打包清单断言。
- 发布渠道：GitHub 公共仓库 <https://github.com/hu669293657/dsh-plugin-insight-agent>，推荐通过 GitHub 仓库地址或 Release TGZ 安装，1.1.0 起无需本地 Skill 目录。

### 已知限制
- Web UI 的 slot 渲染/主题/交互仍以 Chat 工具链实测为主；可视化效果以实际安装后界面为准。
- Linux 未做真机实测。
- Skill 依赖的 Python 解释器与第三方分析工具（如 `msprof-analyze`）仍需按具体 Skill 的场景在目标机器上可用；插件安装本身无 JS 依赖。

## 1.0.0（2026-12-18）

首个版本。

### 核心能力
- DSH 原生插件加载（Host 侧工具 + 系统提示段落；Client 侧工作台、会话右栏标签页、设置页）。
- 本地 Skill 自动发现与索引：多根目录、frontmatter / 标题 / 文件清单解析、冲突与加载失败检测、启用/禁用、手动与自动刷新、内容摘要、失效索引清理；生成 `skill_inventory.json` / `skill_inventory.md`。
- 注册为 DSH 原生 Skill 提供方（rank 900，不覆盖官方提供方）。
- 数据只读识别（数据形态、时间范围、指纹、大文件只读头部）。
- 意图理解 + 动态 Skill 路由（模型语义决策 + 规则层），输出结构化路由结果。
- 诊断计划：并行 / 依赖 / 复用 / 环检测 / 重型任务限流（同输入串行）。
- 真实 DSH 子 Agent 调度：有界并发、超时、有限重试、异常隔离、取消、状态查询、用量统计、递归与工具限制。
- 证据链（编号、来源类型、去重、矛盾检测）、缺失数据管理（合并、已有数据检查、不可提供记忆）。
- 多轮动态诊断与防无限循环；用户补充数据后自动续诊。
- 结果复核（分级结论、根因校验、矛盾复核 Agent）。
- 报告：Markdown、单文件离线 HTML、JSON，版本化。
- Case 持久化、隔离、恢复、清理。

### 已知限制
- 插件不导出 schemastery `Config`（零 DSH 运行时依赖），因此 DSH 设置页不会为它自动生成表单；使用插件自带设置页。
- 主控决策依赖模型调用；模型不可用时意图理解降级为保守规则，路由与复核会失败并如实报告。
- 子 Agent 审批策略由 DSH 固定为 `never`。
- Web UI 已在测试 Profile 的 Web 服务中发布 Client 包，但尚未在浏览器中做可视化验证（见 `docs/TEST_REPORT-v1.0.0.md` §6）。
- Linux 未实测。
