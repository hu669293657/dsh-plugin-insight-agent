# DSH 0.3.0-rc.4 SubAgent 运行时真实实现研究报告

> 只读源码研究。所有结论来自安装目录内源码原文。
> 安装根：`C:\Users\a\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh`
> 下文 `<NM>` = `<安装根>\node_modules\@deepseek-ai`
> 读取方式：`read` 工具可直接读 app.asar 内文件；目录/搜索用 `D:\harness\.tmp\asar.cjs`（Electron + `ELECTRON_RUN_AS_NODE=1`）。

---

## 0. 关键文件清单（绝对路径）

| 作用 | 路径 |
|---|---|
| 服务定义 `ctx.subagents` | `<NM>\dsh-subagent\src\index.ts` (682 行) |
| 公共类型（spec/result/provider/capabilities） | `<NM>\dsh-subagent\src\types.ts` (332 行) |
| 激活管理器（启动/容量/冷恢复/结算/释放） | `<NM>\dsh-subagent\src\manager.ts` (1590 行) |
| Activation 记录 / 容量池 / 结果捕获 | `<NM>\dsh-subagent\src\activation.ts` (247 行) |
| 子 Agent 组装（深度/模型/策略/preset） | `<NM>\dsh-subagent\src\child-agent.ts` (275 行) |
| 深度计算 | `<NM>\dsh-subagent\src\depth.ts` (52 行) |
| 最终 assistant 输出选择规则 | `<NM>\dsh-subagent\src\assistant-output.ts` (76 行) |
| 结构化输出（`structured_output` 工具） | `<NM>\dsh-subagent\src\structured.ts` (159 行) |
| stopReason 推导 | `<NM>\dsh-subagent\src\lifecycle.ts` (115 行) |
| 错误码全集 | `<NM>\dsh-subagent\src\error.ts` (103 行) |
| 命名规则 | `<NM>\dsh-subagent\src\names.ts` (113 行) |
| 父级 catalog 事件与投影 | `<NM>\dsh-subagent\src\catalog.ts` (194 行) |
| 控制请求类型（prompt/delivery） | `<NM>\dsh-subagent\src\control-types.ts` (147 行) |
| 进程外 provider 辅助 | `<NM>\dsh-subagent\src\out-of-process.ts` (219 行) |
| spawn provider | `<NM>\dsh-subagent-spawn-in-process\src\index.ts` (50 行) |
| fork provider | `<NM>\dsh-subagent-fork-in-process\src\index.ts` (49 行) |
| 原生 `subagent` 工具 | `<NM>\dsh-tool-subagent\src\index.ts` (395 行) |
| 子模型选择合并/预检 | `<NM>\dsh-tool-subagent\src\model-selection.ts` (218 行) |
| Host 设置 `ctx.subagentModelSelection` | `<NM>\dsh-tool-subagent\src\model-selection-settings.ts` (74 行) |
| 控制工具 `send_message`/`interrupt_agent` | `<NM>\dsh-tool-subagent-control\src\index.ts` (161 行) |
| `list_agents` / `wait_agent` | `<NM>\dsh-tool-subagent-control\src\list-agents.ts` / `wait-agent.ts` |
| JSON Schema 强制子集 | `<NM>\dsh-tools\src\json-schema.ts` (656 行) |
| `ctx.tools.restrict` | `<NM>\dsh-tools\src\index.ts:273-296` |
| Agent Preset 注册表 | `<NM>\dsh-agent-preset-registry\src\index.ts` (454 行) |
| 用量投影 `tokenUsage` | `<NM>\dsh-token-meter\src\usage-projection.ts` (213 行) |
| 单轮精确用量 | `<NM>\dsh-token-meter\src\turn-usage.ts` (274 行) |
| 会话统计（墙钟/计数，无 token） | `<NM>\dsh-session-stats\src\types.ts` (52 行) |
| Session 观测 | `<NM>\dsh-session-query\src\observation.ts` / `src\index.ts:159-164` |
| Session store `get/flush` | `<NM>\dsh-session\src\store.ts:75-88` |
| **Host 插件真实调用范例 A** | `<NM>\dsh-creation-recommendations\src\index.ts:263-332` |
| **Host 插件真实调用范例 B** | `<NM>\dsh-workflow-ptc\src\host.ts:215-269` |
| 默认装配（provider 名/工具名） | `<NM>\dsh-base\cordis.patch.yml:384-436` |
| Web/Desktop preset 中的委派工具 | `<NM>\dsh-web-app\presets\standard.patch.yml:86-113` |
| 用户设置项（maxDepth/maxActiveSubagents） | `<NM>\dsh-client-ui-settings-subagent\src\client\subagent-limits-card-controller.ts` |
| 权威文档 | `<NM>\dsh\docs\subsystems\subagent.md`；`<NM>\dsh-subagent\README.md`；`<NM>\dsh-tool-subagent\README.md` |

---

## 1. `ctx.subagents` 注册了哪些 provider 名字？capabilities / inheritsParentContext / continuable

### 1.1 本安装中实际注册的 provider：只有 `spawn` 和 `fork`

全量搜索 `subagents.registerProvider(`（asar grep）只命中两个包；默认装配把它们的注册名固定为 `spawn` / `fork`：

`<NM>\dsh-base\cordis.patch.yml:395-425`
```yaml
    - id: subagent-spawn-in-process
      name: '@deepseek-ai/dsh-subagent-spawn-in-process'
      config:
        providerName: spawn

    - id: subagent-fork-in-process
      name: '@deepseek-ai/dsh-subagent-fork-in-process'
      config:
        providerName: fork
...
    - id: tool-subagent
      name: '@deepseek-ai/dsh-tool-subagent'
      config:
        provider: spawn
        toolName: subagent

    - id: tool-subagent-fork
      name: '@deepseek-ai/dsh-tool-subagent'
      config:
        provider: fork
        toolName: subagent_fork
```

> 注意：`dsh-subagent-acp` / `-codex` / `-claude-code` / `-dsh-sdk` 等外部 provider 包**未安装**（`node_modules\@deepseek-ai` 下不存在），本安装只有两个进程内 provider。

### 1.2 spawn（独立上下文）

`<NM>\dsh-subagent-spawn-in-process\src\index.ts:19-49`
```ts
/** Config: the registry name to register the provider under. */
export interface Config {
  /** Provider name on `ctx.subagents` (default `spawn`). */
  providerName: string
}

export const Config: z<Config> = z.object({
  providerName: z.string().default('spawn'),
})

class SpawnInProcessProvider implements SubagentProvider {
  readonly capabilities: SubagentCapabilities = {
    agentOptions: true,
    agentPreset: true,
    outputSchema: true,
    depthLimit: true,
  }
  // Context contract: a spawned child starts fresh — it never sees the parent conversation.
  readonly inheritsParentContext = false
  readonly continuable = true

  constructor(readonly name: string) {}
}

export function apply(ctx: Context, config: Config): void {
  ctx.subagents.registerProvider(new SpawnInProcessProvider(config.providerName))
}
```

### 1.3 fork（继承父级已完成轮次）

`<NM>\dsh-subagent-fork-in-process\src\index.ts:25-48`
```ts
export const Config: z<Config> = z.object({
  providerName: z.string().default('fork'),
})

class ForkInProcessProvider implements SubagentProvider {
  readonly capabilities: SubagentCapabilities = {
    agentOptions: true,
    agentPreset: false,   // ← 不能独立选 preset
    outputSchema: true,
    depthLimit: true,
  }
  readonly inheritsParentContext = true
  readonly continuable = true
  ...
}
```

### 1.4 汇总表

| provider 名 | capabilities.agentOptions | agentPreset | outputSchema | depthLimit | inheritsParentContext | continuable | `start()` |
|---|---|---|---|---|---|---|---|
| `spawn` | true | **true** | true | true | **false**（全新上下文） | true | 不实现（不会被调用） |
| `fork` | true | **false** | true | true | **true**（继承父已完成轮次） | true | 不实现 |

`continuable: true` 的语义（`<NM>\dsh-subagent\src\types.ts:313-321`）：

```ts
  /**
   * Run children as local continuable Agents. The continuation manager owns identity
   * reservation, history selection from {@link SubagentProvider.inheritsParentContext},
   * composition, Agent creation, prompt delivery, cold resume, ownership, and disposal, so the
   * provider never sees the child's Agent, handle, turns, or teardown, and its `start` is not
   * called. Without this declaration the provider executes through `start` and its children do
   * not accept subsequent messages.
   */
  readonly continuable?: true
```

`inheritsParentContext` 的语义（`types.ts:299-305`）——**只决定会话历史**，与工具/服务/权限无关：

```ts
  /**
   * Whether the child starts with the parent's completed turns. The subagent manager forks a
   * {@link SubagentProvider.continuable} provider's child there; a `start()` provider that sets
   * it gives its child the same history. The model-facing tool derives its wording from it. It
   * says nothing about tool registration, injected services, or authority inheritance.
   */
  readonly inheritsParentContext: boolean
```

fork 的实现方式（`<NM>\dsh-subagent\src\manager.ts:376-378` 与 `1013-1062`）：

