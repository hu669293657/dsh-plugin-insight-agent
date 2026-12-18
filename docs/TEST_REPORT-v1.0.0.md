# 测试验证报告（历史版本 1.0.0）

> **历史文档**：本报告对应 **1.0.0**，当时插件会扫描本地 `D:\dsh-plugin`。1.1.0 起已改为随插件包内置 Skill、不再扫描本地目录；当前版本的验证见 [TEST_REPORT.md](TEST_REPORT.md)。本文件仅作为 1.0.0 的历史测试记录保留。

测试时间：2026-12-18。运行环境：Windows，DeepSeek Harness **0.3.0-rc.4**（Desktop 安装），Node 24，模型网关 `huoshan / MiniMax-M4`（用户已配置的模型）。

## 1. 测试环境与分类

| 类别 | 含义 | 本报告中的标记 |
|---|---|---|
| 真实环境测试 | 在真实 DSH 进程（独立测试 Profile `insight-test`）中加载插件并由真实模型与真实子 Agent 执行 | **真实环境** |
| 真实数据测试 | 输入为用户工作区中的真实分析数据（只读） | **真实数据** |
| 构造样例测试 | 输入为明确标注的构造数据，仅验证工程逻辑 | **构造样例** |
| 模拟接口测试 | `node --test` 中用假的 llm / subagents / sessions 服务驱动引擎 | **模拟接口** |
| 尚未执行 | 本次未能在真实环境执行 | **未执行** |

- 插件安装方式：`dsh plugin --profile insight-test add D:\dsh-plugin-insight-agent`（官方插件管理机制，pnpm 链接），Profile 模板 `headless`。
- 测试数据目录：`D:\dsh-insight-data-test`（通过 `DSH_INSIGHT_DATA_DIR` 指定，不污染默认数据目录）。
- 权限：headless 测试使用 `DSH_PERMISSION_MODE=danger-full-access`（与用户 Desktop 默认预设一致）。
- 自动化测试：`node --test "test/*.test.mjs"` → **62 项全部通过**（单元测试 + 模拟接口的引擎集成测试）。
- 原始运行记录：`test/runs/*.ndjson`、`test/runs/*.summary.txt`。

> 说明：所有测试都在独立测试 Profile 中进行；用户的 `desktop` Profile、模型与网关配置、`D:\dsh-plugin` 下的 Skill 均未被修改（`D:\dsh-plugin` 今日修改文件数 0，7 个 SKILL.md 摘要与首次扫描一致）。

## 2. 场景测试结果

