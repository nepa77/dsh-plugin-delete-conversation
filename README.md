# dsh-plugin-delete-conversation

**DeepSeek Harness 的「删除会话」插件**：在侧边栏的会话菜单里补上一个真正的删除动作。选中后弹出确认框，可以选择删除范围——**会话数据 / 工作目录 / 产出文件 / 其他**——确认后把这些内容从磁盘上移除。

Harness 本身只提供归档：归档会把会话移出列表，但完整保留日志，随时可以取消归档恢复。它没有任何删除会话的接口——会话持久化层按设计只追加，官方说明里明确表示不存在删除会话文件的代码路径。本插件补上这个缺失的能力。

## 界面在哪里

侧边栏把鼠标移到任意会话上，打开 `…` 菜单：

| 菜单项 | 内容 |
|---|---|
| 前面若干项（Harness 自带） | 置顶会话 / 重命名 / 分叉会话 / 归档会话 / 会话 ID |
| 分隔线之后、删除会话之前（本插件，仅存在空会话时） | **扫把图标 + 清理空会话（N）** |
| 最后一项（本插件） | **红色垃圾桶图标 + 删除会话**（上方有一条分组分隔线） |

- 这两项都以 Harness 自己的**右键菜单动作**注册（`ctx.contextMenus` 的 `session` 目标，`afterContent: true`，排在所有内置动作之后）。1.0.5 起「清理空会话（N）」也在 `afterContent` 里并排在「删除会话」前面；两项共用上方的一条分组分隔线（由「清理空会话」带 `separatorBefore: true`，没有空会话时由「删除会话」带）。删除项 `danger: true`，图标通过 keyed Slot `contextMenu.icon` 渲染 `IconTrashOutlineRegular`；清理项（1.0.6 起）用同一槽位渲染插件自绘的 16 格扫把（斜柄 + 束口 + 两缕扫毛，`currentColor`、1.1px 描边），因此红字、红色悬停与分隔线仍跟随主题，扫把也随菜单文字明暗变色。
- **选中后先弹确认框**，写明会话标题与后果，并列出**删除范围**：会话数据（必选）、工作目录、产出文件、其他。后三项默认不勾；工作目录会显示完整路径、条目数与总大小，被别的会话占用时直接禁止勾选并说明原因（显示共用会话的数量，下面有一个默认折叠的「查看是哪些会话」，展开才列出 id）；产出文件在父行下分「过程文件 / 成果」两组；其他会显示三类残留各自的数量与大小。确认框的内容区带滚动（dialog 用 `max-height:100%` 限高，内容列用 flex 收缩吃掉剩余高度，滚动只发生在这一块），名单展开再长、窗口再小，「取消 / 删除」也始终可见。确认才真正执行，取消不做任何改动。确认框使用 Harness 自带的 `Modal` + `Button` 渲染；如果某个版本的界面原语不可用，插件会用自带的同形弹窗，确认这一步永远存在。删除失败时确认框保留并显示原因。
- 一个删除正在进行时，菜单项会显示「正在删除…」并暂时不可点，避免重复触发。
- 在没有 `ctx.contextMenus` 的旧版 Harness 上，插件自动退回旧式组件行（同一行、同样的红色与图标，点两次确认），功能不丢失。

## 删除范围

确认框里有四项，默认只删第一项：

| 选项 | 默认 | 包含内容 |
|---|---|---|
| **会话数据**（必选） | 勾选 | 会话日志目录、投影缓存、工作区归属、归档/置顶归属；删之前先停止它仍在运行的工作 |
| **工作目录** | 不勾 | 该会话记录的 `cwd` 指向的**整个目录**（含所有子目录与文件） |
| **产出文件** | 不勾 | 该会话在工作目录里写出/展示过的文件，分「过程文件」与「成果」两组 |
| **其他** | 不勾 | 会话附件对象、子智能体会话、定时任务 |

> **删除是一次性的。** 会话数据必删，所以未勾选的范围会留在磁盘上，删完会话后本插件再也无法处理它们——需要勾选的一次勾齐，或之后手动清理。