```ts
      const forkAsOf = currentProvider().inheritsParentContext
        ? parent.session.seq
        : undefined
...
      const forkEvents = create?.forkAsOf === undefined
        ? undefined
        : await create.parent.session.readEvents(SessionLogOffset(0), create.forkAsOf)
      const forkAt = forkEvents?.findLast(event => event.type === 'turn/end')?.seq
...
      } else {
        const inheritedEventCount = SessionLogOffset(forkAt + 1)
        handle = await agents.create({
          ...options,
          sessionId: childId,
          meta: { ...create.meta, isSeeded: true },
          seed: forkEvents.slice(0, inheritedEventCount),
          inheritedEventCount,
          parentSource: { sessionId: create.parent.id, endSeq: inheritedEventCount },
        })
      }
```

即：fork 子 Agent 的 seed = 父日志从 0 到**最后一个 `turn/end`**（不含进行中的轮次），child header 带 `isSeeded: true`。

### 1.5 注册与能力校验

`<NM>\dsh-subagent\src\index.ts:600-619`（`registerProvider`；重复名 `DUPLICATE_PROVIDER`；既不声明 `continuable` 又无 `start` → `UNSUPPORTED_CAPABILITY`）与 `658-678`（`assertCapabilities`）：

```ts
  private assertCapabilities(provider: SubagentProvider, request: SubagentStartRequest): void {
    if (request.agentPreset !== undefined && (!provider.capabilities.agentPreset || provider.inheritsParentContext)) {
      throw new SubagentError(
        `subagent provider "${provider.name}" does not support independent agent preset selection`,
        'UNSUPPORTED_CAPABILITY',
      )
    }
    const needs: { when: boolean; cap: keyof SubagentCapabilities }[] = [
      { when: request.agentOptions !== undefined, cap: 'agentOptions' },
      { when: request.outputSchema !== undefined, cap: 'outputSchema' },
      { when: request.maxDepth !== undefined, cap: 'depthLimit' },
    ]
    for (const { when, cap } of needs) {
      if (when && !provider.capabilities[cap]) {
        throw new SubagentError(
          `subagent provider "${provider.name}" does not support the "${cap}" capability`,
          'UNSUPPORTED_CAPABILITY',
        )
      }
    }
  }
```

> 结论：给 fork 传 `agentPreset` 会被拒（`UNSUPPORTED_CAPABILITY`）；给不支持的 provider 传 `maxDepth` / `outputSchema` / `agentOptions` 同样被拒。外部（进程外）provider 的能力固定为全 false：`<NM>\dsh-subagent\src\out-of-process.ts:57-62` `NO_START_CAPABILITIES`。

---

## 2. 原生 `subagent` 工具如何调用 `startActivation`（完整原文）

### 2.1 完整调用代码

`<NM>\dsh-tool-subagent\src\index.ts:288-359`（`defineTool({ name: toolName, host: 'independent', ... })` 的 `execute`）：

```ts
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const parent = exec.agent
        if (!parent) {
          // Non-agent callers provide no parent for delegation ownership.
          throw new ToolContextUnavailableError('subagent tool requires a calling agent (exec.agent was undefined)')
        }

        const agentPreset = presets.resolve(args as PresetSelectionRequest)
        const modelRequest = delegationModelRequest(args as DelegationModelRequest)
        const settingsRoute = hasDelegationModelRequest(modelRequest) ? undefined : settingsDefaultRoute(subagentProvider)
        const routes = modelSelectionEnabled && hasDelegationModelRequest(modelRequest)
          ? ctx.get('subagentModelSelection')?.allowedRoutes()
          : undefined
        const modelSelectionPolicy = routes === undefined ? undefined : { routes }
        const parentOptions = parentAgentOptionsForDelegation(parent)
        const requiresRoutePreflight = hasDelegationModelRequest(modelRequest)
          || hasConfiguredLlmSelection(config.agentOptions)
          || settingsRoute !== undefined
        // Like an explicit route, the settings route clears configured and inherited effort so the model's default applies.
        const configuredChildAgentOptions = settingsRoute !== undefined
          ? { ...config.agentOptions, ...settingsRoute, reasoningEffort: undefined }
          : requiresRoutePreflight && providerRouteDefaults !== undefined
            ? { ...providerRouteDefaults, ...config.agentOptions }
            : config.agentOptions
        const requestedChildAgentOptions = requestedAgentOptions(
          configuredChildAgentOptions,
          modelRequest,
          modelSelectionEnabled,
          modelSelectionPolicy,
          parentOptions,
        )
        if (subagentProvider.continuable !== true && requiresRoutePreflight) {
          const llm = ctx.get('llm')
          if (llm === undefined) {
            throw new ToolContextUnavailableError('cannot resolve the selected child LLM route because the `llm` service is unavailable')
          }
          const inheritParentReasoningEffort = providerRouteDefaults === undefined && !hasDelegationModelRequest(modelRequest)
            && settingsRoute === undefined
          await preflightChildLlmRoute(
            llm,
            parentOptions,
            requestedChildAgentOptions,
            exec.signal,
            inheritParentReasoningEffort,
          )
          if (ctx.subagents.getProvider(config.provider) !== subagentProvider) {
            throw new SubagentError(
              `subagent provider "${config.provider}" changed while resolving the child LLM route; retry the delegation`,
              'PROVIDER_CHANGED',
            )
          }
        }
        exec.signal.throwIfAborted()
        const maxDepth = ctx.subagents.resolveMaxDepth(config.maxDepth)
        const request = {
          prompt: [{ type: 'text', text: args.prompt }] as ContentBlock[],
          parent,
          ...agentPreset === undefined ? {} : { agentPreset },
          ...requestedChildAgentOptions !== undefined ? { agentOptions: requestedChildAgentOptions } : {},
          ...maxDepth !== undefined ? { maxDepth } : {},
        }

        const started = await ctx.subagents.startActivation({
          provider: config.provider,
          label: args.description,
          ...args.name === undefined ? {} : { name: args.name },
          ...request,
          signal: exec.signal,
          delivery: 'parent',
        })
        return { kind: 'activation' as const, name: started.name }
      },
```

spec 字段对照（`SubagentActivationSpec`，`<NM>\dsh-subagent\src\types.ts:37-54` + `152-199`）：

| 字段 | 工具是否传 | 来源 |
|---|---|---|
| `provider` | ✅ `config.provider`（工具实例配置，如 `spawn`） | `index.ts:351` |
| `label` | ✅ `args.description`（模型 3–5 词描述） | `index.ts:352` |
| `name` | 可选 `args.name` | `index.ts:353` |
| `childId` | ❌ 不传（由 manager `randomUUID()` 分配） | — |
| `prompt` | ✅ `[{ type: 'text', text: args.prompt }]` | `index.ts:343` |
| `parent` | ✅ `exec.agent` | `index.ts:289, 344` |
| `signal` | ✅ `exec.signal`（工具调用的取消信号） | `index.ts:355` |
| `agentOptions` | 可选（模型选路/工具配置/Host 默认路由合并结果） | `index.ts:346` |
| `agentPreset` | 可选（`presets.resolve`） | `index.ts:345` |
| `maxDepth` | `ctx.subagents.resolveMaxDepth(config.maxDepth)`（可能 undefined） | `index.ts:341, 347` |
| `delivery` | ✅ 固定 `'parent'` | `index.ts:356` |
| `cwd` | ❌ 工具不传（继承父当前目录） | README：`The child starts in the caller's workspace directory; the tool takes no directory argument.` |
| `outputSchema` | ❌ 工具不传（只有程序化调用方用） | — |

### 2.2 prompt 的构造：工具不加料，manager 加料

工具只把 `args.prompt` 包成单个 text block。真正的"额外指令"由 **manager** 在提交初始任务时追加：

`<NM>\dsh-subagent\src\manager.ts:418-432`
```ts
        const child = requireLocalActivation(activation).handle.agent
        const childHeader = child.session.header
        const task = createAgentMessage(parent, agentAddress(this.pathOf(parent, ancestry.root), parent.id), spec.prompt)
        return await this.submitMaterialized(
          activation,
          spec.delivery !== 'caller'
            ? withResultDeliveryGuidance([...task.content])
            : [...task.content],
          { source: task.source, signal, delivery: 'queue', authorize: () => { this.assertAdmitting(parent) } },
          ancestry.root,
          () => {
            this.assertAdmitting(parent)
            establishCatalogChild(parent.session, childHeader, descriptor, reservation.name)
          },
        )
```

前缀（`<NM>\dsh-subagent\src\continuation-messages.ts:64-76`）：
```ts
export function createAgentMessage(
  sender: Agent,
  senderName: string,
  content: ContentBlock[],
): ReturnType<typeof createUserMessage> {
  return createUserMessage({
    content: [
      { type: 'text' as const, text: `Agent ${senderName} sent a message: ` },
      ...content,
    ],
    source: agentMessageSource(sender),
  })
}
```

后缀，仅 `delivery !== 'caller'`（`continuation-messages.ts:83-96`）：
```ts
export function withResultDeliveryGuidance(
  prompt: ContentBlock[],
): ContentBlock[] {
  return [
    ...prompt,
    {
      type: 'text',
      text: 'Your final answer is delivered automatically if your '
        + 'parent is still online. Include the result and relevant evidence in that answer; the parent does not '
        + 'receive your full transcript, tool output, or reasoning. If your last action is a message to your '
        + 'parent, the completion notice omits your final answer; include the result and relevant evidence in that message.',
    },
  ]
}
```

