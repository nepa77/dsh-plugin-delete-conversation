---
name: dsh-plugin-delete-conversation
description: 当「删除会话」插件的菜单行不工作、消失或报错，或 Harness 升级之后需要重新适配时使用。本手册说明该重新读取哪些实时接口、记录下来的期望形状是什么、该改哪个调用点、按什么顺序验证，以及怎么回滚。
---

# 重新适配 dsh-plugin-delete-conversation

Harness 的插件接口不承诺长期稳定，而本插件必须触碰一些 Harness 没有当作公开 API 的内部能力（会话持久化的磁盘布局、工作区存储域、会话停止路径）。因此它按"随时可以重新适配"来设计：宿主半边不导入任何 `@deepseek-ai/*` 包，所有能力都用 `ctx.get(名称)` 取用并做能力检测；也不声明 `@deepseek-ai/dsh-*` 的 peer 依赖，升级不会因为版本门被拒绝加载。

**版本 1.0.6。** 本插件不与其他 bundle 共享代码，所以 Harness 升级只会影响 `compat/expected-surface.json` 里列出的那些接口面。

## 收到问题报告时的第一步

先读插件自己的结论，而不是猜：

```powershell
curl.exe -s http://127.0.0.1:19387/dsh-plugin-delete-conversation/doctor
```

- 每条检查都有 `level`：`required` 缺失即功能不可用，`fallback` / `optional` 缺失只是某一步降级，`info` 是记录性信息。
- `requiredFailures` 就是"这次升级需要改哪里"的清单；启动日志里也会有一行 `needs adaptation for this DSH build — missing: …`。
- 若 doctor 路由本身 404，说明宿主半边没有激活：先确认 profile 里有 `delete-conversation` 这一行，再看启动日志里这个 fiber 的报错。

## 第一步：重新采集实时契约

`compat/expected-surface.json` 是**记录**，不是契约；契约永远是运行中的实时接口。用 `cordis_inspect_list` 确认当前有哪些 Provider，然后按需查询：

| 需要确认的东西 | 查询方式 |
|---|---|
| 宿主服务及其方法签名 | host `Service.listService`（不带 `service` 得到目录，带上某个 `service` 得到它的完整契约与引用类型） |
| `storageDomain` / `workspaceRegistry` / `sessions` / `agents` / `sessionPersistence` / `webServer` / `skills` | 同上，`service` 设为对应键名 |
| 宿主事件（`workspace/session-stop`、`domain/changed`） | host `Event.listEvents`，再带上具体 `event` 拿到监听签名 |
| 插件的 loader 行是否存活 | host `Config.listConfigs`，`name` 设为 `dsh-plugin-delete-conversation` |
| 侧边栏槽位契约与当前占用者 | client `Slots.listSubTree`，`root` 设为 `sidebar.workspaces.session.menu.item` |
| 客户端服务/内置符号/主题变量 | client `Service.listService`、`Builtin.listBuiltins`、`Theme.listTokens` |

采集完与 `compat/expected-surface.json` 的每个 `expected` 逐条对比，只改动真正变化的地方。

## 依赖面清单

### 宿主侧

