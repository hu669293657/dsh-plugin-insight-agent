# T01 专项报告：GPU(H20) ↔ NPU(Ascend) 算子比对产物解析

- 输入目录（只读）：`D:\harness\work_cmp\cmp_deepep_rank0_vs_h20`
- 角色（工作簿记录）：**Base = GPU H20**（`H20-256k-16k-no-fp8-swiglu-with-stack-step-5.pt.trace.json`，master-0 单进程 trace），**Comparison = NPU**（`1109_4.6s_deepep\...\rank_0\..._ascend_pt`，8 卡集群 rank_0，step 19）
- 本报告全部数值来自对 `chinese_csv\*.csv`、`compare_analysis_result.json`、`family_compare.json`、`gpu_families_verify.json` 的重新解析（脚本 `analyze_cmp.py` / `analyze_extra.py` / `shape_check.py`，结果 `t01_analysis.json`）

---

## 0. 最重要的结论（与用户陈述方向相反，需主控确认口径）

**该比对产物显示 NPU 单 step 比 H20 快，而不是慢。**

| 指标 | GPU(Base) | NPU(Comp) | NPU−GPU | NPU/GPU |
|---|---|---|---|---|
| E2E Time | 6773.08 ms | 4663.66 ms | **−2109.42 ms** | 0.689 |
| Computing Time | 5166.53 ms (76.3%) | 2930.95 ms (62.8%) | −2235.58 ms | 0.567 |
| Uncovered Communication | 849.46 ms (12.5%) | 809.54 ms (17.4%) | −39.92 ms | 0.953 |
| Free Time | 757.09 ms (11.2%) | 923.17 ms (19.8%) | **+166.08 ms** | 1.219 |
| └ 纯 Free（去掉 SDMA） | 491.80 ms | 923.17 ms | **+431.37 ms** | 1.877 |
| └ SDMA | 265.29 ms | 0 ms | −265.29 ms | 0 |

来源：`chinese_csv\总体性能比对.csv`（file）。因此"NPU 训练比 GPU 慢"这一用户线索**不能由这份比对产物支持**；要么真实慢的场景与本次采集不同（不同 step/并行切分/规模），要么 GPU 侧 E2E 被 profiler 与同步开销抬高（见 §5-j）。此结论必须由主控向用户澄清后再定性。

---

## 1. NPU 相对 H20 的真实劣化项（按增量排序）

| # | 项 | GPU | NPU | 增量 | 证据/口径 |
|---|---|---|---|---|---|
| 1 | 纯 Free（设备空转） | 491.80 ms | 923.17 ms | **+431.37 ms** | 总体性能比对.csv L33-35（file） |
| 2 | `_swiglu_bf16_backward_kernel` | 96 次 / 31.9 ms（0.332 ms/次） | 96 次 / 302.6 ms（3.152 ms/次） | **+270.7 ms，单次 9.49×** | family_compare.json（tool）；两侧**同名同次数**，是可信度最高的真实差异 |
| 3 | allreduce 集合通信 | 6 次 / 138.17 ms | 6 次 / 312.83 ms | **+174.7 ms（2.26×）** | GPU=ncclDevKernel_AllReduce f32 5 次 98.01 + u32 1 次 40.16；NPU=通信比对.csv L19-21 |
| 4 | Host `aten::copy_` self | 2125 次 / 11.63 ms | 2664 次 / **1513.47 ms**（0.568 ms/次） | **+1501.8 ms（Host）** | API比对.csv L12（file） |
| 5 | 数据搬运/Cast 族（device） | 6610 次 / 119.2 ms | 1559 次 / 200.6 ms | +81.4 ms | family_compare.json；NPU `Cast` 535 次 106.4 ms |
| 6 | 优化器 Host self | 无对应 API | `Muon.step` 2 次 724.50 ms + `MMQAdamW.step` 2 次 286.79 ms | +1011.3 ms（Host） | API比对.csv |
| 7 | reducescatter | 22 次 / 7.45 ms | 22 次 / 18.15 ms | +10.7 ms（2.44×） | GPU 20 bf16 + 2 f32 |
| 8 | `_k_rms_norm_forward_kernel` | 96 次 0.166 ms/次 | 96 次 0.243 ms/次 | 单次 1.47× | 同名同次数 |
| 9 | `_swiglu_bf16_kernel`（fwd） | 240 次 0.242 ms/次 | 210 次 0.361 ms/次 | 单次 1.49×，**次数 240 vs 210 不一致** | 次数差异属伪差异成分 |