| # | 场景 | 类型 | 结果 | 证据 |
|---|---|---|---|---|
| 01 | 自动扫描 `D:\dsh-plugin` 并生成真实 Skill 清单 | 真实环境 | 通过 | `insight_skills(list)` 返回 7 个 Skill；`registry/skill_inventory.json`（75 KB）与 `skill_inventory.md`（24 KB）已生成 |
| 02 | 自然语言描述问题，自动匹配到正确的 Skill | 真实环境（构造样例 + 真实数据） | 通过 | CASE-0001 路由：`cluster-compare`(high) + `cpu-host-performance`(medium)，附可验证理由；CASE-0002 路由：`prof-compare`(high) + `cpu-host-performance`(high) |
| 03 | 同一问题需要多个 Skill 时制定多任务计划 | 真实环境 | 通过 | 两个任务，`parallel_tasks` 标注并行；路由结果见 `intermediate/route-round-1.json` |
| 04 | 至少两个真实子 Agent 同时运行，Agent ID 与执行时间重叠 | 真实环境 + 真实数据 | 通过 | CASE-0002：T01 `f3b2e35e-…` 04:26:36.355Z 起、473 s；T02 `1b58f6f6-…` 04:26:36.332Z 起、504 s；重叠 473 s，最大并行 2 |
| 05 | 子 Agent 正确加载分配的 Skill 并调用分析工具 | 真实环境 | 通过 | 子 Agent 任务书内含 SKILL.md 全文；`transcript.json` 记录 read/glob/grep/pwsh/write/structured_output 等真实工具调用；产出专项报告 |
| 06 | 单个子 Agent 失败时其他独立子 Agent 继续 | 模拟接口；真实环境部分验证 | 通过（模拟）；真实环境中 T02 因官方分析器在 763 MB trace 上超时为 `partial`，T01 仍 `completed` | `test/engine.fake.test.mjs`；CASE-0002 |
| 07 | 只提供部分日志，基于现有数据先分析 | 真实环境 | 通过 | CASE-0001 / CASE-0002 均在数据不完整时给出阶段性结论 |
| 08 | 环境信息不足时主动索要必要信息 | 真实环境 | 通过 | CASE-0002 结束于 `waiting_for_data`，3 项缺失数据含优先级、原因、假设、获取方式与替代数据 |
| 09 | 用户补充环境数据后继续诊断并调用新的 Skill | 真实环境 + 真实数据 | 通过 | 恢复原会话并补充 `D:\harness\work_cmp\A_stage`、`B_gpu_trace.json` 后，同一 Case 进入第 2 轮，路由新选择 `cluster-analysis`（多卡 Prof）与 `prof-compare`（原始 Prof），证据由 26 增至 47；详见 §3 |
| 10 | 需要 Host 专项测试时提供采集指导 | 真实环境 | 通过 | CASE-0002 缺失数据的 `howToCollect`：说明在 NPU 训练机（容器内）用 msprof、H20 用 torch.profiler、预期产物与回传内容 |
| 11 | 硬件异常线索时动态选择 BMC 等硬件诊断 Skill | 真实环境 + 构造样例 | 通过 | CASE-0004：路由选择 `ibmc-analyzer`(high) 并给出可验证理由；真实子 Agent 运行 322 s、13 条证据；详见 §3.2 |
| 12 | 用户明确表示无法提供某份日志后不再重复索要 | 真实环境 + 构造样例；模拟接口 | 通过（修复一处缺陷后） | CASE-0004：3 项请求被标记 `unavailable`，结论与报告不再索要；标点差异导致的重复登记已修复；详见 §3.3 |
| 13 | 新增 Skill 后刷新自动识别并进入路由候选 | 真实环境（构造样例 Skill） | 通过 | 配置第二个根目录后 `insight_skills(list)` 识别 8 个（含新增 `demo-skill`）；单元测试覆盖“新增/修改/删除”差异 |
| 14 | 不存在匹配 Skill 时进入通用分析并明确能力边界 | 真实环境 + 构造样例 | 通过 | CASE-0003（Node.js 内存泄漏）：路由 `generic_analysis`，`通用分析 Agent`（skill 为空），结论明确“数据不足、摘要为构造样本” |
| 15 | 两个子 Agent 结论矛盾时识别并复核 | 真实环境（识别）+ 模拟接口（复核 Agent） | 通过 | CASE-0002 复核模型列出 4 条分歧（3 条已解决并说明依据，1 条与用户陈述冲突保留）；续诊后报告仍明确列出“需人工复核的分歧”；专项复核 Agent 机制由模拟接口测试验证（含“复核模型选择 conclude 但仍有未解决分歧时也强制复核”） |
| 16 | 用户中断后恢复诊断任务 | 真实环境 | 通过 | 使用 `--session-id` 恢复原会话续诊（见 §3）；Case 状态、任务、证据、缺失数据均从磁盘恢复；工具调用超时后主 Agent 仍可用 `insight_status` / `insight_case` 取回完整状态 |
| 17 | 多个诊断任务之间数据相互隔离 | 真实环境 | 通过 | 3 个 Case 各自独立的 `case.json` / `task_plan.json` / `evidence.json` / `agents/` / `reports/` |
| 18 | 生成真实 Markdown、HTML、JSON 报告 | 真实环境 | 通过 | `reports/diagnosis_report_vN.md/html`、`diagnosis_result_vN.json` 及最新副本；示例见 `docs/examples/CASE-20261218-0002/` |
| 19 | Windows 中文路径及空格路径 | 真实环境 | 通过 | 构造数据含中文目录与带空格目录（`host data`）；单元测试覆盖中文/空格路径 |
| 20 | 插件安装、启用、停用、重新启动、卸载 | 真实环境 | 通过 | `plugin add` → 工具可用；`disabled: true` → 工具不可见；`plugin remove` → 工具不可见；再次 `plugin add` → 恢复；每次运行都是新进程（等同重启） |
| 21 | 普通非诊断对话不被拦截 | 真实环境 | 通过 | “解释二分查找”未调用任何智析工具、未创建 Case；强制调用 `insight_analyze("今天天气怎么样")` 返回“与诊断无关，未创建或修改诊断任务” |
| 22 | 模型网关并发受限或限流时排队、退避或降低并发 | 模拟接口；真实环境观察到一次超时重试 | 通过（模拟） | 单元测试覆盖限流退避与并发降低；真实运行中一次复核调用超时（5 分钟）后自动重试成功 |
| 23 | DSH 重启后插件仍能正常加载 | 真实环境 | 通过 | 每次 headless 运行都是全新 DSH 进程，插件均加载并恢复历史 Case |
| 24 | 原有 DSH 与 Skill 功能未受破坏 | 真实环境 | 通过 | `desktop` Profile 未安装本插件；`D:\dsh-plugin` 无文件被修改；测试 Profile 中其他原生工具正常工作 |