| 依赖面 | 期望 | 失效时怎么办 |
|---|---|---|
| `ctx.get('storageDomain').get('workspace')` | **0.4.0 起域 `workspace` v3**（此前 v2），`single` 布局；`table('workspaces')` 的记录是 `{title, defaultEnvironmentId, sessionIds, createdAt, updatedAt}`（v2 的 `path` 移到了新的 `environments` 表，`Workspace.path` / `status()` 已删；成员归属不再取决于 cwd）；`global` 仍是 `{initialized,defaultWorkspaceId,workspaceIds,archivedSessionIds,pinnedSessionIds,pendingMutation?}` | 域/表改名或版本被拒：删除会以 `workspace-domain-unavailable` 中止（什么都不动）。按实时契约改域名、表名与字段名；v3 下别去读记录的 `path` |
| `workspaceRegistry.archiveSession(id, {stopActivity:true})` | 先写归档闸门，再发 `workspace/session-stop`；这个顺序是安全性的来源。**0.4.0 起 `workspace/session-stop` 的 payload 是 `{sessionIds: [...]}`**（此前 `{sessionId}`），`archiveSession` 自己派发单元素列表 | 方法改名或消失：必须保留"先写闸门、再停止"的顺序。若只能自己发事件，payload 用 `{sessionIds: [id]}`，用 `ctx.parallel` 派发 |
| `workspaceRegistry.deleteSession(id)`（0.4.0 新增；**1.0.0 起是「会话数据」的主路径**） | 官方永久删除：根 + subagent/side 后代（fork、rewind 不算）；`workspace/session-stop {sessionIds}` → 等 `deleteReleaseTimeoutMs`（默认 3000）→ 逐成员 `sessionPersistence.reserveDeletion(id)` 拿写锁 → 后代先删 → 清 header 索引 / 归属 / 归档置顶 → 发 `workspace/session-deleted {sessionIds}`。不碰 `session_projcache` | 1.0.0 的 `officialDeleteSession()` 在 archive 闸门 + activity 轮询之后调它；返回 ids（根在前）→ 逐 id 删 projcache → 再做其它范围（附件/定时任务按**整个删除集合**收集）。子会话/side 无条件被删，「其他」里不再有子会话可选。缺失、或 `sessionPersistence.capabilities().delete === false`（SQLite）→ 旧流程回退 |
| `workspaceRegistry.list()` → `Workspace.detachSession(id)` | 唯一会从 `sessionIds` 里移除会话的官方写入路径 | 消失时自动退化为直接写 `workspaces` 表（保留所有未修改字段） |
| `workspaceRegistry.unarchiveSession` / `unpinSession` | 清理归档/置顶归属，走 registry 自己的串行写链 | 消失时退化为直接写域 global，并等 `pendingMutation` 结束 |
| `ctx.get('sessions').get(id)`、`ctx.get('agents').get(id)` | `sessions.get` 判断会话是否存活。**0.3.0 起 `Agent` 只有 `{ id }`，没有 `status`**——判断"回合是否仍在运行"要问 `ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))`：返回 `SessionActivity[]`（`turn` / jobs / subagents / schedules），非空即仍在活动；`archiveSession(..., {stopActivity:true})` 之后照旧最多轮询 5 秒等它变空。旧的 `agent.status === 'running'` 只作为老版本回退 | 两个都缺失时无法判断运行状态，不要盲删；`waterfall` 缺失时退回旧 status 字段 |
| `ctx.get('sessionPersistence').stat(id)` | 读 header（`cwd`）并在删除后复核；0.2.1 起快照多了一个 `formatStatus?: 'current' \| 'migration-required'`，只作信息用。`sizeBytes` 用来在弹窗里显示日志大小 | 可选。注意这个接口在任何版本都是只追加的：**没有删除方法**，日志由插件自己删 |
| `ctx.get('sessionPersistence').open(id, 'read')` → `read(offset, length)` | 读取会话事件，用来找"这个会话写过哪些文件"。`read` 返回 `{eventState, events}`，`offset` 是事件序号；每页 200 条，最多 2 万条。`tool/call` 事件的 `data.arguments` 是 JSON 字符串，`assistant/message` 的 `content` 里有 `file`/`image` 块（带 `attachment.name`） | 不可用或解析失败时，"产出文件"降级为"无法列出"，删除与其它范围不受影响。**不要**自己去解压 `session.v4.jsonl.zstd`：它是追加式多帧 zstd，单帧解压只会读到第一帧 |
| `ctx.get('sessionPersistence').list()` | 列出所有会话快照（含 `header.cwd`），用来判断"这个工作目录是否还被别的会话使用" | 不可用时无法判断共享，因此工作目录选项一律按 blocked 处理（宁可不给勾） |
| 工作目录删除的护栏 | 拒绝：文件系统根、用户主目录、`<dshHome>`、DSH 安装目录及其上级；其它会话的 cwd 等于或位于该目录内时禁止；删除前先 `rename` 到 `<dir>.dsh-deleting-<时间戳>`（原子预检，可回滚），删完会话数据后再递归删 | 护栏只依赖 `os.homedir()`、`process.execPath` 与 `state.dshHome`，不依赖 DSH 契约 |
| 会话日志的磁盘布局 | `<dshHome>/sessions/<projectKey(cwd)>/<sessionId>/session.v*.jsonl[.zstd]` | 布局变化时改 `findSessionDirs()`；插件按 id 在候选根目录下扫描，不自己计算 projectKey。JSONL 后端的根来自一个必填 Config 字段且没有环境变量，因此候选根包括 `DSH_SESSIONS_DIR`、`DSH_SESSION_ROOT`、`ctx.config.sessionsRoot`、`<dshHome>/sessions`，以及 `dshHome` 下任何名为 `sessions` 的目录 |
| `session_projcache` 域 | 域 `session_projcache` v7，`per-record` 布局，表 `sessions`，键是 SessionId | 域不可用时自动退化为直接删 `<dshHome>/storages/session_projcache/sessions/<id>.json`（派生数据） |
| `ctx.get('webServer').register({kind,path,auth,handler})` | `handler(request, response, peer?)`，Node 风格的 request 与带 `writeHead/setHeader/end` 的 response。**0.3.0 起 `auth?: WebAuthenticationRule`（`'anonymous' \| 'required' \| 'deny' \| (request) => policy`），不写就是 `'required'`**：旧路由不带 `auth` 会得到 401（`doctor` 也一样）。本插件：`doctor` 声明 `auth:'anonymous'`（它本来就开放）；`delete` / `scope` / `client-status` 用一个策略函数——带自定义头的请求 `'anonymous'`（handler 仍会校验这个头），其余 `'required'` | 路由形状变化：浏览器半边会收到 401/404/405 并提示去看 doctor。也可以迁移到 `connection` 的 `POST api/<endpoint>` JSON-RPC；若愿意引入构建步骤，可以改用 `@Remote` + `ctx.remote` |
| `ctx.emit('api-session/removed', sessionId)` | Harness 自带的"会话已离开存活注册表"通知，各消费方据此重建列表 | 事件改名时，删除后列表可能残留，需要改成新的通知方式 |
| `ctx.get('skills').register({name,description,source,content})` | 把本手册注册成运行时技能。`source` 是**必填**字符串（`'runtime'`），缺了不会注册失败，但每次加载都会报 `loaded skill "<name>" source must be a string` | 可选，失败只记录日志；若技能能出现在目录里却加载失败，先查 `source` |

### 客户端侧