### 1. 会话数据（必选）

| 内容 | 位置 | 处理方式 |
|---|---|---|
| 正在运行的工作（回合、后台任务、子智能体、定时提醒） | — | 先走 Harness 自带的归档停止路径：先写持久化闸门，再发 `workspace/session-stop`；停不下来就中止 |
| 会话的工作树（Harness 0.2.2 起） | 该会话创建的检出目录 | 归档前置里由 Harness 的工作树服务按 Git 判定清理；不干净就保留 |
| 事件日志 | `<dshHome>/sessions/<项目>/<sessionId>/`（`session.v*.jsonl[.zstd]`） | 直接删除该目录（Harness 没有对应接口） |
| 投影缓存 | `session_projcache` 域 → `<dshHome>/storages/session_projcache/sessions/<id>.json` | 通过存储域删除该记录 |
| 工作区归属 | `workspace` 域的 `workspaces` 表 `sessionIds` | 优先调用 `Workspace.detachSession` |
| 归档 / 置顶归属 | `workspace` 域 global | `unarchiveSession` + `unpinSession`，**刻意放在最后**，让停止闸门活过物理删除 |

### 2. 工作目录（可选）

包含该会话持久化头里 `cwd` 指向的**整个目录**。弹窗里显示完整路径、条目数与总大小。

- 还有别的会话用这个目录（或它的子目录）→ **禁止勾选**，并列出那些会话，同时显示「本会话文件 N 个（独占 X · 共用 Y）」
- 拒绝文件系统根、用户主目录、DSH 数据目录与安装目录（以及它们的上级）
- 删除前先把目录改名到 `<目录>.dsh-deleting-<时间戳>`：改名失败就整体中止（此时一个文件都没删），会话数据中途失败会把目录改回原名
- 还有别的会话引用过目录里的文件 → 同样拒绝，一个文件都不删

### 3. 产出文件（可选）

由会话日志推导，父行「产出文件」下分两组，勾一行等于全选该组：

| 组 | 含义 | 来源 |
|---|---|---|
| **过程文件** | 生成过程中的脚本等 | 写入类工具调用（`write` / `edit` / …）的参数路径 |
| **成果** | 会话中展示给你的文件 | `present` 调用、以及附件卡片里能在工作目录中对上的文件 |

- 只列**仍然存在**且位于工作目录内的文件
- 删除前逐项检查其它会话：只认**结构化工具参数**里的路径（日志文字里提到不算），被其它会话引用过的保留并在结果里列出
- **工作目录被禁用时这一项仍然可用**，适合与其它会话共用的目录
- 解析不出写入路径时如实显示"无法列出"，不猜；勾了「工作目录」时本项自动包含

### 4. 其他（可选）

| 内容 | 位置 | 处理方式 |
|---|---|---|
| 会话附件对象 | `<dshHome>/attachments/v1/objects/<前两位>/<sha256>` | 扫描**全部**其它会话，只删**没有任何会话引用**的对象；被分叉或重复上传共享的一律保留。对象路径先用打包服务的定位方法，再按磁盘布局兜底；两处都找不到时在结果里报告 `missing`，不静默跳过。1.0.0 起在官方路径下按**整个删除集合**收集 |
| 定时任务 | `schedule` 域 `tasks` 表 | 只删记录里提到该会话 id 的任务（官方路径下按整个删除集合） |

**1.0.0 起：子会话不再属于「其他」**。走官方 `deleteSession` 时，它的**删除集合** = 本会话 + `origin` 为 `subagent` 或 `side` 的后代（沿 `parentSession`；fork、rewind 不算）会**无条件**一起删掉，不再是可选项。「其他」只剩 附件 与 定时任务（都按整个删除集合统计）。

**有意不删的内容**：

