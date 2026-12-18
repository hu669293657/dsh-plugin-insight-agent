# Skill 实际扫描清单（智析 · Insight Agent）

- 生成时间：2026-12-18T04:57:41.888Z
- Skill 根目录：D:\dsh-plugin
- 识别总数：7（可用 7，其中启用 7、禁用 0；冲突 0；加载失败 0）

> 说明：`declared` 为 Skill 原始声明（frontmatter、标题、文件清单）；`inferred` 为插件自动推断，仅用于辅助路由，不等同于 Skill 的正式声明。

## 概览

| Skill | 状态 | 启用 | 目录 | 文件数 | 脚本 | 参考资料 | 模板 | 摘要(前 12 位) |
|---|---|---|---|---|---|---|---|---|
| ascend-dump-analyzer | ok | 是 | `D:\dsh-plugin\ascend-dump-analyzer` | 16 | 6 | 7 | 3 | ba28bd503d1d |
| cluster-analysis | ok | 是 | `D:\dsh-plugin\cluster-analysis` | 70 | 56 | 8 | 3 | d79c8db5160f |
| cluster-compare | ok | 是 | `D:\dsh-plugin\cluster-compare` | 13 | 8 | 3 | 2 | 35276207da90 |
| cpu-host-performance | ok | 是 | `D:\dsh-plugin\cpu-host-performance` | 111 | 80 | 16 | 1 | eb3c8755f123 |
| ibmc-analyzer | ok | 是 | `D:\dsh-plugin\ibmc-analyzer` | 7 | 3 | 4 | 0 | 1ee25e661143 |
| issue-analyzer | ok | 是 | `D:\dsh-plugin\issue-analyzer` | 6 | 1 | 5 | 0 | 0fc2e293a50e |
| prof-compare | ok | 是 | `D:\dsh-plugin\prof-compare` | 29 | 24 | 3 | 1 | 5e7b20a9cd3a |

## ascend-dump-analyzer

- 目录：`D:\dsh-plugin\ascend-dump-analyzer`
- SKILL.md：`D:\dsh-plugin\ascend-dump-analyzer\SKILL.md`（6.7 KB，SHA-256 `ba28bd503d1db3c3b4d615cd8a0b60c13e7cf2bc85405846498e838a88709a0e`）
- 状态：ok

### 原始声明（declared）

- name：ascend-dump-analyzer
- description：用于 Ascend 昇腾服务器环境采集、dump/预检信息分析、多环境配置漂移比对，以及核对已安装或拟部署的硬件、Ascend HDK、CANN、TorchNPU、训练和推理组件版本配套。也用于用户明确指定本 skill 后提供的 .json、.log、.txt 或目录。一般现网故障日志取证用 issue-analyzer，Prof 性能分析用 cluster-analysis，BMC 硬件健康诊断用 ibmc-analyzer。
- 标题结构：
  - L10 # Ascend 环境分析器
  - L16 ## 分析与交付
  - L28 ## 环境采集
  - L42 ## 多份比对取证
  - L50 ## 判定规则
- 文件：共 16 个，3.0 MB
- 脚本（不执行，仅登记）：`references/msprechecker_dump.py`、`references/compare_dumps.py`、`references/check_compatibility.py`、`references/compatibility_catalog.py`、`references/render_report.py`、`references/render_compatibility.py`
- 参考资料：`references/ascend-compatibility.json`、`references/compatibility_matrix.json`、`references/dump_format.md`、`references/version_compatibility.md`、`references/report_templates.md`、`references/compatibility_inventory.md`、`README.md`
- 模板：`references/compatibility_lookup.html`、`references/template_comparison.html`、`references/template_single_dump.html`

### 自动推断（inferred，非 Skill 正式声明）