| 依赖面 | 期望 | 失效时怎么办 |
|---|---|---|
| `ctx.get('contextMenus')`（0.2.2 起） | 右键菜单服务是 `ctx.provide` 的上下文成员（**不是** Cordis Service，`Service.listService` 目录里查不到）。`register({ id, target: 'session', order, resolve })` 返回注销器；`resolve(value, signal)` 返回 `MenuAction[]`，字段有 `id` / `label` / `icon?: {key,src?}` / `danger?` / `separatorBefore?` / `afterContent?` / `children?` / `failureLabel?` / `run`。`target: 'session'` 的 value 是 `{ sessionId, displayTitle }`（`ContextMenuTargetMap`） | 服务缺失（0.2.1 及更早）：插件自动退回旧式组件行，功能不丢。字段改名：按 `packages/client/ui-context-menu/src/client/types.ts` 改 `activateDataPath()` 里的动作对象 |
| keyed Slot `contextMenu.icon` | 动作图标不再接受 React 节点，而是 `{ key }`；用 `ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({ name, key }, Icon))` 注册对应组件 | 槽位改名：改 `ICON_KEY` / `CLEAN_ICON_KEY` 与 `slots.inject` 的名字；图标组件永远返回 `null` 也不会崩 |
| keyed Slot `shell.overlay` + `Modal` / `Button` | 确认框注册在 `shell.overlay`（`list`），`inject` 面提供 `hooks: { pending, status, message }`（裸 `getSnapshot`/`subscribe` 源即可，渲染器会生成 `usePending(selector)` 等）与 `confirm`/`cancel`；弹窗用 `Modal({open,onClose,closeLabel,title,description,footer})` + `Button({variant:'outline',disabled,onClick})` 渲染，与内置归档确认框同形。**组件导出必须用真值判断**：`Modal`/`Button` 可能是 `forwardRef`/`memo` 对象，`typeof x === 'function'` 会把它们判成不可用（0.1.7 就是这样丢了确认框） | 原语缺失只影响外观：确认框会改用插件自带的遮罩/卡片与原生按钮。`shell.overlay` 改名时确认框无处渲染，需要改到新的 overlay 槽位；浏览器会通过 `/client-status` 报 `dialog=false`，doctor 显示为 `client:confirm-dialog` |
| 桥接 `POST /client-status` | 浏览器半边把"注册了什么"上报给宿主，doctor 以 `client:data-action` / `client:confirm-dialog` 两条 `optional` 检查与 `clientStatus` 字段展示。只存在内存里，宿主重启后需要页面重新加载一次 | 纯诊断：上报失败不影响删除。若 doctor 长期没有这两条，先确认页面加载过、再确认路由没被改名 |
| 旧式槽位 `sidebar.workspaces.session.menu.item`（回退用） | 0.2.2 起被标注为"legacy external rows，渲染在内置 Archive 动作之前"，内置动作已迁到 `ctx.contextMenus`。本插件只在 `contextMenus` 缺失时用它，`dataActive` 为真时该组件返回 `null`，所以菜单里永远只有一项 | 只在旧版 Harness 生效；新版只要数据动作注册成功就不再渲染 |
| `@deepseek-ai/dsh-client-ui-primitives` | 平台基线模块，无需 `dsh.client.external`。用 `MenuItemButton`（仅回退行）、`IconTrashOutlineRegular`、`Modal`、`Button` | 导出改名：`require` 已做保护，行与确认框各自的降级路径见上；可用 client `Builtin.listBuiltins` 与安装包 `src/index.ts` 核对导出名 |
| bundle 加载约定 | 一个 classic script 只注册工厂：`window.__ModuleLoader__.load({ id, factory })`，工厂返回 `{ apply, inject }`，并且只能 `require()` 平台基线模块 | 约定变化时菜单动作与回退行都不会出现——先用 `Slots.listSubTree` 与 `contextMenus` 的注册情况确认，再改 `src/client.js` 的包装层，或改为真正的构建产物 |
| 主题变量 | `--dsw-alias-state-error-primary`、`--dsw-alias-interactive-bg-hover-danger`、`--dsw-alias-label-caption` | 都带字面量兜底，改名只影响颜色；用 client `Theme.listTokens` 核对新名字 |

## 最近一次适配的记录（0.3.0-rc.4 → 0.4.0-rc.1）

`plugin_manager list_version_exemptions` → `0.4.0-rc.1`。doctor 直接 200 全绿、`verify-live.ps1` ALL CHECKS PASSED —— **这次没有需要改代码的破坏**，只更新了 compat 记录、本手册与版本号。把升级指南 `v0.3.0-rc.4` → `v0.4.0-alpha.3` 之间的条目过了一遍，命中如下（详版见 `compat/expected-surface.json` 的 `lastUpgradeDiff`）：

| 变化 | 影响 | 处理 |
|---|---|---|
| `workspace` 域升到 **v3**：记录变成 `{title, defaultEnvironmentId, sessionIds, createdAt, updatedAt}`，`path` 移到新的 `environments` 表；`Workspace.path` / `status()` 删除；成员归属不再取决于 cwd | 无——插件只从记录里读 `sessionIds`（`isWorkspaceRecord` 也只看它），归属操作用 `Workspace.detachSession` / `unarchiveSession` / `unpinSession`（都在）；回落写表是 `{...record}` 展开，`defaultEnvironmentId` 不会丢 | 不改代码。实测 v2→v3 已自动迁移（6 个 workspace / 6 个 environment），detach 照常 |
| `schedule` 域升到 **v3**（目标用 `workspaceId` 指工作区） | 无——插件只是在记录 JSON 里 `includes(sessionId)`；本机这个文件还是 v1 且 0 条任务 | 不改 |
| **新增** `workspaceRegistry.deleteSession(sessionId)`（还有 `sessionPersistence.capabilities()` / `reserveDeletion(id)`） | 官方「永久删除」：根 + subagent/side 后代（fork、rewind 不算）；`workspace/session-stop {sessionIds}` → 等 `deleteReleaseTimeoutMs`（默认 3000）→ 逐成员 `reserveDeletion` 拿写锁 → 后代先删 → 清 header 索引 / 工作区归属 / 归档置顶 → 发 `workspace/session-deleted {sessionIds}`。不碰 `session_projcache` | **暂不采用**：它会无条件连 subagent 和 side 会话一起删，和现在「其他」里子会话可选、side 不动的语义不同。已记进 compat 的 seams（`NOT used yet`），以后要换再利用 |
| `workspace/session-stop` 的 payload 从 `{sessionId}` 变成 `{sessionIds: [...]}` | 无——插件不直接监听/派发它，只经 `archiveSession(..., {stopActivity:true})` 间接触发（现在内部派发的是列表） | 不改 |
| 未变 | — | `workspace/session-activity` 仍是 `{sessionId}` waterfall；`sessionPersistence.stat/open/list` 与 `SessionHandle.read(offset,length) → {eventState, events}` 不变；日志仍 `session.v4.jsonl.zstd`；`session_projcache` 仍 v7；`api-session/removed`、`skills.register`、`webServer.register`（auth 策略）、客户端 `contextMenu.icon` + `shell.overlay` 都照旧 |