NPU 的优势项（解释 E2E 领先）：稠密 GEMM 1369.9 vs 3357.8 ms（0.41×，含 GPU 侧 FA-bwd 111.3 ms 误归入）、优化器 device 140.7 vs 927.2 ms（0.15×）、DeepEP dispatch（MoeEpDispatch+Epilogue 207.9 ms vs GPU dispatch_impl 459.0 ms）、allgather 66.0 vs 86.0 ms、batchsendrecv 268.3 vs 617.8 ms。

---

## 2. 假设验证

| 假设 | 结论 | 依据 |
|---|---|---|
| H1 NPU 增量由少数高占比/异常次数 Device kernel 造成 | **部分成立** | 最大单点为 `_swiglu_bf16_backward_kernel`（+270.7 ms，占 NPU device 8.9%）；但端到端方向是 NPU 更快，"增量"只存在于局部算子 |
| H2 Host API/下发/同步/overlap 造成 NPU 空闲 | **成立（最强证据）** | 纯 Free +431.4 ms；NPU `aten::copy_` self 1513.5 ms 而其 **device 仅 15.59 ms（20 次）**，GPU 同名算子 device 281.07 ms（67 次）→ 拷贝在 NPU 上落在 Host 侧；`aten::_local_scalar_dense` 322 次 278.41 ms、`Event::synchronize` 11 次 133.37 ms |
| H3 DeepEP/HCCL、拷贝、类型转换、布局变换是主要额外耗时 | **部分成立** | 通信总量 809.5 vs 849.5 ms 基本持平；allreduce/reducescatter 劣化、batchsendrecv/allgather 改善；Cast 族 +81.4 ms；alltoallv 2 次 144.28 ms 为 NPU 独有 |
| H4 差异来自异名/拆核/未匹配/step-shape-精度不一致 | **成立，且是本产物最大的问题** | 见 §3：算子级匹配仅覆盖 GPU 6.0% / NPU 3.0% 的 device 时间；通信 100% 未匹配；NPU 明细 dtype 全 N/A |

---

## 3. 伪差异清单（本任务核心产出）