- `attachments` 里仍被其它会话引用的对象（内容寻址、被分叉共享；删了会破坏那些会话）。
- `<dshHome>/cache/attachments/request-images/`：按"变换参数"命名的派生图片缓存，无法反查属于哪个会话；DSH 会按需重新生成，可以整体手动清空。
- 以前删掉的会话在工作区里留下的文件：它们的日志已经不在了，**无法证明**文件归属；"没有任何会话引用"不等于"属于已删会话"——脚本、程序、下载写出的文件本来就没有结构化路径。插件只删"有证据属于被删会话"的文件，不猜。
- profile 级变更（安装插件、预设、技能、MCP 配置）与仓库里的 git 提交/分支：跨会话共享或不可逆，不属于会话数据。
- 搜索索引（SQLite）是派生数据，会在下一次稳定观测时按持久化列表自行对账。

## 安全设计

- **先检查再动手**：所有必需依赖面在写入任何东西之前检查一遍，缺任何一项就以明确的错误码中止，会话保持原样。
- **先停再删**：归档/停止前置对每个会话都执行（这也是工作树清理的入口），仍在运行的会话会被轮询到运行状态结束；停不下来就绝不删。
- **先删日志，再改列表**：日志删不掉时（例如 Windows 上文件被占用），工作区列表保持原样，不会留下"列表里还在、文件已经没了"的幽灵会话。
- **失败即回滚**：前置写入的归档闸门在后续任何一步失败时都会被撤销；勾了工作目录时，目录也会改回原名。
- **工作目录的硬护栏**：拒绝文件系统根、用户主目录、DSH 数据目录与安装目录（以及它们的上级）；**只要还有别的会话用这个目录（或它的子目录），就禁止勾选**并在弹窗里列出那些会话。删除前先把目录改名——改名是原子的，改不动说明有文件被占用，正好当作预检。
- **产出文件宁可少删**：只接受会话日志里带明确路径的写入调用，以及能按名字在工作目录里对上的附件；解析不出来时如实显示"无法列出"，不会去猜。
- **产出文件也会查引用**：删除前把每个文件路径拿到其它会话里比对——只认**结构化工具参数**（其它会话的 `read`/`write`/`edit`/`present` 等调用里带的路径），一段文字里提到路径不算依赖。被其它会话写过的文件保留，并在结果里列出。
- **工作目录多一道引用检查**：除了"不能与其它会话共用"之外，删除前还会扫描其它会话的日志，只要有人引用过这个目录里的文件，就整体拒绝并提示；此时一个文件都不会删。
- **「其他」里的附件按引用计数判断**：删除前把每个附件 id 放到其它会话的日志里比对（含子会话），只有独占的才删；共享的一律保留并在结果里报告。
- **读不出来就不删**：只要有一个会话日志无法解码（文件过大、zstd 不可用等），附件与产出文件一律保留、工作目录一律拒绝——宁可少删，也不冒险。
- **分叉不是子会话**：官方 `deleteSession` 的删除集合只沿 `parentSession` 跟着 `origin` 为 `subagent` 或 `side` 的后代走；你手动分叉（fork）或 rewind 出来的会话永远不受牵连。回退的旧流程只认 `origin === 'subagent'` 且非 seeded。
- **子会话不连坐工作目录**：子会话通常与父会话共用 cwd，删除集合 / 递归删除只删子会话自身的数据，绝不重复删目录。
- **删完通知**：成功后向 Harness 发出 `api-session/removed`，各消费方据此重建列表，被删除的会话不会残留在"未分组"里。
- **网页打不到**：删除、范围查询等路由都要求一个自定义请求头，跨站页面无法在不触发 CORS 预检的情况下设置它。这不是对本机其它进程的防护——那些进程本来就能直接读写会话文件。Harness 0.3.0 起路由默认要求登录态（`auth: 'required'`）：本插件给这三条路由声明了策略——带自定义请求头的请求匿名放行（handler 仍校验这个头），其余交回登录态；只读的 `doctor` 一向开放，显式声明为 `anonymous`。

## 安装

前置条件：Harness 桌面版至少启动过一次，`<dshHome>`（Windows 上通常是 `C:\Users\<用户名>\.dsh`）下已经有 `profiles/desktop`。

