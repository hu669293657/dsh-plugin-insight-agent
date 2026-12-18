# D:\dsh-plugin DSH Skill 元数据调研报告

- 调研范围：`D:\dsh-plugin` 下实际存在的 7 个 Skill 目录（ascend-dump-analyzer、cluster-analysis、cluster-compare、cpu-host-performance、ibmc-analyzer、issue-analyzer、prof-compare）。
- 调研方式：**只读**。未执行任何 Skill 附带脚本，未修改 `D:\dsh-plugin` 中任何文件；仅用 `read` / `grep` 读取文本，并对目录做列举与哈希。
- 机器可读版本：`D:\harness\.tmp\research\skills.json`（UTF-8，合法 JSON，字段名 camelCase）。
- 引用约定：「…」后的 `L16` 表示该 Skill 的 `SKILL.md` 第 16 行；`README L9` 表示其 `README.md` 第 9 行；`pipeline.md L30` 表示对应 reference 文件行号。
- 未读取的大文件：`ascend-dump-analyzer\references\ascend-compatibility.json`（2,766,312 字节），仅记录名称与大小。

---

## 0. 总览

| Skill | 分析什么 | 必需输入 | 主要输出 | 关键脚本 | 是否适合并行 | 主要风险 |
|---|---|---|---|---|---|---|
| ascend-dump-analyzer | 昇腾环境 dump 采集/单份分析/多份配置漂移比对/版本配套核对 | 一份 dump（多份比对时 ≥2 份），或版本清单 JSON | 模板 HTML（`ascend_analysis_*.html` / `ascend_comparison_*.html`）+ 同名 Markdown 摘要 | `references/msprechecker_dump.py`、`check_compatibility.py`、`compare_dumps.py`、`render_report.py` | 适合（分析侧轻量）；同一目标机勿并发采集 | 采集脚本在目标机执行系统命令、网络探测、权重 SHA-256（高 IO）；输出含敏感信息需脱敏 |
| cluster-analysis | 单份昇腾 NPU 卡级 Prof 或已有 cluster_analysis_output 的性能分析（单卡/多卡、慢卡、通信、Advisor、双卡比对、泳道） | Prof 数据目录（单卡目录或多卡根目录）或 cluster_analysis_output | `cluster_analysis_mw/performance_report.html` + advisor/recipes/swimlane/insight/比对子报告 | `scripts/run_workflow.py`（编排）、`detect_prof.py`、`advisor_fallback.py`、`cluster_fallback.py`、`recipe_fallback.py`、`compare_fallback.py`、`swimlane_analyzer.py`、`insight_locator.py`、`report_generator.py` | 内部按波次并行（每波 ≤3）；**不适合对同一数据集并行** | 高 CPU/内存/IO（数百 MB trace 流式解析、23+1 recipe）；在输入根下写 `cluster_analysis_mw/`、`cluster_analysis_output/`、`_history/`；`--force` 时移动旧产物、删除旧 xlsx；模板依赖 CDN |
| cluster-compare | 两个集群（多卡）Prof 数据的集群级比对与劣化归因 | 集群 A、B 各一份（DB：`cluster.db`/`cluster_analysis.db`；TEXT：`cluster_step_trace_time.csv`+`communication_group.json`） | `cluster_compare_report.html` + `cluster_compare_report.md` + 单集群 `cluster_data_summary.md` | `cluster_data_extractor.py`、`generate_cluster_report.py`、`generate_cluster_md.py`、`run_advanced_analysis.py`、`verify_extracted_metrics.py` | A/B 两侧可并行；同一 data-dir 不宜并发 | 阶段 0 `pip install msprof-analyze`；进阶分析会**向原始 DB 追加 ClusterTimeSummary 表**；写 `<data-dir>/advanced_work/`；HTML 依赖 CDN；Windows 非 ASCII 路径临时建 Junction |
| cpu-host-performance | Linux Host/CPU 侧瓶颈诊断：高性能模式/最高频率核查、ftrace + Host 快照采集与分析、Rank/线程识别、NUMA 绑核、A/B 验证与回滚 | 轻量分支：目标宿主机或已有采集包；完整分支：`cpu_trace_*.tar.gz`/zip/目录/裸 ftrace/Chrome JSON/原生 dump JSON | `hostbound_report.html`（6 节离线单文件）+ `report_data.json` + `cpu_binder_simple.py` + `bind_design.json`；采集包 tar.gz | `scripts/cpu_trace_collect.sh`（采集）、`analyzer/`（离线分析）、`hostbind/` + `scripts/ascend_bind.py`（现场闭环）、`cpu_power_audit.py`、`generate_customer_binding.py` | **不适合**同机并行采集/绑核；离线分析可并行 | 采集需 root、ftrace buffer 默认 16384 KiB/CPU（256 核约 4 GiB）；客户模板 `cpu_binder_simple.py` 直接执行无预检/回滚（taskset、可能停 irqbalance、写 IRQ 亲和、migratepages）；`ascend_bind apply --execute` 改系统亲和 |
| ibmc-analyzer | 华为 iBMC 一键收集/带外日志 → 硬件健康判定、问题分级、多机对比 | `dump_info` 目录 / 含 `dump_info` 的机器目录 / `.zip` `.tar.gz` `.tgz` `.tar` | 每台 `<机器>_bmc.json`、多机 `all_machines_bmc.json`、`BMC诊断报告_*.html`（单机/集群对比） | `parse_bmc_collect.py`、`generate_bmc_report.py`、`run_bmc_report.py`（一键） | 适合按机器并行；同一输出目录不可并发 | `run_bmc_report.py` 启动时**删除输出目录内全部 `*_bmc.json`**；旧版 Python 解压无过滤；同机型同 SN 可能互相覆盖 |
| issue-analyzer | 昇腾现网故障日志取证（plog/slog/host/device/framework/dmesg），带证据链与回验的 Markdown 报告 | 现网日志目录/日志包 | `analysis_out/report_<问题简称>_<日期>.md` + manifest/hits/stats/timeline/evidence/verify 产物 | `scripts/log_analyzer.py`（scan/extract/stats/context/verify） | 适合跨日志包并行；同案例内 L0→L3 有顺序依赖 | 大日志（MB~GB）扫描 IO 高；单文件 >2MB 或 >10000 行禁止直读；原始日志只读，不执行修复命令 |
| prof-compare | 两份单卡 Prof 的算子级细粒度比对（GPU JSON trace vs NPU DB/文本；NPU vs NPU）与已有 compare xlsx 的分析翻译 | 模式一：`-d` + `-bp` 两份 Prof；模式二：`performance_comparison_result_*.xlsx` | `compare_analysis_report.html`、`compare_analysis_result.json`、`chinese_xlsx/compare_chinese_result.xlsx` + `chinese_csv/` | `run_compare.py`（直比编排）、`main_analyzer.py`、`host_kernel.py`、`kernel_execution.py`、`html_generator.py`、`csv_translator.py`、`parsers/` | 适合跨 Prof 对并行 | **自动 `pip install msprof-analyze`**；**openpyxl 为必需第三方依赖且未随 skill 分发**；大 trace/DB 解析内存与耗时高 |

## 0.1 跨 Skill 的路由与互斥关系

各 Skill 的 `description` 已内置互斥指引，插件做意图路由时应直接复用：

| 用户意图 | 应路由到 | 明确排除 |
|---|---|---|
| 现网故障日志取证（plog/slog/host/device/framework/dmesg） | issue-analyzer | Prof 性能分析、两份 Prof/集群对比、环境配置采集比对、BMC 诊断 |
| 单份 Prof 或已有 cluster_analysis_output 的性能分析（单卡/多卡、慢卡、Advisor、通信） | cluster-analysis | 两份集群采集对比（cluster-compare）、故障日志（issue-analyzer）、Host 系统级瓶颈（cpu-host-performance） |
| 两份**集群级（多卡）** Prof 比对、定位劣化原因 | cluster-compare | 单卡/单机算子级比对（prof-compare）、单份数据分析（cluster-analysis）、现网故障排查（issue-analyzer） |
| 两份**单卡/单机** Prof 的算子级细粒度比对（GPU/NPU、NPU/NPU）、compare xlsx 翻译 | prof-compare | 集群级多卡比对（cluster-compare） |
| 环境采集、dump/预检分析、多环境配置漂移、版本配套核对 | ascend-dump-analyzer | 现网故障日志取证（issue-analyzer）、Prof 性能分析（cluster-analysis）、BMC 硬件健康（ibmc-analyzer） |
| BMC 一键收集/带外日志、硬件健康、多机对比 | ibmc-analyzer | OS/应用层日志排查（issue-analyzer）、昇腾环境配置快照与比对（ascend-dump-analyzer） |
| CPU 高性能模式/最高频率、Host/CPU 拖慢、ftrace、绑核、NUMA、GIL/PMU/IRQ | cpu-host-performance | 仅 NPU 算子分析、通用 Prof 比对、故障日志排错 |

其他关联：

- **issue-analyzer → ascend-dump-analyzer**：需要环境版本/配置佐证版本类问题时联动（issue SKILL.md L133）。
- **issue-analyzer → cpu-host-performance**：日志指向 host 侧性能/调度问题且文本证据不足时联动，需用户提供 ftrace/trace（issue SKILL.md L134）。
- **cpu-host-performance → ascend-dump-analyzer**：采集包内 `hostbound/environment/msprechecker_dumped.json`（及独立副本）可交给 ascend-dump-analyzer（cpu SKILL.md L77、L134）。
- **cluster-analysis → cluster-compare**：前者生成的 `cluster_analysis_output` 可作为后者的输入。
- **cluster-analysis 内置 prof-compare 副本**：`scripts/prof_compare/` 是 prof-compare 脚本的同源分支（文件大小相差数百字节），由 `vendor_bridge.py` 调用；其 xlsx 读写用自研 `xlsx.py`（zipfile + XML），**不依赖 openpyxl**。
- **ibmc-analyzer ↔ issue-analyzer**：BMC 的 SEL/掉电/端口事件需与 OS/dmesg/npu-smi 时间线对齐（ibmc SKILL.md L194、L204）。

## 0.2 值得注意的异常与约束

1. **全部 7 个 Skill 都没有 requirements.txt / pyproject.toml / setup.py**。唯一的硬性第三方依赖是 prof-compare 的 `openpyxl`（`main_analyzer.py` L24 顶层导入，缺失即 ImportError），未随 skill 声明或分发。
2. **可选第三方库**：cluster-analysis 的 `ijson`（`lib/insight_data.py` L72-84 try import，缺失回退内置流式解析）；ascend-dump-analyzer 的 `psutil`（`msprechecker_dump.py` L570-578 try import）。
3. **外部工具依赖**：msprof-analyze（cluster-analysis 原生优先但可 `--no-native`；cluster-compare 阶段 0 与进阶分析必需；prof-compare 模式一自动 `pip install`）。cpu-host-performance 依赖的官方 `gil_tracer` / `function_monitor` / `host_analyzer` / `msprof` **不随 skill 分发**，只消费其输出或生成调用计划。
4. **硬编码兄弟目录路径**：`cpu-host-performance\scripts\update_ascend_dump_bundle.py` L10 与 `tests\test_standalone_collector.py` L54 都读取 `../ascend-dump-analyzer/references/msprechecker_dump.py`——两个 skill 必须保持同级目录，否则维护脚本与该测试不可用。
5. **Linux-only 组件**：cpu-host-performance 的采集脚本（Bash 4+/awk/tracefs/root）、`hostbind`（`fcntl`、`taskset`、`npu-smi`，`cli.py` L19-20 要求 `os.name=='posix'`）；ascend-dump-analyzer 的 `msprechecker_dump.py`（`pwd`/`grp`、`/usr/local/Ascend/...`、`/usr/local/sbin/npu-smi` 兜底路径）。两者的**离线分析器都可在 Windows 运行**（cpu README L69 建议 `python -X utf8`）。
6. **会写入源数据目录的 Skill**：cluster-analysis（`cluster_analysis_mw/`、`cluster_analysis_output/`、`cluster_summary/`、`_history/`；`--force` 时 `shutil.move` 旧产物；原生 compare 归一化时 `os.remove` 旧 xlsx）；cluster-compare（`<data-dir>/advanced_work/`、单集群 MD 写入原始数据文件夹、进阶分析向原始 DB 追加 `ClusterTimeSummary`）；ibmc-analyzer 的 `run_bmc_report.py`（删除输出目录内 `*_bmc.json`）。
7. **CDN 依赖**：cluster-analysis `scripts/report_assets/template.html` L7-8 与 cluster-compare `templates/cluster_compare_report.html` L7-9 引用 Tailwind CDN、ECharts 5.5.0（cluster-compare 另有 Google Fonts）；离线时 cluster-analysis 图表回退为数据表。cpu-host-performance 的 `hostbound_report.html` 明确「无 CDN/外部 JS」。
8. **Windows 特有注意事项**：cluster-compare 禁止内联 `python -c`（SKILL.md L309）并为非 ASCII 路径临时创建 Junction（L308）；ibmc-analyzer 控制台 cp936 乱码（`run_bmc_report.py` 自动改 UTF-8）；cpu-host-performance 控制台 GBK 建议 `python -X utf8`。
9. **frontmatter 极简**：7 个 SKILL.md 的 frontmatter 只有 `name` 与 `description` 两个键（无 license / allowed-tools / version）。其中 5 个 description 带双引号，cluster-analysis 与 ibmc-analyzer 为无引号 YAML 标量；cpu-host-performance 的 description 以英文 `Use when` 开头。
10. **目录里没有 ascend-dump-analyzer 的 tests**（其 README L7 提到仓库级 `tests/ascend-dump-analyzer/`）；cluster-analysis、cpu-host-performance、prof-compare 自带 `tests/`。
11. **历史路径残留**：`cpu-host-performance\docs\upgrade-plan.md` L4 提到原仓库 `D:/skills/cpu-host-performance`（文档记录，非代码硬编码）。
12. **会话目录中的重名/近似 Skill（不在本次扫描根下）**：当前会话的 skill 目录里还有一个 `compare-analyzer`（“Compares two Prof datasets (GPU vs NPU / NPU vs NPU) by auto-installing and calling msprof-analyze compare…”），与 prof-compare 功能重叠；插件做路由时需注意潜在冲突。本报告未扫描其内容。
13. **预置的 `__pycache__` 目录**：5 个 Skill 下存在 `__pycache__`（ascend-dump-analyzer 1 个、cluster-analysis 5 个、cluster-compare 1 个、cpu-host-performance 5 个、prof-compare 3 个；`.pyc` 最新时间 2026-11-30），早于本次调研，**非本次产生**。统计与文件清单已排除它们，数量见附录 A；无 `.git` / `node_modules`。