- 输入类型：json（扩展名 .json）；text-log（扩展名 .txt）；bmc-log（描述关键词 “ibmc”）；profiling（描述关键词 “Prof”）；env-info（描述关键词 “配置漂移”）；dump-data（关键词 “dump”）；compare-result（关键词 “compare”）
- 输出：references/compatibility_lookup.html（模板文件）；references/template_comparison.html（模板文件）；references/template_single_dump.html（模板文件）
- 重型解析：是（输入类型 profiling）
- 并行建议：caution（可能对大体量数据做高 CPU/内存/IO 解析，需限制并发）
- 依赖 Linux/目标主机：是（服务器）
- 风险标记：install（安装）；production（现网）；heavy-io（输入类型 profiling）
- 关联 Skill：cluster-analysis [alternative-for]、ibmc-analyzer [alternative-for]、issue-analyzer [alternative-for]
- 独立运行：conditional（description 含“必须先/需要先/依赖/前提/安装”等前置条件词）

## cluster-analysis

- 目录：`D:\dsh-plugin\cluster-analysis`
- SKILL.md：`D:\dsh-plugin\cluster-analysis\SKILL.md`（6.3 KB，SHA-256 `d79c8db5160f44f921f64adc0dfd353a3175a79fd10fe03edd64f0642e59d66f`）
- 状态：ok

### 原始声明（declared）

- name：cluster-analysis
- description：分析单份昇腾（Ascend）NPU 卡级 Prof 或已有 cluster_analysis_output，生成 performance_report.html。适用于单卡或多卡性能分析、慢卡或慢算子定位、通信诊断、Advisor 和同次采集内的双卡比对。两份集群采集的对比使用 cluster-compare，故障日志排查使用 issue-analyzer，Host 系统级瓶颈诊断使用 cpu-host-performance。
- 标题结构：
  - L10 # 昇腾 NPU 训练性能分析技能（cluster-analysis）
  - L22 ## 必读入口
  - L31 ## 能力速览
  - L44 ## 参考文档索引
- 文件：共 70 个，818.0 KB
- 脚本（不执行，仅登记）：`scripts/report_generator.py`、`scripts/recipe_fallback.py`、`scripts/prof_compare/html_generator.py`、`scripts/insight_locator.py`、`scripts/run_workflow.py`、`scripts/lib/insight_data.py`、`tests/test_regressions.py`、`scripts/advisor_fallback.py`、`scripts/compare_fallback.py`、`scripts/cluster_fallback.py`、`scripts/swimlane_analyzer.py`、`scripts/prof_compare/kernel_attribution.py`、`scripts/prof_compare/host_kernel.py`、`tests/test_insight_locator.py`、`tests/test_whole_prof.py`、`scripts/lib/bottleneck_report.py`、`scripts/detect_prof.py`、`scripts/prof_compare/cross_trace.py`、`scripts/lib/prof_data.py`、`scripts/lib/analysis_scope.py`
- 参考资料：`references/pipeline.md`、`README.md`、`references/html_template_spec.md`、`references/insight_localization.md`、`references/db_support.md`、`references/whole_prof_step.md`、`references/recipes_catalog.md`、`references/msprof_cli.md`
- 模板：`scripts/prof_compare/execution_panel.html`、`scripts/report_assets/rank_timing.html`、`scripts/report_assets/template.html`
- 资源：`scripts/prof_compare/report.css`、`scripts/report_assets/bottleneck.css`、`scripts/report_assets/page.css`

### 自动推断（inferred，非 Skill 正式声明）

- 输入类型：cluster-analysis-output（描述关键词 “cluster_analysis_output”）；profiling（描述关键词 “Prof”）；compare-result（关键词 “compare”）
- 输出：performance_report.html（description 中的“生成/输出”短语）；scripts/prof_compare/execution_panel.html（模板文件）；scripts/report_assets/rank_timing.html（模板文件）；scripts/report_assets/template.html（模板文件）
- 重型解析：是（输入类型 profiling；输入类型 cluster-analysis-output；附带解析脚本）
- 并行建议：caution（可能对大体量数据做高 CPU/内存/IO 解析，需限制并发）
- 依赖 Linux/目标主机：否（无依据）
- 风险标记：heavy-io（输入类型 profiling/输入类型 cluster-analysis-output/附带解析脚本）
- 关联 Skill：cluster-compare [alternative-for]、cpu-host-performance [alternative-for]、issue-analyzer [alternative-for]
- 独立运行：是（未发现前置条件词）