**是否提及 skill**：工具与 manager 都不会自动提 skill。skill 来自 preset 里的 `dsh-skill-filesystem` + `tool-skill`（见 §7），模型自行调用 `skill` 工具。Host 插件可以（也确有先例）在 prompt 文本里显式要求 "Load the dsh-doc skill and read references/plugin-development.md"（`<NM>\dsh-creation-recommendations\src\index.ts:277`）。

此外每个进程内子 Agent 的 **system prompt runtime-context** 会被加上一段固定声明（`<NM>\dsh-subagent\src\child-agent.ts:161-167`，由 `applyChildOverrides` 以 `systemPrompt.context({ name: 'subagent:delegation' })` 注册，`child-agent.ts:200-205`）：

```ts
export const SUBAGENT_DELEGATION_CONTEXT
  = 'You are a delegated subagent: your permission scope was fixed when you were started and cannot be '
    + 'widened from inside this session — operations that require approval are rejected automatically. '
    + 'When the task needs access beyond that scope, do not retry the denied operation; state the '
    + 'limitation in your reply so the delegating agent can handle it. Messages from other agents begin with '
    + '"Agent <name> sent a message:". Other user messages come from the human user, who reads this conversation '
    + 'directly. You can still message other agents to coordinate, but answer the human user in your reply.'
```

### 2.3 `delivery: 'parent' | 'caller'` 与结果回交

- `delivery: 'parent'`（工具固定值）：子 Agent 结算后，manager 向**仍然在线的直接父 Agent** 投递一条 user 角色的"结算通知"。`manager.ts:1323-1345`：

```ts
  private notifySettlement(activation: Activation, terminal: SubagentResult): void {
    if (!activation.accepted || activation.delivery === 'caller') return
    try {
      const parentId = activation.ancestors.at(-1) as SessionId
      const parent = this.ctx.agents.get(parentId)
      if (parent === undefined || parent.ctx.fiber.state !== FiberState.ACTIVE
        || this.rootOf(parent) !== activation.root) return
      const message = createSettlementMessage(
        activation.childId, agentAddress(activation.path, activation.childId), terminal,
        activation.kind === 'local', activation.kind === 'local' && activation.omitClosingText,
      )
      if (this.closingTeardownFor(parent) !== undefined) {
        parent.inject(message)
        return
      }
      this.sendWaking(parent, message, parent.status === 'idle' ? 'queue' : 'steer')
    } catch (error: unknown) { ... }
  }
```

  通知文本（`continuation-messages.ts:106-175`）：首行按 stopReason 措辞（`Background subagent <name> finished and will do no further work unless you send it more.` / `was stopped before it finished.` / `ran out of room…` / `declined the task.` / `failed before it finished.`），随后是 `Its closing message:` + 子 Agent 的**非空 text block**（非 text block 被过滤）、`Structured result: <JSON>`、`diagnostic`。若子 Agent 最后一次动作是给父发消息，则替换为 `It sent you a message just before finishing, so its closing message is omitted.`。

- `delivery: 'caller'`：**不发通知**，调用方自己 `await activation.result`（workflow / creation-recommendations 用法）。另外 caller 模式下不需要 session persistence（`manager.ts:356`）：
```ts
      const persistence = spec.delivery === 'caller' ? this.ctx.get('sessionPersistence') : this.requirePersistence()
```

- 工具自身**不等待结果**：返回值只有 `{ kind: 'activation', name }`（`index.ts:358`，渲染为 `started subagent <name>`）。

### 2.4 工具描述随 provider 变化

`<NM>\dsh-tool-subagent\src\index.ts:120-144`（`providerWording`）：`inheritsParentContext=false` → "a separate agent that works in its own context"；`true` → "seeded with all completed turns so far (it does not see the current in-flight turn)"。系统提示 guidance 段落（`index.ts:225`）里直接写当前并发上限 `${ctx.subagents.maxActiveSubagents}`。

---

## 3. `SubagentActivation.result` / `SubagentResult` 语义

### 3.1 `output` 如何得到

规则原文（`<NM>\dsh-subagent\src\types.ts:232-259`）：

```ts
export interface SubagentResult {
  /**
   * The child's final assistant output is the content of its last non-empty
   * assistant message. Empty-content messages, including usage-only messages,
   * are skipped. Without a non-empty message, the output is its accumulated
   * assistant text stream, or `[]` when the child produced neither.
   */
  readonly output: readonly ContentBlock[]
  ...
  readonly structured?: unknown
  readonly diagnostic?: string
  readonly stopReason: SubagentStopReason
}
```

实现（`<NM>\dsh-subagent\src\assistant-output.ts:22-65`）——增量折叠每个 `session/event`：

```ts
  push(event: SessionEvent): void {
    if (event.type === 'assistant/message') {
      const content = event.data.message.content
      if (content.length > 0) {
        this.message = content
        this.partial = []
      }
    }
    if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
      this.pushText(joinAssistantStreamText(event.data.stream))
    }
  }
  ...
  collect(): readonly ContentBlock[] | undefined {
    if (this.message !== undefined) return this.message
    const text = this.partial.join('')
    return text.length > 0 ? [{ type: 'text', text }] : undefined
  }
```

即：**最后一条非空 `assistant/message` 的 `content`（整条消息的 ContentBlock[]，可能含 thinking/tool_use 等）**；若没有，则退化为累积的 assistant 流式文本；都没有则 `[]`。选择与 stopReason 无关。事件来源：`manager.ts:179-182`（全局 `session/event` 监听 → `foldLocalResult`）与 `activation.ts:168-183`。

### 3.2 `structured` 如何产生

只有请求了 `outputSchema` 且子 Agent 成功调用 `structured_output` 工具才存在。挂载（`manager.ts:1039-1044`）：

```ts
        if (inputs.outputSchema !== undefined) {
          structured = attachStructuredRuntime(childCtx, inputs.outputSchema, () =>
            child.inbox.nextStep.length === 0
            && child.inbox.nextTurn.length === 0,
          )
        }
```

`<NM>\dsh-subagent\src\structured.ts:20-30, 84-158`（要点）：
- 工具名常量 `STRUCTURED_OUTPUT_TOOL = 'structured_output'`；schema 直接作为工具 `parameters`。
- 子 Agent 的 system prompt 追加 `STRUCTURED_OUTPUT_INSTRUCTION`（"you MUST report it by calling the `structured_output` tool … only the tool call counts as your result"）。
- `execute` 里先 `validateJsonSchemaValue(schema, args)`，违规抛 `ToolArgsError`（模型可在同一轮重试）；有未处理输入时抛 `STRUCTURED_OUTPUT_PENDING_INPUT`；成功则 `staged.set(exec, { value: args }); exec.concludeTurn()`。
- **提交点**是权威的 `tools/result` 通知（`childCtx.on('tools/result', …)`），失败则丢弃暂存值；PTC 模式下还要等外层 `run_code` 结果。
- `childCtx.tools.guard(...)`：一旦 captured/pending 存在，后续工具调用被拒（终态守卫）。

结果合成（`<NM>\dsh-subagent\src\activation.ts:209-223`）：

```ts
export function captureLocalResult(activation: LocalActivation): SubagentResult {
  if (activation.outputFailure !== undefined) throw activation.outputFailure.error
  if (activation.failureAt === undefined && activation.workFailure !== undefined) throw activation.workFailure.error
  const output = activation.output.collect() ?? []
  const stopReason = activation.failureAt === undefined ? epochStopReason(activation.work ?? { droppedUnrun: false }) : 'error'
  const diagnostic = activation.failureAt === undefined ? endingDiagnostic(activation.work?.end?.data.reason) : undefined
  const result: SubagentResult = diagnostic === undefined ? { output, stopReason } : { output, stopReason, diagnostic }
  const structured = activation.structured
  if (structured !== undefined) {
    const captured = structured.captured()
    if (captured !== undefined) return { ...result, structured: captured.value }
    if (stopReason === 'completed') return { output, stopReason: 'error' }   // ← 请求了 schema 却没拿到 → 降级为 error
  }
  return result
}
```

### 3.3 `stopReason` 每个取值含义

定义（`<NM>\dsh-subagent\src\types.ts:213-227`）：

```ts
export interface SubagentStopReasonMap {
  /** The child finished its turn normally. */
  completed: 'completed'
  /** Cancelled through the request signal or disposal. */
  aborted: 'aborted'
  /** Model or transport failure. */
  error: 'error'
  /** The child hit its token ceiling before finishing. */
  'max-tokens': 'max-tokens'
  /** The child declined the task. */
  refusal: 'refusal'
}
```

映射实现（`<NM>\dsh-subagent\src\lifecycle.ts:80-106`）：

