# DeepSeek Harness 0.3.0-rc.4 — Web Client 插件扩展机制研究报告

> 面向"纯 JavaScript、手写 `client.js`（非 TS 构建产物）"的第三方插件。
> 所有结论来自已安装源码原文；每条给出 **绝对路径 + 行号 + 原文摘录**。
> 运行环境：`C:\Users\a\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh`（下称 `<DSH>`）。
> 包根：`<DSH>\node_modules\@deepseek-ai\`（下称 `<PKG>`）。
> 实时数据来自本机运行中的 Client（`cordis_inspect` platform=client，只读）：`Slots.listSubTree`、`Theme.listTokens`、`Builtin.listBuiltins`、`Service.listService`、`Event.listEvents`。

---

## 0. 结论速览

| 问题 | 结论 |
|---|---|
| 完整页面 | `main`（keyed, root，key 自定义）+ `sidebar.panellist`（list, root，id = 同一个 key）+ `ctx.get('layout').selectPanel(key)`。无 URL 路由。 |
| 侧边栏入口 | `sidebar.panellist`（图标行）/ `sidebar.footer.action` / `sidebar.panellist.actions`（More 菜单） |
| 会话右侧面板/标签页 | `ctx.get('sidebarRightTabs').register(definition)` + `sidebar.right.pane.tab`（keyed by definition.id）+ 可选 `sidebar.right.pane.tab.title`；打开用 `ctx.get('sidebarRight').openTab(kind, opts)` |
| 每轮末尾按钮 | `conversation.chat.turnTail`（list, session，owner = `{ turn, seq, openFile }`） |
| 输入框上下 dock | 上：`conversation.input.dock`（owner = `{ session, input }`）；下：`conversation.composer.dock`（无 owner）；工具行：`conversation.input.left` / `conversation.input.right` |
| 全局浮层 | `shell.overlay`（list, root，无 owner，click-through） |
| 聊天自定义行 | `ctx.get('uiConversation').events.register(definition)`（`target: 'chat'`）+ `conversation.chat.node`（keyed by `node.kind`） |
| 插件设置页 | `settings.section`（list, root，owner = `{ close }`）+ `settings.section.icon`；或 `plugins.bundle.config` / `plugins.row.config`（keyed） |
| Client→Host 最小方案 | **本版本 `ctx.get('connection')` 没有 `.api`/`.fetch`**，只有 `rpc.call(channel, endpoint, payload)` 与 `openWebSocket(path)`。自建通道：Host `ctx.connection.rpc.handle('/my-plugin', handler)` ↔ Client `ctx.get('connection').rpc.call('/my-plugin', 'method', payload)` |
| `ctx.remote.<ns>.<method>()` | 由生成描述符 `$mount` 安装，**无 Proxy**；纯 JS 插件不能为自己的 Host 方法生成描述符，但可以直接调用已挂载命名空间（如 `ctx.get('remote').schedule.catalog()`） |
| Host→Client 推送 | ① 自建 WebSocket（`webServer.registerUpgrade` + `connection.openWebSocket`）② 轮询 `rpc.call` ③ `ctx.remote.$on(event)`（**仅白名单事件**，第三方事件不在内） |
| 主题 | token 前缀 `--dsw-alias-*`（另有 `--dsw-specific-*`、`--dsh-*`）；深色 = `body[data-ds-dark-theme]` 属性（由 ThemePresenter 写入），不是 class，也不是插件自己监听 `prefers-color-scheme` |
| locale | `ctx.get('locale').register(ns, { zh, en, … })` + `.bind(ns)` → `t(key, params?)`；缺 key 时 **返回 key 本身** |
| React | **19.3.1**；`require('react')` 直接得到命名空间（`createElement`/`useState`/`useEffect`/`useSyncExternalStore`…），`react-dom`、`react-dom/client` 也已提供 |
| 模块加载 | `window.__ModuleLoader__.load({ id, factory })`；`id` = 包名；`require` 只能取模块表里的 id（`react` 等），其它一律抛错 |

---

## 1. Slot 全集

### 1.1 机制（源码）

**`SlotMap` 为空接口，由消费者 `declare module` 合并** — `<PKG>\dsh-client-ui-slots\src\client\index.ts` L26：

```ts
/** Slot contract table. Owners extend via declaration merging; entries are {@link SlotEntryDef}. */
export interface SlotMap {}
```

**五种 kind / 三种 scope** — 同文件 L100-104：

```ts
/** Slot cardinality: single occupant, ordered list, key-dispatched, selector-routed chain, or nested wrapper layers. */
export type SlotKind = 'single' | 'list' | 'keyed' | 'chain' | 'hoc'

/** Slot data context: global, current-session-optional, or strict session-bound. */
export type SlotScope = 'root' | 'session-maybe' | 'session'
```

**注册选项（按 kind）** — 同文件 L808-852（节选）：

```ts
export type KindOptions<K extends keyof SlotMap & string, EntryKey extends EntryKeyOf<K>, M = never> =
  SlotMap[K]['kind'] extends 'keyed' ? { key: EntryKey; priority?: number }
    : SlotMap[K]['kind'] extends 'list' ? { id: string; order?: number; label?: SlotLabel; priority?: number }
      : SlotMap[K]['kind'] extends 'chain' ? { select: ChainSelect<...>; priority?: number }
        : SlotMap[K]['kind'] extends 'hoc' ? { id: string; key?: EntryKey; order?: number; priority?: number }
          : { priority?: number }
