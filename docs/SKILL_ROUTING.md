# Skill 自动路由设计

## 1. 输入

路由综合以下信息（全部进入路由模型的上下文）：

1. 用户自然语言描述与本轮消息；
2. 用户陈述的事实（未验证，仅作为线索）；
3. 用户明确指定 / 排除的 Skill 与方向；
4. 数据识别结果：每个输入路径的类型、大小、时间范围、扩展名分布、识别到的数据集（数据形态、置信度、依据、样例文件）；
5. 候选内置 Skill 元数据：description（正式声明）、自动推断的输入类型 / 输出 / 关联 Skill / 风险标记;
6. 候选 Skill 的“触发 / 输入 / 不适用”分节（Skill 原文节选）;
7. 历史轮次（每轮意图、选择的 Skill、任务状态与首条发现）、已有证据、当前假设、数据请求状态。

## 2. 流程

```
全部可路由 Skill
   │  ① 召回（轻量词法 + 数据形态匹配；仅用于控制提示词规模，不是最终路由）
   ▼
候选 Skill（≤24 个，名称被直接提及的必定入选）
   │  ② 语义路由（模型）：输出结构化 JSON
   ▼
规则层：剔除不存在 / 已禁用 / 被排除的 Skill；用户指定的 Skill 优先并提为 high；
        截断到 maxSkillsPerRound；校验 next_action；记录排除理由
   ▼
结构化路由结果 → Planner
```

模型输出（`route-round-N.json`）：

```json
{
  "intent": "用户希望解决的问题",
  "scenario": "训练/推理/部署/运维/硬件/精度/其他",
  "domain": "问题所属领域",
  "available_data": [{ "path": "", "kind": "", "note": "" }],
  "candidate_skills": [{ "name": "", "fit": "high|medium|low", "reason": "" }],
  "selected_skills": [{ "name": "", "fit": "", "reason": "", "objective": "", "input_paths": [], "depends_on": [], "hypotheses": [], "agent_name": "" }],
  "selection_reason": [],
  "missing_required_data": [{ "name": "", "priority": "P0|P1|P2", "reason": "", "hypothesis": "", "for_skill": "", "data_kinds": [], "name_patterns": [], "how_to_collect": "", "alternatives": [] }],
  "parallel_tasks": [],
  "dependent_tasks": [{ "skill": "", "depends_on": [] }],
  "excluded_skills": [{ "name": "", "reason": "" }],
  "hypotheses": [{ "text": "", "verify_with": "" }],
  "next_action": "dispatch|ask_user|generic_analysis|conclude|stop",
  "notes": ""
}
```

## 3. 规则与约束

- **不做关键词最终路由**：关键词/词法只用于召回；最终选择由模型在候选中做出，并必须给出可验证理由（引用用户描述或数据中的事实）。缺少理由会被记录。
- **适配程度**：只允许 high / medium / low，不输出精确概率。
- **一个或多个 Skill**：独立方向进入 `parallel_tasks`；有先后依赖的方向在 `selected_skills[].depends_on` 写明被依赖的 Skill 名或历史任务 ID。
- **用户指令优先**：明确指定的 Skill 强制加入并标为 high；明确排除的 Skill / 方向不得选择。
- **动态调整**：每轮重新路由；证据否定原方向时转向新的 Skill；已完成且输入未变化的任务不会重复选择。
- **没有合适 Skill**：`next_action = generic_analysis`，由通用分析子 Agent 执行并在结果中说明能力边界。
- **缺失数据**：每轮最多 3 项；带 `data_kinds` 与 `name_patterns`，便于在已有数据中查找。

## 4. 缺失数据的“已有数据检查”

| 命中方式 | 处理 |
|---|---|
| 按名称 / 路径正则命中 | 视为已提供 |
| 仅数据形态（kind）命中，且请求是泛指（如“Host 采集数据”“BMC 日志”） | 视为已提供 |
| 仅数据形态命中，但请求带限定词（归属、映射、同步、多 step、对照、正常环境……） | 不自动判定；由复核模型在 `data_sufficiency` 中判断现有数据是否真的满足 |
| 复核模型判定 `sufficient: true` | 标记为已提供，不再索要 |
| 用户已表示无法提供 / 跳过 | 永不重复索要（即使换一种说法，只要数据形态相同也会被识别） |

## 5. Skill 索引

- 唯一来源：插件包内 `skills/`（`lib/bundled-skills.js` 的 `BUNDLED_SKILLS_DIR`）；启动时只索引该目录，**不读取用户本地 Skill 目录**，路由前不会重扫/监听文件变化。
- 阶段 1（索引）：只读内置 SKILL.md 的 frontmatter、标题结构与目录文件清单；不执行任何脚本；排除 node_modules、.git、缓存与输出目录；不跟随符号链接；同步脚本已排除 `__pycache__` / `.pyc` 等缓存。
- 阶段 2（候选）：按需读取“触发 / 输入 / 不适用 / 采集”分节。
- 阶段 3（选中）：按需加载 SKILL.md 完整指令，注入子 Agent 任务书。
- 阶段 4：references / scripts / templates 由子 Agent 按路径只读访问。
- `declared`（原始声明）与 `inferred`（自动推断）严格分离；推断项都带依据。
- 同名冲突：按根目录顺序 + 路径顺序取第一个，其余标记 `conflict` 并记录被谁遮蔽。
- 加载失败（缺 name / description、非 kebab-case、无法读取、过大）记录在 `errors`。
- 内容摘要（SHA-256）用于标识内置 Skill 版本；显式调用 `refresh` 时重新索引同一个内置目录（发布包中通常无差异）。
- 索引产物：`<dataDir>/registry/skill_inventory.json` 与 `skill_inventory.md`。

## 6. 注册为 DSH 原生 Skill

插件把可路由的内置 Skill 以提供方 `insight-agent`（rank 900，优先级最低）注册到 `ctx.skills`，使主 Agent 与子 Agent 都能用原生 `skill` 工具加载；同名 Skill 由 DSH 官方文件系统提供方优先（DSH 自身的 Skill 加载行为与本插件无关）。禁用某个内置 Skill 会通知并失效原生目录缓存。
