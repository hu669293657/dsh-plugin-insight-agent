// 子 Agent 标准输出的 JSON Schema（DSH 强制 JSON Schema 子集）与规范化函数。
import { toArray, toStr, truncate } from './util.js'

const str = (description) => ({ type: 'string', description })
const strArray = (description) => ({ type: 'array', description, items: { type: 'string' } })

export const SUBAGENT_OUTPUT_SCHEMA = {
  type: 'object',
  description: '专项分析子 Agent 提交给主控 Agent 的标准结构化结果。',
  properties: {
    task_id: str('任务 ID（主控分配，原样回填）。'),
    agent_name: str('你的 Agent 名称。'),
    skill_name: str('本次使用的 Skill 名称；通用分析填空字符串。'),
    status: {
      type: 'string',
      enum: ['completed', 'partial', 'waiting_for_data', 'failed'],
      description: 'completed=分析完成；partial=部分完成（有结论但不完整）；waiting_for_data=缺少关键数据无法继续；failed=分析失败。',
    },
    analysis_target: str('本次专项分析目标（一句话）。'),
    input_files: strArray('实际读取/使用的输入文件或目录路径。'),
    findings: strArray('关键发现：每条一个可验证的事实或现象，注明来源。'),
    evidence: {
      type: 'array',
      description: '支撑发现的证据。每条必须标明来源类型、来源位置与可信度。',
      items: {
        type: 'object',
        properties: {
          origin: { type: 'string', enum: ['file', 'tool', 'agent_inference'], description: 'file=日志/文件直接证据；tool=脚本/工具计算结果；agent_inference=你的推断。' },
          file: str('来源文件或目录路径（file/tool 类型必填）。'),
          location: str('位置：行号、表名、字段、时间区间或命令。'),
          summary: str('证据摘要（说明这条证据说明了什么）。'),
          excerpt: str('原始片段（脱敏后，≤1000 字符）。'),
          metric_name: str('指标名称（可选）。'),
          metric_value: str('指标数值（可选，字符串形式）。'),
          metric_unit: str('指标单位（可选）。'),
          supports: strArray('该证据支持的假设（用假设 ID 或简短文本）。'),
          refutes: strArray('该证据反对的假设。'),
          confidence: { type: 'string', enum: ['high', 'medium', 'low'], description: '证据可信程度。' },
        },
      },
    },
    confirmed_facts: strArray('已确认的事实（有直接证据支撑）。'),
    hypotheses: {
      type: 'array',
      description: '提出的假设及其验证所需。',
      items: { type: 'object', properties: { text: str('假设内容。'), needs: str('验证该假设还需要什么。') } },
    },
    excluded_causes: strArray('已排除的原因及排除依据。'),
    missing_data: {
      type: 'array',
      description: '缺失数据需求。没有缺失时留空数组。',
      items: {
        type: 'object',
        properties: {
          name: str('数据名称。'),
          reason: str('为什么需要（用于验证哪个假设或排除哪个分支）。'),
          hypothesis: str('对应的假设。'),
          data_kinds: strArray('数据形态标签，如 profiling / cluster-analysis-output / bmc-log / device-log / host-snapshot / env-info / dump-data / compare-result / gpu-trace / comm-test。'),
          name_patterns: strArray('用于在已有数据中查找的文件名正则（可选）。'),
          how_to_collect: str('采集方式（如果 Skill 提供了采集脚本请写明脚本与命令）。'),
          alternatives: strArray('可替代数据。'),
        },
      },
    },
    recommended_next_skills: {
      type: 'array',
      description: '建议下一步使用的 Skill。',
      items: { type: 'object', properties: { name: str('Skill 名称。'), reason: str('建议理由。'), objective: str('建议的分析目标。') } },
    },
    recommended_actions: strArray('建议的解决措施或后续动作（需要授权的操作请注明）。'),
    confidence: { type: 'string', enum: ['high', 'medium', 'low'], description: '对本次分析结论的整体置信度。' },
    limitations: strArray('本次分析的局限（数据范围、脚本失败、依赖缺失、不可比较等）。'),
    output_files: strArray('写入输出目录的报告或产物文件路径。'),
  },
  required: ['status', 'analysis_target', 'findings'],
}

