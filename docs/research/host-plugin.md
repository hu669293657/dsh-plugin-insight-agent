# DSH 0.3.0-rc.4 Host 插件机制调研报告（只读源码研究）

- 调研对象：已安装的 DeepSeek Harness **0.3.0-rc.4**（`dsh --version` 实测输出 `0.3.0-rc.4`）。
- 运行时：Electron 44.11.5 / Node **24.22.3**（实测 `process.versions`）。
- 当前 Profile：`desktop`（`$DSH_HOME=C:\Users\a\.dsh`，`$DSH_PROFILE_DIR=C:\Users\a\.dsh\profiles\desktop`）。
- 方法：`read` 工具直读 app.asar 内文件；目录/搜索用 `D:\harness\.tmp\asar.cjs`（`ELECTRON_RUN_AS_NODE=1` + `DeepSeek Harness.exe`）；活体契约用 `cordis_inspect`（只读）。
- 路径简写（下文 `$R`）：`C:\Users\a\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\`
- 文档简写：`$DOCS` = `$R\dsh\docs`
- **未验证项**在每节末尾单列，不做推断。

---

## 0. 安装与 Profile 事实（已实测）

| 事实 | 证据 |
|---|---|
| CLI 版本 0.3.0-rc.4 | `$R\dsh\package.json:4` `"version": "0.3.0-rc.4"` |
| CLI 入口 `lib/bin.js` | `$R\dsh\package.json:14-16` `"bin": { "dsh": "lib/bin.js" }` |
| Node 引擎要求 | `$R\dsh\package.json:194-196` `"engines": { "node": "^24.22.3 || >=26.13.1" }` |
| Profile 目录结构 | `C:\Users\a\.dsh\profiles\desktop\` 含 `cordis.yml`、`cordis.patch.yml`、`package.json`、`pnpm-workspace.yaml`（`node_modules` 为空） |
| Profile 的 bundle 层 | `C:\Users\a\.dsh\profiles\desktop\package.json:5-13`：`dsh.profile.bundles = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@deepseek-ai/dsh-desktop-host"]` |
| 用户 patch 层 | `C:\Users\a\.dsh\profiles\desktop\cordis.patch.yml`（70 行；含 `llm-pi-ai`、`agent-default-model`（provider `huoshan` / model `MiniMax-M4`）、`permission`（`defaultPreset: danger-full-access`）） |
| 根配置 | `cordis.yml` 恒为空数组 `[]`（由 `dsh/src/profile-boot.ts:80-84` `PROFILE_ROOT_CONFIG` 每次启动重写） |

---

## 1. Host 插件写法（纯 JS / ESM）

### 1.1 导出形式

官方 dsh-doc skill 的 `references/host-plugin.md:60-67`（`$R\dsh-agent-preset\skills\dsh-doc\references\host-plugin.md`）：

```md
`index.js` exports one of these forms; do not mix them:

- `export function apply(ctx, config) {}` with optional `export const inject = ['tools']` and `export const Config`.
- A service class as the default export.

Register every resource inside `apply` with `ctx.effect` or `ctx.on` and return its cleanup.
```

Cordis 三种形态（`$DOCS\cordis-tutorial\01-first-plugin.md:53-77`）：

```ts
// 1. Function plugin
export function apply(ctx: Context) {}
// 2. Object plugin
export const objectPlugin = { name: 'object-plugin', apply(ctx: Context) {} }
// 3. Class plugin: a Service subclass
export class MyService extends Service {
  constructor(ctx: Context) { super(ctx, 'myTutorialService') }
}
```

官方最小纯 JS 范例（skill 模板 `$R\dsh-agent-preset\skills\dsh-doc\templates\decoration\index.js:1-2`）：

```js
/** Host half of the decoration bundle; the Client module owns the rendering. */
export function apply() {}
```

对应的 `package.json`（同目录 `package.json:1-21`）与 `cordis.patch.yml:1-3`：

```json
{
  "name": "@local/my-decoration",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./index.js", "./client": "./client.js", "./locale/*.json": "./locale/*.json", "./icon": "./icon.svg" },
  "files": ["index.js", "client.js", "cordis.patch.yml", "locale/*.json", "docs", "icon.svg"],
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" }, "client": { "platform": "web", "immediately": true, "inject": ["@deepseek-ai/dsh-client-ui-conversation"] } }
}
```

```yaml
- insert:
    - id: my-decoration
      name: '@local/my-decoration'
```

完整带 Config/inject 的官方 TS 范例（纯 JS 去掉类型即可）：`$R\dsh-skill-filesystem\src\index.ts:76-77, 107-120, 161-174`

```ts
export const name = 'skill-filesystem'
export const inject = ['skills']

export const Config: Schema<Config> = z.object({
  providerName: z.string().min(1).default('filesystem'),
  includeDefaultRoots: z.boolean().default(true),
  dshHome: z.string(),
  agentsHome: z.string(),
  customSkillDirs: z.array(z.string()).default([]),
  watch: z.boolean().default(true),
  watchUsePolling: z.boolean().default(false),
  watchStabilityThresholdMs: z.number().default(DEFAULT_WATCH_STABILITY_THRESHOLD_MS),
  watchPollIntervalMs: z.number().default(DEFAULT_WATCH_POLL_INTERVAL_MS),
  watchMaxProjects: z.number().default(DEFAULT_WATCH_MAX_PROJECTS),
  watchFollowSymlinks: z.boolean().default(true),
  bundledSkillDir: z.string(),
})

export function apply(ctx: Context, config: Config = {}): void {
  let provider!: FileSystemSkillProvider
  ctx.skills.registerProvider((control) => {
    provider = new FileSystemSkillProvider(ctx, control, config)
    return provider
  })
  ctx.effect(function* () {
    yield async () => { await provider.dispose() }
  }, 'skill-filesystem watcher')
  ctx.on('fs/observed', (target, _observation, actor) => {
    if (mutationToolName(actor) === undefined) return
    provider.observeHostMutation(target.displayPath)
  })
}
```

（`import z from '@deepseek-ai/schemastery'` 见同文件 `:28`。）

### 1.2 Config 用什么 schema 库

- **Schemastery**（`@deepseek-ai/schemastery`）。`$DOCS\cordis-tutorial\05-config.md:34`：
  > "This repo uses [Schemastery](https://github.com/shigma/schemastery) for schemas; Cordis itself accepts any [Standard Schema](https://standardschema.dev/) validator, so a plain object exported as `Config` will not work."
- `Config` 必须是 Standard Schema 校验器；`apply` 收到的 config 已补全默认值并校验（`:51`）。
- TS 范例：`$R\dsh-tool-todo\src\index.ts:68-83`（`z.object({ allowParallelInProgress: z.boolean().required(), reminder: z.object({...}).default({}) })`）。

### 1.3 `ctx.effect` / `ctx.on`

- `$DOCS\cordis-tutorial\02-lifecycle-and-effects.md:18-27`：

```ts
function heartbeat(ctx: Context) {
  console.log('heartbeat plugin loading')
  ctx.effect(() => {
    const timer = setInterval(() => console.log('tick'), 200)
    return () => {
      clearInterval(timer)
      console.log('heartbeat cleaned up')
    }
  })
}
```

- 签名（`$DOCS\cordis-api\fiber.md:24-25`）：`effect(execute: () => SyncEffect, label?: string): Disposable<Promise<void>>` / `effect(execute: () => Effect, label?: string): AsyncDisposable<Promise<void>>`。
- 已是 effect 的内建注册（`02-lifecycle-and-effects.md:86-92`）：`ctx.on(event, listener)`、`ctx.plugin(child)`、Service 注册、`ctx.tools.register(...)`（"also attach their returned disposers to the calling plugin, so they unwind automatically"）。
- 清理顺序（`:94`）：disposer 逆序启动；多个 **async** disposer 并发执行；需要顺序时放在同一个 disposer 里 await。

### 1.4 `engines.dsh`

`$R\dsh-app-boot\src\plugin-compatibility.ts:51-74`：

```ts
function satisfies(runtimeVersion: string, range: string): boolean {
  return range.trim() !== '' && semver.satisfies(runtimeVersion, range, { includePrerelease: true })
}

function unmetRequirements(fields: Record<string, unknown>, runtimeVersion: string): Record<string, string> {
  const engines = Object.hasOwn(fields, 'engines') ? objectOf(fields.engines, 'Plugin manifest engines') : {}
  if (Object.hasOwn(engines, 'dsh')) {
    const range = engines.dsh
    if (typeof range !== 'string') throw new Error('Plugin manifest engines.dsh must be a string')
    return satisfies(runtimeVersion, range) ? {} : { 'engines.dsh': range }
  }
  if (!Object.hasOwn(fields, 'peerDependencies')) return {}
  const dependencies = objectOf(fields.peerDependencies, 'Plugin manifest peerDependencies')
  const unmet: Record<string, string> = {}
  for (const [name, range] of Object.entries(dependencies)) {
    if (typeof range !== 'string') { throw new Error(...) }
    if (name !== '@deepseek-ai/dsh' && !name.startsWith('@deepseek-ai/dsh-')) continue
    const requirement = ['workspace:^', 'workspace:~', 'workspace:*'].includes(range) ? runtimeVersion : range
    if (!satisfies(runtimeVersion, requirement)) unmet[name] = range
  }
  return unmet
}
```

- 有 `engines.dsh` 时只看它（peerDependencies 被忽略）；没有时每个 `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` peer 范围必须匹配；两者都没有则任意版本可加载。
- 对当前 `0.3.0-rc.4`：必须带预发布后缀，例如 `"engines": { "dsh": "^0.3.0-rc.4" }`（`^0.3.0` 会拒绝 rc）。skill 文档 `$R\dsh-agent-preset\skills\dsh-doc\references\dsh-version.md:5-11` 同样说明。

### 1.5 纯 JS 插件能否 `import '@deepseek-ai/*'`（模块解析）

- `$R\dsh-app-boot\src\profile.ts:341-345`：

```ts
/** Return dependency names that may be imported by a loader-visible plugin. */
function profileDependencyNames(manifest: ProfileManifest): string[] {
  return [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {})]
}
```

- `:347-399` `collectInstallationScopePackages()`：从安装锚点（`dsh/package.json`）出发对 `dependencies + peerDependencies + optionalDependencies` 做 BFS，收集"installation scope"包表；注释 `:374-376`："Peer dependencies participate: Service Definition packages ... are peers of their implementations ... yet out-of-tree plugins import them directly."
- `:210-219`：`nodeLinker: hoisted` + "missing peers (cordis and friends) use the runtime resolution, so every plugin shares the installation's single cordis instance"。
- `$R\dsh-app-boot\src\profile-resolution\resolver.ts:1`：`/** In-memory profile package routing for Node's default ESM and CommonJS loaders. */`；`:85-92` 定义 `profile` / `linked` 拦截层。
- 因此安装范围内的包可被 profile 插件用裸名 import。已确认在范围内（`dsh-base/package.json` 的 `dependencies`）：`@deepseek-ai/dsh-tools`、`dsh-llm`、`dsh-agent`、`dsh-skill`、`dsh-system-prompt`、`dsh-subagent`、`dsh-user-approval`、`dsh-storage`、`dsh-storage-domain`、`dsh-config-editor`、`dsh-settings`、`dsh-typert-loader`、`dsh-typert-registry`、`dsh-web` 等；`@deepseek-ai/cordis` 是 `dsh-base` 的 peer；`@deepseek-ai/schemastery` 是 `dsh/package.json:97` 的直接依赖。

**未验证**：未在活体中实际 import 验证（未安装任何插件，遵守只读约束）。

---

## 2. 工具注册（`ctx.tools.register`）

### 2.1 `ToolDefinition` 完整字段（源码）

`$R\dsh-tools\src\contracts.ts:56-173`（节选，注释为原文）：