---

## 1. ascend-dump-analyzer

目录：`D:\dsh-plugin\ascend-dump-analyzer`（17 个文件，3,100,276 字节；SKILL.md 6,885 字节；SHA256 `BA28BD503D1DB3C3B4D615CD8A0B60C13E7CF2BC85405846498E838A88709A0E`）

### 1.1 YAML frontmatter（全部字段）

- `name: "ascend-dump-analyzer"`（L2）
- `description: "用于 Ascend 昇腾服务器环境采集、dump/预检信息分析、多环境配置漂移比对，以及核对已安装或拟部署的硬件、Ascend HDK、CANN、TorchNPU、训练和推理组件版本配套。也用于用户明确指定本 skill 后提供的 .json、.log、.txt 或目录。一般现网故障日志取证用 issue-analyzer，Prof 性能分析用 cluster-analysis，BMC 硬件健康诊断用 ibmc-analyzer。"`（L3）
- 无其他键。

### 1.2 描述与适用场景

- 「采集昇腾训练与推理环境快照，分析单份 dump 或比对多份 dump 的配置漂移，也可对版本清单单独做离线配套核对。」（L8）
- 只核对版本、查下载选项或查硬件与安装包条目时走 `references/compatibility_inventory.md`（L10）。
- 「非 dump 的故障日志只提取其中可核实的环境事实，并标明覆盖范围。」（L16）
- 不用于：现网故障日志取证（issue-analyzer）、Prof 性能分析（cluster-analysis）、BMC 硬件健康（ibmc-analyzer）（L3）。

### 1.3 触发条件 / 触发词

- 用户明确指定本 skill 后提供 `.json`、`.log`、`.txt` 或目录（L3）。
- 关键词：dump、msprechecker、预检、环境采集、环境快照、配置漂移、版本配套、Ascend 组件、HDK、CANN、TorchNPU、vllm_ascend、MindSpeed、MindIE、固件驱动下载。

### 1.4 输入

- 数据类型：msprechecker_dump.py / msprechecker dump 生成的 dump JSON（schema 1.2，兼容 1.1）；含 JSON 的 `.log`/`.txt`；含候选 dump 的目录；版本清单 `inventory.json`。
- 必需：单份分析需一份有效 dump；比对需 ≥2 份（明确请求比对但输入不足时仍用比对模板，L16）；版本核对分支需 UTF-8 清单（`compatibility_inventory.md` L14-36）。
- 可选：`--scene torch|vllm|mindspeed|modelink|mindie|auto`、`--observed <证据.json>`、`--scope <范围.json>`、`--mode download`、`--reference "关键词"`、输出目录。

### 1.5 输出

- 模板 HTML：`ascend_analysis_<时间戳>.html`（单份）或 `ascend_comparison_<时间戳>.html`（比对），同名加序号（L20）。
- 「默认交付模板 HTML 和同名 Markdown 摘要。」（L14）；Markdown 摘要「包含一行总体结论，最多五条最重要发现（含影响及关键证据），以及可执行的下一步。」（L19）
- 工作文件：`slots.json`、`compatibility.json`、`diff.json`；输出目录默认工作区 `outputs/`（L20）。
- 「完整报告必须直接使用 references 下的 HTML 模板。」（L14）

### 1.6 分析流程

1. 识别输入与模式（单份 / 比对；记录候选与实际读取范围）（L16）。
2. 分析证据和版本配套：按 `dump_format.md` 核对采集状态，每份有效 dump 运行离线检查并解读发布基线与 `catalog.checks`（L17）。
3. 按模板填写完整 HTML（脱敏槽位；缺失项统一写入「未采集项」；「Ascend 组件」生成可点击版本卡片与最少改动推荐）（L18）。
4. 另写简短 Markdown（L19）。
5. 核验并交付：运行模板渲染器 `--check`，交付 HTML 与 Markdown 两个真实链接（L20）。
- 采集分支：`msprechecker_dump.py` 复制到目标 Linux 服务器执行（L26-36）；多份比对取证：`compare_dumps.py`（L40-44）。

### 1.7 依赖脚本

| 路径 | 字节 | 用途 | 解释器 | 调用方式 | 环境要求 |
|---|---|---|---|---|---|
| `references/msprechecker_dump.py` | 111,853 | 独立环境采集（系统/环境/Ascend 组件/配置/网络拓扑/权重哈希 → JSON） | python3 | `python3 msprechecker_dump.py --filter --no-probes --target launcher=1234 --target worker-0=2345 -o snapshot.json`；另有 `--rank-table-path … --scene mindie|vllm`、`--mies-config-path`、`--user-config-path`、`--mindie-env-path`、`--weight-dir`、`--chunk-size` | 目标 Linux 昇腾服务器；依赖系统与昇腾工具（npu-smi、hccn_tool、numactl、cpupower、lshw）及权限；psutil 可选；pwd/grp 仅 Linux |
| `references/compare_dumps.py` | 35,956 | 2+ 份 dump 差异比对（终端/HTML/JSON） | python3 | `python3 "<SKILL_DIR>/references/compare_dumps.py" "env1.json" "env2.json" --json "<WORK_DIR>/diff.json"`（L41） | 标准库 |
| `references/check_compatibility.py` | 19,257 | 版本配套检查 | python3 | `python3 "<SKILL_DIR>/references/check_compatibility.py" "<dump.json>" --scene auto --output "<WORK_DIR>/compatibility.json"`；或 `--inventory` / `--reference` / `--observed` / `--scope` | 标准库；同目录导入 `compatibility_catalog` |
| `references/compatibility_catalog.py` | 16,031 | 读取 `ascend-compatibility.json` 知识快照 | python3（模块） | 被导入 | 依赖同目录 2.7 MB JSON |
| `references/render_compatibility.py` | 7,277 | 版本卡片/偏离清单/最少改动建议渲染 | python3（模块） | 被 `render_report.py` 导入 | 读取同目录 `compatibility_lookup.html`（L158） |
| `references/render_report.py` | 8,146 | 模板渲染器 + `--check` 核验 | python3（Windows 可用 python） | `--template single|comparison --slots slots.json --output out.html [--check]`；`--list-slots` | 标准库；依赖同目录模块与模板 |

### 1.8 Python 依赖

- 无 requirements.txt；全部脚本仅用 Python 3 标准库。
- 可选第三方：`psutil`（`msprechecker_dump.py` L570-578 的 `_check_psutil` 中 try import）。
- `pwd`、`grp` 仅 Linux（L1290-1294）；`importlib.metadata` 需 Python 3.8+（L2139）。

### 1.9 references

- `dump_format.md`（17,888）：dump JSON 字段参考。
- `version_compatibility.md`（6,316）：版本配套检查规则与口径。
- `report_templates.md`（6,003）：HTML 模板填充与核验指南。
- `compatibility_inventory.md`（3,786）：版本清单与参考资料查询。
- `compatibility_matrix.json`（25,263）：业务基线矩阵与来源链接。
- `ascend-compatibility.json`（2,766,312）：配套知识快照 1.0.0（2026-11-23），**未读取**。

### 1.10 assets

- `references/template_single_dump.html`（34,628）、`references/template_comparison.html`（28,767）、`references/compatibility_lookup.html`（4,147）、`README.md`（1,761）。

### 1.11 报告模板

- HTML：`template_single_dump.html`（single 模式）、`template_comparison.html`（comparison 模式）；槽位 `{{NAME}}`（文本）与 `{{{NAME}}}`（HTML 片段）。
- Markdown：无独立模板，摘要结构由 L19 规定。

### 1.12 与其他 Skill 的关联

- 不用于：issue-analyzer（现网故障日志取证）、cluster-analysis（Prof 性能分析）、ibmc-analyzer（BMC 硬件健康）（L3）。
- 相关：cpu-host-performance 的采集脚本内嵌同一份 `msprechecker_dump.py`，产出的 JSON 可交给本 skill（cpu SKILL.md L77）；issue-analyzer 在版本类问题上联动本 skill（issue SKILL.md L133）。

### 1.13 前置条件

- dump 由 `msprechecker_dump.py` 或 `msprechecker dump` 生成；采集需目标 Linux 服务器与 Python 3。
- `references/` 目录必须完整（脚本互相导入同目录模块与模板）。
- 输出目录可写；填模板前先脱敏（敏感值用 `***MASKED***`，L52）。

### 1.14 执行风险

- 采集脚本在目标机执行系统命令与探测（npu-smi、hccn_tool、numactl、cpupower、lshw、ICMP/TCP/NPU ping；`--no-probes` 关闭探测）、读 `/proc` 与配置、`--weight-dir` 计算权重 SHA-256（高 IO），并使用线程/进程池并发。
- 「检查输出脱敏后再分享。」（L33）
- 分析侧只写工作/输出目录；无删除、安装依赖或系统修改。

### 1.15 独立运行

支持。「分享整个 `ascend-dump-analyzer/` 文件夹即可。保留 `SKILL.md` 和 `references/` 中的脚本、字段说明及 HTML 模板……只需在 Linux 服务器采集时，可单独复制 `references/msprechecker_dump.py`。」（README L7）

### 1.16 并行执行

适合。分析侧轻量（JSON 解析 + 规则 + 模板渲染），多份 dump 可并行；同一目标机不要并发运行多个采集脚本（探测、权重哈希 IO 与进程快照互相干扰）。

### 1.17 失败与异常处理

- 「采集状态优先。」查 `_meta.collection`、`_meta.status`；旧 dump 缺采集状态标 UNKNOWN；FAIL 需同时有适用要求和违背证据；N/A 表示场景不适用（L48）。
- 「版本看来源和适用性。」读取失败或版本为空记 UNKNOWN；配套结论要有适用的官方矩阵或用户依据（L49）。
- 环境按同一视图与角色比；空值、未设、脱敏、缺失证据分别标记（L50）。
- 「高性能模式探测失败不能证明 CPU 策略不合适」（L51）。
- 「渲染报错时按同一模板修正槽位；若只能手工渲染，也使用同一模板并核验。如所有允许的位置均无法写入，如实报告阻塞。」（L20）
- `compare_dumps.py` 容错：单个文件解析失败不影响其他文件。

### 1.18 标题结构与目录统计

标题（SKILL.md）：L6 `# Ascend 环境分析器`；L12 `## 分析与交付`；L24 `## 环境采集`；L38 `## 多份比对取证`；L46 `## 判定规则`。

统计：文件数 17；总字节 3,100,276；子目录 `references`；SKILL.md 6,885 字节、52 行；SHA256 `BA28BD50…09A0E`。

---

## 2. cluster-analysis

目录：`D:\dsh-plugin\cluster-analysis`（71 个文件，844,099 字节；SKILL.md 6,489 字节；SHA256 `D79C8DB5160F44F921F64ADC0DFD353A3175A79FD10FE03EDD64F0642E59D66F`）

### 2.1 YAML frontmatter

- `name: cluster-analysis`（L2）
- `description: 分析单份昇腾（Ascend）NPU 卡级 Prof 或已有 cluster_analysis_output，生成 performance_report.html。适用于单卡或多卡性能分析、慢卡或慢算子定位、通信诊断、Advisor 和同次采集内的双卡比对。两份集群采集的对比使用 cluster-compare，故障日志排查使用 issue-analyzer，Host 系统级瓶颈诊断使用 cpu-host-performance。`（L3，无引号标量）
- 无其他键。

### 2.2 描述与适用场景

- 面向昇腾 NPU 训练与推理的性能分析；「原生 CLI 按子命令预检后优先使用；内置 fallback 支持 TEXT 导出与 DB-only 两种数据源」（L8）。
- 「没有有效分步标识时，整个 prof 按每卡一个汇总 step（`prof`）分析」（L8）。
- 「纯集群输出、集群输出随附部分卡级 Prof、全量卡级 Prof 都用 P7 的 `scripts/report_assets/template.html` 生成 `performance_report.html`。」（L12）
- 不用于：两份集群采集对比（cluster-compare）、故障日志（issue-analyzer）、Host 系统级瓶颈（cpu-host-performance）（L3）。

### 2.3 触发条件 / 触发词

- 给出一个 Prof 数据目录或 cluster_analysis_output，要求性能分析/报告；要求 Advisor、慢卡/慢算子、通信诊断、泳道统计或同次采集内双卡比对。
- 关键词：Prof、profiling、性能分析、慢卡、慢算子、通信诊断、advisor、泳道、performance_report.html、cluster_analysis_output、MoE 负载、MFU、free_analysis。

