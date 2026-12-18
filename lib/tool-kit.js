// 零依赖的工具定义与入参校验。
// DSH 的工具管线只强制校验 output.schema（JSON Schema 受限子集），不校验入参；
// 官方 JS 插件通过 `@deepseek-ai/dsh-tools` 的 defineTool 校验入参，但 profile 插件无法稳定解析该包，
// 因此这里提供等价实现：作者友好的参数描述 → JSON Schema → 入参校验 → ToolDefinition。

export class ToolArgsError extends Error {
  constructor(violations) {
    super(`invalid arguments: ${violations.join('; ')}`)
    this.name = 'ToolArgsError'
    this.code = 'INVALID_ARGS'
    this.violations = violations
  }
}

/** 作者友好的值描述 → JSON Schema 节点（`type: 'json'` 表示任意 JSON）。 */
export function compileNode(spec) {
  if (!spec || typeof spec !== 'object') throw new TypeError('tool schema node must be an object')
  if (spec.type === 'json') return spec.description ? { description: spec.description } : {}
  const node = { type: spec.type }
  if (spec.description) node.description = spec.description
  if (spec.enum) node.enum = [...spec.enum]
  if (spec.type === 'array' && spec.items) node.items = compileNode(spec.items)
  if (spec.type === 'object') {
    node.additionalProperties = spec.additionalProperties === true
    if (spec.properties) {
      node.properties = {}
      for (const [key, prop] of Object.entries(spec.properties)) node.properties[key] = compileNode(prop)
    }
  }
  return node
}

/** 隐式开放的参数对象 → JSON Schema。 */
export function compileParameters(spec) {
  const properties = {}
  const required = []
  for (const [key, prop] of Object.entries(spec ?? {})) {
    properties[key] = compileNode(prop)
    if (prop?.required) required.push(key)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) }
}

function typeViolation(node, value) {
  switch (node.type) {
    case 'string':
      return typeof value === 'string' ? null : 'must be a string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a number'
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value) ? null : 'must be an integer'
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be a boolean'
    case 'null':
      return value === null ? null : 'must be null'
    case 'array':
      return Array.isArray(value) ? null : 'must be an array'
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? null : 'must be an object'
    default:
      return null
  }
}

/** 校验候选值；返回违规列表（空数组表示通过）。未知属性不视为违规。 */
export function validateValue(node, value, path = 'arguments') {
  if (!node || typeof node !== 'object' || node.type === undefined) return []
  const violations = []
  const typeError = typeViolation(node, value)
  if (typeError) return [`${path} ${typeError}`]
  if (node.enum && !node.enum.includes(value)) violations.push(`${path} must be one of ${node.enum.join(', ')}`)
  if (node.type === 'array' && node.items) {
    value.forEach((item, index) => violations.push(...validateValue(node.items, item, `${path}[${index}]`)))
  }
  if (node.type === 'object') {
    for (const key of node.required ?? []) {
      if (!Object.hasOwn(value, key) || value[key] === undefined || value[key] === null) violations.push(`${path}.${key} is required`)
    }
    for (const [key, prop] of Object.entries(node.properties ?? {})) {
      if (value[key] === undefined) continue
      violations.push(...validateValue(prop, value[key], `${path}.${key}`))
    }
  }
  return violations
}

/**
 * 定义工具。options 与 DSH defineTool 同形：name / description / parameters / output{schema, render} /
 * execute / timeoutMs / host / isConcurrencySafe / presentCall / presentResult。
 */
export function defineTool(options) {
  const parameters = compileParameters(options.parameters)
  const outputSchema = compileNode(options.output.schema)
  if (outputSchema.type !== undefined && outputSchema.type !== 'object' && outputSchema.type !== 'array' && outputSchema.type !== 'string' && outputSchema.type !== 'number' && outputSchema.type !== 'integer' && outputSchema.type !== 'boolean' && outputSchema.type !== 'null') {
    throw new TypeError(`tool "${options.name}" output.schema type is not supported`)
  }
  if (options.timeoutMs !== undefined && (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)) {
    throw new Error(`defineTool(${options.name}): timeoutMs must be a positive finite number`)
  }
  const tool = {
    name: options.name,
    description: options.description,
    parameters,
    output: {
      schema: outputSchema,
      render: (args, value) => options.output.render(args, value),
    },
    async execute(args, exec) {
      const violations = validateValue(parameters, args)
      if (violations.length > 0) throw new ToolArgsError(violations)
      return options.execute(args, exec)
    },
  }
  if (options.timeoutMs !== undefined) tool.timeoutMs = options.timeoutMs
  if (options.host !== undefined) tool.host = options.host
  if (options.isConcurrencySafe) {
    tool.isConcurrencySafe = args => {
      try {
        return validateValue(parameters, args).length === 0 && options.isConcurrencySafe(args) === true
      } catch {
        return false
      }
    }
  }
  // 展示函数必须“永不抛错”（UI 会在日志回放时调用）
  if (options.presentCall) {
    tool.presentCall = args => {
      try {
        return validateValue(parameters, args).length === 0 ? options.presentCall(args) : undefined
      } catch {
        return undefined
      }
    }
  }
  if (options.presentResult) {
    tool.presentResult = (args, result) => {
      try {
        return options.presentResult(args, result)
      } catch {
        return undefined
      }
    }
  }
  return tool
}
