# 智析 · Insight Agent 1.1.0 测试与验证报告

测试日期：2026-12-18  
环境：Windows、DeepSeek Harness **0.3.0-rc.4**（Desktop 安装版自带的 Node 24.22.3 / 独立 Node 24.19.0）、npm 12.0.2、pnpm 11.23.0、Git 2.55.0.windows.5。  
范围：内置 Skill 改版、配置迁移、真实 DSH 加载、从 GitHub 安装；不含真实模型端到端诊断和 Web UI 可视化回归（见第 5 节）。

## 1. 自动化测试

```text
node --test "test/*.test.mjs"
tests 65 / pass 65 / fail 0
```

相比 1.0.0 的 62 项，新增/重写覆盖：

- **内置 Skill 完整性**：插件包内 `skills/` 恰好包含预期的 7 个 Skill；全部 `ok`、无冲突、无错误；每个 `entry.dir` 都位于 `BUNDLED_SKILLS_DIR` 内，指令可读取；生成的 inventory 的 `source` 为 `bundled`。
- **打包清单**：`package.json` 版本为 `1.1.0`、`files` 包含 `skills`、无 JS `dependencies`、仓库地址正确。
- **移除本地扫描**：`SkillRegistry` 必须提供 `bundledDir`，不再有 `setRoots()` / `ensureFresh()`；传入旧 `roots` 选项不会生效。
- **旧配置忽略**：`CONFIG_DEFAULTS` / `fields` 不含 `skillRoots`、`autoRefreshSkills`；旧设置文件与行配置中的同名键被忽略，通过 `settings.update` 写它们会返回「未知配置项」；旧 `maxAutoRounds` 等合法字段仍生效。
- **显式重新索引**：只有调用 `registry.scan()`（工具 `insight_skills refresh`）才重读内置目录；初始化后修改文件不会被自动发现；启用/禁用会通知原生 Skill 提供方。
- **回归**：其余 62 项引擎（模拟接口）、报告、证据、缺失数据、历史记录、工具校验等测试全部通过。

## 2. 内置 Skill 同步验证

执行：

```text
node scripts/sync-bundled-skills.mjs D:\dsh-plugin
```

结果：

- 7/7 个 Skill、259 个文件、约 5.71 MiB；
- 跳过了 `__pycache__`、`.pytest_cache`、`.mypy_cache`、`.ruff_cache`、`node_modules` 以及 `.pyc/.pyo/.pdb/.tmp` 等缓存文件（源目录原有 213 个缓存文件）；
- 64 个文本文件从 CRLF 规范化为 LF（便于跨平台脚本执行），随后测试仍为 65/65 通过；
- 同步后的 `skills/` 不包含 `__pycache__` 或 `.pyc`；源目录 `D:\dsh-plugin` 未被修改。

## 3. DSH 实际加载验证

### 3.1 本地构建的 TGZ

- 独立 Profile：`insight-gh-test`（`--from-default-profile headless`，避免触碰用户的 `desktop` Profile）；
- 命令：`dsh plugin --profile insight-gh-test add D:\...\dist\dsh-plugin-insight-agent-1.1.0.tgz`（使用 DSH 自带 Electron Node 执行 `bin.js`）；
- 结果：`exit=0`，Profile `package.json` 的依赖为 `file:D:/.../dsh-plugin-insight-agent-1.1.0.tgz` 且 `dsh.profile.bundles` 含 `dsh-plugin-insight-agent`；
- 实际启动该 Profile（headless 一轮，未配置模型 Key）日志：

  ```text
  [insight][info] [insight] 智析 · Insight Agent 已启动：内置 Skill 7/7（随插件打包，运行时来源 C:\Users\a\.dsh\profiles\insight-gh-test\node_modules\dsh-plugin-insight-agent\skills），数据目录 C:\Users\a\dsh-insight-data，最大并行 3
  ```

- 该轮在调用模型时返回 `MISSING_CREDENTIAL`（新 Profile 未配置 Key），属预期；插件 Host 初始化已完成。随后查看生成的 `registry/skill_inventory.md`：来源为插件内置、内置目录为 Profile 的 `node_modules` 路径、7 个 Skill 全部可用、无冲突/失败。

### 3.2 直接从 GitHub 安装（不经过本地 TGZ）

- 独立 Profile：`insight-gh-git`（headless）；
- 命令：

  ```text
  dsh plugin --profile insight-gh-git add "github:hu669293657/dsh-plugin-insight-agent#main"
  ```

- 结果：`exit=0`；Profile 依赖记录为 `github:hu669293657/dsh-plugin-insight-agent#main`，`dsh.profile.bundles` 含本插件；
- 安装目录的 `package.json` 为 `1.1.0`，`skills/cluster-analysis/SKILL.md` 存在，`skills/` 下为 7 个目录；
- 再次实际启动该 Profile，日志与 3.1 一致：`内置 Skill 7/7`，运行时来源指向 `C:\Users\a\.dsh\profiles\insight-gh-git\node_modules\dsh-plugin-insight-agent\skills`；模型调用同样因测试 Profile 无 Key 返回 `MISSING_CREDENTIAL`；
- 没有配置 `skillRoots`，输出路径也不是 `D:\dsh-plugin`。

> 网络说明：本机默认解析的 `github.com` 地址不可达或连接不稳定。验证时使用了一个仅监听本机的临时 CONNECT 代理，将 GitHub 相关流量指向可达的 GitHub 边缘地址，并在下载 codeload 时绕过该代理；没有修改插件代码或仓库内容来绕过安装。可正常访问 GitHub 的用户环境不需要该代理。

## 4. 打包验证

```text
npm run package
```

- 生成 `dist/dsh-plugin-insight-agent-1.1.0.tgz`（约 1.5 MB）与 `dist/dsh-plugin-insight-agent-1.1.0.zip`（约 1.9 MB）；
- 打包脚本校验通过：ZIP/TGZ 均含全部 7 个 `skills/<name>/SKILL.md`、`lib/bundled-skills.js`、`INSTALL.md` 等；
- TGZ 中未出现 `__pycache__` 或 `.pyc`；TGZ 的 `files` 集合由 `package.json` 的 `files` 控制并已包含 `skills`。

## 5. 未验证项与说明

- **真实模型端到端诊断**：本轮未在独立测试 Profile 配置模型 API Key，因此未发起完整的多子 Agent 诊断；1.1.0 只改了 Skill 来源/配置/UI 文案，引擎逻辑由 62 项模拟接口测试覆盖。
- **Web UI 可视化回归**：本轮验证了 `lib/client.js` 语法与静态修改（文案、移除 `summary.roots`、设置页来源提示），未在浏览器中逐项点击验证 slot 渲染与主题；1.0.0 报告已记录该限制。实际安装到 Desktop 后建议检查侧栏「智析」与「插件设置」。
- **Linux**：未在 Linux 真机运行；已对内置文本脚本做 LF 规范化以减少换行问题。
- **Skill 依赖的外部工具**：未在测试 Profile 执行具体 Skill 脚本或安装 `msprof-analyze` 等第三方工具；现有 Skill 目录的脚本与依赖清单已原样内置（仅规范化换行、剔除缓存）。
- **GitHub URL 安装的普通网络环境**：本轮通过本机代理完成真实 `github:` 协议安装；未在另一台公网环境复测。