把插件目录放到一个**长期不变**的位置：profile 记录的是**绝对路径**，之后移动目录需要重新安装。

### A) 指向源码目录

```sh
git clone https://github.com/nepa77/dsh-plugin-delete-conversation.git
dsh plugin --profile desktop add /path/to/dsh-plugin-delete-conversation
```

没有 CLI 时，用界面上的 **Plugins（插件）** 页安装同一个目录；也可以在一个 Harness 会话里用一句话交给 agent 处理——它使用内置的 `plugin_manager`。

### B) 从 release 的压缩包装

每个 release 携带两个自包含的产物，内容都由 `package.json` 的 `files` 列表决定：

| 产物 | 用途 |
|---|---|
| `dsh-plugin-delete-conversation-<版本>.zip` | 解压即得到一个目录，最省事 |
| `dsh-plugin-delete-conversation-<版本>.tgz` | npm/pnpm 打包格式，适合只传一个文件 |

```sh
# 解压后指向目录
dsh plugin --profile desktop add /path/to/dsh-plugin-delete-conversation

# 或者直接从 tarball 安装
dsh plugin --profile desktop add /path/to/dsh-plugin-delete-conversation-<版本>.tgz
```

安装完成后**重启 Harness**：宿主半边只在启动时加载。这个插件不需要 `npm install`，也没有构建步骤。

## 使用

1. 侧边栏 → 某个会话 → `…` → **删除会话**。
2. 确认框里核对会话标题；需要的话勾上 **工作目录**、**产出文件**、**其他**。
3. 点 **删除**（点 **取消** 或关闭确认框不做任何改动）。
4. 该会话从列表消失；勾选的范围会一并清除。

也可以直接调用 HTTP 接口，便于脚本化：

```sh
# 只想看看这个会话的工作目录与产出文件（不会删任何东西）
curl -X POST http://127.0.0.1:<端口>/dsh-plugin-delete-conversation/scope \
  -H 'content-type: application/json' \
  -H 'x-dsh-plugin-delete-conversation: 1' \
  -d '{"sessionId":"session-0123abcd-..."}'

# 删除；scope 省略时只删会话数据
curl -X POST http://127.0.0.1:<端口>/dsh-plugin-delete-conversation/delete \
  -H 'content-type: application/json' \
  -H 'x-dsh-plugin-delete-conversation: 1' \
  -d '{"sessionId":"session-0123abcd-...","scope":{"workingDirectory":false,"producedFiles":true,"extras":true}}'
```

端口以 Harness 界面的地址为准。成功时返回：

```json
{
  "ok": true,
  "sessionId": "session-…",
  "removed": {
    "stoppedActivity": true,
    "logDirectories": ["…"],
    "projectionCacheEntry": true,
    "detachedFromWorkspaces": ["…"],
    "domainGlobalFields": ["archivedSessionIds"],
    "notified": true,
    "stillInMemory": false
  },
  "warnings": []
}
```

错误码：`400 bad-session-id`、`403 forbidden`（缺少自定义请求头）、`409 session-running`、`503`（依赖面不可用）、`500 log-removal-failed`。

## 验证

### 运行时体检

`GET /dsh-plugin-delete-conversation/doctor` 返回每一个依赖面的实时结论，每条包含 `level`（`required` / `fallback` / `optional` / `info`）、`ok` 与 `detail`：

```sh
curl.exe -s http://127.0.0.1:<端口>/dsh-plugin-delete-conversation/doctor
```

`requiredFailures` 为空，表示这台机器上的功能完整。

体检覆盖两半：宿主侧的依赖面由插件自己检查；浏览器半边在页面加载后把"注册了什么"（会话动作、图标、确认框、可用的界面原语）POST 到 `/dsh-plugin-delete-conversation/client-status`，doctor 把它显示为 `client:data-action` 与 `client:confirm-dialog` 两条 `optional` 检查与原始 `clientStatus` 字段。浏览器还没加载过时这两条为空，不影响 `ok`。

### 孤儿 projcache（重启后又冒出来的那条缓存）