### 2.4 输入

- 数据类型：卡级 Prof 目录（`PROF_*` 或任意直接含 `ASCEND_PROFILER_OUTPUT` 的目录）；PyTorch/MindSpore/MindStudio Insight DB；TEXT 导出（`step_trace_time.csv`、`api_statistic.csv`、`kernel_details.csv`、`op_statistic.csv`、`communication*.json`、`trace_view.json`）；DB-only（`analysis.db` 的 `StepTraceTime`/`CommAnalyzer*` 与主 DB 的 `RANK_DEVICE_MAP`/`HOST_INFO`/`SESSION_TIME_INFO`）；已有 `cluster_analysis_output`。
- 必需：Prof 采集数据目录（单卡目录或多卡根目录）或已有集群输出件（README L42-44）。
- 可选：已有 `cluster_analysis_output`、标杆数据（`--bp` 场景）、`--base-rank/--compare-rank`、`--top-num`、`--output-dir`、`--report-mode`、`--skip-*`、`--force`、`--no-native`、`--timeout`、`--recipe-timeout`。

### 2.5 输出

- 默认中间件与报告目录 `<数据根>/cluster_analysis_mw/`：`performance_report.html`（P7 总报告）、`detect_result.json`、`analysis_scope_cache.json`、`workflow_status.json`、`workflow_cache.json`、`advisor/advisor.md|json`、`compare/performance_comparison_result_*.xlsx` + `compare_analysis_result.json`、`reports/compare_analysis_report.html` + `chinese_xlsx/`、`swimlane/swimlane_rank{N}.md|json` + `swimlane_compare.md`、`insight_bottlenecks.{json,md,html}`。
- 多卡缺失时生成 `<数据根>/cluster_analysis_output/`（`cluster_analysis.db`、`recipes/<name>/*.csv`、`recipes_summary.md|json`）；已有集群输出时派生写到 `cluster_summary/`；旧中间件进 `_history/`。
- 报告形态：「信息概览在前、结论建议随后，左侧固定导航，分区可折叠默认展开，有双卡比对结果时嵌入 prof-compare 子报告。」（L36）

### 2.6 分析流程

- 「执行任何分析前，**必须先完整阅读 `references/pipeline.md`**。它是执行链路的单一事实来源（SSOT）」（L20）。
- P0 detect → P1 advisor（原生留档 + 内置归一化）→ P2 cluster（原生优先）→ P3 recipes（23 正式 + 1 扩展全量）→ P4 compare（自动选通信占比最小/最大两卡）→ P5 prof-compare 子报告（`vendor_bridge.py`）→ P6 swimlane → P6a Insight 定位 → P7 report（`pipeline.md` L28-107）。
- 并行波次：Wave 0 主 agent P0；Wave 1 三个子 agent（P1/P2/P4）；Wave 2（P3/P5/P6）；Wave 3 P6a；Wave 4 P7，每波最多 3 个并行（`pipeline.md` L130-147）。
- `run_workflow.py` 一键串行编排（调试/兜底），各阶段支持 `--skip-*` 与 `--force`（README L120）。

### 2.7 依赖脚本

| 路径 | 字节 | 用途 | 调用方式 |
|---|---|---|---|
| `scripts/run_workflow.py` | 31,595 | 端到端编排（缓存、状态、超时、子进程） | `python scripts/run_workflow.py --input <路径> [--output-dir] [--top-num 20] [--base-rank N --compare-rank N] [--report-mode] [--skip-recipes] [--skip-compare] [--skip-swimlane] [--skip-report] [--force] [--no-native] [--timeout 300] [--recipe-timeout 7200]` |
| `scripts/detect_prof.py` | 17,668 | P0 输入判定（single/cluster/cluster_output_only、逐卡 DB 能力） | `--path <输入> --output <mw>/detect_result.json --skill-dir <skill根>` |
| `scripts/advisor_fallback.py` | 26,844 | P1 内置 advisor（全卡聚合） | `--root <输入> --output <mw>/advisor` |
| `scripts/cluster_fallback.py` | 22,885 | P2 生成 `cluster_analysis.db`（schema 与原生一致） | `--root <输入> [--force]` |
| `scripts/recipe_fallback.py` | 41,898 | P3 五大类 23+1 recipe | `--root <输入> --top-num 20` |
| `scripts/compare_fallback.py` | 26,292 | P4 双卡比对 xlsx + JSON | `--root --output [--base-rank --compare-rank] [--json-only]` |
| `scripts/vendor_bridge.py` | 3,117 | P5 调用内置 prof_compare 生成子报告 | `compare --compare-dir <mw>/compare --reports-dir <mw>/reports` |
| `scripts/swimlane_analyzer.py` | 20,415 | P6 逐卡泳道统计 + 跨卡比较 | `--card <卡号> --rank <N> --output <mw>/swimlane [--compare-dir]` |
| `scripts/insight_locator.py` | 34,977 | P6a 通信/计算/Free 各最多三条定位 | `--detect <mw>/detect_result.json --output <mw>` |
| `scripts/report_generator.py` | 73,602 | P7 汇总 HTML 总报告 | `--middleware <mw> --mode single|cluster|compare --output <mw>/performance_report.html` |
| `scripts/lib/*`（11 个模块，96,834 字节） | — | 共享库：统一分步口径、只读 DB 适配层、集群源指纹、常量 SSOT | 包内导入 |
| `scripts/prof_compare/*`（约 229,435 字节） | — | 内置双卡比对引擎（prof-compare 同源副本） | 由 `vendor_bridge.py` 调用 |
| `tests/*`（7 个，87,750 字节） | — | 回归测试 | `python -m unittest discover -s tests -v` |
| 外部 `msprof-analyze` | — | 原生 advisor all / cluster analysis / compare | 见 `references/msprof_cli.md` L3-14；`--no-native` 可禁用 |

全部为 python3；环境：Python 3 标准库；原生 CLI 可选；Windows 超时用 `taskkill /PID /T /F` 终止进程树（`run_workflow.py` L76-78）。

### 2.8 Python 依赖

- 无 requirements.txt；「内置流程使用 Python 标准库生成 HTML、Excel、JSON 和 CSV。」（L52）
- 可选第三方：`ijson`（`scripts/lib/insight_data.py` L72-84，缺失时回退 `swimlane_analyzer.iter_trace_events`）。
- 不使用 openpyxl：内置 `scripts/prof_compare/xlsx.py` 用 zipfile + XML 读写 xlsx。
- DB 读取用 sqlite3 只读 URI（`mode=ro&immutable=1`，含 WAL 时 `mode=ro`）。

### 2.9 references

- `pipeline.md`（18,364，SSOT，必读）、`recipes_catalog.md`（3,449）、`msprof_cli.md`（2,962）、`html_template_spec.md`（10,473）、`insight_localization.md`（8,397）、`whole_prof_step.md`（4,122）、`db_support.md`（6,345）；`README.md`（12,728）。

### 2.10 assets

- `scripts/report_assets/`：`template.html`（1,534）、`page.css`、`page.js`、`bottleneck.css`、`bottleneck.js`、`chart_cluster.js`、`chart_render.js`、`rank_timing.html`、`rank_timing.js`。
- `scripts/prof_compare/`：`execution_panel.html`（7,614）、`report.css`（11,949）、`report_layout.js`（1,899）。

### 2.11 报告模板

- HTML：`scripts/report_assets/template.html`（唯一主报告模板，所有输入共用；引用 Tailwind CDN 与 ECharts 5.5.0 CDN）+ `prof_compare/execution_panel.html`。
- Markdown：无独立模板；`advisor.md`、`swimlane_*.md`、`insight_bottlenecks.md` 由脚本生成。

### 2.12 与其他 Skill 的关联

- 不用于：cluster-compare（两份集群采集对比）、issue-analyzer（故障日志）、cpu-host-performance（Host 系统级瓶颈）（L3）。
- 内置 prof-compare 副本（`scripts/prof_compare/`）。
- 后继：生成的 `cluster_analysis_output` 可作为 cluster-compare 的输入。

### 2.13 前置条件

- Python 3（标准库）；「接收者只需准备 Python，并把同一次采集的各 rank 目录放在同一个输入根目录下。」（README L11）
- 卡目录内含 `ASCEND_PROFILER_OUTPUT`；泳道需 `trace_view.json` 或 `kernel_details.csv`。
- 执行前必须完整阅读 `references/pipeline.md`；有卡级数据时必须阅读 `references/insight_localization.md`（L16、L20）。
- 输出根可写（默认写回输入根）。

### 2.14 执行风险

- 高 CPU/内存/IO：「trace_view.json（数百 MB）用流式解析」（README L34）、逐卡 DB 读取、23+1 recipe 全量、逐卡泳道；已有集群输出时 recipe 默认超时 7200 秒。
- 会在输入根下写 `cluster_analysis_mw/`、`cluster_analysis_output/`、`cluster_summary/`、`_history/`（README L68 称「原始数据全程只读……不污染原始采集件」，但输入根会被新增目录）。
- `--force`/缓存失效时 `shutil.move` 旧中间件到 `_history/<纳秒时间戳>/`（`run_workflow.py` L255-265）。
- 原生 compare 归一化时 `os.remove` 旧 `performance_comparison_result_*.xlsx`（L190-195）；`cluster_fallback.py` 用 staging DB + `os.replace` 覆盖主库（L236-239）。
- 主报告模板依赖外网 CDN；离线时图表回退为数据表。

### 2.15 独立运行

支持。README「独立运行」（L9-17）：`python scripts/run_workflow.py --input "<多卡 Prof 根目录>" --base-rank 0 --compare-rank 1 --no-native` 可离线生成 HTML、Excel、JSON 和 CSV。

### 2.16 并行执行

内部按波次并行（每波 ≤3 子 agent；P6 泳道逐卡独立是最佳并行点；P3 依赖 P2、P5 依赖 P4、P7 需等 P1–P6）。但**对同一输入根并发跑两个完整 workflow 会争用 `cluster_analysis_mw/`、`cluster_analysis_output/` 与缓存**，不适合对同一数据集并行；不同数据集可并行但整体负载高。

### 2.17 失败与异常处理

- 退出码：0 完整成功、2 部分失败（带警示的部分报告）、1 关键失败（`pipeline.md` L30；README L169）。
- 「报告先检查 `workflow_status.json`：`complete` 才算完整完成，`partial`/`failed` 必须说明失败阶段。」（L10）
- recipe 缺采集能力记 `unsupported`、执行异常记 `failed`，不得混淆（L33）。
- 原生命令失败立即回退对应 fallback 脚本，不中断流程（`msprof_cli.md` L33）。
- 缓存仅在上次完整成功且输入、参数、脚本指纹匹配时复用；旧中间件进 `_history/`。
- 「仍无有效范围或数据时明确报不足。」（L8）
- DB-only 数据泳道记 unsupported 而非失败（L35）；P5 缺工作簿返回 2（`pipeline.md` L82）；PyTorch 与 MindSpore 混装报错终止（`run_workflow.py` L296-298）。

### 2.18 标题结构与目录统计

标题（SKILL.md）：L6 `# 昇腾 NPU 训练性能分析技能（cluster-analysis）`；L18 `## 必读入口`；L27 `## 能力速览`；L40 `## 参考文档索引`。

统计：文件数 71；总字节 844,099；子目录 `references`、`scripts`、`tests`、`scripts\lib`、`scripts\prof_compare`、`scripts\report_assets`、`scripts\prof_compare\parsers`；SKILL.md 6,489 字节、52 行；SHA256 `D79C8DB5…9D66F`。

---

## 3. cluster-compare

目录：`D:\dsh-plugin\cluster-compare`（14 个文件，282,749 字节；SKILL.md 29,089 字节；SHA256 `35276207DA900E7527309D8F4E33E1A662A938EC2D2C70762C79F256A86E8F4F`）

### 3.1 YAML frontmatter

- `name: "cluster-compare"`（L2）
- `description: "昇腾两集群/多卡 Prof 数据比对（集群级对比）。当用户要求对比两份集群级（多卡）Prof 数据、定位性能差异与劣化原因时使用，例如'对比这两个集群'、'对比正常和异常环境'、'cluster compare'。支持 DB/TEXT 格式的 cluster_analysis_output；无现成数据时自动安装并调用 msprof-analyze cluster 生成后再比对。不用于单卡/单机两份 Prof 的算子级细粒度比对（用 prof-compare）；不用于单份数据的独立分析（用 cluster-analysis）；不用于现网故障排查（用 issue-analyzer）。"`（L3）
- 无其他键。

### 3.2 描述与适用场景

- 「本 skill 只做一件事：**比对两个集群的 profiling 数据**，定位性能差异并输出劣化归因 HTML 报告。」（L8）
- 触发场景（L12-15）：「比对两个集群」、「对比正常和异常集群」、「cluster compare」；提供两个 `cluster_analysis_output` 目录、`cluster.db` 或 `cluster_step_trace_time.csv`；提供原始 profiling 目录（多卡 `*_ascend_pt`）要求生成比对。
- 「**不适用**：单集群整体分析、单卡分析、专家建议（advisor）、GPU/NPU 性能比对（compare 工具）。」（L17）

### 3.3 触发条件 / 触发词

- 触发词（description）：「对比这两个集群」、「对比正常和异常环境」、「cluster compare」；README 另列「对比正常和异常集群」、「集群比对」。
- 提供两个集群分析结果、两个 `cluster.db`/`cluster_analysis.db`、或两份原始多卡采集目录。

### 3.4 输入