实测（改版本号之前）：doctor 200 `version=0.3.6` `ok=true`；`/scope` 对当前会话给出 36 个产出文件、27 个附件、3 个子会话、1 条孤儿；`clientStatus` 的 `dataAction/icon/dialog` 均 true。

## 上一次适配的记录（0.2.2-rc.5 → 0.3.0-rc.4）

先跑 `plugin_manager list_version_exemptions` 得到 `0.3.0-rc.4`；doctor 当时返回 **401**（不是 404）就说明路由还在、但被新的鉴权挡住了。把升级指南索引里 `v0.2.2-rc.5` → `v0.3.0-rc.2` 之间的条目全部过一遍，只有两处命中：

| 变化 | 影响 | 处理 |
|---|---|---|
| `webServer.register` 的 `WebRoute` 新增 `auth?: WebAuthenticationRule`，**不写默认 `'required'`**（`dsh-host-webserver/src/index.ts`: `auth ?? 'required'`） | 四条插件路由（含一向开放的 doctor）全部 401；浏览器也打不通 | `doctor` → `auth:'anonymous'`；`delete` / `scope` / `client-status` → 策略函数：带 `x-dsh-plugin-delete-conversation` 头才 `'anonymous'`，否则 `'required'`。`verify-live.ps1` 的"无头被拒"断言改为接受 401 或 403 |
| `Agent` 接口只剩 `{ id: SessionId }`，**`status` 没了** | `isRunning()` 永远 false → 删正在运行的会话时不再轮询是否停下 | 改用官方的 `ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))`（`dsh-workspace` 自己也这么问），非空即仍有 turn/jobs/subagents/schedules；旧的 `agent.status` 保留为回退 |
| `SessionOrigin` 多了 `'side'` \| `'rewind'`（0.2.2-rc.3 起） | 无影响 | 子会话判定本来就只认 `origin === 'subagent'`，side/rewind 不会被当子会话递归删除 |
| 客户端：`ui-slots` / `ui-primitives` / `ui-dockkit` 变成 `immediately` 动态插件包（推荐 `<包>/client` 写法）；React 19；list/factory slot 多包一层 DOM；新增 `useTheme` 等标准 props | 无影响 | 指南承诺浏览器里 `require('<包>')` 与 `require('<包>/client')` 等价；实机确认 `contextMenu.icon` 的 `dsh-plugin-delete-conversation.delete` 与 `shell.overlay` 的 `delete-conversation-confirm` 都是 active（客户端半边照常加载）。标准 props 只有手写 slot props 才需要关心，本插件不手写 |
| 未变 | — | 日志仍 `session.v4.jsonl.zstd`（89 个会话）；`workspace` 域 v2、`session_projcache` v7、`schedule` v1；`sessionPersistence.stat/open/list`、`workspaceRegistry.archiveSession(id,{stopActivity})` / `detachSession` / `unarchive` / `unpin`、`api-session/removed`、`skills.register` 全部原样 |

## 上一次适配的记录（0.2.2-rc.3 → 0.2.2-rc.5，含一次功能审查）

这次升级的完整结论也记在 `compat/expected-surface.json` 的 `lastUpgradeDiff` 里，可作为下一次的参照。判断顺序：先用 `plugin_manager list_version_exemptions` 拿到 `runtimeVersion`，再跑 doctor，然后读安装目录里的 `docs/upgrade-guide/README.md` 索引挑出与插件依赖面相关的 guide，最后按上面"第一步"重采实时契约，只改真正变了的那一处。

**rc.3 → rc.5 对插件没有表面变化**（官方指南只涉及网页搜索默认值与一个 DeepSeek 拒答错误码）。但按"功能是否完善"复查时，发现并修掉了一个**自己的**缺陷，值得作为以后审查的参照：

