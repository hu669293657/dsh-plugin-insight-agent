# 智析 · Insight Agent —— 技术架构设计

## 1. 总体架构

```
用户（自然语言 / 日志 / 文件 / 目录）
        │
        ▼
主控 Agent（DSH 会话 Agent）
  ├─ 系统提示段落：何时调用智析、如何转述结果、如何向用户提问
  ├─ 工具：insight_analyze / insight_status / insight_case / insight_skills / insight_config
  └─ 原生 ask_user_question：统一向用户提问（每轮 1~3 项）
        │  insight_analyze(message, data_paths, …)
        ▼
智析引擎（Host 插件 dsh-plugin-insight-agent，进程内）
  ├─ Intent Analyzer      用户消息理解（模型调用，结构化 JSON）
  ├─ Data Inspector       只读识别文件/目录的数据形态、时间范围、指纹
  ├─ Skill Registry       插件内置 skills/ 的索引、冲突/失败检测、渐进式加载（不扫描本机目录）
  ├─ Skill Router         语义路由（模型）+ 元数据 + 数据识别 + 规则约束
  ├─ Diagnosis Planner    任务图：并行 / 依赖 / 复用 / 环检测 / 重型任务标记
  ├─ SubAgent Manager     真实 DSH 子 Agent：有界并发、超时、重试、取消、隔离
  ├─ Evidence Manager     证据编号、来源类型、去重、矛盾检测
  ├─ Missing Data Manager 缺失数据合并、已有数据检查、不可提供记忆
  ├─ Result Reviewer      分级结论、矛盾识别、根因校验（模型调用）
  ├─ Report Generator     Markdown / 单文件 HTML / JSON，版本化
  ├─ Case Store           Case 持久化、隔离、恢复、清理
  └─ Settings Manager     行配置 + 用户设置文件
        │  ctx.subagents.startActivation(provider: 'spawn', delivery: 'caller')
        ▼
专项子 Agent（真实 DSH 子 Agent，1~8 个并行）
  ├─ 任务书：目标、分配的 Skill 全文、只读数据、已有证据、待验证假设、输出目录、执行纪律
  ├─ 工具：DSH 原生工具（pwsh / read / glob / grep / skill …），禁用委派类与插件自身工具
  └─ structured_output：标准结构化结果（findings / evidence / missing_data / …）
```

**主控 Agent 的职责分工**：会话 Agent 负责与用户对话、决定何时调用工具、转述结论、统一提问；语义决策（意图理解、Skill 路由、结果复核）由引擎通过 `ctx.llm` 调用**当前会话已配置的模型**完成（单次模型请求，不是子 Agent）；分析与取证由真实子 Agent 完成。

## 2. 关键设计决策

| 决策 | 原因 |
|---|---|
| 引擎驱动 + 工具接口，而不是让会话 Agent 自己编排 | 保证多轮、并行、证据、缺失数据等约束确定执行，不依赖模型的自觉性 |
| 子 Agent 通过 `ctx.subagents.startActivation` 创建（provider `spawn`，`delivery: 'caller'`） | 使用 DSH 原生机制，结果直接回到引擎；不是用普通模型请求模拟 |
| `outputSchema` 强制结构化输出 | 子 Agent 结果可机器校验；未交卷时降级为文本解析并标注 |
| 子 Agent 的 `maxDepth = 父深度 + 1` + 工具限制 | 禁止再创建下级；workflow 工具的 `agent()` 不受 maxDepth 约束，因此同时在 `agent/created` 事件里 `ctx.tools.restrict` 禁用委派类工具 |
| 子 Agent 的 cwd = 自己的输出目录 | 写入天然隔离；原始数据与插件内置 Skill 保持只读 |
| Skill 随插件包发布（`skills/`） | 安装即用、版本可复现、无需用户准备本地 Skill 目录；升级插件即升级 Skill |
| 路由 = 模型语义决策 + 规则层 | 规则层只做召回、合法性、用户指令、复用与上限，不做最终选择 |
| 适配程度只用 high / medium / low | 避免没有校准依据的精确概率 |
| 输入数据指纹 + 分析后完整性校验 | 检测脚本是否改动了用户原始数据；发现变化会在报告中告警 |
| 证据来源四分类 | 用户陈述不能伪装为工具验证事实；`confirmed` 必须有文件/工具直接证据 |