删一个当时还在 DSH 内存里的会话（删除结果里 `stillInMemory: true`），DSH 关闭时会对它做最后一次投影缓存 checkpoint（`session/disposed` → `write` → `put`），于是**重启之后**这条 `session_projcache` 记录又回来了。它没有日志目录、不在任何工作区的 `sessionIds` 里、也不在归档/置顶集合里——不影响会话列表与「共用 N 个会话」的计数，只是一条几 KB 的缓存记录。

**确认框里的那一行**：`/scope` 会顺带扫一遍（返回 `orphans: { available, count, bytes, items }`），有孤儿时确认框在「其他」下面多出一行：

```
☐ 孤儿缓存
  2 条（14.2 KB）· 已删除会话残留的投影缓存记录
```

**可勾选**（默认不勾，处理由你决定）。勾上并确认后，删除请求带上 `scope.orphans: true`，宿主在删完本会话后把这些孤儿记录一并删掉；结果在删除返回的 `removed.orphans`（`count` / `removed` / `refused` / `bytes`）里。不勾就不动它们。没有孤儿时这一行不出现。

判定（三条都满足才算孤儿）：没有日志目录；不在 `sessionPersistence.list()` 的会话里；不被任何工作区的 `sessionIds` / `archivedSessionIds` / `pinnedSessionIds` 引用。枚举不了真实会话或读不到工作区引用时 `available:false`——确认框不显示这一行，宿主也拒绝清理。

### 清理空会话（1.0.3，1.0.4 起含刚新建的 live 会话，1.0.5 起排在删除会话上方，1.0.6 起带扫把图标）

**空会话** = 创建后**从没发过消息**的根 Session：日志里只有 session 头与 permission/preset、sandbox/mode、approval/policy 之类的初始化事件（约 300 字节），所以侧栏里没有可显示的标题、不容易找到。

- 会话右键菜单里会多出一项 **「扫把图标 + 清理空会话（N）」**（只当 `/empty-sessions` 扫到 N>0 时出现；菜单 `resolve` 异步取数）。位置在「归档会话」那一组下面、**「删除会话」上面**（两者都在菜单 footer，共用一条分隔线）。扫把是 1.0.6 新增的自绘图标，注册键 `dsh-plugin-delete-conversation.clean-empty`
- 点它 → 确认框列出这 N 个空会话（id · cwd · 创建时间）→ 点「删除 N 个」→ 逐个调用 `deleteConversation`（冷会话 → 官方 `deleteSession` 路径）
- 只算**根会话**（带 `parentSession` 或 `origin` 的不算）
- **1.0.4：刚点「新会话」建出来、还 live 在内存里的空会话也会被列出**（`items[].live: true`，弹窗里标「刚新建」并提示）。清理时：冷会话走官方 `deleteSession`；live 的会被官方 `SessionAlreadyOwnedError` 拒绝 → 自动带 `allowLegacy: true` 走旧流程（`removed.fallbackFromOfficial: true`）→ 删完**仍需重启 DSH 才从列表消失**（`stillInMemory: true`）。
- 判定：读该会话的事件（最多 1000 条；日志 > 4 KB 直接跳过不读）——出现 `user/message` / `turn/start` / `assistant/message` 就不算空
- 两条 HTTP 路由（同样的自定义请求头）：`POST /empty-sessions` → `{available, count, bytes, items:[{id,cwd,createdAt,bytes,live}]}`；`POST /empty-sessions/clean` → `{ok, count, removed, failed, live}`

### 证明删干净了

会话 id 在界面上不可见，所以推荐先拍快照、删完再比对：

```sh
node tools/verify-deleted.mjs --snapshot before.json   # 删除之前
node tools/verify-deleted.mjs --diff before.json       # 删除之后：哪些会话消失、三处是否都干净
node tools/verify-deleted.mjs --list                   # 全部会话：id ↔ 标题 ↔ 首句 ↔ 缓存与字节数
node tools/verify-deleted.mjs --title 关键词            # 按标题查一个会话的现状
```