| 发现 | 影响 | 处理 |
|---|---|---|
| 可选界面原语用 `typeof x === 'function'` 判断，而 `Modal`/`Button` 是 `forwardRef` 对象 | 确认框注册被跳过，删除退化成浏览器原生 `confirm`——而 doctor 仍报一切正常 | 改为真值判断；确认框改为**无论原语是否存在都注册**，缺失时自绘同形弹窗 |
| 确认框组件把 `useStatus` / `useMessage` 放在 `if (request === null) return null` **之后** | 条件调用 Hook：`pending` 一变化就触发 React 的 hooks 顺序错误，点"删除会话"看起来毫无反应 | 三个订阅一律在提前 return 之前调用；并改用 `useSyncExternalStore` 直接订阅插件自己的状态源，不再依赖渲染器把 `inject.hooks` 转成 `useXxx` prop |
| 浮层条目渲染抛错时完全不可见 | 与"按钮没反应"无法区分 | 给确认框包一层错误边界：显示可关闭的诊断卡片，并把 `dialog render failed: …` 记进 `/client-status`；`run` 触发时也会记录 `dialog-open-requested` |
| doctor 只看宿主侧 | 浏览器半边悄悄坏掉时无人发现 | 浏览器把注册结果 POST 到 `/client-status`，doctor 增加两条 `optional` 检查与 `clientStatus` 字段 |
| 语言切换后动作文案不更新 | 小瑕疵 | `labels(ctx)` 改为每次 `resolve`/渲染时计算，不再在 apply 时缓存 |
| 删除进行中仍可再次触发 | 可能重复请求 | `resolve` 在忙碌时返回 `disabled: true` 且标签改为「正在删除…」 |

这些经验适用于任何 DSH UI 插件：**组件导出用真值判断**；**Hook 一律无条件调用**；**自己订阅自己的状态，别赌渲染器的 Hook 约定**；**把"注册成功了什么、点击触发到了哪一步"上报给宿主**，让 doctor 覆盖两半而不是只覆盖宿主。

## 上一次适配的记录（0.2.1-rc.2 → 0.2.2-rc.3）

| 变化 | 影响 | 处理 |
|---|---|---|
| 会话菜单重构：内置动作迁到数据驱动的 `ctx.contextMenus`（`packages/client/ui-context-menu`），旧的 `sidebar.workspaces.session.menu.item` 降级为"legacy external rows，渲染在内置 Archive 之前" | **本插件的行会跑到菜单最前面**，与"删除应该在最下面"的约定冲突 | 改为注册 `target: 'session'` 的数据动作（`order: 900` + `afterContent`），旧组件行保留为回退并加 `dataActive` 空渲染守卫 |
| 动作图标改为 `{ key }` + keyed Slot `contextMenu.icon`，不再接受 React 节点 | 原来直接在行里画图标的方式不适用于数据动作 | 注册 `ICON_KEY` 对应的图标组件 |
| `MenuActionView` 支持 `danger` / `separatorBefore` / `afterContent` | 红色与分组分隔线仍可保留 | 数据动作上直接声明 |
| 确认交互：数据动作只有 `run`，没有行内状态 | 原来的"点两次"确认不可用 | 注册 `shell.overlay` 确认框（`Modal` + `Button`），`run` 只负责请求确认 |
| 归档现在可能删除会话的干净工作树（`v0.2.2-rc.1/archive-worktrees`） | 删除是"彻底删除"，工作树也应随之清理 | 归档/停止前置改为**对冷会话也执行**（best-effort），失败只记 warning；后续任何失败都会回滚闸门 |
| 会话日志仍是 `session.v4.jsonl.zstd`；`workspace` 域仍 v2；`session_projcache` 仍 v7；`api-session/removed`、`webServer.register`、`sessionPersistence` 的"没有删除方法"都没变 | 宿主半边无需改动 | doctor 全绿 + 真实删除一次确认 |

## 删除范围（0.2.0 起，0.2.1 加「其他」）

确认框里有四项：**会话数据**（必选）、**工作目录**、**产出文件**、**其他**（附件对象 + 定时任务合并成一个开关，弹窗里只显示数量与大小）。**1.0.0 起「其他」里不再有「子会话」**——官方 `deleteSession` 会把 subagent 与 side 后代随根一起删掉，`/scope` 的 `extras.attachments` / `extras.schedules` 也改按整个删除集合统计。

| 概念 | 数据来源 | 关键约束 |
|---|---|---|
| 工作目录 | `sessionPersistence.stat(id).header.cwd` | 必须是绝对路径且存在；护栏见上表；被别的会话共用时禁止；删除前先改名（可回滚） |
| 产出文件 | `sessionPersistence.open(id,'read')` 的事件流 | 只取"写文件类工具调用"的参数路径 + `file`/`image` 块的 `attachment.name` 对上工作目录里真实存在的文件；按 `group: 'deliverable'`（`present`/附件卡片）与 `'process'`（其它写入工具）分两组，**界面只显示这两行**，勾一行等于全选该组；宿主按 `scope.producedGroups` 过滤，并且只用"自己重新推导出的清单"做交集（`scope.producedPaths` 亦可逐路径收窄，伪造路径无效）；**再查一遍其它会话的日志**，被写过/读过的一律保留。**这一项与工作目录是否可删无关**：目录被共用时仍可只删本会话写出的文件 |
| 其他·附件 | 事件流里任意带 `sha256:` `attachmentId` 的对象 | 实测三种结构：`assistant/message`/`tool/result` 的 `data.message.content[]`、`user/message` 的 `data.content[]`、`agent/inbox/spliced` 的 `data.inserted[].content[]`。实现用深度遍历（深度 8），不写死路径——只走 `message.content` 会漏掉用户上传的图片。路径候选 = `attachments.fileHostPath` → `imageHostPath` → `attachments/v1/objects/<hex[0:2]>/<hex>`，**取第一个真实存在的文件**（0.2.9 前只试 fileHostPath，它对图片引用会返回一个不存在的路径，导致静默跳过、一个都不删）；都找不到记 `missing` 并告警。**删除前必须把 id 放到其它所有会话日志里查一遍**，被引用的对象保留 |
| 子会话（1.0.0 起不在「其他」里） | `sessionPersistence.list()` 的 `header.parentSession` | **1.0.0：走官方 `deleteSession` 时 subagent 与 side 后代无条件随根删**（duplication of dsh-workspace `collectDeletionSet`：只沿 `origin === 'subagent'` 或 `'side'` 的 `parentSession` 走；fork/rewind 不算）。旧流程回退时仍是：只有 `origin === 'subagent'` 且 `isSeeded !== true` 才算子会话，在「其他」勾选时递归删（深度上限 8）；**不删**子会话的 cwd。`collectDeletionSetIds()` 在删前把整个集合算出来，用于按集合收集附件/定时任务；`listChildSessions()` 保留（旧流程 + `extras.subagents` 信息） |
| 其他·定时任务 | `schedule` 域（**0.4.0 起 v3**；本机仍是 v1）的 `tasks` 表（`<dshHome>/storages/schedule.json`） | 只删记录 JSON 里出现该会话 id 的任务；解析不到任务表时视为 0 个 |

