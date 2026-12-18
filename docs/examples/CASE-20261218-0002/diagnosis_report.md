# 智析诊断报告 · CASE-20261218-0002

> 报告版本 v1 · 生成时间 2026-12-18T04:38:14.601Z · 状态：waiting_for_data

## 一、问题概述

- 用户问题：同一模型的 NPU 训练比 GPU 慢，帮我分析为什么。GPU/NPU 算子比对结果：D:\harness\work_cmp\cmp_deepep_rank0_vs_h20；NPU 所在机器的 Host 采集包：D:\harness\work\pkg_win
- 建立时间：2026-12-18T04:23:39.463Z
- 诊断轮次：1；子 Agent 任务：2；证据：26 条

## 二、诊断结论摘要

现有证据不足以解释用户所述“同一模型 NPU 训练比 GPU 慢”。现有比对样本反而显示 NPU 单 step E2E 为 4663.66 ms、H20 为 6773.08 ms，NPU 约为 0.689×（E001）；但算子与通信匹配覆盖极低、NPU dtype 缺失，不能据此做全局算子归因（E002、E004、E008）。Host 包来自另一套 host_stress_train 负载，且 trace 仅覆盖 1 秒并存在大量 overrun，不能用于解释该比对（E013、E020）。当前只能确认若干局部 NPU 劣化：_swiglu_bf16_backward_kernel、allreduce/reducescatter，以及 Host 侧 copy_/to/_to_copy 开销（E005、E006、E007）；它们与用户实际慢场景的关联尚未建立，因此目前没有可确认的全局根因。

| 根因 | 确认程度 | 证据 | 影响范围 |
|---|---|---|---|
| _swiglu_bf16_backward_kernel 是现有样本中约 270.7 ms 的直接局部耗时贡献项，但其内部根因未确定 | 已确认 | E005 | 仅确认对当前 NPU device 时间约 8.9% 的局部影响；没有证据证明它是用户实际慢场景的全局根因。 |
| Host 侧 copy_/类型转换/标量同步可能造成下发断流并贡献 Free Time | 待验证 | E001, E007 | 可能解释现有样本中纯 Free 增加 431.37 ms 的一部分，但当前无法量化，也不能排除 profiler 嵌套计时或异步等待。 |
| allreduce/reducescatter 劣化可能来自等待、rank 负载不均或同步点位置 | 待验证 | E006, E010 | 现有样本中 allreduce 增加约 174.66 ms、reducescatter 增加约 10.70 ms；尚不能归因于带宽或通信算法。 |

## 三、用户环境及业务信息

用户陈述（未经日志验证，仅作为线索）：
- 同一模型的 NPU 训练比 GPU 慢（2026-12-18T04:23:39.746Z）

## 四、输入数据与完整性说明

- D:\harness\work_cmp\cmp_deepep_rank0_vs_h20（目录，17 个文件，5.0 MB，时间范围 2026-11-09T09:35:23 ~ 2026-11-09T09:40:43）
  - Prof 比对结果 @ D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx（1 文件，1.2 MB，置信度 high）
  - Prof 比对结果 @ D:\harness\work_cmp\cmp_deepep_rank0_vs_h20（3 文件，1.1 MB，置信度 high）
  - 设备/系统/框架日志 @ D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv（7 文件，2.7 MB，置信度 medium）
  - 设备/系统/框架日志 @ D:\harness\work_cmp\cmp_deepep_rank0_vs_h20（5 文件，40.8 KB，置信度 medium）
- D:\harness\work\pkg_win（目录，982 个文件，992.5 MB，时间范围 2026-11-23T11:35:03 ~ 2026-11-23T16:53:16）
  - Host 快照/Trace @ D:\harness\work\pkg_win（7 文件，755.8 MB，置信度 high）
  - Host 快照/Trace @ D:\harness\work\pkg_win\hostbound\environment\host（1 文件，2 B，置信度 high）
  - Host 快照/Trace @ D:\harness\work\pkg_win\hostbound（317 文件，235.7 MB，置信度 medium）
  - 设备/系统/框架日志 @ D:\harness\work\pkg_win\hostbound\environment（18 文件，320.0 KB，置信度 medium）
  - 设备/系统/框架日志 @ D:\harness\work\pkg_win\hostbound（5 文件，249.9 KB，置信度 medium）
  - Host 快照/Trace @ D:\harness\work\pkg_win\hostbound\trace_stats（640 文件，91.1 KB，置信度 medium）
  - 设备/系统/框架日志 @ D:\harness\work\pkg_win\hostbound\environment\ascend（5 文件，1.2 KB，置信度 medium）
  - 设备/系统/框架日志 @ D:\harness\work\pkg_win\hostbound\environment\host（7 文件，243 B，置信度 medium）
- D:\harness\work_cmp\cmp_deepep_rank0_vs_h20；NPU：不可用（路径不存在或不可访问: ENOENT）

## 五、诊断流程

### 第 1 轮（2026-12-18T04:23:39.756Z ~ 2026-12-18T04:38:14.583Z）

- 意图：定位该模型在 NPU 上训练相对 H20 GPU 更慢的主要性能瓶颈，并给出可验证的根因。
- 场景：训练；领域：昇腾 NPU/GPU 异构性能、算子与 Host 瓶颈诊断
- 选择的 Skill：prof-compare（high：比对目录含 performance_comparison_result_20261109093518.xlsx、compare_chinese_result.xlsx、算子明细/API/内存 CSV及 compare_analysis_result.json，足以先量化 GPU/NPU 差异。）；cpu-host-performance（high：pkg_win 含约 317 个 hostbound 文件、640 个 trace_stats 文件，以及 cpufreq、cpuinfo、interrupts、NUMA、NPU SMI 和 PID 映射，直接覆盖 Host 性能诊断所需证据。）
- 识别到缺失数据：与 GPU/NPU 比对同一次训练窗口的 NPU Host/Prof 时间映射、H20 GPU 所在 Host 的同负载基线
- 结果：waiting_for_data


## 六、使用的 Skill 及子 Agent

| 任务 | Agent | Skill | 状态 | 用时 | Agent ID | 开始 | 结束 |
|---|---|---|---|---|---|---|---|
| T01 | GPU/NPU 算子比对 Agent | prof-compare | 已完成 | 7 min 53 s | f3b2e35e-139c-4b7e-a01c-09db4fb19256 | 2026-12-18T04:26:36.355Z | 2026-12-18T04:34:29.563Z |
| T02 | Host 性能分析 Agent | cpu-host-performance | 部分完成 | 8 min 24 s | 1b58f6f6-e123-4442-94e1-8741bdd338f1 | 2026-12-18T04:26:36.332Z | 2026-12-18T04:35:00.784Z |

并行执行证据：最大同时运行 2 个子 Agent；重叠区间 1 对。
- T01 与 T02 重叠 7 min 53 s

### T01 · GPU/NPU 算子比对 Agent