它检查的三处就是"删除范围"表里的全部落点：日志目录、投影缓存文件、工作区记录与归档/置顶集合。

### 本机联调（Windows）

```powershell
pwsh -File tools/verify-live.ps1 -Base http://127.0.0.1:<端口>
```

### 离线测试

```sh
node test/delete-conversation.test.mjs
```

零依赖，用一个假的 Harness 组合验证算法与顺序保证：先停后删、停不下来绝不删、日志删不掉绝不动列表、缺依赖面即拒绝、伪造的会话 id 不动数据、没有 registry 接口时的存储域兜底。

## 与官方 `deleteSession` 的关系（1.0.0 起）

Harness 0.4.0-rc.1 新增 `ctx.workspaceRegistry.deleteSession(sessionId)` —— 一个**仅 Host 服务层**的官方永久删除 API（没有界面入口，`workspaceController` 的 Remote 里也没有它）。**1.0.0 起，「会话数据」这一步改用官方 API**（可用时）；工作目录、产出文件、附件、定时任务、孤儿缓存仍由本插件做。

**何时走官方**：`workspaceRegistry.deleteSession` 存在，且 `sessionPersistence.capabilities().delete !== false`（JSONL 后端 true；SQLite 后端 false → 回退旧流程；DSH < 0.4.0 没有 deleteSession → 旧流程）。旧的 DIY 流程原样保留作回退（`fs.rm` 日志 → 删 projcache → `detachSession` → `unarchiveSession` / `unpinSession`）。

**两条路径怎么选（1.0.2）**

- **官方路径（推荐）**：被删的会话是**冷会话** —— DSH 重启后没有被打开过（没被 resume → 没有活写句柄）。`deleteSession` 直接成功：`removed.via = 'workspaceRegistry.deleteSession'`、`removed.deletedSessionIds`、`stillInMemory: false`，**不用再重启**。
- **打开的会话走不了官方**（0.4.0-rc.1 的限制）：DSH 重启会恢复上次的当前会话；只要它还开着 / 被加载着，就有活跃写句柄 → `deleteSession` 抛 `SessionAlreadyOwnedError` → 409 `code: 'session-owned'`（**什么都没删**）。确认框里出现选择块：
  - 点**「用旧流程删除」** → 重发 `/delete` 带 `allowLegacy: true` → 旧流程（结果里 `removed.fallbackFromOfficial: true` + 一条 warning，`stillInMemory: true`，要重启才从列表消失）
  - 或点**取消** → 先**切换到别的会话**（让当前视图不是它）→ 重启 DSH → 确认没打开它 → 从侧栏删 → 官方路径
- 为什么会这样：0.4.0-rc.1 没有公开 API 能释放 live 会话的写句柄 —— `agents` 只有 get / list / create / resume…，没有 dispose；`api-session-controller` resume 后把 `AgentHandle` 丢了；`workspace/session-stop` 的监听只 cancel 回合，不 dispose 根会话的句柄。
- 只有 `allowLegacy: true`（按钮发的）才会走旧流程；**默认不再因为 `session-owned` 自动回退**。其它官方拒绝（`unknown-session` / `delete-origin` / `delete-unsupported` / `session-still-running` / `delete-failed`）照常作为错误返回。

**1.0.0 的流程**

1. 预检（同旧流程）+ 可选的「工作目录改名」预检
2. 归档前置 `archiveSession(id, {stopActivity:true})`（沿用）：写归档闸门 + 发 stop → 轮询 `workspace/session-activity` 至多 5 秒
3. `await registry.deleteSession(sessionId)` → 返回被删的 ids（根在前，**含 subagent 与 side 后代**）
4. 删每个成员的 `session_projcache`（官方不管）
5. 勾选的范围：工作目录、产出文件、附件（按整个删除集合收集）、定时任务（同上）、孤儿缓存
6. 对每个 id 发 `api-session/removed`

**与之前的区别**