三条硬性行为：

- **顺序**：先 `rename` 工作目录 → 删会话数据 → 删改名的目录 → 处理「其他」。改不动就直接中止（此时删了 0 个文件）；会话数据中途失败会把目录改回原名。
- **不信任客户端**：浏览器只提交三个布尔值（`scope.workingDirectory` / `scope.producedFiles` / `scope.extras`），清单由宿主在删除时重新解析并逐项校验。
- **一切共享都保留**：附件按 id、产出文件按路径（含 JSON 转义写法）在其它会话日志里比对；只要有一个日志解不出来，就整体按"可能共享"处理（保留 + 拒绝 + 报告）。

## 1.0.0：官方 deleteSession 成为主路径（DSH 0.4.0-rc.1 起）

`workspaceRegistry.deleteSession(id)` 在 0.4.0-rc.1 出现；1.0.0 把它作为「会话数据」这一步的首选，旧的 DIY 流程保留作回退。

- 判定：`officialDeleteAvailable(ctx)` = `typeof registry.deleteSession === 'function'` 且 `sessionPersistence.capabilities()?.delete !== false`（SQLite 后端 delete:false → 回退）。
- 流程：预检 →（勾选工作目录就先用 rename 预检）→ 归档前置 `archiveSession(id,{stopActivity:true})` + 轮询 `session-activity` ≤5s → `officialDeleteSession()` 调 `registry.deleteSession(sessionId)` → 返回 ids（根在前）→ 对每个 id 删 `session_projcache`（`removeProjectionCacheRecord`）→ 4b/4c/4d 其它范围 → 对每个 id 发 `api-session/removed` → 校验。
- 「其他」：不再递归子会话（`removed.extras.subagents = officialIds.slice(1)` 记录官方删掉的后代）；附件 refs 与定时任务 keys 来自 `collectExtrasForIds()`（按 `collectDeletionSetIds()` 的集合读日志）；官方路径可用时 `buildScopeReport` 也按整个集合统计 `extras.attachments` / `extras.schedules`。客户端「其他」文案去掉了子会话计数，`scopeSessionDetail` 注明含子会话与 side。
- 错误映射：`officialDeleteError()` 把 `WorkspaceUnknownSessionError`→`unknown-session` (404)、`WorkspaceSessionDeleteOriginError`→`delete-origin` (409)、`WorkspaceSessionDeleteUnsupportedError`→`delete-unsupported` (503)、`WorkspaceSessionReleaseTimeoutError`→`session-still-running` (409)、`SessionAlreadyOwnedError`→`session-owned` (409)、`WorkspaceSessionDeleteFailedError`→`delete-failed` (500)。
- 旧流程回退：`officialDeleteAvailable` 为 false → 原来自删的 1–4 步原样（`fs.rm` 日志、projcache、`detachSession`、`unarchiveSession` / `unpinSession`）。**另一种回退（1.0.2 起要用户选择）**：官方 `deleteSession` 抛 `SessionAlreadyOwnedError`（`session-owned`）——被删会话正在界面里打开、还有活写句柄——时，**默认不再自动回退**，接口返回 409 `session-owned`（什么都没删）；确认框出现选择块：点「用旧流程删除」→ 客户端重发 `/delete` 带 `allowLegacy: true` → 旧流程（结果 `removed.fallbackFromOfficial: true` + warning）；或取消 → 重启 DSH 后不打开它再删 → 官方路径。其它官方拒绝照常报错。
- 返回：官方路径下 `removed.via = 'workspaceRegistry.deleteSession'`、`removed.deletedSessionIds = [...]`；旧的 `removed.logDirectories` 等字段为空（字段名保留）。
- doctor 新增 optional 检查 `workspaceRegistry.deleteSession`。
- 测试：两个 1.0.0 用例（fake registry.deleteSession 模拟；拒绝映射 + capability=false 回退）。测试数 28。

## 清理空会话（1.0.3）

**空会话** = 创建后从没发过消息的根 Session（日志只有 session 头 + permission/preset、sandbox/mode、approval/policy 之类的初始化事件，约 300 字节，侧栏没有标题）。