- 数据形态（集群 A、B 各一份）：DB 旧格式 `cluster.db`；DB 新格式 `cluster_analysis_output/cluster_analysis.db`；TEXT `cluster_step_trace_time.csv` + `communication_group.json`（可选 `cluster_communication.json`、`cluster_communication_matrix.json`）；或原始多卡 profiling 目录（阶段 0 生成）。
- 「同时存在 DB 和 TEXT 时优先使用 DB」（L69）；「集群 A 为基准（正常），集群 B 为对比（异常），所有差值 = B − A」（L319）。
- 可选参数：`--no-advanced`、`--msprof`、`--advanced-work-dir`、`--advanced-top-num`、`--force-advanced`、`--advanced`、`--html-report`、`--top-ranks`、`--dry-run`、`--force`、`--top-num`、`--work-dir`。

### 3.5 输出

- HTML 比对报告 `cluster_compare_report.html`（模板 `templates/cluster_compare_report.html`）；MD 比对报告 `cluster_compare_report.md`（八章节，与 HTML 同口径）；单集群 `{data_dir}/cluster_data_summary.md`；提取 JSON；可选 `advanced_analysis.json`；工具输出缓存 `<data-dir>/advanced_work/`。
- 「未指定时保存到集群 A 的数据目录下」（L208-209）。
- 报告内容：KPI 卡（Stage 增幅、通信/计算贡献度带 1% 显著性门控、带宽均值 + 有效吞吐、集群规模）、Step 并排柱状图、负载双饼图、劣化瀑布图、分类型通信算子差异 Top 10、带宽对比、Rank 级耗时/差异走势、P0/P1/P2 行动建议、进阶分析章节（L173-184）。

### 3.6 分析流程

- 阶段 0 数据准备（仅当没有现成 `cluster_analysis_output`）：判断是否需要生成 → 检查并安装 msprof-analyze（`pip install msprof-analyze`，Python 3.7.5+）→ `msprof-analyze cluster -m all -d <profiling_path> -o <output_path>` 对两个集群分别执行（L21-61）。
- 阶段 1 数据识别与全景提取（对 A、B 分别执行）：格式识别 → SQL/CSV+JSON 解析 → 内嵌进阶分析（free_analysis / communication_bottleneck 同步执行并嵌入 `advanced_analysis`）→ 生成单集群 MD 总结（L63-158）。
- 阶段 2 计算差异并渲染报告：ΔStage = Stage_B − Stage_A、一级贡献度归因（|ΔStage/Stage_A| < 1% 时降级为「—」）、二级算子归因 Top 10、带宽劣化（均值 + 有效吞吐双口径）→ `generate_cluster_report.py`（HTML）与 `generate_cluster_md.py`（MD）（L160-192）。
- 阶段 2.5 进阶分析补充（可选）：`run_advanced_analysis.py` 获取双集群时间拆解对比 `cluster_time_compare_summary`（仅 DB），再 `--advanced` 合并重生成（L194-203）。
- 阶段 3 输出与交付（L205-210）。

### 3.7 依赖脚本

| 路径 | 字节 | 用途 | 调用方式 |
|---|---|---|---|
| `scripts/cluster_data_extractor.py` | 36,773 | 自动识别 DB/TEXT，提取全景 JSON，默认内嵌进阶分析 | `python scripts/cluster_data_extractor.py --data-dir <path> --output <output.json> [--no-advanced] [--msprof] [--advanced-work-dir] [--advanced-top-num] [--force-advanced]` |
| `scripts/generate_cluster_report.py` | 47,547 | 生成 HTML 比对报告（仅比对模式），带宽智能解读、门控、进阶合并 | `--data-a <a.json> --data-b <b.json> --output compare.html [--advanced adv.json]` |
| `scripts/generate_cluster_md.py` | 29,214 | 生成 MD 比对报告（复用 HTML 指标口径） | `--data-a --data-b --output compare.md [--advanced] [--html-report] [--top-ranks 20]` |
| `scripts/run_advanced_analysis.py` | 27,342 | 进阶分析编排（双集群时间拆解对比） | `--cluster-a <dir> --cluster-b <dir> --output <adv.json> [--dry-run] [--force] [--msprof] [--top-num] [--work-dir]` |
| `scripts/advanced_insights.py` | 16,841 | 规则化中文「分析与判断」（三方共享） | 模块 |
| `scripts/compare_metrics.py` | 7,871 | Step/Rank 对齐、Rank 图表数据、通信差异 Top 10 | 模块 |
| `scripts/verify_extracted_metrics.py` | 7,336 | 提取 JSON 交叉校验（替代内联 `python -c`） | `--data-a <a.json> [--data-b <b.json>]` |
| 外部 `msprof-analyze` | — | 阶段 0 生成 `cluster_analysis_output`、进阶分析 | `msprof-analyze cluster -m all -d <path> -o <out> [--force]` |

全部 python3；脚本只用标准库（sqlite3、csv、json、subprocess、tempfile、hashlib、shutil）。

### 3.8 Python 依赖

- 无 requirements.txt；脚本仅标准库。
- 外部：msprof-analyze（PyPI，Python 3.7.5+，建议 3.9+），阶段 0 与进阶分析需要；仅比对已有 DB/TEXT 数据时不需要。

### 3.9 references

- `db_schema.md`（8,828）：cluster.db / cluster_analysis.db 表结构与 SQL。
- `text_schema.md`（9,177）：TEXT 模式文件与字段。
- `README.md`（9,639）：场景、输入、输出、流程图、脚本一览。

### 3.10 assets

- `templates/cluster_compare_report.html`（22,920）、`templates/rank_charts.html`（12,239）、`templates/rank_charts.js`（17,933）。

### 3.11 报告模板

- HTML：`templates/cluster_compare_report.html`（自包含单文件 + CDN 图表库，`{{占位符}}` 数据驱动）+ `rank_charts.html/js`（生成时内嵌）。
- Markdown：由 `generate_cluster_md.py` 自动生成，「双集群比对 MD 报告无需手工编写」（L147）。

### 3.12 与其他 Skill 的关联

- 不用于：prof-compare（单卡/单机算子级细粒度比对）、cluster-analysis（单份数据独立分析）、issue-analyzer（现网故障排查）（L3）。
- 前置：cluster_analysis_output 可由 cluster-analysis 或 `msprof-analyze cluster` 生成。

### 3.13 前置条件

- 集群 A、B 各有一份可用数据（DB 或 TEXT）；`profiler_level` 需 Level1 及以上，否则无通信小算子数据（L59）；`-d` 目录内必须是同一次采集的多张卡子目录（L49）。
- 阶段 0 需要 Python 3.7.5+ 与 msprof-analyze（可 pip 安装）。
- 「Windows 下禁止内联 `python -c`」（L309）。

### 3.14 执行风险

- 阶段 0 会执行 `pip install msprof-analyze`（安装外部依赖，需网络）。
- 「缺少 `ClusterTimeSummary` 时会补跑 `cluster_time_summary` 并向对应原始 DB 追加该表，写入会在日志和报告元信息中声明。」（L313；`generate_cluster_report.py` L345 文案「已向{target} DB 追加 ClusterTimeSummary 表。」）
- 提取器默认在 `<data-dir>/advanced_work/` 写缓存；单集群 MD 总结写入原始数据文件夹（L128、L145）。
- msprof-analyze 对大文件有校验（csv>5GB / json>10GB / db>8GB，`--force` 跳过）。
- 「Windows 中文路径：调用 `msprof-analyze` 时为非 ASCII 的输入、基准和输出目录临时创建 ASCII 目录联接（Junction）。调用结束后清理联接，创建失败时记录警告并使用原路径。」（L308）
- HTML 模板依赖 CDN（Tailwind、ECharts 5.5.0、Google Fonts），离线环境图表不可用。

### 3.15 独立运行

支持。脚本自包含（标准库）；比对已有 DB/TEXT 数据不需要外部工具，阶段 0 与进阶分析需要 msprof-analyze；「当脚本不可用时，按照上述工作流手动执行 SQL 查询、计算差异、参考 HTML 模板构造报告。」（L290）

### 3.16 并行执行

阶段 1 对集群 A、B 分别执行，天然可并行；但同一 data-dir 的并发提取会争用 `advanced_work/` 缓存，且进阶分析可能写原 DB，不建议对同一目录并行。msprof-analyze 解析大集群时 CPU/IO 中高。

### 3.17 失败与异常处理

- 「特性不可用时在 `advanced_analysis.features[].status` 标注原因（failed / not_available），不阻塞提取主流程」（L127）；阶段 2.5 同理（L203）。
- 重复提取默认复用缓存（status=cached），`--force-advanced` / `--force` 重跑（L128、L201）。
- 贡献度门控：|ΔStage/Stage_A| < 1% 时显示「—」并说明原因（L166、L312）。
- 带宽解读：均值降而有效吞吐平 → 口径差异；仅有效吞吐下降 ≥5%/≥15% 才判真实劣化（L248、L310）。
- 通信表为空时标注「无通信数据」（L316）；旧提取 JSON 只含全局 Top 20 时须重新提取（L178）。
- Step 编号完全不重叠时按采集顺序对齐，并注明不能作为逐步性能结论（L305）。
- `--dry-run` 只检查可用性（L313）。

### 3.18 标题结构与目录统计

标题（SKILL.md，已排除代码块内注释）：L6 `# 昇腾集群比对分析`；L10 `## 触发场景`；L19 `## 核心工作流（必须严格遵循）`；L21 `### 阶段 0: 数据准备…`；L23 `#### 步骤 0.1`；L31 `#### 步骤 0.2`；L41 `#### 步骤 0.3`；L63 `### 阶段 1: 数据识别与全景提取…`；L65 `#### 步骤 1.1`；L71 `#### 步骤 1.2`；L118 `#### 步骤 1.3`；L143 `#### 步骤 1.4`；L160 `### 阶段 2: 计算差异并渲染比对报告…`；L194 `### 阶段 2.5`；L205 `### 阶段 3: 输出与交付`；L212 `## 数据格式兼容`；L234 `## 脚本工具`；L236 `### 数据提取脚本`；L246 `### 比对报告生成脚本`；L256 `### 中文分析与判断生成器`；L264 `### MD 比对报告生成脚本`；L274 `### 进阶分析编排脚本`；L282 `### 指标校验脚本`；L292 `## HTML 报告设计要求`；L302 `## 注意事项`。

统计：文件数 14；总字节 282,749；子目录 `references`、`scripts`、`templates`；SKILL.md 29,089 字节、320 行；SHA256 `35276207…6E8F4F`。

---

## 4. cpu-host-performance

目录：`D:\dsh-plugin\cpu-host-performance`（112 个文件，1,293,350 字节；SKILL.md 23,405 字节；SHA256 `EB3C8755F123061B2677205CD650F2F4FD1E0A4A07A74D0C3AE2D8658CA44447`）

### 4.1 YAML frontmatter

- `name: "cpu-host-performance"`（L2）
- `description: "Use when 需要检查 Linux 服务器 CPU 高性能模式或是否跑到最高频率（Intel、AMD、ARM、华为 A+K），或 Linux/Ascend 训练或推理疑似被 Host/CPU 拖慢，需要采集或分析 ftrace、Host 快照、系统与 Ascend 运行环境、GIL/PMU/msprof，或需要 Rank/线程识别、NUMA 感知绑核、同负载性能验证与回滚时。适用 acl_thread、release_thread、DataLoader、HCCL、IRQ、CPU affinity、调度等待、Python GIL 和 Host/Device overlap；不用于仅 NPU 算子分析、通用 Prof 比对或故障日志排错。"`（L3）
- 无其他键。

### 4.2 描述与适用场景

- 「面向 Ascend 训练/推理的 Host 侧定位与优化闭环。保留原有 ftrace 采集和离线分析能力；官方 `msProf`、`function_monitor`、`gil_tracer`、`host_analyzer` 始终作为独立外部工具管理，绝不修改或复制其源码。」（L8）
- 轻量分支：「仅问「高性能开了吗 / CPU 有没有跑满频」时，按[服务器 CPU 只读核查](references/cpu_power_audit.md)走轻量分支，无需 NPU、ftrace、绑核或生成完整报告。」（L12）
- 定制分支：「用户要求根据服务器实际负载分核、区分推理/训练、给网卡预留CPU或处理客户其他服务时，先读 [定制CPU/NPU/NIC规划](references/custom_binding.md)。」（L20）
- 不用于：仅 NPU 算子分析、通用 Prof 比对、故障日志排错（L3）。

### 4.3 触发条件 / 触发词

- 只问高性能模式/最高频率；提供 `cpu_trace_*.tar.gz`/zip/目录/裸 ftrace/trace-cmd/Chrome JSON/原生 dump JSON；要求在 Linux 宿主机采集；要求客户绑核方案或定制 CPU/NPU/NIC 规划；要求现场 Rank 发现、事务日志、读回、A/B 或回滚。
- 关键词：高性能模式、最高频率、满频、governor、cpufreq、Host 拖慢、HostBound、ftrace、绑核、taskset、NUMA、CPU affinity、IRQ、软中断、GIL、PMU、acl_thread、release_thread、DataLoader、HCCL、调度等待、Host/Device overlap。

### 4.4 输入