| 方面 | 0.4.0 及以前（旧流程） | 1.0.0（官方路径） |
|---|---|---|
| 「其他」里的子会话 | 可选（默认不勾），只删 `origin==='subagent'` | **不再可选项**：subagent 与 side 后代**无条件**跟根一起删（fork / rewind 仍不碰） |
| 停活 & 锁 | 自己轮询 activity 5 秒；直接删文件，无写锁 | `deleteSession` 对整集发 stop、等 `deleteReleaseTimeoutMs`（默认 3 秒）、逐成员 `reserveDeletion` 写锁；被别处持有 → `SessionAlreadyOwnedError`（`session-owned` 409） |
| 内存里的会话 | `stillInMemory:true` 常见 → 提示重启；可能回写幽灵 projcache | **官方路径只对冷会话成功**：还有活写句柄的（打开着 / 被 resume 过）→ `session-owned`，确认框让你选（见上）。成功时 `stillInMemory:false`；0.4.0-rc.1 的 stop 监听只 cancel 回合、不 dispose 根会话的句柄，所以官方并不会“释放内存里的会话” |
| 归档 / 置顶 / 归属 | 自己 `detachSession`、`unarchiveSession`、`unpinSession` | 官方一次做完（`forgetDeletedSessions`） |
| 不存在的 id | 返回 ok + warnings | `WorkspaceUnknownSessionError` → HTTP 404，code `unknown-session` |
| 资格检查 | 基本不做 | 根必须存在；不能是创作者还在的 subagent（`delete-origin` 409）；后端要支持删除（`delete-unsupported` 503） |
| 超时 | `session-still-running` 409 | `WorkspaceSessionReleaseTimeoutError` → `session-still-running` 409 |
| 成功返回 | `removed.{logDirectories, projectionCacheEntry, detachedFromWorkspaces, domainGlobalFields…}` | `removed.via:'workspaceRegistry.deleteSession'`、`removed.deletedSessionIds:[…]`、`removed.projectionCacheEntry`（逐 id 删）；`removed.detachedFromWorkspaces` 等旧字段为空 |
| 其它范围 | 我们做（根 + 递归子会话） | 我们做，且附件 / 定时任务按整个删除集合收集 |

**走旧流程时**（没有 deleteSession，或 `capabilities().delete === false`）：`archiveSession` 闸门 → 轮询 → 自己 `fs.rm` 日志目录 → projcache → `detachSession` → `unarchiveSession` / `unpinSession` → `api-session/removed`；子会话在「其他」勾选时递归删。

官方还新增了 `sessionPersistence.capabilities()`（`{delete: boolean}`）与 `sessionPersistence.reserveDeletion(id)`；本插件只读 `capabilities()` 来决定是否走官方路径（`reserveDeletion` 由官方 deleteSession 内部调用）。这些记在 `compat/expected-surface.json` 的 seams 里。

## 兼容性与适配

Harness 的插件接口不承诺长期稳定，本插件针对这一点设计：

- 宿主半边**不导入任何 `@deepseek-ai/*` 包**，所有能力都用 `ctx.get(名称)` 取用并做能力检测，所以某个接口改名或消失时，降级的是这个插件，而不是整个 profile 的启动。
- 浏览器半边只 `require` 平台基线模块（`react` 与 `@deepseek-ai/dsh-client-ui-primitives`），菜单与确认框都走 Harness 当前版本的官方扩展点：0.2.2 起用 `ctx.contextMenus` 的数据动作 + `contextMenu.icon` + `shell.overlay`；更早的版本自动退回旧式菜单行。
- **故意不声明 `@deepseek-ai/dsh-*` 的 peer 依赖**，因此升级 Harness 不会因为版本门被拒绝加载；真正的兼容性检查是 doctor。

Harness 升级之后：

| 材料 | 作用 |
|---|---|
| `GET /dsh-plugin-delete-conversation/doctor` | `requiredFailures` 就是"这次升级需要改哪里"的清单 |
| `skill/dsh-plugin-delete-conversation/SKILL.md` | 适配手册：重跑哪些实时检查、与契约记录 diff 什么、改哪个调用点、按什么顺序验证、如何回滚 |
| `compat/expected-surface.json` | 记录下来的依赖面契约：期望形状、使用位置、失效模式、重新采集方法 |
| `test/delete-conversation.test.mjs` | 改完立刻知道有没有改坏 |