| 编号 | 伪差异 | 量化证据 | 影响 |
|---|---|---|---|
| PD-1 | **算子统计比对几乎全未匹配** | 160 行中仅 28 行两侧非零，覆盖 GPU 311.21 ms（占 GPU Computing 5166.53 的 **6.0%**）、NPU 87.34 ms（**3.0%**）；NPU-only 57 行 3126.06 ms（占该表 NPU 合计 3213.4 的 **97.3%**）；GPU-only 15 行 2495.54 ms | `compare_analysis_result.json` 的"Top10 劣化算子 / 集中度 631%"全部是 base=0 的"新增项"，无性能含义 |
| PD-2 | **GPU device 时间大量未归属** | 该表 GPU 合计 2806.75 ms，仅为 Computing 5166.53 ms 的 **54.3%**；GPU 侧 2495.54 ms 集中在 15 个 `Pipeline::dualpipev(...)` 标记行（每行 109~277 个 kernel） | GPU 侧无法做算子级下钻；CUDA Graph 重放（`cudaGraphLaunch` 3 次 host self 1219.78 ms）内 kernel 无法关联框架算子 |
| PD-3 | **通信比对 100% 未匹配** | GPU 侧被聚合成单行 `nccldevkernel`（101 次 849.46 ms），NPU 侧按 allgather/reducescatter/batchsendrecv/allreduce/alltoallv 分 5 行 | 工具输出"nccldevkernel 849457us→0，极端改善"是**假结论**；真实对比应按集合通信类型重配（见 §4） |
| PD-4 | **异名** | 优化器：NPU `Optimizer.step#Muon.step`/`MMQAdamW.step` vs GPU `_update_momentum_and_grad_kern`/`_update_params_kernel_graph`/`_cpu_adam_graph_kernel`；`DeepEPDispatch.forward`(GPU host self 1300.34 ms) vs `_FusedDispatch`(NPU host self 259.36 ms) | 优化器与 dispatch 的"GPU 慢/无"结论不可直接采信 |
| PD-5 | **拆核/粒度不同** | NPU `Optimizer.step#Muon.step` 2 次调用拆出 **245 个 kernel**（明细行）；`_MMQKernelsLinearCrossEntropyBackward` 8 次调用每行 **96 个 kernel**；GPU 侧 FA-bwd（cutlass FlashAttnBwdSm90，28 次 111.28 ms）被归入"稠密 GEMM"族 | `family_compare.json` 中 GPU Attention=0、GPU GEMM=3357.8 ms，与 `compare_summary_CN.md` 的 111.3/3246.5 ms 不一致（人工重分类） |
| PD-6 | **调用次数不一致** | FA bwd GPU 28 次 vs NPU 48 次；`_swiglu_bf16_kernel` 240 vs 210；`_update_momentum_and_grad_kern` 3099 vs 171；batchsendrecv GPU 11 vs NPU 9；NPU 独有 alltoallv 2 次 144.28 ms | 总量对比必须同时说明次数；单次对比更可靠 |
| PD-7 | **精度无法比对** | `算子明细比对.csv` 中 NPU 侧 `输入类型` **8492/8492 行全为 N/A**（GPU 侧仅 320 行为 N/A） | H4 中"精度不一致"分支**无法验证** |
| PD-8 | **形状匹配不严格** | 明细 658 个匹配行中 300 行形状整数集合不同（如 `aten::to` GPU `[[16384]]` vs NPU `16256`），但仅占 91.6 us / 10.7 us；358 行形状一致（260.9 ms / 78.0 ms） | 形状差异对 matched 子集耗时影响可忽略；说明比对**未开启 `--use_input_shape`**，按名字配对 |
| PD-9 | **内存维度不可用** | `内存统计比对.csv` 160 行两侧分配内存/耗时全为 0（`nonzero_rows=0`） | 不能得出"内存无差异"结论 |
| PD-10 | **缺失 Sheet** | 工作簿仅 7 个 Sheet；`KernelCompare`/`KernelTypeCompare`（仅 NPU vs NPU）与 `ModuleCompare*` 均不存在 | 无 kernel 级与模块级可比数据 |
| PD-11 | **两侧 E2E 含膨胀** | 两侧均带 `Not minimal profiling`；GPU host 阻塞：`cudaEventSynchronize` 11 次 1620.04 ms + `cudaGraphLaunch` 3 次 1219.78 ms = **2839.8 ms** | GPU E2E 偏大，"NPU 快 31%"的绝对值不可直接引用 |
| PD-12 | **NPU device 合计超出 Computing** | 算子统计表 NPU 合计 3213.4 ms > Computing 2930.95 ms（+282.5 ms） | 存在嵌套算子重复计或跨 stream 重叠，不能把该表当唯一时间账 |

---

## 4. 可信的同类对照（重配后）

集合通信（按类型重配，次数高度一致 → 说明两侧并行结构相同）：

| 集合通信 | NPU | GPU(NCCL) | NPU/GPU |
|---|---|---|---|
| allgather | 62 次 / 66.02 ms | 62 次 / 86.03 ms | 0.77 |
| allreduce | 6 次 / 312.83 ms | 6 次（5×f32 + 1×u32）/ 138.17 ms | **2.26** |
| reducescatter | 22 次 / 18.15 ms | 22 次（20×bf16 + 2×f32）/ 7.45 ms | **2.44** |
| batchsendrecv / SendRecv | 9 次 / 268.25 ms | 11 次 / 617.81 ms | 0.43 |
| alltoallv | 2 次 / 144.28 ms | 无对应 kernel | — |
| 合计 | 809.53 ms | 849.46 ms | 0.95 |

同名自定义 kernel 单次对照（同名同次数的为可信项）：

| kernel | NPU | GPU | 单次 NPU/GPU |
|---|---|---|---|
| `_swiglu_bf16_backward_kernel` | 96 次 3.152 ms | 96 次 0.332 ms | **9.49** |
| `_swiglu_bf16_kernel` | 210 次 0.361 ms | 240 次 0.242 ms | 1.49 |
| `_k_rms_norm_forward_kernel` | 96 次 0.243 ms | 96 次 0.166 ms | 1.47 |
| `_residual_add_rms_norm_forward_kernel` | 48 次 0.275 ms | 48 次 0.242 ms | 1.14 |
| `_hidden_states_mul_probs_kernel` | 96 次 0.263 ms | 96 次 0.454 ms | 0.58 |
| `_residual_add_rms_norm_backward_kernel` | 84 次 0.177 ms | 84 次 0.308 ms | 0.58 |
| `_qkv_part_rope_kernel` | 144 次 0.109 ms | 144 次 0.304 ms | 0.36 |
| `_hidden_state_mul_probs_bwd` | 48 次 0.398 ms | 48 次 1.640 ms | 0.24 |
| `_update_momentum_and_grad_kern` | 171 次 0.353 ms | 3099 次 0.113 ms | 3.12（次数差 18×，粒度不同） |