```ts
export function epochStopReason(work: ConsumedWork): SubagentResult['stopReason'] {
  const { end, droppedUnrun } = work
  switch (end?.data.reason.kind) {
    case 'max-tokens': return 'max-tokens'
    case 'aborted':
    case 'interrupted': return 'aborted'
    case 'error': return 'error'
    // A pre-step rejection — a hook deny, a policy plugin — discarded input
    // this epoch had claimed: the work was declined, not done.
    case 'blocked': return 'refusal'
    case undefined:
    case 'completed': return droppedUnrun ? 'aborted' : 'completed'
    default: return 'error'
  }
}
```

补充：本地 Agent 发生 `agent/error` 且之后没有提交 `turn/end` → 直接 `'error'`（`activation.ts:146-159`、`captureLocalResult` 的 `failureAt` 分支）；teardown 失败且仍有待处理输入时，即便 completed 也改写为 `'error'`（`manager.ts:1300-1303`）。

### 3.4 `diagnostic` 何时出现

`<NM>\dsh-subagent\src\activation.ts:192-199`：

```ts
function endingDiagnostic(ending: TurnEndReason | undefined): string | undefined {
  if (ending?.kind === 'error') {
    const { code, status } = ending.error
    return `Subagent failure (code: ${code}${status === undefined ? '' : `; HTTP status: ${status}`})`
  }
  if (ending?.kind === 'aborted' && ending.reason.kind === 'user') return 'The user stopped this subagent.'
  return undefined
}
```

即：仅在**账目轮次以 error 结束**（给出 code 与 HTTP status，不含 message）或**用户主动停止**时出现；上限 4096 UTF-8 字节（`out-of-process.ts:20-42`）。

### 3.5 失败/超时/取消时 `result` 是 resolve 还是 reject

- **子 Agent 层面的失败（模型错误、max-tokens、取消/中断、拒绝）→ resolve**，以 `stopReason` 表达。`types.ts:270-278`：
```ts
   * Resolves with the child's terminal {@link SubagentResult} when the run
   * settles. Does NOT reject on a child-level failure — a model/transport
   * failure resolves with `stopReason: 'error'` so the consumer maps it to an
   * `isError` tool result. Rejects on an infrastructure fault the seam cannot
   * represent as a stop reason.
```
- **reject 仅在**：(a) 结果捕获本身抛错（`manager.ts:1317-1318` `if (resultFailure === undefined) activation.result.resolve(result) else activation.result.reject(resultFailure.error)`）；(b) 启动阶段未发布就失败并回滚（`manager.ts:1152-1162`，此时 `startActivation()` 本身已经抛错，调用方拿不到 activation）。
- **启动期错误一律抛 `SubagentError`**（见 §4、§6 的 code），`dispose()` 的 teardown 失败独立 reject（`ACTIVATION_TEARDOWN_FAILED`），**不会替换已捕获的 result**（`manager.ts:1289-1319`）。
- 没有"超时"概念；超时由调用方自己的 `AbortSignal` → 表现为 `'aborted'`。

---

## 4. 并发容量 `capacityOf` 的来源、超限行为

### 4.1 配置项与默认值

`<NM>\dsh-subagent\src\index.ts:188-201`：
```ts
/** Host configuration for continuable subagent capacity. */
export interface Config {
  /** Maximum live children sharing uninterrupted continuable parent links; defaults to 8. */
  maxActiveSubagents: Volatile<number>
  /** Default delegation depth for tools without an explicit limit; defaults to 1. */
  maxDepth: Volatile<number>
}

export class SubagentRuntime extends TypertRemoteService {
  static Config = z.object({
    maxDepth: z.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER).default(1).volatile(),
    maxActiveSubagents: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(8).volatile(),
  })
```
`maxActiveSubagents` 在 `index.ts:238-240` 以 getter 实时读取；用户设置项在 **Plugins → Subagent** 页，section 名 `subagent`，字段名 `maxDepth`（≥0）与 `maxActiveSubagents`（≥1）——`<NM>\dsh-client-ui-settings-subagent\src\client\subagent-limits-card-controller.ts:9-13, 46-54`（`/** @param scope - The Host's `subagent` settings section. */`）。

### 4.2 `capacityOf` 的 running/limit 来源

`<NM>\dsh-subagent\src\manager.ts:971-986`：
```ts
  capacityOf(caller: Agent): SubagentCapacity {
    return {
      running: this.rootPools.get(this.rootOf(caller))?.size ?? 0,
      limit: this.maxActiveSubagents(),
    }
  }

  /** Share one capacity pool across every member of a subagent tree. */
  private rootPool(parent: Agent): ActivationPool {
    let pool = this.rootPools.get(parent)
    if (pool === undefined) {
      pool = new ActivationPool()
      this.rootPools.set(parent, pool)
    }
    return pool
  }
```
`running` = 该**subagent 树根**共享池中已占用槽位数（`ActivationPool.slots.size`，含 starting/resident/stopping 与外部子级，**不含根**）；`limit` = 当前配置值。读取不占槽（`types.ts:17-22`）。根 Agent 通过 `WeakMap` 持有池。

### 4.3 超限行为：不排队，直接抛 `ACTIVATION_LIMIT_REACHED`

预留发生在 materialize 之前（`<NM>\dsh-subagent\src\manager.ts:888-899`）：
```ts
  private materialize(inputs: MaterializeInputs): Promise<Activation> {
    this.assertAdmitting(inputs.root)
    inputs.signal.throwIfAborted()
    // Maintenance runs no work, so it does not compete for execution capacity.
    const releaseSlot = inputs.kind === 'local' && inputs.maintenance === true
      ? () => {}
      : this.rootPool(inputs.root).reserve(this.maxActiveSubagents())
    return this.materializeTracked(inputs, releaseSlot).catch((error: unknown) => {
      releaseSlot()
      throw error
    })
  }
```

`<NM>\dsh-subagent\src\activation.ts:16-41`：
```ts
export class ActivationPool {
  private readonly slots = new Set<symbol>()

  /** Slots reserved by starting, resident, or stopping children. */
  get size(): number {
    return this.slots.size
  }

  reserve(capacity: number): () => void {
    if (this.slots.size >= capacity) {
      throw new SubagentError(
        `subagent limit reached (active child limit: ${capacity}); wait for an existing child to finish `
        + 'or complete this work with the current agents',
        'ACTIVATION_LIMIT_REACHED',
      )
    }
    const slot = Symbol()
    this.slots.add(slot)
    return () => { this.slots.delete(slot) }
  }
}
```

**`subagent` 工具不排队**：`startActivation` 抛出 → 工具 `execute` 抛出 → 变成 errored tool result。README 明确（`<NM>\dsh-subagent\README.md:59`）：
> At capacity, creation or cold resume rejects with `ACTIVATION_LIMIT_REACHED` (browser prompts receive `subagent/delivery-unavailable`): wait for a child to finish or continue using the existing agents. Admission does not queue, because a parent waiting for descendants must not wait for its own occupied slot.

槽位在**资源释放完成后**才归还（`manager.ts:1304-1305` `this.resident.delete(childId); activation.releaseSlot()`）。调低上限不会杀掉已驻留子级，只是拒绝新接纳。

---

## 5. 取消与清理

### 5.1 `activation.dispose()` 做什么

receipt（`manager.ts:1360-1367`）：
```ts
  private receipt(activation: Activation): SubagentActivation {
    return {
      childId: activation.childId,
      name: agentAddress(activation.path, activation.childId),
      result: activation.result.promise,
      dispose: () => this.dispose(activation),
    }
  }
```
`dispose` → `close(activation, () => this.finishDisposal(activation, true))`（`manager.ts:923-934`，memoized，重复调用共享同一事务）。`finishDisposal(activation, stop=true)`（`manager.ts:1241-1320`）做的事：

```ts
      } else {
        if (stop) {
          activation.handle.agent.cancel({ kind: 'parent' })
          const idle = activation.handle.agent.whenIdle()
          await idle
          await this.flushFinalState(activation)
        }
        result = captureLocalResult(activation)
      }
...
      if (activation.kind === 'local') await activation.handle.dispose()
      else await (externalDisposal ?? activation.run.dispose())
...
    this.resident.delete(childId)
    activation.releaseSlot()
    const terminal: SubagentResult = failure === undefined ? result : { output: [], stopReason: 'error' }
    this.notifySettlement(activation, result)
    if (!activation.maintenance) {
      this.host.emitLifecycle('subagent/end', {
        ...this.runInfo(activation),
        stopReason: terminal.stopReason,
        ...terminal.output.length === 0 ? {} : { lastAssistantMessage: terminal.output },
      }, activation.root)
    }
    if (resultFailure === undefined) activation.result.resolve(result)
    else activation.result.reject(resultFailure.error)
    if (failure !== undefined) throw failure
```

即：**取消当前工作 → 等 idle → 刷盘 → 捕获结果 → 释放 Agent 句柄 → 从 resident 注册表移除 → 归还容量槽 → 通知父级 → 发 `subagent/end` → resolve `result`**；teardown 失败时 `dispose()` reject（`ACTIVATION_TEARDOWN_FAILED`），但 `result` 与父通知保留已捕获结果。

### 5.2 `interrupt` 的两种 authority

