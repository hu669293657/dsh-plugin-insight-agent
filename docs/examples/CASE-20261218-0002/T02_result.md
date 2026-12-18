# T02 · Host 性能分析专项报告（cpu-host-performance）

- 任务 ID：T02 ｜ Agent：Host 性能分析 Agent ｜ Skill：cpu-host-performance
- 输入：`D:\harness\work\pkg_win`（只读）+ 其 `hostbound/` 子目录
- 产出：`result.md`（本文件）、`host_probe.json`、`host_probe2.json`、`trace_scan.json`、`host_probe.log`、`host_probe2.log`、`trace_scan.log`、`host_probe.py`、`host_probe2.py`、`trace_scan.py`
- 说明：Skill 自带 `analyzer/analyze_cpu_trace.py` 已在本机启动（763 MB trace + 2×103 MB 进程快照），**超出本轮时间预算未完成，已终止**，因此 `hostbound_report.html / report_data.json / bind_design.json` **未生成**（见「局限」）。本轮用自建只读脚本完成等价证据提取。

---

## 0. 一句话结论

**本次 Host 采集不足以解释「NPU 比 GPU 慢」的算子比对结果**：采集包内的业务是 `host_stress_train/train.py`（DP16/PP1/TP1，2000 step），而比对目录是 `cmp_deepep_rank0_vs_h20`（DeepEP rank0 vs H20），**两者不是同一个训练负载**。
在该采集窗口内，**Host 侧没有出现可解释设备空泡的瓶颈**：CPU 全机 91.2% idle、无 CPU 配额限流、无降频（320 个 policy 全部 performance@3.0 GHz）、业务线程唤醒后排队等待 P99 仅 5 µs、跨 NUMA 迁移 1 秒内仅 11 次、业务线程落在 NPU SQ 中断核上的时间占比 0.22%。
**唯一值得跟进的 Host 现象**是：16 个 NPU die 的 `sq_send_trigger_irq` 各被钉在 1 个 CPU 上、速率 1.4–1.7 万次/秒、这些核 29–37% 时间处于硬中断、且被 unbound kworker 占用 80–88%；以及 16 个 die 的中断核在 8 个 NUMA 节点上分布不均（node5 有 5 个、node7 为 0）。但**缺少 Device 时间线与 NPU→CPU 硬件亲和**，只能作为「Host 侧风险 / 待验证」，不能判定为根因。

---

## 1. 采集对象与身份（file 证据）

| 项 | 值 | 来源 |
|---|---|---|
| 机型 | Kunpeng 920 7285Z，aarch64，4 socket × 80 core × 2 SMT = 640 CPU，8 NUMA（0-79/80-159/…/560-639） | `system_info.txt`、`lscpu.txt`、`numa.txt` |
| NPU | **Atlas 800T A3**（dump 命中 `Atlas 800T A3`），8 NPU × 2 die = 16 颗 Ascend910，npu-smi 26.0.rc1 | `environment/msprechecker_dumped.json`、`npu_smi_map.txt` |
| OS/内核 | openEuler 22.03 LTS-SP4，5.10.0-216.0.0.115.oe2203sp4.aarch64 | `environment/host/os_release.txt`、`metadata.txt` |
| 业务进程 | `torchrun --nproc_per_node=16 /home/hxl/host_stress_train/train.py --dp 16 --pp 1 --tp 1 --steps 2000`（PID 828213），16 个 rank（829649–829664），每 rank 独占 1 个 die | `pid_*_cmdline_start.txt`、`npu_smi_info.txt` |
| 训练启动时间 | 日志 `train_16c_dp16_pp1_tp1_163310.log` → 16:33:10 启动 | `ps_end.txt` |
| 采集窗口 | 2026-11-23 16:50:37 → 16:51:13，ftrace 10 s，全 640 CPU，全量事件 | `metadata.txt` |
| 运行位置 | Docker 容器 `9fd65a03…`，cpuset 0-639 / mems 0-7 | `pid_*_cgroup_start.txt`、`process_start.json` |