- 数据类型：采集脚本产物 `cpu_trace_YYYYMMDD_HHMMSS_<随机后缀>/` 与同名 tar.gz（含 trace、`hostbound/` 快照、`collection_manifest.json`、`hostbound/environment/msprechecker_dumped.json`）；同结构 zip、解包目录；裸 ftrace 文本、trace-cmd 文本、Chrome/Perfetto JSON；msprechecker 原生 Ascend Dump JSON；`report_data.json`（schema_version=2）、`plan.json`/`state.json`、解包后的 `hostbound/` 目录、`custom_binding_assessment.json`、`customer_policy.json`。
- 必需（按分支）：轻量分支需目标宿主机访问权或已有采集包中的频率样本（L12）；完整分支需一份可解析的采集包/trace/原生 JSON（L123-134）；现场绑核需完整 Skill 目录 + Linux + Python 3.8+ + `report_data.json` 与目标 PID（L28、L31）。
- 可选：采集 `--duration/--output/--pid/--full/--minimal/--no-hostbound/--cpu-list/--buffer-size/--frequency-interval/--no-ascend-dump/--ascend-dump-script` 与 `ASCEND_HOME_PATH`；分析 `--output-dir`；`ascend_bind plan` 的 `--pid/--main-pid/--process-regex/--worker/--topology-json/--allocation/--framework-binding`；`apply/verify/rollback` 的 `--execute/--watch-seconds/--min-gain/--max-tail-regression/--live-audit/--rollback-on-fail`；客户生成 `--hostbound/--inspect/--assessment/--policy/--out/--network`；定制 `--input/--output`；工具计划 `--signals`；`cpu_power_audit.py --samples --interval`。

### 4.5 输出

- 「分析器生成离线中文报告 `hostbound_report.html`、`report_data.json`、`cpu_binder_simple.py` 和 `bind_design.json`。」（L16）
- 报告 6 节：「1 结论摘要，2 问题证据总表与根因判断，3 优化建议，4 机器资源与 CPU 总体状态，5 各核心负载，6 采集环境与软件栈。」（L39）；「`hostbound_report.html`：固定入口，单文件离线打开，无CDN/外部JS。」（README L73）
- 采集包 `cpu_trace_*.tar.gz` + 独立副本 `cpu_trace_*_msprechecker_dumped.json`（与包内逐字节一致，L77）；`customer_plan.json`、`binding_proposal.json`、`plan.json`/`state.json`、`net-peak.json`。
- 「HTML 每类明细最多展示100条，标明总数……全部指标、进程/线程和证据仍保留在 JSON」（L141）；不生成 report.md（README L144）。

### 4.6 分析流程

1. 轻量分支：`python3 scripts/cpu_power_audit.py`，分别报告 OS 策略、固件策略、窗口实测及覆盖范围；「不得把请求频率或单点快照当作持续满频」（L12）。
2. 采集：「采集必须在物理机/宿主机运行。现场只需复制新版 `scripts/cpu_trace_collect.sh` 一个文件。」（L63）默认 3 秒、全量安全 ftrace、HostBound、全部进程/线程前后快照、NPU 原始表、资源快照（L65）。
3. 完整性判断：读 `collection_contract.md`，核对 `metrics.collection_integrity`；「仅 `actions[].recollect=true` 才提供相应复采命令」（L79）。
4. 离线分析：`python3 -m analyzer analyze <采集包、trace或原生JSON> --output-dir <输出目录>`（L127）。
5. 诊断方法 7 条（L105-111）：解析 ftrace 与快照 → 读 `ascend_host_thread_knowledge.md` → 关联 GIL/PMU/msprof（时钟域不能证明一致时标注近似）→ 按 `hostbound_diagnosis_rules.md` 输出 finding → 「无至少两类独立证据时，输出 `INSUFFICIENT_EVIDENCE` 或「待验证假设」，不得声称根因」→ HostBound 确认需 Device 空泡/overlap 失配 + Host 证据 → 机型按 DMI 与 `npu-smi info -t product` 原文识别 A2/A3/A5。
6. 工具选择：`tools/tool_router.py --signals …` 生成只读计划；「工具选择不是自动执行授权。」（L89）
7. 优化与安全边界：保留原始包与快照 → 只生成方案 → 用户确认 → 同负载复采验证 → 无收益给回滚方案（L113-121）。
8. 客户绑核：`generate_customer_binding.py --hostbound <dir> --inspect` 盘点 → 生成 `bind_design.json` → 现场核对 → `python3 cpu_binder_simple.py -c bind_design.json`（L22-24）。
9. 现场闭环：plan → apply（仅预检；`--execute` 才写入）→ audit → verify → rollback（L28-37）。

### 4.7 依赖脚本

| 路径 | 字节 | 用途 | 解释器 / 调用方式 | 环境 |
|---|---|---|---|---|
| `scripts/cpu_trace_collect.sh` | 103,310 | 统一采集入口（全量 ftrace + HostBound + 进程/线程快照 + NPU 表 + 资源快照 + 内置 msprechecker_dump.py） | bash（Bash 4+、awk、tracefs）；`sudo bash scripts/cpu_trace_collect.sh [--duration N] [--output DIR] [--pid PID[,PID]] [--full] [--minimal] [--no-hostbound] [--cpu-list] [--buffer-size 16384] [--frequency-interval] [--no-ascend-dump] [--ascend-dump-script PATH]` | Linux 物理机/宿主机 + root；只写私有 trace instance |
| `analyzer/`（38 个文件，383,765 字节） | — | 离线分析：解析 → 指标 → 13 类规则诊断 → 6 节 HTML + `report_data.json` + 客户模板 | python3；`python3 -m analyzer analyze <输入> --output-dir <目录>` 或 `python3 <Skill>/analyzer/analyze_cpu_trace.py <输入> -o <目录>` | 仅标准库；解压上限 512 MiB；拒绝路径穿越 |
| `hostbind/`（11 个文件，93,401 字节） | — | 现场闭环：plan/apply/audit/verify/rollback；客户与定制规划逻辑 | python3（3.8+）；经 `scripts/ascend_bind.py` | Linux（`fcntl`，`os.name=='posix'`）；`/tmp/cpu-host-performance.affinity.lock` 互斥 |
| `scripts/ascend_bind.py` | 269 | 现场审计 CLI 入口 | `python3 scripts/ascend_bind.py plan|apply|audit|rollback|verify …` | 完整 Skill 目录 + Linux + Python 3.8+ |
| `scripts/cpu_power_audit.py` | 4,289 | 只读 CPUFreq 核查 | `python3 scripts/cpu_power_audit.py --samples 10 --interval 1` | 目标 Linux 宿主机；不写 sysfs、不压测 |
| `scripts/collect_network_evidence.py` | 3,817 | 只读 NIC/IRQ 快照 | `sudo python3 scripts/collect_network_evidence.py --interval 10 --output net-peak.json` | Linux；需完整 skill 目录 |
| `scripts/plan_custom_binding.py` | 1,009 | 离线定制容量建议 | `--input <assessment.json> --output <binding_proposal.json>` | 从不调用 taskset、不写 sysfs |
| `scripts/generate_customer_binding.py` | 1,487 | 生成客户 `cpu_binder_simple.py` + `bind_design.json` + `customer_plan.json` | `--hostbound <dir> [--inspect] [--assessment --policy --out] [--network]` | 离线；受阻时 `BLOCKED` 返回 2 |
| `scripts/update_ascend_dump_bundle.py` | 881 | 把兄弟目录的 `msprechecker_dump.py` 重新打包进采集脚本 | `python3 scripts/update_ascend_dump_bundle.py` | **硬编码** `../ascend-dump-analyzer/references/msprechecker_dump.py`（L10）；会改写 `cpu_trace_collect.sh` |
| `tools/tool_router.py` | 3,702 | 只读补采集计划 | `python3 tools/tool_router.py --signals python,gil,irq,numa,device-gap [--output]` | 标准库 |
| `tools/validate_upgrade.py` | 11,100 | 升级校验 | `python3 tools/validate_upgrade.py` | 标准库 |
| `templates/cpu_binder_simple.py` | 12,261 | 客户执行模板（taskset；可能停 irqbalance、写 IRQ 亲和、migratepages） | `python3 cpu_binder_simple.py -c bind_design.json` | 目标 Linux；**直接执行，无预检/原值日志/回滚**（L24） |
| `examples/generate_synthetic.py` | 15,526 | 合成采集数据 | `python3 examples/generate_synthetic.py --output <新目录>` | 保留 SYNTHETIC_TEST_DATA 标记 |
| `tests/`（30 个文件，239,957 字节） | — | 回归测试（含 `offline_report_browser.js`） | `python3 -m unittest discover -s tests -v` | `test_standalone_collector.py` 依赖兄弟 skill（L54）；Playwright 可选 |

外部官方工具（不随 skill 分发）：`gil_tracer`、`function_monitor`、`host_analyzer`、`msprof`（`references/official_tool_integration.md`）。

### 4.8 Python 依赖

- 无 requirements.txt；分析器与 hostbind 仅用 Python 标准库。
- `fcntl`（POSIX，`hostbind/cli.py` L20）；Playwright 可选（仅 `tests/offline_report_browser.js`）。
- 采集脚本用 Bash 4+ / awk / coreutils / tracefs，资源采集「无 Python/jq 依赖」；原生 Ascend Dump 用宿主机 Python 3.7+（`importlib.metadata` 采集需 3.8+）。
- 验证环境：Windows/Python 3.14/Git Bash 与模拟 proc/sysfs/tracefs；「目标 openEuler22.03SP4/Kunpeng920/Ascend910B4 未连接」（README L132）。

### 4.9 references

`cpu_power_audit.md`（6,706）、`collection_contract.md`（14,447）、`analysis_v2.md`（10,542）、`ascend_host_thread_knowledge.md`（2,049）、`ascend_install_paths.md`（8,071）、`binding_workflow.md`（13,191）、`custom_binding.md`（14,504）、`customer_script.md`（11,115）、`hostbound_diagnosis_rules.md`（1,965）、`npu_numa_binding.md`（7,353）、`official_tool_integration.md`（1,464）；`docs/upgrade-plan.md`（3,853）、`docs/upgrade-validation.md`（21,297）；`README.md`（15,884）。

### 4.10 assets

`analyzer/assets/core_balance.js`（9,092）、`frequency_idle.js`（8,001）、`report_tables.js`（2,558）；`templates/report_template.md`（6,939，报告提纲，非 MD 交付）、`templates/customer_policy.json`（112）；`examples/sample_report.html`（250,823）、`bind_design.json`（1,092）、`custom_binding_assessment.json`（2,154）、`examples/README.md`（1,402）；`.gitattributes`（56：`*.sh text eol=lf`、`templates/cpu_binder_simple.py -text`）。

### 4.11 报告模板

- HTML 由 `analyzer/report_html.py` + `report_sections.py` + `analyzer/assets/*.js` 直接从 metrics/diagnosis 渲染（单文件离线、无 CDN）；无独立 HTML 模板文件。
- `templates/report_template.md`：分析器无法完整运行时由 agent 按提纲生成离线 HTML 的 6 节结构（文件头注释 L1-12）。

### 4.12 与其他 Skill 的关联

- 不用于：仅 NPU 算子分析、通用 Prof 比对、故障日志排错（L3）。
- 后继/相关：采集包内 `msprechecker_dumped.json` 可交给 ascend-dump-analyzer（L77、L134）；`update_ascend_dump_bundle.py` 与 `tests/test_standalone_collector.py` 硬编码兄弟目录 `ascend-dump-analyzer/references/msprechecker_dump.py`。
- issue-analyzer 在日志指向 host 侧问题时联动本 skill（issue SKILL.md L134）。

### 4.13 前置条件

- 采集必须在物理机/宿主机运行（sudo），现场只需复制 `scripts/cpu_trace_collect.sh` 一个文件（L63）。
- 采集使用 Linux、Bash 4+、awk 和常见核心工具；原生 Ascend Dump 用宿主机 Python 3.7+（L63）。
- 离线分析需完整 Skill 目录与 Python 3.7+；现场绑核需完整目录 + Linux + Python 3.8+（L28）。
- 「工具选择不是自动执行授权。GIL、PMU、业务插桩、CANN Profiling 和绑核都必须逐项满足前置条件并获得用户授权。」（L89）
- 「生成文件是离线操作。现场执行前在原宿主机核对 PID/TID、IRQ、CPU、cpuset 与变更授权。」（L16）
- 「没有目标主机或现场数据时只给核查步骤，不在工作站代测。」（L12）

### 4.14 执行风险

- 采集需 root：写 tracefs 私有 instance、读全机 `/proc` 进程与线程快照、读 sysfs/cgroup；「默认 `--buffer-size 16384` KiB/CPU……256 个 CPU 约 4 GiB」（README L47）；结束后打包 tar.gz（IO 高）。
- 「此命令直接执行，模板没有预检、原值日志或回滚。IRQ 条目可能停止 irqbalance 并写中断亲和，开启 `mem_bind` 可能迁移内存页。」（L24；`templates/cpu_binder_simple.py` L131-180）
- `ascend_bind apply --execute` 会改系统 CPU 亲和（journal、逐线程读回、失败尽力自动恢复）；`/tmp/cpu-host-performance.affinity.lock` 防止并发实验。
- 离线分析器解压累计默认上限 512 MiB，拒绝归档路径穿越、链接与设备成员；`analyzer/report.py` 会 `os.remove` 旧 `report.md`/legacy 文件（L113-120）。
- `scripts/update_ascend_dump_bundle.py` 会改写 `scripts/cpu_trace_collect.sh`（维护操作）。
- 「SIGKILL/断电可能遗留实例，应由管理员核验后处理。」（README L49）
- 「禁止自动执行优化命令、训练或 PMU，不自动 commit/push。」（L151）

### 4.15 独立运行