## cluster-compare

- 目录：`D:\dsh-plugin\cluster-compare`
- SKILL.md：`D:\dsh-plugin\cluster-compare\SKILL.md`（28.4 KB，SHA-256 `35276207da900e7527309d8f4e33e1a662a938ec2d2c70762c79f256a86e8f4f`）
- 状态：ok

### 原始声明（declared）

- name：cluster-compare
- description：昇腾两集群/多卡 Prof 数据比对（集群级对比）。当用户要求对比两份集群级（多卡）Prof 数据、定位性能差异与劣化原因时使用，例如'对比这两个集群'、'对比正常和异常环境'、'cluster compare'。支持 DB/TEXT 格式的 cluster_analysis_output；无现成数据时自动安装并调用 msprof-analyze cluster 生成后再比对。不用于单卡/单机两份 Prof 的算子级细粒度比对（用 prof-compare）；不用于单份数据的独立分析（用 cluster-analysis）；不用于现网故障排查（用 issue-analyzer）。
- 标题结构：
  - L10 # 昇腾集群比对分析
  - L14 ## 触发场景
  - L23 ## 核心工作流（必须严格遵循）
  - L25 ### 阶段 0: 数据准备（仅当用户没有现成的 cluster_analysis_output 时）
  - L27 #### 步骤 0.1: 判断是否需要生成
  - L35 #### 步骤 0.2: 检查并安装 msprof-analyze
  - L45 #### 步骤 0.3: 执行 cluster 分析生成 cluster_analysis_output
  - L67 ### 阶段 1: 数据识别与全景提取（对集群 A、B 分别执行）
  - L69 #### 步骤 1.1: 识别数据格式
  - L75 #### 步骤 1.2: 提取全景数据
  - L122 #### 步骤 1.3: 内嵌进阶分析（提取时同步执行，默认开启）
  - L147 #### 步骤 1.4: 生成 MD 总结文件
  - L164 ### 阶段 2: 计算差异并渲染比对报告（HTML / MD 双格式）
  - L198 ### 阶段 2.5: 进阶分析补充（msprof-analyze -m，可选）
  - L209 ### 阶段 3: 输出与交付
  - L216 ## 数据格式兼容
  - L238 ## 脚本工具
  - L240 ### 数据提取脚本
  - L250 ### 比对报告生成脚本
  - L260 ### 中文分析与判断生成器
  - L268 ### MD 比对报告生成脚本
  - L278 ### 进阶分析编排脚本
  - L286 ### 指标校验脚本
  - L296 ## HTML 报告设计要求
  - L306 ## 注意事项
- 文件：共 13 个，247.7 KB
- 脚本（不执行，仅登记）：`scripts/generate_cluster_report.py`、`scripts/cluster_data_extractor.py`、`scripts/generate_cluster_md.py`、`scripts/run_advanced_analysis.py`、`templates/rank_charts.js`、`scripts/advanced_insights.py`、`scripts/compare_metrics.py`、`scripts/verify_extracted_metrics.py`
- 参考资料：`README.md`、`references/text_schema.md`、`references/db_schema.md`
- 模板：`templates/cluster_compare_report.html`、`templates/rank_charts.html`

### 自动推断（inferred，非 Skill 正式声明）