---

## 2. 假设逐条验证

### H1 「未运行在高性能频率 / 降频 / 离线 CPU / 功耗策略限制」→ **已排除（OS 层面）**

- `frequency_start.json`：320 个 policy，`scaling_governor=performance`（320/320），`scaling_max_freq=3000000 kHz = cpuinfo_max_freq`，`scaling_min_freq=400000 kHz`，`capability=available`。
- `frequency_samples.jsonl`（3 个采样点，跨度 7.36 s）时间加权平均：**min 2,997,273 kHz / mean 2,999,335 kHz / max 3,000,556 kHz**；低于 90% 满频的时间占比 >5% 的 policy 数 = **0**。
- `cpu_online.txt` = `0-639`，无离线 CPU；`lscpu` 标注 `Frequency boost: disabled`（Kunpeng 上该开关通常无实际语义）。
- 边界：仅 3 个 sysfs 采样点、trace 中 `cpu_frequency` 事件仅 240 条、**无 PMU 校验**；BMC/BIOS 固件功耗策略（温度/功耗封顶）未采集 → 固件层仍「未知」，但已观测窗口内无降频。

### H2 「CPU affinity / NUMA 放置不合理，导致跨 NUMA 或调度等待」→ **无绑核（事实）+ 跨 NUMA 运行开销极小（量化）；硬件亲和缺失**

- **完全无绑核**：16 个 rank 与 torchrun 的 `taskset -pc` 前后均为 `0-639`；线程级 `allowed_cpus` 均为 640 个；容器 `cpuset.effective_cpus=0-639`、`cpuset.effective_mems=0-7`；无框架 binder 痕迹。
- **无 CPU 配额限流**：容器 cgroup `cpu.cfs_quota_us=-1`、`cpu.stat: nr_periods 0 / nr_throttled 0 / throttled_time 0`。
- **跨 NUMA 运行开销（trace 1 s 窗口，225 个业务线程）**：跨 NUMA 迁移 **11 次**；`acl_thread` 多数只落在 1–2 个 CPU 上，`pt_autograd_N` 几乎每个线程固定 1 个 CPU。→ 调度器基本把线程留在原核，**不存在大规模跨节点抖动**。
- **内存页分布偏斜**（`pid_*_numa_maps_end.txt` 汇总，16 rank 共约 1005 万页）：node2 39.4%、node5 15.3%、node1 11.6%、node6 8.9%、node0 7.2%、node3 6.7%、node7 6.1%、node4 4.6%。`kernel.numa_balancing=0`（autoNUMA 关闭），页不会自动迁移。→ 属「拓扑偏离 = 潜在配置风险」，**页分布本身不能证明远端访存流量**（Skill 规则）。
- **NPU→CPU 硬件亲和缺失**：`npu_smi_map.txt` 无 CPU Affinity 列，包内也没有 `/proc/irq/*/smp_affinity`。按 Skill 规则，机型为 **A3** 且缺显式亲和 → 硬件亲和保持未知，**无法给出「观测 NUMA → 亲和 NUMA」判定**；后续若做绑核，只能走 A3 分配策略（按逻辑 NPU ID 在可用 NUMA 间均衡轮转）并标注为策略而非硬件事实。
- **待验证线索**：16 个 `sq_send_trigger_irq` 所在 CPU 在 NUMA 上分布不均 —— node0:1(18)、node1:3(80/95/156)、node2:1(200)、node3:3(251/291/292)、node4:1(365)、node5:5(411/416/426/430/449)、node6:2(540/550)、**node7:0**。均匀应为每节点 2 个。缺 IRQ→设备→NUMA 映射，暂不能定性。

### H3 「IRQ / 跨进程抢占 / GIL / DataLoader 造成 Host 停顿与下发延迟」→ **IRQ 集中在 16 个专用核（已观测）；调度等待可忽略（已量化）；GIL 无数据；DataLoader 不存在**