- 目标：解析现有比对产物，按端到端、Host API、Device kernel、算子、通信和内存维度分解 NPU 相对 H20 的耗时增量，定位贡献最大的算子或阶段，并识别未匹配、异名、拆核或形状/精度不一致造成的伪差异。
- 选择理由：比对目录含 performance_comparison_result_20261109093518.xlsx、compare_chinese_result.xlsx、算子明细/API/内存 CSV及 compare_analysis_result.json，足以先量化 GPU/NPU 差异。
- 输入：D:\harness\work_cmp\cmp_deepep_rank0_vs_h20；D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\performance_comparison_result_20261109093518.xlsx；D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\compare_analysis_result.json；D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\compare_summary_CN.md；D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\compare_chinese_result.xlsx；D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\算子明细比对.csv；D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\API比对.csv；D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\总体性能比对.csv
- 关键发现：
  - 【方向性】该比对产物显示 NPU 单 step E2E 4663.66 ms vs H20 6773.08 ms，NPU 快 2109.42 ms（0.689×），与用户“NPU 更慢”的线索方向相反；差异几乎全部来自计算维度（−2235.58 ms），唯一劣化维度是 Free Time +166.08 ms（纯 Free +431.37 ms）。来源：总体性能比对.csv。
  - 【最大单点真实劣化】_swiglu_bf16_backward_kernel 两侧同名同次数（96 vs 96），NPU 302.6 ms（3.152 ms/次）vs GPU 31.9 ms（0.332 ms/次），单次慢 9.49×，增量 +270.7 ms，占 NPU device 时间约 8.9%。来源：family_compare.json。
  - 【通信】按集合通信类型重配后次数高度一致（allgather 62/62、allreduce 6/6、reducescatter 22/22），说明两侧并行结构相同；NPU allreduce 312.83 ms vs GPU 138.17 ms（2.26×，+174.7 ms）、reducescatter 18.15 vs 7.45 ms（2.44×）为真实劣化，batchsendrecv 268.25 vs 617.81 ms（0.43×）与 allgather 66.02 vs 86.03 ms 为 NPU 优势；NPU 另有 alltoallv 2 次 144.28 ms 在 GPU NCCL 列表中无对应 kernel。
  - 【Host 侧】NPU aten::copy_ 2664 次 self 1513.47 ms（0.568 ms/次）vs GPU 2125 次 self 11.63 ms；aten::to/_to_copy 1198/1107 次 total 1522.28/1519.35 ms；aten::_local_scalar_dense 322 次 278.41 ms；Event::synchronize 11 次 133.37 ms。GPU 侧对应的是 cudaEventSynchronize 11 次 1620.04 ms + cudaGraphLaunch 3 次 1219.78 ms。
  - 【Host/Device 归属错位】aten::copy_ 在 GPU 侧体现为 device 时间 281.07 ms（67 次），在 NPU 侧 device 仅 15.59 ms（20 次）却对应 1513.47 ms Host self —— 拷贝在 NPU 上落在 Host 侧，是 923 ms 设备空转的最可能来源（推断）。
  - 【伪差异-未匹配】算子统计比对 160 行中仅 28 行两侧非零，覆盖 GPU 311.21 ms（占 GPU Computing 的 6.0%）与 NPU 87.34 ms（3.0%）；97.3% 的 NPU device 时间落在 base=0 的行；GPU 侧 2495.54 ms 集中在 15 个 Pipeline::dualpipev 标记行。因此“Top10 劣化算子/集中度 631%”无性能含义。
  - 【伪差异-GPU 归属缺失】算子统计表 GPU 合计 2806.75 ms，仅为 GPU Computing 5166.53 ms 的 54.3%；其余主要在 CUDA Graph 重放内（cudaGraphLaunch 3 次 host self 1219.78 ms），无法按算子归属；NPU 侧该表合计 3213.4 ms 反而超出 Computing 2930.95 ms 达 282.5 ms（嵌套重复计或跨 stream 重叠）。
  - 【伪差异-通信】通信比对 GPU 侧被聚合成单行 nccldevkernel（101 次 849.46 ms），NPU 侧为 5 个具名算子（合计 809.54 ms），100% 未匹配；工具输出的“nccldevkernel 849457us→0 极端改善”是假结论。
  - 【伪差异-异名/拆核】优化器 NPU 为 Optimizer.step#Muon.step（2 次调用拆出 245 个 kernel）/MMQAdamW.step，GPU 为 _update_momentum_and_grad_kern(3099)+_update_params_kernel_graph(3099)+_cpu_adam_graph_kernel(67)；dispatch 在 GPU 记为 DeepEPDispatch.forward（host self 1300.34 ms），NPU 记为 _FusedDispatch（host self 259.36 ms）。
  - 【伪差异-次数不一致】FA bwd GPU 28 次 vs NPU 48 次；_swiglu_bf16_kernel 240 vs 210；_update_momentum_and_grad_kern 3099 vs 171；batchsendrecv 11 vs 9。总量对比必须同时说明次数。
  - 【伪差异-精度不可比】算子明细比对 NPU 侧“输入类型”8492/8492 行全为 N/A（GPU 侧仅 320 行为 N/A），精度一致性无法验证。
  - 【伪差异-形状】明细 658 个匹配行中 300 行形状不同（如 aten::to GPU [[16384]] vs NPU 16256），但仅占 91.6 us / 10.7 us，可忽略；说明比对未开启 --use_input_shape，按名字配对。
  - 【维度不可用】内存统计比对 160 行两侧分配内存/耗时全为 0；KernelCompare/KernelTypeCompare（仅 NPU vs NPU）与 ModuleCompare* 缺失，工作簿仅 7 个 Sheet。
  - 【与既有结论冲突】compare_summary_CN.md 称 NPU 通信“传输仅 15 ms、98% 是等待”，但同一 compare 的 OverallMetrics 分组为 Wait 581.45 ms（71.8%）/ Transmit 228.09 ms（28.2%）；summary 的 GPU Attention 111.3 ms / GEMM 3246.5 ms 与 family_compare.json（Attention 0 / GEMM 3357.8 ms）不一致，111.3 ms 实为被归入 GEMM 族的 cutlass FlashAttnBwdSm90（28 次）。
  - 【解析器问题】compare_analysis_result.json 的 operator_compare.total_rows=0，但 OperatorCompare 实际有 8952 数据行；memory zero note 误写为“NPU vs NPU 场景”。
- 局限：只使用比对产物目录；NPU 原始 op_statistic.csv / communication.json / step_trace_time.csv 位于微信本地路径，不在可访问范围，未能核对。；未使用 Host 采集包 D:\harness\work\pkg_win（属其他子 Agent 范围）。；无 kernel 级（KernelCompare）与模块级（ModuleCompare）数据；无内存数据；NPU 侧 dtype 全缺失，精度一致性无法验证。；GPU 侧 device 时间 45.7% 未归属到算子，NPU 侧算子表存在 282.5 ms 重复/重叠，两侧“算子总账”都不能直接相加。；两侧 E2E 均带 Not minimal profiling，GPU 侧含 2839.8 ms host 阻塞（cudaEventSynchronize + cudaGraphLaunch），绝对值不可直接引用。；GPU 为 master-0 单进程 trace、NPU 为 8 卡 rank_0；step 不同（GPU step-5 / NPU step-19）；文件名提示 GPU 为 256k-16k 配置，工作量是否完全一致未能验证。；本任务的“真实差异 vs 伪差异”判定中，H2 的因果链（copy_ → 设备空转）为推断，未经 trace 时间轴验证。
- 产出文件：D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\result.md；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\t01_analysis.json；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\analyze_cmp.py；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\analyze_extra.py；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\shape_check.py

### T02 · Host 性能分析 Agent

