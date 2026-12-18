# 智析 · Insight Agent 安装指南（适用于所有用户）

本指南适用于想在自己的 DeepSeek Harness（DSH）中安装 **智析 · Insight Agent 1.1.0** 的用户。你不需要获取插件源码、不需要 `D:\dsh-plugin`，也不需要在本机准备任何 Skill 目录。

- GitHub 仓库：<https://github.com/hu669293657/dsh-plugin-insight-agent>
- 最低 / 实测 DSH 版本：`0.3.0-rc.4`（插件声明 `^0.3.0-rc.4`）
- 插件包名：`dsh-plugin-insight-agent`
- 插件行 ID：`insight-agent`
- 平台：Windows 10/11 已实测；Linux 未实测

## 1. 安装前确认

1. **DSH 版本**：打开「设置 → 关于」或使用 CLI `dsh --version`，确认当前为 `0.3.0-rc.4`。其他版本未验证，可能无法安装或加载。
2. **登录模型**：插件复用 DSH 已配置的模型与网关；先确保普通对话可用。
3. **网络**：安装时需要能访问 GitHub。若公司网络需要代理，先在操作系统或 DSH 环境中配置好代理。
4. **桌面 Profile 的限制**：`desktop` Profile 由 Desktop 应用独占管理，`dsh plugin --profile desktop ...` 会被 DSH 拒绝。Desktop 用户请使用下面的方法 A 或 B。
5. **权限**：分析时的子 Agent 继承当前会话沙箱，审批固定为 `never`。建议在 `danger-full-access` 或 `workspace-write` 预设下使用；只在只读权限下运行时，Skill 的脚本可能无法执行。

## 2. 方法 A：DSH 图形界面安装（Desktop / Web，推荐）

以下界面文案来自 DSH 0.3.0-rc.4：

1. 打开左侧 **插件（Plugins）** 页面。
2. 点击 **添加插件** → **安装第三方插件**。
3. 在 **包名或地址** 输入框中粘贴下列地址之一：
   - 跟踪最新版本（默认分支）：`https://github.com/hu669293657/dsh-plugin-insight-agent`
   - 固定到 1.1.0：`github:hu669293657/dsh-plugin-insight-agent#v1.1.0`
4. 点击 **安装**，等待拉取完成。界面会显示安装版本与安装位置。
5. 在插件列表中确认 `insight-agent` 已启用。如果界面提示需要重启 DSH 才能生效，请重启。
6. **新建一个会话**，发送：

   > 请用 `insight_skills` 列出内置 Skill

   预期看到 7 个 Skill：`ascend-dump-analyzer`、`cluster-analysis`、`cluster-compare`、`cpu-host-performance`、`ibmc-analyzer`、`issue-analyzer`、`prof-compare`。

7. 侧边栏应出现 **智析** 入口；打开后依次可见「智能分析 / 诊断进度 / Skill 管理 / 历史诊断 / 插件设置」。

> 从 Git 安装时尽量不要填带 `.git` 后缀之外的本地路径；直接复制上面的地址即可。DSH 的 Git 安装不经过 npm 安装源，需要本机可直接连接 GitHub。

## 3. 方法 B：在 DSH 会话里让 Agent 安装

如果你的 DSH 会话提供 `plugin_manager` 工具（标准 / 创造模式常见），直接发送：

> 请调用 `plugin_manager` 的 `install_bundle`，把 `github:hu669293657/dsh-plugin-insight-agent#v1.1.0` 安装到这个 Profile，并告诉我是否已经生效。

或者使用完整 HTTPS 地址：

> 请调用 `plugin_manager` 的 `install_bundle`，安装 `https://github.com/hu669293657/dsh-plugin-insight-agent`。

这会修改当前 Profile，影响该 Profile 的所有会话。安装后根据工具返回的 `application` / `warnings` 判断是否生效；`application: applied` 表示已在线生效。若工具提示需要重启或状态不是 applied，请重启 DSH。

## 4. 方法 C：DSH CLI（仅非 desktop Profile）

