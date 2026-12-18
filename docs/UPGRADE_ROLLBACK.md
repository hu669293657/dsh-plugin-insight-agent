# 安装、升级、回滚与卸载

## 1. 安装

### 独立 Profile（推荐）

```powershell
$exe = 'C:\Users\<user>\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe'
$bin = 'C:\Users\<user>\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js'
$env:ELECTRON_RUN_AS_NODE = '1'

# 创建 Profile（首次使用；模板可选 web / headless / sdk / acp …）
& $exe $bin --profile insight-test --from-default-profile headless -h

# 安装本地 bundle（pnpm 链接到源码目录，不复制）
& $exe $bin plugin --profile insight-test add D:\dsh-plugin-insight-agent
```

安装后 `insight-test` Profile 的 `package.json` 中会出现 `dsh-plugin-insight-agent` 依赖，并在 `dsh.profile.bundles` 中启用。

### Desktop / Web GUI

- 界面：**Plugins → Add plugin → 本地目录**，选择 `D:\dsh-plugin-insight-agent`。
- 创造模式：`plugin_manager` 的 `install_bundle`，`target` 为插件目录的绝对路径。

> Desktop 的 `desktop` Profile 只能由桌面应用管理，命令行会被拒绝。

## 2. 启用 / 停用

- 界面：Plugins 页中切换 `insight-agent` 行。
- 创造模式：`plugin_manager` 的 `set_plugin`（`target: insight-agent`，`enabled`）。
- 命令行（测试 Profile）：编辑 Profile 的 `cordis.patch.yml`，为 `insight-agent` 行加 `disabled: true` / `false`。

## 3. 升级

本地目录安装是**链接**，升级 = 更新源码目录后让 Profile 重新加载：

```powershell
# 源码已更新（git pull / 重新构建）
& $exe $bin --profile insight-test -h      # 启动即加载新代码
```

- Host 侧：重启该 Profile 的 DSH 进程即可加载新的 `index.js` / `lib/*.js`。
- Client 侧：修改 `lib/client.js` 后，DSH 的 Client HMR 会把更新推送到已打开页面；必要时刷新页面。
- 升级前建议备份 `<dataDir>`（Case 与报告）。插件升级不会删除历史 Case；数据结构变化由插件自身兼容处理。

## 4. 回滚

- 代码回滚：把源码目录恢复到旧版本（`git checkout <tag>` 或解压旧版 ZIP 覆盖），重启 Profile。
- 配置回滚：删除 `<dataDir>/config/settings.json` 中的对应项，或在插件设置页点“恢复默认”。
- 数据回滚：Case 目录按版本保存报告（`diagnosis_report_vN.*`），不会被覆盖；如需整体回滚，恢复 `<dataDir>` 备份。

## 5. 卸载

```powershell
# 从 Profile 移除（同时从 dsh.profile.bundles 移除）
& $exe $bin plugin --profile insight-test remove dsh-plugin-insight-agent
```

- 界面 / 创造模式：`plugin_manager` 的 `remove_bundle`（`target: dsh-plugin-insight-agent`）。
- 卸载不会删除 `<dataDir>` 中的历史诊断与报告；如需清理，删除 `D:\dsh-insight-data`（或先用 `insight_case` 的 `cleanup` / `delete`）。
- 卸载不影响 DSH 核心、其他插件、模型与网关配置；Profile 中只有本插件的依赖与 bundle 记录被移除。

## 6. 打包

```powershell
node scripts/package.mjs        # 生成 dist/dsh-plugin-insight-agent-1.0.0.zip 与 .tgz
```

- ZIP：完整源码工程（含文档、测试、示例报告）。
- TGZ：npm 可安装包（`npm pack` 产物，按 `files` 字段打包运行时文件、patch、locale、图标、文档）。
- 两者都可以作为本地目录 / tarball 交给插件管理机制安装（tarball 需为绝对路径）。