## 3. 续诊与动态重路由

### 3.1 CASE-0002 续诊（真实数据）

在原会话（`--session-id session-3aa8355f-…`）中补充：“NPU 原始 Prof 在 `D:\harness\work_cmp\A_stage`，GPU trace 在 `D:\harness\work_cmp\B_gpu_trace.json`”。主 Agent 调用 `insight_analyze(action=continue, case_id=CASE-20261218-0002)`，引擎自动识别新数据并继续**同一 Case**：

| 轮次 | 路由选择 | 任务与结果 |
|---|---|---|
| 1 | prof-compare(high) + cpu-host-performance(high)，并行 | T01 completed 473 s；T02 partial 504 s；重叠 473 s；证据 26 |
| 2 | cluster-analysis(high) + prof-compare(high) + cpu-host-performance(medium，依赖前两者) | T03 completed 521 s；**T04 timeout（600 s 任务时限，已中止）**；T05（cluster-analysis）completed 339 s，产出 Skill 原生 `performance_report.html`；**T06 因前置 T04 超时被取消**；证据 +21 |
| 3 | 复核结论为 `dispatch` 后再次路由，模型选择 `ask_user`（无新任务） | 工具调用达到 40 分钟工具时限被 DSH 中止；Case 状态已完整落盘 |

真实运行验证到的机制：

- **同一输入的重型任务串行**：T05 与 T04 都作用于 `A_stage`，T04 结束（超时）后 T05 才启动。
- **任务超时**：`timeout` 状态与“超过任务时限 10 min 0 s，已中止”。
- **依赖失败取消**：T06 标记 `cancelled`，原因“前置任务 T04 未成功（timeout），已跳过”。
- **证据累积与来源区分**：47 条证据（file / tool），复核引用 E027–E045。
- **动态调整方向**：T03 判定旧比对“per-step 直接相减无效”（两侧每 step 调用次数、token 数不同），复核据此推翻第 1 轮的“NPU 更快”结论，并把它列入“已排除”。
- **中断恢复**：工具超时后，主 Agent 通过 `insight_status`、`insight_case(agents/evidence/report)` 取回完整状态并生成阶段报告 v2。

发现并修复的问题：主 Agent 把工具名 `insight_analyze` 当作 Skill 传入 `preferred_skills`，引擎此前会强制加入（产生一个没有 SKILL.md 的伪 Skill 任务 T03）。现已改为**只接受已索引且启用的 Skill**，否则忽略并记录。

### 3.2 硬件线索 → BMC Skill（测试 11）

新会话：“这台服务器频繁出现 NPU 异常掉卡，偶尔伴随通信超时……BMC 一键收集日志在 `…\bmc\dump_info`”（构造样例）。

- 第 1 轮路由选择 `ibmc-analyzer`（high），理由：“输入路径就是 dump_info，且包含 eventlog.txt 和 sensor.csv，可直接验证 BMC 层的 NPU、PCIe、供电、散热、复位或链路异常”。
- 真实子 Agent `BMC 硬件健康 Agent`（Agent ID `21c0bc0f-…`）运行 322 s，产出 13 条证据；确认一次 NPU3 过温禁用事件，并指出“无时间戳的传感器快照不能作为掉卡结论”。
- 第 2 轮复核要求继续，路由动态转向 `issue-analyzer`（分析现有 plog）——该任务因**跨轮次依赖解析缺陷**被取消（已修复，见 §5）。
- 第 3 轮仍无新证据，引擎按“连续两轮没有有效新证据”规则以 `no_progress` 停止，状态为“已暂停”，并保留 4 项数据请求。
- 同时暴露“按数据形态自动判定已提供”的误判（把 BMC 事件日志当成 NPU 驱动/HCCL 日志），已收紧规则（见 §5）。

### 3.3 “无法提供”后不再重复索要（测试 12）

在同一会话中回复：“你要求的补充数据我都无法提供，请基于现有信息继续分析并给出阶段性结论。”

- 意图解释把该消息识别为 `cannot_provide`，引擎把对应请求标记为 `unavailable`（“用户表示无法提供”）：完整 BMC 一键收集包、HCCL 拓扑与 rank 映射、OS 侧掉卡时间线。
- 引擎继续跑完一轮后暂停，返回的结论与报告**没有再索要这些数据**；主 Agent 的回复也明确“下一步是深挖已有日志，而不是继续索要数据”。
- 同时发现一个缺陷：同一份数据换一种标点写法（`dmesg、npu-smi` 与 `dmesg / npu-smi`）会被当成新请求再次登记。已修复：名称归一化扩展到全角标点与斜杠，并加入二元组相似度匹配；按数据形态合并时要求“区分标记”（集群 A/B、节点号、正常/异常/基线等）一致，避免把集群 A 与集群 B 的同类数据误合并。