适用于自建的 Web、headless、tui 等 Profile（不要用于 `desktop`）：

```powershell
# 把 my-web-profile 替换为你的 Profile 名称
dsh plugin --profile my-web-profile add "github:hu669293657/dsh-plugin-insight-agent#v1.1.0"

# 按该 Profile 的常规方式启动，例如：
dsh --profile my-web-profile
```

没有现成 Profile 时，可先按 DSH 文档创建自己的 `web` 或 `headless` Profile，再执行上面的 `plugin add`。headless Profile 没有图形界面，但 Host 工具可用；要使用侧栏工作台，请用 Web / Desktop 类 Profile。

## 5. 方法 D：从 GitHub Release 安装（离线 / GitHub 访问受限）

1. 打开 <https://github.com/hu669293657/dsh-plugin-insight-agent/releases>；
2. 下载 `v1.1.0` 的资产：
   - `dsh-plugin-insight-agent-1.1.0.tgz`：可直接安装的运行包（推荐）；
   - `dsh-plugin-insight-agent-1.1.0.zip`：完整源码工程（测试、脚本、文档），**需要先解压**；
3. 在 DSH 的 **添加插件 → 安装第三方插件 → 包名或地址** 中填文件的**绝对路径**，例如 `C:\Users\<你>\Downloads\dsh-plugin-insight-agent-1.1.0.tgz`；ZIP 请解压后填直接包含 `package.json` 的目录绝对路径（ZIP 文件本身不是 npm 包）；
4. 或者让会话调用 `plugin_manager` 的 `install_bundle`，`target` 填该绝对路径；
5. 在有网络的 DSH 中，也可以直接给 `install_bundle` 填 Release 资产直链：

   ```text
   https://github.com/hu669293657/dsh-plugin-insight-agent/releases/download/v1.1.0/dsh-plugin-insight-agent-1.1.0.tgz
   ```

`.tgz` 安装是从压缩包解出的自包含副本；以后升级到新版本时需要重新安装新包。目录安装是链接，`.tgz` 安装是快照，两种方式不要同时指向同一个插件名。

## 6. 验证安装是否成功

### 6.1 查看插件状态

- 插件页：出现 `智析 · Insight Agent`（内部 ID `insight-agent`），版本 `1.1.0`，且为启用状态；
- 若页面提示重启或条目未激活，重启 DSH 后再查看；
- DSH 启动日志中应出现类似：

  ```text
  [insight] 智析 · Insight Agent 已启动：内置 Skill 7/7（随插件打包，运行时来源 <插件包>/skills），数据目录 <你的用户主目录>/dsh-insight-data，最大并行 3
  ```

### 6.2 查看内置 Skill

新建会话后：

> 请用 `insight_skills` 列出内置 Skill

应返回内置 7 个 Skill、全部为 `ok`。也可以查看数据目录下的 `registry/skill_inventory.md`，第一行应为「内置 Skill 清单」，并写着来源「插件内置（随插件版本发布，运行时不扫描本机 Skill 目录）」。

### 6.3 真实试一次

在对话中输入（把路径换成你机器上实际存在的数据）：

> 帮我分析这个日志目录 `C:\logs\case1`，看看有没有异常。

或直接点击侧栏「智析」→「智能分析」填写问题和数据路径 →「开始分析」，新会话会填入诊断请求，确认发送即可。返回 `waiting_for_data` 时按提示补充路径；完成后查看返回的结论与报告路径。

## 7. 安装后不需要什么

- 不需要 `D:\dsh-plugin`、`~/dsh-plugin` 或任何本地 Skill 目录；
- 不需要在插件设置中配置「Skill 根目录」；
- 不需要预先安装 `msprof-analyze` 等工具才能加载插件（只有具体 Skill 的脚本在需要时才会用到它们，并会在结果中报告依赖缺失）；
- 不需要额外的模型 API Key 或第三方服务配置（使用 DSH 自己的模型配置）。