```ts
/** A registered tool: its schema plus the execution function. */
export interface ToolDefinition extends ToolSchema {
  /** Mandatory canonical output declaration. */
  readonly output: ToolOutputDefinition
  execute(args: unknown, exec: ToolRunContext): Promise<unknown>
  projectContent?(exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>): ContentBlock[] | undefined
  finalizeContent?(exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>): ContentBlock[] | undefined
  timeoutMs?: number
  readonly guidance?: ToolGuidance
  readonly host?: ToolHostMode
  readonly origin?: ToolDefinition
  resolveHost?(args: unknown, exec: Readonly<ToolExecutionInput>): ToolHostTarget | undefined
  isConcurrencySafe?(args: unknown): boolean
  presentCall?(args: unknown): ToolCallView | undefined
  presentResult?(args: unknown, result: ToolResult): ToolResultView | undefined
}
```

`ToolSchema`（`$R\dsh-llm\src\types.ts:517-528`）：

```ts
export interface ToolSchema {
  /** Requests deferred loading of the tool definition into model context ... Uses Anthropic's defer_loading terminology. */
  deferLoading?: true
  name: string
  description: string
  /** JSON Schema object for the arguments. */
  parameters: Record<string, unknown>
}
```

`ToolOutputDefinition`（`contracts.ts:19-26`）：

```ts
export interface ToolOutputDefinition {
  readonly schema: JsonSchemaNode
  render(args: unknown, value: JsonValue): ContentBlock[]
  presentationMeta?(args: unknown, value: JsonValue): JsonValue
}
```

`ToolRunContext` / `ToolExecution`（`contracts.ts:249-367`）——`exec` 的字段：

```ts
export interface ToolExecutionInput {
  readonly callId: ToolCallId
  readonly rootCallId?: ToolCallId
  readonly name: string
  readonly schema?: ToolSchema
  readonly arguments: unknown
  readonly agent?: Agent
  readonly toolStep?: ToolStep
  readonly parent?: ToolCallParent
  readonly signal: AbortSignal
}
export interface ToolExecution extends ToolExecutionInput {
  readonly rootCallId: ToolCallId
  readonly token: ToolExecutionToken
  readonly definition?: ToolDefinition
  readonly host?: ToolHostTarget
}
export interface ToolRunContext extends ToolExecution {
  deferContext(context: UserMessage): void
  concludeTurn(): void
}
```

`ToolGuidance`（`contracts.ts:38-54`）：

```ts
export interface ToolGuidance {
  readonly section?: string            // default `tool:<name>`
  readonly order: PromptSectionOrderName
  readonly text: string | ((available: readonly string[]) => string)
  readonly retirement?: string
}
```

其他要点（注释原文）：
- `timeoutMs`（`:93-100`）："Cooperative tool-call timeout budget in milliseconds. Omit for no deadline. Enforced by `@deepseek-ai/dsh-tool-call-timeout-policy` ... it is NEVER sent to the model ... Declaring it asserts this tool forwards `exec.signal`".
- `host`（`:108-122`）：`'bound' | 'explicit' | 'independent'`（`:190`）；省略=仅本地主机。
- `presentCall`/`presentResult`（`:155-172`）：必须是**纯函数**（UI 会在流式与日志回放时调用）；返回 `ToolCallView` / `ToolResultView`（`generic` / `terminal` / `diff` / `search` / `read` / `web` 卡片）。
- `isConcurrencySafe`（`:141-154`）：仅返回 `true` 才允许并行。

### 2.2 `output.schema` / `parameters` 的 JSON Schema 形态

`$R\dsh-tools\src\json-schema.ts:1-52`（强制子集）：

```ts
/**
 * Enforced JSON Schema subset shared by tool outputs ... The subset accepts any JSON root, an
 * annotation-only schema for unconstrained JSON, one scalar `type`, object
 * `properties`/`required`/boolean `additionalProperties`, array `items`,
 * type-correct scalar `enum`/`const`, and exact-one `oneOf`.
 * Unsupported or misplaced keywords reject rather than being accepted without enforcement.
 */
export interface JsonSchemaNode {
  type?: JsonSchemaType                 // 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null'
  oneOf?: JsonSchemaNode[]
  properties?: Record<string, JsonSchemaNode>
  required?: string[]
  additionalProperties?: boolean
  items?: JsonSchemaNode
  enum?: JsonSchemaScalar[]
  const?: JsonSchemaScalar
  description?: string; title?: string; default?: JsonValue; examples?: JsonValue
}
```

注册时的校验（`$R\dsh-tools\src\entries.ts:40-58`）：

```ts
export function assertToolDefinition(definition: ToolDefinition): void {
  const name = definition.name
  const output = (definition as Partial<ToolDefinition>).output
  if (output === undefined || typeof output !== 'object'
    || typeof output.render !== 'function'
    || (output.presentationMeta !== undefined && typeof output.presentationMeta !== 'function')) {
    throw new TypeError(`tool "${name}" must declare output { schema, render, presentationMeta? }`)
  }
  assertSupportedJsonSchema(output.schema)
  const timeoutMs = definition.timeoutMs
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw new TypeError(`tool "${name}" timeoutMs must be a positive finite number`)
  }
  if (name === RUN_CODE_NAME) { throw new Error(`tool name "${RUN_CODE_NAME}" is reserved ...`) }
}
```

**注意（纯 JS 插件的关键点）**：管线只校验 **output**，不校验 **入参**。`contracts.ts:259`："Losslessly JSON-serializable parsed arguments (tools validate their own schema)"；`$R\dsh-tools\src\pipeline.ts:673` 只对 `tool.output.schema` 调 `validateJsonSchemaValue`。所以裸 `ToolDefinition` 必须自己校验入参，或使用 `defineTool`（`$R\dsh-tools\src\schema.ts:559-638`，其 `execute` 包装 `:604-608` 会先 `validate(args)` 再调用户 `execute`）。

`defineTool` 的入参 spec（作者友好，不是裸 JSON Schema）：`schema.ts:450-459` 把"隐式开放参数对象"编译成 `{ type:'object', properties, required }`；属性上用 `required: true`（如 `$R\dsh-tool-todo\src\index.ts:177-196`）；object 节点必须显式给 `additionalProperties: true|false`（`schema.ts:366-373`）；`type: 'json'` 表示任意 JSON（`:362-365`）。

### 2.3 `ctx.tools.register` 实现

`$R\dsh-tools\src\index.ts:168-198`：

```ts
register(tool: ToolDefinition): () => void {
  assertToolDefinition(tool)
  this.read(() => {
    const offered = findToolCandidate(undefined, this.ownLayer()?.includes.values() ?? [], tool.name, undefined)
    if (offered !== undefined) resolveToolCandidate(tool.name, mergeToolCandidate(offered, tool))
  })
  const guidance = tool.guidance
  if (guidance === undefined) {
    return this.layers.effect(this.ctx, layer => layer.tools.insert(tool.name, tool), { label: 'tools.register()' })
  }
  const section = guidance.section ?? `tool:${tool.name}`
  return this.ctx.effect(function* (this: ToolsService) {
    yield this.layers.effect(this.ctx, layer => layer.tools.insert(tool.name, tool), { label: 'tools.register()' })
    const tools = this.guidanceTools.get(section) ?? []
    this.guidanceTools.set(section, tools)
    tools.push(tool)
    yield () => { tools.splice(tools.indexOf(tool), 1); if (tools.length === 0) this.guidanceTools.delete(section) }
    yield this.ctx.systemPrompt.section({
      name: section,
      order: this.ctx.systemPrompt.getSectionOrder(guidance.order),
      interpolate: false,
      ...guidance.retirement === undefined ? {} : { retirement: guidance.retirement },
      text: context => this.guidanceText(tools, guidance, context),
    })
  }.bind(this), 'tools.register()')
}
```

活体契约（`cordis_inspect` Service `tools`，与源码一致）：`register(tool)` 返回"the exact disposer that unregisters the tool and its guidance"；`restrict(filter: ToolRestriction)`（`:273`）、`guard(guard: ToolGuard)`（`:583`）、`include`、`get/getAll(scope?)`、`setRoot`、`execute(input)`、`checkGuards`。

### 2.4 官方工具完整实现摘录

`$R\dsh-tool-todo\src\index.ts:173-250`（`defineTool` 形式）：

```ts
ctx.tools.register(defineTool({
  name: TODO_WRITE_TOOL_NAME,
  host: 'independent',
  description: describe(allowParallel),
  parameters: {
    todos: {
      type: 'array',
      required: true,
      description: 'The COMPLETE task list, replacing any previous list.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          content: { type: 'string', required: true, description: 'What the task is — a short imperative line.' },
          status: {
            type: 'string',
            required: true,
            enum: [...STATUSES],
            description: 'pending (not started) | in_progress (now) | completed (done).',
          },
        },
      },
    },
  },
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        todos: { type: 'array', required: true, items: { type: 'object', additionalProperties: false,
          properties: { content: { type: 'string', required: true }, status: { type: 'string', required: true, enum: [...STATUSES] } } } },
        counts: { type: 'object', additionalProperties: false, required: true, properties: {
          pending: { type: 'integer', required: true }, inProgress: { type: 'integer', required: true }, completed: { type: 'integer', required: true } } },
      },
    },
    render: (_args, value) => [{
      type: 'text',
      text: `Updated todo list: ${value.counts.pending} pending, ${value.counts.inProgress} in progress, ${value.counts.completed} completed.`,
    }],
  },
  execute(args, exec) {
    const todos = toTodoList(args.todos, allowParallel)
    if (!exec.agent) {
      throw new ToolContextUnavailableError('todo_write requires an owning agent session')
    }
    exec.agent.session.append('todo/write', { todos })
    const count = (status: TodoItem['status']): number => todos.filter(t => t.status === status).length
    return Promise.resolve({
      todos: todos.map(todo => ({ content: todo.content, status: todo.status })),
      counts: { pending: count('pending'), inProgress: count('in_progress'), completed: count('completed') },
    })
  },
  presentCall: args => ({ card: 'generic', title: 'Update todo list', kind: 'other', rawInput: args.todos }),
}))
```

另一个更短的官方范例：`$R\dsh-tool-ask-user\src\index.ts:39-120`（`output.render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]`，`execute` 中用 `exec.signal` 与 `exec.agent`）。

### 2.5 只对特定 Agent / 会话可用

- `ctx.tools.restrict(filter)`（`$R\dsh-tools\src\index.ts:273`）：`{ allow?: string[], deny?: string[] }`（`contracts.ts:502-507`）；"Restrictions intersect and do not affect the restricting scope's own contributions"；`allow` 名必须是继承可见的名字，`deny` 接受任意名；未作用域化的 context 调用会抛错。
- `ctx.tools.guard(guard)`（`:583`）：同步、单调拒绝；"a guard is synchronous, so a decision that must await something ... returns `ask` from `tools/pre-execute`"。
- 按 Agent 注册：在 `agent/created` 监听里用 `agent.ctx`。事件签名（`$R\dsh-agent\src\runtime-types.ts:291`）：

```ts
'agent/created'(this: Scoped<Agent>, payload: { agent: Agent; source: SessionStartSource; signal?: AbortSignal }): undefined | Promise<undefined>
```

官方用法示例：`$R\dsh-file-reference-local\src\index.ts:85` `ctx.on('agent/created', async ({ agent }) => { await installPrompt(agent) })`。
- skill `practices.md:19`："Register per-agent behavior on `agent.ctx` ... Wrap it in one `agent.ctx.effect()` and also keep that disposer, keyed by agent, in your plugin's own effect; unloading the plugin does not dispose `agent.ctx` registrations by itself."

---

## 3. 系统提示（`ctx.systemPrompt`）

### 3.1 `section()` 实现

`$R\dsh-system-prompt\src\index.ts:550-578`：