- `findEmptySessions(ctx, state)`：`sessionPersistence.list()` 的根会话（无 `parentSession` / `origin`）、`sizeBytes > 4096` 直接跳过；否则 `readSessionEvents` 读最多 1000 条，出现 `user/message` / `turn/start` / `assistant/message` 就不算空。**1.0.4：不再跳过 `ctx.sessions` / `ctx.agents` 里的 live 会话**——刚点「新会话」建出来、还没重启的空会话也要列出来（`items[].live: true`）。返回 `{available, count, bytes, items:[{id,cwd,createdAt,bytes,live}]}`。
- `cleanEmptySessions(ctx, state)`：重新扫一遍 → 对每个 id 调 `deleteConversation(ctx, state, id, { allowLegacy: true })` → 冷会话走官方 `deleteSession`；live 的会 `SessionAlreadyOwnedError` → 因 `allowLegacy` 自动走旧流程（`stillInMemory: true`，要重启才从列表消失）→ `{ok, count, removed, failed, live}`。
- 路由：`POST <prefix>/empty-sessions`（扫描）、`POST <prefix>/empty-sessions/clean`（清理）——都要自定义请求头 + `routeAuth`。
- 客户端：菜单 `resolve` 改为 async（`MenuContribution.resolve` 允许返回 Promise），`/empty-sessions` 有 N>0 时追加 `清理空会话（N）` 动作。**1.0.5：菜单 footer 按数组顺序渲染（`View.tsx` 的 `items.filter(afterContent)` → `menuEntries`），所以两项都必须带 `afterContent: true`，并按 `[清理空会话, 删除会话]` 返回；`separatorBefore: true` 只放在「清理空会话」上（没有空会话时放在「删除会话」上），最终顺序：归档会话 → 分隔线 → 清理空会话（N）→ 删除会话。** **1.0.6：清理项带 `icon: { key: CLEAN_ICON_KEY }`，`CLEAN_ICON_KEY = 'dsh-plugin-delete-conversation.clean-empty'`；同一个 `contextMenu.icon` 注入里再注册一个自绘 `BroomGlyph`（`BROOM_PATHS`：16 viewBox、斜柄 + 束口 + 扇面 + 两缕通底扫毛、`strokeWidth 1.1`、`currentColor`、圆头圆角），注册注销器改成同时释放垃圾桶与扫把两个图标。** `cleanup` source 驱动一个独立确认框（Modal：标题「清理空会话」+ 列表前 30 条 + 「删除 N 个」/取消）；功能在无原语时也有自绘弹窗。
- 测试：1.0.3 用例（只有无消息的冷根会话算空；带 `parentSession` 的子会话不算；清理只删空会话，有消息的会话原样）。测试数 30。

## 孤儿 projcache（重启后又冒出来的缓存记录）

删一个当时还在内存里的会话（`lastDelete.removed.stillInMemory === true`）后，DSH 关闭时会对那个 Session 做最后一次投影缓存 checkpoint —— `dsh-session-projection-cache` 的 `session/disposed` 监听器无条件 `flushSoft(session,'detach') → write → put`。于是**重启后** `session_projcache` 里又出现这条记录（没有日志目录、不在工作区 `sessionIds`、不在归档/置顶）。它只是一条几 KB 的缓存，不计入「共用 N 个会话」，也不会出现在会话列表里。

**没有自动清理，也不在 doctor 里**——它是删除会话确认框里的一个**可勾选行**（默认不勾）：

1. `buildScopeReport()`（`POST /scope`）多返回 `orphans: {available, count, bytes, items:[{id,title,cwd,bytes}]}`。
2. `src/client.js` 的确认框在「其他」下面、`orphanCount > 0` 时 push 一行 `<label>`：`孤儿缓存` + `N 条（X）· 已删除会话残留的投影缓存记录`；勾选位是 `choice.orphans`（默认 `false`，`set()` 默认 patch 里也带上它）。
3. `runDelete()` 的 `scope` 带 `orphans: Boolean(selected && selected.orphans)`；`deleteConversation()` 的 4d 段只在 `depth === 0 && options.scope.orphans === true` 时调用 `cleanOrphanProjcache()`，结果写进 `removed.orphans = {count, removed, refused, bytes}`。

| 函数（`src/index.js`） | 作用 |
|---|---|
| `scanOrphanProjcache(ctx, state)` | 枚举 projcache 记录（域表 `table.entries()`，没有就用 `<dshHome>/storages/session_projcache/sessions/*.json`）；**真实会话** = `sessionPersistence.list()` 的 id ∪ 日志目录 id；**引用** = 所有工作区 `sessionIds` ∪ `archivedSessionIds` ∪ `pinnedSessionIds`。三者都不在 → 孤儿 `{id,title,cwd,bytes}`。枚举不了真实会话或读不到工作区引用 → `available:false`，**不删任何东西、确认框也不显示这一行** |
| `cleanOrphanProjcache(ctx, state)` | 对扫出的孤儿 `table.delete(id)`（无表时 `fs.rm` 那个 json）；返回 `{at, ok, removed, refused, bytes, count}` |
| `collectSessionDirIds()`、`listProjcacheRecords()` | 上面两个用到的扫描原语 |

`scanOrphanProjcache` / `cleanOrphanProjcache` 也 `exports` 出去了，测试直接调。

## 改动点