## 3. 诊断循环（每轮）

1. **理解**：意图解释器判断本轮消息是新建、继续、补数据、陈述事实、排除、无法提供、跳过、重跑、查看、报告、结束还是无关。
2. **识别数据**：Data Inspector 对所有输入做只读识别（扩展名、目录名、文件头嗅探、时间范围、指纹）。
3. **路由**：Router 在召回的候选 Skill 中由模型选择 0~N 个，给出适配度、理由、目标、依赖与缺失数据。
4. **计划**：Planner 生成任务图；已完成且输入未变化的任务被复用；重型任务单独限流。
5. **调度**：SubAgent Manager 按依赖与并发上限启动真实子 Agent，记录 Agent ID、起止时间、token 用量。
6. **收集**：结构化结果 → 证据（编号、去重）、缺失数据（合并、已有数据检查）、假设。
7. **复核**：Reviewer 综合判断证据是否足以解释问题，输出分级结论、根因、矛盾与下一步；必要时启动“结果复核 Agent”。
8. **决定**：conclude / ask_user / dispatch（继续下一轮）/ stop_no_progress；并应用防无限循环规则。

## 4. 防无限循环

- 相同 Skill + 目标 + 输入且输入指纹未变化的任务不会重复执行。
- 连续两轮没有新增有效证据 → 停止并说明。
- 单次调用最多 `maxAutoRounds` 轮（默认 5），单个 Case 总轮数上限为其 3 倍；用户补充新数据后重新计轮。
- 已标记“无法提供/跳过”的数据不再索要；已有数据中能找到的数据不再索要。

## 5. 状态与持久化

```
<dataDir>/
├── config/settings.json            用户设置（UI 保存）
├── config/skills-state.json        Skill 启用/禁用
├── registry/skill_inventory.json   内置 Skill 索引
├── registry/skill_inventory.md
└── cases/CASE-YYYYMMDD-NNNN/
    ├── case.json                   问题、输入、用户陈述、排除、轮次、假设、结论、报告版本
    ├── task_plan.json              任务与依赖、状态、耗时、Agent ID、token
    ├── evidence.json               证据链
    ├── missing_data.json           缺失数据请求与状态
    ├── agents/<taskId>/            prompt.md / result.json / raw_output.txt / transcript.json
    ├── intermediate/               每轮路由与复核记录
    ├── reports/                    diagnosis_report_vN.md/html、diagnosis_result_vN.json + 最新副本
    └── logs/engine.jsonl
```

所有写入为原子写（临时文件 + rename）。报告只增版本，不覆盖历史版本。

## 6. 降级与边界

| 情况 | 行为 |
|---|---|
| 当前 DSH 没有 `subagents` / `llm` / `sessions` 服务 | 相关能力不可用，工具返回明确错误，不伪造结果 |
| 子 Agent 未提交结构化结果 | 从最终文本解析 JSON；仍失败则标记 failed/partial 并保留原始输出 |
| 子 Agent 超过时限 | `activation.dispose()` 中止，状态 `timeout` |
| 模型网关限流 | 引擎调用退避重试；子 Agent 降低并发、退避后有限重试 |
| 子 Agent 审批 | DSH 将子 Agent 审批策略固定为 `never`；需要审批的操作会被拒绝，子 Agent 在 `limitations` 中说明 |
| Host 沙箱 | 子 Agent 的工具调用受会话沙箱约束；插件自身用 `node:fs` 读写数据目录 |
| 没有匹配合适的 Skill | `generic_analysis`：通用分析子 Agent，并在结果中明确能力边界 |