```ts
section(section: PromptSection): () => void {
  if (!Number.isFinite(section.order)) {
    throw new TypeError(`prompt section "${section.name}" order must be a finite number`)
  }
  if (section.retirement?.trim().length === 0) {
    throw new TypeError(`retirement for prompt section "${section.name}" requires nonempty literal text`)
  }
  const registration: SectionRegistration = { definition: section }
  const retirementOrder = this.retirementOrder
  return this.layers.effect(this.ctx, (layer) => {
    const registrations = layer.sections.get(section.name) ?? []
    layer.sections.set(section.name, registrations)
    registrations.push(registration)
    return () => {
      registration.disposedAt = retirementOrder.next++
      registrations.splice(registrations.indexOf(registration), 1)
      if (registrations.length === 0) layer.sections.delete(section.name)
    }
  }, { label: 'systemPrompt.section()' })
}

getSectionOrder(name: PromptSectionOrderName): number {
  return SECTION_ORDERS[name]
}
```

`PromptSection`（活体契约 `cordis_inspect` Service `systemPrompt`）：

```ts
export interface PromptSection {
    readonly name: string;
    readonly order: number;
    readonly text: string | ((context: AssembleContext) => string);
    readonly interpolate?: boolean;
    readonly complete?: boolean;
    readonly replacement?: string;
    readonly retirement?: string;
}
export interface AssembleContext {
    session?: Session;
    scope?: ScopeKey;
    signal?: AbortSignal;
}
```

→ **`text` 可以是函数**，参数是 `AssembleContext`（`session` / `scope` / `signal`）。`order` 必须是有限数字（不必来自 `SECTION_ORDERS`，但用 `getSectionOrder(name)` 取中央分配的位置更稳妥）。同名 section："the nearest scope wins, then the latest registration within that scope"。

### 3.2 `SECTION_ORDERS` 合法 name 全表

`$R\dsh-system-prompt\src\index.ts:192-232`：

```ts
const SECTION_ORDERS = {
  HARNESS_IDENTITY: -1000,
  DEPLOYMENT_PERSONA_PREFIX: 0,
  PLAN_POLICY: 500,
  TEAM_POLICY: 600,
  PTC_ONLY: 800,
  FILE_REFERENCE: 900,
  TOOL_BASH: 1000,
  TOOL_PWSH: 1010,
  TOOL_READ: 1100,
  TOOL_WRITE: 1200,
  TOOL_EDIT: 1300,
  TOOL_APPLY_PATCH: 1350,
  TOOL_GLOB: 1400,
  TOOL_GREP: 1500,
  TOOL_JOBS: 1600,
  TOOL_PTY: 1700,
  TOOL_PTY_PANEL: 1710,
  TOOL_WEB_SEARCH: 2000,
  TOOL_WEB_FETCH: 2100,
  TOOL_LSP: 2200,
  TOOL_SESSION_QUERY: 2300,
  TOOL_GOAL: 2400,
  TOOL_SCHEDULE: 2500,
  TOOL_WORKFLOW: 2600,
  TOOL_RALPH: 2700,
  TOOL_SUBAGENT: 2800,
  TOOL_REPORT: 2900,
  TOOL_COMPUTER_USE: 3000,
  MCP_SERVERS: 3100,
  TOOLS_SDK: 5000,
  DELIVERABLE_FILE_REFERENCES: 9000,
  STRUCTURED_OUTPUT: 9900,
  // Local paths and endpoints follow reusable instructions.
  HARNESS_SOURCE: 10000,
  WEB_SURFACE: 10100,
  DEPLOYMENT_PERSONA_SUFFIX: 10200,
} as const

/** Name of a centrally allocated prompt-section position. */
export type PromptSectionOrderName = keyof typeof SECTION_ORDERS
```

另有 `CONTEXT_ORDERS`（`:234-246`，用于 `ctx.systemPrompt.context()`）：`WORKING_DIRECTORY:100, SANDBOX_POLICY:110, APPROVAL_POLICY:115, SUBAGENT_DELEGATION:120, HARNESS_SOURCE:200, WEB_SURFACE:210, PLUGIN_CLIS:220`。

其他方法：`context(context: PromptContext)`（`:595`，`text: string | ((ctx: AssembleContext) => string)`）、`suppressRuntimeContext()`（`:612`）、`tools(provider)`（`:627`）、`variable(name, provider)`（`:643`）、`refreshContext`（`:664`）、`assemble(context)`。

### 3.3 只对某个 Agent 注入

- section/context 都注册在"调用 context 的 scope"，"Scoped entries shadow global entries with the same name"。因此在 `agent/created` 里用 `agent.ctx.systemPrompt.section({...})` 即只对该 Agent 生效（并在 Agent dispose 时卸载）。
- 另有 `agent.inject()`（skill `practices.md:18`："Add per-agent context with `agent.inject()`; it is logged as `agent/inbox/spliced` at call time and enters the next admitted step."）。**未在源码中复核 `agent.inject` 签名**。

### 3.4 `tool.guidance` 与 `systemPrompt.section` 的关系

- `ctx.tools.register()` 在同一 effect 里把 `tool.guidance` 注册为 system prompt section：section 名默认 `tool:<name>`，`order = ctx.systemPrompt.getSectionOrder(guidance.order)`，`interpolate: false`，`text` 在渲染时按"观看 scope 实际能解析到的工具名"过滤（`$R\dsh-tools\src\index.ts:179-197`、`:208-212`）：

```ts
private guidanceText(tools: readonly ToolDefinition[], guidance: ToolGuidance, context: AssembleContext): string {
  const available = new Set(tools.filter(tool => this.registered(tool.name, context.scope) === tool).map(tool => tool.name))
  if (available.size === 0) return ''
  return typeof guidance.text === 'string' ? guidance.text : guidance.text([...available].sort())
}
```

- `contracts.ts:28-37` 明确："adding guidance is discouraged, and a new tool puts what the model needs into its description and parameter descriptions"；`guidance` 保留是"existing system prompt guidance that ... shows only while the viewing scope's registrations resolve this definition; not for new tools"（`:101-107`）。→ **新插件应把说明写进 `description` / 参数 `description`，而不是 `guidance`。**

---

## 4. Skill 加载（`dsh-skill-filesystem`）

### 4.1 Config 字段（源码）

`$R\dsh-skill-filesystem\src\index.ts:80-120`：

```ts
export interface Config {
  providerName?: string            // Unique provider name. Defaults to `filesystem`.
  includeDefaultRoots?: boolean    // Whether project and user roots are included around custom roots.
  dshHome?: string                 // Defaults to `$DSH_HOME` or `~/.dsh`.
  agentsHome?: string              // Defaults to `$DSH_AGENTS_HOME` or `~/.agents`.
  customSkillDirs?: string[]       // Additional skill roots scanned after project roots and before user roots.
  watch?: boolean                  // Whether host-local skill roots are watched for catalog changes.
  watchUsePolling?: boolean
  watchStabilityThresholdMs?: number
  watchPollIntervalMs?: number
  watchMaxProjects?: number
  watchFollowSymlinks?: boolean
  bundledSkillDir?: string         // defaults to `$DSH_BUNDLED_SKILL_DIR` when default roots are included
}

export const Config: Schema<Config> = z.object({
  providerName: z.string().min(1).default('filesystem'),
  includeDefaultRoots: z.boolean().default(true),
  dshHome: z.string(),
  agentsHome: z.string(),
  customSkillDirs: z.array(z.string()).default([]),
  watch: z.boolean().default(true),
  watchUsePolling: z.boolean().default(false),
  watchStabilityThresholdMs: z.number().default(DEFAULT_WATCH_STABILITY_THRESHOLD_MS),   // 200
  watchPollIntervalMs: z.number().default(DEFAULT_WATCH_POLL_INTERVAL_MS),             // 100
  watchMaxProjects: z.number().default(DEFAULT_WATCH_MAX_PROJECTS),                    // 128
  watchFollowSymlinks: z.boolean().default(true),
  bundledSkillDir: z.string(),
})
```

- **没有"深度"字段**：发现固定一层（`chokidar.watch(..., { depth: 1, followSymlinks })` 见 `:616-631`；扫描逻辑 `discover.ts:230-239` 只看根目录直接子项）。README `Known Limitations`："Discovery is one level deep — only `<root>/<name>/SKILL.md` and `<root>/<name>.md` are recognized"。
- **没有"排除规则"字段**：唯一跳过是 `user-dsh` 根的 `.system` 子目录（`index.ts:382` `skipSystem: true`；`discover.ts:232`）。
- 符号链接：`watchFollowSymlinks`（默认 `true`）只影响 watcher；读取用 `realpath`（`index.ts:1036`）。

### 4.2 根目录与优先级

`$R\dsh-skill-filesystem\src\index.ts:59-71`：

```ts
const PROJECT_DSH_RANK = 100
const PROJECT_AGENTS_RANK = 200
const CUSTOM_RANK = 300
const USER_DSH_RANK = 400
const USER_AGENTS_RANK = 500
// BUNDLED_SKILL_RANK from dsh-skill (600)
```

`roots()`（`:363-390`）：

```ts
if (this.includeDefaultRoots && cwd !== undefined) {
  const resolved = await scanSkillRoots({ projectCwd: resolve(cwd), resolveOnly: true }, this.hostDiscoveryHost(false, signal))
  for (const root of resolved.roots) roots.push({ path: root.path, source: root.source, rank: SOURCE_RANKS[root.source], projectRoot: dirname(dirname(root.path)) })
}
roots.push(...this.customSkillDirs.map(path => ({ path, source: 'custom' as const, rank: CUSTOM_RANK })))
if (this.includeDefaultRoots) {
  roots.push(
    { path: join(this.dshHome, 'skills'), source: 'user-dsh', rank: USER_DSH_RANK, skipSystem: true },
    { path: join(this.agentsHome, 'skills'), source: 'user-agents', rank: USER_AGENTS_RANK },
  )
}
if (this.bundledSkillDir !== undefined) roots.push({ path: this.bundledSkillDir, source: 'bundled', rank: BUNDLED_SKILL_RANK, trustedHost: true })
```

项目根 = 最近的含 `.git` 的祖先，否则 cwd（`$R\dsh-skill-filesystem\src\discover.ts:168-187`）：

```ts
if (request.projectCwd !== undefined) {
  const start = host.path.resolve(host.cwd, request.projectCwd)
  let projectRoot = start
  let current = start
  while (true) {
    host.signal?.throwIfAborted()
    if (await hasGitMarker(current)) { projectRoot = current; break }
    const parent = host.path.dirname(current)
    if (parent === current) break
    current = parent
  }
  specs.push(
    { source: 'project-dsh', path: host.path.join(projectRoot, '.dsh', 'skills') },
    { source: 'project-agents', path: host.path.join(projectRoot, '.agents', 'skills') },
  )
}
```

### 4.3 目录 → `SkillCandidate` → `SkillDefinition`

- 扫描（`discover.ts:230-239`）：目录 → `<dir>/SKILL.md`；顶层 `.md` 文件 → 自身；`resolvedPath` 用 `files.processPath(target)`（`:270`）。
- frontmatter（`index.ts:1082-1108`）：首行必须是 `---`，到下一个 `---` 行之前为 YAML（`yaml` 包 `parse`），其后为正文；正文 `content: parsed.body.trim()`（`:1020`）。
- 解析（`index.ts:984-1022`）：

```ts
const name = stringField(parsed.data, 'name')
const description = stringField(parsed.data, 'description')
if (name === undefined || description === undefined) { ctx.logger.warn(`skill file ${path} ignored: frontmatter requires name and description`); return undefined }
if (!isSkillName(name)) { ctx.logger.warn(`skill file ${path} ignored: invalid skill name "${name}"`); return undefined }
let invocation
try { invocation = parseInvocationPolicy(parsed.data) } catch (error) { ctx.logger.warn(`skill file ${path} ignored: invalid invocation frontmatter: ...`); return undefined }
return {
  name, description,
  ...optionalString(parsed.data, 'whenToUse'),
  invocation,
  ...optionalMetadata(parsed.data),
  path: raw.path,
  content: parsed.body.trim(),
}
```

