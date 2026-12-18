# 新增 Skill 接入说明

## 1. 放置位置

把 Skill 目录放到任一已配置的 Skill 根目录下（默认 `D:\dsh-plugin`），每个 Skill 一个目录，目录内必须有 `SKILL.md`：

```
D:\dsh-plugin\
├── cluster-compare\
│   ├── SKILL.md            必需
│   ├── scripts\            可选：脚本（扫描时只登记，不执行）
│   ├── references\         可选：参考资料
│   ├── templates\          可选：报告模板
│   └── requirements.txt    可选：Python 依赖（会被解析并展示）
└── your-new-skill\
    └── SKILL.md
```

也支持嵌套目录（深度 ≤ 8）。扫描会排除 `node_modules`、`.git`、`__pycache__`、`.venv`、`dist`、`build`、`out`、`output`、`outputs`、`cache`、`tmp`、`temp` 等目录，不跟随符号链接。

## 2. SKILL.md 要求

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
- 不适用的情况以及应改用哪个 Skill（如 `不用于单卡分析（用 prof-compare）`）——插件会据此建立 Skill 关联。

## 3. 生效方式

- 自动：路由前若距上次扫描超过 10 秒会自动重扫（`autoRefreshSkills`）。
- 手动：对话中调用 `insight_skills`（`action: refresh`）；或工作台 “Skill 管理 → 手动刷新”。
- 新增 / 修改 / 删除都会反映在刷新结果中（新增 N、修改 N、删除 N）；删除的 Skill 会从索引清理。

## 4. 检查是否被识别

```text
insight_skills(action: list)          # 列表与状态
insight_skills(action: show, name: your-new-skill)   # 功能、目录、推断输入、风险、分节
```

状态含义：`ok` 正常；`conflict` 与其他目录重名（被先扫描到的遮蔽）；`error` 加载失败（`errors` 中有原因，如缺少 name / description、名称不合规、文件过大或无法读取）。

## 5. 启用与禁用

`insight_skills(action: disable, name: ...)` / `enable`：被禁用的 Skill 不参与路由，也不会通过本插件的原生提供方注册。状态保存在 `<dataDir>/config/skills-state.json`。

## 6. 多个根目录

在插件设置中把 “Skill 根目录” 设为多个目录（分号分隔），或在 `cordis.patch.yml` 的 `insight-agent` 行配置 `skillRoots`。同名 Skill 按根目录顺序取第一个。

## 7. 编写建议

- 脚本应当支持显式输出目录；插件要求子 Agent 只向自己的输出目录写入，并在分析后校验原始数据是否被改动。
- 需要在目标服务器执行的采集脚本，请在 Skill 中写明执行机器、容器内外、是否 root、预期产物与成功判据——复核模型会引用这些分节生成采集指导。
- 不要在 Skill 中依赖“修改用户原始数据”；如脚本会写回输入目录，子 Agent 会先复制到输出目录再执行。
- 需要 Python 依赖时提供 `requirements.txt`；插件会展示依赖，并在任务书中告知子 Agent 已探测到的 Python 解释器。