**IRQ（file + tool）**
- `/proc/interrupts` 前后差分（窗口约 44.4 s，见「局限」）：总中断 **27,278,132**；其中 `GICv3 26 Level arch_timer` 15,756,745；**16 条 `ITS-MSI … sq_send_trigger_irq` 各 619,604–762,716 次（14.0–17.2 千次/秒），每条 100% 集中在 1 个 CPU**；16 条 `cq_update_irq` 各约 11.6 千次（≈262 次/秒），同样单核；`dma_done_irq` 各约 3.5 千次。
- trace 1 s 窗口内，这些核的硬中断时间 **0.2855–0.3733 s/s（29–37%）**，软中断 <1 ms；核上任务时间主要被 **unbound kworker（`kworker/u1280:x`、`kworker/u1289:x`，最高 0.884 s/s）** 与 `dev3_sq_task`(cpu80)、`dev7_sq_task`(cpu426) 占据，**几乎不是业务线程**。
- **业务线程落在这些核上的时间仅 0.051 s / 23.20 s = 0.22%** → 中断没有直接抢占业务线程 CPU；但「每 die 的提交路径只有 1 个 CPU 承载 1.5 万次/秒硬中断」这一点对下发延迟的潜在影响**待验证**（需 host_analyzer / msprof 对齐）。
- `dev0..dev15_sq_task` 内核线程（ps_end，PSR=最近运行核）分别落在 192/456/179/80/174/155/222/426/264/94/148/290/96/424/70/260，多数处于 D 态，**与 SQ 中断核仅 2 个重合**。

**抢占与调度等待（tool，trace 1 s 窗口）**
- 业务线程 **唤醒→切换延迟**：n=602,831，**P50 2 µs / P90 3 µs / P99 5 µs / 均值 2.59 µs / 最大 238.8 ms**；>1 ms 仅 3 次、>10 ms 仅 2 次。→ **排队等待可忽略**。
- `schedstat` 差分（44.4 s）：全机 `run_delay` 合计 **10.5 s**，对应 `rq_cpu_time` 2309.9 s，**等待占比 0.45%**，平均每时间片等待 0.27 µs；单核最大 cpu330 等待 267 ms（占其运行时间 3.87%）。
- **R+ 抢占**：业务线程 1 s 内 24,862 次，**99.7% 发生在 `acl_thread`**（14 个线程）。但这些线程本身切换频率极高（`acl_thread` 311,217 次/秒切换、平均时间片 21.6 µs；`release_thread` 251,740 次/秒、平均 6.4 µs），且唤醒后 2–5 µs 即上核 → 属「高频短任务」而非「排队饥饿」。
- **GIL**：包内无 gil_tracer 数据 → **无法评估**（missing data）。
- **DataLoader**：16 个 rank 进程线程清单为 `Hccl_ThrdManage`(36)、`AOE_RTKB`(16)、`CaffeTaskThread`(5)、`python3`(3)、`hccl_watchdog_t`(2)、`acl_thread`/`release_thread`/`pt_autograd_N`/`RT_RECYCLE_N` 等 89 个线程；**无 DataLoader worker 进程/线程**（该负载是 host 压力训练脚本）。

### H4 「Host/Device overlap 不充分或 HCCL 等待线程占关键 CPU」→ **无 Device 时间线，只能给 Host 侧风险；Host 无饱和证据**