- 目标：判断 NPU 训练是否受到 CPU 频率、调度等待、NUMA/亲和性、IRQ、Python GIL、DataLoader、ACL/HCCL 线程或 Host/Device overlap 影响，并量化可归因于业务 Rank 的等待、抢占和跨 NUMA 开销。
- 选择理由：pkg_win 含约 317 个 hostbound 文件、640 个 trace_stats 文件，以及 cpufreq、cpuinfo、interrupts、NUMA、NPU SMI 和 PID 映射，直接覆盖 Host 性能诊断所需证据。
- 输入：D:\harness\work\pkg_win；D:\harness\work\pkg_win\collection_manifest.json；D:\harness\work\pkg_win\hostbound；D:\harness\work\pkg_win\hostbound\environment；D:\harness\work\pkg_win\hostbound\trace_stats；D:\harness\work\pkg_win\hostbound\npu_smi_info.txt；D:\harness\work\pkg_win\hostbound\npu_smi_map.txt
- 关键发现：
  - 【H5 成立】Host 采集包的业务是 host_stress_train/train.py（torchrun 16 卡 DP16/PP1/TP1，16:33:10 启动，16:50:37 采集），与比对目录 cmp_deepep_rank0_vs_h20（DeepEP rank0 vs H20）不是同一模型/负载；本 Host 证据不能直接解释已有算子比对结果。
  - 【H1 排除】320 个 cpufreq policy 全部 performance，scaling_max_freq=cpuinfo_max_freq=3,000,000 kHz；窗口内时间加权平均频率 min 2,997,273 / mean 2,999,335 / max 3,000,556 kHz，低于 90% 满频时间占比 >5% 的 policy 数为 0；640 CPU 全部在线。（固件/BMC 功耗策略未采集）
  - 【H2 部分成立】16 个 rank 与 torchrun 全程 affinity 0-639、cpuset 0-639、mems 0-7，即完全没有绑核；但 trace 1 s 窗口内业务线程跨 NUMA 迁移仅 11 次，落在 16 个 NPU SQ 中断核上的运行时间仅 0.051 s（0.22%），未见跨 NUMA 抖动。NPU→CPU 硬件亲和未采集（A3 机型，npu_smi_map 无 CPU Affinity 列），无法判定「观测 NUMA → 亲和 NUMA」。
  - 【内存页偏斜】16 个 rank 的 numa_maps 页分布：node2 39.4%、node5 15.3%、node1 11.6%、node6 8.9%、node0 7.2%、node3 6.7%、node7 6.1%、node4 4.6%，且 kernel.numa_balancing=0（autoNUMA 关闭）。按 Skill 规则只能作为潜在配置风险，页分布本身不能证明远端访存流量。
  - 【H3 IRQ 已观测】16 条 sq_send_trigger_irq 各 100% 集中在单个 CPU，速率 13,955–17,178 次/秒（/proc/interrupts 差分，约 44.4 s 窗口，合计约 1130 万次）；trace 1 s 窗口内这些核硬中断占 28.6–37.3%，任务时间主要被 unbound kworker（kworker/u1280:x / u1289:x，最高 0.884 s/s）与 dev3_sq_task(cpu80)、dev7_sq_task(cpu426) 占据，业务线程几乎不出现在这些核上。
  - 【IRQ 核 NUMA 分布不均（待验证）】16 个 SQ 中断核在 8 个 NUMA 节点上为 node0:1(18)、node1:3(80/95/156)、node2:1(200)、node3:3(251/291/292)、node4:1(365)、node5:5(411/416/426/430/449)、node6:2(540/550)、node7:0；均匀应为每节点 2 个。缺 IRQ→设备→NUMA 映射，暂不能定性。
  - 【调度等待可忽略】业务线程唤醒→切换延迟 n=602,831，P50 2 µs / P90 3 µs / P99 5 µs / 均值 2.59 µs / 最大 238.8 ms，>1 ms 仅 3 次、>10 ms 仅 2 次；schedstat 全机 run_delay 合计 10.5 s vs rq_cpu_time 2309.9 s（等待占比 0.45%），单核最大 cpu330 等待 267 ms（3.87%）。
  - 【抢占集中在 acl_thread】业务线程 1 s 内 R+ 被抢占 24,862 次，99.7% 发生在 acl_thread（14 个线程）；但这些线程本身切换频率极高（acl_thread 311,217 次/秒、平均时间片 21.6 µs；release_thread 251,740 次/秒、平均 6.4 µs），唤醒后 2–5 µs 即上核，属高频短任务而非排队饥饿。
  - 【Host 资源无压力】/proc/stat 差分（约 44.4 s）：idle 91.22%、user 3.17%、system 4.40%、irq 1.12%、softirq 0.09%、iowait 0.00%、steal 0.00%；平均单核忙碌 8.80%，单核最高 69.71%（cpu292，irq+softirq 36.31%）；容器 cpu.cfs_quota_us=-1、nr_throttled=0、throttled_time=0，内存限额无限（已用 94.7 GB）。
  - 【H4 无法确认】设备侧 npu-smi AICore% 起始 42/42/42/36/11/0/0/34…，结束 41/34/1/0/1/1/18/25/31/35/26/33/30/30/30/41（平均约 26–30%，NPU1/NPU2 共 4 个 die 仅 0–1%）；但包内无 msprof/CANN Device 时间线，无法建立 Device 空泡与 Host 等待的同窗对齐，按 Skill 规则只能表述为「Host 侧风险/疑似」。HCCL 线程（Hccl_HeartBeat 合计 0.062 s、32 个 hccl_watchdog_t 合计 0.001 s）未占用关键 CPU。
  - 【DataLoader 不存在 / GIL 无数据】每个 rank 89 个线程为 Hccl_ThrdManage(36)/AOE_RTKB(16)/CaffeTaskThread(5)/python3(3)/hccl_watchdog_t(2)/acl_thread/release_thread/pt_autograd_N/RT_RECYCLE_N 等，无 DataLoader worker 进程或线程；包内无 gil_tracer 数据，GIL 无法评估。
  - 【采集完整性严重不足】trace_overrun.txt=4,278,135；trace_stats 汇总 640 核 entries 67,104,077、overrun 4,278,135、dropped 0、34 核有丢失（最差 cpu18 overrun 472,913）；但导出的 trace.txt 仅 6,501,021 行、时间戳只覆盖 8810995.200–8810996.200（1.00 s，声明 10 s）、仅 434/640 CPU 有事件（206 核完全静默，而这些核在 trace_stats 中 entries 均 >0，如 cpu14 200,689）。导出仅约缓冲事件的 9.7%。
  - 【快照窗口 ≠ trace 窗口】/proc/stat、/proc/interrupts、/proc/softirqs、schedstat 前后快照相隔约 44.4 s（31.6 s 采集准备 + 10 s trace），process_start/end 相隔 42.12 s，与 1 s 的 trace 导出窗口不可互换。
  - 【采集缺项】numactl -H / numastat / numastat -p 全部 COMMAND_NOT_FOUND（41 项）；cpuidle sysfs UNSUPPORTED；/proc/pressure/{cpu,memory,io} UNAVAILABLE；pid 957293 已退出；atb/mindie 环境 UNSUPPORTED；无 /proc/irq/*/smp_affinity。
- 局限：Skill 官方分析器 analyze_cpu_trace.py 已在 763 MB trace + 2×103 MB 进程快照上启动，但超出本轮时间预算未完成并已终止；未产出 hostbound_report.html / report_data.json / cpu_binder_simple.py / bind_design.json（Skill 固定交付缺项）。；trace 导出严重不完整：仅 1.00 s（声明 10 s）、6,501,021 行、434/640 CPU（206 核静默但 trace_stats 中 entries>0），约缓冲事件的 9.7%；另 trace_overrun=4,278,135。所有调度/中断时间结论限定在「1 秒、434 核」窗口。；/proc/stat、interrupts、softirqs、schedstat 的前后快照相隔约 44.4 s（含 31.6 s 采集准备 + 10 s trace），与 trace 窗口不可互换；IRQ 速率与 CPU 利用率按 44.4 s 计算。；schedstat 字段映射为本内核实测校正（第 7/8/9 字段为 rq_cpu_time/run_delay/pcount，前 6 个字段恒为 0），与内核文档默认布局不同。；无 msprof/CANN Device 时间线，无法确认 HostBound（Skill 规则 6）；无 gil_tracer、PMU 数据；无 NPU→CPU 硬件亲和与 /proc/irq smp_affinity；numactl/numastat、cpuidle sysfs、PSI 均未采到。；比对数据 D:\harness\work_cmp\cmp_deepep_rank0_vs_h20 不在本任务可访问范围，未读取，其采集时间窗无法核对。；未执行任何现场变更、绑核、PMU、GIL、msprof 或 host_analyzer 操作；未修改用户原始数据。
- 产出文件：D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\result.md；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe.json；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe2.json；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\trace_scan.json；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe.log；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe2.log；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\trace_scan.log；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe.py；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe2.py；D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\trace_scan.py

## 七、关键发现

- 【方向性】该比对产物显示 NPU 单 step E2E 4663.66 ms vs H20 6773.08 ms，NPU 快 2109.42 ms（0.689×），与用户“NPU 更慢”的线索方向相反；差异几乎全部来自计算维度（−2235.58 ms），唯一劣化维度是 Free Time +166.08 ms（纯 Free +431.37 ms）。来源：总体性能比对.csv。（T01）
- 【最大单点真实劣化】_swiglu_bf16_backward_kernel 两侧同名同次数（96 vs 96），NPU 302.6 ms（3.152 ms/次）vs GPU 31.9 ms（0.332 ms/次），单次慢 9.49×，增量 +270.7 ms，占 NPU device 时间约 8.9%。来源：family_compare.json。（T01）
- 【通信】按集合通信类型重配后次数高度一致（allgather 62/62、allreduce 6/6、reducescatter 22/22），说明两侧并行结构相同；NPU allreduce 312.83 ms vs GPU 138.17 ms（2.26×，+174.7 ms）、reducescatter 18.15 vs 7.45 ms（2.44×）为真实劣化，batchsendrecv 268.25 vs 617.81 ms（0.43×）与 allgather 66.02 vs 86.03 ms 为 NPU 优势；NPU 另有 alltoallv 2 次 144.28 ms 在 GPU NCCL 列表中无对应 kernel。（T01）
- 【Host 侧】NPU aten::copy_ 2664 次 self 1513.47 ms（0.568 ms/次）vs GPU 2125 次 self 11.63 ms；aten::to/_to_copy 1198/1107 次 total 1522.28/1519.35 ms；aten::_local_scalar_dense 322 次 278.41 ms；Event::synchronize 11 次 133.37 ms。GPU 侧对应的是 cudaEventSynchronize 11 次 1620.04 ms + cudaGraphLaunch 3 次 1219.78 ms。（T01）
- 【Host/Device 归属错位】aten::copy_ 在 GPU 侧体现为 device 时间 281.07 ms（67 次），在 NPU 侧 device 仅 15.59 ms（20 次）却对应 1513.47 ms Host self —— 拷贝在 NPU 上落在 Host 侧，是 923 ms 设备空转的最可能来源（推断）。（T01）
- 【伪差异-未匹配】算子统计比对 160 行中仅 28 行两侧非零，覆盖 GPU 311.21 ms（占 GPU Computing 的 6.0%）与 NPU 87.34 ms（3.0%）；97.3% 的 NPU device 时间落在 base=0 的行；GPU 侧 2495.54 ms 集中在 15 个 Pipeline::dualpipev 标记行。因此“Top10 劣化算子/集中度 631%”无性能含义。（T01）
- 【伪差异-GPU 归属缺失】算子统计表 GPU 合计 2806.75 ms，仅为 GPU Computing 5166.53 ms 的 54.3%；其余主要在 CUDA Graph 重放内（cudaGraphLaunch 3 次 host self 1219.78 ms），无法按算子归属；NPU 侧该表合计 3213.4 ms 反而超出 Computing 2930.95 ms 达 282.5 ms（嵌套重复计或跨 stream 重叠）。（T01）
- 【伪差异-通信】通信比对 GPU 侧被聚合成单行 nccldevkernel（101 次 849.46 ms），NPU 侧为 5 个具名算子（合计 809.54 ms），100% 未匹配；工具输出的“nccldevkernel 849457us→0 极端改善”是假结论。（T01）
- 【伪差异-异名/拆核】优化器 NPU 为 Optimizer.step#Muon.step（2 次调用拆出 245 个 kernel）/MMQAdamW.step，GPU 为 _update_momentum_and_grad_kern(3099)+_update_params_kernel_graph(3099)+_cpu_adam_graph_kernel(67)；dispatch 在 GPU 记为 DeepEPDispatch.forward（host self 1300.34 ms），NPU 记为 _FusedDispatch（host self 259.36 ms）。（T01）
- 【伪差异-次数不一致】FA bwd GPU 28 次 vs NPU 48 次；_swiglu_bf16_kernel 240 vs 210；_update_momentum_and_grad_kern 3099 vs 171；batchsendrecv 11 vs 9。总量对比必须同时说明次数。（T01）
- 【伪差异-精度不可比】算子明细比对 NPU 侧“输入类型”8492/8492 行全为 N/A（GPU 侧仅 320 行为 N/A），精度一致性无法验证。（T01）
- 【伪差异-形状】明细 658 个匹配行中 300 行形状不同（如 aten::to GPU [[16384]] vs NPU 16256），但仅占 91.6 us / 10.7 us，可忽略；说明比对未开启 --use_input_shape，按名字配对。（T01）
- 【维度不可用】内存统计比对 160 行两侧分配内存/耗时全为 0；KernelCompare/KernelTypeCompare（仅 NPU vs NPU）与 ModuleCompare* 缺失，工作簿仅 7 个 Sheet。（T01）
- 【与既有结论冲突】compare_summary_CN.md 称 NPU 通信“传输仅 15 ms、98% 是等待”，但同一 compare 的 OverallMetrics 分组为 Wait 581.45 ms（71.8%）/ Transmit 228.09 ms（28.2%）；summary 的 GPU Attention 111.3 ms / GEMM 3246.5 ms 与 family_compare.json（Attention 0 / GEMM 3357.8 ms）不一致，111.3 ms 实为被归入 GEMM 族的 cutlass FlashAttnBwdSm90（28 次）。（T01）
- 【解析器问题】compare_analysis_result.json 的 operator_compare.total_rows=0，但 OperatorCompare 实际有 8952 数据行；memory zero note 误写为“NPU vs NPU 场景”。（T01）
- 【H5 成立】Host 采集包的业务是 host_stress_train/train.py（torchrun 16 卡 DP16/PP1/TP1，16:33:10 启动，16:50:37 采集），与比对目录 cmp_deepep_rank0_vs_h20（DeepEP rank0 vs H20）不是同一模型/负载；本 Host 证据不能直接解释已有算子比对结果。（T02）
- 【H1 排除】320 个 cpufreq policy 全部 performance，scaling_max_freq=cpuinfo_max_freq=3,000,000 kHz；窗口内时间加权平均频率 min 2,997,273 / mean 2,999,335 / max 3,000,556 kHz，低于 90% 满频时间占比 >5% 的 policy 数为 0；640 CPU 全部在线。（固件/BMC 功耗策略未采集）（T02）
- 【H2 部分成立】16 个 rank 与 torchrun 全程 affinity 0-639、cpuset 0-639、mems 0-7，即完全没有绑核；但 trace 1 s 窗口内业务线程跨 NUMA 迁移仅 11 次，落在 16 个 NPU SQ 中断核上的运行时间仅 0.051 s（0.22%），未见跨 NUMA 抖动。NPU→CPU 硬件亲和未采集（A3 机型，npu_smi_map 无 CPU Affinity 列），无法判定「观测 NUMA → 亲和 NUMA」。（T02）
- 【内存页偏斜】16 个 rank 的 numa_maps 页分布：node2 39.4%、node5 15.3%、node1 11.6%、node6 8.9%、node0 7.2%、node3 6.7%、node7 6.1%、node4 4.6%，且 kernel.numa_balancing=0（autoNUMA 关闭）。按 Skill 规则只能作为潜在配置风险，页分布本身不能证明远端访存流量。（T02）
- 【H3 IRQ 已观测】16 条 sq_send_trigger_irq 各 100% 集中在单个 CPU，速率 13,955–17,178 次/秒（/proc/interrupts 差分，约 44.4 s 窗口，合计约 1130 万次）；trace 1 s 窗口内这些核硬中断占 28.6–37.3%，任务时间主要被 unbound kworker（kworker/u1280:x / u1289:x，最高 0.884 s/s）与 dev3_sq_task(cpu80)、dev7_sq_task(cpu426) 占据，业务线程几乎不出现在这些核上。（T02）
- 【IRQ 核 NUMA 分布不均（待验证）】16 个 SQ 中断核在 8 个 NUMA 节点上为 node0:1(18)、node1:3(80/95/156)、node2:1(200)、node3:3(251/291/292)、node4:1(365)、node5:5(411/416/426/430/449)、node6:2(540/550)、node7:0；均匀应为每节点 2 个。缺 IRQ→设备→NUMA 映射，暂不能定性。（T02）
- 【调度等待可忽略】业务线程唤醒→切换延迟 n=602,831，P50 2 µs / P90 3 µs / P99 5 µs / 均值 2.59 µs / 最大 238.8 ms，>1 ms 仅 3 次、>10 ms 仅 2 次；schedstat 全机 run_delay 合计 10.5 s vs rq_cpu_time 2309.9 s（等待占比 0.45%），单核最大 cpu330 等待 267 ms（3.87%）。（T02）
- 【抢占集中在 acl_thread】业务线程 1 s 内 R+ 被抢占 24,862 次，99.7% 发生在 acl_thread（14 个线程）；但这些线程本身切换频率极高（acl_thread 311,217 次/秒、平均时间片 21.6 µs；release_thread 251,740 次/秒、平均 6.4 µs），唤醒后 2–5 µs 即上核，属高频短任务而非排队饥饿。（T02）
- 【Host 资源无压力】/proc/stat 差分（约 44.4 s）：idle 91.22%、user 3.17%、system 4.40%、irq 1.12%、softirq 0.09%、iowait 0.00%、steal 0.00%；平均单核忙碌 8.80%，单核最高 69.71%（cpu292，irq+softirq 36.31%）；容器 cpu.cfs_quota_us=-1、nr_throttled=0、throttled_time=0，内存限额无限（已用 94.7 GB）。（T02）
- 【H4 无法确认】设备侧 npu-smi AICore% 起始 42/42/42/36/11/0/0/34…，结束 41/34/1/0/1/1/18/25/31/35/26/33/30/30/30/41（平均约 26–30%，NPU1/NPU2 共 4 个 die 仅 0–1%）；但包内无 msprof/CANN Device 时间线，无法建立 Device 空泡与 Host 等待的同窗对齐，按 Skill 规则只能表述为「Host 侧风险/疑似」。HCCL 线程（Hccl_HeartBeat 合计 0.062 s、32 个 hccl_watchdog_t 合计 0.001 s）未占用关键 CPU。（T02）
- 【DataLoader 不存在 / GIL 无数据】每个 rank 89 个线程为 Hccl_ThrdManage(36)/AOE_RTKB(16)/CaffeTaskThread(5)/python3(3)/hccl_watchdog_t(2)/acl_thread/release_thread/pt_autograd_N/RT_RECYCLE_N 等，无 DataLoader worker 进程或线程；包内无 gil_tracer 数据，GIL 无法评估。（T02）
- 【采集完整性严重不足】trace_overrun.txt=4,278,135；trace_stats 汇总 640 核 entries 67,104,077、overrun 4,278,135、dropped 0、34 核有丢失（最差 cpu18 overrun 472,913）；但导出的 trace.txt 仅 6,501,021 行、时间戳只覆盖 8810995.200–8810996.200（1.00 s，声明 10 s）、仅 434/640 CPU 有事件（206 核完全静默，而这些核在 trace_stats 中 entries 均 >0，如 cpu14 200,689）。导出仅约缓冲事件的 9.7%。（T02）
- 【快照窗口 ≠ trace 窗口】/proc/stat、/proc/interrupts、/proc/softirqs、schedstat 前后快照相隔约 44.4 s（31.6 s 采集准备 + 10 s trace），process_start/end 相隔 42.12 s，与 1 s 的 trace 导出窗口不可互换。（T02）
- 【采集缺项】numactl -H / numastat / numastat -p 全部 COMMAND_NOT_FOUND（41 项）；cpuidle sysfs UNSUPPORTED；/proc/pressure/{cpu,memory,io} UNAVAILABLE；pid 957293 已退出；atb/mindie 环境 UNSUPPORTED；无 /proc/irq/*/smp_affinity。（T02）