分层支持：采集只需复制 `scripts/cpu_trace_collect.sh` 单文件；离线分析需完整 skill 目录（analyzer + hostbind + templates + assets），任意目录可用 `analyzer/analyze_cpu_trace.py` 入口；现场绑核需完整目录 + Linux + Python 3.8+；`cpu_power_audit.py` 可单独复制。

### 4.16 并行执行

同一宿主机**不适合**并行采集/绑核（ftrace buffer 内存、全机 `/proc` 快照开销、affinity 互斥锁）；离线分析可对不同采集包并行（纯 Python 解析，内存随 trace 规模增长）；`cpu_power_audit.py` 轻量只读可并行。

### 4.17 失败与异常处理

- 采集端逐命令记录状态（COLLECTED / NO_ACTIVE_PROCESS / COMMAND_NOT_FOUND / PERMISSION_DENIED / UNSUPPORTED / PARSE_FAILED / NOT_REQUESTED / NOT_INCLUDED）并汇总（README L53）；「tracefs/实例不支持或无权限时停止 tracing，保留已获取的只读快照、Manifest 和错误信息」（README L49）。
- 「缺少 `python3` 或原生采集失败时，终端和 Manifest 记录 `environment_dump` 的失败原因，CPU 采集仍可完成。」（L77）
- 「分析器不应因缺少 GIL、PMU、msprof 而失败；工具证据覆盖保留在 report_data.json。影响当前问题判断的缺口写入第1节。」（L132）
- 「无至少两类独立证据时，输出 `INSUFFICIENT_EVIDENCE` 或「待验证假设」」；「没有 CANN/Device 时间线时只能表述为「Host 侧风险/疑似」」（L109-110）。
- plan「缺映射、跨 NUMA、空交集或冲突拒绝计划」；「同进程多卡且池不同则阻断」（L32）。
- 「失败尽力自动恢复」；`verify --rollback-on-fail --execute` 才授权任何非 PASS 自动恢复；「新任务继承状态无法精确还原时明确 UNTRACKED / RESTORE_INCOMPLETE」（L35）。
- 「PID 重启或拓扑变化重新诊断/规划，不沿用旧身份。」（L35）
- 频率状态区分 TRACE_AVAILABLE / SYSFS_AVAILABLE / STATIC_ONLY / NO_TRANSITION / UNSUPPORTED / COLLECTION_FAILED，「NO_TRANSITION不表示降频，缺失不显示0MHz」（L143）。

### 4.18 标题结构与目录统计

标题（SKILL.md，已排除代码块内注释）：L6 `# HostBound 性能诊断`；L10 `## 高性能模式与最高频率快查`；L14 `## 固定交付`；L18 `## 生成客户绑核方案`；L26 `## 现场审计、A/B 与回滚`；L55 `## 统一入口与采集原则`；L91 `## 工具选择`；L103 `## 诊断方法`；L113 `## 优化与安全边界`；L123 `## 离线分析`；L137 `## 频率、线程竞争与全核报告（v2）`；L153 `## 旧包绑核兼容`。

统计：文件数 112；总字节 1,293,350；子目录 `analyzer`、`docs`、`examples`、`hostbind`、`references`、`scripts`、`templates`、`tests`、`tools`、`analyzer\assets`；SKILL.md 23,405 字节、155 行；SHA256 `EB3C8755…A44447`。

---

## 5. ibmc-analyzer

目录：`D:\dsh-plugin\ibmc-analyzer`（8 个文件，224,242 字节；SKILL.md 15,511 字节；SHA256 `1EE25E661143343D6C877536974BB9C45EAE47E1BDFC73EE2B725B497FDEB807`）

### 5.1 YAML frontmatter

- `name: ibmc-analyzer`（L2）
- `description: 分析华为 iBMC 一键收集/带外日志，判断服务器硬件健康（BMC 层）。当用户给出 dump_info 目录或 BMC 日志压缩包，要求判断机器/BMC 是否健康、汇总硬件问题、多机对比找配置木桶效应、或生成诊断报告时使用。触发词：BMC日志、iBMC日志、一键收集、bmc log、带外日志、分析BMC、BMC健康、BMC诊断报告、BMC对比、多机BMC。不用于 OS/应用层日志故障排查（用 issue-analyzer）；不用于昇腾环境配置快照与比对（用 ascend-dump-analyzer）。`（L3，无引号标量）
- 无其他键。

### 5.2 描述与适用场景

- 「一条命令把用户的 iBMC 一键收集日志变成「结论 + 各维度证据 + 问题分级」的专业报告……并把关键数据沉淀为可复用的 JSON。」（L8-9）
- 判定权重降序：「当前活动告警 → 电源 → NPU/ECC → 光模块 → 温度/风扇 → RAID → BMC自身 → 指示灯 → 版本 → 网络」（L30）。
- 不用于：OS/应用层日志故障排查（issue-analyzer）、昇腾环境配置快照与比对（ascend-dump-analyzer）（L3）。

### 5.3 触发条件 / 触发词

- 触发词（L3）：BMC日志、iBMC日志、一键收集、bmc log、带外日志、分析BMC、BMC健康、BMC诊断报告、BMC对比、多机BMC。
- 条件：给出 `dump_info` 目录或 BMC 日志压缩包；要求判断机器/BMC 是否健康、汇总硬件问题、多机对比或生成诊断报告。

### 5.4 输入

- 适用输入（L18-26）：解压后含 `dump_info/` 的目录；直接给出 `dump_info` 目录；机器目录（如 `HuaKunAT3500G3_SN_时间戳/`）；压缩包 `.tar.gz`/`.zip`（`run_bmc_report.py` 支持直接传入并自动解压）。
- 关键文件（表5-79）：`AppDump/sensor_alarm/current_event.txt`、`AppDump/BMC/psu_info.txt` 或 `server_config.txt`、`AppDump/CpuMem/npu_info` + `npu_ecc_info.json`、`AppDump/CpuMem/NpuIO/optical_module_static_info` + `port_history_log`、`AppDump/sensor_alarm/sensor_info.txt`、`AppDump/StorageMgnt/RAID_Controller_Info.txt`、`AppDump/sensor_alarm/sel.db`（SQLite）、`AppDump/sensor_alarm/LedInfo`、`RTOSDump/versioninfo/app_revision.txt`、`AppDump/NetConfig/net_info.txt`；v2 另含 CPU/内存/风扇/扣卡/寄存器/License/SP 资产/Nginx/时区 NTP/iBMC 系统/网络 OS/利用率等（L32-60）。
- 必需：至少一个一键收集根目录（或 `dump_info` / 压缩包）；可选：多台机器的收集包（集群对比，L24）；输出目录 `-o`（必填参数）。

### 5.5 输出

- 每台 `<输出目录>/<机器目录名>_bmc.json`（分块覆盖全部文件信息 + `health` + `ranks`）；多机额外 `all_machines_bmc.json`（`machines` + `count` + `comparison` 字段×机器矩阵）（L90-132）。
- HTML：`BMC诊断报告_<机型>_<SN>.html`（单机）或 `BMC诊断报告_集群对比_N台机器.html`（多机）（L215-224）。
- 压缩包解压到 `<输出目录>/_extracted/<包名>/`。
- 判定：`health.verdict`（正常｜基本正常（存在需关注项）｜有风险｜不正常）、`counts`（P0/P1/P2/P3/OK）、`issues[{level, topic, detail}]`（L138-146）；分级 P0🔴/P1🟡/P2🟢/P3⚪（L188-189）。

### 5.6 分析流程

- STEP 1 解压（如需要）→ STEP 2 `parse_bmc_collect.py` → JSON → STEP 3 核对手工判读（关键）→ STEP 4 `generate_bmc_report.py` → HTML → STEP 5 输出结论（L78-204）。
- 「脚本是"第一遍筛选"，**结论必须能追溯到具体文件+数值**。」（L153）重点复核 5 项：current_event 与 SEL 冲突、PSU 当前值、逻辑盘规划、SEL 重启类型、`syslog_events.npu_health` 时间集中度（L155-160）。
- 判读规则：异常重启看时间分布（交付窗口 → P3；持续到最近 → P2）（L190-194）；「端口 down 风暴 ≠ 光路故障」（L195-197）；SEL「Sensor access degraded」需与当前 `sensor_info.txt` 交叉（L198-199）；禁忌 4 条（L200-204）。

### 5.7 依赖脚本

| 路径 | 字节 | 用途 | 调用方式 |
|---|---|---|---|
| `scripts/parse_bmc_collect.py` | 80,300 | 一键收集日志 → 结构化 JSON + 健康评分（`ensure_root()` 归一化根目录） | `python parse_bmc_collect.py <root1> [root2 ...] -o <outdir>` |
| `scripts/generate_bmc_report.py` | 107,732 | JSON → HTML（`build_single_report()` / `build_cluster_report()`，CSS/JS 内嵌） | `python generate_bmc_report.py <json1> [json2 ...] -o <out.html>`；或传入 `all_machines_bmc.json` |
| `scripts/run_bmc_report.py` | 5,912 | 一键：解压 → 解析 → 报告 | `python run_bmc_report.py <日志根目录1> [根目录2 ...] -o <输出目录>`（根目录可为压缩包） |

全部 python3；仅标准库（sqlite3、csv、zipfile、tarfile、subprocess、json、re、html）。

### 5.8 Python 依赖

- 无 requirements.txt；三个脚本仅 Python 3 标准库，无第三方依赖。

### 5.9 references

- `versions.md`（2,772）：各机型 iBMC 推荐/最低版本与固件包名。
- `judgement.md`（5,026）：正常/异常量化标准与 SEL 解读速查。
- `file_inventory.md`（4,268）：表5-79 文件收集项说明。
- `README.md`（2,721）。

### 5.10 assets

无独立 assets 目录；HTML 模板与样式内嵌在 `generate_bmc_report.py`。

### 5.11 报告模板

- 无独立模板文件；「报告样式：改 `generate_bmc_report.py` 顶部 `CSS` / `JS`。」（L210）单机模板与多机对比模板在脚本内构建（L169-183）。
- 无 Markdown 模板。

### 5.12 与其他 Skill 的关联

- 不用于：issue-analyzer（OS/应用层日志故障排查）、ascend-dump-analyzer（昇腾环境配置快照与比对）（L3）。
- 相关：BMC 的 SEL/掉电/端口事件需与 OS/dmesg/npu-smi 时间线对齐（L194、L204），OS 侧取证属 issue-analyzer。

### 5.13 前置条件

- 收集包完整（`dump_info/` 下 AppDump、RTOSDump 等；`parsed_files` 记录关键文件命中/缺失，L148）。
- Python 3 与可写输出目录（`-o` 必填）。
- 「Parse 脚本已经按这些真实格式编写，改机型时以真实文件为准微调解析函数。」（L67；`cpu_info`/`mem_info` 逗号分隔、`psu_info`/`sensor_info`/`fan_info` 管道分隔、`fruinfo.txt` 在 `AppDump/FruData/`）
- 「在 Windows 控制台运行时，脚本中文 stdout 可能乱码（cp936），**文件本身是 UTF-8 不受影响**……`run_bmc_report.py` 已自动处理。」（L227-228）

### 5.14 执行风险

- `run_bmc_report.py` 启动时 `os.remove` 输出目录内所有 `*_bmc.json`（「清理上次运行遗留的中间 JSON，避免历史机器混入本次报告」，脚本 L94-99）→ 复用同一输出目录会丢失上次结果。
- 自动解压不可信压缩包：`tarfile.extractall(filter="data")` 仅较新 Python 支持，旧版本回退为无过滤 `extractall`（L68-71）。
- 同机型同 SN 的多台机器可能互相覆盖 JSON（有警告，L125-127）。
- 只读源日志，不修改 BMC 或系统；写操作仅限输出目录。
- 阈值在 `RULES` 字典，改阈值会改变结论（L209）；「健康判定只读源码 `score_health()` 可增量改进；先跑通再调阈值。」（L149）

### 5.15 独立运行

支持。三个脚本自包含（标准库），`run_bmc_report.py` 一条命令完成解压→解析→报告。

### 5.16 并行执行

每台机器的解析相互独立，可按机器并行；但**不要在同一输出目录并发运行 `run_bmc_report.py`**（会互删 `*_bmc.json` 并覆盖 HTML）。单机解析为中等 IO（上百文件 + SQLite）。

### 5.17 失败与异常处理

- 解压失败打印警告并按普通目录尝试解析（脚本 L73-75）。
- 未生成任何机器 JSON 时提示确认根目录/压缩包并 `sys.exit(1)`（L120-123）。
- 传入根目录数多于产出 JSON 数时警告可能存在覆盖（L125-127）。
- `parsed_files` 记录关键文件命中/缺失清单（可追溯性，L148）。
- Windows 控制台 `UnicodeEncodeError` 通过 `stdout.reconfigure(encoding="utf-8", errors="replace")` 处理（L80-85）。
- 判读降级规则：历史 Critical 标 P3 已恢复；当前快照为准（L155）；「不要把「版本旧」当硬件故障（P2 建议升级即可）」（L202）。

### 5.18 标题结构与目录统计

标题（SKILL.md，已排除代码块内注释）：L6 `# BMC 一键收集日志 → 结构化 JSON + 精美 HTML 报告`；L11 `## 为什么这样做`；L18 `## 适用输入（确定根目录）`；L28 `## 关键文件清单（按表5-79）与"读什么"`；L78 `## 工作流程`；L80 `### STEP 1 — 解压（如需要）`；L84 `### STEP 2 — 运行解析器 → JSON`；L151 `### STEP 3 — 核对手工判读（关键！）`；L162 `### STEP 4 — 生成 HTML 报告`；L185 `### STEP 5 — 输出结论给用户`；L206 `## 自定义与扩展`；L212 `## 交付物建议`；L230 `## 参考`。