插件加载成功后会把适配手册注册成运行时技能，因此在任意 Harness 会话里都可以直接让 agent 按它执行适配。

## 两半之间怎么通信

宿主半边在 `ctx.get('webServer')` 上注册路由（`GET …/doctor`、`POST …/delete`、`POST …/scope`、`POST …/client-status`），浏览器半边用同源 `fetch` 调用。这里没有使用 Harness 自带的 `ctx.remote`，因为它需要生成的 Typert 产物，而本插件刻意不带构建步骤。请求必须带自定义请求头，理由见"安全设计"。

菜单与确认框也不是自绘的：动作注册进 Harness 的右键菜单服务，确认框注册进 `shell.overlay` 并用 Harness 的 `Modal` / `Button` 渲染，因此外观、键盘操作与焦点返回都和内置动作一致。

## 目录结构

```
package.json                 插件清单：dsh.bundle.patch + dsh.client，无第三方依赖
cordis.patch.yml             该 bundle 贡献的 profile 配置层：插入一行 delete-conversation
src/index.js                 宿主半边：删除算法、HTTP 路由、doctor()、注册适配技能
src/client.js                浏览器半边：右键菜单动作 + 确认框（手写 lazy-CJS bundle，无构建）
skill/dsh-plugin-delete-conversation/SKILL.md  升级后的适配手册
compat/expected-surface.json 依赖面契约记录
test/delete-conversation.test.mjs  零依赖测试
tools/verify-deleted.mjs     磁盘核查：快照 / diff / 按标题或 id 查
tools/verify-live.ps1        对着运行中的界面做联调验证
tools/check-readme-paths.mjs 校验本文档提到的每个相对路径都真实存在
tools/pack-plugin.py         打 release 产物（tgz + zip），并解包自检
LICENSE                      MIT
```

## 版本规则

采用语义化版本，插件版本与 Harness 版本无关。功能变更、缺陷修复，以及**适配新版本 Harness** 都递增一次；适配时同时更新 `compat/expected-surface.json` 里的 `adaptedFor` 与插件版本号。

**长期保留的 Release**：`v0.1.5`（最初版）与 **`v0.4.0`**（长期保留，发布新版本时不替换它）。发布下一个版本时删掉的是「上一版的最新」，这两个保留不删。

## 许可

MIT，见 [LICENSE](LICENSE)。

## 说明与限制

- **仍被内存持有的会话需要重启 Harness**：如果被删除的会话是在本次 Harness 运行期间打开过的，它还会留在进程内存里，界面会继续把它显示在"未分组"，而此时磁盘上的日志、缓存与归属已经删除。第三方插件没有销毁其它宿主会话的权限，doctor 与删除响应里的 `stillInMemory` 会明确报告这种情况。
- **附件不回收**，理由见"删除范围"。
- **删除动作不受 Harness 的 Remote 访问控制约束**：Harness 0.2.1 起为会话资源提供了 `useSessionAccess` 一类的访问判定，但本插件的动作是自己的 HTTP 路由（只有请求头守卫），不经过 Remote 端点，因此也不会被那套权限拦下。
- **删除当前正在查看的会话**后，会话视图会短暂停留在一个已不存在的会话上，切换会话或刷新后恢复。
- **会话 id 的校验**为 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`；日志目录只在 `<sessionsRoot>/<一层子目录>/<id>/` 之内删除。
- **宿主半边用原生 `node:fs` 删除日志**（`ctx.fs` 没有删除能力），因此这一步不经过 Harness 的文件沙箱。
- **浏览器半边没有构建步骤**：手写 bundle 只 `require` 平台基线模块；若 `Modal` / `Button` 原语缺失，确认框退回浏览器原生确认对话框，动作本身仍然可用。若将来 Harness 改变 bundle 的加载约定，需要改为真正的构建产物。