## 4. 真实运行的关键数据

| 指标 | CASE-0001（构造样例） | CASE-0002（真实数据） | CASE-0003（构造样例，通用分析） |
|---|---|---|---|
| 轮次 | 1 | 1 | 1 |
| 子 Agent | 2（串行：当时重型限流为 1） | 2（并行，重叠 473 s） | 1 |
| 证据 | 20 | 26（file 13 / tool 13） | — |
| 假设 | 12 | 12 | — |
| 缺失数据 | 14（旧逻辑误判为已提供，已修复） | 3 | 3 |
| 子 Agent token（in / out / cacheRead） | 31.6k/33.2k/388k；28.6k/36.4k/369k | 112.8k/45.2k/1.20M；163.5k/62.1k/2.58M | — |
| 引擎模型调用 | 3 | 3 | 3 |
| 结束状态 | waiting_for_data | waiting_for_data | waiting_for_data |
| 用时 | 约 25 分钟 | 约 15 分钟 | 约 16 分钟 |

## 5. 真实运行中发现并修复的问题

1. **`insight_analyze` 返回值不是无损 JSON**（工具结果被判无效）→ 增加 `toJsonSafe()` 清洗所有工具返回值。
2. **`insight_case` 的 `evidence` / `agents` 命令名不匹配** → 增加别名。
3. **缺失数据被“数据形态相同”误判为已提供**（CASE-0001 中 14 项被错误关闭）→ 仅泛指请求可按形态自动满足；带限定词的请求交由复核模型 `data_sufficiency` 判断。
4. **重型任务限流导致两个子 Agent 串行** → 默认 `maxHeavyScripts` 改为 2，并改为“作用于同一份输入的重型任务才串行”。
5. **计划文件并发写入竞争**（临时文件重名导致 rename 失败）→ 临时文件名唯一化 + 串行化保存。
6. **消息中的全角标点被并入路径**（出现 `…；NPU` 这样的伪路径）→ 路径提取在全角标点处截断。
7. **用户陈述重复**（同一事实不同措辞）→ 归一化包含匹配去重。
8. **“无法判断”被当作需要证据的结论降级** → 校验只作用于已确认/高可能/待验证/已排除。
9. **复核模型选择 conclude 但子 Agent 间仍有未解决分歧** → 强制先做一次专项复核。
10. **主控决策无超时**（CASE-0001 复核耗时约 8.5 分钟）→ 增加 `llmTimeoutMs`（默认 10 分钟）并精简复核提示词。
11. **profile 插件无法解析 `@deepseek-ai/schemastery` / `dsh-tools`** → 移除全部 DSH 运行时依赖（本地 `tool-kit.js` 校验入参；不导出 `Config`）。
12. **主 Agent 把工具名当作 Skill 指定**（`preferred_skills: ["insight_analyze"]`）→ 只接受已索引且启用的 Skill，否则忽略并记录。
13. **`llmTimeoutMs` / `rateLimitBackoffMs` 未进入设置字段**（导致实际超时仍为 5 分钟）→ 已加入设置字段。
14. **跨轮次依赖无法解析**：依赖上一轮任务的子任务永远不启动并被标记为“前置条件未满足”→ 调度器改为用完整任务表解析依赖。
15. **证据丢失来源 Skill / 子 Agent 归属**（默认来源被证据自带来源覆盖）→ 合并来源字段。
16. **低置信度的“带时间戳文本”被当作所需日志类型**（BMC 事件日志被当成 NPU 驱动日志）→ 形态命中只接受中高置信度数据集；扩展限定词；被再次索要的自动判定项会重新打开。
17. **同一份数据换标点写法被重复登记**（“无法提供”后仍可能再次索要）→ 名称归一化扩展 + 相似度匹配 + 区分标记一致性。

## 6. 未能验证的部分

- **Web UI 的可视化效果**：测试 Profile 的 Web 服务已成功发布插件的 Client 包（`__DSH_BOOT__` 中包含 `dsh-plugin-insight-agent` 条目，bundle 可匿名获取），但当前会话没有浏览器控制权限（Computer Use 授权超时），因此未能实际打开页面截图验证。已验证：Client 代码语法、模块清单、bundle 发布；未验证：slot 渲染、主题、交互。
- **Linux 环境**：未测试。
- **限流**：未在真实网关上触发限流，仅模拟。
- **子 Agent 失败重试**：真实环境中未出现可重试的失败。