统计：文件数 8；总字节 224,242；子目录 `references`、`scripts`；SKILL.md 15,511 字节、234 行；SHA256 `1EE25E66…DEB807`。

---

## 6. issue-analyzer

目录：`D:\dsh-plugin\issue-analyzer`（7 个文件，83,865 字节；SKILL.md 10,542 字节；SHA256 `0FC2E293A50E79AB826A289BE12EA83BC0F6B4D11B4A99F45BB372CAB79674A8`）

### 6.1 YAML frontmatter

- `name: "issue-analyzer"`（L2）
- `description: "昇腾现网故障日志取证分析（故障类问题，非性能分析）。当用户提供 plog/slog/host/device/framework/dmesg 等日志，排查模型拉起失败、训练/推理中断、算子或驱动报错、服务异常等故障类问题时使用。不用于 Prof 性能分析与瓶颈定位（用 cluster-analysis）、两份 Prof/集群数据对比（单卡用 prof-compare，多卡用 cluster-compare）、环境配置采集与比对（用 ascend-dump-analyzer）、BMC 硬件健康诊断（用 ibmc-analyzer）。"`（L3）
- 无其他键。

### 6.2 描述与适用场景

- 「分析昇腾（Ascend）服务器现网问题的文本日志取证技能……输出**带完整证据链、经过回验**的 Markdown 分析报告。典型场景：模型拉起失败、训练中断、推理中断。」（L8）
- When to Invoke（L20-25）：提供现网日志包要求分析；描述现网问题现象需要基于日志定位；要求产出问题分析报告。
- 「**不适用（转其他技能，必要时联动）**」：环境快照采集/对比、配置漂移 → ascend-dump-analyzer；CPU/Host 侧性能瓶颈 → cpu-host-performance（L27-30）；description 另列 cluster-analysis / prof-compare / cluster-compare / ibmc-analyzer（L3）。

### 6.3 触发条件 / 触发词

- 「用户提及 "plog 分析"、"日志定位"、"现网问题"、"训练中断排查"、"拉起失败" 等关键词」（L25）。
- 提供 plog/slog/host/device/framework/dmesg 等日志，或描述模型拉起失败、训练/推理中断、服务异常。

### 6.4 输入

- 数据类型：plog（平台日志）、slog、device 日志（文件名含 `device-<id>`）、host 日志、dmesg/内核日志、训练框架日志（nohup/torchrun/rank_*）、HCCL/分布式日志、推理服务日志、npu-smi 输出（`references/log-structure.md` L7-17）。
- 必需：现网日志目录/日志包（文本即可，「不强制依赖特定工具」，README L25）。
- 可选：问题描述（现象、首次发生时间精确到分钟、持续时长、频率）、范围（单卡/单机/多机）、环境（型号、驱动/固件/CANN/框架版本、组网、容器）、已采取措施、复现方式（`analysis-strategy.md` L9-16）。

### 6.5 输出

- `analysis_out/` 目录（L137-150）：`case_info.md`、`manifest.json/.md`、`hits.json/.md`、`stats.md`、`timeline.md`、`root_cause_notes.md`（中间笔记不直接交付）、`evidence.json`、`verify_result.json/.md`、`report_<问题简称>_<日期>.md`。
- 报告必含：「结论摘要（TL;DR）、问题描述、分析范围、关键问题点（证据表）、问题发生过程（时间线表 + Mermaid 图）、根因分析（含已排除假设）、解决方案（含验证方法）、问题总结、附录」（L73）。
- 「用 `computer://` 链接交付用户」（L112）。

### 6.6 分析流程

- 四条铁律（L32-74）：①脚本优先，禁止大文件直读（「单文件 >2MB 或 >10000 行，禁止直接 Read」，L38）；②证据链 + 回验闭环（证据三元组 `文件路径:行号` + 逐字原文 + 时间戳；三级标注 `[已验证]`/`[推断]`/`[待确认]`）；③信息不齐，批量先问；④标准化报告输出。
- 七步（L76-113）：Step 0 信息核对（问）→ Step 1 日志清单（L0 scan）→ Step 2 错误面扫描（L1 extract + L2 stats）→ Step 3 时间线重建（L3 context，定位「第一个错误」，多机先做时钟对齐）→ Step 4 根因分析 → Step 5 证据回验（verify）→ Step 6 报告生成。
- 节奏：「中途同步发现但不暂停……仅 Step 0 出现阻塞性缺失时才等待用户答复。」（L78）

### 6.7 依赖脚本

| 路径 | 字节 | 用途 | 调用方式 |
|---|---|---|---|
| `scripts/log_analyzer.py` | 37,107 | 预置通用分析脚本（零依赖）：scan / extract / stats / context / verify | `python <本技能目录>/scripts/log_analyzer.py <command> [options]`；`scan --dir --depth --out --md`；`extract --dir/--files --since --until --keywords --patterns --no-default --top --out --md`；`stats --hits hits.json --bucket 1m/10m/1h/1d --md`；`context --file --line N`（或 `--regex R --nth K`）`--before --after`；`verify --evidence evidence.json [--root 日志包根目录] --md`（L117-125） |

python3（Python 3.7+），仅标准库（argparse、gzip、io、json、os、re、sys、collections、datetime）；内置 19 个默认提取模式；自动识别多种时间戳格式。

### 6.8 Python 依赖

- 无 requirements.txt；「预置通用分析脚本（零依赖 Python 3.7+）」（L14）。

### 6.9 references

- `analysis-strategy.md`（8,262）：Step 0 启动清单、四层处理管线、脚本参数规范、证据回验规范。
- `fault-patterns.md`（8,324）：故障模式库（「排查线索库，不是结论库」，L158）。
- `log-structure.md`（7,867）：日志结构、时间戳格式、时钟对齐、现场采集命令。
- `report-template.md`（8,869）：MD 分析报告模板。
- `README.md`（2,894）。

### 6.10 assets

无。

### 6.11 报告模板

- `references/report-template.md`（Markdown，`{{占位符}}` + 写作要求注释；「所有"日志原文"必须从 evidence.json 逐字复制」，模板 L3）。

### 6.12 与其他 Skill 的关联

- 不用于：cluster-analysis（Prof 性能分析）、prof-compare（单卡对比）、cluster-compare（多卡对比）、ascend-dump-analyzer（环境配置采集与比对）、ibmc-analyzer（BMC 硬件健康）（L3）；cpu-host-performance（CPU/Host 侧性能瓶颈，L30）。
- 联动（L129-135）：版本类问题 → ascend-dump-analyzer（无 dump 则引导采集）；host 侧性能/调度 → cpu-host-performance（需 ftrace/trace）；缺 npu-smi/dmesg → 按 `log-structure.md` 采集命令索取。

### 6.13 前置条件

- 日志文本可读；「**原始日志一律只读**。所有产物写入独立目录，绝不修改、移动、删除原始日志。」（L152）
- Python 3.7+ 与可写 `analysis_out/`。
- Step 0 阻塞性缺失需用户答复后才继续（L64-66）。
- 「所有分析产物落盘到 `analysis_out/` 工作目录；报告中引用产物路径，不把大段日志塞进上下文。」（L42）

### 6.14 执行风险

- 大日志扫描 IO 高（「现网日志动辄数百 MB 到 GB」，L36）；直接读取会耗尽上下文。
- 无删除、安装依赖或系统修改；只给回验/采集命令，不自动执行修复。
- 「引用原文必须逐字复制（可截断但不得改写），转述内容不得放进"原文"栏」（L57）；「"日志事实"与"经验解读"必须分层表述」（L58）。

### 6.15 独立运行

`log_analyzer.py` 单文件零依赖可独立运行；最终报告由 agent 按 `references/report-template.md` 生成，脚本本身不产出报告。

### 6.16 并行执行

不同日志包/案例可并行；同一案例内 L0→L3 有顺序依赖（scan → extract → stats → context → verify）。单进程扫描 GB 级日志 IO 密集，避免同盘过多并发。

### 6.17 失败与异常处理

- 阻塞性缺失 → 一次性批量提问（说明每项用途）并等待；非阻塞缺失 → 显式标注「当前假设：xxx」继续，并在报告「待确认事项」回收（L64-66）。
- 「未通过回验的证据降级为 `[待确认]` 并在报告中说明原因」（L53）。
- 「找不到证据就写"未找到直接证据"，不允许脑补问题点」（L55）；「错误码含义不确定时保留原文并标注"含义待查证"」（L56）。
- 日志不足 → 列出需补充的日志清单 + 现场采集命令（L68）；日志不覆盖时间窗 → 停止下钻索取（`analysis-strategy.md` L39）。
- 「中断类问题优先找"第一个异常"：后续大量报错多为连锁反应，超时报错的节点往往不是根因节点」（L159）。

### 6.18 标题结构与目录统计

标题（SKILL.md）：L6 `# Ascend Field Issue Analyzer（昇腾现网问题分析）`；L20 `## When to Invoke`；L32 `## 四条铁律（分析全程必须遵守）`；L34 `### 铁律 1：脚本优先，禁止大文件直读`；L44 `### 铁律 2：证据链 + 回验闭环（反幻觉）`；L60 `### 铁律 3：信息不齐，批量先问`；L70 `### 铁律 4：标准化报告输出`；L76 `## 工作流（七步）`；L80 `### Step 0 信息核对（问）`；L85 `### Step 1 日志清单（L0）`；L90 `### Step 2 错误面扫描（L1+L2）`；L95 `### Step 3 时间线重建（L3）`；L100 `### Step 4 根因分析`；L105 `### Step 5 证据回验`；L110 `### Step 6 报告生成`；L115 `## log_analyzer.py 速查`；L129 `## 与其他技能联动`；L137 `## 分析产物目录约定`；L154 `## 重要注意事项`。

统计：文件数 7；总字节 83,865；子目录 `references`、`scripts`；SKILL.md 10,542 字节、159 行；SHA256 `0FC2E293…79674A8`。

---

## 7. prof-compare

目录：`D:\dsh-plugin\prof-compare`（30 个文件，310,868 字节；SKILL.md 20,367 字节；SHA256 `5E7B20A9CD3A7E8DCB20DD69AFCD3D6F9B98997081AD9E71271FA2A3F359A286`）

### 7.1 YAML frontmatter

- `name: "prof-compare"`（L2）
- `description: "比对两份单卡 Prof，支持 GPU JSON trace 与 NPU profiler DB 或文本导出，也支持两侧 NPU 独立选择 DB 或文本。生成含 Host 算子、Device kernel Top 15 和单次执行明细的综合报告，支持张量及 AIC/AIV 指标、异名与拆核匹配和已有 compare xlsx 的分析翻译。"`（L3）
- 无其他键；description 中没有显式触发词或「不用于」指引（互斥关系写在 cluster-compare 的 description 中）。

### 7.2 描述与适用场景

- 「用用户给出的两份 Prof 生成报告。解读跨平台性能前，以报告中的 rank、step、模块和形状核对工作量。」（L12）
- 「两份 Prof 默认走 msprof-analyze 的综合报告流程。两侧具备原始明细时，脚本在原 HTML 的「算子统计」和「Kernel 比对」章节中追加实测对照，并在中文 xlsx 中增加两张工作表。」（L18）
- 模式一（综合比对）与模式二（xlsx 分析）（L56-65）。
- README 场景：GPU→NPU 迁移性能评估、NPU 版本升级前后对比、优化前后对比、已有 compare 结果分析（README L13-18）。
- 不用于：两份集群级（多卡）Prof 比对（cluster-compare）；「MindSpore 不支持算子/内存比对（对应 Sheet 不存在属正常现象）」（README L63）。

### 7.3 触发条件 / 触发词

- 用户提供两份 Prof 目录（`-d` 待比对 + `-bp` 基准）要求比对；或已持有 `performance_comparison_result_*.xlsx` 需要解析/可视化/翻译。
- 关键词：对比这两份 prof、GPU vs NPU、NPU vs NPU、prof 比对、算子比对、Kernel 比对、单次执行、compare xlsx、performance_comparison_result、迁移性能评估、msprof-analyze compare。

### 7.4 输入

- NPU（TorchNPU）：`*_ascend_pt/`（`ASCEND_PROFILER_OUTPUT` 含 `kernel_details.csv`、`operator_details.csv`、`op_statistic.csv`、`trace_view.json` 或 `ascend_pytorch_profiler_{rank}.db` / `analysis.db`）；MindSpore：`{rank-*}_{timestamps}_ascend_ms/`；也可直接给单个 profiler 主库文件。
- GPU：torch.profiler 导出的 `*.pt.trace.json`、`.json.gz` 或只含一个 rank 的 `pt.trace` 目录。
- 模式一必需：`-d / --profiling_path`（比对侧）与 `-bp / --benchmark_profiling_path`（基线侧）（L90-93）；模式二必需：`performance_comparison_result_*.xlsx`（L119）。
- 可选：`--auto-base`、`--base-label/--compare-label`、`-o/--output`（默认 `./compare_output_<时间戳>`）、`--compare_args`、`--host-kernel`、`--npu-top-csv`、`--host-aliases`、`--compare_only`、`--skip_install`、`--msprof`。
- 「目录中 DB 和文本并存时优先选主库；多个主库时指定目标 rank 的 DB。」（L28）；「建议只采集一个 step」（L113）。

### 7.5 输出