## 八、证据链

| 编号 | 来源类型 | 可信度 | 摘要 | 来源 | 位置 | 支持/反对 |
|---|---|---|---|---|---|---|
| E001 | 文件/日志直接证据 | high | NPU 单 step E2E 比 H20 快 2109.42 ms，唯一劣化维度是 Free Time +166.08 ms（纯 Free +431.37 ms） [E2E / Computing / Free 分解=NPU−GPU = −2109.42 / −2235.58 / +166.08 ms] | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\总体性能比对.csv:L3、L17、L33-L36 | 支持 F1，支持 H2，反对 “该比对产物显示 NPU 比 H20 慢” |
| E002 | 工具计算结果 | high | 算子统计比对几乎全是未匹配项：97.3% 的 NPU device 时间落在 base=0 的行，GPU 侧 2495.54 ms 集中在 15 个 Pipeline::dualpipev 标记行 [算子级匹配覆盖率=匹配仅覆盖 GPU 6.0% / NPU 3.0% ms] | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\算子统计比对.csv:全表 160 数据行；脚本 analyze_cmp.py 汇总 | 支持 H4，支持 PD-1，支持 PD-2，反对 “Top10 劣化算子集中度 631% 说明劣化集中在少数算子” |
| E003 | 文件/日志直接证据 | high | 所谓“劣化 Top10”全部是 GPU 侧计数为 0 的 NPU 独有算子，属新增项而非劣化 | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\算子统计比对.csv:L3-L12（Top10 全为 base=0）；L149-L162（GPU-only Pipeline 行） | 支持 PD-1，支持 H4，反对 “NPU 新增 _FusedDispatchBackward/Muon.step 等算子导致劣化” |
| E004 | 文件/日志直接证据 | high | 通信比对 100% 未匹配，工具据此得出的“通信极端改善”是假结论 [通信比对匹配情况=GPU 849456.6（1 行）vs NPU 809537.5（5 行） us] | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\通信比对.csv:L3（GPU 唯一行）与 L4/L11/L17/L21/L28（NPU 五个父行） | 支持 PD-3，支持 H4，反对 “nccldevkernel 从 849457us 降至 0us，极端改善” |
| E005 | 工具计算结果 | high | 同名同次数的自定义 kernel 对照中，_swiglu_bf16_backward_kernel 是 NPU 最大单点真实劣化（+270.7 ms） [同名自定义 kernel 单次耗时=swiglu bwd 3.152 vs 0.332（9.49×） ms/次] | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\family_compare.json:npu_top_by_family / gpu_top_by_family；由 analyze_extra.py 配对 | 支持 F2，支持 H1 |
| E006 | 工具计算结果 | high | 按集合通信类型重配后，次数高度一致（62/62、6/6、22/22），allreduce 与 reducescatter 是 NPU 真实劣化项 [集合通信逐类型对照=allreduce +174.66 ms（2.26×）；reducescatter +10.70 ms ms] | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\gpu_families_verify.json:top_by_family['集合通信(NCCL)'] 与 通信比对.csv 父行配对 | 支持 F3，支持 H3，反对 “通信不是差异来源，两侧完全持平” |
| E007 | 文件/日志直接证据 | high | NPU Host 侧拷贝/类型转换与标量同步是最大的 Host 开销，与 923 ms 设备空转方向一致 [Host API self 耗时=NPU copy_ self 1513.47（2664 次）vs GPU 11.63（2125 次） ms] | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\API比对.csv:L7-L12（to/_to_copy/copy_）、L25-L28（item/_local_scalar_dense）、L145 等（sync 行） | 支持 F4，支持 H2 |
| E008 | 文件/日志直接证据 | high | NPU 侧输入类型全为 N/A，精度一致性无法验证；明细行按名字配对，300/658 匹配行形状不同（但耗时可忽略） | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\算子明细比对.csv:全表 8952 数据行；comp dtype 统计 8492/8492 为 N/A | 支持 PD-7，支持 PD-8，支持 H4，反对 “可据此判断两侧精度一致” |
| E009 | 文件/日志直接证据 | high | GPU 侧 FA-bwd（cutlass FlashAttnBwdSm90，28 次 111.28 ms）被分类规则归入稠密 GEMM 族，导致 family_compare.json 的 GPU Attention=0 [GPU FA-bwd 被归入 GEMM 族=111283.56（28 次） us] | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\gpu_families_verify.json:families[] 与 top_by_family['稠密 GEMM'] | 支持 PD-5，支持 PD-6，反对 “GPU 侧没有 Attention 耗时” |
| E010 | 工具计算结果 | medium | 本产物内通信等待占比为 71.8%，与既有 summary 的 98% 等待说法不一致 [NPU 未掩盖通信 Wait/Transmit 构成=Wait 581.45（71.8%）/ Transmit 228.09（28.2%） ms] | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\chinese_xlsx\chinese_csv\总体性能比对.csv:L18-L32（通信分组 Wait/Transmit） | 支持 F6，反对 compare_summary_CN.md “传输仅约 15 ms、98% 是 wait/sync” |
| E011 | 文件/日志直接证据 | high | 解析器漏读 OperatorCompare（实际 8952 行）、内存零值注释误判为 NPU vs NPU、Top10 集中度 631% 属未匹配产物 | - | D:\harness\work_cmp\cmp_deepep_rank0_vs_h20\compare_analysis_result.json:analysis_summary.available_sheets / operator_compare / memory_statistic | 支持 PD-1，支持 PD-9，支持 PD-10，反对 “OperatorCompare 无数据”，反对 “本次为 NPU vs NPU 场景” |
| E012 | 文件/日志直接证据 | high | 确认机型为 Atlas 800T A3（8 NPU × 2 die = 16 颗 Ascend910），CPU 为 Kunpeng 920 7285Z；按 Skill 规则 A3 缺显式 CPU 亲和时硬件亲和保持未知 | - | D:\harness\work\pkg_win\hostbound\environment\msprechecker_dumped.json; D:\harness\work\pkg_win\hostbound\npu_smi_map.txt:dump product_name 字段；npu_smi_map.txt 全表 | 支持 H2 |
| E013 | 文件/日志直接证据 | high | Host 采集的业务是 host_stress_train 训练脚本（16:33:10 启动），与比对目录 cmp_deepep_rank0_vs_h20（DeepEP rank0 vs H20）不是同一模型/负载 | - | D:\harness\work\pkg_win\hostbound\pid_828213_cmdline_start.txt; pid_829649..829664_cmdline_start.txt; ps_end.txt:pid_828213_cmdline_start.txt 第1行；ps_end.txt 中 tee …/train_16c_dp16_pp1_tp1_163310.log | 支持 H5，反对 「本 Host 现象可直接解释已有算子比对结果」 |
| E014 | 工具计算结果 | high | OS 层面已是 performance + 满频上限，窗口实测平均频率贴近 3.0 GHz，未见降频 [时间加权平均频率=min 2997.3 / mean 2999.3 / max 3000.6；低频(>5% 时间低于 90% 满频) policy 数 = 0 MHz] | - | D:\harness\work\pkg_win\hostbound\frequency_start.json; frequency_samples.jsonl:policies[].scaling_governor / scaling_max_freq / cpuinfo_max_freq；frequency_samples.jsonl 3 个采样点 | 支持 排除 H1，反对 H1 未运行在高性能频率/降频 |
| E015 | 文件/日志直接证据 | high | 全无绑核、cpuset 不受限、CPU 配额为 -1 且无 throttling 记录 | - | D:\harness\work\pkg_win\hostbound\pid_*_affinity_start.txt / _end.txt; process_start.json:pid_829649..829664 affinity 与 cgroup_cpu 段 | 支持 H2（无绑核属事实），支持 排除 CPU 配额限流，反对 CPU 配额/限流导致停顿 |
| E016 | 工具计算结果 | medium | 快照差分窗口约 44.4 s（含 31.6 s 采集准备 + 10 s trace），全机九成空闲，最忙核是 NPU SQ 中断核 [全机 CPU 利用率=idle 91.22 / 平均忙碌 8.80 / 单核最高 69.71 %] | - | D:\harness\work\pkg_win\proc_stat.txt + hostbound\stat_at_end.txt:cpu 汇总行与 640 个 cpuN 行差分 | 支持 排除「整机 CPU 饱和」 |
| E017 | 工具计算结果 | high | 每 die 的 sq_send_trigger_irq 被钉在单个 CPU 上，速率 1.4–1.7 万次/秒；16 个中断核在 NUMA 上分布为 node0:1/node1:3/node2:1/node3:3/node4:1/node5:5/node6:2/node7:0 [NPU SQ 触发中断速率=13955 – 17178（每条 100% 集中在 1 个 CPU） 次/秒/IRQ] | - | D:\harness\work\pkg_win\interrupts.txt + hostbound\interrupts_at_end.txt:irq 5338/5082/4314/5594/4570/5850/6106/3802/4826/3546/3290/4058/2522/6362/2778/3034 | 支持 H3（IRQ 集中），支持 H2（中断核 NUMA 分布不均，待验证） |
| E018 | 工具计算结果 | medium | SQ 中断核上硬中断占 29–37%，任务时间主要是 unbound kworker（最高 0.884 s/s）与 dev3_sq_task/dev7_sq_task，业务线程几乎不出现 [中断核硬中断时间占比=28.6 – 37.3（1 s 窗口内 0.2855–0.3733 s） %] | - | D:\harness\work\pkg_win\trace.txt:trace_scan.json → irq_cpu_detail（16 个 SQ 中断核 + 16 个 CQ 核） | 支持 H3 |
| E019 | 工具计算结果 | medium | 业务 Rank 的排队等待、跨 NUMA 迁移与中断核争用均可忽略；acl_thread/release_thread 呈高频短时间片（21.6 µs / 6.4 µs）模式 [业务线程唤醒→切换延迟 P99=5（n=602,831；>1 ms 仅 3 次；跨 NUMA 迁移 11 次；落在 SQ 中断核上 0.22%） µs] | - | D:\harness\work\pkg_win\trace.txt:trace_scan.json → rank_threads / wakeup_latency / rank_total_run_s | 支持 排除「调度等待/跨 NUMA 抢占」为瓶颈，反对 H2 跨 NUMA 调度等待，反对 H3 抢占导致下发延迟 |
| E020 | 工具计算结果 | high | 导出的 trace 只覆盖 1 秒且 206 个 CPU 完全静默（这些核在 trace_stats 中 entries 均 >0，如 cpu14 200,689），另有 4,278,135 次 overrun [trace 导出覆盖率=约 9.7%（6.50M 行 / 67.10M 缓冲事件）；时间跨度 1.00 s / 声明 10 s；434/640 CPU 有数据 %] | - | D:\harness\work\pkg_win\trace.txt; hostbound\trace_stats\cpu*.txt; trace_overrun.txt:trace_scan.json 头部；trace_stats 640 个文件；trace_overrun.txt | 反对 「10 s 全量 ftrace 窗口可用于结论」 |
| E021 | 文件/日志直接证据 | high | 设备侧大部分时间空闲，且各 die 差异极大（0%–41%），但包内无 msprof Device 时间线可与 Host 等待对齐 [AICore 利用率=end 快照平均约 26–30%，NPU1/NPU2 共 4 个 die 仅 0–1% %] | - | D:\harness\work\pkg_win\hostbound\npu_smi_info_start.txt; npu_smi_info.txt:AICore(%) 列，16 个 die | 支持 H4（设备空泡存在，但无法归因到 Host） |
| E022 | 工具计算结果 | high | 无 DataLoader worker；HCCL 相关线程在窗口内几乎不占 CPU | - | D:\harness\work\pkg_win\hostbound\process_start.json:threads[].name 汇总；trace_scan.json 按线程名聚合 | 反对 DataLoader 造成停顿，反对 HCCL 等待线程占用关键 CPU |
| E023 | 文件/日志直接证据 | high | 容器无 CPU 配额、无 throttling 记录，内存限额为无限 | - | D:\harness\work\pkg_win\hostbound\process_start.json:threads[tid=829649].cgroup_cpu | 反对 CPU 配额/内存限额限流 |
| E024 | 工具计算结果 | high | 全机可运行等待占运行时间 0.45%，无排队拥塞 [全机 runqueue 等待占比=0.45 %] | - | D:\harness\work\pkg_win\schedstat.txt + hostbound\schedstat_at_end.txt:cpuN 行第 7/8/9 字段（本内核前 6 个字段恒为 0） | 反对 H2 调度等待 |
| E025 | 工具计算结果 | high | 业务内存页明显偏斜到 node2（39.4%），且 autoNUMA 关闭；按 Skill 规则页分布本身不能证明远端访存流量 | - | D:\harness\work\pkg_win\hostbound\pid_*_numa_maps_end.txt; environment\host\numa_balancing.txt:16 个 rank 的 numa_maps 页分布汇总 | 支持 H2（潜在配置风险，待验证） |
| E026 | 文件/日志直接证据 | high | numactl/numastat、cpuidle sysfs、PSI 均未采到，NPU→CPU 硬件亲和与 /proc/irq smp_affinity 也不在包内 | - | D:\harness\work\pkg_win\hostbound\collection_entries.jsonl; resource_start.json:非 COLLECTED 条目；resource_start.json files 段 | 反对 「可完整判定 NUMA 亲和与 idle 状态」 |