- 识别字段：`name`（kebab-case，`isSkillName`）、`description`（必填）、`whenToUse`（可选字符串）、`metadata`（可选对象）、`disable-model-invocation`、`user-invocable`（`:1120-1157`，严格布尔文法；旧键 `disableModelInvocation` / `modelInvocable` / `userInvocable` 直接报错）。**没有 `references` 字段解析**——`references/` 只是 skill 目录里的普通资源，通过 `resourceBase` 暴露。
- Candidate（`:933-958`）：

```ts
function buildSkillCandidate(parsed, locator, root, provider): SkillCandidate {
  return {
    name: parsed.name, description: parsed.description,
    ...parsed.whenToUse !== undefined ? { whenToUse: parsed.whenToUse } : {},
    invocation: parsed.invocation, provider, source: root.source, rank: root.rank,
    locator, resourceBase: directoryBase(locator), path: parsed.path,
    ...parsed.metadata !== undefined ? { metadata: parsed.metadata } : {},
  }
}
function directoryBase(locator: LocalLocator): SkillResourceBase {
  if (locator.host === undefined) return { kind: 'directory', path: locator.directory }
  return { kind: 'directory', path: locator.directory, host: locator.host }
}
```

- Definition：每次 `get()` **重新读文件**（`:270-287`），`content` 为当前正文，`resourceBase` = skill 目录（扁平文件则为根目录）。

### 4.4 provider 注册与 `ctx.skills` 契约

`index.ts:161-174`（见 §1.1）。活体契约（`cordis_inspect` Service `skills`）：

```ts
registerProvider(create: (control: SkillProviderControl) => SkillProvider): () => void
register(skill: SkillRegistration): () => void
async list(options: SkillViewOptions = {}): Promise<SkillSummary[]>
async snapshot(options: SkillViewOptions = {}): Promise<SkillCatalogSnapshot>
async get(name: string, options: SkillViewOptions = {}): Promise<SkillDefinition | undefined>

export interface SkillProviderControl { readonly signal: AbortSignal; readonly invalidate: () => void }
export interface SkillProvider {
    readonly name: string;
    readonly list: (options: SkillLookupOptions) => Promise<readonly SkillCandidate[] | SkillProviderObservation>;
    readonly get: (candidate: SkillCandidate, options: SkillLookupOptions) => Promise<SkillDefinition | undefined>;
}
export interface SkillLookupOptions { readonly cwd?: string | undefined; readonly host?: string | undefined; readonly signal?: AbortSignal | undefined }
export interface SkillViewOptions extends SkillLookupOptions { readonly scope?: ScopeKey | undefined }
export interface SkillCandidate extends SkillSummary { readonly rank: number; readonly locator: unknown; readonly metadata?: Readonly<Record<string, unknown>> }
export interface SkillDefinition extends SkillSummary { readonly content: string; readonly metadata?: Readonly<Record<string, unknown>> }
```

语义：`scope` 选观看 Agent 的层（global + preset 层链；近层同名直接胜出，rank 只在同一层内裁决）；`cwd` / `host` 选项目根；带 `host` 的查询不进缓存。`registerProvider` 在 `apply` 中同步调用；"remote initialization belongs in `list()`"；fiber 卸载时注销并失效缓存。

### 4.5 「当前 7 个 Skill 从哪里加载」——证据链

结论：**这 7 个 Skill 不是从 `D:\dsh-plugin` 直接加载的，而是从项目根 `D:\harness\.dsh\skills`（`project-dsh`，rank 100）加载的普通目录副本。** 没有任何配置指向 `D:\dsh-plugin`。

1. Profile 用户层 `C:\Users\a\.dsh\profiles\desktop\cordis.patch.yml`（全文 70 行）**没有** `skill-filesystem` 行，也没有 `customSkillDirs`。
2. 全安装树 grep `customSkillDirs` 只命中：`$R\dsh-skill-filesystem` 自身、`$R\dsh-web-app\presets\cordis.patch.yml:126-127`、`$R\dsh-sdk-preset\presets\*.yml`、文档。**没有任何地方出现 `D:\dsh-plugin`**（对 `dsh-desktop-host` grep `dsh-plugin` 仅命中 `dsh-plugin-manager`）。
3. 基础层：`$R\dsh-base\cordis.patch.yml:331-332`（无 config，即全部默认，`includeDefaultRoots: true`）：

```yaml
    - id: skill-filesystem
      name: '@deepseek-ai/dsh-skill-filesystem'
```

4. 本会话的 Agent preset（`cordis`）层：`$R\dsh-web-app\presets\cordis.patch.yml:4-10, 123-127`：

```yaml
- insert:
    - id: preset-cordis
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: cordis
        order: 5
        plugins:
          ...
          - id: skill-filesystem
            name: '@deepseek-ai/dsh-skill-filesystem'
            config:
              customSkillDirs:
                - !!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')
```

（这解释了 `dsh-doc` 等内置 skill 的来源：`$R\dsh-agent-preset\skills`，rank 300 `custom`；活体 `Config.listConfigs` 显示条目 `include:skill-filesystem` / `patchId: skill-filesystem`。）
5. 项目根判定：会话工作目录 `D:\harness`，`D:\harness\.git` 与 `D:\.git` 均不存在（实测 `Test-Path` 为 False）→ `projectRoot = D:\harness` → `project-dsh` 根 = `D:\harness\.dsh\skills`。
6. `D:\harness\.dsh\skills` 中恰好含这 7 个目录：`ascend-dump-analyzer, cluster-analysis, cluster-compare, cpu-host-performance, ibmc-analyzer, issue-analyzer, prof-compare`（另有 `chart-visualization, compare-analyzer, dsh-plugin-dev, gh-cli, theme-factory, vllm-ascend-tuning`），均为普通目录（非 junction）。其 `SKILL.md` 与 `D:\dsh-plugin\<name>\SKILL.md` 的 SHA-256 **逐一相同**（实测 7/7 `same=True`）。
7. `~/.agents/skills`（rank 500）存在但**不含**这 7 个（是 gamedev 等其他 skill）；`~/.dsh/skills` 不存在。

→ 因此：加载路径 = `skill-filesystem` 默认 `includeDefaultRoots: true` + cwd `D:\harness` → `D:\harness\.dsh\skills`。若要让插件直接读 `D:\dsh-plugin`，需在某个 patch 层加 `customSkillDirs: ['D:\\dsh-plugin']`（rank 300）或把目录 junction 到某个被扫描的根。

**未验证**：`D:\harness\.dsh\skills` 中 `references/`、`scripts/` 等子目录是否与 `D:\dsh-plugin` 完全一致（只比对了 `SKILL.md`）。

---

## 5. 配置持久化

### 5.1 `ctx.get('configEditor').edit(entry, change)`

`$R\dsh-config-editor\src\index.ts:131-141`：

```ts
/** Validate, persist, and reconcile a plugin's next config; ordinary fields keep normal lifecycle rules.
 * @param entry Current Loader entry, also used to detect replacement during the write.
 * @param change Derive a raw config from the current entry and its inherited layer.
 * @returns Fulfillment after Loader reconciliation completes.
 */
async edit(
  entry: Entry,
  change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  await this.replaceConfig(entry, change, true)
}
```

官方用法（skill `$R\dsh-agent-preset\skills\dsh-doc\references\configuration.md:5-12`）：

```js
const entry = ctx.fiber.entry
const editor = ctx.get('configEditor')
if (entry === undefined || editor === undefined) throw new Error('Configuration cannot be saved in this profile')
await editor.edit(entry, current => ({ ...current, field: value }))
```

同文件说明："`change` returns the row's complete config. The editor keeps the rest of the file, validates the candidate, serializes the write with other profile changes, and rejects values that a higher layer overrides." 以及"Plugin code never persists configuration by reading, filtering, and rewriting the active profile's `cordis.patch.yml`"。

活体契约还提供：`entries()`、`configuration()`、`editRow(entry, change)`（对未激活/失败的行也持久化）、`insert({id, name, config})`、`remove(entry)`。
第一方范例：`$R\dsh-agent-default-model\src\index.ts:83-95`（`editor.edit(entry, () => config)`）。

### 5.2 `Config` 中 `.volatile()`

`$DOCS\cordis-tutorial\05-config.md:70-95`：

```ts
export const Config = Schema.object({
  greeting: Schema.string().default('Hello').volatile(),
})

export function apply(ctx: Context, config: ReturnType<typeof Config>) {
  ctx.on('loader/volatile-update', () => {
    console.log(config.greeting.get())
  })
}
```

> "A change to that field updates its stable reference without remounting the plugin. Read it with `.get()` ... Keep the reference, or capture its value for one operation ... Do not retain that value for later operations."

- 普通字段改动会**重启插件**（`apply` 重新执行）；volatile 字段改动**原地更新**，通过 `config.field.get()` 读取（skill `configuration.md:12`）。
- 第一方范例：`$R\dsh-agent-default-model\src\index.ts:52-56`（`provider/model/reasoningEffort` 全部 `.volatile()`）、`$R\dsh-client-connection\src\index.ts:96`（`recovery: ConnectionRecoveryConfigSchema.default({}).volatile()`，读取处 `config?.recovery?.get()` `:111`）。
- **秘密**不要放配置，用 `ctx.credentials.modifyRecord()`（skill `configuration.md:12`）。**未复核 `dsh-credentials` 源码**。

### 5.3 `ctx.settings` 为插件生成设置表单

`$R\dsh-settings\src\index.ts:300-343`：

```ts
/** Read active plugin schemas and their live values.
 * @param options Redaction required for remote callers.
 * @returns Forms keyed by unique profile entry ids.
 */
describe(options?: SettingsDescribeOptions): SettingsDescriptor[] {
  const active = new Set<string>()
  const descriptors = this.ownerContext.configEditor.configuration().flatMap(({ entry, inherited, override }) => {
    const schema = this.schema(entry)
    if (schema === undefined || entry.fiber === undefined
      || entry.fiber.runtime === null || entry.fiber.state !== FiberState.ACTIVE) return []
    const form = volatileForm(schema)
    if (form === undefined) return []
    active.add(entry.id)
    ...
    this.revisions.set(entry.id, { raw, revision, ns: entry.options.id as SettingsNamespace, autoGenerate })
    ...
    return [{
      autoGenerate,
      ns: entry.options.id as SettingsNamespace, schema: form.toJSON(), revision, applies: 'live' as const,
      value: options?.redactSecrets ? redacted.value : value,
      base: ..., user: ...,
      ...options?.redactSecrets ? { secrets: redacted.secrets } : {},
    }]
  })
  ...
}
```

- **namespace = Profile 条目 id**（`entry.options.id as SettingsNamespace`），表单由插件 `Config` schema 自动投影（`autoGenerate`）。
- 写入：`update(ns, patch, expectedRevision?)`（`:350`）、`replace`（`:360`）、`mutate`（`:370`）；revision 由 `describe()` 返回。
- 关闭自动生成表单：`ctx.settings.configure({ auto: false }, ownerContext.fiber)`（`$R\dsh-agent-default-model\src\index.ts:61`）。
- **插件不需要写任何代码即可获得设置表单**：只要导出 `Config`（schemastery）且行处于 ACTIVE。

---

## 6. Client 调用 Host 的通道（Host 侧）

### 6.1 `ctx.webServer.register(route)`

`$R\dsh-host-webserver\src\index.ts:113-143`：

```ts
export type WebRouteKind = 'exact' | 'prefix'

/** One named route registration. */
export interface WebRoute {
  kind: WebRouteKind
  /** Absolute pathname, no trailing slash. */
  path: string
  /** Owns the full response lifecycle (may hold the response open, e.g. SSE). */
  handler: (req: IncomingMessage, res: ServerResponse, peer?: PeerScope) => void | Promise<void>
  /** Defaults to required. Anonymous handlers may receive no Peer. */
  auth?: WebAuthenticationRule
}

export type WebResource = (request: Request, peer?: PeerScope) => Promise<Response>

/** One named route answered by a resource instead of a handler. */
export interface WebResourceRoute {
  kind: WebRouteKind
  path: string
  /** Answers HTTP GET and HEAD requests and in-process reads. */
  resource: WebResource
  /** Defaults to required; in-process reads still enforce deny. */
  auth?: WebAuthenticationRule
}
```