| 输出件 | 文件名 | 说明 |
|---|---|---|
| compare 结果 xlsx | `performance_comparison_result_<时间戳>.xlsx` | 仅模式一：msprof-analyze compare 原始结果（L252-257） |
| 中间件 JSON | `compare_analysis_result.json` | 所有 Sheet 的结构化分析结果 |
| HTML 报告 | `compare_analysis_report.html` | 改善/劣化双维度可视化报告 |
| 中文 xlsx | `compare_chinese_result.xlsx` | 英文表头翻译为中文，多 Sheet 标签页 |
| 中文 CSV | `chinese_csv/*.csv` | 每个 Sheet 一个独立 CSV |

报告细节：Top 15 以左侧 NPU 累计 device 耗时排序，按 (Type, Accelerator Core) 分组；单次明细共 47 项（执行信息、输入输出张量、34 项 AIC/AIV 计数器）；差值口径「总体性能使用 `-d − -bp`……NPU / GPU 热点和单次执行固定使用 NPU − GPU」（L14、L35-53）。

### 7.6 分析流程

1. 模式一：`run_compare.py` 校验路径 → 检测/安装 msprof-analyze → `msprof-analyze compare` 生成 xlsx → 原始明细提取（Host 算子 / Device kernel Top 15 / 单次执行）→ `main_analyzer.analyze()`（8 个解析器、11 类 Sheet）→ JSON → HTML → 中文 xlsx/CSV（README L117-145）。
2. 模式二：`main_analyzer.py` 直接解析已有 xlsx（L115-122）。
3. 基线与标签：未指定基线时 `--auto-base` 取 E2E 更短侧；短标签与歧义消解（L12-13）。
4. 跨平台 Kernel 框架归属：「用中文 Excel 的「Kernel归属覆盖」区分唯一 CUDA launch、可复核的 `ac2g` flow、直接 CPU 算子和 CUDA Graph 重放」；「NPU 优先用 `TASK → CONNECTION_IDS → PYTORCH_API`」（L43-44）。
5. 单次执行比对：选择算子类型、具体实现、执行序号；两端按 device 开始时间独立编号并排（L48-54）。
6. 各 Sheet 分析思路：OverallMetrics 定界 → Operator/Module/Kernel/Communication/Memory/Api 定位 → 下钻根因（L173-237）。

### 7.7 依赖脚本

| 路径 | 字节 | 用途 | 调用方式 |
|---|---|---|---|
| `scripts/run_compare.py` | 20,584 | 模式一直比编排（检测/安装 msprof-analyze → compare → 自动分析） | `python scripts/run_compare.py -d "<待比对>" -bp "<基准>" -o "<报告目录>" [--msprof] [--auto-base] [--base-label] [--compare-label] [--compare_args "…"] [--host-kernel] [--npu-top-csv] [--host-aliases] [--compare_only] [--skip_install]` |
| `scripts/main_analyzer.py` | 14,343 | 主调度（两模式共用 `analyze()`） | `python scripts/main_analyzer.py <xlsx> [-o <output_dir>] [--base-label --compare-label]` |
| `scripts/html_generator.py` | 37,786 | HTML 报告生成器（内联 report.css / report_layout.js） | 模块 |
| `scripts/host_kernel.py` | 18,890 | Host 算子与 Device kernel 热点对照 | 模块 |
| `scripts/host_kernel_report.py` | 10,836 | 热点表 HTML / 工作表渲染 | 模块 |
| `scripts/kernel_attribution.py` | 20,221 | 跨平台 Kernel 框架归属 | 模块 |
| `scripts/kernel_execution.py` | 11,940 | 两端执行序列构建（单次执行比对） | 模块；读取 `execution_panel.html` |
| `scripts/kernel_sheets.py` | 2,799 | Kernel 工作表核对补写 | 模块（openpyxl） |
| `scripts/cross_trace.py` | 16,177 | 跨 trace/DB kernel 行读取与配对 | 模块 |
| `scripts/npu_source.py` | 6,481 | 定位单卡导出，读取 DB 框架事件与设备任务 | 模块 |
| `scripts/profile_identity.py` | 8,808 | 两侧身份识别与 xlsx 表头映射 | 模块 |
| `scripts/csv_translator.py` | 9,802 | 中文翻译器（xlsx + CSV 同步输出） | 模块（openpyxl） |
| `scripts/parsers/`（8 个模块，39,169 字节） | — | 11 类 Sheet 解析器 | 包 |
| `tests/`（2 个，17,823 字节） | — | 归属与身份识别单元测试 | `python -m unittest discover -s tests -v` |
| 外部 `msprof-analyze` | — | 模式一生成 compare xlsx | `pip install msprof-analyze`（Python ≥3.7，建议 3.9+） |

全部 `python`（`#!/usr/bin/env python`）；脚本只读输入 Prof，写输出目录。

### 7.8 Python 依赖

- 无 requirements.txt。
- **openpyxl 为必需第三方依赖**（`main_analyzer.py` L24 顶层 `from openpyxl import Workbook, load_workbook`；`csv_translator.py` L13-15；`kernel_sheets.py` L2；`run_compare.py` L295），未随 skill 声明或分发。
- 外部：msprof-analyze（模式一需要，模式二不需要）。
- 其余为标准库（argparse、csv、glob、gzip、json、importlib.util、math、os、shlex、shutil、subprocess、sqlite3、decimal、tempfile、contextlib、datetime、pathlib、typing）。

### 7.9 references

- `analysis_methodology.md`（17,720）：各 Sheet 指标详解、决策树、常见场景、单位与比率速查、跨平台 Kernel 归属方法。
- `compare_quickstart.md`（4,177）：compare 参数速查与 Prof 数据准备要求。
- `README.md`（11,483）。

### 7.10 assets

- `scripts/execution_panel.html`（7,614）、`scripts/report.css`（11,949）、`scripts/report_layout.js`（1,899）。

### 7.11 报告模板

- HTML：`scripts/execution_panel.html`（单次执行面板）+ `report.css` / `report_layout.js`（`html_generator.py` L98-99 内联为自包含 HTML）。
- 无 Markdown 模板。

### 7.12 与其他 Skill 的关联

- 与 cluster-compare 互斥：单卡/单机算子级细粒度比对用本 skill，集群级多卡比对用 cluster-compare（cluster-compare SKILL.md L3）。
- cluster-analysis 内置 `scripts/prof_compare/`（本 skill 脚本的同源副本，经 `vendor_bridge.py` 调用；xlsx 用标准库实现、无 openpyxl 依赖）。
- 不用于现网故障排查（issue-analyzer）。

### 7.13 前置条件

- Python 3 与 openpyxl。
- 模式一需要 msprof-analyze（自动检测/安装；`--skip_install` 时未安装则报错退出）。
- 「NPU：指定到 `*_ascend_pt`（TorchNPU）或 `*_ascend_ms`（MindSpore）层级，目录内含 `ASCEND_PROFILER_OUTPUT/`（Text 或 Db 格式均可，同时存在时优先 Db）」（L111）；GPU 为含 `*.pt.trace.json` 的目录（L112）。
- 「建议只采集一个 step；多 step 时用 `--compare_args "--base_step=1 --comparison_step=1"` 固定」（L113）。
- 「完整 msprof 工作表需要 trace 或 profiler 主库」（L31）。

### 7.14 执行风险

- `run_compare.py` 会自动执行 `pip install msprof-analyze`（修改 Python 环境，需要网络；`--skip_install` 可禁用）（L104-107）。
- msprof-analyze compare 对大数据耗时（「`--enable_operator_compare` 较耗时，建议单 step 数据」、「`--enable_memory_compare` 较耗时」，L161-163）。
- 读取大 trace JSON（支持 `.json.gz`）与 profiler DB（sqlite3）；内存随数据规模增长。
- 写操作仅限输出目录；不修改输入 Prof。
- 并发执行多个 `run_compare.py` 时若同时触发 pip install 可能冲突。

### 7.15 独立运行

支持。`scripts/` 自包含：模式二仅需 Python + openpyxl；模式一还需 msprof-analyze（自动安装）。「本脚本不依赖任何本地 msprof-analyze 项目文件」（`run_compare.py` L12）。

### 7.16 并行执行

可对不同 Prof 对并行（各自写独立的时间戳输出目录）；同一对重复运行无输出冲突。但 msprof compare 与原始明细提取为 CPU/内存密集（大 trace/DB），并行需评估内存；避免并发触发自动 pip install。

### 7.17 失败与异常处理

- 「所有解析器均处理以下异常情况：Sheet 不存在（比对开关未开启）、Sheet 为空（无数据行）、列数不匹配（数据格式变化）、数值解析失败（非数字字段）、比率为 inf 或 NaN（基准值为 0）、区分缺少内存分配记录与实测差异为零、通信算子空 Shape（排除出负载均衡分析）」（L241-248）。
- 「原始明细提取失败且未显式要求（`--host-kernel` 等）时自动降级为纯综合报告」（README L147）。
- 任一侧 NPU 文本导出缺 `trace_view.json` 时跳过 compare，仅生成原始明细报告（README L127-129）。
- `--skip_install` 且未安装 → 报错退出；自动安装失败 → 提示检查网络后手动 `pip install msprof-analyze`（`run_compare.py` L130-135）。
- 「部分覆盖按已对齐子集计算差值，并标注左侧完整规模；待定位的对端数值留空」（L36）；「仅能定位部分热点、无法确定完整序列时，保留左侧记录，对端标为「序列未定位」」（L52）。

### 7.18 标题结构与目录统计

标题（SKILL.md，已排除代码块内注释）：L6 `# Prof Compare`；L8 `## 功能概述`；L10 `### 基线与比对`；L16 `### 综合报告中的 Host 算子、Device kernel Top 15 与单次执行`；L56 `### 综合比对与 xlsx 分析`；L67 `## 使用方法`；L69 `### 模式一：直接比对两张 Prof（自动调用 compare）`；L115 `### 模式二：分析已有 compare 结果 xlsx`；L125 `## 文件结构`；L153 `## compare 常用参数速查（用于 --compare_args）`；L173 `## 各 Sheet 分析思路`；L175 `### 1. OverallMetrics`；L182 `### 2. OperatorCompareStatistic`；L187 `### 3. OperatorCompare`；L192 `### 4. ModuleCompareStatistic`；L197 `### 5. ModuleCompare`；L202 `### 6. CommunicationCompare`；L207 `### 7. MemoryCompareStatistic`；L212 `### 8. MemoryCompare`；L217 `### 9. KernelCompare`；L229 `### 10. KernelTypeCompare`；L234 `### 11. ApiCompare`；L239 `## 异常处理`；L250 `## 输出件`；L259 `## 分析方法论`。

统计：文件数 30；总字节 310,868；子目录 `references`、`scripts`、`tests`、`scripts\parsers`；SKILL.md 20,367 字节、265 行；SHA256 `5E7B20A9…59A286`。

---

## 附录 A：目录统计汇总

| Skill | 文件数 | 总字节 | SKILL.md 字节 | SKILL.md 行数 | SHA256 |
|---|---|---|---|---|---|
| ascend-dump-analyzer | 17 | 3,100,276 | 6,885 | 52 | BA28BD503D1DB3C3B4D615CD8A0B60C13E7CF2BC85405846498E838A88709A0E |
| cluster-analysis | 71 | 844,099 | 6,489 | 52 | D79C8DB5160F44F921F64ADC0DFD353A3175A79FD10FE03EDD64F0642E59D66F |
| cluster-compare | 14 | 282,749 | 29,089 | 320 | 35276207DA900E7527309D8F4E33E1A662A938EC2D2C70762C79F256A86E8F4F |
| cpu-host-performance | 112 | 1,293,350 | 23,405 | 155 | EB3C8755F123061B2677205CD650F2F4FD1E0A4A07A74D0C3AE2D8658CA44447 |
| ibmc-analyzer | 8 | 224,242 | 15,511 | 234 | 1EE25E661143343D6C877536974BB9C45EAE47E1BDFC73EE2B725B497FDEB807 |
| issue-analyzer | 7 | 83,865 | 10,542 | 159 | 0FC2E293A50E79AB826A289BE12EA83BC0F6B4D11B4A99F45BB372CAB79674A8 |
| prof-compare | 30 | 310,868 | 20,367 | 265 | 5E7B20A9CD3A7E8DCB20DD69AFCD3D6F9B98997081AD9E71271FA2A3F359A286 |

统计口径：`Get-ChildItem -Recurse -Force -File`，排除 `node_modules` / `.git` / `__pycache__`；哈希为 `Get-FileHash -Algorithm SHA256`；行数按 `splitlines()` 计（文件以换行结尾）。

被排除的预置 `__pycache__`（`skills.json` 的 `stats.excluded` 字段，`.pyc` 最新时间均早于本次调研）：

| Skill | `__pycache__` 目录数 | 被排除文件数 | 被排除字节 |
|---|---|---|---|
| ascend-dump-analyzer | 1（`references\__pycache__`） | 4 | 254,489 |
| cluster-analysis | 5（`scripts`、`scripts\lib`、`scripts\prof_compare`、`scripts\prof_compare\parsers`、`tests`） | 81 | 1,528,250 |
| cluster-compare | 1（`scripts\__pycache__`） | 11 | 351,274 |
| cpu-host-performance | 5（`analyzer`、`examples`、`hostbind`、`scripts`、`tests`） | 80 | 1,300,808 |
| ibmc-analyzer | 0 | 0 | 0 |
| issue-analyzer | 0 | 0 | 0 |
| prof-compare | 3（`scripts`、`scripts\parsers`、`tests`） | 36 | 479,687 |