插件**不会**读取、扫描、监听本机 Skill 目录。DSH 自身可能还提供官方的 Skill 加载能力（那是 DSH 的功能，不是本插件的行为）；本插件用于路由与子 Agent 的 Skill 只来自插件包内的 `skills/`。

## 8. 升级与卸载

### 升级

1. 查看 [Releases](https://github.com/hu669293657/dsh-plugin-insight-agent/releases) 的版本说明；
2. 在 **插件** 页面先卸载旧版 `dsh-plugin-insight-agent`（DSH 的第三方 Git 插件通常不支持原地更新）；
3. 用方法 A/B/C/D 重新安装新版本；固定 tag 请改为新版本 tag。

旧版设置文件中的 `skillRoots`、`autoRefreshSkills` 会在升级后被忽略，不会导致启动失败；但配置文件中未识别的键不会出现在设置界面。

### 卸载

- 图形界面：插件页 → `insight-agent` → 卸载；
- 会话：`plugin_manager` 的 `remove_bundle`，`target: "dsh-plugin-insight-agent"`；
- CLI（非 desktop Profile）：`dsh plugin --profile <你的profile> remove dsh-plugin-insight-agent`。

卸载不会删除数据目录中的历史 Case 与报告，需要时手动备份或删除。

## 9. 常见安装问题

| 现象 | 处理 |
|---|---|
| 提示「无法访问 GitHub / 连接 GitHub 超时」 | 检查网络与代理；或使用方法 D 下载 Release TGZ 后安装本地绝对路径 |
| 安装成功但新会话看不到 `insight_skills` | 确认插件 `insight-agent` 已启用；完全重启 DSH；新建会话再试 |
| 页面显示 `entry did not activate` / `pending` | 查看 DSH 启动日志中 `insight-agent` 的原因；确认 DSH 为 `0.3.0-rc.4` 且已启用；重新安装 |
| 提示已安装 | 先卸载旧版本再重新安装新版本 |
| 提示没有声明组合包 / not a bundle | 填错地址或 ZIP 未解压；填 GitHub 仓库根地址，或解压后填直接包含 `package.json` 的目录 |
| 安装时为脚本构建请求批准 | 本插件没有依赖和安装期构建脚本；若界面要求批准，先确认来源是否为上述仓库 |
| Skill 管理里空或加载失败 | 重新安装 1.1.0 包；插件自带 7 个 Skill，正常应全部为 `ok`，报错多为安装包不完整 |
| 子 Agent 无法运行脚本 / 审批被拒绝 | 在当前会话使用 `workspace-write` 或 `danger-full-access`；子 Agent 审批由 DSH 固定为 `never`，不会弹审批 |
| 报告去哪了 | 默认在 `<用户主目录>/dsh-insight-data/cases/<CASE-ID>/reports/`；设置页或 `insight_config(get)` 可查看实际 `dataDir` |

更多问题见 [docs/FAQ.md](docs/FAQ.md) 和 [docs/USER_GUIDE.zh.md](docs/USER_GUIDE.zh.md)。

## 10. 从 1.0.0 升级的特别说明

- 1.0.0 会在启动时扫描本机 Skill 目录；1.1.0 改为使用随插件打包的 7 个 Skill。升级后不要期望它自动加载你在本机新增的 Skill；需要由维护者把新 Skill 并入插件并发布新版本（维护流程见 [docs/ADDING_SKILLS.md](docs/ADDING_SKILLS.md)）。
- 1.1.0 默认数据目录改为 `<用户主目录>/dsh-insight-data`（Windows 如 `C:\Users\<你>\dsh-insight-data`）。1.0.0 留下的 `D:\dsh-insight-data` 等目录不会被删除，也不会自动迁移。若需要继续查看旧诊断记录，请在插件行配置中设置 `dataDir` 指回旧目录。
- 旧配置项 `skillRoots`、`autoRefreshSkills` 已移除；旧 Profile / 设置文件里的对应值会被忽略，`insight_config(action:"update")` 对它们会返回「未知配置项」。