| 文件 | 位置 | 用途 |
|---|---|---|
| `src/index.js` | `deleteConversation()` | 删除步骤与顺序；归档前置 + 失败回滚闸门；范围删除 |
| `src/index.js` | `buildScopeReport()`、`workdirGuard()`、`measureDirectory()`、`findSessionsSharingCwd()` | 删除范围的可行性、护栏与预览数据 |
| `src/index.js` | `collectAttachmentRefs()`、`attachmentObjectPath()`、`removeAttachmentObjects()`、`readSessionLogText()` | 「其他」里的附件对象与跨会话引用计数（多帧 zstd 只用于这里） |
| `src/index.js` | `scanOtherSessionLogs()`、`needleVariants()`、`filterSharedProducedFiles()`、`dirReferencedByOthers()` | 跨会话引用扫描：附件按 id 全文匹配；**产出文件与工作目录只看结构化工具参数**（`structuredReferences()` 解析它人的 `tool/call` 参数，文字提及不算依赖）；解不出来的日志一律按"可能共享"处理 |
| `src/index.js` | `listChildSessions()`、`scheduleTasksTable()`、`listSchedulesFor()`、`removeSchedulesFor()` | 「其他」里的子会话与定时任务 |
| `src/index.js` | `readSessionEvents()`、`extractProducedFiles()`、`resolveProducedFiles()` | 从会话事件里找产出文件 |
| `src/index.js` | `buildDoctorReport()` | 依赖面清单；**新增依赖面必须同时加进这里** |
| `src/index.js` | `resolveSessionsRoots()`、`findSessionDirs()` | 日志根目录候选与定位 |
| `src/index.js` | `registerRoutes()` | 四个 HTTP 路由（doctor / delete / scope / client-status）与请求头守卫 |
| `src/index.js` | `scanOrphanProjcache()`、`cleanOrphanProjcache()`、`collectSessionDirIds()`、`listProjcacheRecords()` | 孤儿 projcache 的检测、清理（确认框里勾选 `scope.orphans` 时执行；见上） |
| `src/index.js` | `officialDeleteAvailable()`、`officialDeleteSession()`、`officialDeleteError()`、`collectDeletionSetIds()`、`collectExtrasForIds()`、`removeProjectionCacheRecord()` | 1.0.0 官方 `deleteSession` 主路径、删除集合与回退判定（见上） |
| `src/index.js` | `findEmptySessions()`、`cleanEmptySessions()` + `registerRoutes()` 的 `/empty-sessions`、`/empty-sessions/clean` | 1.0.3 空会话扫描与清理（见上） |
| `src/index.js` | `VERSION`、`ADAPTED_FOR` | 版本与适配基准 |
| `src/client.js` | `activateDataPath()` | 0.2.2+ 的右键菜单动作、图标槽位、确认框注册 |
| `src/client.js` | `makeConfirmDialog()`、`blockedText()`、`formatBytes()`、`createSource()` | 确认框、范围复选框与它的状态源 |
| `src/client.js` | `makeLegacyRow()`、`CSS` | 旧版回退行与降级样式 |
| `src/client.js` | `CONTRIBUTION_ID`、`ACTION_ORDER`、`ICON_KEY`、`CLEAN_ICON_KEY`、`BROOM_PATHS` / `BroomGlyph`、`OVERLAY_ID`、`LEGACY_SLOT`、`labels()` | 位置、图标与文案（`BroomGlyph` 是 1.0.6 清理项的扫把） |
| `compat/expected-surface.json` | `adaptedFor` 与各 `seams[]` | 契约记录，与代码同步更新 |

## 验证顺序

1. 语法：`node --check src/index.js` 与 `node --check src/client.js`。
2. 离线测试：`node test/delete-conversation.test.mjs`（零依赖，覆盖顺序保证与失败即中止的全部路径）。
3. 文档路径：`node tools/check-readme-paths.mjs`（README 里提到的每个相对路径、以及 `package.json` 的 `files` 每一项都必须存在）。
4. 重启 Harness 后打开 doctor，`requiredFailures` 必须为空。
5. 真实删除一次：新建一个一次性会话，打开 `…` 菜单确认「删除会话」在最后、带红色图标与分组线，选中后出现确认框，点删除；用 `node tools/verify-deleted.mjs --diff before.json` 确认日志目录、缓存文件、工作区记录三处都干净。
6. 运行中的会话：在一个正在回答的会话上删一次，确认先停止再删除，且响应里 `stillInMemory` 为 `false`（若为 `true`，界面会提示需要重启 Harness——这是 Harness 自身的内存持有，不是本插件的缺陷）。
7. 数据动作注册情况：client `Slots.listSubTree` 查 `contextMenu.content` 时，`sidebar.workspaces.session.menu.item` 里不应再靠它显示；`contextMenus` 的贡献可用 `ctx.contextMenus.registeredKinds` 或菜单本身确认。回退路径（旧版 Harness）只在该服务缺失时启用。
7. 路由守卫：不带自定义请求头 POST 一次，必须得到 `403`。
8. 更新 `VERSION`、`package.json` 的版本号与 `compat/expected-surface.json` 的 `adaptedFor`。

## 回滚

- 停用而不是删除数据：`dsh plugin --profile <profile> remove dsh-plugin-delete-conversation`，或在 profile 的 `cordis.patch.yml` 给 `delete-conversation` 这一行加 `disabled: true`。
- 归档/置顶的副作用由插件自己清理；若中途被打断，Harness 自带的"取消归档 / 取消置顶"仍然可用。
- 浏览器半边出问题时，客户端模块注册表会在 Plugins 页报告该行的失败并提供重试，不影响宿主状态。

## 红线

- 宿主半边**不要** `import`/`require` 任何 `@deepseek-ai/dsh-*` 包：这个包在 profile 里没有依赖树，运行时导入会直接让 fiber 失败。
- **不要**在回合仍在运行时删除日志，也**不要**跳过"先写归档闸门"这一步。
- **不要**删除附件对象：它们内容寻址、被分叉共享。
- **不要**在 Harness 运行时直接改写 `storages/workspace.json` 或域文档；只能用实时域句柄或官方 registry 方法。
- **不要**为了省事把某个能力从 doctor 里去掉；doctor 的完整性就是这个插件的可维护性。