`WebAuthPolicy = 'anonymous' | 'required' | 'deny'`（`:95`）；`WebAuthenticationRule = WebAuthPolicy | ((request: WebAuthRequest) => WebAuthPolicy)`（`:108`）。`register(route: WebRoute | WebResourceRoute): () => void`（`:520`）。

官方范例：`$R\dsh-client-modules\src\index.ts:731` `ctx.webServer.register({ kind: 'prefix', path: PLUGIN_ROUTE, auth: 'anonymous', resource: request => this.fetchBundle(request) })`；`$R\dsh-experimental-inspector\src\host\plugin.ts:207,226`；`$R\dsh-host-open-in-app\src\index.ts:170,187,226`。

### 6.2 `ctx.connection`：`rpc` / `fetch` / `createSharedFetchHandler('/api')`

`$R\dsh-client-connection\src\rpc.ts:203-257`：

```ts
export interface HostConnectionHandle {
  readonly rpc: HostConnectionRpc
  readonly fetch: HostConnectionFetch
  readonly browserPeer: PeerScope
  readonly allowsRemoteAuthorities: boolean
  createSharedFetchHandler(channel: '/api'): ConnectionFetchHandler
  admit(request: ConnectionTrustRequest): PeerAdmission
  createPeer(options: { readonly principal: Principal; readonly interactions?: 'answer' | 'none' }): PeerScope
}

export interface HostConnectionRpc {
  handle(channel: string, handler: ConnectionRpcHandler): () => Promise<void>
  intercept(channel: '/api', matches: ConnectionRpcEndpointMatcher, handler: ConnectionRpcHandler): () => Promise<void>
}
export interface HostConnectionFetch {
  register(route: ConnectionFetchRoute): () => Promise<void>
}
export type ConnectionRpcHandler = (endpoint: string, payload: unknown, signal: AbortSignal, peer: PeerScope) => Promise<ConnectionRpcHandlerResult>
export type ConnectionRpcHandlerResult =
  | { readonly ok: true; readonly value: unknown; readonly attachments?: readonly ConnectionRpcAttachment[] }
  | { readonly ok: false; readonly error: ConnectionRpcFailure }   // { code, message, details }
export interface ConnectionFetchRoute {
  readonly path: string                      // absolute path below `/api`
  readonly methods: readonly ConnectionFetchMethod[]   // 'GET' | 'HEAD' | 'POST'
  readonly requestBody: ConnectionRequestBodyMode      // 'buffered' | 'streaming'
  readonly fetch: (request: Request) => Promise<Response>
}
```

Host 实现（`$R\dsh-client-connection\src\rpc-host.ts`）：
- `get rpc()`（`:99-106`）、`get fetch()`（`:109-114`）——注册归属读取该 service 的 context。
- `rpc.handle(channel, handler)`（`:189-210`）：注册一条 `WebRoute { kind:'prefix', path: channel, auth:'required' }`，用 `bridge()` 桥接 node:http → Fetch；`assertChannel`（`:328-332`）要求 `^\/[A-Za-z0-9._~-]+$` 且**不能是 `/api`**。
- `rpc.intercept('/api', matches, handler)`（`:212-234`）：在共享 `/api` 通道上认领 endpoint（只能 `/api`）。
- `createSharedFetchHandler('/api')`（`:143-168`）：精确 Fetch 路由优先（仅 `owner` principal，否则 403），否则走 interceptor，否则 404。
- 请求信封（`:237-282`）：`POST` + `content-type: application/json`，body `{ type:'client-request', rpcId, method, payload }`；`method` 必须等于 endpoint（路径 `channel/<endpoint>`）；handler 抛错 → HTTP 500。

Client 侧调用（`$R\dsh-client-connection\src\client\rpc.ts:31-67`）：`ctx.connection.rpc.call(channel, endpoint, payload, signal?)` → `POST` 到 `${channel}/${endpoint}`（去掉前导 `/` 的文档相对形式），返回 `ConnectionRpcResult<unknown>`（`{ok:true,value}` / `{ok:false,error}`）。Client `ConnectionHandle.rpc`（`src/client/index.ts:163-164`、`:290`）。

**纯 JS 插件的最小可行方案（不依赖 typert）**：

```js
// Host: index.js
export const inject = ['connection']
export function apply(ctx) {
  ctx.connection.rpc.handle('/insight', async (endpoint, payload, signal, peer) => {
    if (endpoint !== 'ping') return { ok: false, error: { code: 'insight/not-found', message: 'unknown endpoint', details: {} } }
    return { ok: true, value: { pong: payload } }
  })
}
// Client: client.js
const result = await ctx.connection.rpc.call('/insight', 'ping', { hello: 1 })
```

### 6.3 `@Remote` / typert 在纯 JS 中是否可用

- Typert 注册表契约（`$R\dsh-typert-registry\src\index.ts:14-23`）：`ctx.typert.register(contribution: TypertContribution)` 等。
- `TypertContribution`（`$R\dsh-typert-registry\src\types.ts:82-89`）：

```ts
export interface TypertContribution {
  readonly package: string
  readonly face: TypertFace            // 'host' | 'client'
  readonly schemas: readonly TypertSchemaFactory[]
  readonly model: TypertPackageModel
  /** Host invocation definitions, empty when the package exports no Remote methods. */
  readonly invocations: readonly InvocationDescriptor[]
}
```

- `InvocationDescriptor` 的完整形状见 `$DOCS\subsystems\typert.md:96-148`（`id, service, namespace, method, implementation?, mode?, invocation, scope?, parameters[{name, wire, source:'json'|'lookup', codec, ...}], uplink?, cancellation?, result, description?`）；codec 为 `{ mode: 'strict', typeSymbol, ... }` 或 `{ mode: 'src-json' }`（`:49-72`）。
- `@Remote` 装饰器是 TS 编译期/生成流水线的一部分：协议包"keeps strict reflection in the compiler: decorator initializers retain minimal markers in a versioned descriptor on the Service prototype"（`$R\dsh-typert-protocol\README.md:102`）；Host Gateway 支持"strict generated definitions or conservative SRC markers"（`$DOCS\subsystems\typert.md:658-661`）。
- **结论**：纯 JS 插件**没有**"等价于 `@Remote` 的显式简写 API"。理论上手工调用 `ctx.typert.register({ package, face:'host', schemas: [], model: {...}, invocations: [...] })` 并手写 `InvocationDescriptor` 是类型上可行的注册入口，但这套结构是为 typert 生成器产物设计的（含 Zod schema factory、`id` 全局唯一、endpoint 冲突校验等）。**未验证**任何纯 JS 手工 typert 注册的实例；官方与 skill 文档均未给出这种用法。**建议纯 JS 插件走 §6.2 的 `connection.rpc.handle` + `connection.rpc.call`（已由源码完整验证）。**
- 官方"一次操作、两个调用者"模式：skill `references/user-actions.md:5-11`（Host service 方法 → UI 通过 Client-callable Host entry point 调用 → agent tool 调用同一方法）。**未复核 `ctx.remote.commands.execute()` 的源码**。

---

## 7. CLI 与 Profile

### 7.1 `dsh` 全部子命令与参数（`lib/bin.js` → `src/bin.ts` → `src/args.ts`）

`$R\dsh\src\bin.ts:26-77` 只有 5 种 invocation mode：`profile`（启动）、`plugin`、`dump-config`、`dump-config-schema`、`exit`。

`$R\dsh\src\args.ts:162-195` 注册的 launcher 选项（实测 `dsh -h` 输出逐字一致）：

```
Usage: dsh [--profile] <name> [options] [app-args...]
       dsh plugin --profile <name> <pnpm-args...>

Options:
  -V, --version                  output the version number
  --profile <name>               the profile under $DSH_HOME/profiles to boot
  --from-default-profile <name>  replace a custom profile with a fresh copy of a
                                 shipped profile template
  --patch <path>                 extra patch-list overlay applied after the
                                 profile layer (repeatable)
  --dump-config                  print the composed profile tree and exit
  --dump-config-schema           print JSON Schema for profile entries and
                                 patches without mounting
  --dump-default-config          print the profile tree without its user layer
                                 or --patch overlays and exit
```

关键行为（源码）：

```ts
// args.ts:216-219 — `dsh <name>` 缩写为 `--profile <name>`（`plugin` 除外）
const expanded = first !== undefined && !first.startsWith('-') && first !== 'plugin'
  ? ['--profile', ...argv]
  : argv
```

```ts
// args.ts:93-97 — desktop profile 保留给 Electron 应用
function rejectElectronProfile(program: Command, profile: string): void {
  if (profile.toLowerCase() === 'desktop') {
    program.error('error: profile "desktop" is managed exclusively by the Electron application')
  }
}
```

```ts
// args.ts:197-213 — plugin 子命令：其余参数原样转发给 pnpm
if (first === 'plugin') {
  const plugin = program.command('plugin').description('manage a profile\'s plugins by forwarding the remaining arguments to pnpm in the profile directory')
  plugin
    .helpOption('-h, --help', 'show this help')
    .passThroughOptions()
    .requiredOption('--profile <name>', 'the profile whose plugins to manage (initialized on first use)', selectProfile)
    .allowUnknownOption()
    .argument('[args...]', 'pnpm arguments, forwarded verbatim (add <pkg>, remove <pkg>, why <pkg>, ...)')
    .action((args, options) => {
      if (options.profile === '') program.error('error: --profile needs a name')
      if (!manageDesktopProfile) rejectElectronProfile(plugin, options.profile)
      if (args.length === 0) program.error('error: plugin needs pnpm arguments to forward (e.g. add <package>)')
      resolved = { mode: 'plugin', profile: options.profile.toLowerCase() === 'desktop' ? 'desktop' : options.profile, args }
    })
}
```

**没有 `profile create`、`plugin install`、`plugin list` 子命令。** `--help` / `-h` 由被启动的 app 自己解析（`dsh --profile web -h` 打印 web app 的帮助；裸 `dsh -h` 打印 launcher 帮助，`args.ts:186-190`）。launcher 的 flag 必须写在最前："the first token this parser does not recognize starts the inner arguments"（`args.ts:6-11`）。

DSH 自有的 `plugin` 子命令（不是 pnpm 的）：`$R\dsh\src\plugin.ts:18-63`

```ts
async function versionCommand(profile: string, args: readonly string[]): Promise<number | undefined> {
  const [command, ...rest] = args
  if (command !== 'allow-version' && command !== 'revoke-version' && command !== 'version-exemptions') return undefined
  ...
  // usage: dsh plugin allow-version <package@version> --dsh-version <exact> --accept-risk
  //        dsh plugin revoke-version <package@version> --dsh-version <exact>
  //        dsh plugin version-exemptions
}
```

### 7.2 Profile 创建