Host API（self 合计 GPU 6694.6 ms / NPU 4145.8 ms；调用次数 96,994 / 93,259）：

| API | GPU | NPU |
|---|---|---|
| `aten::copy_` | 2125 次 self 11.63 ms | 2664 次 self **1513.47 ms** |
| `aten::to` / `_to_copy` | 537 / 454 次，total 23.95 / 23.39 ms | 1198 / 1107 次，total **1522.28 / 1519.35 ms** |
| `aten::_local_scalar_dense` | 168 次 self 0.25 ms | 322 次 self **278.41 ms** |
| `Event::synchronize` / `cudaEventSynchronize` | 11 次 1620.04 ms | 11 次 133.37 ms |
| `cudaGraphLaunch` | 3 次 1219.78 ms | 无 |
| `empty_tensor` | 无 | 8948 次 43.62 ms |

---

## 5. 与既有 `compare_summary_CN.md` / `compare_analysis_result.json` 的不一致（需主控注意）

1. **通信等待占比**：summary 称"NPU 809.5 ms 通信中传输仅 15 ms、98% 是等待"；但同一 compare 的 `总体性能比对.csv` 分组显示 **Wait 581.45 ms（71.8%）/ Transmit 228.09 ms（28.2%）**，合计 809.54 ms 自洽。两者口径不同，summary 的 1.9% 传输占比在本产物中无法复现。
2. **GPU Attention / GEMM**：summary 表中 GPU Attention 111.3 ms、GEMM 3246.5 ms，而 `family_compare.json` 为 Attention 0、GEMM 3357.8 ms；111.3 ms 实为 `gpu_families_verify.json` 中被归入 GEMM 族的 cutlass FlashAttnBwdSm90（28 次 111.28 ms）。
3. **解析器漏读**：`compare_analysis_result.json` 的 `operator_compare.total_rows = 0`，但 `OperatorCompare` 实际有 8952 个数据行（xlsx max_row 8955）。
4. **内存结论措辞**：`zero_memory_note` 写"可能为 NPU vs NPU 无内存差异场景"，与本次 NPU vs GPU 的角色不符。

---

## 6. 局限与缺失数据

- 本任务只使用比对产物目录；未读取 NPU 原始 `op_statistic.csv` / `communication.json` / `step_trace_time.csv`（路径在微信本地目录，不在可访问范围），也未使用 Host 采集包 `D:\harness\work\pkg_win`（属其他子 Agent）。
- 无 kernel 级（KernelCompare）与模块级（ModuleCompare）数据；无内存数据；NPU dtype 全缺失。
- GPU 侧 device 时间 45.7% 未归属到算子，NPU 侧算子表存在 282.5 ms 重复/重叠，两侧"算子总账"都不可直接相加。
- 无法验证"NPU 更慢"的真实场景：需要用户确认两侧是否为同一模型/同一 batch/同一 TP-EP 切分/同一 step 类型。

## 7. 建议动作（需用户授权的均标注）

1. **（需用户确认）** 澄清"慢"的场景与本比对是否同一配置；若是同一配置，则本产物不支持"NPU 慢"，应改为分析 NPU 的局部劣化项。
2. **（需用户授权，重新采集）** 用 `--use_input_shape --enable_kernel_compare` 无法跨平台，需改为：两侧各自导出 `kernel_details.csv` + `op_statistic.csv` 后按算子族/形状重配（本次已用 `family_compare.py` 思路，可复用）。
3. 优先修 `_swiglu_bf16_backward_kernel`（96 次、3.15 ms/次、9.49×）：核对输入是否连续、是否与 `_SwigluAndGroupGemmBackward` 融合、dtype 是否 bf16。
4. 排查 NPU `aten::copy_` 1513 ms Host self（device 仅 15.6 ms）：确认是否为 H2D/D2H 同步拷贝或隐式 dtype 转换，考虑异步化/消除。
5. 消除 `.item()` 同步：`_local_scalar_dense` 322 次 278.4 ms + `Event::synchronize` 11 次 133.4 ms。
6. allreduce 6 次 312.8 ms（GPU 138.2 ms）：先查是否为等待（负载不均/同步点），而非带宽。
