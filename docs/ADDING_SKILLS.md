# 维护者：更新随插件内置的 Skill（1.1.0）

1.1.0 起，**用户不再配置或扫描本地 Skill 目录**。插件包里 `skills/` 的文件就是全部可用 Skill；随 GitHub 版本发布，用户升级插件即可得到更新后的 Skill。

## 1. 内置 Skill 放在哪里

```text
dsh-plugin-insight-agent/
├── skills/                          随包发布的唯一 Skill 来源
│   ├── ascend-dump-analyzer/
│   │   ├── SKILL.md                 必需
│   │   ├── scripts/ references/ ...
│   ├── cluster-analysis/
│   ├── cluster-compare/
│   ├── cpu-host-performance/
│   ├── ibmc-analyzer/
│   ├── issue-analyzer/
│   └── prof-compare/
├── lib/bundled-skills.js            导出 BUNDLED_SKILLS_DIR = <插件根>/skills
├── lib/registry.js                  只读取 bundledDir，建立索引
└── scripts/sync-bundled-skills.mjs  维护者同步脚本
```

运行时唯一来源是 `BUNDLED_SKILLS_DIR`（仓库内为 `skills/`，安装后位于插件包根目录的 `skills/`）。`registry` 只接受 `bundledDir`，不读取 `D:\dsh-plugin` 或任何用户配置目录。

## 2. 维护者同步流程

假设 Skill 源目录是 `D:\dsh-plugin`（任何绝对路径均可）：

```powershell
cd D:\dsh-plugin-insight-agent

# 1) 将源目录下的所有 Skill 同步到随包的 skills/
node scripts/sync-bundled-skills.mjs D:\dsh-plugin

# 也可用环境变量：
# $env:INSIGHT_SKILLS_SOURCE = 'D:\dsh-plugin'
# npm run sync-skills

# 2) 运行自动化测试（包含内置 7 个 Skill 的存在性/可读性/完整性断言）
node --test "test/*.test.mjs"

# 3) 更新 package.json / CHANGELOG.md 版本号，重新打包
npm run package
```

同步脚本行为：

- 只从指定源目录复制，不在运行时读取该目录；
- 递归复制文件，保留目录结构；
- 跳过 `__pycache__`、`.git`、`node_modules`、`.venv`、`.pytest_cache` 等缓存/依赖目录，以及 `*.pyc`、`*.pyo`、`.tmp` 等文件；
- 将文本文件中的 CRLF 换行规范化为 LF（方便 Linux 上执行脚本；内容语义不变）；
- 遇到符号链接直接报错（避免把本机绝对路径或外部依赖带进发布包）；
- 用新的 `skills/` 替换旧目录，然后打印每个 Skill 的文件数与总大小。

若新增/删除/重命名 Skill，请同步更新：

- `scripts/package.mjs` 的 `expectedSkills` 列表（打包时校验）；
- `test/bundled-skills.test.mjs` 的 `EXPECTED` 列表；
- `README.md`、`INSTALL.md`、`docs/CONFIGURATION.md`、`docs/FAQ.md` 等文档中的 Skill 名称和数量；
- `lib/client.js` 中 `settings.skillsSource` 里的「7 个」文案（如数量变化）。

## 3. SKILL.md 要求

```markdown
---
name: your-new-skill          # 必需：kebab-case（只含小写字母、数字、连字符）
description: 何时使用、用于什么、不用于什么（会用于路由）   # 必需
whenToUse: 可选的补充路由说明
disable-model-invocation: false   # 可选
user-invocable: true              # 可选
---

# 正文（阶段 3 按需加载，注入子 Agent 任务书）
```

为了让路由更准确，`description` 建议写清：

- 适用场景与触发词（用引号给出典型说法，如 `例如'对比这两个集群'`）；
- 必需输入与数据形态（如 `cluster_analysis_output`、`plog/slog`、`dump_info`、`.xlsx`）；
- 主要输出（如 `生成 xxx_report.html`）；
- 不适用的情况以及应改用哪个 Skill（如 `不用于单卡分析（用 prof-compare）`）——路由会据此建立 Skill 关联。

同名 Skill 以路径排序第一个为准，其余标记 `conflict`。请避免在包内放置重复名称的 Skill。

## 4. 生效方式

- 插件启动时对 `skills/` 建立索引；
- 路由前**不会**自动重扫任何本地目录；
- `insight_skills(action:"refresh")` 或工作台「重新加载内置 Skill」只重新索引同一个 `skills/` 目录，方便开发调试；发布包中的内容通常不会变化；
- 用户更新 Skill 的唯一途径是升级插件（GitHub 新版本 / 新 Release）。

## 5. 验证与发布

```powershell
node --test "test/*.test.mjs"
npm run package
git add -A
git commit -m "feat: ..."
git tag vX.Y.Z
git push origin main --tags
gh release create vX.Y.Z dist/dsh-plugin-insight-agent-X.Y.Z.tgz dist/dsh-plugin-insight-agent-X.Y.Z.zip --title "vX.Y.Z" --notes-file CHANGELOG.md
```

发布前请确认：

- 自动化测试全绿，尤其 `test/bundled-skills.test.mjs`；
- `dist` 中 TGZ 包含 `package/skills/<每个 Skill>/SKILL.md`，且不含 `__pycache__` / `.pyc`；
- README / INSTALL / CHANGELOG 的版本号、安装 tag 与 GitHub 地址一致；
- Skill 内如有不能公开的私有数据或凭据，不得同步进 `skills/`。

## 6. 编写脚本建议

- 脚本应当支持显式输出目录；插件要求子 Agent 只向自己的输出目录写入，并在分析后校验原始数据是否被改动。
- 需要在目标服务器执行的采集脚本，请在 Skill 中写明执行机器、容器内外、是否 root、预期产物与成功判据——复核模型会引用这些分节生成采集指导。
- 不要在 Skill 中依赖「修改用户原始数据」；如脚本会写回输入目录，子 Agent 会先复制到输出目录再执行。
- 需要 Python 依赖时提供 `requirements.txt`；插件会展示依赖，并在任务书中告知子 Agent 已探测到的 Python 解释器。