<details><summary>E001 原始片段</summary>

```text
Computing Time,5166.53,0.7628,99693,2930.946542,0.6285,9311,-2235.58,0.5673 / Uncovered Communication Time,849.458,0.1254,/,809.537527,0.1736,/,-39.92,0.953 / Free Time,757.09108,0.1118,/,923.172782,0.198,/ ,166.08,1.2194 / SDMA,265.286095,...,0,0,/,-265.29,0 / Free,491.804985,...,923.172782,...,431.37,1.8771 / E2E Time,6773.07908,1,/,4663.656851,1,/,-2109.42,0.6886
```

</details>

<details><summary>E002 原始片段</summary>

```text
rows=160 sum_base_ms=2806.75 sum_comp_ms=3213.4 matched_rows=28 matched_base_ms=311.21 matched_comp_ms=87.34 npu_only_rows=57 npu_only_ms=3126.06 gpu_only_rows=15 gpu_only_ms=2495.54 both_zero_rows=60
```

</details>

<details><summary>E003 原始片段</summary>

```text
1,autograd::engine::evaluate_function: _FusedDispatchBackward,0,0,581.448058,48,581.45,INF / 2,..._MMQKernelsLinearCrossEntropyBackward,0,0,575.708914,8,575.71,INF / 3,Optimizer.step#Muon.step,0,0,374.553287,2,374.55,INF / 147,Pipeline::dualpipev(F)[step_1_and_2 fwd_stage=0 ...],129.710808,1,0,0,-129.71,0
```