- Device 侧（`npu_smi_info_start.txt` vs `npu_smi_info.txt`）：start AICore% 42/42/42/36/11/0/0/34/…；end **41/34/1/0/1/1/18/25/31/35/26/33/30/30/30/41** → 平均约 26–30%，**end 快照中 NPU1、NPU2 共 4 个 die 仅 0–1%**。设备大部分时间空闲。
- Host 侧：`/proc/stat` 差分（44.4 s）**全机 idle 91.22%、user 3.17%、system 4.40%、irq 1.12%、softirq 0.09%、iowait 0.00%、steal 0.00%**；平均单核忙碌 8.80%，单核最高 69.71%（cpu292，正是 SQ 中断核）。业务线程在 trace 1 s 窗口内合计运行 23.20 s（≈23 个逻辑核）。
- HCCL：每 rank 36 个 `Hccl_ThrdManage` 线程 + 2 个 `hccl_watchdog_t`，在 1 s 窗口内 **几乎不占 CPU**（`Hccl_HeartBeat` 合计 0.062 s，32 个 `hccl_watchdog_t` 合计 0.001 s）→ **HCCL 等待线程未占用关键 CPU**。
- **判定限制**：包内无 msprof/CANN collection-dir，**无法建立 Device 空泡与 Host 等待的同窗对齐**。按 Skill 规则 6，本轮只能表述为「Host 侧风险/疑似」，不得声称 HostBound 根因。且 Host 侧并无 CPU 饱和/限流/降频证据可与设备 0–1% 的空泡对应。

### H5 「Host 采集与算子比对不是同一次训练窗口」→ **成立（强证据）**

- Host 包业务 = `/home/hxl/host_stress_train/train.py --dp 16 --pp 1 --tp 1 --steps 2000`，16:33:10 启动，16:50:37 采集。
- 比对目录 = `D:\harness\work_cmp\cmp_deepep_rank0_vs_h20`（DeepEP rank0 vs H20），**不是同一模型/同一脚本**。
- 该比对数据不在本任务可访问范围内，**其采集时间窗无法核对**；但仅负载身份不一致这一条已足以判定：**本 Host 现象不能直接解释已有比对结果**。

---

## 3. 可归因于业务 Rank 的等待 / 抢占 / 跨 NUMA 开销（量化）

**trace 1 s 窗口（434/640 CPU 有数据，见「局限」），225 个业务线程：**

| 指标 | 值 |
|---|---|
| 业务线程总运行时间 | **23.20 s / s（≈23.2 个逻辑核）** |
| 其中 `pt_autograd_*` | 11.93 s（16 线程，各约 0.75 s；切换仅 103 次 → 长时间片，无争用） |
| 其中 `acl_thread` | 6.73 s（14 线程；切换 **311,217 次**→ 21.6 µs/片；R+ 抢占 24,862） |
| 其中 `release_thread` | 1.62 s（16 线程；切换 **251,740 次**→ 6.4 µs/片） |
| 其中 `python3` 主线程 | 1.72 s（16 线程，各约 0.108 s） |
| 其中 `RT_RECYCLE_*` | 1.09 s |
| **唤醒→切换等待** | n=602,831；P50 2 µs / P99 5 µs / max 238.8 ms；>1 ms 3 次 |
| **R+ 被抢占** | 24,862 次（99.7% 在 acl_thread） |
| **跨 NUMA 迁移** | **11 次** |
| **落在 16 个 NPU SQ 中断核上的运行时间** | **0.051 s（0.22%）** |

**进程快照窗口（≈42.1 s，process_start/end）：** 16 rank 线程 CPU 时间合计 **966.6 s（≈23 核）**，每 rank 56.3–63.8 s；全机所有进程 CPU 时间合计 2010.5 s。

---

## 4. 采集完整性与缺口