- 目录解析：`$R\dsh-app-boot\src\profile.ts:195-202` `resolveProfileDir(name, home) = join(home, 'profiles', name)`（名字不能含 `/`、`\`、`.`、`..`、`node_modules`）。
- 初始化：`profile.ts:228-247`：

```ts
export function initProfile(dir: string, bundles: readonly string[]): void {
  mkdirSync(dir, { recursive: true })
  const manifestPath = join(dir, 'package.json')
  if (!existsSync(manifestPath)) {
    const manifest: ProfileManifest & { private: boolean } = {
      name: `dsh-profile-${basename(dir)}`,
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: [...bundles] } },
    }
    writeFileSync(manifestPath, JSON.stringify(manifest, undefined, 2) + '\n')
  }
  const patchPath = join(dir, PROFILE_PATCH_FILENAME)
  if (!existsSync(patchPath)) writeFileSync(patchPath, PROFILE_PATCH_TEMPLATE)
  const workspacePath = join(dir, 'pnpm-workspace.yaml')
  if (!existsSync(workspacePath)) writeFileSync(workspacePath, PROFILE_PNPM_WORKSPACE)
}
```

`pnpm-workspace.yaml` 内容（`profile.ts:214-219`）：`packages: [.]`、`nodeLinker: hoisted`、`autoInstallPeers: false`（"pnpm ≥10 reads its settings from pnpm-workspace.yaml"）。**需要**这个文件（out-of-tree 插件靠 hoisted linker）。`cordis.yml` 由启动器写空数组（`dsh/src/profile-boot.ts:80-84, 197`），不需要手工创建。

- 两种创建方式：
  1. **首次使用自动初始化**：`runPluginCommand`（`$R\dsh-plugin-manager\src\operations.ts:597-610`）在 `package.json` 不存在时 `initProfile(dir, PROFILE_TEMPLATES[profile]?.bundles ?? DEFAULT_PROFILE_BUNDLES)`。
  2. **`--from-default-profile`**：`dsh/src/profile-boot.ts:107-176` `initializeProfileFromDefault(name, fromDefaultProfile)`——"replace a custom profile with a fresh copy of one shipped profile template"，在 staging 目录组装后 rename 替换；目标名不能是 shipped profile 名。
- 可用模板（`$R\dsh-official-bundles\src\bundles.ts:9-30`）：`acp`、`web`、`headless`、`sdk`、`sdk-preset`、`sdk-minimal`、`cua-mcp`；无模板时 `DEFAULT_PROFILE_BUNDLES = ['@deepseek-ai/dsh-base']`。

### 7.3 用 CLI 把本地目录 bundle 安装到指定 Profile

**确切命令**（等价于 `pluginManager.installBundle` 的 CLI 路径）：

```
dsh plugin --profile <name> add <absolute-directory>
```

执行链：`dsh/src/plugin.ts:71-107` `runPlugin()` → `runPluginCommand()`（`operations.ts:597-610`）→ `runProfilePnpm(context, args, options)`（`operations.ts:305`）。`runProfilePnpm` 结束后 `reconcile()`（`operations.ts:96-128`）把新装且声明了 `dsh.bundle.patch` 的依赖**追加到 profile `package.json` 的 `dsh.profile.bundles`**（`:119-126`），并校验 `dsh.bundle.platforms`（`:113-117`）：

```ts
for (const name of dependencies) {
  if (beforeDeps.has(name)) continue
  const metadata = bundleManifest(name, dir, anchor)
  if (metadata?.dsh?.bundle === undefined) {
    options.onOutput?.(`dsh: warning: ${name} declares no dsh.bundle — installed as a plain dependency, not a profile layer\n`, 'stderr')
    continue
  }
  try { assertBundlePlatform(metadata.dsh.bundle.platforms, process.platform) } catch (error) { ... }
  for (const file of bundlePatchPaths(resolveBundleDir('dsh', name, anchor, dir), metadata.dsh.bundle)) loadOverlayPatches('dsh', file)
  if (!bundles.includes(name)) bundles.push(name)
}
```

**`installBundle(spec, options)` 对本地目录做了什么**（`$R\dsh-plugin-manager\src\index.ts:1033-1192`）：

- spec 校验：`parseInstallSpec`（`$R\dsh-plugin-manager\src\install-spec.ts:70-93`）——本地路径**必须是绝对路径**（`file:` / `link:` 前缀可省）；`.tgz`/`.tar.gz` 视为 tarball。
- 已安装 + HMR → `already-installed`（`index.ts:1060-1064`）。
- `approvedBuilds` → `approveBuilds(profile.dir, names)`（`:1065-1068`）。
- 核心是 **pnpm**：`this.runPnpm(['add', installSpec, ...saveExact, ...registryArguments(registry)], ...)`（`:1117-1120`），工作目录为 profile 目录（`types.ts:399` "The directory the run executes in: the profile directory."）。
- 失败/取消/装了非 bundle → 恢复 `package.json` 与 `pnpm-lock.yaml`（`:1040-1041`、`:1170-1174`）；失败时读取 `pendingBuilds`（`:1144-1151`）。
- 成功后：读 `bundleManifest`（必须有 `dsh.bundle`）→ `evaluatePluginCompatibility`（`engines.dsh`）→ `loadOverlayPatches` 加载 bundle patch → `selectBundle(name, true)`（写入 `dsh.profile.bundles`）→ `publishAndReload`。
- **link 还是复制**：官方说明——skill `host-plugin.md:38`："Local directory installation links the checkout instead, so check the files directly; `files` does not filter a linked directory."；`official-install-target.ts:57` 对官方 bundle 使用 `link:${directory}`；`dependencySpec`（`install-spec.ts:147-158`）处理 pnpm 记录的 `file:` / `link:` 值；`profile.ts:286-318` `linkedProfileRoots` 处理"profile `node_modules` 中指向 profiles 树之外的链接"。→ **本地目录安装 = 链接（symlink/junction），不复制。**
- **是否写 `cordis.patch.yml`**：不写 profile 的用户 patch；bundle 自己的 `cordis.patch.yml` 作为一层 bundle layer 被加载。
- **是否运行安装脚本**：由 pnpm 决定（pnpm ≥10 默认阻止未授权的构建脚本，`allowBuilds` / `pendingBuilds`，见 `build-approval.ts` 与 `plugin.ts:104-106`）；本地目录无依赖/无脚本时不会触发。

**桌面 Profile 的限制**：`dsh plugin --profile desktop …` 经 `lib/bin.js` 启动时被 `rejectElectronProfile` 拒绝（实测 `dsh --profile desktop --dump-config` → exit 1）；只有 Desktop 的"installed carrier"传 `manageDesktopProfile: true` 才允许（`bin.ts:16-19`）。若通过 carrier 调用，`plugin.ts:11-15` 还要求先打开一次 Desktop 初始化 profile 并完全退出。

---

## 8. Headless 运行

### 8.1 非交互运行方式

`$R\dsh-headless\src\startup.ts:53-75`（`--help` 文本原文）：

```ts
return new Command()
  .name('dsh --profile headless')
  .description('Answer one task and exit; the answer goes to stdout and diagnostics to stderr.')
  .helpOption('-h, --help', 'show this help')
  .option('--json', 'write newline-delimited run events to stdout instead of the final message')
  .option('--session-id <id>', 'adopt the persisted Session with this id; an unknown id is an error')
  .option('--permission-mode <preset>', 'select a configured permission preset for this task, including on resume')
  .addOption(new Option('--approval-policy <policy>', 'set approval behavior after selecting the permission preset')
    .choices([...APPROVAL_POLICIES]))
  .option('--add-dir <path>', 'allow an additional physical absolute directory under workspace-write (repeatable)',
    (value: string, previous?: string[]) => [...previous ?? [], value])
  .argument('[task...]', 'the task text; multiple words are joined by spaces, and `-` reads stdin')
  .addHelpText('after', `
Examples:
  dsh --profile headless "run the tests"          answer one task and exit
  echo "run the tests" | dsh --profile headless   read the task from stdin
  dsh --profile headless --json "run the tests"   emit machine-readable run events
  dsh --profile headless --session-id session-… "continue"   resume an existing Session
  dsh --profile headless --permission-mode workspace-write --add-dir /repo/.git "commit the fix"
                                                        grant shared Git metadata for this task
`)
```

- 退出码：`$R\dsh-headless\src\index.ts:428` `io.exit(outcome.reason?.kind === 'completed' ? 0 : 1)`；运行期错误 `index.ts:282-284`（写 JSON `error` 事件 / `io.exit(1)`）。README："Exit code 0 means the task completed; 1 means it aborted or errored."
- JSON 事件类型（`$R\dsh-headless\src\json-stream.ts`）：`session`（`:320`，含 `sessionId`、`cwd`）、`status`（`turn_start` / `step_start` / `step_end` / `turn_end`，`:262-291`）、`thinking`（`:275`）、`text`（`:276`）、`tool_call`（`:295`）、`tool_result`（`:307`）、`final`（`:327`，`{ sessionId, reason, text }`）、`error`（`startup.ts:109`、`index.ts:282`）。
- `--session-id` 需要 `agentPresets`、`sessionPersistence`、`sessionQuery`（`index.ts:185, 236, 242`）；`--permission-mode` 需要 `permissionPresets`（`:316`）；`--approval-policy` 需要 `approval`（`:320`）；`--add-dir` 需要 `sandbox-policy` 行包含 `ctx.headlessStartup.additionalWritableRoots`（`:326`）。
- headless profile 模板：`dsh-base` + `dsh-headless`（`dsh-official-bundles/src/bundles.ts:15-17`）；该 profile 默认禁用托管凭据，API key 走启动环境 → `<cwd>/.env` → `$DSH_HOME/.env`（`$R\dsh-headless\README.md` "Credentials" 节）。

### 8.2 在 Windows 上用 `DeepSeek Harness.exe` 运行 `lib/bin.js`

**可行，已实测**（只读命令）：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
$exe = 'C:\Users\a\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\DeepSeek Harness.exe'   # = $env:DSH_NODE_EXECUTABLE
$bin = 'C:\Users\a\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js'
# 实测：--version → 0.3.0-rc.4 (exit 0)；-h → launcher help (exit 0)；--profile desktop --dump-config → exit 1（被拒绝）
```

注意事项：
- Electron 是 GUI 子系统可执行文件，`&` 不会可靠等待；用 `Start-Process -Wait -PassThru -RedirectStandardOutput/-RedirectStandardError`（skill `locate-docs.md:37`）。
- 必须设置 `ELECTRON_RUN_AS_NODE=1`（普通 Node 会忽略该变量；skill `locate-docs.md:27`）。实测 Node 24.22.3 满足 `engines.node`。
- `lib/bin.js` 只导出 `runCli` 并在 `import.meta.main` 时自执行（`$R\dsh\lib\bin.js:20-27`）；不传 `manageDesktopProfile`，因此 **desktop profile 不可被 CLI 管理**。
- headless 运行要用**独立 profile**（`headless`），首次启动会按模板自动初始化 `$DSH_HOME/profiles/headless`；不要对 `desktop` 跑。
- 自动化测试建议 `Start-Process -Wait` + 读 stdout（最终文本或 NDJSON）+ 检查 `$p.ExitCode`。
- **未实测** headless 任务本身（会产生会话、调用模型、写 Session 存储，超出只读范围）。

---

## 9. 模型与并发

### 9.1 `agentDefaultModel.currentSelection()`

`$R\dsh-agent-default-model\src\index.ts:64-74`：

```ts
/**
 * Read the current default model selection.
 * @returns a detached provider, model, and optional reasoning selection.
 */
currentSelection(): ModelSelection {
  const reasoningEffort = this.config.reasoningEffort.get()
  return selection({
    provider: this.config.provider.get(), model: this.config.model.get(),
    ...reasoningEffort === undefined ? {} : { reasoningEffort },
  })
}
```

返回 `ModelSelection`：`{ provider: string, model: string, reasoningEffort?: ReasoningEffortId }`（`selection()` `:35-43`；`ModelSelection` 来自 `@deepseek-ai/dsh-agent`，**未读其定义文件**）。另有 `saveSelection(next)`（`:83-95`，走 `configEditor.edit`）。当前 profile 实际值（`cordis.patch.yml:33-37`）：`provider: huoshan`、`model: MiniMax-M4`。

### 9.2 `subagentModelSelection.allowedRoutes() / defaultRoute()`

**注意：安装中没有独立的 `@deepseek-ai/dsh-subagent-model-selection` 包**（包目录不存在）。该 service 由 `$R\dsh-tool-subagent\src\model-selection-settings.ts` 提供（`export const name = 'subagent-model-selection-settings'`，`:73`；`super(ctx, 'subagentModelSelection')` `:42`）：