`<NM>\dsh-subagent\src\manager.ts:215-254`：
```ts
  interrupt(
    targetSessionId: SessionId,
    authority: SubagentInterruptAuthority,
  ): void {
    if (authority.kind === 'ancestor') {
      const caller = authority.agent
      if (this.ctx.agents.get(caller.id) !== caller) {
        throw new SubagentError(
          `interrupting "${targetSessionId}" requires the exact live ancestor agent`,
          'UNAUTHORIZED',
        )
      }
      if (caller.id === targetSessionId) {
        throw new SubagentError(
          `agent "${caller.id}" cannot interrupt itself`,
          'UNAUTHORIZED',
        )
      }
    }
    const activation = this.resident.get(targetSessionId)
    if (activation === undefined) return
    if (authority.kind === 'ancestor'
      && (this.rootOf(authority.agent) !== activation.root || !activation.ancestors.includes(authority.agent.id))) {
      throw new SubagentError(
        `subagent "${targetSessionId}" is not a live descendant of agent "${authority.agent.id}"`,
        'UNAUTHORIZED',
      )
    }
    // Disposal already stopped the target with a whole-Activation teardown;
    // a second cancel would be a redundant signal on a closing handle.
    if (activation.closing !== undefined) return
    const kind = authority.kind === 'user' ? 'user' : 'parent'
    if (activation.kind === 'local') {
      activation.handle.agent.cancel({ kind }, { keepInbox: true })
    } else {
      activation.controller.abort({ kind })
      // The settlement observer reports teardown failures.
      void this.dispose(activation).catch(() => undefined)
    }
  }
```

| | `{ kind: 'ancestor', agent }` | `{ kind: 'user' }` |
|---|---|---|
| 授权 | 调用方必须是**精确存活**的 Agent，且在目标的 `ancestors` 中、同一树根、不能是自身；否则 `UNAUTHORIZED` | 受信任的 Host/用户操作（Remote 面 `interruptByUser` 由 Gateway 校验目标 Session 权限） |
| 取消标签 | `cancel({ kind: 'parent' })` | `cancel({ kind: 'user' })` |
| 目标不存在 | 静默 no-op | 静默 no-op（"Absent, idle, and already-completed targets are accepted no-ops"） |
| 效果 | **fire-and-return**：只发取消信号；保留 Activation、未领取的 inbox、已发布的后代；已领取的工作不重排；idle 后一次 waking send 恢复停放的 FIFO 队列 | 同左；本地子级同样保留 Activation（可继续 `send_message`） |
| 外部 provider | abort controller + `dispose()`（永久停止） | 同左 |

`interrupt_agent` 工具即 `{ kind: 'ancestor', agent: caller }`（`<NM>\dsh-tool-subagent-control\src\index.ts:148-159`）。

### 5.3 子 Agent 结束后是否从注册表移除？Session 是否保留？

- **是**，自然结算或 dispose 都会 `this.resident.delete(childId)`（`manager.ts:1304`）并 `handle.dispose()`（Agent 离开 `ctx.agents`）。自然结算路径：`watchLocalSettlement`（`manager.ts:1172-1221`）在 idle + 无待处理输入 + 最终 flush 后以 `finishDisposal(activation, false)` 关闭（不强制 stop）。
- **Session 保留且可恢复/可继续**：结算前 `flushFinalState` 尽力刷盘（`manager.ts:1348-1357`）；父级 catalog 条目（`subagent/catalog` 事件）是持久的；之后 `sendMessage` / `prompt` / `selectModel` 目标不在 resident 时走 `restoreTarget` **冷恢复**（只恢复目标本身，祖先保持离线）：`manager.ts:1426-1492`。
- 冷恢复要求：`sessionPersistence` + `sessionQuery`（`manager.ts:1566-1587`），否则 `PERSISTENCE_UNAVAILABLE` / `CONTINUATION_UNAVAILABLE`；描述符损坏 → `NOT_RESUMABLE`。
- 父级可见性：`list_agents` 仍列出已完成的 continuable 子级（`activity: 'inactive'`），因为它读的是持久 catalog 投影（`<NM>\dsh-tool-subagent-control\src\list-agents.ts:91-108`）。
- 整棵树停止用 `ctx.subagents.drainDescendants([root])`（`index.ts:442-447`、`manager.ts:310-319`），**不是**单个 activation 的 `dispose()`；`drainDescendants` 只接受精确存活的树根。

---

## 6. 递归深度 `maxDepth`

### 6.1 语义与默认值

- 默认值 **1**，来自 `SubagentRuntime.Config.maxDepth`（`index.ts:199`）；用户设置项 `subagent.maxDepth`（≥0）。
- `ctx.subagents.resolveMaxDepth(configured)`（`index.ts:247-253`）：`configured` 显式数值 → 直接用；`'provider-managed'` → `undefined`（不发 cap）；省略 → 读当前 Host 设置并 `assertSubagentMaxDepth`。
- `maxDepth` 是**子级深度的绝对上限**：`childDepth = delegationDepthOf(parent) + 1`，要求 `childDepth <= maxDepth`（`types.ts:192-198`、`child-agent.ts:49-58`）：

```ts
export function resolveChildDepth(parent: Agent, maxDepth: number | undefined): number {
  const childDepth = delegationDepthOf(parent) + 1
  if (!Number.isSafeInteger(childDepth)) {
    throw new SubagentError('subagent child depth exceeds the safe-integer range', 'INVALID_DEPTH')
  }
  if (maxDepth !== undefined && childDepth > maxDepth) {
    throw new SubagentDepthError(childDepth, maxDepth)
  }
  return childDepth
}
```
`SubagentDepthError` 的 `code` 是 `DEPTH_EXCEEDED`（`child-agent.ts:31-37`）。

- 深度来源（`<NM>\dsh-subagent\src\depth.ts:29-37`）：`Math.max(session.header.delegationDepth ?? 0, agent.options.subagentDepth ?? 0)`，header 持久化且单调（恢复的子级不能当作顶层）。
- **`maxDepth: 0`** = 禁止任何委派（根 depth 0 → child depth 1 > 0 → `DEPTH_EXCEEDED`）；**`maxDepth: 1`** = 只允许直接子级（子级再委派时 child depth 2 > 1 被拒）。README：`<NM>\dsh-subagent\README.md:49`。
- 工具层在达到上限时**仍保持工具可见**，但会往 runtime-context 加提示（`<NM>\dsh-tool-subagent\src\index.ts:382-394`）：
```ts
      return `Delegation depth for \`${toolName}\`: current ${depth}, maximum ${maxDepth}, remaining levels 0.`
        + ` Do not call \`${toolName}\` at this depth; carry out the work directly.`
```
- `assertSubagentMaxDepth`（`depth.ts:43-51`）：必须是非负安全整数，否则 `TypeError`（`startActivation` 入口 `index.ts:280` 会校验）。
- `maxDepth` 需要 provider 的 `depthLimit` 能力，否则 `UNSUPPORTED_CAPABILITY`（`index.ts:668`）。

### 6.2 子 Agent 是否默认拥有 `subagent` / `workflow` 工具

**是——只要父级当前 preset 组装里包含它们**。Web/Desktop 的 `standard` preset 在 `delegation` group 里挂载了全部委派工具：

`<NM>\dsh-web-app\presets\standard.patch.yml:86-113`
```yaml
          - id: delegation
            name: cordis:group
            group: true
            isolate:
              workflowEngine: true
            config:
              - id: tool-subagent-control
                name: '@deepseek-ai/dsh-tool-subagent-control'
                config:
                  interrupt: false
              - id: tool-subagent
                name: '@deepseek-ai/dsh-tool-subagent'
                config:
                  provider: spawn
                  toolName: subagent
                  modelSelection: true
                  modelDiscovery: true
              - id: tool-subagent-fork
                name: '@deepseek-ai/dsh-tool-subagent'
                config:
                  provider: fork
                  toolName: subagent_fork
              - id: workflow-ptc
                name: '@deepseek-ai/dsh-workflow-ptc'
                config:
                  provider: spawn
              - id: tool-workflow
                name: '@deepseek-ai/dsh-tool-workflow'