- **ftrace 丢失**：`trace_overrun.txt = 4,278,135`；`trace_stats` 汇总 640 个 CPU 缓冲 entries **67,104,077**、overrun **4,278,135**、dropped 0，34 个 CPU 有丢失（最差 cpu18 overrun 472,913）。
- **导出严重不完整（关键）**：`trace.txt` 仅 **6,501,021 行**，时间戳只覆盖 **8810995.200–8810996.200（1.00 s）**（采集声明 10 s），且 **仅 434/640 个 CPU 有任何事件，206 个 CPU 完全静默**；而这 206 个 CPU 在 `trace_stats` 中 entries 均 >0（如 cpu14 200,689、cpu16 120,114、cpu12 130,949）→ 导出只拿到缓冲事件的约 **9.7%**。**所有 ftrace 结论必须限定在「1 秒、434 核」窗口内。**
- **快照差分窗口 ≠ trace 窗口**：`/proc/stat`、`/proc/interrupts`、`/proc/softirqs`、`schedstat` 的前后快照相隔约 **44.4 s**（含 31.6 s 采集准备 + 10 s trace），不是 10 s。
- **采集缺项**：`numactl -H` / `numastat` / `numastat -p` 全部 `COMMAND_NOT_FOUND`（41 项）；cpuidle sysfs `UNSUPPORTED`；`/proc/pressure/{cpu,memory,io}` `UNAVAILABLE`；PID 957293（采集器子进程）已退出；`atb`/`mindie` 环境 `UNSUPPORTED`。
- **NPU→CPU 硬件亲和未采集**；**无 msprof / gil_tracer / PMU 数据**。

---

## 5. 建议动作（均需用户授权，本轮未执行任何变更）

1. **重新采集同一负载的 Host 证据**：在**与比对数据同一次训练**（同一脚本、同一 step 区间）用 `sudo bash scripts/cpu_trace_collect.sh --pid <rank PIDs> --duration 30` 复采；把 `--buffer-size` 提高或改用 `--minimal`/`--frequency-interval 2` 降低事件速率，避免 16 MB/CPU 缓冲在 10 s 内回绕；复采后核对 `trace_stats` 与实际导出行数/时间跨度一致。
2. **补齐 NPU 硬件亲和**：`npu-smi info -t product -i 0 -c 0`、`cat /sys/class/dmi/id/product_name`、每 die 的 `/proc/irq/<N>/smp_affinity_list` 与 `/sys/bus/pci/devices/<BDF>/numa_node`，才能判断「观测 NUMA → 亲和 NUMA」。
3. **补 Device 时间线**：同窗口 msprof collection-dir，用于确认设备空泡是否与 Host 等待同期（本轮缺此证据，故不下 HostBound 结论）。
4. **如需验证 IRQ 影响**：用官方 `host_analyzer` 生成建议与预检（只读），重点评估 16 个 `sq_send_trigger_irq` 单核 1.5 万次/秒 + 29–37% 硬中断是否成为该 die 的下发瓶颈；**不要**默认执行 IRQ 绑核、停 irqbalance 或 migratepages。
5. **绑核方案前置条件**：当前无框架 binder、容器 cpuset 全开、CPU 配额无限 → 若要做 locality 实验，须先按 Skill 流程 `ascend_bind.py plan` 逐 TID 核对，并按 A3 分配策略（缺硬件亲和）标注为实验候选，而非硬件事实。
6. **GIL / DataLoader 结论**：本负载无 DataLoader；GIL 需 `gil_tracer`（root + sysTrace + 指定 PID + 短窗口）单独授权采集。

---

## 6. 局限

- Skill 官方分析器 `analyze_cpu_trace.py` 未在时间预算内完成，**未产出 `hostbound_report.html` / `report_data.json` / `cpu_binder_simple.py` / `bind_design.json`**；主控可在更长预算下重跑（建议先按第 5 条复采，否则分析器同样会被 1 s/434 核的残缺 trace 误导）。
- `schedstat` 字段映射：本内核 `cpuN` 行前 6 个字段恒为 0，实际 `rq_cpu_time/run_delay/pcount` 位于第 7/8/9 个字段（已按实测校正）。
- 快照差分窗口 44.4 s 与 trace 窗口 1 s 不可互换；IRQ 速率、CPU 利用率按 44.4 s 计算，调度/中断时间按 trace 1 s 计算。
- 比对数据 `D:\harness\work_cmp\cmp_deepep_rank0_vs_h20` 不在本任务可访问范围，未读取。
- 未做任何现场变更、未运行 PMU/GIL/msprof/绑核工具。