```ts
allowedRoutes(): AllowedModelRoute[] | undefined {
  if (!this.config.enabled.get()) return undefined
  const allowedModels = this.config.allowedModels.get()
  assertAllowedModelRoutes(allowedModels)
  if (allowedModels.length === 0) {
    throw new SubagentError('enabled subagent model selection requires at least one allowed model', 'INVALID_MODEL_SELECTION_SETTINGS')
  }
  return allowedModels.map(route => ({ ...route }))
}

defaultRoute(): AllowedModelRoute | undefined {
  const route = this.config.defaultModel.get()
  return route === undefined ? undefined : { provider: route.provider, model: route.model }
}
```

Config（`:34-39`）：`enabled`（默认 `false`）、`allowedModels`（默认 `[]`）、`defaultModel`（默认 `undefined`），全部 `.volatile()`。调用点：`$R\dsh-tool-subagent\src\index.ts:206, 299`、`src\list-models.ts:46`。

### 9.3 插件里直接调用 `ctx.llm.stream(options)`

`$R\dsh-llm\src\index.ts:1154-1179`：

```ts
/**
 * Stream one model call as raw chunks (token-level deltas). ...
 * Adapter selection, dispatch, and iteration failures become terminal `error` or `aborted`
 * finish chunks; middleware, nested-call, cleanup, and consumer failures remain thrown.
 * @param options - the full request; `options.provider` selects the adapter.
 * @returns the chunk stream, possibly wrapped by `llm/stream` listeners.
 */
stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
  return this.streamWithRegistration(options)
}

private streamWithRegistration(options: GenerateOptions, prepared?: PreparedDispatch): AsyncIterable<StreamChunk> {
  return this.ctx.waterfall(this, 'llm/stream', options, () => this.adapterStream(options, prepared))
}
```

- **provider/model 选择**：`GenerateOptions.provider` + `.model`（`$R\dsh-llm\src\types.ts:564-566`）必填；`options.provider` 选择 adapter 实例。**`prepareCall` 不是必须的**（`stream` 内部会 `adapter.prepareCall(...)`，`index.ts:1075`）。`prepareCall(config, signal?, configure?)`（`:955-999`）用于"resolve one call under its current adapter registration"，返回一次性 `PreparedLlmCall`（含 `config`、`retryPolicy`、`stream`），`stream` 只能 dispatch 一次（`:994-997`）。
- **`purpose`**：`GenerateOptions.purpose?: Purpose`（`types.ts:600-605`），"Provider-neutral classification for an auxiliary model call. Adapters may map the purpose to model-hidden transport metadata. Ordinary conversation requests leave it unset." 类型上 `LlmRequestPurpose = Extract<keyof LlmRequestPurposeMap, string>`（`:554-558`），由生产方包通过声明合并扩展；已声明的键（grep 命中）：`dsh-compaction-basic/src/types.ts:8`、`dsh-session-title-llm/src/index.ts:10`、`dsh-timeline/src/summary.ts:11`、`dsh-experimental-auto-review/src/index.ts:12`、`dsh-llm/lib/typert.host.js:471`（`'timeline-report': true`）。**纯 JS 插件可省略 `purpose`**（普通会话请求就是省略）。
- **错误/限流在 `finish` chunk**：`index.ts:1182-1191`

```ts
function adapterFailureChunk(error: unknown, signal?: AbortSignal): StreamChunk {
  const failure = normalizeLlmFailure(error)
  return {
    type: 'finish',
    reason: signal?.aborted || failure.code === 'ABORTED'
      ? { kind: 'aborted', failure }
      : { kind: 'error', failure },
  }
}
```

`FinishReasonMap`（活体契约）：`stop` / `tool-calls` / `max-tokens` / `aborted{failure}` / `error{failure}`；`LlmFailure`：

```ts
export interface LlmFailure {
    readonly message: string;
    readonly code: string;
    readonly status?: number;
    readonly providerRetryAfterMs?: number;
    readonly requestId?: ProviderRequestId;
    readonly offloadImages?: number;
}
```

- 其他：`listModels(provider)`（`:700`）、`resolveModel(...)`（`:255`）、`registerAdapter(providers, adapter)`（`:383`）。

### 9.4 `dsh-llm-retry` 的重试策略配置

- `$R\dsh-llm-retry\src\index.ts:25-37`：

```ts
/** This policy executor has no config; providers own `retryPolicy`. */
export const Config = z.object({}) as unknown as z<Config>
...
  if (key === 'retryPolicy') {
    throw new Error('llm-retry: retryPolicy belongs under each provider configuration')
  }
```

- 策略形状（`$R\dsh-llm\src\retry-policy.ts:28-59, 85-110`）：`RetryPolicyConfig = { mode:'normal', maxRetries?(默认 5), retryableCodes?(默认 EMPTY_RESPONSE/INVALID_TOOL_ARGUMENTS/RATE_LIMIT/SERVER/TIMEOUT/TRANSPORT), backoff?: { initialDelayMs?(500), maxDelayMs?(10000), jitterRatio?(0.1) } } | { mode:'always', backoff? }`；配置写在**各 provider 的配置下**（如 `dsh-llm-pi-ai` 的 `providers.<id>.retryPolicy`）。插件直接调 `ctx.llm.stream` **不经过** agent loop 的 `agent/request-error` 重试扩展点。

---

## 10. 权限与沙箱

### 10.1 权限预设

`$R\dsh-permission-presets\src\index.ts:198-219`：

```ts
export class PermissionPresetService extends TypertRemoteService {
  static Config = z.object({
    presets: z.dict(z.object({
      sandbox: z.union(SANDBOX_MODES as SandboxMode[]).required(),
      approval: z.union(APPROVAL_POLICIES as ApprovalPolicy[]).required(),
      name: z.string(),
      description: z.string(),
    })).default({
      'workspace-write': { sandbox: 'workspace-write', approval: 'ask', name: 'workspace-write', description: '...' },
      'danger-full-access': { sandbox: 'danger-full-access', approval: 'never', name: 'danger-full-access', description: '...' },
    }),
    defaultPreset: z.string().volatile(),
  })
  static inject = ['shell', 'approval', 'sessions', 'agents', 'sessionProjections']
```

- 沙箱模式：`SANDBOX_MODES = ['read-only', 'workspace-write', 'danger-full-access']`（`$R\dsh-sandbox-policy\src\session-mode.ts:42`）；审批策略：`APPROVAL_POLICIES = ['ask', 'never']`（`$R\dsh-user-approval\src\index.ts:69-72`）。
- 当前 desktop profile 的配置（`cordis.patch.yml:57-70`）：`read-only{ask}`、`workspace-write{ask}`、`danger-full-access{never}`，`defaultPreset: danger-full-access`（与本会话 "Current DSH file policy: danger-full-access" 一致）。
- 部署默认模式与根：`dsh-sandbox-policy` 的 `Config { mode, workspaceRoot, additionalWritableRoots? }`（`$R\dsh-sandbox-policy\src\index.ts:97-114`；`:145` `additionalWritableRoots: z.array(z.string()).default([])`）。

### 10.2 审批与 `tools/pre-execute`

- 事件签名（`$R\dsh-tools\src\events.ts:18`）：`'tools/pre-execute'(this: Scoped<ToolsService>, exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision>`。
- `ask` 决策经审批服务解析（`$R\dsh-tools\src\pipeline.ts:557-605`）：

```ts
const approval = this.ctx.get('approval')
if (approval === undefined) { ... APPROVAL_UNAVAILABLE ... }
...
const outcome = await approval.request({ ... })
case 'allowed-once': return { decision: { kind: 'allow' }, approvalCancelled: false }
... APPROVAL_REJECTED / APPROVAL_CANCELLED / APPROVAL_UNAVAILABLE
```

`ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'`（`$R\dsh-user-approval\src\types.ts:32`）；`ApprovalService.request(req)`（`src\index.ts:243`）、`setPolicy(agent, policy)`（`:212`）。
- `PreToolDecision`（`contracts.ts:481-486`）：`allow` / `deny{reason, info?}` / `cancel` / `ask{reason?, displayReason?}`。
- 顺序：pre-execute 监听器 → 审批 → `guard` → 工具体 → `tools/post-execute` → `tools/result`（`practices.md:16-17`、`contracts.ts:326-329`）。

### 10.3 子 Agent 是否继承

`$R\dsh-subagent\src\child-agent.ts:238-270`：

```ts
 * same-bundle fork value. Only the parent session's explicit sandbox override
 * is captured — never deployment defaults or one-shot grants — and the approval
 * ...
sandboxMode: parent.ctx.get('sandboxPolicy')?.overrideOf(parent.session),
approvalPolicy: parent.ctx.get('approval') === undefined ? undefined : 'never',
...
if (overrides.sandboxMode !== undefined) {
  childSession.append('sandbox/mode', { mode: overrides.sandboxMode, source: 'delegation' })
}
if (overrides.approvalPolicy !== undefined) {
  childSession.append('approval/policy', { policy: overrides.approvalPolicy, source: 'delegation' })
}
```

→ 子 Agent 继承父会话**显式**的 sandbox 覆盖（不继承部署默认/一次性授权），审批策略固定为 `'never'`（需要审批的操作被自动拒绝）。这与本会话 system-reminder 中"permission scope was fixed when you were started"一致。

### 10.4 插件的普通 `node:fs` 是否受沙箱限制

- 沙箱是**子进程/工具层**机制：`$R\dsh-sandbox\README.md` Summary："Use `dsh-sandbox` to run a subprocess and everything it spawns under a per-call file-access policy ... This is same-world confinement: the process still shares the host kernel and filesystem"；组合方式是 `dsh-sandbox-local`（`ctx.sandbox` 后端）+ `dsh-bash-sandbox` / `dsh-pwsh-sandbox`（`ctx.shell`）+ `dsh-fs-sandbox`（`ctx.fs`）。
- 沙箱模式通过会话事件 `sandbox/mode` 生效（`sandbox-policy/src/session-mode.ts:53` `setSandboxMode(session, mode)`），作用于该会话的工具调用（shell / fs 工具）。
- **插件代码（Host 进程内的 `apply` / 工具 `execute` 体）直接用 `node:fs` 不经过 `ctx.fs` / `ctx.shell`，在所读源码中没有发现对 in-process `node:fs` 的拦截路径**；`dsh-skill-filesystem` 自身就用 `node:fs/promises` 直读（`index.ts:17-19, 1036-1037`）。
- **推论（需复核）**：插件可在不"绕过沙箱"的前提下用 `node:fs` 读写自己的数据目录（这不等于模型可见的工具权限）；若希望受会话沙箱策略约束，应通过 `ctx.fs`（FileSystem service）访问。**未验证** `ctx.fs` 的完整契约与 `dsh-fs-sandbox` 的强制范围。

---

## 11. 存储

### 11.1 组成与默认落盘位置

`$R\dsh-base\cordis.patch.yml:189-203`：

```yaml
    # Durable KV storage: the storage hub, the json backend, and the
    - id: storage
      name: '@deepseek-ai/dsh-storage'
    - id: storage-json
      name: '@deepseek-ai/dsh-storage-json'
      config:
        root: !!js dshHomePath('storages')
    - id: storage-domain
      name: '@deepseek-ai/dsh-storage-domain'
```

→ 默认 JSON 后端根目录 = `$DSH_HOME/storages` = `C:\Users\a\.dsh\storages`（该目录已存在）。

### 11.2 `ctx.storage` / `ctx.storageDomain` 契约

`$R\dsh-storage\README.md` Summary：

> "Use `dsh-storage` to keep typed application data durable without adding it to session history. Mount it with a supported storage medium and domain configuration, then callers can access records through the public `ctx.storageDomain` API. ... It is available only to host code and has no model-visible effect"