- 触发短语：“对比这两个集群”、“对比正常和异常环境”、“cluster compare”、“当用户要求对比两份集群级（多卡）Prof 数据、定位性能差异与劣化原因时使用，例如'对比这两个集群'、'对比正常和异常环境'、'cluster compare'”
- 输入类型：cluster-analysis-output（描述关键词 “cluster_analysis_output”）；sqlite-db（描述关键词 “DB”）；text-export（描述关键词 “TEXT 格式”）；profiling（描述关键词 “Prof 数据”）；env-info（关键词 “环境”）；compare-result（关键词 “compare”）
- 输出：templates/cluster_compare_report.html（模板文件）；templates/rank_charts.html（模板文件）
- 重型解析：是（输入类型 profiling；输入类型 cluster-analysis-output）
- 并行建议：caution（可能对大体量数据做高 CPU/内存/IO 解析，需限制并发）
- 依赖 Linux/目标主机：是（msprof）
- 可能涉及的外部工具：msprof-analyze
- 风险标记：install（自动安装/安装）；production（现网）；heavy-io（输入类型 profiling/输入类型 cluster-analysis-output）
- 关联 Skill：cluster-analysis [alternative-for]、issue-analyzer [alternative-for]、prof-compare [alternative-for]
- 独立运行：conditional（description 含“必须先/需要先/依赖/前提/安装”等前置条件词）

## cpu-host-performance

- 目录：`D:\dsh-plugin\cpu-host-performance`
- SKILL.md：`D:\dsh-plugin\cpu-host-performance\SKILL.md`（22.9 KB，SHA-256 `eb3c8755f123061b2677205cd650f2f4fd1e0a4a07a74d0c3ae2d8658ca44447`）
- 状态：ok

### 原始声明（declared）

- name：cpu-host-performance
- description：Use when 需要检查 Linux 服务器 CPU 高性能模式或是否跑到最高频率（Intel、AMD、ARM、华为 A+K），或 Linux/Ascend 训练或推理疑似被 Host/CPU 拖慢，需要采集或分析 ftrace、Host 快照、系统与 Ascend 运行环境、GIL/PMU/msprof，或需要 Rank/线程识别、NUMA 感知绑核、同负载性能验证与回滚时。适用 acl_thread、release_thread、DataLoader、HCCL、IRQ、CPU affinity、调度等待、Python GIL 和 Host/Device overlap；不用于仅 NPU 算子分析、通用 Prof 比对或故障日志排错。
- 标题结构：
  - L10 # HostBound 性能诊断
  - L14 ## 高性能模式与最高频率快查
  - L18 ## 固定交付
  - L22 ## 生成客户绑核方案
  - L30 ## 现场审计、A/B 与回滚
  - L59 ## 统一入口与采集原则
  - L95 ## 工具选择
  - L107 ## 诊断方法
  - L117 ## 优化与安全边界
  - L127 ## 离线分析
  - L141 ## 频率、线程竞争与全核报告（v2）
  - L157 ## 旧包绑核兼容
- 文件：共 111 个，1.2 MB
- 脚本（不执行，仅登记）：`scripts/cpu_trace_collect.sh`、`analyzer/npu_affinity.py`、`analyzer/diagnosis.py`、`tests/test_standalone_collector.py`、`hostbind/customer.py`、`analyzer/report_sections.py`、`analyzer/parser.py`、`analyzer/collection_integrity.py`、`analyzer/report_html.py`、`tests/test_hostbind.py`、`examples/generate_synthetic.py`、`analyzer/report_findings.py`、`analyzer/process_analysis.py`、`analyzer/metrics.py`、`analyzer/scheduling.py`、`analyzer/environment_analysis.py`、`analyzer/binding_plan.py`、`tests/test_npu_affinity.py`、`analyzer/resource_analysis.py`、`hostbind/linux.py`
- 参考资料：`docs/upgrade-validation.md`、`README.md`、`references/custom_binding.md`、`references/collection_contract.md`、`references/binding_workflow.md`、`references/customer_script.md`、`references/analysis_v2.md`、`references/ascend_install_paths.md`、`references/npu_numa_binding.md`、`templates/report_template.md`、`references/cpu_power_audit.md`、`docs/upgrade-plan.md`、`references/ascend_host_thread_knowledge.md`、`references/hostbound_diagnosis_rules.md`、`references/official_tool_integration.md`、`examples/README.md`
- 模板：`examples/sample_report.html`