```

**运行期校验（misconfiguration fails loud）** — 同文件 L1268-1315：

```ts
register(options: ErasedOptions, component: unknown): () => void {
  const rec = this.records.get(options.name)
  if (!rec?.spec) {
    throw new Error(`slot "${options.name}" is not declared (a parent entry's children table must declare it)`)
  }
  ...
  case 'keyed': if (options.key === undefined) throw new Error(`keyed slot "${options.name}" requires options.key`)
  case 'list':  if (options.id === undefined) throw new Error(`list slot "${options.name}" requires options.id`)
  case 'hoc':   if (options.id === undefined) throw new Error(`hoc slot "${options.name}" requires options.id`)
  case 'chain': if (options.select === undefined) throw new Error(`chain slot "${options.name}" requires options.select`)
```

**`ctx.slots.inject(key, callback)`**（等待父级声明；父级卸载时自动撤销）— `<PKG>\dsh-client-ui-renderer\src\client\registry.ts` L228-290：

```ts
inject(key: keyof SlotMap & string, callback: () => SlotInjectionEffect): () => void {
  ...
  const disposeEffect = ctx.effect(callback, `slots.inject(${JSON.stringify(key)}): declaration`)
```

**`register` 必须是原型方法（效果落在调用方 fiber）** — 同文件 L761-768：

```ts
;(SlotRegistry.prototype as { register: (options: object, component: unknown) => () => void }).register
  = function register(this: SlotRegistry, rawOptions: object, component: unknown): () => void {
    const options = rawOptions as ErasedRegisterOptions
    return this.ctx.effect(() => this['_register'](options, component), 'slots.register()')
  }
```

**`root` 禁止注册** — 同文件 L28-46：

```ts
/**
 * The built-in render-tree root hole (seeded by SlotCore) ...
 * DO NOT register here. This is a single slot, so a second entry does not
 * sit beside the frame — it shadows it ... For a surface of your own that floats over the whole
 * app, register into `shell.overlay` instead (a list slot: additive, and
 * click-through until your entry opts into pointer events).
 */
'root': { kind: 'single'; scope: 'root'; owner: RootOwnerProps }
```

### 1.2 全量 slot 清单（运行中 Client 的实时声明树）

来源：`cordis_inspect` → `Slots.listSubTree`（完整输出 2677 行；生成目录 `…\dsh-cordis-client-runner\src\client\slot-catalog.ts`，475 KB，是"每个 key 的穷尽契约"）。
"owner" 列只写父级在 `renderSlot(key, owner)` 传入的字段；标准 hooks 见 §5。

#### 根层（`root` 的子级，由 ui-layout 声明）

| slot | kind | scope | owner 字段 | 用途 |
|---|---|---|---|---|
| `shell.overlay` | list | root | — | **(f) 全局浮层**：所有列之上、滚动容器之外；click-through |
| `shell.bottom` | single | root | — | 三列之下的整宽底栏（替换型） |
| `shell.leading` | single | root | — | 窗口左上角 chrome（已被官方占用） |
| `sidebar` | single | root | `{ collapsed, width, drawer, animating }` | 整个左列（**替换型，勿注册**） |
| `main` | keyed | root | — | **(a) 中央面板**，按 sidebar 条目 id 分发；已占用 key：`conversation`、`plugins`、`schedules` |
| `rightbar` | single | root | `{ width, viewportWidth, canShow }` | 整个右列（已被 ui-sidebar-right 占用） |

#### 侧边栏（`sidebar` 的子级）

| slot | kind | scope | owner | 用途 |
|---|---|---|---|---|
| `sidebar.panellist` | list | root | `{ size, active }` | **(b) 全局面板图标行**（由 Factory `sidebar.panel.icon` 拥有）；`id` = `main` 的 key |
| `sidebar.panellist.trailing` | list | root (inline) | `{ wide, active }` | 面板导航行末尾的非交互内容（计数等） |
| `sidebar.panellist.actions` | list | root | `{ entries, onOpen, onPinnedChange, onDismiss }` | 面板 More 菜单行 |
| `sidebar.footer.action` | list | root | `{ wide }` | Settings 旁的底部动作 |
| `sidebar.toggle.badge` | single | root | — | 折叠态展开按钮内的通知 |
| `sidebar.brand.mark` / `sidebar.brand.name` | single | root | `{ size }` / — | 品牌标 / 名 |
| `sidebar.workspaces` | single | root | `{ wide, expandSidebar }` | 会话列表区（官方占用，替换型） |
| `sidebar.workspaces.directoryFlow` | single | root | — | 目录选择流 |
| `sidebar.workspaces.session.row.action` | list | root | — | 会话行 hover 按钮 |
| `sidebar.workspaces.session.menu.item` | list | root | — | 会话 "..." 菜单行（legacy） |
| `sidebar.session.row.leading` | list | root | — | 会话行前导 16px 装饰 |
| `sidebar.session.row.trailing` | list | root | — | 会话行时间后的图标 |
| `sidebar.session.row.hover` | list | root | — | 会话行 hover 卡片内容 |
| `sidebar.session.action` | hoc | root | `{ wide }` | New-session 行的包裹层 |
| `sidebar.settings` | single | root | `{ wide }` | 侧边栏底部 Settings 座位（官方占用） |

#### 设置（`sidebar.settings` / Factory `settings.section.view`）

| slot | kind | scope | owner | 用途 |
|---|---|---|---|---|
| `settings.section` | list | root | `{ close }` | **(h) 一个设置页 = 一条 list 项**（`id`/`order`/`label`） |
| `settings.section.icon` | list | root (inline) | `{ size, active }` | 设置导航图标（id 必须等于 section id） |
| `settings.general.group` | list | root | — | General 里的一个分组 |
| `settings.general.item` | list | root | — | 默认 Preferences 组的条目（legacy additive） |
| `settings.general.group.interaction.item` / `.display.item` / `.updates.item` / `.notifications.item` / `.data.item` | list | root | — | 五个内置分组的条目 |
| `settings.models.provider-card` | keyed | root | — | 模型设置 provider 卡片扩展区 |
| `settings.models.footer` | list | root | — | 模型设置底部扩展区 |
| `settings.models.sign-in` | single | root | — | 登录选择 |
| `settings.trigger` / `settings.header` / `settings.close` / `settings.launcher` / `settings.notice` / `settings.launcher.notifications` | single | root | `{ wide }` / — / — / `SettingsLauncherOwnerProps` / `SettingsNoticeOwnerProps` / — | 设置壳的各个座位（官方占用） |
| `settings.action` | list | root | — | 设置面板头部动作 |
| `settings.onboarding` | list | root | `{ stepId, explicit?, complete, openSection }` | 引导步骤 |

#### 插件管理页（`main[key=plugins]` 的子级）

| slot | kind | scope | 用途 |
|---|---|---|---|
| `plugins.bundle.config` | keyed | root | **(h) bundle 自己的配置页**，key = npm 包名 |
| `plugins.row.config` | keyed | root | 某个 row 的配置页，key = `<包名>#<row id>` |
| `plugins.bundle.activation` | keyed | root | 启用后的引导，key = 包名 |
| `plugins.item` / `plugins.tab` / `plugins.add.actions` / `plugins.detail.actions` / `plugins.detail.badge` / `plugins.detail.section` | list | root | 官方条目 / 标签页 / 安装后动作 / 详情页动作、徽标、附加区块 |
| `plugins.item.control` | keyed | root | 内置条目卡片控件 |

#### 会话外壳（`main[key=conversation]` → `main.conversation`）

| slot | kind | scope | owner | 用途 |
|---|---|---|---|---|
| `main.conversation` | single | session-maybe | — | 会话外壳（官方占用） |
| `conversation.header` | single | session-maybe | — | 导航容器（官方占用） |
| `conversation.header.leading` | single | root | — | 标题前的全局导航（替换型） |
| `conversation.session.header` | single | session | `{ hideChrome }` | 会话标题区（官方占用） |
| `conversation.session.header.actions` | list | session | — | 标题旁的会话动作 |
| `conversation.session.header.utilities` | list | session | — | 右侧工具图标（官方已用 `schedule-catalog`、`session-panel`） |
| `conversation.session.header.corner` | single | session | — | 最右角一个控件（官方：右栏展开按钮） |
| `conversation.session.header.lineage` | single | session | `{ lineageSessionId, displayTitle, openTitle? }` | 面包屑标题替换 |
| `conversation.session.header.views.actions` | list | root | `{ entries, onOpen, onPinnedChange, onDismiss }` | View 标签 More 菜单 |
| `conversation.session.panel.activity.icon` | keyed | session | — | Session 面板活动图标 |

#### 会话内容（Factory `conversation.content`）

| slot | kind | scope | owner | 用途 |
|---|---|---|---|---|
| `conversation.session` | single | session | `{ view? }` | 会话主体（官方占用） |
| `conversation.view` | list | session | `{ inspectCall, inspectRequest, viewRequest, openView, completeViewRequest }` | **(a′) 会话内的整页 View 标签**（官方：`chat`、`trajectory`） |
| `conversation.chat.aside` | single | session | — | 转录旁的会话级面板（官方 SessionPanel 占用） |
| `conversation.session.panel.section` | list | session | — | Session 面板自定义区块 |
| `conversation.session.panel.environment.row` | list | session | — | 内置 Environment 区块行 |
| `conversation.session.panel.section.actions` | keyed | session | — | 区块标题尾部内容 |
| `conversation.session.panel.activity.item.content` / `.details` / `.actions` / `.status` | keyed | session | — | 活动项的展开体 / hover 卡 / 尾部控件 / 状态 |
| `conversation.chat.flow` | single | session | `ChatFlowOwnerProps` | 聊天行流（官方占用） |
| `conversation.chat.node` | keyed | session | `ChatNodeOwnerProps` + `keyProps { node }` | **(g) 最终聊天节点渲染器**，key = `node.kind` |
| `conversation.chat.turnTail` | list | session | `{ turn, seq, openFile }` | **(d) 每轮完成后的功能区**（动作行之前） |
| `conversation.chat.assistant-actions` | list | session | `{ messageId }` | 助手消息动作 |
| `conversation.chat.user-actions` | list | session | `{ messageId }` | 用户消息动作 |
| `conversation.chat.user.before` | chain | session | `{ source, kind }` | 用户气泡上方的来源装饰 |
| `conversation.chat.commandview` | keyed | session | `{ node, compaction? }` | 命令行渲染（key = 命令名） |
| `conversation.chat.message.images` / `conversation.chat.user.images` | single | session | `MessageImagesOwnerProps` | 图片组渲染（替换型） |
| `conversation.chat.reasoning.body` | single | session | `{ rawText, text, running }` | 推理正文（官方 priority 100） |
| `conversation.chat.markdown.fence` | hoc | session | `MarkdownDelegateFenceInfo` | 代码块包裹层（key = 语言） |
| `conversation.chat.text-interaction` | keyed | session | `TextInteractionSurface` | 文本手势/浮面 |
| `conversation.chat.selection-actions` | list | session | — | 选区胶囊里的次级动作 |
| `conversation.trajectory.images` | single | session | — | Trajectory 图片 |
| `tool.call.toolview` | keyed | session | — | 工具调用渲染，key = 工具 wire 名（开放域） |
| `tool.call.images` | single | session | — | 工具结果图片 |
| `tool.view.cordis` | keyed | session | — | `cordis_run` 卡片内的动态包区域（仅 `self`） |
| `deliverables.file.actions` | list | session | — | 打开产出文件 |

#### 输入区（`conversation.composer.bar` 等）

| slot | kind | scope | owner | 用途 |
|---|---|---|---|---|
| `conversation.composer` | chain | session | `{ sessionId, session, pendingInteraction }` | 替换整个输入区（selector 路由） |
| `conversation.composer.bar` | single | session-maybe | `ComposerBarOwnerProps` | 常驻输入条（官方占用） |
| `conversation.input.dock` | list | session | `{ session, input }` | **(e) 输入卡片上方的整宽条目** |
| `conversation.composer.dock` | list | session | — | **(e) 输入卡片下方的环境条目** |
| `conversation.input.left` / `conversation.input.right` | list | session | — | 工具行左侧 / 提交前右侧的紧凑控件 |
| `conversation.input.overlay` | list | session | — | 输入卡片内的浮动条目 |
| `conversation.input.attachments` | single | session-maybe | `ComposerAttachmentsOwnerProps` | 附件栏（替换型） |
| `conversation.input.permission` / `.plan` / `.model` | single | session | `{ locked }` | 工具行控件（替换型） |
| `conversation.input.model.options` | list | session | — | 模型菜单里的会话选项 |
| `conversation.input.model.pane` | keyed | session | — | 模型菜单详情面板 |
| `conversation.input.model.label` | single | session | — | 内联模型标签 |
| `conversation.input.activity` | single | session | `{ locked, onActiveChange }` | 模型选择器后的紧凑动作 |
| `conversation.input.placeholder` | chain | session (inline) | `{ sessionId }` | 空编辑器占位提示 |
| `conversation.plan-review.actions` | list | session | — | 计划评审动作 |

#### 右侧栏（`rightbar` → `rightbar.session`）

| slot | kind | scope | owner | 用途 |
|---|---|---|---|---|
| `rightbar.session` | single | session | `{ width, viewportWidth, canShow, active, retainTab }` | 右栏会话内容（官方占用） |
| `sidebar.right.pane.tab` | keyed | session | —（hookContext `TabHookContext`，slot-inject `useTabInfo`） | **(c) 一个标签页的正文**，key = tab type definition 的 `id` |
| `sidebar.right.pane.tab.title` | keyed | session | —（同上） | 标签芯片标题（同 key） |
| `sidebar.right.tab.menu.item` | list | session | `{ tab, dismiss }` | 标签动作菜单末尾项 |
| `sidebar.right.tab.guide` | chain | session | — | 替换 guide 正文 |
| `sidebar.right.tab.guide.entry` | keyed | session | `{ entryId, kind, title, description? }` | guide 卡片 |
| `sidebar.right.tab.guide.actions` | list | root | `{ entries, onOpen, onPinnedChange, onDismiss }` | guide More 菜单 |
| `sidebar.right.tab.document` | keyed | session | — | 文档正文 |
| `sidebar.right.tab.document.actions` / `.unpreviewable` | list | session | — | 文档工具栏 / 空态 |
| `sidebar.right.tab.document.action` | keyed | session | — | 渲染器特定控件 |
| `sidebar.right.tab.document.office.native` / `.office.spreadsheet` / `.office.pdf` / `.office.native.action` | single/keyed | session | — | Office 渲染 |
| `sidebar.right.tab.files.actions` | list | session | — | files 页动作 |
| `deliverables.review.file.actions` | list | session | — | 变更文件评审动作 |
| `sidebar.chat.conversation` | single | session | — | 右栏聊天标签里的会话实例 |

#### 其它

| slot | kind | scope | 用途 |
|---|---|---|---|
| `shell.quota-notice` | chain | root | 配额提示（owner `{ code, message, dismiss, keepOpen }`） |
| `contextMenu.content` / `contextMenu.icon` | keyed | root | 右键菜单内容 / 图标 |
| `workspace.toast` | keyed | root | 工作区通知（key 固定） |
| `app-cast.overlay` | keyed | root | 投屏预览浮层 |
| `conversation.approval.detail` | single | session | 审批详情 |
| `conversation.hero.frame` | hoc | root | 包裹会话滚动体（owner `{ hero }`） |
| `conversation.hero.workspace` / `.workspace.directoryFlow` / `.brand.mark` / `.agentPreset` | single | root / root / root / session-maybe | 空白会话首页 |
| `conversation.hero.options` | list | session | 首页右侧紧凑选项 |
| `workspace.picker.directoryFlow` | single | root | 目录流 |
| `conversation.user.text.node` | keyed | session (inline) | 用户文本内联节点（key 固定） |
| Factory：`directory.browser(.native/.web/.dialog)`、`connector.account`、`conversation.session.panel.fold/.details`、`contextMenu.button`、`settings.section.view`、`conversation.images.content`、`workspace.toast.content`、`workspace.picker`、`sidebar.panel.icon`、`sidebar.panel.trailing`、`conversation.user.text`、`conversation.content`、`sidebar.files.tree/.navigator/.navigator.toggle`、`conversation.chat.reasoning.content`、`conversation.chat.user.content` | factory | — | 可复用组件工厂 |

### 1.3 重点 slot 的 owner 原文

`conversation.chat.turnTail` — `<PKG>\dsh-client-ui-chat\src\client\contract\slots.ts` L59-64：

```ts
/** Owner currency of the completed-Turn extension chain. */
export interface TurnTailOwnerProps {
  turn: TurnLocation
  seq: number
  openFile: (path: string) => void
}
```

渲染处 — `<PKG>\dsh-client-ui-chat\src\client\chat\TurnTailNodeView.tsx` L49-57：

```tsx
const owner: TurnTailOwnerProps = { turn, seq: closing?.finalNode.seq ?? data.seq, openFile }
const tail = renderSlot('conversation.chat.turnTail', owner)
...
const assistantActions = messageId === undefined ? null
  : renderSlot('conversation.chat.assistant-actions', { messageId })
```

`conversation.input.dock` / `conversation.composer.dock` — `<PKG>\dsh-client-ui-conversation\src\client\contract\slots.ts` L305-319、L462-466：

```ts
/**
 * Full-width entries above the composer card; fixed overlays must portal to the document body
 * because the docked composer contains them.
 */
'conversation.input.dock': { kind: 'list'; scope: 'session'; owner: InputZone },
...
/** Ambient entries below the composer card; ... */
'conversation.composer.dock': { kind: 'list'; scope: 'session' }
...
/** Point-in-time owner values for composer extension entries. */
export interface InputZone {
  readonly session: SessionSnapshot
  readonly input: InputState
}
```

`conversation.chat.node` — `<PKG>\dsh-client-ui-chat\src\client\contract\slots.ts` L466-478：

```ts
'conversation.chat.node': {
  kind: 'keyed'
  scope: 'session'
  owner: ChatNodeOwnerProps
  keyProps: { [Kind in ChatNodeKind]: { node: ChatNode<Kind> } }
  hookContext: ChatNodeHookContext
  inject: ChatNodeInjected
},
```

`main` / `shell.overlay` — `<PKG>\dsh-client-ui-layout\src\client\index.ts` L73-109：

```ts
/**
 * Central panel selected by sidebar entry id. The reserved `conversation`
 * key hosts the Conversation; other keys receive no Session binding.
 */
'main': { kind: 'keyed'; scope: 'root' },
...
/**
 * Frame-wide floating layer, above every column and outside their scroll
 * containers. ... The layer itself is click-through — entries opt back into
 * pointer events ...
 * This is the additive seat for a frame-wide surface of your own: a fresh
 * `id` is added beside the shipped entries instead of replacing them.
 */
'shell.overlay': { kind: 'list'; scope: 'root' },
```

`sidebar.panellist` — `<PKG>\dsh-client-ui-sidebar\src\client\contract\slots.ts` L49-53、L115-121：

```ts
/**
 * Global panel icons. Each list id addresses the matching main panel;
 * the sidebar owns the button and resolves its label from list metadata.
 */
'sidebar.panellist': { kind: 'list'; scope: 'root'; owner: SidebarPanelIconOwnerProps },
...
/** Icon presentation supplied by the global panel row. */
export interface SidebarPanelIconOwnerProps {
  /** Requested square edge in pixels. */
  size: number
  /** Whether this panel is selected in the main column. */
  active: boolean
}
```

`sidebar.right.pane.tab` — `<PKG>\dsh-client-ui-sidebar-right\src\client\contract\slots.ts` L52-64、L217-220：

```ts
/**
 * One tab's body, dispatched with the `id` of the type in force for
 * `tab.kind`. A tab type registers here under its definition's `id` ...
 */
'sidebar.right.pane.tab': { kind: 'keyed'; scope: 'session'; hookContext: TabHookContext; inject: SidebarRightTabInjected },
...
/** The slot-owned hook shared by every tab body and title registration. */
export interface SidebarRightTabInjected {
  hooks: { tabInfo: SlotHookFactory<'sidebar.right.pane.tab', UseSidebarRightTabInfo> }
}
```

`settings.section` — `<PKG>\dsh-client-ui-settings\src\client\contract\slots.ts` L67-80、L172-175：

```ts
/**
 * One settings page per list entry, rendered through the
 * `settings.section.view` Factory. ... Registrant options carry the nav
 * identity: `id` (section key, drives `only` filtering), `order` (nav
 * position), `label` (registrant-localized display text ...)
 */
'settings.section': { kind: 'list'; scope: 'root'; owner: SettingsSectionOwnerProps },
...
export interface SettingsSectionOwnerProps {
  /** Leave the page: close the settings panel, or on the Plugins page return to the view the page was opened from. */
  close: () => void
}
```

### 1.4 崩溃行为

`<PKG>\dsh-client-ui-renderer\src\client\scoped-slots.tsx` L454-491：

```tsx
/**
 * Per-entry isolation: one registrant crashing (component render or inject
 * factory) must not take down siblings. ... for shadowing kinds the report abdicates the entry, the outlet
 * re-renders onto the cell's next survivor, and this boundary's crash face
 * only shows until that re-render lands (permanently once the cell is dry ...)
 */
class SlotErrorBoundary extends Component<...> {
  override state = { failed: false }
  static getDerivedStateFromError(error: unknown): { failed: boolean } {
    if (error instanceof SlotAssemblyError || error instanceof HocContentError) throw error
    return { failed: true }
  }
  override componentDidCatch(error: unknown): void {
    console.error(`slot entry crashed in '${this.props.slotKey}':`, error)
    this.props.onEntryError(error)
  }
  override render(): ReactNode {
    const Anchor = this.props.anchor ?? 'div'
    if (this.state.failed) {
      return this.props.crashed === undefined ? <Anchor data-plugin="" data-slot-error={this.props.slotKey} /> : this.props.crashed
    }
    return this.props.children
  }
}
```

同文件 L1476-1484：`abdicate={spec.kind !== 'chain'}`（single/keyed/list 崩溃 → 该 cell 退位到下一优先级；chain/hoc 不退位）。
`<PKG>\dsh-client-ui-slots\src\client\index.ts` L1623-1631 `reportEntryError(...)`（`abdicated` 集合只影响投影，注册仍在 ledger 上，disposer 仍有效）。

---

## 2. 页面 / 导航

**没有 URL 路由**：`dsh-client-ui-layout/src`、`dsh-client-ui-sidebar/src`、`dsh-client-ui-workspace/src` 中均无 `location.` / `history.` / `pushState` / `.hash` 使用。面板切换是 store 状态。

**分发点** — `<PKG>\dsh-client-ui-layout\src\client\AppFrame.tsx` L58-62：

```tsx
/** Subscribe to the main key without subscribing the column frame to each panel id. */
function MainPanel({ usePanelInfo, renderSlot }: Pick<PropsRuntime<'root'>, 'usePanelInfo'> & PropsRenderSlots<'main'>) {
  const panelId = usePanelInfo(info => info.activePanelId)
  return <div className={css.mainPanel} data-global-panel={panelId !== null || undefined}>
    {renderSlot('main', {}, { entryKey: panelId ?? 'conversation' })}
```

**导航服务** — `<PKG>\dsh-client-ui-layout\src\client\service.ts` L27-54、L71-78：

```ts
/** Panel navigation and geometry actions exposed through ctx.layout. */
export interface ILayout {
  readonly panelInfo: HostObservable<PanelInfo>
  selectPanel(panelId: MainPanelId | null): void
  beginNavigation(): AbortSignal
  toggleSidebar(): void
  openRightbar(track: boolean, fullscreen: boolean): void
  closeRightbar(): void
}
...
selectPanel(panelId: MainPanelId | null): void {
  if (panelId !== null && !this.hasMainPanel(panelId)) {
    throw new Error(`layout.selectPanel: main panel "${panelId}" is not registered`)
  }
```

**官方范例 A：Plugin Manager** — `<PKG>\dsh-client-ui-plugin-manager\src\client\index.ts` L89-93、L137-192（节选）：

```ts
/** The id shared by the sidebar entry and the main panel it opens. */
export const PANEL_ID = 'plugins' as MainPanelId
export const inject = ['slots', 'locale', 'remote', 'remote.pluginManager', 'remote.pluginInventory', 'remote.pluginRegistryProbe', 'configForms', 'layout', 'remoteAccess', 'modules']
...
yield ctx.slots.inject('main', function* () {
  ...
  yield ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS, store, inject: () => ({ ... }), children: { ... } }, PluginManagerPage)
  ...
})
yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
  name: 'sidebar.panellist', id: PANEL_ID, order: 0, label: () => t('panel'), locale: NS,
}, PluginsPanelIcon))
```

**官方范例 B：Schedule（同时覆盖右栏标签页 + 主页 + 侧边栏 + turnTail）** — `<PKG>\dsh-client-ui-schedule\src\client\index.ts` L120-135、L205-265（节选）：

```ts
ctx.effect(() => ctx.sidebarRightTabs.register(scheduleTaskDefinition(t)), 'ui-schedule: task tab type')
ctx.uiConversation.events.register(scheduleTurnDefinition)
ctx.remoteAccess.whenAccess('schedule/catalog', function* () {
  const manager = createCatalogSource<ScheduleCatalogEntry>({
    list: () => ctx.remote.schedule.catalog(),
    ...
    subscribeChanged: listener => ctx.remote.$on('schedule/changed', listener),
    subscribeReset: listener => ctx.on('connection/reset', listener),
  })
  ...
  yield ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: SCHEDULE_TASK_ID, locale: MANAGER_NS,
    store: createEditorStore(), inject: (): ScheduleTaskTabInjected => ({ ...detail, taskBindings }),
  }, ScheduleTaskTab))
  yield ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: SCHEDULE_TASK_ID, ...
  }, ScheduleTaskTabTitle))
  ...
  yield ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: MANAGER_NS, store: createEditorStore(), inject: ...
  }, TaskManagerPage))
  yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 10, locale: MANAGER_NS, label: () => t('panel'),
  }, TaskManagerIcon))
  yield ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'schedule-created', order: 20, locale: MANAGER_NS,
    inject: (sessionId: SessionId): ScheduleTurnCardInjected => ({ ... }),
  }, ScheduleTurnCard))
```

**右栏标签类型注册（stage one）** — `<PKG>\dsh-client-ui-sidebar-right\src\client\tab-registry.ts` L94-139（节选）：

```ts
export interface SidebarRightTabDefinition {
  readonly id: string          // body/title 注册用的 key
  readonly kind: string        // openTab 用的类型名
  readonly multiple?: boolean
  readonly keepMounted?: boolean
  readonly patterns?: readonly string[]
  readonly priority?: SidebarRightTabPriority   // 'extension' | 'builtin' | 'fallback'，默认 'extension'
  readonly canOpen?: (address: string) => boolean
  readonly title: (address: string) => string
  readonly guide?: readonly SidebarRightGuideEntry[]
}
```

服务名 — `<PKG>\dsh-client-ui-sidebar-right\src\client\index.ts` L94-101：

```ts
declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Right-Sidebar navigation and presentation face. */
    sidebarRight: SidebarRightController
    /** Right-Sidebar tab-type registry (stage one of a tab type's registration). */
    sidebarRightTabs: SidebarRightTabRegistry
  }
}
```

`ctx.sidebarRight` 的公开方法（`service.ts` L224-324）：`mounted`、`openResource(address, options?)`、`openContent(kind, content, options?)`、`openTab(kind, options?)`、`close(tabId)`、`hide(tabId)`、`active()`、`isExpanded()`、`toggleExpanded()`、`isFullscreen()`、`enterFullscreen()`、`exitFullscreen()`、`focus(tabId)`、`split(paneId?)`、`float(tabId, rect?)`、`dock(paneId)`。

---

## 3. Client → Host 调用

### 3.1 `ctx.get('connection')` 的成员（本版本无 `.api` / `.fetch`）

`<PKG>\dsh-client-connection\src\client\index.ts` L146-188：

```ts
/**
 * The ctx.connection service API. API Gateway supplies generation readiness
 * and reset callbacks; Connection stays independent of downstream domain state.
 */
export interface ConnectionHandle {
  readonly interactions: ConnectionInteractions
  readonly isLoopback: boolean
  readonly generation: ConnectionGenerationState
  readonly state: ConnectionStateSource
  /** Generic logical RPC channels over the same Connection transport. */
  readonly rpc: ClientConnectionRpc
  openWebSocket(path: string): ConnectionWebSocket
  reconnect(): void
  registerGenerationSource(source: ConnectionGenerationSource): () => void
  start(sinks: ConnectionSinks, config?: ConnectionRecoveryConfig): ConnectionLoop
}
```

L340：`ctx.provide('connection', handle)`。

`rpc.call` 的线上格式 — `<PKG>\dsh-client-connection\src\client\rpc.ts` L31-67：

```ts
export function createWebConnectionRpc(doFetch?: RpcFetch, openStream?: RpcStreamOpen): ClientConnectionRpc {
  const send: RpcFetch = doFetch ?? ((input, init) => globalThis.fetch(input, init))
  return {
    async call(channel, endpoint, payload, signal) {
      assertTarget(channel, endpoint)
      const rpcId = brandString<RpcIdType>(randomUuid())
      const message: ClientRequest = { type: 'client-request', rpcId, method: endpoint, payload }
      const route = `${channel}/${endpoint}`.slice(1)
      const response = await send(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(message), ... })
      ...
      return full.result
```

- URL：文档相对 `api/<ns>/<method>`（`channel='/api'` 时）；body `{ type:'client-request', rpcId, method, payload }`；响应 `{ type:'server-response', rpcId, result: {ok:true,value} | {ok:false,error:{code,message,details}} }`。
- 校验（`rpc.ts` L8-9、L173-180）：channel 必须匹配 `^\/[A-Za-z0-9._~-]+$`；endpoint 每段匹配 `^[A-Za-z0-9_$.-]+$`。
- 鉴权：`/api` 路由 `auth: 'required'`（`<PKG>\dsh-client-connection\src\index.ts` L125-134），由 `webserver/authorize` → `connection.authentication.authenticate(request)`（`<PKG>\dsh-client-connection\src\rpc-host.ts` L87-95）用已注册的凭据提供方（token 插件签名的 Cookie / Desktop）放行；浏览器同源 `fetch` 自动带 Cookie，**无需手工加 token**。

### 3.2 `ctx.remote.<namespace>.<method>()` 的生成机制

`<PKG>\dsh-api-gateway\src\client\index.ts` L1-5：

```ts
/**
 * Client projection of generated Typert Remote descriptors. Contributions
 * install traced `remote.<namespace>` services; no JavaScript Proxy
 * participates in method lookup, invocation, or type exposure.
 */
```

- 命名空间只能由 `ctx.remote.$mount(contribution)` 安装（`TypertRemoteContribution`，含 strict codec 描述符；`index.ts` L216-224、L284-326）。
- 官方 Client 装配件固定挂载一批命名空间 — `<PKG>\dsh-api-remotes\src\client\index.ts` L206-232：`productAnalytics, agentPresets, commands, agentTeams, settingsController, account, goals, llm, dynamic, schedule, pluginInventory, pluginManager, mcpManager, pluginMarket, pluginRegistryProbe, connectorAccounts, toolResults, messageFeedback, sessionFeedback, fileUploads, fileReferences, sessionReferences, permissionPresets, subagents, session, sessionStatus, job, workspace, workspaceFiles, terminal, officeKit, userQuestions, web, actionCards, pluginRecommendations`。
- 每次调用最终落到 — `<PKG>\dsh-api-gateway\src\client\index.ts` L454-467：

```ts
const endpoint = endpointOf(descriptor)          // `${namespace}/${method}`
...
const result = await connection.rpc.call('/api', endpoint, { args: prepared.args }, prepared.signal)
```

- **纯 JS 插件能否使用？** 能调用**已挂载**命名空间（`ctx.get('remote').schedule.catalog()` → `Promise<{ok,value}|{ok:false,error}>`）；**不能**为自己的 Host 方法注册新命名空间（需要生成的 `/remote` 描述符模块，运行时 `require` 取不到）。
- **JS 插件的替代**：
  1. 直接 `ctx.get('connection').rpc.call('/api', '<ns>/<method>', { args: {...} })`（任何 typert 网关已认领的 endpoint；`/api` 的 interceptor 由 `dsh-api-gateway` 独占，`<PKG>\dsh-api-gateway\src\index.ts` L255-261，第三方不能再 intercept）。
  2. **自建逻辑通道**（推荐）：Host `ctx.connection.rpc.handle('/my-plugin', handler)` ↔ Client `connection.rpc.call('/my-plugin', 'method', payload)`。Host 侧 — `<PKG>\dsh-client-connection\src\rpc-host.ts` L189-210：

```ts
private register(owner: Context, channel: string, handler: ConnectionRpcHandler): () => Promise<void> {
  assertChannel(channel)                     // 非 /api，匹配 ^\/[A-Za-z0-9._~-]+$
  const fetchHandler = rpcFetchHandler(channel, handler)
  const route: WebRoute = { kind: 'prefix', path: channel, auth: 'required', handler: async (req, res, peer) => { ... } }
  return owner.effect(() => { const webServer = owner.get('webServer'); ...; return webServer.register(route) }, ...)
}
```

  3. **自建 HTTP 路由**：`ctx.webServer.register({ kind:'prefix', path:'/my-plugin', auth:'required', handler })` + 浏览器 `fetch('my-plugin/x', { method:'POST', body })`（同源 Cookie）。

### 3.3 `ctx.webServer.register(route)` 形状

`<PKG>\dsh-host-webserver\src\index.ts` L94-156：

```ts
/** A route permits anonymous access, requires a live Peer, or refuses all access. */
export type WebAuthPolicy = 'anonymous' | 'required' | 'deny'
export type WebAuthenticationRule = WebAuthPolicy | ((request: WebAuthRequest) => WebAuthPolicy)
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
...
export interface WebResourceRoute { kind: WebRouteKind; path: string; resource: WebResource; auth?: WebAuthenticationRule }
export interface WebUpgradeRoute { path: string; handler: (req, socket, head, peer?) => void | Promise<void>; auth?: WebAuthenticationRule }
```

- `register` / `registerUpgrade` / `registerFallback`（L520-558）；重复 `(kind, path)` 抛错；`auth` 默认 `'required'`（L780-782）。
- 插件 bundle 路由：`/plugins` 前缀、`auth: 'anonymous'` — `<PKG>\dsh-client-modules\src\index.ts` L729-735：

```ts
const registerWebCarrier = (webCtx: Context): void => {
  webCtx.effect(
    () => webCtx.webServer.register({ kind: 'prefix', path: PLUGIN_ROUTE, auth: 'anonymous', resource: request => this.fetchBundle(request) }),
    'client-modules: bundle route',
  )
}
```
  URL 形状（L289-312）：`plugins/??<pkg>/client.js,<pkg2>/client.js&rev=<rev>`（批次）与 `plugins/<pkg>/client.js?rev=<rev>`（单包 / HMR 后）；资源 `plugins/<pkg>/assets/<path>`（L255-259）。浏览器引用是**文档相对**（去掉前导 `/`，L300-307；index.html 被注入 `<base href="./">`，`<PKG>\dsh-host-frontend-static\src\index.ts` L148）。
- **没有 `connection.fetch`**：`connection.rpc.call` 内部就是 `globalThis.fetch`（`client/rpc.ts` L32）。

### 3.4 官方 JS（非 TS 构建）范例

**范例 1（静态插件，唯一官方手写 JS 模板）** — `<PKG>\dsh-agent-preset\skills\dsh-doc\templates\decoration\client.js` L1-22：

```js
window.__ModuleLoader__.load({
  id: '@local/my-decoration',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    function Decoration() {
      return h('svg', {
        viewBox: '0 0 64 64', width: 48, height: 48,
        'aria-hidden': true,
        style: { display: 'block', pointerEvents: 'none' },
      }, h('circle', { cx: 32, cy: 32, r: 24, fill: '#247bbf' }));
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'my-decoration', order: 5,
        }, Decoration));
      },
    };
  },
});
```

配套 `package.json`（同目录 L1-21）：`exports` 含 `"."`、`"./client"`、`"./locale/*.json"`、`"./icon"`；`dsh.bundle.patch`；`dsh.client = { platform: 'web', immediately: true, inject: ['@deepseek-ai/dsh-client-ui-conversation'] }`。

**范例 2（动态 Client half，`cordis_run_code` 机制，纯 JS 闭包）** — `<PKG>\dsh-cordis-client-runner\src\client\evaluator.ts` L43-52、L191-221：

```ts
export const DYNAMIC_CLIENT_REDIRECTS: Readonly<Record<string, string>> = {
  setTimeout: TIMER_REDIRECT, setInterval: TIMER_REDIRECT, clearTimeout: TIMER_REDIRECT, clearInterval: TIMER_REDIRECT,
  fetch: 'network belongs to the HOST half: register a handler there with harness.handle(method, fn) and call it here via host.call(method, args).',
  require: 'modules cannot be imported here. React arrives as the `React` closure symbol; everything else goes through ctx services or host.call.',
}
...
const parameters = ['React', 'console', 'styles', 'host', 'harness', ...Object.keys(traps), 'process', 'Buffer']
const factory = new Function(...parameters, `return (async () => {\n${clientCode}\n})()`)
...
const host = { call: (method: string, args: unknown = null): Promise<unknown> => env.invoke(method, args) }
...
throw new Error('client half must `return` a plugin: a function, or an object with an `apply(ctx)` method')
```

可用内建符号（`cordis_inspect` `Builtin.listBuiltins`；源码 `<PKG>\dsh-cordis-client-runner\src\client\providers.ts` L39-70）：`ctx`（`get/on/provide/effect`）、`React`（`createElement/useState/useEffect`）、`host.call(method, args?)`、`styles.insert(css)`、`console`。动态包的 `ctx` 是白名单代理（`guard.ts` L194-239：只暴露 `ctx.get`、生命周期动词与 `inject` 声明过的服务）。

---

## 4. Host → Client 推送

| 方案 | 可用性（纯 JS 插件） | 源码 |
|---|---|---|
| `ctx.remote.$on(event, listener)` | **仅白名单事件**；第三方自定义事件不在白名单 → 不可用 | `<PKG>\dsh-api-remotes\src\remote-events.ts` L27-59 |
| 生成式 stream Remote（`@Remote({mode:'stream'})` + `ctx.remote.$stream`） | 需要生成描述符并 `$mount` → 纯 JS 不可用 | `<PKG>\dsh-client-hmr\src\client\index.ts` L60-80；`<PKG>\dsh-api-gateway\src\client\index.ts` L198-203 |
| **自建 WebSocket** | ✅ Host `ctx.webServer.registerUpgrade({ path, auth:'required', handler })` ↔ Client `ctx.get('connection').openWebSocket(path)` | 见下 |
| 轮询 `connection.rpc.call` | ✅ | §3.1 |
| SSE（`webServer` handler 路由，注释明确支持 "may hold the response open, e.g. SSE"） | ✅（`fetch` 流 / `EventSource`，同源 Cookie） | `<PKG>\dsh-host-webserver\src\index.ts` L121 |
| `ctx.on('connection/reset', listener)` | ✅ 重连后重新拉取 | schedule `index.ts` L134 |

**白名单原文** — `<PKG>\dsh-api-remotes\src\remote-events.ts` L19-27：

```ts
/**
 * Host events this application forwards without renaming. The explicit mode is
 * both the Host dispatch strategy and the legal key set of `ctx.remote.$on`.
 */
export const API_REMOTE_FORWARDED_EVENTS = [
  { event: 'agent-preset/selected', mode: 'emit' },
  ...
  { event: 'schedule/changed', mode: 'emit' },
  ...
] as const satisfies readonly TypertForwardableEventEntry[]
```

`$on` 需要页面 `interactions === 'answer'`（浏览器默认）— `<PKG>\dsh-api-gateway\src\client\index.ts` L226-232。

**WebSocket 最小方案** — Client：`<PKG>\dsh-client-connection\src\client\socket.ts` L56-66：

```ts
export function openConnectionWebSocket(path: string, factory = url => new WebSocket(url), baseUrl?: string): ConnectionWebSocket {
  const base = baseUrl ?? (typeof document === 'undefined' ? undefined : document.baseURI)
  if (base === undefined) throw new Error('connection: WebSocket carrier requires streamBaseUrl outside a document')
  const url = new URL(path.slice(1), base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return factory(url.href)
}
```

Host 官方范例 — `<PKG>\dsh-experimental-inspector\src\host\plugin.ts` L248-254：

```ts
disposers.push(ctx.webServer.registerUpgrade({
  path: `${DEVTOOLS_PATH}/cdp`, auth: 'required',
  handler: (req, socket, head, peer) => {
    if (peer?.principal.kind !== 'owner') {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n')
      return
    }
```

（升级请求同样走 `webserver/authorize`；浏览器 WS 握手自动带 Cookie。）

---

## 5. 会话数据读取

### 5.1 slot 组件 props 上的标准 hooks（推荐）

`<PKG>\dsh-client-ui-session\src\client\index.ts` L135-169：

```ts
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface GlobalStandardProps {
    /** Session list and current selection. */
    useSessions: UseSessions
    useSessionRetainInfo: UseSessionRetainInfo
    /** Whether the current Peer may call `action` on one Session resource. */
    useSessionAccess: (sessionId: SessionId, action: RemoteEndpoint) => boolean
  }
  interface SessionStandardProps {
    /** Current Session lifecycle and control state. */
    useSession: SessionSnapshotSelector
    /** Current Session identity. */
    sessionId: SessionId
    /** Host-computed projection values addressed by projection key. */
    useProjection: UseProjection
    /** Whether the current Peer may call `action` on this Session resource. */
    useAccess: (action: RemoteEndpoint) => boolean
  }
  interface SessionMaybeStandardProps { useSession: MaybeSnapshotSelectorHook<SessionSnapshot>; sessionId: SessionId | undefined; ... }
}
```

会话域追加 — `<PKG>\dsh-client-ui-conversation\src\client\contract\slots.ts` L404-425：

```ts
interface GlobalStandardProps {
  /** Workspace selector supplied by the independently loaded Workspace UI. */
  useWorkspaces: SnapshotSelectorHook<WorkspaceSnapshot>
}
interface SessionStandardProps {
  /** Selector hook over target-neutral Conversation assembly. */
  useConversation: UseConversation
  /** Selector hook over the Session input machine. */
  useInput: SnapshotSelectorHook<InputState>
  /** Stable public input actions for this Session. */
  inputActions: InputActions
}
interface SessionMaybeStandardProps { useConversation: MaybeSnapshotSelectorHook<ConversationSnapshot>; useInput: ...; inputActions: InputActions | undefined }
```

聊天域追加 — `<PKG>\dsh-client-ui-chat\src\client\contract\slots.ts` L411-415：`useChat: UseChat`（`SnapshotSelectorHook<ChatSnapshot>`）。

**全 scope 通用**（实时 catalog 的 `standardProps`）：`useRemoteAccess(action)`、`useResource`、`useContextMenu`、`useWorkspaces`、`usePanelInfo`、`useDocumentPortal()`、`useDocumentViewport()`、`useMediaQuery(query)`、`useMobile()`、`useSessionStatus`、`useSessions`、`useSessionRetainInfo`、`useSessionAccess`、`useTheme`、`useWorkspaceAccess`。
**session scope 追加**：`useChat`、`useConversation`、`useInput`、`inputActions`、`useSession`、`sessionId`、`useProjection`、`useAccess`、`useTrajectory`。

用法（官方文档示例）— `<PKG>\dsh\docs\subsystems\slots.md` L39-54：

```tsx
type HeaderActionProps = PropsRuntime<'conversation.session.header.actions'>

function HeaderAction({ useSession }: HeaderActionProps) {
  const running = useSession(snapshot => snapshot.running)
  return <button disabled={running}>Review</button>
}
```

### 5.2 服务层

`ctx.get('sessions')` — `<PKG>\dsh-api-session-controller\src\client\contract\sessions.ts` L66-164（节选）：

```ts
/** The sessions-service face injected as `ctx.sessions`. */
export interface ISessions {
  readonly list: ObservableSnapshot<SessionListState>
  retain(target: SessionTarget, options: SessionRetainOptions): SessionReference
  using<T>(target, options, operation: (reference: SessionReference) => T | Promise<T>): Promise<T>
  retainInfo(id: SessionId): ObservableSnapshot<SessionRetainInfo>
  readonly searchResultLimit: number
  create(opts?: { workspaceId?; cwd?; sessionId?; agentPreset? }): Promise<SessionId>
  subagentAddress(id: SessionId): SubagentAddress | undefined
  refreshProjections(sessionId: SessionId): Promise<void>
  refresh(): Promise<void>
  search(query: string, signal: AbortSignal): Promise<RemoteResult<{ items: SessionSearchResultItem[]; hasMore: boolean }>>
  fork(opts: { sessionId; atSeq?; increaseTitle?; onCreated?; allowMigration?; origin?: 'side' }): Promise<SessionId>
  ...  // scope(id), binding(id)
}
```

`SessionSnapshot` — `<PKG>\dsh-api-session-controller\src\client\contract\snapshot.ts` L68-95：`sessionId, pendingSubmissions, running, subagent, removed, openState, openError, hasMore, historyWasPartial, loadingOlder, historyLoadStatus, promptError, blank, lastAgentError, promptAttempted, awaitingFirstTurn`。

其它 Client 服务（`cordis_inspect` `Service.listService` 实时目录）：`layout`、`locale`、`sessions`、`slots`、`theme`、`timer`、`uiWorkspace`（`openSession/openWorkspace/forkSession/connectWorkspace/startSession/archiveSession/unarchiveSession/pickDirectory/listDirectory/createDirectory`）、`workspaces`（`create/rename/delete/archiveSession/unarchiveSession/insertSessionBefore`）。另有未编目但源码使用：`connection`、`remote`、`uiConversation`、`uiSession`、`sidebarRight`、`sidebarRightTabs`、`modules`、`configForms`、`remoteAccess`、`shortcuts`、`contextMenus`、`resources`、`logger` 等。

**订阅变化**：selector hooks（内部 `useSyncExternalStore`）、`ctx.get('sessions').list.subscribe(fn)`、`ctx.get('locale').subscribe(fn)`、`ctx.on('connection/reset' | 'locale/change' | 'theme/change' | 'slots/changed', listener)`、`ctx.get('slots').subscribe(key, fn)`。

**聊天消息读取**：`useChat(snapshot => …)`，`ChatSnapshot` = `{ order, nodes, locations, navigation, timeline, legacy }`；节点形状 — `<PKG>\dsh-client-ui-chat\src\client\contract\chat-nodes.ts` L8-21：

```ts
export interface ChatConversationViewNode extends ConversationViewNode {
  readonly target: 'chat'
  readonly anchorSeq: number
  readonly location: ConversationLocation
  readonly visibility: 'visible' | 'hidden'
  readonly groupTree?: ChatGroupTree | undefined
}
```

`conversation.chat.node` 的 keyProps 给组件 `node`（`ChatNode<Kind>` = `{ key, kind, id, target, anchorSeq, location, visibility, groupTree?, data }`）。

### 5.3 自定义聊天行（`events.register` + `conversation.chat.node`）完整用法

定义契约 — `<PKG>\dsh-client-ui-conversation\src\client\contract\conversation.ts` L213-280（节选）：

```ts
/** One independently registered business Event-to-Node state machine. */
export interface ConversationNodeDefinition<State = unknown> {
  readonly kind: string
  /** Sole view target owned by this Definition; omitted for state-only Contexts. */
  readonly target?: string
  match(event: SessionEventLike): ConversationMatchResult | null
  start(context: ConversationNodeContext<State>, match: ConversationStartMatch, reader: ConversationContextReader): State
  update(context: ConversationNodeContext<State> & { readonly state: State }, match: ConversationMatch): State
  publication?(match: ConversationMatch): ConversationPublication
  buildLocationData?(context, scope, previous): ConversationLocationData | null
  buildViewNode?(context: ConversationNodeContext<State>): ConversationViewNode | null
}
```

注册 — `<PKG>\dsh-client-ui-conversation\src\client\conversation\event-registry.ts` L19-32：

```ts
/**
 * Register a uniquely named business Definition for the caller's lifetime.
 */
register(definition: ConversationNodeDefinitionInput): () => void {
  assertDefinitionTarget(definition)     // target 与 buildViewNode 必须同时声明
  return this.registerDefinition(definition.kind, this.resolve(definition),
    `conversation Definition "${definition.kind}" is already registered`,
    `uiConversation.events.register(${JSON.stringify(definition.kind)})`)
}
```

官方最小 Definition — `<PKG>\dsh-client-ui-chat\src\client\conversation-nodes\turn-tail.ts` L104-140：

```ts
export const turnTailDefinition: ConversationNodeDefinition<TurnTailState> = {
  kind: 'turn-tail',
  target: 'chat',
  match: (event) => {
    if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
    if (event.type === 'turn/end') return { id: String(event.data.turn), role: 'update' }
    ...
    return null
  },
  start: (_context, match) => { if (match.event.type !== 'turn/start') throw new Error('turn-tail start requires turn/start'); return { turn: match.event.data.turn } },
  update: (context, match) => match.event.type === 'turn/end' ? { ...context.state, end: match } : context.state,
  publication: match => match.event.type === 'turn/end' ? 'immediate' : 'none',
  buildLocationData: (context, scope) => { ... },
  buildViewNode: (context) => {
    const turn = turnLocation(context)
    const data = turn?.data.get('turn-tail')
    return data === undefined ? null : chatNode(context, 'turn-tail', data.seq + CHAT_SYNTHETIC_SEQ_OFFSETS.finalizedFollowup, data, { groupTree: 'turn' })
  },
}
```

分发 — `<PKG>\dsh-client-ui-chat\src\client\chat\ChatNodeSeat.tsx` L176-186：

```tsx
{renderSlot('conversation.chat.node', routedOwner, {
  entryKey: routedNode.kind,
  hookContext,
  fallback: (<JsonBlock label={t('message.unknownSurface', { type: routedNode.kind })} payload={routedNode.data} ... />),
})}
```

要点：`buildViewNode` 返回的节点 `kind` 决定 `conversation.chat.node` 的 `key`；`kind` 在 TS 里来自 `ChatNodeDataMap` 声明合并（`chat-nodes.ts` L23-27），**运行期只是字符串**——JS 插件用自己的 `kind`（如 `'my-row'`）注册 `ctx.slots.register({ name: 'conversation.chat.node', key: 'my-row' }, MyRow)` 即可；未注册的 kind 会落到 fallback（`JsonBlock`，`message.unknownSurface`）。未知 kind 在 `legacyContribution` 中返回 `EMPTY_CONTRIBUTION`（`chat-snapshot-builder.ts` L914-916），不影响其它行。

**纯 JS 的完整写法**（`chatNode()` 助手是 ui-chat 的 TS 导出，JS 不能 import，按形状手写节点）：

```js
var uiConversation = ctx.get('uiConversation')
ctx.effect(function () {
  return uiConversation.events.register({
    kind: 'my-row',
    target: 'chat',                       // 与 buildViewNode 必须同时声明
    match: { 'turn/end': function (event) { return { id: String(event.data.turn), role: 'update' } } },
    start: function (context, match) { return { turn: match.event.data.turn } },
    update: function (context, match) { return context.state },
    publication: function () { return 'immediate' },
    buildViewNode: function (context) {
      var turn = context.start && context.start.location.kind === 'turn' ? context.start.location.turn : undefined
      if (!turn) return null
      return {
        key: context.key, kind: 'my-row', id: context.id, target: 'chat',
        anchorSeq: context.matches[context.matches.length - 1].event.seq + 0.2,   // 排序位置
        location: context.start.location, visibility: 'visible',
        data: { turn: turn.turn },
      }
    },
  })
}, 'my-plugin: chat row definition')

slots.inject('conversation.chat.node', function () {
  return slots.register({ name: 'conversation.chat.node', key: 'my-row' }, function (props) {
    // props.node = { key, kind, id, target, anchorSeq, location, visibility, data }
    return h('div', { 'data-my-row': props.node.data.turn }, 'Turn ' + props.node.data.turn)
  })
})
```

---

## 6. 主题与样式

### 6.1 token

`cordis_inspect` `Theme.listTokens`（源码 `<PKG>\dsh-client-ui-theme\src\client\index.ts` L170-185）列出的 **14 个"可被 override 的"token**：

```
--dsw-alias-bg-base            Application base background.
--dsw-alias-bg-layer-1         Primary raised surface background.
--dsw-alias-bg-layer-2         Secondary nested surface background.
--dsw-alias-bg-overlay         Overlay and popover background.
--dsw-alias-border-l1          Primary subtle border.
--dsw-alias-border-l2          Secondary stronger border.
--dsw-alias-brand-primary      Primary brand accent.
--dsw-alias-label-primary      Primary text color.
--dsw-alias-label-secondary    Secondary text color.
--dsw-alias-state-error-primary
--dsw-alias-state-idle-primary
--dsw-alias-state-success-primary
--dsw-alias-state-warn-primary
--dsw-specific-sidebar-fill    Sidebar column and title-row background.
```

样式表里实际定义 **135 个 `--dsw-alias-*`**（`<PKG>\dsh-client-ui-theme\src\styles\design-platform.css`，30 KB；浅色在 `body { … }`，深色在 `body[data-ds-dark-theme] { … }`，另有 `html[data-platform='darwin']` 变体）。常用：`--dsw-alias-bg-layer-3`、`--dsw-alias-bg-mask-1..3`、`--dsw-alias-border-l3/l4`、`--dsw-alias-button-primary-fill/-hover`、`--dsw-alias-button-ghost-active-fill`、`--dsw-alias-card-fill`、`--dsw-alias-interactive-bg-hover`、`--dsw-alias-label-tertiary`、`--dsw-alias-label-caption`、`--dsw-alias-link`、`--dsw-alias-tooltip-bg`、`--dsw-alias-toast-bg`、`--dsw-alias-menu-icon`、`--dsw-alias-scrollbar-bg-l1` 等。
其它前缀：`--dsw-static-*`（色板原色）、`--dsw-radius-xs/sm/md/lg/xl/panel`、`--dsw-font-family` / `--ds-font-family-code`（`<PKG>\dsh-client-ui-theme\src\styles\base.css`）、`--dsh-content-font-size` / `--dsh-code-font-size` / `--dsh-terminal-font-size` / `--dsh-font-family-text|code|terminal` / `--dsh-hairline-width`。

### 6.2 深浅色切换机制

`<PKG>\dsh-client-ui-layout\src\client\theme-presenter.ts` L16-28、L81-104：

```ts
/** Body attribute selecting the dark base palette in the token stylesheets. */
export const DARK_ATTRIBUTE = 'data-ds-dark-theme'
/** Root attribute publishing the theme source (`light`, `dark`, or `system`) ... */
export const THEME_SOURCE_ATTRIBUTE = 'data-ds-theme-source'
...
apply(snapshot: ThemeSnapshot): void {
  const scheme = snapshot.active.colorScheme
  document.documentElement.style.colorScheme = scheme
  document.documentElement.setAttribute(THEME_SOURCE_ATTRIBUTE, snapshot.preference === 'system' ? 'system' : scheme)
  const body = document.body
  if (scheme === 'dark') body.setAttribute(DARK_ATTRIBUTE, '')
  else body.removeAttribute(DARK_ATTRIBUTE)
  for (const [role, name] of Object.entries(FONT_SIZE_VARIABLES)) body.style.setProperty(name, `${snapshot.fontSizes[role as FontRole]}px`)
  ...
  for (const [name, value] of Object.entries(snapshot.active.tokens)) { body.style.setProperty(name, value); this.appliedTokens.push(name) }
```

- 偏好 `light | dark | system`，`system` 由 `matchMedia('(prefers-color-scheme: dark)')` 解析（`<PKG>\dsh-client-ui-theme\src\client\index.ts` L224-236、L416-433）；变化发 `theme/change` 事件。
- **插件只需写 `var(--dsw-alias-*)`，深浅色自动跟随**（变量定义在 `body` / `body[data-ds-dark-theme]`）。
- 读主题：`useTheme(selector)` 标准 prop（`index.ts` L52-68；"Branch light and dark presentation only on `active.colorScheme`"）；或 `ctx.get('theme').getTheme()` / `ctx.on('theme/change', …)`。
- 覆盖 token：`ctx.get('theme').overrideTokens(source, { '--dsw-alias-x': { light: '…', dark: '…' } })`（`index.ts` L389-414；裸字符串会抛教学错误）。

### 6.3 插件样式写法

- 手写 JS 没有 CSS module 构建，官方建议：**组件内渲染 `<style>` React 元素**（卸载即移除）或在 `apply` 里 `ctx.effect(() => { const el = document.createElement('style'); el.textContent = css; document.head.append(el); return () => el.remove() })` — `<PKG>\dsh-agent-preset\skills\dsh-doc\references\ui-plugin.md` L13："Register styles, timers, listeners and other resources inside `apply` with `ctx.effect`/`ctx.on` and return their cleanup functions. Component-local styles can render as React elements so unmounting removes them."
- 动态包有专用 `styles.insert(css)`（`evaluator.ts` L78-112）。
- 类名加插件前缀；`--dsw-alias-*` 之外的字面颜色只用于插画（`practices.md` L35）。
- 样式默认全局；`__unstable_enable_client_isolation: style` 只对构建产物（`record.meta().stylesheets`）生效，**手写 JS 不适用** — `<PKG>\dsh-client-ui-renderer\README.md` L41-47、L107。
- 浮层需要 portal：`useDocumentPortal()`（`README.md` L36）；输入区/标题区 slot 文档明确要求 "fixed overlays must portal to the document body"。

---

## 7. 本地化

`<PKG>\dsh-client-locale\src\client\index.ts`：

- 服务：`ctx.get('locale')`（`ctx.provide('locale', locale)` L588）。
- 注册字典（L390-441）：`register(ns, { zh, en, ja, es, fr, de, ru, pt })`（类型化形式，要求 zh+en 齐全）或 `register(ns, locale, dict)`（单语言非类型化）；重复 `(ns, locale)` 抛错；返回 disposer。
- 绑定翻译（L452-468）：`const t = ctx.locale.bind('my-ns')` → `t(key, params?)`，引用稳定。
- 查找与回退（L470-487）：

```ts
private translate(ns: string, key: string, params?: Record<string, unknown>): string {
  const chain = this.fallbackChain(this.snapshot.active)
  const template = this.lookup(ns, key, chain)
    ?? (ns !== COMMON_NS ? this.lookup(COMMON_NS, key, chain) : undefined)
    ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match)
}
```

  **没有 locale 资源时 `t(key)` 返回 key 本身**（不抛错）；先走本命名空间 → `common` 命名空间 → key。参数为 `{name}` 占位替换。
- 其它：`getLocale()` → `{ active, locales, revision }`、`getSnapshot()`、`subscribe(fn)`、`setLocale(id)`、`addLanguage({ id, label, fallback })`、`resolveText(text)`；事件 `locale/change`。
- slot 注册写 `locale: 'my-ns'` → 组件 props 得到 `t`（`<PKG>\dsh-client-ui-slots\src\client\index.ts` L93-98 `PropsLocale`；`registry.ts` L315-323 `installLocale`）。
- `package.json` 的 `./locale/*.json`（`meta.title` / `meta.description` / `meta.detail`）是 **Plugin Manager 展示元数据**，与 Client 字典无关（`<PKG>\dsh-agent-preset\skills\dsh-doc\references\host-plugin.md` L33-45）。

---

## 8. 模块加载

### 8.1 `window.__ModuleLoader__.load({ id, factory })`

注册形状 — `<PKG>\dsh-package-manifest\src\client-module.ts` L23-70：

```ts
/** Dependency resolver supplied to a JavaScript module factory. */
export interface ClientBundleRequire {
  (specifier: string): unknown
  async(specifier: string, options?: ClientAsyncRequireOptions): Promise<unknown>
  asset(reference: string): string
}
/** Materialize JavaScript exports without producing stylesheet resources. */
export type ClientModuleFactory = (require: ClientBundleRequire) => Record<string, unknown>
/** One executable browser entry or package-local chunk with optional deferred metadata. */
export interface DshClientModuleManifest {
  readonly id: string
  readonly chunk?: string
  readonly deps?: readonly string[]
  readonly factory: ClientModuleFactory
  readonly meta?: ClientModuleMetaFactory
  readonly provides?: Readonly<Record<string, ClientModuleFactory>>
}
```

`id` 规则 — `<PKG>\dsh-client-modules\src\client\manifest.ts` L106-108、L276-285：

```ts
export interface WebBootEntry {
  /** Entry name == package name. */
  id: string
  ...
function stripClientSuffix(spec: string): string {
  return spec.endsWith('/client') ? spec.slice(0, -'/client'.length) : spec
}
```

`require` 解析顺序 — `<PKG>\dsh-client-modules\src\client\system.ts` L488-514：

```ts
const resolve = (spec: string): unknown => {
  if (spec.startsWith('./')) return this.requireChunk(ownerId, spec)
  const id = this.resolveModuleId(spec)
  const record = this.loadCache.get(id)
  if (record !== undefined) return record.exports
  if (this.factories.has(id) || this.provided.has(id)) return this.materialize(id).exports
  throw new Error(
    `client-modules: require("${spec}") missed the module table — not a materialized module, `
    + 'and no registered package factory (a build-time externals drift, or a dynamic dependency that did not arrive)',
  )
}
```

- 可 `require` 的 id：已物化模块、已注册工厂、`provides` 提供的 id（如 `react`）、`<pkg>` 或 `<pkg>/client`（归一为包名）、同包 `./client.<name>.js` chunk。**其它一律抛错**（`require('@deepseek-ai/dsh-client-ui-primitives')` 会抛）。
- 重复注册同一 id 抛错（`system.ts` L262-265）。
- `provides` 只允许 `immediately` 行（`system.ts` L284-310）。

**React 提供者** — `<PKG>\dsh-client-ui-react\lib\client.js`（单行，节选）：

```js
window.__ModuleLoader__.load({id:`@deepseek-ai/dsh-client-ui-react`,deps:[`./client.react.js`,`./client.react-jsx-runtime.js`,`./client.react-dom.js`,`./client.react-dom-client.js`,`./client.react-virtual.js`],factory:require=>{...;function apply(){}exports.apply=apply;return module.exports},provides:{"react":require=>require("./client.react.js"),"react/jsx-runtime":require=>require("./client.react-jsx-runtime.js"),"react-dom":require=>require("./client.react-dom.js"),"react-dom/client":require=>require("./client.react-dom-client.js"),"@tanstack/react-virtual":require=>require("./client.react-virtual.js")}});
```

### 8.2 `dsh.client` 清单字段

`<PKG>\dsh-package-manifest\src\types.ts` L86-100：

```ts
/** Client module declaration read by client-modules and the client build. */
export interface DshClientManifest {
  /** Client platform identifier; the Web consumer selects `web`. */
  platform: string
  /** Informational package-name dependencies, not Cordis service injection. */
  inject?: string[]
  /** Boot phase-one registration barrier; absent means the shared application batch. */
  immediately?: boolean
  /**
   * Exact module-table requests beyond the implicit client baseline, including
   * subpaths such as `<pkg>/client`; absent means baseline externals only.
   */
  external?: string[]
}
```

- `platform: 'web'` 必须；缺 `./client` export 抛错（`<PKG>\dsh-client-modules\src\index.ts` L944-948）。
- `dsh.client.inject` = **包名**（到达顺序边），**不是** cordis 服务名；`immediately: true` = stage-one 预取（脚本在任何 bundle 被 import 前执行，可 `provides`）；`external` = 额外模块表请求。
- 模块导出对象的 `inject`（fiber inject）= **cordis 服务名**（如 `['slots']`），Loader 等待这些服务；`apply(ctx, config)` 是插件体（ui-layout `index.ts` L160 注释："the loader passes all module exports as an object plugin"）。

### 8.3 `__DSH_BOOT__` 结构与 entry 状态

`<PKG>\dsh-client-modules\src\client\manifest.ts` L151-168：

```ts
/** The composed client entry graph the host injects as `window.__DSH_BOOT__`. */
export interface WebBootGraph {
  rev: string
  release?: WebBootRelease
  entries: WebBootEntry[]     // { id, url, rev, inject?, immediately?, external?, config?, isolation? }
  batches: WebBootBatch[]     // { phase: 'bootstrap' | 'application', url, rev, entries }
}
```

- `url` 形如 `plugins/??<pkg>/client.js&rev=<rev>`（`src\index.ts` L289-307）。
- entry 状态：`ctx.get('modules').entries.state` — `<PKG>\dsh-client-modules\src\client\entries.ts` L14-18：

```ts
export interface ClientEntryState {
  /** True while a snapshot, retry or code replacement is being applied. */
  readonly syncing: boolean
  /** Package ids and failure texts from the latest reconciliation; ... */
  readonly failures: readonly { readonly id: string; readonly message: string }[]
}
```

- 页面 facade：`window.__ModuleLoader__` = `{ mode: 'queue'|'live', pendingQueue, load(registration), create(options) }`（`manifest.ts` L450-468）；脚本通过 `<script src=…>` 加载（`main-realm.ts` L5-18）。

### 8.4 HMR（`client.js` 更新到达已打开页面）

- Host：`<PKG>\dsh-client-hmr\src\index.ts` L63-84 —— 定时 stat 轮询 bundle（默认 500ms），变化则 `ctx.clientModules.rebuilt(id)`。
- Client：`<PKG>\dsh-client-hmr\src\client\index.ts` L95-113：

```ts
const sinks: PluginEventSinks = {
  baseline: (frame) => { run(() => entries.sync(frame.graph)) },
  increment: (frame) => {
    switch (frame.type) {
      case 'graph': run(() => entries.sync(frame.graph)); break
      case 'rebuilt': run(() => entries.reload(frame.id, frame.rev)); break
```

  → `ClientEntries.reload` → `invalidateForReplacement(id, rev)`（`system.ts` L172-175）→ 旧 fiber 拆除（`entry-lifecycle.ts` `tearDownEntryFiber`）→ 重新拉 `/plugins/<pkg>/client.js?rev=<rev>` 并重跑 factory。
- ⚠️ 本地 skill `dsh-plugin-dev` 写"改 client.js 后必须重启 dsh / 无热加载"，**对 0.3.0-rc.4 已过时**；`<PKG>\dsh-agent-preset\skills\dsh-doc\references\host-plugin.md` L77："a Client bundle whose `client.js` changed reaches open pages through Client HMR."

---

## 9. React 版本与 hooks

- `<PKG>\dsh-client-ui-react\package.json` L40-44：`"react": "^19.3.1"`, `"react-dom": "^19.3.1"`；`<PKG>\dsh-client-ui-react\lib\client.react.js` 内 `exports.version=\`19.3.1\``。
- `require('react')` 返回 **React 命名空间本身**（不是 `{ default }`）：同文件导出 `useState, useEffect, useLayoutEffect, useInsertionEffect, useMemo, useRef, useReducer, useId, useImperativeHandle, useOptimistic, useSyncExternalStore, useTransition, useDebugValue, useDeferredValue, useCallback, use, useAct, …`（尾部导出列表）。
- `require('react-dom')`、`require('react-dom/client')`（`createRoot` / `createPortal` 在 `react-dom`）、`require('react/jsx-runtime')`、`require('@tanstack/react-virtual')` 均可用。
- **可以用 hooks**：slot 组件就是宿主 renderer 渲染的 React 函数组件；官方文档示例直接 `useSession(...)`（`slots.md` L41-44）。动态包内建只列 `React.createElement/useState/useEffect`（`providers.ts` L51-54）。

---

## 10. 限制与禁忌

1. **不要注册 `root`** — `registry.ts` L30-44（"DO NOT register here … the page would render your component alone"）。
2. **不要替换 app root / 追加第二个应用到 `document.body` / 在组件外写 DOM** — `references\ui-plugin.md` L13："Do not replace the app root or append a second application to `document.body`."；`references\practices.md` L37："Do not write DOM outside your component or append to `document.body`."
3. **不要用 iframe 承载插件页** — `practices.md` L34："Render plugin pages as React components in a slot. Do not serve an HTML page from the Host and embed it in an iframe: an iframe document does not receive the host's theme tokens, light/dark switching, or `ctx.locale`."
4. **不要 `require('@deepseek-ai/dsh-client-ui-primitives')` 或任何其它 Harness Client 包** — `practices.md` L36："Do not `require('@deepseek-ai/dsh-client-ui-primitives')` or load any other Harness Client package as a module; `dsh.client.inject` entries only order activation and stay allowed. They change without notice, and a throwing component blanks your slot entry (console: `slot entry crashed in '<slot>'`). Write your own controls instead …"。运行期 `require` 也会直接抛 `missed the module table`（`system.ts` L499-502）。
5. **不要读其它插件的 DOM / 样式表 / 组件源码来估算位置** — `ui-plugin.md` L13："Do not read another plugin's DOM, stylesheet, or component source to estimate placement; choose a slot that already allocates space."
6. **扩展规则** — `<PKG>\dsh\docs\subsystems\slots.md` L296-303：
   - "Import another feature package only for declarations with `import type`; never import or re-export its runtime values."
   - "Declare a new child slot only in the component that owns and renders that location. Other packages wait with `ctx.slots.inject()` and contribute through `ctx.slots.register()`."
   - "Keep business and transport state in their owning Cordis services or Client models."
   - "Keep observable source and snapshot identities stable between changes."
   - "Pass JSON-compatible data and callbacks between UI domains."
   - "Treat `single` and an occupied keyed cell as replacement points. Use fresh list or hoc ids, or an unoccupied key, for additive extensions."
7. **slot 组件崩溃的表现**：`console.error("slot entry crashed in '<slot>':", error)`；渲染 `<div data-plugin="" data-slot-error="<slot>">`（空占位，**不显示错误文本**）；single/keyed/list 会 **abdicate**（该 cell 退到下一优先级；全部退位后保留崩溃占位）；chain/hoc 不退位；Factory 崩溃只影响该 occurrence（`scoped-slots.tsx` L454-511、L1476-1484）。装配错误（`SlotAssemblyError`）会穿透 boundary 向上抛。
8. **动态 Client half 的额外限制**：`fetch` / `require` / `setTimeout` / `setInterval` 等被陷阱遮蔽并抛教学错误（`evaluator.ts` L43-63）；`ctx` 只暴露 `ctx.get` + 生命周期动词 + `inject` 声明过的服务（`guard.ts` L194-239）；`tool.view.cordis` 只接受 key `self`（`guard.ts` L119-124）。
9. **包边界** — `web-client.md` L109-113："Feature plugin packages may share declarations through `import type`; they do not runtime-import or re-export another feature plugin's values."
10. **注入顺序**：`dsh.client.inject` 是包名（到达排序），模块导出 `inject` 是服务名；混淆会导致 entry 永久 pending（skill `dsh-plugin-dev` §1；本版本 boot 审计对必需 entry 未激活会拒绝启动、对其它 entry 给一条 console warning，`web-client.md` L26）。

---

## 11. 最小可行代码片段（可直接照抄）

### 11.1 插件包

```
my-plugin/
  package.json
  cordis.patch.yml
  index.js        # Host 半（可只有空 apply）
  client.js       # 浏览器半（手写 CJS 工厂）
  locale/en.json, locale/zh.json   # Plugin Manager 展示元数据（可选）
  icon.svg                      # 可选
```

`package.json`：

```json
{
  "name": "@local/my-plugin",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./client": "./client.js",
    "./package.json": "./package.json",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg"
  },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "inject": ["@deepseek-ai/dsh-client-ui-conversation"] }
  }
}
```

`cordis.patch.yml`：

```yaml
- insert:
    - id: my-plugin
      name: '@local/my-plugin'
```

### 11.2 `client.js`（静态插件；侧边栏入口 + 独立页面 + turnTail 按钮 + Host 调用）

```js
window.__ModuleLoader__.load({
  id: '@local/my-plugin',                 // 必须等于包名
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var React = require('react')          // React 19.3.1 命名空间
    var h = React.createElement

    var PANEL_ID = 'my-plugin'

    // ---- 侧边栏图标（sidebar.panellist，owner: { size, active }）----
    function PanelIcon(props) {
      return h('svg', { width: props.size, height: props.size, viewBox: '0 0 16 16', 'aria-hidden': true },
        h('circle', { cx: 8, cy: 8, r: 6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }))
    }

    // ---- 独立页面（main，keyed）—— 组件在 apply 内定义，直接闭包 ctx ----
    function makePage(ctx) {
      return function Page() {
        var state = React.useState('idle'), status = state[0], setStatus = state[1]
        var onClick = function () {
          setStatus('calling…')
          callHost(ctx, 'ping', { hello: 'world' }).then(function (v) { setStatus(JSON.stringify(v)) },
            function (e) { setStatus('error: ' + e.message) })
        }
        return h('div', { style: { padding: 16, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)' } },
          h('h1', null, 'My plugin'),
          h('button', { onClick: onClick, className: 'my-plugin-btn' }, 'Call host'),
          h('pre', null, status))
      }
    }

    // ---- 每轮末尾按钮（conversation.chat.turnTail，owner: { turn, seq, openFile }）----
    function TurnTail(props) {
      return h('button', {
        className: 'my-plugin-tail',
        onClick: function () { props.openFile('README.md') },
      }, 'Turn ' + props.turn.turn + ' · seq ' + props.seq)
    }

    // ---- Client → Host（自建逻辑通道；见 §3.2）----
    function callHost(ctx, method, payload) {
      var connection = ctx.get('connection')
      return connection.rpc.call('/my-plugin', method, payload).then(function (result) {
        if (!result.ok) throw new Error(result.error.code + ': ' + result.error.message)
        return result.value
      })
    }

    function apply(ctx) {
      var slots = ctx.get('slots')
      var locale = ctx.get('locale')

      // 字典（缺 key 时 t() 返回 key 本身）
      ctx.effect(function () {
        return locale.register('my-plugin', {
          zh: { panel: '我的插件' }, en: { panel: 'My plugin' },
        })
      }, 'my-plugin: dictionaries')
      var t = locale.bind('my-plugin')

      // 侧边栏入口：id 必须等于 main 的 key
      slots.inject('sidebar.panellist', function () {
        return slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: function () { return t('panel') } }, PanelIcon)
      })
      // 独立页面
      slots.inject('main', function () {
        return slots.register({ name: 'main', key: PANEL_ID }, makePage(ctx))
      })
      // 每轮末尾
      slots.inject('conversation.chat.turnTail', function () {
        return slots.register({ name: 'conversation.chat.turnTail', id: 'my-plugin.tail', order: 50 }, TurnTail)
      })
      // 样式：apply 内注册、返回清理函数
      ctx.effect(function () {
        var el = document.createElement('style')
        el.textContent = '.my-plugin-btn,.my-plugin-tail{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);padding:4px 8px}'
        document.head.append(el)
        return function () { el.remove() }
      }, 'my-plugin: styles')
    }

    // fiber inject = cordis 服务名（不是模块 id）
    module.exports = { name: '@local/my-plugin', inject: ['slots'], apply: apply }
    return module.exports
  },
})
```

进入页面：`ctx.get('layout').selectPanel('my-plugin')`（在任意事件回调里调用）。

### 11.3 `index.js`（Host 半：RPC 通道 + WebSocket 推送）

```js
export function apply(ctx) {
  // 1) 逻辑 RPC 通道：Client 用 connection.rpc.call('/my-plugin', 'ping', payload)
  ctx.effect(() => ctx.connection.rpc.handle('/my-plugin', async (endpoint, payload, signal, peer) => {
    if (endpoint === 'ping') return { ok: true, value: { pong: payload, principal: peer.principal.kind } }
    return { ok: false, error: { code: 'my-plugin/unknown-endpoint', message: endpoint, details: {} } }
  }), 'my-plugin: rpc channel')

  // 2) 推送：WebSocket（Client 用 ctx.get('connection').openWebSocket('/my-plugin/ws')）
  ctx.effect(() => ctx.webServer.registerUpgrade({
    path: '/my-plugin/ws', auth: 'required',
    handler: (req, socket, head, peer) => {
      if (peer?.principal.kind !== 'owner') { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return }
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')  // 需自行实现 WS 帧
    },
  }), 'my-plugin: ws')
}
```

### 11.4 右栏标签页（最小）

```js
var tabs = ctx.get('sidebarRightTabs')
var right = ctx.get('sidebarRight')
var DEF_ID = '@local/my-plugin/task', KIND = 'my-plugin-task'
ctx.effect(function () {
  return tabs.register({ id: DEF_ID, kind: KIND, title: function () { return 'My task' }, guide: [{ id: 'new', order: 50, title: function () { return 'My task' } }] })
})
slots.inject('sidebar.right.pane.tab', function () {
  return slots.register({ name: 'sidebar.right.pane.tab', key: DEF_ID }, function (props) {
    var info = props.useTabInfo()            // slot 级 inject.hooks → useTabInfo
    return h('div', null, 'tab ' + info.tab.id + ' visible=' + info.tab.visible)
  })
})
// 打开：right.openTab(KIND, { params: {...} })
```

---

## 12. 最值得亲自复核的 3 个源码位置

1. `<PKG>\dsh-client-ui-renderer\src\client\registry.ts` L28-46（`root` 禁注册）+ L228-290（`slots.inject` 语义）——决定"往哪里注册、什么时候生效、何时撤销"。
2. `<PKG>\dsh-client-connection\src\client\index.ts` L146-188 与 `<PKG>\dsh-client-connection\src\client\rpc.ts` L31-78 —— 本版本 `connection` 的真实成员（**无 `.api`/`.fetch`**）与 RPC 线上格式；旧 skill 里的 `connection.api.host.openPath` 已不成立。
3. `<PKG>\dsh-client-ui-schedule\src\client\index.ts` L106-299 —— 一个插件同时落地"右栏标签页 + 独立主页 + 侧边栏入口 + turnTail + 远程调用 + 事件订阅"的完整官方范例。

（次要但关键：`<PKG>\dsh-client-modules\src\client\system.ts` L488-532 的 `require` 解析；`<PKG>\dsh-api-remotes\src\remote-events.ts` L27-59 的 `$on` 白名单。）

---

## 附录 A：实时 inspect 摘要（运行中的 Client）

- `Slots.listSubTree`：声明树见 §1.2；`main` 当前 occupants：`plugins`、`conversation`、`schedules`；`sidebar.panellist`：`plugins`(order 0)、`schedules`(order 10)；`shell.overlay`：24 条官方条目。
- `Theme.listTokens`：14 个 token（§6.1），全部 `requiresLightAndDark: true`。
- `Builtin.listBuiltins`（动态 Client half）：`ctx`、`React`、`host.call`、`styles.insert`、`console`。
- `Service.listService`（Client）：`layout`、`locale`、`sessions`、`slots`、`theme`、`timer`、`uiWorkspace`、`workspaces`（**`connection` / `remote` 未编目**，但源码 `ctx.provide('connection', handle)`、`super(ctx, 'remote')` 存在）。
- `Event.listEvents`（Client）：`connection/reset`、`locale/change`、`slots/changed`、`theme/change`（均 `emit`）。

## 附录 B：本报告引用的文件清单（绝对路径）

```
<PKG>\dsh-client-ui-slots\src\client\index.ts
<PKG>\dsh-client-ui-renderer\src\client\registry.ts
<PKG>\dsh-client-ui-renderer\src\client\scoped-slots.tsx
<PKG>\dsh-client-ui-renderer\README.md
<PKG>\dsh-client-ui-layout\src\client\index.ts
<PKG>\dsh-client-ui-layout\src\client\service.ts
<PKG>\dsh-client-ui-layout\src\client\AppFrame.tsx
<PKG>\dsh-client-ui-layout\src\client\theme-presenter.ts
<PKG>\dsh-client-ui-sidebar\src\client\contract\slots.ts
<PKG>\dsh-client-ui-sidebar-right\src\client\contract\slots.ts
<PKG>\dsh-client-ui-sidebar-right\src\client\tab-registry.ts
<PKG>\dsh-client-ui-sidebar-right\src\client\service.ts
<PKG>\dsh-client-ui-sidebar-right\src\client\index.ts
<PKG>\dsh-client-ui-plugin-manager\src\client\index.ts
<PKG>\dsh-client-ui-schedule\src\client\index.ts
<PKG>\dsh-client-ui-settings\src\client\contract\slots.ts
<PKG>\dsh-client-ui-conversation\src\client\contract\slots.ts
<PKG>\dsh-client-ui-conversation\src\client\contract\conversation.ts
<PKG>\dsh-client-ui-conversation\src\client\conversation\event-registry.ts
<PKG>\dsh-client-ui-chat\src\client\contract\slots.ts
<PKG>\dsh-client-ui-chat\src\client\contract\chat-nodes.ts
<PKG>\dsh-client-ui-chat\src\client\chat\TurnTailNodeView.tsx
<PKG>\dsh-client-ui-chat\src\client\chat\ChatNodeSeat.tsx
<PKG>\dsh-client-ui-chat\src\client\conversation-nodes\turn-tail.ts
<PKG>\dsh-client-ui-chat\src\client\conversation-nodes\chat-snapshot-builder.ts
<PKG>\dsh-client-ui-session\src\client\index.ts
<PKG>\dsh-client-ui-theme\src\client\index.ts
<PKG>\dsh-client-ui-theme\src\styles\design-platform.css
<PKG>\dsh-client-ui-theme\src\styles\base.css
<PKG>\dsh-client-ui-react\package.json
<PKG>\dsh-client-ui-react\lib\client.js
<PKG>\dsh-client-ui-react\lib\client.react.js
<PKG>\dsh-client-locale\src\client\index.ts
<PKG>\dsh-client-connection\src\client\index.ts
<PKG>\dsh-client-connection\src\client\rpc.ts
<PKG>\dsh-client-connection\src\client\socket.ts
<PKG>\dsh-client-connection\src\index.ts
<PKG>\dsh-client-connection\src\rpc.ts
<PKG>\dsh-client-connection\src\rpc-host.ts
<PKG>\dsh-client-connection\src\api-path.ts
<PKG>\dsh-api-gateway\src\client\index.ts
<PKG>\dsh-api-gateway\src\index.ts
<PKG>\dsh-api-remotes\src\client\index.ts
<PKG>\dsh-api-remotes\src\remote-events.ts
<PKG>\dsh-api-session-controller\src\client\contract\sessions.ts
<PKG>\dsh-api-session-controller\src\client\contract\snapshot.ts
<PKG>\dsh-client-modules\src\index.ts
<PKG>\dsh-client-modules\src\client\manifest.ts
<PKG>\dsh-client-modules\src\client\system.ts
<PKG>\dsh-client-modules\src\client\entries.ts
<PKG>\dsh-client-modules\src\client\main-realm.ts
<PKG>\dsh-client-hmr\src\client\index.ts
<PKG>\dsh-client-hmr\src\index.ts
<PKG>\dsh-package-manifest\src\client-module.ts
<PKG>\dsh-package-manifest\src\types.ts
<PKG>\dsh-host-webserver\src\index.ts
<PKG>\dsh-host-frontend-static\src\index.ts
<PKG>\dsh-cordis-client-runner\src\client\providers.ts
<PKG>\dsh-cordis-client-runner\src\client\evaluator.ts
<PKG>\dsh-cordis-client-runner\src\client\guard.ts
<PKG>\dsh-experimental-inspector\src\host\plugin.ts
<PKG>\dsh\docs\subsystems\slots.md
<PKG>\dsh\docs\subsystems\web-client.md
<PKG>\dsh-agent-preset\skills\dsh-doc\references\ui-plugin.md
<PKG>\dsh-agent-preset\skills\dsh-doc\references\practices.md
<PKG>\dsh-agent-preset\skills\dsh-doc\references\host-plugin.md
<PKG>\dsh-agent-preset\skills\dsh-doc\templates\decoration\client.js
<PKG>\dsh-agent-preset\skills\dsh-doc\templates\decoration\package.json
```

其中 `<PKG>` = `C:\Users\a\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai`。