const MAX_LIST = 40

function clampList(list, maxItems = MAX_LIST, maxChars = 800) {
  return toArray(list)
    .map(x => truncate(toStr(x), maxChars))
    .filter(Boolean)
    .slice(0, maxItems)
}

function normalizeEvidenceItem(raw) {
  const metricValue = toStr(raw?.metric_value).trim()
  const metric = toStr(raw?.metric_name).trim()
  return {
    origin: ['file', 'tool', 'agent_inference'].includes(raw?.origin) ? raw.origin : 'agent_inference',
    source: {
      file: toStr(raw?.file) || undefined,
      location: toStr(raw?.location) || undefined,
    },
    summary: truncate(toStr(raw?.summary), 600),
    excerpt: raw?.excerpt ? truncate(toStr(raw.excerpt), 1000) : undefined,
    metric: metric ? { name: metric, value: metricValue !== '' && !Number.isNaN(Number(metricValue)) ? Number(metricValue) : metricValue, unit: toStr(raw?.metric_unit) || undefined } : undefined,
    supports: clampList(raw?.supports, 12, 200),
    refutes: clampList(raw?.refutes, 12, 200),
    confidence: ['high', 'medium', 'low'].includes(raw?.confidence) ? raw.confidence : 'medium',
  }
}

/** 把子 Agent 的原始输出规范化为标准结构；缺失字段补默认值，绝不伪造内容。 */
export function normalizeSubagentResult(raw, { task, childId, durationMs, rawText = '' }) {
  const base = raw && typeof raw === 'object' ? raw : {}
  const status = ['completed', 'partial', 'waiting_for_data', 'failed'].includes(base.status) ? base.status : 'partial'
  const result = {
    task_id: toStr(base.task_id) || task.id,
    agent_id: childId ?? null,
    agent_name: toStr(base.agent_name) || task.agentName,
    skill_name: toStr(base.skill_name) || task.skill || '',
    status,
    analysis_target: toStr(base.analysis_target) || task.objective,
    input_files: clampList(base.input_files, 200, 400),
    findings: clampList(base.findings),
    evidence: toArray(base.evidence).map(normalizeEvidenceItem).filter(e => e.summary).slice(0, 60),
    confirmed_facts: clampList(base.confirmed_facts),
    hypotheses: toArray(base.hypotheses)
      .map(h => (typeof h === 'string' ? { text: truncate(h, 400), needs: '' } : { text: truncate(toStr(h?.text), 400), needs: truncate(toStr(h?.needs), 300) }))
      .filter(h => h.text)
      .slice(0, 20),
    excluded_causes: clampList(base.excluded_causes),
    missing_data: toArray(base.missing_data)
      .map(m => ({
        name: truncate(toStr(m?.name), 120),
        reason: truncate(toStr(m?.reason), 400),
        hypothesis: truncate(toStr(m?.hypothesis), 300),
        dataKinds: clampList(m?.data_kinds, 8, 60),
        namePatterns: clampList(m?.name_patterns, 6, 120),
        howToCollect: truncate(toStr(m?.how_to_collect), 1500),
        alternatives: clampList(m?.alternatives, 5, 200),
      }))
      .filter(m => m.name)
      .slice(0, 10),
    recommended_next_skills: toArray(base.recommended_next_skills)
      .map(s => ({ name: toStr(s?.name), reason: truncate(toStr(s?.reason), 300), objective: truncate(toStr(s?.objective), 300) }))
      .filter(s => s.name)
      .slice(0, 8),
    recommended_actions: clampList(base.recommended_actions),
    confidence: ['high', 'medium', 'low'].includes(base.confidence) ? base.confidence : 'medium',
    limitations: clampList(base.limitations),
    output_files: clampList(base.output_files, 60, 400),
    duration_ms: durationMs ?? 0,
  }
  if (!raw || typeof raw !== 'object' || Object.keys(raw).length === 0) {
    result.limitations.push('子 Agent 未提交结构化结果；以下为最终文本摘录，结论需人工复核。')
    if (rawText) result.findings.push(truncate(rawText, 1500))
  }
  return result
}