### 自动推断（inferred，非 Skill 正式声明）

- 触发短语：“需要检查 Linux 服务器 CPU 高性能模式或是否跑到最高频率（Intel、AMD、ARM、华为 A+K），或 Linux/Ascend 训练或推理疑似被 Host/CPU 拖慢，需要采集或分析 ftrace、Host 快照、系统与 A”
- 输入类型：host-snapshot（描述关键词 “ftrace”）；profiling（描述关键词 “Prof”）；device-log（关键词 “HCCL”）；env-info（关键词 “环境”）
- 输出：examples/sample_report.html（模板文件）
- 重型解析：是（输入类型 profiling；输入类型 host-snapshot；附带解析脚本）
- 并行建议：caution（可能对大体量数据做高 CPU/内存/IO 解析，需限制并发）
- 依赖 Linux/目标主机：是（Linux、服务器、ftrace、msprof）
- 可能涉及的外部工具：msProf、msprof、ftrace
- 风险标记：system-change（绑核/回滚）；load-test（同负载）；heavy-io（输入类型 profiling/输入类型 host-snapshot/附带解析脚本）
- 独立运行：是（未发现前置条件词）

## ibmc-analyzer

- 目录：`D:\dsh-plugin\ibmc-analyzer`
- SKILL.md：`D:\dsh-plugin\ibmc-analyzer\SKILL.md`（15.1 KB，SHA-256 `1ee25e661143343d6c877536974bb9c45eae47e1bdfc73ee2b725b497fdeb807`）
- 状态：ok

### 原始声明（declared）

- name：ibmc-analyzer
- description：分析华为 iBMC 一键收集/带外日志，判断服务器硬件健康（BMC 层）。当用户给出 dump_info 目录或 BMC 日志压缩包，要求判断机器/BMC 是否健康、汇总硬件问题、多机对比找配置木桶效应、或生成诊断报告时使用。触发词：BMC日志、iBMC日志、一键收集、bmc log、带外日志、分析BMC、BMC健康、BMC诊断报告、BMC对比、多机BMC。不用于 OS/应用层日志故障排查（用 issue-analyzer）；不用于昇腾环境配置快照与比对（用 ascend-dump-analyzer）。
- 标题结构：
  - L10 # BMC 一键收集日志 → 结构化 JSON + 精美 HTML 报告
  - L15 ## 为什么这样做
  - L22 ## 适用输入（确定根目录）
  - L32 ## 关键文件清单（按表5-79）与"读什么"
  - L82 ## 工作流程
  - L84 ### STEP 1 — 解压（如需要）
  - L88 ### STEP 2 — 运行解析器 → JSON
  - L155 ### STEP 3 — 核对手工判读（关键！）
  - L166 ### STEP 4 — 生成 HTML 报告
  - L189 ### STEP 5 — 输出结论给用户
  - L210 ## 自定义与扩展
  - L216 ## 交付物建议
  - L234 ## 参考
- 文件：共 7 个，203.8 KB
- 脚本（不执行，仅登记）：`scripts/generate_bmc_report.py`、`scripts/parse_bmc_collect.py`、`scripts/run_bmc_report.py`
- 参考资料：`references/judgement.md`、`references/file_inventory.md`、`references/versions.md`、`README.md`

### 自动推断（inferred，非 Skill 正式声明）

- 触发短语：“当用户给出 dump_info 目录或 BMC 日志压缩包，要求判断机器/BMC 是否健康、汇总硬件问题、多机对比找配置木桶效应、或生成诊断报告时使用”
- 输入类型：bmc-log（描述关键词 “iBMC”）；dump-data（关键词 “dump”）；env-info（关键词 “环境”）
- 输出：(未指明文件名的报告)（description 提到报告）
- 重型解析：是（附带解析脚本）
- 并行建议：caution（可能对大体量数据做高 CPU/内存/IO 解析，需限制并发）
- 依赖 Linux/目标主机：是（服务器）
- 风险标记：heavy-io（附带解析脚本）
- 关联 Skill：ascend-dump-analyzer [alternative-for]、issue-analyzer [alternative-for]
- 独立运行：是（未发现前置条件词）