- Hub：`ctx.storage.backend.get(name)`、`ctx.storage.<form>`（form 挂载）。
- Domain：`ctx.storageDomain.open(spec)`（`$R\dsh-storage-domain\src\index.ts:103-163`）→ `Domain<S>`：

```ts
async open<S extends DomainSpec>(spec: S): Promise<Domain<S>> {
  if (this.reserved.has(spec.name)) throw new DomainError('already-open', `domain '${spec.name}' is already open`)
  ...
  const backendName = this.config.routes?.[spec.name] ?? this.config.backend
  const backend = this.ctx.storage.backend.get(backendName)
  if (!backend.kv) throw new DomainError('facet-unsupported', ...)
  const unit = await backend.kv.open(descriptorOf(spec))
  ...
}
```

`Domain` / `KvTable`（`$R\dsh-storage-domain\src\domain.ts:20-115`）：`global: { get(), set() }`、`tables.<name>: { get(key), put(key, value), delete(key) }`、`close()`；caller 拥有 handle，需在自己的 `ctx.effect` disposer 中 `close()`（`index.ts:96-99`）。Spec 用 Zod（`spec.ts:91` `domainTable<K,V>(schema: ZodType<V>)`、`:107` `defineDomain(spec)`）；读时按 schema 校验，非法记录抛 `invalid-record` 或按 `invalidRecords: 'backup-and-skip'` 备份跳过（`index.ts:126-139`）。

### 11.3 与直接 `node:fs` 的利弊

| | `ctx.storageDomain` | `node:fs`（JSON 文件） |
|---|---|---|
| 校验 | Zod schema 强校验 + 稳定 `DomainError` code | 自行实现 |
| 位置 | `$DSH_HOME/storages`（随 profile 安装持久） | 任意（自行决定） |
| 生命周期 | 需 `open`/`close`（effect） | 无 |
| 依赖 | 需 `dsh-storage` + backend + `dsh-storage-domain` 已挂载（base 已挂） | 无 |
| 模型可见 | 无（"no model-visible effect"） | 无 |

**未验证**：未找到"任意第三方插件在 `ctx.storageDomain` 上声明自己 domain"的官方范例；`spec.ts` 的 `defineDomain`/`domainTable` 需 zod（`import { z } from 'zod'`——`zod` 是否在 installation-scope 解析范围内未验证）。

---

## 12. 打包 / 清单字段

### 12.1 `package.json` 字段（`dsh-package-manifest`）

`$R\dsh-package-manifest\src\types.ts:8-100`：

```ts
export interface DshPackageManifest {
  name: string; version: string; description?: string
  /** SVG, PNG, JPEG, or WebP file relative to this manifest's directory, at most 256 KiB and contained there after realpath resolution. */
  icon?: string
  private?: boolean
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  /** Runtime requirements; DSH compatibility is declarative until a reader enforces it. */
  engines?: DshEnginesManifest
  dsh?: DshManifest
}
export interface DshManifest {
  manifestVersion?: 1
  bundle?: DshBundleManifest
  profile?: DshProfileManifest
  client?: DshClientManifest
}
export interface DshBundleManifest {
  /** Supported Node Host platform names; omission allows every operating system. */
  platforms?: string[]
  /** One patch file path, or an ordered list applied in sequence, each relative to the declaring package root. */
  patch: string | string[]
  /** Show the bundle in GUI lists before the profile enables or installs it; omission means true. */
  listedByDefault?: boolean
}
export interface DshProfileManifest { bundles?: string[] }
export interface DshClientManifest {
  platform: string            // Web consumer selects `web`
  inject?: string[]           // informational package-name dependencies, not Cordis service injection
  immediately?: boolean
  external?: string[]         // exact module-table requests beyond the implicit client baseline
}
export interface DshEnginesManifest { dsh?: string; node?: string; npm?: string; [engine: string]: string | undefined }
export interface PluginLocalizedMeta { title?: LocalizedText; description?: LocalizedText; icon?: string; error?: string }
```

- `dsh.bundle.patch`：必需（bundle 的定义），一个或多个 patch 文件（`$R\dsh-app-boot\src\profile.ts:56-74` `bundlePatchFiles` / `bundlePatchPaths`）。
- `exports` / `files`：普通 npm 字段；skill `host-plugin.md:38-52` 给出 bundle 的导出约定（`"./locale/*.json"`、`"./icon"`、`files` 列出 patch、locale、detail 目录、icon、运行时文件）。`files` 不过滤链接目录（本地目录安装）。
- locale：`locale/en.json` 的 `meta.title` / `meta.description` / `meta.detail`（skill `host-plugin.md:33-45`；`$DOCS\cookbook\adding-a-package.md:112-152`）。
- icon：package-root 顶层 `icon`（优先）或导出 `./icon`；≤256 KiB，SVG/PNG/JPEG/WebP，不得越出包目录（`adding-a-package.md:148`）。读取实现：`$R\dsh-app-boot\src\package-meta.ts:73` `resolvePluginResource`、`:175` `readPluginMeta`。
- detail：`meta.detail` 指向包内子目录的 `.md`/`.markdown`（`adding-a-package.md:150`；`$R\dsh-plugin-detail\src\document.ts`）。上限 `pluginManager.detailMaxBytes`（默认 1 MiB，skill `host-plugin.md:36`）。

### 12.2 `dsh-host-plugin-inventory`

`$R\dsh-host-plugin-inventory\src\index.ts:84-125`：`readPluginInventory()` 遍历 `ctx.loader.entries()`（跳过 `group`），为每个条目产出 `{ entryId, moduleName, enabled, fiberPhase: 'pending'|'loading'|'active'|'failed'|'unloading'|null, diagnostic?, meta? }`（`meta` 来自 `pluginPackages.metaOf(specifier, parentURL)`）；当 `agentPresets` 存在时附带 `agentPresets[].rows`；当 `pluginManager` 存在时 `managementAvailable: true`。**它不读 `package.json` 字段**（显示元数据由 `package-meta.ts` 提供）。

### 12.3 `pluginManager.inspect(spec)`

`$R\dsh-plugin-manager\src\index.ts:671-727`：

```ts
async inspect(spec: string, options?: InspectOptions, signal?: AbortSignal): Promise<PluginSpecInspection> {
  let parsed
  try { parsed = parseInstallSpec(spec) } catch (error) { ... return refused('invalid-spec', error.reason) }
  const manifest = readProfileManifest('dsh', this.profile.dir)
  const installation = JSON.parse(readFileSync(this.profile.installAnchor, 'utf8')) as InstallationManifest
  const known = new Set([
    ...bundleSelection(manifest), ...Object.keys(manifest.dependencies ?? {}), ...Object.keys(installation.dependencies ?? {}),
  ])
  const plan = registryPlan(options?.registry, await this.registries())
  const registry = plan[0] as Registry
  switch (parsed.kind) {
    case 'git': return { status: 'accepted', kind: 'git', bundle: null, registry, host: parsed.host }
    case 'tarball':
      if (parsed.path !== undefined && !existsSync(parsed.path)) return refused('not-a-package', 'the tarball does not exist')
      return { status: 'accepted', kind: 'tarball', bundle: null, registry, ... }
    case 'path': {
      if (!existsSync(parsed.path)) return refused('not-a-package', 'the path does not exist')
      let read: object
      try { read = JSON.parse(await readFile(join(parsed.path, 'package.json'), 'utf8')) as object }
      catch (error) { return refused('not-a-package', `no readable package.json at the path: ${messageOf(error)}`) }
      const inspection = inspectionOf('path', read, registry)
      if (inspection.name === undefined) return refused('not-a-package', 'the package.json names no package')
      if (known.has(inspection.name)) return refused('already-installed', `${inspection.name} is already installed`)
      if (!inspection.bundle) return refused('not-a-bundle', `${inspection.name} declares no dsh.bundle`)
      return inspection
    }
    case 'registry': { ... pnpm view ... if (!named.bundle) return { status: 'refused', problem: 'not-a-bundle', ... } ... }
  }
}
```

校验内容：spec 合法性（绝对路径等）；本地路径存在且有可读 `package.json`；`name` 存在；未安装（profile bundles + profile deps + 安装 deps 都不含该名）；声明 `dsh.bundle`。**不**在 inspect 阶段校验 `engines.dsh`（那是 `installBundle` 里的 `evaluatePluginCompatibility`，`index.ts:1165-1166`）。

---

## 13. 可照抄的最小骨架（全部来自上述源码）

`package.json`：

```json
{
  "name": "dsh-plugin-insight-agent",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./index.js", "./locale/*.json": "./locale/*.json", "./icon": "./icon.svg" },
  "files": ["index.js", "cordis.patch.yml", "locale/*.json", "icon.svg"],
  "engines": { "dsh": "^0.3.0-rc.4" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

`cordis.patch.yml`：

```yaml
- insert:
    - id: insight-agent
      name: 'dsh-plugin-insight-agent'
      config: {}
```

`index.js`：

```js
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'insight-agent'
export const inject = ['tools', 'systemPrompt']

export const Config = z.object({
  greeting: z.string().default('Insight agent ready.').volatile(),
})

export function apply(ctx, config) {
  ctx.tools.register(defineTool({
    name: 'insight_ping',
    host: 'independent',
    description: 'Echo one topic back; returns the topic and the configured greeting.',
    parameters: {
      topic: { type: 'string', required: true, description: 'The topic to echo.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          topic: { type: 'string', required: true },
          greeting: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `${value.greeting} ${value.topic}` }],
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return { topic: args.topic, greeting: config.greeting.get() }
    },
  }))

  ctx.systemPrompt.section({
    name: 'insight-agent',
    order: ctx.systemPrompt.getSectionOrder('TOOLS_SDK'),
    text: 'Insight agent tools are available in this session.',
  })
}
```

（`defineTool` 的 `parameters` 用"每属性 spec + `required: true`"；`output.schema` 用强制 JSON Schema 子集；两者都已在 §2 给出源码依据。若不用 `defineTool`，必须自行校验入参。）

---

## 14. 最值得亲自复核的源码位置

1. `$R\dsh-plugin-manager\src\index.ts:1033-1192`（`installBundle`：pnpm add / 恢复 / pendingBuilds / selectBundle / reload）+ `$R\dsh-plugin-manager\src\operations.ts:96-128, 597-610`（CLI `dsh plugin add` 的 `reconcile` 自动把 bundle 加入 `dsh.profile.bundles`）。
2. `$R\dsh-skill-filesystem\src\index.ts:363-390` 与 `$R\dsh-skill-filesystem\src\discover.ts:168-187`（根目录解析：为什么 7 个 skill 来自 `D:\harness\.dsh\skills`）——再对照 `$R\dsh-web-app\presets\cordis.patch.yml:123-127`（preset 层的 `customSkillDirs`）。
3. `$R\dsh-tools\src\index.ts:168-198` + `$R\dsh-tools\src\entries.ts:40-58` + `$R\dsh-tools\src\pipeline.ts:673`（工具注册、guidance→section、只校验 output 不校验入参）。
4. （备选）`$R\dsh\src\args.ts:156-231`（CLI 参数与 `desktop` 保留）与 `$R\dsh-headless\src\startup.ts:53-75`（headless flag）。

## 15. 明确未验证 / 局限

- 未安装、未启用任何插件；所有"能否 import / 能否运行"的结论来自源码与运行时解析表，未做活体验证。
- 未运行 headless 任务（会产生会话与模型调用）。
- `agent.inject()`、`ctx.credentials`、`ctx.fs` 完整契约、`ModelSelection` 定义、`ctx.remote.commands.execute()`、`zod` 是否在 installation-scope 内：未读源码。
- 子 Agent 沙箱继承仅依据 `dsh-subagent/src/child-agent.ts:238-270`；未追踪 `sandbox/mode` 事件在子会话中的全部消费方。
- 纯 JS 手工 typert 注册（`ctx.typert.register` + 手写 `InvocationDescriptor`）无官方范例，未验证。