</details>

<details><summary>E004 原始片段</summary>

```text
1,nccldevkernel,,101,849456.602,8410.46,327339.152,10.112,,,,0,,,,-849456.6,0 / 2,,,,0,,,,allgather,,62,66015.605,... / 15,,,,0,,,,batchsendrecv,,9,268254.717,... / 19,,,,0,,,,allreduce,,6,312831.224,... / 26,,,,0,,,,alltoallv,,2,144281.22,...
```

</details>

<details><summary>E005 原始片段</summary>

```text
_swiglu_bf16_backward_kernel NPU 96 calls 302.6 ms (3.152 ms/call) | GPU 96 calls 31.9 ms (0.332 ms/call) | per-call NPU/GPU=9.49；_k_rms_norm_forward_kernel 96/96 → 1.47；_swiglu_bf16_kernel NPU 210 vs GPU 240 → 1.49；_update_momentum_and_grad_kern NPU 171 vs GPU 3099 → 3.12
```

</details>

<details><summary>E006 原始片段</summary>

```text
allgather NPU 62/66.02 ms vs GPU 62/86.03 ms (0.77)；allreduce NPU 6/312.83 ms vs GPU 6/138.17 ms (2.26)；reducescatter NPU 22/18.15 ms vs GPU 22/7.45 ms (2.44)；batchsendrecv NPU 9/268.25 ms vs GPU SendRecv 11/617.81 ms (0.43)；alltoallv NPU 2/144.28 ms（GPU 无对应）
```

</details>

<details><summary>E007 原始片段</summary>

```text
aten::copy_ b_total=62.34 b_self=11.63 b_calls=2125 | c_total=1518.57 c_self=1513.47 c_calls=2664；aten::to b 23.95/537 → c 1522.28/1198；aten::_to_copy b 23.39/454 → c 1519.35/1107；aten::_local_scalar_dense b_self=0.25/168 → c_self=278.41/322；Event::synchronize c_self=133.37/11；cudaEventSynchronize b_self=1620.04/11；cudaGraphLaunch b_self=1219.78/3
```

</details>

<details><summary>E008 原始片段</summary>

```text
1,aten::zero_,[[756678656]],['float'],"void at::native::vectorized_elementwise_kernel...",764.482,aten::zero_,756678656,N/A,"aclnnInplaceZero_ZerosLikeAiCore_ZerosLike, 2662, AI_VECTOR_CORE, ...",2194.223,1429.74,2.8702
```

</details>

<details><summary>E009 原始片段</summary>

```text
"family": "Attention", "gpu_ms": 0.0, "gpu_calls": 0, "npu_ms": 140.0；GPU 稠密 GEMM 族 3357772.142 us 内含 "void cutlass::device_kernel<flash::enable_sm90_or_later<flash::FlashAttnBwdSm90..." count 28, total_us 111283.56
```

</details>

<details><summary>E010 原始片段</summary>

```text
group_name_0b4cef... total=268.25 wait=268.25 transmit=0.00；group_name_984d4e... total=403.96 wait=215.64 transmit=188.32；group_name_89daef... total=40.65 wait=1.42 transmit=39.23；group_name_70d1755... total=96.64 wait=96.09 transmit=0.55；合计 wait=581.45 (71.8%) transmit=228.09 (28.2%)
```

</details>

<details><summary>E011 原始片段</summary>

```text
"available_sheets": ["OverallMetrics","OperatorCompareStatistic","OperatorCompare","CommunicationCompare","MemoryCompareStatistic","MemoryCompare","ApiCompare"]；"operator_compare": {"total_rows": 0, "top_details": []}；"concentration": 631.0；"zero_memory_note": "…可能未开启 profile_memory 采集或为 NPU vs NPU 无内存差异场景"
```

</details>

<details><summary>E012 原始片段</summary>

```text
{"product_name hits": ["Atlas 800T A3", "Kunpeng 920 7285Z"]}；npu_smi_map.txt：NPU ID 0-7，每 NPU Chip 0/1 + Mcu，Phy-ID 0..15，Chip Name Ascend910
```

</details>

<details><summary>E013 原始片段</summary>

```text
/usr/local/python3.12.16/bin/python3 /usr/local/python3.12.16/bin/torchrun --nproc_per_node=16 --master_port=29711 /home/hxl/host_stress_train/train.py --dp 16 --pp 1 --tp 1 --steps 2000
```

</details>

<details><summary>E014 原始片段</summary>

```text
{"id":"policy0",...,"scaling_cur_freq":2999845,"cpuinfo_max_freq":3000000,"scaling_min_freq":400000,"scaling_max_freq":3000000,"scaling_governor":"performance","errors":{}}；320/320 policy 均为 performance / 3000000 kHz
```

</details>

<details><summary>E015 原始片段</summary>

```text
pid 829649's current affinity list: 0-639（start/end 一致，16 个 rank + 828213 全部相同）；cgroup: cpuset.effective_cpus 0-639 / mems 0-7；cpu.cfs_quota_us -1，cpu.stat: nr_periods 0 nr_throttled 0 throttled_time 0
```

</details>

<details><summary>E016 原始片段</summary>

```text
aggregate_cpu_pct = {user 3.17, system 4.4, idle 91.22, iowait 0.0, irq 1.12, softirq 0.09, steal 0.0}；cpu_avg_busy 8.8%，cpu_max_busy 69.71%（cpu292，irq+softirq 36.31%）
```

</details>

<details><summary>E017 原始片段</summary>

```text
"irq 5338 ITS-MSI 72876113 Edge sq_send_trigger_irq delta 762716 (17178.3/s) cpus=[{cpu:365,node:4,share:100}]"；16 条 sq_send_trigger_irq 合计约 1130 万次，另有 16 条 cq_update_irq 各约 11.6 千次
```

</details>

<details><summary>E018 原始片段</summary>

```text
{"cpu":365,"irq_s":0.3665,"idle_s":0.5734,"busy_task_s":0.3809,"top_tasks":[{"comm":"kworker/u1289:9","pid":833646,"sec":0.3809},{"comm":"swapper/365","sec":0.3493}],"irq_names":[["sq_send_trigger_irq",18694]]}
```

</details>

<details><summary>E019 原始片段</summary>