## issue-analyzer

- 目录：`D:\dsh-plugin\issue-analyzer`
- SKILL.md：`D:\dsh-plugin\issue-analyzer\SKILL.md`（10.3 KB，SHA-256 `0fc2e293a50e79ab826a289be12ea83bc0f6b4d11b4a99f45bb372cab79674a8`）
- 状态：ok

### 原始声明（declared）

- name：issue-analyzer
- description：昇腾现网故障日志取证分析（故障类问题，非性能分析）。当用户提供 plog/slog/host/device/framework/dmesg 等日志，排查模型拉起失败、训练/推理中断、算子或驱动报错、服务异常等故障类问题时使用。不用于 Prof 性能分析与瓶颈定位（用 cluster-analysis）、两份 Prof/集群数据对比（单卡用 prof-compare，多卡用 cluster-compare）、环境配置采集与比对（用 ascend-dump-analyzer）、BMC 硬件健康诊断（用 ibmc-analyzer）。
- 标题结构：
  - L10 # Ascend Field Issue Analyzer（昇腾现网问题分析）
  - L24 ## When to Invoke
  - L36 ## 四条铁律（分析全程必须遵守）
  - L38 ### 铁律 1：脚本优先，禁止大文件直读
  - L48 ### 铁律 2：证据链 + 回验闭环（反幻觉）
  - L64 ### 铁律 3：信息不齐，批量先问
  - L74 ### 铁律 4：标准化报告输出
  - L80 ## 工作流（七步）
  - L84 ### Step 0 信息核对（问）
  - L89 ### Step 1 日志清单（L0）
  - L94 ### Step 2 错误面扫描（L1+L2）
  - L99 ### Step 3 时间线重建（L3）
  - L104 ### Step 4 根因分析
  - L109 ### Step 5 证据回验
  - L114 ### Step 6 报告生成
  - L119 ## log_analyzer.py 速查
  - L133 ## 与其他技能联动
  - L141 ## 分析产物目录约定
  - L158 ## 重要注意事项
- 文件：共 6 个，71.6 KB
- 脚本（不执行，仅登记）：`scripts/log_analyzer.py`
- 参考资料：`references/report-template.md`、`references/fault-patterns.md`、`references/analysis-strategy.md`、`references/log-structure.md`、`README.md`

### 自动推断（inferred，非 Skill 正式声明）

- 触发短语：“当用户提供 plog/slog/host/device/framework/dmesg 等日志，排查模型拉起失败、训练/推理中断、算子或驱动报错、服务异常等故障类问题”
- 输入类型：script（扩展名 .py）；device-log（描述关键词 “plog”）；bmc-log（描述关键词 “ibmc”）；profiling（描述关键词 “Prof”）；dump-data（关键词 “dump”）；env-info（关键词 “环境”）；compare-result（关键词 “compare”）
- 输出：(未指明文件名的报告)（description 提到报告）
- 重型解析：是（输入类型 profiling；附带解析脚本）
- 并行建议：caution（可能对大体量数据做高 CPU/内存/IO 解析，需限制并发）
- 依赖 Linux/目标主机：否（无依据）
- 风险标记：production（现网）；heavy-io（输入类型 profiling/附带解析脚本）
- 关联 Skill：ascend-dump-analyzer [alternative-for]、cluster-analysis [alternative-for]、cluster-compare [alternative-for]、ibmc-analyzer [alternative-for]、prof-compare [alternative-for]
- 独立运行：是（未发现前置条件词）

## prof-compare

