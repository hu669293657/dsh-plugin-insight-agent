# 安装、升级、回滚与卸载（1.1.0）

> 面向所有用户的完整安装指南见仓库根目录的 [INSTALL.md](../INSTALL.md)。本页侧重升级/回滚/卸载及维护者说明。

## 1. 安装来源

1.1.0 起官方安装来源是 GitHub 仓库：<https://github.com/hu669293657/dsh-plugin-insight-agent>。

- **DSH 图形界面**：**插件 → 添加插件 → 安装第三方插件 → 包名或地址**，填 `https://github.com/hu669293657/dsh-plugin-insight-agent` 或 `github:hu669293657/dsh-plugin-insight-agent#v1.1.0`；
- **当前会话**：`plugin_manager` 的 `install_bundle`，`target` 填同一地址；
- **CLI（非 desktop Profile）**：

  ```powershell
  dsh plugin --profile <你的profile> add "github:hu669293657/dsh-plugin-insight-agent#v1.1.0"
  ```

- **GitHub Release 资产**：`v1.1.0` 的 `dsh-plugin-insight-agent-1.1.0.tgz` 可通过本地绝对路径或 Release 资产 URL 安装；详见 [INSTALL.md](../INSTALL.md)。

安装后插件行会以 `insight-agent` 插入，对应包 `dsh-plugin-insight-agent` 和 Profile 依赖/组合包记录由 DSH 插件管理器维护。Skill 全部随包内置，无本地 Skill 目录配置。

## 2. 启用 / 停用

- 界面：插件页切换 `insight-agent` 或 `dsh-plugin-insight-agent`；
- 会话：`plugin_manager` 的 `set_plugin`（`target: "insight-agent"`，`enabled`）；
- CLI（测试/自建 Profile）：`dsh plugin --profile <profile> allow-version` 等版本豁免命令不是常规操作；停用/启用建议在界面完成。

## 3. 从 1.0.0 升级到 1.1.0

1. 备份 1.0.0 的旧 `dataDir`（如果里面有你还要保留的历史 Case）；
2. 在插件页卸载 1.0.0 的 `dsh-plugin-insight-agent`；
3. 按 [INSTALL.md](../INSTALL.md) 从 GitHub 安装 1.1.0；
4. 新开一个会话验证 `insight_skills` 返回 7 个内置 Skill。

行为变化：

- 不再扫描任何本地 Skill 目录；运行时 Skill 仅来自插件包内 `skills/`；
- `skillRoots`、`autoRefreshSkills` 配置项已删除，旧值被忽略；
- 默认数据目录改为 `<用户主目录>/dsh-insight-data`。旧 `D:\dsh-insight-data` 等目录不会被删除，但不会自动迁移。若需继续使用旧记录，在 Profile 的 `cordis.patch.yml` 的 `insight-agent` 行配置 `dataDir: 'D:\dsh-insight-data'`（或你的实际旧路径）后重启；
- Client UI 文案与 Skill 管理页更新为「内置 Skill」；Web UI 的 slot 注册方式不变。

> 本地目录安装（开发用）是 pnpm 链接，改源码后重启 Profile 生效；GitHub / TGZ 安装是独立副本，更新需重新安装新版。

## 4. 升级 / 回滚（维护者与用户）

- 普通用户升级：从 Releases / GitHub 新 tag 安装新版本。若插件页提示「其他插件请先卸载再安装新版」，先卸载旧版再安装即可；
- 代码回滚（维护者）：用 Git 回到上一个可用 tag（例如 `git checkout v1.1.0`）重新打包并发布新补丁版本；不要在用户机器上把新版本目录替换成旧 `lib/client.js`；
- 配置回滚：在新版插件设置页点「恢复默认」，或删除 `<dataDir>/config/settings.json` 中对应项；旧配置键不会再生效；
- 数据回滚：Case 目录按版本保存报告（`diagnosis_report_vN.*`），不会覆盖旧版本；整体回滚可用备份恢复 `<dataDir>`。

## 5. 卸载

```powershell
# 非 desktop Profile 的 CLI 方式
dsh plugin --profile <你的profile> remove dsh-plugin-insight-agent
```

- 界面：插件页卸载 `dsh-plugin-insight-agent` / `insight-agent`；
- 会话：`plugin_manager` 的 `remove_bundle`（`target: "dsh-plugin-insight-agent"`）；
- 卸载不会删除 `<dataDir>` 中的历史诊断与报告；如需清理，备份后删除该数据目录。

## 6. 维护者打包

```powershell
node scripts/sync-bundled-skills.mjs D:\dsh-plugin   # 如需更新内置 Skill（源路径可任意）
npm test
npm run package                                      # 生成 dist/dsh-plugin-insight-agent-<版本>.zip 与 .tgz
```

- ZIP：完整源码工程（含 tests/docs/tools/scripts、随包 skills/、文档），不含 `dist`；
- TGZ：npm 可安装包（按 `files` 字段打包运行时文件、`skills/`、patch、locale、图标、文档）；
- 两者均可作为 GitHub Release 资产上传；用户侧优先使用 GitHub 仓库地址或 Release TGZ。
