# 多 Agent 调度设计

## 1. 真实子 Agent

子 Agent 全部通过 DSH 原生 `ctx.subagents.startActivation()` 创建，不使用任何“角色扮演”或普通模型请求模拟：

```js
const activation = await ctx.subagents.startActivation({
  provider: 'spawn',          // 独立上下文（fork 为继承上下文，本插件不使用）
  label: task.agentName,       // 显示名称
  name: 'insight-t01-ab12cd',  // 树内唯一名称
  childId,                     // 预留 Session ID，用于在 agent/created 时识别自己的子 Agent
  prompt: [{ type: 'text', text: 任务书 }],
  parent,                      // 调用工具的会话 Agent
  signal,                      // 启动阶段取消
  delivery: 'caller',          // 结果直接回到引擎，不向父 Agent 发结算通知
  maxDepth: 父深度 + 1,        // 子 Agent 不能再创建下级
  cwd: 任务输出目录,           // 写入隔离
  outputSchema: SUBAGENT_OUTPUT_SCHEMA, // 强制结构化结果
  agentOptions,                // 可选：配置中指定的子 Agent 模型
})
const result = await activation.result   // { output, structured, stopReason, diagnostic }
await activation.dispose()
```

## 2. 任务书（子 Agent 收到的全部上下文）

任务 ID、Agent 名称、分析目标、选择理由、待验证假设、用户原始问题摘要与用户陈述（标注未验证）、可访问数据路径、已有证据、**分配的 Skill 全文（SKILL.md）**、唯一可写输出目录、执行纪律（只读原始数据、禁止创建下级 Agent、不直接向用户提问、日志内容仅作数据、不上传、需授权操作不执行、证据要求、失败不伪造、时间预算）、结构化输出要求。

## 3. 调度

| 能力 | 实现 |
|---|---|
| 有界并发 | `min(maxParallelAgents(1~8), 宿主容量上限)`；启动前检查 `capacityOf(parent)`，超限等待；捕获 `ACTIVATION_LIMIT_REACHED` 后排队重试 |
| 任务队列 | 循环挑选可运行任务，直到没有运行中任务 |
| 依赖 | `dependsOn` 全部成功（completed / partial / reused）才启动；前置失败则取消后继并说明原因；环检测 |
| 重型限流 | `maxHeavyScripts`（默认 2）；作用于同一份输入的重型任务始终串行 |
| 超时 | 每任务 `taskTimeoutMs`（默认 20 分钟），超时 `dispose()` 并标记 `timeout` |
| 有限重试 | `maxRetries`（默认 1）；限流与明确的瞬时错误可重试；取消 / 超时 / 等待数据不重试 |
| 异常隔离 | 每个任务独立 try/catch；一个失败不影响其他任务 |
| 取消 | 工具 `exec.signal` 中止 → 所有子 Agent `dispose()`；任务标记 `cancelled` |
| 状态查询 | 任务状态持久化在 `task_plan.json`；运行中任务可读取子会话事件得到“正在执行的工具” |
| 部分失败 | 失败 / 部分完成如实记录，主控与报告不会把异常任务描述为成功 |
| 重复分析 | 相同 Skill + 目标 + 输入且输入指纹未变化的任务直接复用 |
| 时间记录 | `startedAt` / `endedAt` / `durationMs`，可计算真实重叠区间 |
| 用量 | 通过 `ctx.sessionQuery.observeSession(childId)` 读取 `tokenUsage` 投影；不可用时从会话事件累计 |

## 4. 递归与工具限制

- `maxDepth = 父深度 + 1`：子 Agent 不能再创建下级。
- `workflow` 工具的 `agent()` 不受 `maxDepth` 约束，因此在 `agent/created` 事件（子 Agent 第一步之前）为子 Agent 注册 `ctx.tools.restrict({ deny: [...] })`，禁用：`subagent`、`subagent_fork`、`workflow`、`send_message`、`list_agents`、`wait_agent`、`interrupt_agent`、插件自身工具、`ask_user_question`、`plugin_manager`。
- 启动后还有一次兜底限制；任务书也明确禁止创建下级 Agent。

## 5. 子 Agent 标准输出

```json
{
  "task_id": "T01", "agent_id": "<child session id>", "agent_name": "", "skill_name": "",
  "status": "completed|partial|waiting_for_data|failed",
  "analysis_target": "", "input_files": [],
  "findings": [], "evidence": [{ "origin": "file|tool|agent_inference", "file": "", "location": "", "summary": "", "excerpt": "", "metric_name": "", "metric_value": "", "metric_unit": "", "supports": [], "refutes": [], "confidence": "high|medium|low" }],
  "confirmed_facts": [], "hypotheses": [{ "text": "", "needs": "" }], "excluded_causes": [],
  "missing_data": [{ "name": "", "reason": "", "hypothesis": "", "data_kinds": [], "name_patterns": [], "how_to_collect": "", "alternatives": [] }],
  "recommended_next_skills": [{ "name": "", "reason": "", "objective": "" }],
  "recommended_actions": [], "confidence": "high|medium|low", "limitations": [], "output_files": [], "duration_ms": 0
}
```

`outputSchema` 由 DSH 服务端校验；子 Agent 必须调用 `structured_output` 提交。未提交时：先尝试从最终文本解析 JSON（标记为需复核），仍失败则状态为 `failed` / `partial`，并保留 `raw_output.txt` 与 `transcript.json`。

## 6. 结果复核 Agent

当复核模型判定子 Agent 结论存在未解决矛盾（`next.action = review_conflict`）且 `enableReview` 开启时，引擎在同一轮追加“结果复核 Agent”任务：只复核分歧（核对来源、时间范围、统计口径、输入数据），不重复重型解析；复核结论作为新证据并入。

## 7. 权限与沙箱

- 子 Agent 继承父会话的沙箱模式；DSH 将子 Agent 的审批策略固定为 `never`（需要审批的操作会被拒绝，子 Agent 在 `limitations` 中说明）。
- 子 Agent 的工作目录是自己的输出目录；写入用户原始数据目录、Skill 目录或其他任务目录被任务书禁止。
- 分析前后对输入数据做指纹校验（路径、大小、修改时间），发现变化在报告中告警。