- 目录：`D:\dsh-plugin\prof-compare`
- SKILL.md：`D:\dsh-plugin\prof-compare\SKILL.md`（19.9 KB，SHA-256 `5e7b20a9cd3a7e8dcb20dd69afcd3d6f9b98997081ad9e71271fa2a3f359a286`）
- 状态：ok

### 原始声明（declared）

- name：prof-compare
- description：比对两份单卡 Prof，支持 GPU JSON trace 与 NPU profiler DB 或文本导出，也支持两侧 NPU 独立选择 DB 或文本。生成含 Host 算子、Device kernel Top 15 和单次执行明细的综合报告，支持张量及 AIC/AIV 指标、异名与拆核匹配和已有 compare xlsx 的分析翻译。
- 标题结构：
  - L10 # Prof Compare
  - L12 ## 功能概述
  - L14 ### 基线与比对
  - L20 ### 综合报告中的 Host 算子、Device kernel Top 15 与单次执行
  - L60 ### 综合比对与 xlsx 分析
  - L71 ## 使用方法
  - L73 ### 模式一：直接比对两张 Prof（自动调用 compare）
  - L119 ### 模式二：分析已有 compare 结果 xlsx
  - L129 ## 文件结构
  - L157 ## compare 常用参数速查（用于 --compare_args）
  - L177 ## 各 Sheet 分析思路
  - L179 ### 1. OverallMetrics（总体性能比对）
  - L186 ### 2. OperatorCompareStatistic（算子统计比对）
  - L191 ### 3. OperatorCompare（算子明细比对）
  - L196 ### 4. ModuleCompareStatistic（模块统计比对）
  - L201 ### 5. ModuleCompare（模块明细比对）
  - L206 ### 6. CommunicationCompare（通信比对）
  - L211 ### 7. MemoryCompareStatistic（内存统计比对）
  - L216 ### 8. MemoryCompare（内存明细比对）
  - L221 ### 9. KernelCompare（Kernel比对）
  - L233 ### 10. KernelTypeCompare（Kernel类型比对）
  - L238 ### 11. ApiCompare（API比对）
  - L243 ## 异常处理
  - L254 ## 输出件
  - L263 ## 分析方法论
- 文件：共 29 个，283.7 KB
- 脚本（不执行，仅登记）：`scripts/html_generator.py`、`scripts/run_compare.py`、`scripts/kernel_attribution.py`、`scripts/host_kernel.py`、`scripts/cross_trace.py`、`scripts/main_analyzer.py`、`scripts/parsers/kernel.py`、`scripts/kernel_execution.py`、`scripts/host_kernel_report.py`、`tests/test_profile_identity.py`、`scripts/csv_translator.py`、`scripts/profile_identity.py`、`tests/test_kernel_attribution.py`、`scripts/npu_source.py`、`scripts/parsers/overall_metrics.py`、`scripts/parsers/module.py`、`scripts/parsers/operator.py`、`scripts/parsers/memory.py`、`scripts/parsers/api_compare.py`、`scripts/kernel_sheets.py`
- 参考资料：`references/analysis_methodology.md`、`README.md`、`references/compare_quickstart.md`
- 模板：`scripts/execution_panel.html`
- 资源：`scripts/report.css`

### 自动推断（inferred，非 Skill 正式声明）

- 输入类型：gpu-trace（描述关键词 “JSON trace”）；sqlite-db（描述关键词 “DB”）；table（描述关键词 “xlsx”）；text-export（描述关键词 “文本导出”）；profiling（描述关键词 “Prof”）；compare-result（关键词 “compare”）
- 输出：scripts/execution_panel.html（模板文件）
- 重型解析：是（输入类型 profiling；输入类型 gpu-trace；附带解析脚本）
- 并行建议：caution（可能对大体量数据做高 CPU/内存/IO 解析，需限制并发）
- 依赖 Linux/目标主机：否（无依据）
- 风险标记：heavy-io（输入类型 profiling/输入类型 gpu-trace/附带解析脚本）
- 独立运行：是（未发现前置条件词）