```

未显式指定 `agentPreset` 时，子 Agent **加入父级当前的 preset generation**（`<NM>\dsh-subagent\src\child-agent.ts:182-198`）：
```ts
export function applyChildComposition(
  childCtx: Context,
  parent: Agent | undefined,
  composition: ChildComposition,
): void | Promise<void> {
  if (composition.agentPreset !== undefined) {
    const presets = childCtx.get('agentPresets')
    if (presets === undefined) {
      throw new SubagentError('selecting a child agent preset requires the agent-presets service', 'PRESET_UNAVAILABLE')
    }
    return presets.mount(childCtx, composition.agentPreset).then(() => {
      applyChildOverrides(childCtx, composition)
    })
  }
  if (parent !== undefined) childCtx.get('agentPresets')?.composeFrom(childCtx, parent.ctx)
  applyChildOverrides(childCtx, composition)
}
```
（`composeFrom` 见 `<NM>\dsh-agent-preset-registry\src\index.ts:340-354`：子级 join 父级**同一个 revision**。）

因此：depth=1 的子 Agent **能看到** `subagent` / `subagent_fork` / `workflow` / `send_message` / `list_agents` / `wait_agent`，但：
- `subagent` / `subagent_fork` 在默认 `maxDepth=1` 下调用会得到 `DEPTH_EXCEEDED` 错误结果（runtime 强制，`<NM>\dsh-tool-subagent\README.md:64`）。
- **注意**：`workflow` 引擎的 `agent()` 子级（`<NM>\dsh-workflow-ptc\src\host.ts:215-242`）**不传 `maxDepth`**，因此它不受 `maxDepth` 限制，只受共享容量池与 workflow 自身 `maxConcurrentAgents` / `maxTotalAgents`（`AGENT_CAP`，`<NM>\dsh-workflow-ptc\src\runtime.ts:140-190`）限制。

### 6.3 插件如何禁止自己的子 Agent 再创建下级

1. **`maxDepth`**（最直接，需 provider `depthLimit`）：`startActivation({ ..., maxDepth: 1 })` —— 子级 depth 1，再委派 → `DEPTH_EXCEEDED`。
2. **`agentPreset`（仅 spawn）**：挂一个不含 `tool-subagent*` / `tool-workflow` 的 preset（如 `dsh-creation-recommendations` 用 `agentPreset: 'cordis'`）。
3. **`ctx.tools.restrict` 在 `agent.ctx`（子级 scoped context）上**：`<NM>\dsh-tools\src\index.ts:273-296`
```ts
  restrict(filter: ToolRestriction): () => void {
    const scope = scopeOf(this.ctx)
    if (scope === undefined) {
      throw new Error('tools.restrict() requires a scoped context (agent.ctx): a context-global restriction would mask every agent — deny the tool for the intended agent instead')
    }
    ...
    if ([...allow ?? [], ...deny ?? []].includes(RUN_CODE_NAME)) {
      throw new Error(`tools.restrict() cannot name reserved PTC program entry "${RUN_CODE_NAME}"; restrict the tools programs call instead`)
    }
    const known = this.names(scope).restrictable
    const unknown = (allow ?? []).filter(name => !known.has(name))
    if (unknown.length > 0) {
      throw new Error(`tools.restrict() names unknown inherited tool${unknown.length > 1 ? 's' : ''} ...`)
    }
    return this.layers.effect(this.ctx, layer => layer.restrictions.append(compiled), { label: 'tools.restrict()' })
  }
```
   注意：`deny` 可写尚不存在的名字（提前拒绝），`allow` 只能写已继承的名字；限制在 scope dispose 时解除；`run_code` 不可被限制。子 Agent 内的插件可用 `childCtx.tools.restrict({ deny: ['subagent', 'subagent_fork', 'workflow'] })`（`childCtx` 即 `setup(childCtx, child)` 的第一个参数，见 `manager.ts:1019-1045`）。

---

## 7. 子 Agent 的工具与权限继承

### 7.1 工具

- 子 Agent 由 `this.ownerCtx.agents.create/resume({ agentOptions, signal, setup })` 创建（`manager.ts:1046-1063`），其 `agent.ctx` 是 manager owner scope 的子 scope，因此**能看到 host plane（全局层）注册的工具**；preset 组装（§6.2）再叠加 preset 内工具。
- `standard` preset 的工具清单（`<NM>\dsh-web-app\presets\standard.patch.yml`）：`tool-bash`/`tool-pwsh`（按平台二选一）、`tool-fs`、`tool-fs-search`、`tool-jobs`、`tool-schedule`、`skill-filesystem`（含 `customSkillDirs`）+ `tool-skill`、`command-goal`/`tool-goal`、plan-mode、compaction 组、delegation 组、`tool-ask-user`、`tool-todo`、`tool-web`、`tool-cordis`、`present`、`tool-document`、`tool-plugin-manager`。
- 子级若显式指定 `agentPreset`，则用该 preset 的工具集（`presets.mount(childCtx, id)`）。
- 冷恢复时还会重放历史 descriptor 里的 `toolFilter`：`child-agent.ts:206-213` `if (composition.toolFilter !== undefined) childCtx.tools.restrict(composition.toolFilter)`。

### 7.2 沙箱 / 审批策略（**不继承父级审批，而是被钉死**）

`<NM>\dsh-subagent\src\child-agent.ts:244-274`：
```ts
export function captureDelegatedPolicyOverrides(parent: Agent): DelegatedPolicyOverrides {
  const preset = parent.ctx.get('permissionPresets')?.current(parent.session)
  return {
    permissionPreset: preset === 'auto' || preset === 'danger-full-access' ? preset : undefined,
    sandboxMode: parent.ctx.get('sandboxPolicy')?.overrideOf(parent.session),
    approvalPolicy: parent.ctx.get('approval') === undefined ? undefined : 'never',
  }
}

export function appendDelegatedPolicyOverrides(
  childSession: Session,
  overrides: DelegatedPolicyOverrides,
): void {
  if (overrides.sandboxMode !== undefined) {
    childSession.append('sandbox/mode', { mode: overrides.sandboxMode, source: 'delegation' })
  }
  if (overrides.approvalPolicy !== undefined) {
    childSession.append('approval/policy', { policy: overrides.approvalPolicy, source: 'delegation' })
  }
  if (overrides.permissionPreset !== undefined) {
    childSession.append('permission/preset', { preset: overrides.permissionPreset })
  }
}
```
即：父级**显式**的 sandbox override 被继承；`auto` / `danger-full-access` 权限预设被继承；**审批策略固定为 `'never'`**（子级需要审批的操作被自动拒绝——这正是本会话 system prompt 里那段"operations that require approval are rejected automatically"的来源）。策略事件以 `source: 'delegation'` 追加在子级日志里（`manager.ts:1031`）。

### 7.3 cwd

- 解析（`manager.ts:510-516`）：显式绝对路径直接用；否则 `resolve(await ctx.workingDirectory.ensure(parent, signal), request.cwd ?? '.')`（相对路径相对父当前目录）。
- 设置（`manager.ts:1032-1037`）：`await workingDirectory.set(child, create.cwd, inputs.signal)`；子级 header 也带父级 `cwd`（`child-agent.ts:135`）。
- 工具不传 `cwd`，所以子级与父级同目录；Host 插件可传（如 creation-recommendations 传 `cwd: sourceDirectory`）。

### 7.4 模型：`agentOptions` 与 `subagentModelSelection`

- 基线 = 父级当前模型选择 + 父级 `maxTokens`（`<NM>\dsh-subagent\src\child-agent.ts:67-112`）：
```ts
export function parentAgentOptionsForDelegation(parent: Agent): AgentOptions {
  const { provider: _createdProvider, model: _createdModel, reasoningEffort: _createdReasoningEffort, ...createdOptions } = parent.options
  return { ...createdOptions, ...parent.model.current() }
}