```text
rank_total_run_s 23.199；on_irq_cpu_s 0.051；preempt 24936；mig 11；wakeup_latency {n:602831, p50 2.0us, p90 3.0us, p99 5.0us, max 238773us, gt1ms:3, gt10ms:2}；pt_autograd 11.933s/103 switches，acl_thread 6.732s/311217 switches/24862 R+，release_thread 1.619s/251740 switches
```

</details>

<details><summary>E020 原始片段</summary>

```text
{"lines":6501021,"ts_min":8810995.2,"ts_max":8810996.199999,"ts_span":0.9999990016222,"silent_cpu_count":206,"events":{"sched_switch":1442027,"cpu_idle":1550552,...}}；trace_stats 汇总 entries 67,104,077 / overrun 4,278,135 / dropped 0
```

</details>

<details><summary>E021 原始片段</summary>

```text
start: 0/0 AICore 42，1/0 42，1/1 36，2/0 11，2/1 0，3/0 0，3/1 34 …；end: 0/0 41，0/1 34，1/0 1，1/1 0，2/0 1，2/1 1，3/0 18，3/1 25，4/0 31，4/1 35，5/0 26，5/1 33，6/0 30，6/1 30，7/0 30，7/1 41
```

</details>

<details><summary>E022 原始片段</summary>

```text
thread_name_top: Hccl_ThrdManage 36, AOE_RTKB 16, CaffeTaskThread 5, python3 3, hccl_watchdog_t 2, AtraceMonitor 1, PlogFlush 1, adx_data_dump_t 1, MONITOR_0 1, REPORT_RAS 1（共 89 线程/rank）；trace 1 s 窗口内 Hccl_HeartBeat 合计 0.062 s、32 个 hccl_watchdog_t 合计 0.001 s
```

</details>

<details><summary>E023 原始片段</summary>

```text
{"path":"/sys/fs/cgroup/cpu,cpuacct/docker/9fd65a03…","cpu.stat":"nr_periods 0\nnr_throttled 0\nthrottled_time 0","cpu.cfs_quota_us":"-1"}；{"path":"/sys/fs/cgroup/memory/docker/9fd65a03…","memory.limit_in_bytes":"9223372036854771712","memory.usage_in_bytes":"94690721792"}
```

</details>

<details><summary>E024 原始片段</summary>

```text
run_delay 合计 10.5 s / rq_cpu_time 2309.9 s → 等待占比 0.45%；pcount 38,597,991；平均每片等待 0.27 µs；单核最大 cpu330 run_delay 267.3 ms（wait_pct 3.87%）
```

</details>

<details><summary>E025 原始片段</summary>

```text
rank_numa_pages_pct = {node0 7.2, node1 11.6, node2 39.4, node3 6.7, node4 4.6, node5 15.3, node6 8.9, node7 6.1}；numa_balancing.txt = 0；thp = [always]
```

</details>

<details><summary>E026 原始片段</summary>

```text
COMMAND_NOT_FOUND 41 项（numactl -H / numastat / numastat -p）；UNSUPPORTED 14 项（idle_start/end.json、atb、mindie、pid 957293）；/proc/pressure/{cpu,memory,io} status=UNAVAILABLE；pid_957293_affinity: taskset: failed to get pid 957293's affinity: No such process
```

</details>

## 九、根因分析

### _swiglu_bf16_backward_kernel 是现有样本中约 270.7 ms 的直接局部耗时贡献项，但其内部根因未确定

- 确认程度：已确认
- 证据编号：E005
- 影响范围：仅确认对当前 NPU device 时间约 8.9% 的局部影响；没有证据证明它是用户实际慢场景的全局根因。
- 解决措施：先取得该 kernel 的 shape、dtype、连续性和调用栈，再检查 NPU kernel 实现、非连续输入处理及与 _SwigluAndGroupGemmBackward 的融合机会；不要在缺少数值等价验证时直接替换或融合。
- 操作风险：融合或替换 kernel 可能改变梯度数值、临时内存、同步行为和算子兼容性；应先在单算子与单 step 环境验证，再灰度到训练。
- 验证方法：在相同 shape、dtype、layout 和 96 次调用下比较单次 p50/p95、端到端 step 时间及梯度误差，并确认没有引入额外同步或显存峰值。

### Host 侧 copy_/类型转换/标量同步可能造成下发断流并贡献 Free Time

- 确认程度：待验证
- 证据编号：E001, E007
- 影响范围：可能解释现有样本中纯 Free 增加 431.37 ms 的一部分，但当前无法量化，也不能排除 profiler 嵌套计时或异步等待。
- 解决措施：确认 copy_ 的 H2D/D2H、dtype 转换和同步语义；评估消除隐式转换、使用连续布局、异步拷贝、pinned memory、融合转换以及减少 item/_local_scalar_dense/Event::synchronize。
- 操作风险：异步化可能引入数据竞争或改变同步语义；dtype 融合可能改变数值；pinned memory 和缓存可能增加内存占用。
- 验证方法：将 Host API 起止时间与 Device Free 区间逐段对齐，统计由 copy_/to/item/sync 覆盖的 Free 比例；优化前后比较同一 step 的 Free、Host self、Device 利用率和结果一致性。

### allreduce/reducescatter 劣化可能来自等待、rank 负载不均或同步点位置

- 确认程度：待验证
- 证据编号：E006, E010
- 影响范围：现有样本中 allreduce 增加约 174.66 ms、reducescatter 增加约 10.70 ms；尚不能归因于带宽或通信算法。
- 解决措施：先对齐所有 rank 的通信前后算子时间线，检查 rank skew、等待区间和同步点；仅在确认负载不均或 overlap 不足后，再评估均衡、延后同步或通信重叠，不应先改通信算法。
- 操作风险：调整同步或 overlap 可能引入死锁、改变梯度同步时序或降低其他 rank 吞吐；需要全 rank 验证。
- 验证方法：比较各 rank 的通信入口时间、Wait/Transmit、完成时间差和前后算子空泡；优化后确认调用次数、消息大小、结果一致性和多 step 稳定性。

> 说明：相关性不等于因果关系。算子耗时长、通信等待时间长、BMC 告警、CPU 锁等待等单一现象，均需结合时间关联、业务依赖与关键路径确认后才能作为根因。

## 十、已排除的问题

- 现有比对产物可以直接证明“NPU 比 H20 慢”（证据 E001）
- 现有“劣化 Top10”可直接作为 NPU 变慢根因（证据 E002, E003, E011）
- nccldevkernel 从 849457 us 降至 0 us 代表通信极端改善（证据 E004）
- 现有数据证明两侧精度一致（证据 E008）
- 现有内存零值说明两侧内存无差异（证据 E011）
- GPU 侧没有 Attention 耗时（证据 E009）
- 当前 Host 包中的 CPU/IRQ/NUMA 现象可直接解释已有 GPU/NPU 比对（证据 E013, E020, E021）
- host_stress_train 窗口内存在 CPU 降频、整机 CPU 饱和、容器限流、显著调度排队或 DataLoader 瓶颈（证据 E014, E015, E016, E019, E022, E023, E024）
- host_stress_train 的内存页偏斜本身证明存在远端 NUMA 访存瓶颈（证据 E025, E026）

## 十一、待验证的问题

- 在现有比对样本中，NPU E2E 变慢主要由少数 Device kernel 造成（证据 E001, E005）；需要：该假设已被当前样本的 E2E 方向否定；若要评估用户实际慢场景，需提供该场景的同配置原始 profiling。
- 用户实际慢场景存在 Host API、算子下发或 Host/Device overlap 不佳，造成 Device Free Time 增加（证据 E001, E007, E013, E020）；需要：需要慢场景同窗的 NPU Host API 时间戳、Device 时间线和完整 CPU trace，并量化 Free 区间前是否由 copy_/to/item/synchronize 阻塞。
- DeepEP/HCCL 通信、同步、内存拷贝或布局/类型转换是实际慢场景的主要额外开销（证据 E006, E007, E010）；需要：需要各 rank 通信前后算子时间戳、Wait/Transmit 分解、copy_ 的 H2D/D2H/类型转换语义及对应 shape/dtype。
- 部分表观差异来自异名、拆核、未匹配算子、精度字段缺失或解析口径错误（证据 E002, E003, E004, E008, E011）；需要：已确认存在此类问题；仍需原始 profiling 才能重建可信的同名、同 shape、同 dtype、同次数对照。
- 现有 Host 包不是产生 GPU/NPU 比对结果的同一次训练窗口（证据 E013）；需要：若继续调查 Host 路径，需要在实际慢场景中同步复采 Host 与 Device 证据。
- _swiglu_bf16_backward_kernel 的 9.49× 单次耗时差源于输入布局、非连续访问、未融合实现或精度/执行路径差异（证据 E005, E008）；需要：需要该 kernel 的输入输出 shape、dtype、连续性、调用栈和 NPU kernel_details；当前 NPU dtype 全为 N/A，无法验证。
- NPU 的 copy_/to/_to_copy、标量读取或同步造成下发断流，并贡献了增加的 Free Time（证据 E001, E007）；需要：需要同一 step 的 Host API 与 Device Free 区间逐时间戳对齐，并确认 copy_ 是否为同步 H2D/D2H、隐式 dtype 转换或 profiler 嵌套计时。
- NPU allreduce 劣化主要来自等待、rank 间负载不均或同步点位置，而非链路带宽（证据 E006, E010）；需要：需要所有 rank 的 allreduce 起止时间、前后算子、Wait/Transmit 和 rank skew；当前仅能确认总耗时与 NPU 内部等待占比，不能确认原因。
- 用户所述“NPU 更慢”对应不同配置、不同 step 区间或不同 E2E 统计口径（证据 E001, E013）；需要：需要用户确认模型、batch、序列长度、dtype、DP/TP/PP/EP、world size、梯度累积、compile/CUDA Graph、step 范围以及实际 wall-clock。
- sq_send_trigger_irq 单核集中可能造成部分 die 的提交瓶颈（证据 E013, E017, E018, E020, E021）；需要：当前仅在无关的 host_stress_train 和残缺 trace 中观察到，暂不用于本案例；只有同窗 Host/Device trace 显示提交间隙与 IRQ 核争用相关时才重新打开。
- 1 秒残缺 trace 可能低估业务线程与中断核争用及长尾唤醒延迟（证据 E013, E020）；需要：当前 Host 包已与目标比对无关，因此不再围绕该包复采；如实际慢场景需要 Host 分析，再采集完整同窗 trace。
- host_stress_train 的 CPU/IRQ 特征可代表真实 DeepEP 业务负载（证据 E013）；需要：已被负载不一致否定，不再将 host_stress_train 的 Host 现象外推到本案例。

无法判断：
- 用户实际慢场景是否与现有比对属于相同模型、配置、step 和统计口径
- _swiglu_bf16_backward_kernel 为何单次慢 9.49×
- NPU 增加的 Free Time 是否由 Host copy/类型转换/同步造成
- allreduce/reducescatter 劣化是传输、等待、负载不均还是同步点问题
- IRQ 集中、NUMA 页偏斜或无绑核是否影响用户实际慢场景

子 Agent 结论分歧：
- 用户称 NPU 更慢，而现有比对样本显示 NPU E2E 更短。（涉及 用户陈述、T01；处理：unresolved）
- 前者称通信约 98% 是等待，后者按 NPU 未掩盖通信计算得到 Wait 581.45 ms、占 71.8%，Transmit 占 28.2%。（涉及 compare_summary_CN.md、总体性能比对.csv；处理：resolved）
- 采集声明为 10 秒，但实际 trace 仅覆盖 1 秒且仅 434/640 CPU 有事件。（涉及 trace 声明窗口、实际导出 trace；处理：resolved）
- 前者显示 GPU Attention 为 0，后者识别到 FlashAttnBwdSm90 28 次、111.28 ms。（涉及 family_compare.json、gpu_families_verify.json；处理：resolved）

## 十二、解决建议

- 先确认用户实际慢场景的模型、batch、序列长度、dtype、并行切分、world size、step 区间和 wall-clock；在确认前，不应把当前样本的“NPU 快 31%”或任何局部劣化写成用户场景的全局结论（E001、E013）。
- 如果实际慢场景与当前比对不同，应停止使用当前比对和 pkg_win 做因果归因，改为收集该慢场景的同配置原始 profiling（E001、E013、E020）。
- 取得原始数据后，使用 prof-compare 的 `--use_input_shape` 重新配对，并同时核对调用次数、dtype、layout 和 step；不要采信未匹配 Top10、nccldevkernel 极端改善或内存零值结论（E002、E003、E004、E008、E011）。
- 优化优先级可先放在 _swiglu_bf16_backward_kernel、Host copy/类型转换/同步和 allreduce 等待分解，但必须先证明它们与实际慢场景同窗且位于关键路径（E005、E006、E007）。
- 当前不要依据 pkg_win 修改绑核、IRQ affinity、NUMA 策略或通信配置；该包负载不匹配且 trace 不完整（E013、E020、E025、E026）。
- 任何重新 profiling、ftrace 采集、压力测试、绑核或配置修改都可能影响训练；不得默认在生产环境执行，必须取得用户授权。

## 十三、验证方案

- 在 GPU 与 NPU 两侧使用完全相同的模型配置、batch、序列长度、dtype、并行切分和 step 范围，排除 warmup 后比较多 step wall-clock 的中位数与 p95；不要只比较单个 profiler step（E001）。
- 重新比对时要求同名、同 shape、同 dtype、同调用次数；对未匹配项单独列出，禁止把 base=0 的新增项计为劣化（E002、E003、E008）。
- 对 _swiglu_bf16_backward_kernel 做单 kernel A/B：固定 96 次及输入签名，比较单次耗时、梯度误差、显存和 step E2E（E005）。
- 对 Host 路径做时间戳对齐：量化 copy_/to/_to_copy/item/synchronize 与 Device Free 区间重合比例，并验证异步化后无竞争、无额外同步（E001、E007）。
- 对通信做全 rank 时间线验证：分解入口等待、传输、rank skew 和前后算子空泡，再决定是否调整同步或 overlap（E006、E010）。
- 若复采 Host trace，检查实际时间跨度、CPU 覆盖、trace_overrun、dropped、`.read_error` 和 Device 时间线是否同窗；不完整 trace 不用于定量结论（E020、E021）。

## 十四、后续需要补充的数据

| 数据 | 优先级 | 原因 | 验证的假设 | 获取方式 | 可替代数据 |
|---|---|---|---|---|---|
| 与 GPU/NPU 比对同一次训练窗口的 NPU Host/Prof 时间映射 | P1 | 自动识别的比对产物时间范围为 2026-11-09，而 Host 包为 2026-11-23；若无法证明是同一 run、step 和进程窗口，Host 证据只能作为旁证，不能直接归因于已有算子差异。 | Host 包中的调度、频率、NUMA 或 overlap 问题与比对结果中的 Host API/设备空闲具有同一运行窗口关联。 | 在同一 NPU 训练任务、相同模型配置和稳态 step 窗口同步采集原始 Prof 与 hostbound 数据，并保留 run ID、step 时间戳、PID/TID、Rank 和 NPU 映射；优先补充现有原始 Prof 与 collection_manifest 的关联信息。 | 提供现有原始 NPU Prof 的 step 时间戳及 Host 包 PID/Rank 映射、选取代表性稳态 step 做一次短时同步复采、GPU trace 中完整的 Host API 时间线及进程线程信息、已有 GPU 机器的等负载系统监控和 CPU/NUMA 快照 |
| 两侧原始 Prof（NPU *_ascend_pt 目录 + GPU *.pt.trace.json） | P0 | 比对产物中 GPU device 时间仅 54.3% 归属到算子、NPU 算子表存在 282.5 ms 重复，且无 KernelCompare/单次执行明细；要确认 swiglu bwd 9.49× 是否为形状/精度差异，必须看原始 kernel 明细与张量签名。 | H4（异名/拆核/未匹配）与 H1（swiglu bwd 真实劣化） | 在 NPU 训练机（Ascend，容器内）用 msprof 采集单 step，产物目录需含 ASCEND_PROFILER_OUTPUT/（DB 或 Text）与 trace_view.json；在 H20 机器用 torch.profiler 导出 *.pt.trace.json（单 step，建议 with_stack）。把两侧目录放到可访问路径后重跑 prof-compare（--use_input_shape、--host-kernel）。 | 已有的 performance_comparison_result_20261109093518.xlsx（但缺 kernel 级与单次明细）、op_statistic.csv 的 OP Type + Count（无 shape/dtype）、step_trace_time.csv（仅总量）、无、比对侧若已有 msprof collection-dir，可用其 Host/Device 时间线近似对齐（需标注时钟域为近似关联）、npu-smi info -t product -i 0 -c 0（包内未采）、用 --minimal 或提高 --buffer-size 降低事件速率后复采、用 sched_switch 的 R+ 切出与同核执行重叠做竞争候选（本轮已量化）、本轮已通过进程/负载身份比对判定不是同一负载（Host 包为 host_stress_train，比对为 DeepEP rank0 vs H20）、若无法提供完整配置，至少提供两侧原启动命令、训练日志中的 step 时间、模型与并行切分、batch/序列长度和观察到的慢 step。、若完整目录过大，优先回传 NPU kernel_details.csv、op_statistic.csv、communication.json、step_trace_time.csv、trace_view.json，以及 GPU trace 和两侧 profiler 元数据。、若不能授权全机 ftrace，先使用同窗 msprof 的 Host API 与 Device 时间线验证 copy/free；在此之前不对 IRQ、NUMA 或绑核下结论。 |
| 两侧运行配置对齐信息（模型/batch/序列长度/TP-EP 切分/world size/step 类型） | P1 | 本产物显示 NPU 更快，与用户线索相反；必须先确认是否同一工作量，否则“快 31%”与“慢”的结论都不可用。 | 用户所述“NPU 更慢”与本比对不是同一场景 | 由用户或主控确认：两侧模型配置、global batch、seq len、TP/EP/PP 切分、world size、采集 step 类型（是否含 optimizer step）。 | 本次 GPU trace 中的 GEMM shape（a[16384x1024]、grouped_gemm a[162944x1024] num_groups 128）可作为间接证据 |

## 十五、专项报告及附件

- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\result.md
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\t01_analysis.json
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\analyze_cmp.py
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\analyze_extra.py
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T01\shape_check.py
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\result.md
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe.json
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe2.json
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\trace_scan.json
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe.log
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe2.log
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\trace_scan.log
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe.py
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\host_probe2.py
- D:\dsh-insight-data-test\cases\CASE-20261218-0002\agents\T02\trace_scan.py

---

本报告由 智析 · Insight Agent 生成。证据编号可在 HTML 报告中点击跳转。日志内容均已转义，仅作为诊断数据呈现。