export function resolveChildAgentOptions(parent, requested, childDepth): AgentOptions {
  ...
  const resolved: AgentOptions = {
    ...parentProvider !== undefined ? { provider: parentProvider } : {},
    ...parentModel !== undefined ? { model: parentModel } : {},
    ...parentReasoningEffort !== undefined ? { reasoningEffort: parentReasoningEffort } : {},
    ...parentMaxTokens !== undefined ? { maxTokens: parentMaxTokens } : {},
    ...requested,
    subagentDepth: childDepth,
  }
  const routeChanged = resolved.provider !== parentProvider || resolved.model !== parentModel
  if (routeChanged && requested?.reasoningEffort === undefined) delete resolved.reasoningEffort
  return resolved
}
```
- 子级自己的 `model/selection` 事件在发布前追加（`manager.ts:1030`），之后用子级自己的 `agent.model`。
- 显式覆盖：调用方传 `agentOptions: { provider, model, reasoningEffort?, maxTokens? }`（需 provider `agentOptions` 能力）；显式 route 若被 manager 看到，会先 `llm.resolveCallConfig` 校验（`manager.ts:371-374`、`727-738`）。
- `ctx.subagentModelSelection`（Host 设置，`<NM>\dsh-tool-subagent\src\model-selection-settings.ts:33-71`）：
  - `enabled`（默认 false）、`allowedModels: {provider, model}[]`、`defaultModel?: {provider, model}`，全部 volatile。
  - `allowedRoutes()`：未启用返回 `undefined`（此时显式选择只允许父级当前 route）；启用但路由为空/重复 → `INVALID_MODEL_SELECTION_SETTINGS`。
  - `defaultRoute()`：无 route 字段的委派，若工具实例开启 `modelSelection` 且无工具/Provider 默认，则用该 route 覆盖父级继承。
  - 工具侧合并与鉴权：`<NM>\dsh-tool-subagent\src\model-selection.ts:126-175`（`requestedAgentOptions` / `assertAllowedModelSelection`，违规 `MODEL_ROUTE_NOT_ALLOWED` / `MODEL_SELECTION_DISABLED` / `ToolArgsError`）。
  - Provider 自带静态默认：`SubagentProvider.agentRouteDefaults`（`types.ts:306-312`）。

### 7.5 `agentPreset` 对子 Agent 的作用

- 仅 `spawn` 支持（`agentPreset: true` 且 `inheritsParentContext === false`；`index.ts:659`）。
- 省略 → `composeFrom(childCtx, parent.ctx)`：子级加入父级当前 preset revision（包含 persona / 工具 / instructions 等全部插件行）。
- 显式 id → `presets.mount(childCtx, id)`：挂载当前可用 revision，并在子级日志追加 `agent-preset/selected`（`manager.ts:1022-1028`）；子级 header `meta.agentPreset` 记录（`child-agent.ts:127-144`）。
- 冷恢复：从子级 `agentPreset` 投影或 header 读取，**不读创建者当前组装**（`manager.ts:1463-1484`）。

---

## 8. 用量统计：如何读取一个子 Agent 的 token 用量

### 8.1 事件层：`assistant/message` 的 `usage`

`<NM>\dsh-token-meter\src\usage-projection.ts:82-86`
```ts
function usageOf(event: SessionEvent): TokenUsage | undefined {
  if (event.type === 'assistant/message' && event.data.usage !== undefined) return event.data.usage
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return undefined
  return lastAssistantStreamChunk(event.data.stream, 'usage')?.usage
}
```
`TokenUsage` 字段：`inputTokens`、`outputTokens`、可选 `cacheReadTokens` / `cacheWriteTokens` / `reasoningTokens` / `totalTokens`（`turn-usage.ts:81-124`）。

### 8.2 投影层（推荐）：`tokenUsage` 投影

`<NM>\dsh-token-meter\src\usage-projection.ts:111-144`（注册于 `dsh-token-meter/src/index.ts:105`）：
```ts
export const tokenUsageProjectionDefinition = {
  key: 'tokenUsage',
  stateVersion: 2,
  stateSchema: tokenUsageStateSchema,
  init: () => ({ totals: zeroBuckets(), last: null }),
  apply: (state, event) => {
    if (event.type === 'llm/retry-started') { ... }
    if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return state
    const sample = usageOf(event)
    if (sample === undefined) return state
    const { turn, step } = event.data
    ...
    return { totals: addReplacing(state.totals, previous, buckets), last: { turn, step, buckets } }
  },
  wire: { viewSchema: projectionSchema, view: state => state.totals },
} satisfies ProjectionDefinition<'tokenUsage', TokenUsageState>
```
wire view = `{ uncachedInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }`（累计值，重试替换不重复计）。

### 8.3 可用代码路径

**(a) 存活 Session**：`ctx.sessions.get(childId)`（`<NM>\dsh-session\src\store.ts:77-82`）→ `ctx.tokenMeter.measure(session)`（压力/估算，`dsh-token-meter/src/index.ts:150`）或自行遍历 `session.eventAt(seq)` / `readEvents`。

**(b) 冷 Session（子 Agent 已结束）**：
```ts
using obs = await ctx.sessionQuery.observeSession(childId, { signal })
const usage = obs.projections?.values.tokenUsage   // { uncachedInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }
```
（`observeSession` 签名：`<NM>\dsh-session-query\src\index.ts:159-164`；`SessionObservation.projections?: ProjectionSnapshot`、`inheritedEventCount`、`events`（deprecated）见 `observation.ts:17-52`。子 Agent 的 `subagentCatalog` / `subagent` / `subagentTiming` 投影也在 `projections.values` 里。）

**(c) 单轮精确用量**：`deriveTurnTokenUsage(events)`（`<NM>\dsh-token-meter\src\turn-usage.ts:178-274`）——输入 `turn/start`…`turn/end` 的事件；任何边界缺失/矛盾都返回 `undefined`。

**(d) `dsh-session-stats` 不含 token**（`<NM>\dsh-session-stats\src\types.ts:24-41`：只有 `turns/steps/llmMs/toolMs/ttftMs/ttftSteps/decodeMs/decodeTokens`），别用它算 token。

> 注意：`dsh-subagent` 自身**不**汇总用量；`SubagentResult` 里没有 usage 字段。要统计必须自己读子级 Session / 投影。

---

## 9. 消息传递

### 9.1 `ctx.subagents.sendMessage(sender, targetId, content, { signal })`

`<NM>\dsh-subagent\src\index.ts:384-391` + `manager.ts:582-598`：
```ts
  async sendMessage(sender: Agent, targetId: SessionId, content: ContentBlock[], options: SubagentSendMessageOptions): Promise<MessageId> {
    options.signal.throwIfAborted()
    const root = this.rootOf(sender)
    if (sender.id === targetId) throw new SubagentError('send_message requires another agent in the subagent tree', 'UNAUTHORIZED')
    this.assertAdmitting(sender)
    const message = createAgentMessage(sender, agentAddress(this.pathOf(sender, root), sender.id), content)
    const activation = this.resident.get(sender.id)
    return this.deliverToMember(root, targetId, [...message.content], {
      signal: options.signal, delivery: 'steer', source: message.source,
      authorize: () => { this.assertAdmitting(sender) },
      onAccepted: () => {
        if (activation?.kind === 'local' && activation.ancestors.at(-1) === targetId) {
          activation.omitClosingText = true
        }
      },
    })
  }
```
语义：同一棵 subagent 树内的 root 与 resident continuable 成员互发；内容前缀 `Agent <sender name> sent a message: `，source `{ kind: 'agent-message', form: 'relay', senderSessionId }`；delivery 固定 `'steer'`（运行中的目标在下一步收到，空闲目标开启新轮）；**只有冷目标会被恢复**（`restoreTarget`，祖先保持离线）；取消只作用于 inbox 接受之前，接受后不可撤回；返回接受的消息 id。`send_message` 工具先 `resolveName(caller, args.agent, signal)` 解析名字（`lead` / 路径 / Session id）。

### 9.2 `ctx.subagents.prompt`（`@Remote`）

`<NM>\dsh-subagent\src\index.ts:488-530`——浏览器/人类向**某个子 Session** 投递消息：
- `@Remote({ name: 'prompt', resources: { session: request => request.childSessionId } })`，Gateway 先校验目标 Session 权限。
- 请求体 `SubagentPromptRequest`（`control-types.ts:78-92`）：`requestId`（客户端铸造、持久化在消息上）、`childSessionId`、`delivery: 'queue' | 'steer'`、`content: PromptContentPart[]`、可选 `clientTimeZone`。
- 图片先经 `ctx.attachments.admitPromptContent` 持久化再投递；子级模型不支持图片 → `subagent/attachment-invalid`。
- 冷恢复在容量满时 → `subagent/delivery-unavailable`；其他错误码见 `control-types.ts:128-146`。
- 另一 Remote 面：`interruptByUser(childSessionId)`（`index.ts:541-550`，内部 `interrupt(id, { kind: 'user' })`）、`selectModelByUser(request, signal)`（`index.ts:563-578`）。

### 9.3 `listDescendants(rootSessionId, signal?)`

`index.ts:465-467` → `list-children.ts`：递归读取可达父级 catalog（`subagentCatalog` 投影），稳定前序；每行带 `parentId`、`depth`（直接子级为 1）、`path`（全名）；外部子级是叶子；unknown 模式产生 `unsupported` 诊断；读不到的分支产生 `corrupt` / `unavailable` 诊断并只停止该分支；根读失败/缺服务/取消 → 整体 reject。不会激活 Agent，不发现普通 Session fork 之下的子级。`list_agents` 工具即 `rootOf(parent)` + `listDescendants(root.id)` + `capacityOf(parent)`（`list-agents.ts:91-108`）。

---

## 10. `subagent/start` / `subagent/end` 事件 payload

声明（`<NM>\dsh-subagent\src\index.ts:139-171`）：
```ts
    'subagent/provider-added'(provider: SubagentProvider): void
    'subagent/provider-removed'(name: string): void
    'subagent/start'(this: Scoped<SubagentRuntime>, info: SubagentRunInfo): void
    'subagent/end'(this: Scoped<SubagentRuntime>, info: SubagentRunEndInfo): void
```
（均为 `@mode emit`；start/end 以**树根**为 scope 载体，root-scoped 监听者能看到整棵树的激活。）

`SubagentRunInfo` / `SubagentRunEndInfo`（`<NM>\dsh-subagent\src\types.ts:103-132`）：
```ts
export interface SubagentRunInfo {
  /** Unique identity shared by one residency epoch's start/end pair. */
  readonly runId: SubagentRunId
  /**
   * Provider name recorded when the child was first created, retained even
   * after that provider is unregistered.
   */
  readonly provider: string
  /** Durable direct creator, independent of the live subagent tree root. */
  readonly parentSessionId: SessionId
  /** The child agent's id. */
  readonly id: SessionId
  /** Whether this activation owns a local Agent, fixed at publication. */
  readonly local: boolean
}

export interface SubagentRunEndInfo extends SubagentRunInfo {
  /** The terminal stop reason. */
  readonly stopReason: SubagentResult['stopReason']
  /**
   * The child's final assistant output, selected by the same rule as
   * {@link SubagentResult.output}; absent on infrastructure rejection or when
   * the child produced none.
   */
  readonly lastAssistantMessage?: readonly ContentBlock[]
}
```
构造与发布：`manager.ts:1130-1138`（`runInfo`）、`1119`（start，在 resident + inbox 监听之后发布）、`1310-1316`（end，**在资源释放与父通知之后、result 交付之前**）。`subagent/start` 期间 in-process 子级的 `ctx.agents.get(info.id)` 已可解析。维护性恢复（为选模型）不发 start/end。监听器异常被逐个隔离（`lifecycle.ts:39-62`）。

---

## 11. 结果文本提取与 `outputSchema` 校验

### 11.1 如何可靠取出最终文本 / JSON

- `result.output` 是 `readonly ContentBlock[]`（最后一条非空 assistant 消息的完整 content），**可能包含非 text block**（thinking / tool_use 等）。取纯文本：
```ts
const text = result.output
  .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
  .map(b => b.text)
  .join('')
```
（父通知里用的就是同一过滤：`continuation-messages.ts:152-154` `terminal.output.flatMap(block => block.type === 'text' && block.text.length > 0 ? [block] : [])`。）
- 想要 JSON：优先用 `result.structured`（当请求了 `outputSchema`）；否则自己 `JSON.parse` 文本。
- **先判 `stopReason`**：非 `'completed'` 时 `output` 可能不完整（`types.ts:257`）。请求了 schema 但未捕获到时，provider 会把 `stopReason` 降级为 `'error'`（`activation.ts:220`），所以 `structured === undefined && stopReason === 'error'` 是"没交卷"的典型信号。

### 11.2 `outputSchema` 是否由服务端强制校验 —— 是，两处

1. **启动时**校验 schema 本身（`index.ts:286` `if (spec.outputSchema !== undefined) assertObjectJsonSchema(spec.outputSchema)`）。`assertObjectJsonSchema`（`<NM>\dsh-tools\src\json-schema.ts:397-405`）要求：只用强制子集（`type`/`oneOf`/`properties`/`required`/`additionalProperties`/`items`/`enum`/`const` + 注解 `description`/`title`/`default`/`examples`），且**根必须是 `type: 'object'`**；否则抛 `JsonSchemaError`（code `UNSUPPORTED_SCHEMA`，列出全部违规路径）。不支持 `$ref`、`type` 数组、`pattern` 等。
2. **子 Agent 调用 `structured_output` 时**校验参数（`structured.ts:96-110`）：`const violations = validateJsonSchemaValue(schema, args); if (violations.length > 0) throw new ToolArgsError(violations)` → 模型可在同一轮重试；`validateJsonSchemaValue` 实现在 `json-schema.ts:654-656`（`required`、类型、`enum`/`const`、`additionalProperties: false`、exact-one `oneOf`、lossless JSON）。
3. 提交只认权威 `tools/result`（`result.isError` 则丢弃）。

---

## 12. Host 插件可直接照抄的真实调用

### 12.1 范例 A：`dsh-creation-recommendations`（reserved childId + agentPreset + cwd + outputSchema + 取消）

`<NM>\dsh-creation-recommendations\src\index.ts:273-315`
```ts
      const activation = await this.ctx.subagents.startActivation({
        provider: 'spawn', label: proposal.title, delivery: 'caller', signal, childId,
        parent: agent, agentPreset: 'cordis', cwd: sourceDirectory,
        prompt: [{ type: 'text', text: JSON.stringify({ /* … */ }) }],
        outputSchema: { type: 'object', properties: { ready: { type: 'boolean' } }, required: ['ready'], additionalProperties: false },
      })
      let disposing: Promise<void> | undefined
      const stop = () => {
        disposing ??= activation.dispose()
        void disposing.catch((error: unknown) => { this.ctx.logger.warn('Creator cleanup failed: %s', String(error)) })
      }
      signal.addEventListener('abort', stop, { once: true })
      try {
        if (signal.aborted) stop()
        const result = await activation.result
        signal.throwIfAborted()
        if (result.stopReason !== 'completed' || !z.object({ ready: z.literal(true) }).safeParse(result.structured).success) {
          throw new CreationRecommendationError('The Creator did not finish the plugin.', 'CREATION_INCOMPLETE')
        }
      } finally {
        signal.removeEventListener('abort', stop)
        await (disposing ?? activation.dispose())
      }
```

### 12.2 范例 B：`dsh-workflow-ptc`（并行多子级 + caller delivery + 逐个 dispose）

`<NM>\dsh-workflow-ptc\src\host.ts:215-269`
```ts
  private async startChild(request: ChildStartRequest): Promise<PtcJsonValue> {
    this.requireActive()
    const callId = ++this.started
    const run = await this.subagents.startActivation({
      provider: this.provider,
      label: `${this.meta.name} child ${callId}`,
      delivery: 'caller',
      signal: this.controller.signal,
      cwd: await this.cwd,
      prompt: [{ type: 'text', text: request.prompt }],
      parent: this.parent,
      ...request.schema === undefined ? {} : { outputSchema: request.schema },
      ...request.provider === undefined && request.model === undefined ? {} : {
        agentOptions: {
          ...request.provider === undefined ? {} : { provider: request.provider },
          ...request.model === undefined ? {} : { model: request.model },
        },
      },
    })
    const record: ChildRecord = { callId, run }
    this.children.set(callId, record)
    // A provider can publish after the signal fired while startup was pending.
    if (this.controller.signal.aborted) {
      await this.disposeChild(record)
      throw new Error('workflow child started after cancellation')
    }
    return { callId, childId: run.childId }
  }

  private async childResult(record: ChildRecord): Promise<PtcJsonValue> {
    const signal = this.controller.signal
    signal.throwIfAborted()
    const aborted = Promise.withResolvers<never>()
    const onAbort = (): void => { aborted.reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const result = await Promise.race([record.run.result, aborted.promise])
      return json({
        output: result.output,
        stopReason: result.stopReason,
        ...result.structured === undefined ? {} : { structured: result.structured },
      })
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  private disposeChild(record: ChildRecord): Promise<void> {
    record.disposal ??= Promise.resolve().then(() => record.run.dispose()).catch((error: unknown) => {
      this.ctx.logger.warn(`workflow-ptc: child dispose failed: ${renderThrown(error)}`)
    }).finally(() => { this.children.delete(record.callId) })
    return record.disposal
  }
```
> 并行 = 在同一个 assistant message / 同一段代码里**先全部 `startActivation`，再各自 `await result`**；共享容量池决定能同时跑几个（默认 8）。

### 12.3 官方文档里的最小片段（注意：已被后续版本修正为扁平字段）

`<NM>\dsh\docs\upgrade-guide\v0.2.1-alpha.1\subagent-activations\guide.md:37-48` 用的是旧 `request: { … }` 嵌套；`<NM>\dsh\docs\upgrade-guide\v0.2.1-rc.2\subagent-activation-options\guide.md:12-16` 明确：`SubagentActivationSpec` 的字段必须**平铺**在 `startActivation()` 的对象上，嵌套 `request` 已移除。以 §12.1 / §12.2 与 `types.ts:37-54` 为准。

### 12.4 最小可用骨架（依据上述源码综合，字段名均为真实 API）

```ts
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'

async function runChildren(ctx: Context, parent: Agent, prompts: string[], signal: AbortSignal) {
  // 1) 并行启动（同一棵树共享容量；超限抛 SubagentError code 'ACTIVATION_LIMIT_REACHED'）
  const activations = await Promise.all(prompts.map((text, i) => ctx.subagents.startActivation({
    provider: 'spawn',                       // 或 'fork'（继承父已完成轮次）
    label: `task ${i + 1}`,
    // name: 'reviewer',                     // 可选；省略则 agent-1, agent-2…
    // childId: brandString<SessionId>(randomUUID()),  // 可选预留 id（仅本地 provider）
    prompt: [{ type: 'text', text }] as ContentBlock[],
    parent,                                  // 必须是精确存活的父 Agent
    signal,                                  // 只取消"发布前"的工作
    delivery: 'caller',                      // 'parent' 会给父模型发完成通知
    // cwd: '/abs/dir',
    // agentPreset: 'my-preset',             // 仅 spawn
    // agentOptions: { provider, model, reasoningEffort, maxTokens },
    // outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
    maxDepth: 1,                             // 需要 provider capabilities.depthLimit
  })))

  // 2) 等待结果（子级失败/取消是 resolve + stopReason，不是 reject）
  const results = await Promise.all(activations.map(async a => {
    try { return await a.result } finally { await a.dispose().catch(() => {}) }
  }))

  // 3) 取文本 / 结构化
  return results.map(r => ({
    stopReason: r.stopReason,
    text: r.output.filter(b => b.type === 'text').map(b => b.text).join(''),
    structured: r.structured,
    diagnostic: r.diagnostic,
  }))
}
```

---

## 13. 需要亲自复核的 3 个位置

1. `<NM>\dsh-subagent\src\manager.ts:1241-1320`（`finishDisposal`）—— 结算顺序、result resolve/reject 条件、`subagent/end` 发布时机、teardown 失败与 result 的关系，全部在这里。
2. `<NM>\dsh-subagent\src\manager.ts:888-899` + `<NM>\dsh-subagent\src\activation.ts:16-41` —— 容量预留/超限 `ACTIVATION_LIMIT_REACHED` 与槽位归还。
3. `<NM>\dsh-subagent\src\child-agent.ts:49-58 / 91-112 / 182-214 / 244-274` —— 深度上限、子模型继承、preset 组装、审批策略钉死为 `'never'`。
