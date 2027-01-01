# 架构

这份文档对着写出来的代码讲 Coda Artifacts 的结构：分几层、谁依赖谁，数据怎么存，和平台、和别的插件怎么接。细节在 [design.md](design.md)（为什么这样设计）和 [module-api.md](module-api.md)（接口、事件、文件格式）。

## 1. 分层与依赖方向

人和助手怎么一起改同一份东西，分**四层**：界面层、助手层、协作层、对象层。各层管什么见 [runtime.md](runtime.md) 第 1 节。下面的图按代码在哪个进程画，表里标出每一块属于哪一层。

```mermaid
flowchart TB
  subgraph view["视图（插件页面，Coda 的沙箱框架里）"]
    shell["外壳 view/host/<br/>入口、栏、诊断、重新载入"]
    formatsView["格式说明 view/host/formats/<br/>白板、文档、网页、图片、参数页、三维、音乐各一份"]
    caps["能力 view/host/capabilities/<br/>db、text、layers、params、live、<br/>comments、history、agent"]
    editor["编辑器 view/editor/（白板）、<br/>view/editor-markdown/（文档）、<br/>view/editor-html/（网页）、<br/>view/editor-image/（图片）、<br/>view/editor-tune/（参数页）、<br/>view/editor-model/（三维）、<br/>view/editor-music/（音乐）、<br/>view/shared/（都用到的）<br/>构建产物"]
  end
  bridge["桥 window.coda<br/>copy、close、paste"]
  svc["服务 coda-view://service/…<br/>files、boards、paste"]
  subgraph module["模块（main.mjs，插件宿主里的 Node）"]
    buffer["缓冲层 buffer.mjs"]
    formats["格式适配器 formats/"]
    history["历史 history.mjs、blobs.mjs"]
    comments["批注与投递 comments.mjs"]
    tools["agent 工具 tools.mjs"]
    runtime["依据、提交、回执 runtime.mjs"]
    proposals["方案存储 proposals.mjs"]
    desk["图片的台面 image/desk.mjs<br/>派活；排队、起进程在 desk/lane.mjs"]
    host["宿主适配层 host/"]
  end
  codaHost["宿主对象 coda"]
  imaging["算图的进程 image/child.mjs<br/>合成、写回、写字、缩图；收发在 desk/worker.mjs"]
  shared["浏览器和 Node 都能载入的纯 JS<br/>errors、merge-patch、proposal/、<br/>board-paths、text/"]
  disk[("工作目录里的文件<br/>插件状态目录")]
  editor --> caps
  shell --> formatsView
  shell --> caps
  formatsView -->|接上哪几项| caps
  shell --> bridge
  caps --> svc
  svc --> buffer
  svc --> comments
  tools --> buffer
  tools --> comments
  tools --> history
  comments --> buffer
  comments --> runtime
  comments --> proposals
  svc --> runtime
  svc --> proposals
  tools --> runtime
  tools --> proposals
  runtime --> history
  runtime --> disk
  proposals --> disk
  buffer --> formats
  formats -->|图片| desk
  desk --> host
  desk -.->|派活、回话| imaging
  buffer --> history
  buffer --> disk
  history --> disk
  comments --> disk
  buffer --> host
  comments --> host
  tools --> host
  svc --> host
  host --> codaHost
  caps -.-> shared
  module -.-> shared
```

| 哪一层 | 代码 | 能依赖 | 不能依赖 |
| --- | --- | --- | --- |
| 界面层 | 编辑器 `plugin/view/editor/`（白板）、`plugin/view/editor-markdown/`（文档）、`plugin/view/editor-html/`（网页）、`plugin/view/editor-image/`（图片）、`plugin/view/editor-tune/`（参数页）、`plugin/view/editor-model/`（三维）、`plugin/view/editor-music/`（音乐），都用到的代码在 `plugin/view/shared/`，都是构建产物 | 宿主装好的 `window.openartifacts`（能力） | 服务、桥、模块；另一个编辑器：只认能力接口 |
| 界面层 | 格式说明 `plugin/view/host/formats/` | 自己那种格式要的能力（动态载入） | 别的格式的说明、编辑器内部 |
| 界面层 | 能力 `plugin/view/host/capabilities/` | 服务（`view/host/service.mjs` 的 `call`）、共用的错误码表 | 模块代码（不在一个进程） |
| 界面层 | 同步的件 `plugin/view/host/link.mjs`、`keep-up.mjs` | 什么都不用：认纪元、拦下过期的事件，和「一头变了另一头追到最新」的循环 | 格式、拉的报的是什么、界面（module-api.md 第 9 节「跟上模块」） |
| 界面层 | 参数页的浮窗 `plugin/view/float.html`、`plugin/view/host/float*.mjs`：另登记的一个视图，自己打开文件、自己接能力（[module-api.md](module-api.md) 第 18 节） | 参数文件的格式说明、能力、服务、桥 | 参数页那一页（只经模块传话）；编辑器内部 |
| 界面层 | 外壳 `plugin/view/host/` 其余文件 | 格式说明、能力、服务、桥 | 编辑器内部；是哪种格式（只问格式说明） |
| 助手层 | `lib/tools.mjs`（经协议操作和流）、`lib/text-tools.mjs`（文档、网页的读写）、`skills/` | 协作层、对象层 | 服务（不走 HTTP，直接调函数） |
| 协作层 | `buffer`、`comments`（和 `items`、`ledger`）、`history`（和 `blobs`）、`runtime`、`proposals`、`changes`、`notice`、`seen` | 状态目录、工作目录里登记过的文件、对象层的适配器、宿主适配层 | 某一类文件里面有什么（只认文档路径） |
| 对象层 | `lib/formats/`、`lib/proposal/kits/`、`lib/text/`、`lib/html/` | 打包的白板内核和 HTML 解析器、纯函数 | 谁改的、会话 |
| 层之间的门 | 服务 `lib/service.mjs`（files）、`boards.mjs`、`paste.mjs` | 缓冲层、批注、方案、提交 | 视图 |
| 和平台的接缝 | `plugin/lib/host/` | `coda` 的模块接口（只在 `host/coda.mjs` 里） | 缓冲层、批注、格式等内核 |

`lib/proposal/` 是方案面板的纯代码：核对面板、套改动、跑 `compute` 的 Worker 源码、白板的现成算法，各文件给什么见 [runtime.md](runtime.md) 第 5.3 节。

- **模块的内核只认宿主适配层，不认宿主对象**。`main.mjs` 装配：`activate(coda)` 拿到宿主对象，用 `lib/host/coda.mjs` 的 `createCodaHost(coda)` 造出适配对象 `host`，再把它传给缓冲层、批注、服务和工具。`lib/` 里除 `host/` 之外的文件不直接调宿主对象的方法，也不把宿主对象当参数传。
  - 接口写在 `lib/host/interface.mjs` 的注释里：`stateDir`（状态目录）、`can(能力名)`（能力查询，只登记现宿主有、代码在用的能力）、`workspace(会话)`（会话的工作目录）、`sessions()`（本机会话列表）、`wake(会话, 文字, { id, signal })`（叫会话来做，回答收下了、归档了、一定没收还是说不准）、`turns(听的)`（各会话在跑哪一轮）、`spawn(命令, 参数, 选项)`（起进程，原样交给平台，交回带标准输入、输出、`exited`、`kill` 的把手；现在只有「算图能不能用」用它。首页列文件问 git 还没换到它上面：平台那条路要过模块进程和后端之间的传话，脱开正在跑的后端搭不起整条，没量到；在真后端里量过、慢不过一成再换，换的话时限、输出上限、中止要自己补）、`toolName(协议, 操作)`（发给 agent 的文字里的工具名）、`toolError`、`tools`（登记工具：`handle`、`stream`、`records`，处理函数拿到的是调用者的会话 `call.session`，不是 `ctx`）、`views.register`、`serve`。
  - 发给 agent 的文字里的工具名经 `host.toolName` 取；格式适配器的 `editHint` 提到工具名时写成 `(toolName) => 字符串`（`formats/index.mjs` 的 `editHintOf` 取用）。协议名在 `lib/protocols.mjs`。
  - 测试：`test/host-seam.test.mjs` 不用假 coda，只手写一个最小的适配对象（只给 `workspace`、`wake`、`toolName`，读到别的成员就抛错），证明打开文件、带 `ifMatch` 的写入与冲突、批注投递这三条路径只认适配层，别的路径（服务、工具、列会话）没有这样的测试；`test/host-coda.test.mjs` 单独核对 Coda 实现；其余测试经 `test/support/mock-coda.mjs` 的假 coda 和「Coda 实现」（`mock.host`）跑。
- **模块的 npm 依赖只在子进程里载入**。`plugin/package.json` 的三个运行时依赖（画布 `@napi-rs/canvas`、`jpeg-js`、中文字体 `@fontsource-variable/noto-sans-sc`）由后端装插件时照锁文件装进 `plugin/node_modules`：版本写死，原生组件各平台一份、只装本机的。从 Git 装认 `package-lock.json`；从 npm 装认 `npm-shrinkwrap.json`，由 `prepack` 照锁文件生成、`postpack` 删掉，不进仓库。改了依赖的工作树后端不给预览，合进主分支才装得上。模块自己不 `import` 它们：要用时经 `host.spawn` 起子进程，现在只有诊断面板问的「算图能不能用」（`lib/image/`，[module-api.md](module-api.md) 第 3 节），没人问就不起进程。
- **视图只经服务碰数据**。视图在沙箱里，读写文件、批注、版本都经 `coda-view://service/<服务>/…` 交给模块。模块按会话的工作目录核对路径，视图自报的会话只决定「能打开哪些文件」（[module-api.md](module-api.md) 第 1 节）。
- **人和 agent 走同一个缓冲层**。人的改动经 db 能力和 files 服务进来，agent 的改动经协议操作进来。两边都写进同一份内存文档、同一份 `ops.jsonl`，事件流推给所有打开这个文件的页面。
- **模块从不执行方案的 `compute` 和 `start`**。模块在宿主的进程里，能碰文件，只核对大小和语法；计算只在视图的一个专用 Worker 里跑（[runtime.md](runtime.md) 第 4.3 节）。
- **视图和模块共用的纯 JS 不引 `node:`**。打开白板时视图载入错误码表 `plugin/lib/errors.mjs`；可调面板要的 `lib/proposal/`、`merge-patch.mjs`、`text.mjs`，名字的规则 `names.mjs`、`formats/board-names.mjs`，两种格式都载入。白板另有 `formats/board-paths.mjs`（路径和软锁判断）；文档另有 `lib/text/` 里的同步、比较、合并、批注锚、标题和面板用的几份（局部替换 `edits.mjs`、存版本差异的 `splices.mjs` 只有模块用）。网页的 `lib/html/`、`lib/parse5/` 也守这一条，画面做的时候直接引；只有读旁边文件的 `lib/html/beside.mjs` 例外，它要读盘，归模块用。各自的 `kits/` 只在打开那种格式时载入。视图的 `view/host/errors.mjs` 用 `../../lib/errors.mjs` 载入同一个文件，模块直接 import。
  - 放在 `lib/`，因为它首先是模块的东西：错误码由模块抛出，服务（`service.mjs` 的 `failure`）按表里的 `http` 定 HTTP 状态。视图能按相对路径读插件目录里的任何文件，所以不用复制一份。
  - 约束：这些文件都不能 import `node:` 模块。视图读 `view/` 以外的哪几个文件，两个测试台各有一份清单，多读了就不过：白板的 `server-requests`、文档的 `isolated`。
  - 错误码转成编辑器的哪个码，由各个能力按自己的用途定（各自的 `CODES`），不在表里。

## 2. 格式适配器

缓冲层不认识白板的字段，所有和格式有关的事都经 `plugin/lib/formats/` 的适配器做。

- **登记**：`formats/index.mjs` 的 `FORMATS` 数组列出全部适配器（`boardFormat`、`markdownFormat`、`htmlFormat`、`tuneFormat`；Markdown 的界面做到哪了见 [plan-markdown.md](plan-markdown.md)，网页见 [plan.md](plan.md) 第 2 节；`.tune` 参数文件先收起来，还在表里，和运行中的画面一起见 [module-api.md](module-api.md) 第 18 节）。`formatOf(path)` 按扩展名找；没有登记的扩展名抛 `not_board`。图片要一张自己的台面（算图的进程、几种临时文件），不在这张写死的表里：`main.mjs` 起来时登记，关时取消、收掉进程（[module-api.md](module-api.md) 第 23 节）。`files.mjs` 认不认一个文件只问它。
- **接口**（`formats/index.mjs` 文件头）：

| 成员 | 作用 |
| --- | --- |
| `name`、`extensions`、`labels` | 名字、扩展名、报错时的叫法（文件、实体、进文件的路径） |
| `limits` | `entities`（实体个数上限，超了不写回）、`documentBytes`（一个文档的 JSON 字节上限） |
| `isPath`、`isPersisted`、`entityId`、`countEntities` | 文档路径是否合法、是否进文件（不进的只在内存里、不算版本）、计入限额的实体编号、实体个数 |
| `parse(text)`、`serialize(documents, context)` | 文件与 db 文档互转；读不了抛 `bad_file` |
| `validate(path, data)` | 这个文档能不能收，不能时回答原因 |
| `merge(path, base, mine, theirs)` | 外部改动与内存两边都改时的三方合并，合不了为 null |
| `mergeIncoming(path, current, incoming, exists)` | 人写进来的文档与模块现在的合并（白板用它合并 `order`） |
| `summarize(changes)` | 版本列表上一条的摘要：`changes` 是这一条的 `[{ path, op }]`（只含进文件的文档），回答的对象并进列表条目（白板：`{ elements: { count, ids }, meta }`） |
| `normalize(documents, touched)` | 让内存与「写出再读回的文件」一致要一并改的文档 |
| `versionForAgent(documents, { full })` | `artifact@1` 的 `versions` 读一版给 agent 的内容（并进 `{ file, version, … }`）：`full` 为真给原文，否则给摘要（白板：`{ meta, elements }` 或 `{ title, elements }`） |
| `compareForAgent(before, after)` | 两版比较的唯一入口（`artifact@1` 的 `compare` 用，并进 `{ file, from, to, … }`）：`before`、`after` 是两版（路径 → 文档，只含进文件的文档），形状由格式定（白板：`{ added, removed, changed, meta }`，在交给 agent 的样子上比，差异计算是适配器内部的函数） |
| `readPlace(list, documents)` | 一处读出来：`{ anchor, label, location, places? }`。`list` 里是拆好的地址、手写的短写或已经认得的位置 |
| `follow(location, change)` | 一个文档改了，这一处跟一步：`{ location, touched, rough?, twins?, missed? }`。不用换的 `location` 原样还回去 |
| `tell(location, documents?)` | 这一处叫什么：在哪些文档里（`docs`）、会不会跟着挪（`moves`）、地址要的几样、没了（`gone`）、准不准（`sure`）。一行地址、几处怎么排在 `lib/place.mjs` |
| `placeKey(location, documents)`（可选） | 比是不是同一处就比它，页面比的也是这一条；没有它的格式照 `tell` 的地址比，写不出地址的比原文 |
| `manyPlaces` | 可选：一条批注最多说几处；没有它的格式只收一处（白板的几样在它自己的锚里） |
| `annotate`、`decode`（可选） | 记版本时随行存一点附注给列表摘要用；文件字节怎么解成文字（Markdown 用） |
| `isLocked`、`withoutLock`、`unlockHint`（可选） | 软锁：没有 `isLocked` 的格式没有锁 |
| `wholeText`（可选） | 整份文字就是一个文档 `text/body`，助手用 `text@1` 读写 |
| `home`（可选） | 「全部文件」要的（标题、缩略图、新文件，都可以不给）；没有它的格式不列在这一页，也不在「最近改过的」和白板的「文件」里 |
| `kit`、`wholePanel`、`proposalHint` | 可调面板：现成算法、面板挂整份的格式给新开那条批注的锚、来信里提一句。没有 `kit` 的格式不收方案 |
| `editHint` | 知会（批注、提问）的最后一行，教 agent 用哪些工具改这类文件：字符串，或提到工具名时写成 `(toolName) => 字符串`，工具名由宿主适配层的 `host.toolName` 给（`formats/index.mjs` 的 `editHintOf` 取用） |

`labels.file` 还用在知会（「用户在<file>上…」）、版本恢复（「<file>已经和版本 N 一样」「<file>在版本 N 之后又变过」）和批注线程上限（「一块<file>最多…」）的文案里。

- **白板适配器** `formats/board.mjs`：文件与文档的互转用 `board-format.mjs`（背后是 OA 的 `board-core.mjs`），元素摘要、绘制顺序、锚点描述、图片摘要等帮助函数在 `formats/board-elements.mjs`，只有白板适配器和 `artifact@1` 读、写、看的实现直接用。实体是 `elements/<id>`，上限 800 个，一个文档最多 256 KiB。
  - **合并**：`board/meta` 两边都改时逐字段三方合并，`order` 单独算。
  - **规整**：
    - 写到的元素换成写出再读回的样子。
    - 端点不在、或不是盒子的箭头一起删。盒子只认 OA 的 `isBoxElement`。
    - `board/meta` 也走一遍文件往返，换成读回的样子。交给 OA 之前先规整 `order`：去掉不在的、去重，没列进去的按编号补在后面。这样不在的编号不会把后面的元素挤出顺序。
- **整份文字的格式**（Markdown、网页）共用 `formats/text-file.mjs`：读字节、BOM、大小上限（Markdown 2 MB，网页 8 MB）、合并、存差异、按行的附注和比较、锚在一段文字上的批注。`formats/markdown.mjs`、`formats/html.mjs` 各自只写标题怎么认、锚比一段文字更细的部分和说法。
- **网页适配器** `formats/html.mjs`：批注锚在元素上，或里面的几个字上（跟法同文档，`text/drift.mjs`），认元素的在 `lib/html/`（`page.mjs` 解析、给元素编号，`anchor.mjs` 建锚和认回来，`say.mjs` 说它叫什么，`stamp.mjs` 给给出去的那一份加编号，`beside.mjs` 读网页旁边的文件，`patch.mjs` 算两份网页之间能就地换的几处，`folds.mjs` 说哪几段不用给助手看，`why.mjs` 把框里答的「样子由谁决定」对回源码第几行、写成话，`look.mjs` 是那几句话的上限），见 [module-api.md](module-api.md) 第 10 节「网页的批注锚」。解析器是打包好的 parse5（第 8 节）。`page` 说整个文件就是网页，模块据此给隔离框内容（`pages.mjs`）。
- **版本**：`history.mjs` 不认识白板。`readHistory` 按文件登记的路径（`meta.json` 的 `path`）经 `formatOf` 找到适配器，放在 `history.format`；重放（`stateAt`、`compactStateAt`，缓冲层载入比对、崩溃恢复、恢复旧版本都用它们；交出去给人看、拿来比、拿来认位置的一版从 `past.mjs` 拿，从前的认法认的先照原件重认）和快照的校验问 `isPath`、`isPersisted`，列表条目的摘要问 `summarize`。`tools.mjs` 里 `artifact@1` 的 `version`、`compare` 经 `history.format` 的 `versionForAgent`、`compareForAgent`，`restore` 的文案取 `labels.file`；`artifact@1` 的读、写、看收白板和图片（适配器有 `agent` 成员的），别的格式的文件报 `not_board`（先按扩展名拒绝，不登记、不载入）。
- **加一种格式**：写一个实现上表的适配器，加进 `FORMATS`；要给助手自己的读写工具，再加一个协议。缓冲层、`ops.jsonl`、批注、版本的存储不用改。视图侧加一份格式说明（`view/host/formats/`，成员见它的 `index.mjs` 文件头）和一个编辑器，外壳不用改。下面这些地方现在还只认白板：

| 地方 | 现在只认白板的部分 |
| --- | --- |
| `lib/boards.mjs` | `/sample` 只写白板；「全部文件」那几条（`lib/home.mjs`）、没提交就归档的（`lib/lost.mjs`）、「最近改过的」、请宿主开一份之前问在哪（`/where`）、每个画面开着哪几份（`lib/screens.mjs`）不分格式 |
| `view/host/capabilities/proposals.mjs` | 算法、路径判断、提示文字写死白板；文档接面板时改由格式说明给 |

## 3. 协议与会话工具

agent 经协议的操作和流使用插件，会话里的工具名是 `<命名空间>_<协议短名>_<操作或流>`。几个协议都由本插件定义并实现，所以不用写进 `uses`。

| 协议 | 管什么 | 记录（`target` 省略时用它） | 会话里的工具 |
| --- | --- | --- | --- |
| `coda-artifacts/artifact@1` | 读、写、看 `read`、`write`、流 `look`（收白板和图片）；批注 `threads`、`reply`、`resolve`；版本 `versions`、`compare`、`restore`；给人调的方案 `propose`；焦点 `focus`（问人看着哪、选着什么）、`point`（在人的画面上指几处）。批注和版本与格式无关 | 「Artifacts」（`key: 'artifacts'`） | `coda-artifacts_artifact_*`，12 个 |
| `coda-artifacts/text@1` | `.md`、`.html`、`.htm` 读写 `read`、`write` | 「文档」（`key: 'texts'`） | `coda-artifacts_text_*`，2 个 |

- **记录**：每个开放给会话的协议都要有资源声明（`resource`）和恰好一条记录，模块激活时经适配层登记（`host.tools.records`，Coda 实现里是 `coda.replace`）。会话不写 `target` 时，Coda 在这个协议里取本机这个插件持有的那一条，所以几个协议各用各的。
- **会话的身份**：适配层从 `ctx.caller.parent`（`coda/thread@1`）取出调用的会话，作为处理函数的 `call.session` 交给内核；内核按它的工作目录核对文件，没有就报 `no_session`。
- 几个协议共用整个插件的**会话工具预算**。14 个工具直接写明中文用法和关键参数，完整示例见 `plugin/skills/` 下的技能。宿主会补充 `target` 等字段，项目用 `coda plugin check plugin` 按实际宿主计量，契约测试只核对工具、参数和读写属性。
- **交给会话的字**：批注的那条只写在哪、人说了什么、编号和用哪个工具读（`plugin-note.mjs` 的 `chatWords`），怎么改、怎么回报写在附注里（`roundNote`），请求的写在字里（`askText`）；锚点、怎么改文件和文件的叫法来自文件的格式适配器（`tell`、`editHint`、`labels.file`）。`test/skill.test.mjs` 从清单推出工具名，核对技能和这些字里提到的都存在、每个工具都有技能讲到。

## 4. 状态目录与持久化

文件身份是「检出目录 + 相对路径」，编号由它派生（[module-api.md](module-api.md) 第 1 节）。插件状态目录下：

| 路径 | 内容 | 写法 |
| --- | --- | --- |
| `files/<编号>/meta.json` | 项目、检出目录、相对路径、文件当前内容的 sha256；检出目录是工作树时另记三样，用来认它是不是真的收走了 | 原子写（临时文件加改名） |
| `files/<编号>/ops.jsonl` | 操作记录：版本历史，也是预写日志 | JSONL 追加 |
| `files/<编号>/snapshots/<版本>.json` | 每 50 个版本一份，读旧版本时少重放；能删 | 原子写 |
| `files/<编号>/blobs/<sha256>` | 记录和快照里不小于 4 KiB 的字符串 | 原子写，先落盘再引用 |
| `files/<编号>/comments.json` | 批注线程 `{ rev, threads }` | 原子写 |
| `files/<编号>/deliveries.jsonl` | 投递记录，一次投递一行 | JSONL 追加 |
| `files/<编号>/letters/<信的编号>.json` | 叫会话来做的信：聊天里那条的字、调用编号、附注（[module-api.md](module-api.md) 第 10 节「当场开始」） | 原子写，落了盘才叫；读不出来当没有 |
| `files/<编号>/runtime.json` | 每个会话的依据（最近读全、或核对过依据后写成的版本）和听到过的最后一次采纳 | 原子写；写不进只留警告；不存在、坏了、读不出来都当没有记录（改已有内容要先重读） |
| `files/<编号>/proposals.json` | 可调面板 `{ v, rev, proposals }`，挂在批注上，批注删了跟着删；采纳不在这里，读的时候从版本记录推（[module-api.md](module-api.md) 第 15 节） | 原子写 |
| `files/<编号>/seen.json` | 读取位置：每个读者（助手会话、视图）上次被告知到哪个版本，读到结构不对的当没有（[module-api.md](module-api.md) 第 13 节） | 原子写，同一文件的读改写串行；读不因它写盘 |
| `replaced/<编号>-<时间>/` | 接过上一份的记录时换下来的那一本，原样留着，不自动删（[module-api.md](module-api.md) 第 17 节） | 整个目录改名挪过来 |
| `carrying/<编号>-<随机>/` | 备齐要换上的一本，用完就删 | 备齐后改名成 `files/<编号>` |
| `removing/<编号>-<随机>/` | 没提交就归档的文件，满了日子要清掉的记录，先挪到这里再删（[module-api.md](module-api.md) 第 19 节） | 整个目录改名挪过来 |
| `last/<散列>.json` | 每个会话在哪几个画面里开着哪几份、眼前是哪一份、各停在哪（[module-api.md](module-api.md) 第 9 节「开着的几份」），另写着最后到眼前的那一份给旧版读；读时检出目录和会话现在的不一致、或记录里没有检出目录就当没有 | 原子写 |
| `live.json` | 参数文件接画面：点过头的（文件编号、端口）、在等点头的、正接着哪一个（[module-api.md](module-api.md) 第 18 节） | 原子写 |
| `diagnostics/` | 视图诊断结果 | |

- **`ops.jsonl` 的一行**：`{ at, file, actor, session, op, path, id, before, after, v, b, i, n }`。改了文字的行可以另带 `s`（写的人确切换了哪几处）。`actor` 是 `person`、`agent` 或 `external`。
- **提交边界**：一批编辑（人和 agent 的写）按顺序每条写一行，先记后生效：写不进 `ops.jsonl` 就整批不写。改了进文件的文档的批，每行带版本号 `v`、批号 `b`、批内序号 `i`、批的行数 `n`。同一个 `b` 的 `n` 行都在，这一批才算一个版本；写了一半的批不算，它的版本号会被之后的批重用。
- **其他行**：
  - 外部改动重新载入，记成 `actor: external` 的一批；
  - 规整一并改的文档补一行，带 `normalized: true`；
  - 冲突记一行 `type: conflict`；
  - 外部改动并进来时另记一行 `type: disk`（文件里实际的样子）；
  - 写回改名之前记「打算写」`{"type":"writing","v","hash","from","temp","was"}`（后两个是临时文件和正式文件的身份）；记了又没改名（改名失败、外部先改了）时记一行空的 `{"type":"disk","changes":{}}` 撤掉它；
  - 写回标记 `{"type":"written","hash","v"}`；当时没记上的跟着下一次追加补记，排在之后发生的行前面；
  - 恢复时放弃的说明 `{"type":"recovery_skipped",…}`。以上几种都不是版本（下面「恢复」）。
  - 带操作编号的提交在批的第一行记编号和回执要用的几样（采纳方案的另记方案和取值）；没产生版本的提交单记一行 `type: operation`。回执只从这里查，所以重启后还认得同一个编号。
- **一次追加整次算或整次不算**：追加了不止一行时每行带 `a`、`an`，读到的行数不够就全当没有。外部那一版和它的 `disk` 行、冲突行、补记的标记不会只剩一部分。
- **外部改动的合并是先生效后记**（`buffer.mjs` 的 `reconcile`），和编辑相反：文件已经被改了，内存只能跟上。
  - 先改内存、推 `change`（和 `conflict`）事件，再把外部的一批和冲突追加进 `ops.jsonl`。
  - 追加失败（含 blob 写不了）时，这些行留在待记队列里，`status` 报 `log_failed`。下一次记录前先补记：下一批编辑把它们和自己一起追加，补不上这批编辑也整批失败。
  - 待记队列不空时不记写回标记。
- **blobs**（`lib/blobs.mjs`）：大字符串在行里写成 `{ "$blob": "<sha256>" }`，行和快照带 `blobs: 1`。
  - 含孤立代理码元（不是合法 UTF-16）的字符串不进 blob：存成 UTF-8 会变样，照旧内联在行里。
  - blob 只由插件自己原子写入，写完才追加引用它的行；写不了和追加失败一样处理：编辑的批以 `log_failed` 整批不写，外部合并的留在待记队列。
  - 同样的内容只存一份：去重只核对 blob 在不在、长度对不对，不读内容。不回收。
  - 列表、比较、载入时和记录比较只比哈希；读一版、恢复时才读 blob 并核对哈希，坏了只影响用到它的那一版。
  - 进程里缓存最近解开的 blob（条数和总字节都有上限），缓存的都是核对过哈希的内容。
- **JSONL 工具的崩溃安全规则**（`lib/jsonl.mjs`，`ops.jsonl` 和 `deliveries.jsonl` 都用它）：
  - 同一文件的追加排成一队，一次追加的几行连在一起写。
  - 追加前取原长度；`stat` 报的不是「文件不在」就不追加。追加失败截回原长度。
  - 文件停在半行时，下一次追加先写 `#` 和换行，残行读不成 JSON，新记录也不会接在它后面。
  - 读只认以换行结尾的行，读不成 JSON 的跳过并计数。
- **投递记录**：每次发给会话（送到或没送到）记一行；记下后推 `{ type: 'deliveries', rev }`，所有页面据此刷新送达状态。只读最近 200 行；记录写不进只留警告，不影响投递的结果；Ask 的请求超过 64 KiB 以 `too_large` 拒绝，记一行没送到。

### 恢复：`ops.jsonl` 是预写日志

宿主重启时模块来不及可靠地写回（第 7 节），所以不另存恢复文件，靠日志补。细节见 [module-api.md](module-api.md) 第 6 节「恢复」。

- **写的时候**：编辑的批先记进 `ops.jsonl` 才生效（外部合并先生效后记，见上），停手约 300 毫秒才写回。写回改名之前记一行「打算写」（哪一版、哪些字节），改名成功后记写回标记。「打算写」记不上不挡写回（文件比日志要紧）；标记记不上的跟着下一次追加补上。
- **权限**：写回是另写一份、改名换上去，换上去的那份带着原文件的权限；原文件不可写的不换，报 `write_failed`「这个文件是只读的」，改动留着，改回可写以后下一次写回写进去（成品的收尾一样）。扩展属性（访达的标签等）换上以后不在。
- **载入时**：最后一个标记之后还有记上的批，就可能有没写回的。磁盘现在以哪一版为底只有两个候选：标记那一版（加上之后看到过的外部改动），或打算写的那一版。先认文件字节的哈希。字节还是写之前的，再看文件身份分清没改名还是改了名又被换回去；两边的字节都对不上时，身份认得出就认身份，认不出才看两版不一样的元素在文件里是哪个值。选定之后拿文件和它三方合并，没写回的批照常补上。细节见 [module-api.md](module-api.md) 第 6 节「恢复」。
- **不靠猜写到了哪一版**：值会改掉又改回，从文件里的值反推版本号推不准，所以写之前就记下。
- **文件不在**：载入在恢复之前就以 `not_found` 失败；不重建文件，历史照样能读。
- **读不了**（要用的版本引用的 blob 不在或对不上，或待补写的内容收不了）：以磁盘为准，不写文件，不记载入版本，只记一行 `recovery_skipped`。
  - blob 一直缺着。只要没有新的写回标记，之后每次载入都走这一条，每次再记一行。
  - 白板之后被改动并写回、或合并了外部改动，就会记下新的标记。再下一次载入照普通载入：记录重放出的样子（含没写回的那几批）和文件不一样，记一个载入版本，把那几批撤掉。
  - 读一版只解析这一版内容里用到的 blob。内容里引用了缺失 blob 的版本读不了（`bad_file`），也不能从版本面板恢复；内容里没用到它的版本照常读、照常恢复。
- 只在内存里的文档（`board/inks`、`board/timer`、`board/claim-*`）不是版本，重启后不恢复。

**已知局限**：

- **升级那一次不受保护**：装上这个版本时被结束的是旧代码。它不记「打算写」，可能也不记标记：没有标记的照普通载入，记一个载入版本，那一次没写回的批被撤掉（留在历史里，能从版本面板恢复）；有标记的按只有确知那一个候选判断。
- **读不了**：没写回的批留在历史里。内容里用到缺失 blob 的版本读不了、不能恢复，其余版本能恢复。

成品格式由 `derived.mjs` 管写回。版本记录保存图层，用户目录里的文件由这些图层和原料算出。算图在队外执行，返回后才按磁盘路径排队核对和改名。启动时各份欠账并行处理，只在磁盘仍是最后确认的那份时补写。关停先排入文件队列，正在算的任务收到取消信号。

恢复先检查原始记录的文档行。遇到更新的插件写法，直接展示磁盘上的平图，保留图层、快照、原料和欠账。文件头判断只能看时，外面换图照常记版本，但不接受编辑或补写。详见 [module-api.md](module-api.md) 第 22 节。

- **认不出的外部改动**：模块不在时，外部恰好把内容改回（或改成）两个候选里的值，和模块自己写没写分不出来。改回旧值的那部分可能被内存里的值盖掉。见 [module-api.md](module-api.md) 第 6 节。

## 5. 白板里的图片

贴进白板、存在板里的那种。单独打开一张图片是另一种格式，见 [module-api.md](module-api.md) 第 23 节。

**这是待用户确认的决定。**

- **图片仍内嵌在 `.board.json`**（data URL），没开 OA 的 assets 上传能力。
  - 好处：文件自包含，能进 git，在别处（OA、别的机器）打开不缺图。
  - 代价：OA 在没有上传能力时把贴进来的图片压到 70 KB 以内（细节见 [issue 草稿 6](coda-issues/6-plugin-view-workers-and-secure-context.md) 的补充）；文件随图片变大。
- **历史不重复存图**：`ops.jsonl` 和快照里的大字符串进 blobs，按内容哈希只存一份（第 4 节）。
- **agent 只看摘要**：工具交回的元素内容里，图片元素（`type: "image"`）的 data URL 换成 `{ mime, bytes, sha256 }`。原图经读的流 `look` 取，会话把应答体写进自己临时目录的 `tool-results/`，交回路径。把摘要当 `src` 写回的以 `invalid` 拒绝。
- **以后若改成外置资源**，要改：
  - 视图：能力里给编辑器一个 assets（上传、取回）实现，经新的服务存进状态目录或工作目录；
  - 格式适配器：白板的 `src` 改成资源引用，`parse`、`serialize`、`validate` 跟着改；
  - 文件自包含没了：要定资源跟着文件走的办法（旁边的目录，或 git 里怎么放）；
  - 流 `look` 和摘要改成按资源取；
  - blobs 只剩给别的大字段用。

## 6. 跨插件怎么耦合

用户 2026-12-11 问过这个问题。现在的定法：

- **Coda Artifacts 是内核加通用类型的插件**，是这些文件的唯一持有者：缓冲层、版本、批注、投递都在它这里。同一份文件只经它写，别的插件不直接写。
- **Game Artifacts（含 Live2D）是另一个插件**，只经版本化的协议和 Coda Artifacts 耦合：
  - 模块之间能互调（协议的操作和流，按 `uses` 放行）；
  - 视图之间不能共享文件或服务，各插件的页面只读自己插件目录、只调自己的服务；
  - 视图代码在构建时共享（比如同一份编辑器组件打进两边的产物），不在运行时共享。
- **组合产物用文件引用**：一个产物引用另一个文件的路径，不把别的插件的数据嵌进来。
- **不受信的网页跑在客户端的隔离框里**（`window.coda.embed`），隔离由客户端保证，我们不另做一套。现在用它的是白板里的网页卡片（第 8 节）、指着网页文件的大链接卡；还有整页打开的网页：能力在 `view/host/capabilities/page.mjs`，界面在 `vendor/open-artifacts/packages/html-editor/`。

## 7. 平台约束与对策

| 约束 | 对策 | 出处 |
| --- | --- | --- |
| 视图在没有 `allow-same-origin` 的沙箱里，读 `localStorage` 就抛错 | 编辑器加载前换成内存实现（`view/host/shims.mjs`） | [platform-findings.md](spike/platform-findings.md) 3.1 |
| Worker 只能用 blob 地址的经典 Worker 起 | 构建时列出 Worker 脚本（`workers.json`）、压着放，启动前取来解开、做成 blob 地址，包装 `window.Worker` | 同上 3.2 |
| IndexedDB 不可用 | 编辑器用不到，不垫 | 同上 3.3 |
| 不是安全上下文：没有 `crypto.subtle`、`navigator.clipboard` | 编辑、批注路径用不到；复制先走桥的 `window.coda.copy`，没有再用 `execCommand('copy')` | 同上 3.5 |
| 视图不能整页重载，框架只能导航回入口地址 | 「换一个文件」「重新打开」用 `location.replace(入口地址)`，被挡时提示关掉视图（`view/host/reload.mjs`）；跳之前编辑器里还有没保存的改动，先在栏下页内确认（不用 `confirm()`：视图的框没有 `allow-modals`），保存状态算「有没有没保存的」见 `save-state.mjs` 的 `unsaved()` | 同上 3.7 |
| 桥能 `copy`（写文字）、`close`（关视图）；`paste` 只读文字，只在用户手势里可用 | 复制走桥；Finder 复制的图片只有路径，经模块的 paste 服务按路径读 | Coda `docs/plugins.md`「视图」的桥表；[issue 草稿 6](coda-issues/6-plugin-view-workers-and-secure-context.md) 的补充 |
| 模块不能指望关停时写回：宿主在装、更新、停用插件时重启，`deactivate` 两秒后就被杀，进程崩溃更没有机会 | 预写日志恢复（第 4 节） | Coda `docs/plugins.md`「插件宿主」；[module-api.md](module-api.md) 第 6 节 |
| Mac 上服务流式回答里一次大的写出（约 96 KB），末尾要等这条流后面另有一次写出才交给页面（iPhone 没有；卡在哪一层、冲刷块为什么时灵时不灵还不知道） | 快照只经 `GET /snapshot` 取，事件流不带快照、连上先发一个小 `ping`，续不上发 `reset`；启动只等请求来的快照（`view/host/capabilities/db.mjs`）。每批事件后补一个冲刷块（`lib/service.mjs`），心跳 10 秒（`lib/buffer.mjs`），冲刷块没起作用时末尾最多晚到约 10 秒；测试台的 Mac 跑法照这个模拟（一次写出超过 32 KB 时压住末尾，等下一次单独的写出） | [issue 草稿 7](coda-issues/7-mac-stream-large-write-tail-held.md) |
| `coda.serve` 的 `caller` 不说明是哪个会话 | 视图在请求里给会话，模块按会话的工作目录核对 | [issue 草稿 1](coda-issues/1-file-viewer-write-back.md) |
| 网页要跑脚本，视图自己的策略不放行 | 放进客户端的隔离框：页面交出服务的一个只读地址，换来框的地址。老客户端没有这个接口，显示静态样子 | [module-api.md](module-api.md) 第 9 节「网页起跑」 |
| 框和视图在同一条线上，网页死循环时整个视图一起停 | 跑之前先在模块里记一笔，稳定了划掉；上次没划掉的先不跑 | 同上 |

## 8. 编辑器

- **来源**：[Open Artifacts](https://github.com/openartifactsai/open-artifacts) Release 0.26.3（提交 `d1bcf6a9`），Apache-2.0。源码在 `vendor/open-artifacts/`，从 2026-12-11 起由本仓库直接修改。
- **Apache-2.0 的做法**：
  - `LICENSE`、`NOTICE` 和原有版权声明不动；
  - 改过的文件第一行写 `// 已修改（Coda Artifacts）：…`；
  - 全部改动记在 `vendor/open-artifacts/CHANGES.md`；
  - 产物（`plugin/view/editor/`、`plugin/view/editor-markdown/`、`plugin/view/editor-html/`、`plugin/view/editor-image/`、`plugin/view/editor-tune/`、`plugin/view/editor-model/`、`plugin/view/editor-music/`、`plugin/view/shared/`、`plugin/lib/oa/`）的 `LICENSE`、`NOTICE` 整个插件只放一份，在 `plugin/lib/oa/`；那里的 `CHANGES.md` 是改动清单开头的摘要，构建时生成，全文只在仓库里（目录有 10 MiB 的上限），编辑器产物的每个 .js、.css 开头有 `/*!` 许可证注释。
- **网页的框**（`editor-kit/src/frame/`）：把一份网页从静态样子到跑起来的全部，起跑、引导脚本、口子、防护、键盘。不认识白板，别的编辑器用同一份；白板自己的事（选中、缩放、状态存到哪）在 `HtmlView.tsx`。
  - 引导脚本只有一份源码：模块经 `plugin/lib/oa` 用它加进给出去的网页，页面只听它说话。
  - 引导脚本可以另带一段（`frame/inside.ts`，由 `build-board-core.mjs` 打成一段脚本文字），和外面用同一个口子。现在没有这个文件，就不带。
- **文档里的图**（`editor-kit/src/paper/`）：正文里 ```` ```mermaid ```` 的几段，先照旧显示源码，画好了换上。
  - `figures.ts` 管哪几段是图、换上、记着上一张、点中的和引着的描一圈。它不认得哪种图的写法，只认「一个元素加一张表」：图上的一格 ↔ 源码里第几个字到第几个字。批注存的是源码里那几个字，和正文的批注是同一种锚。
  - `mermaid/` 是认得 Mermaid 的那一层，见到图才载入；Mermaid 本身是压过的一份（`plugin/view/mermaid/`，约 0.95 MB，出处和核对的办法在 `vendor/mermaid/`），解开后用。画之前拦掉想取外面东西的，画完再净化一遍；对不准的格子算「整张图」，不猜。
  - `rounds.ts` 管先后和防卡死：画图停不下来，和网页用同一套起跑记录。一轮记一笔，里面写着这几张图各自的指纹；有一张上次卡过，就分开一张一张问，没卡过的照画。
  - 白板的文档大卡里也画（`face/figures.ts`，见到图才载入），和整页打开的共用 `rounds.ts`、画法、那本账：在哪边卡死过，另一边也先不画。只看，点不了一格。等镜头停住、手松开、卡片自己都画完才画；和网页卡片在同一个起跑的队里（`face/ledger.ts` 的 `joinStarts`），一次只起跑一样，卡死了怪得准。画好的放在 `shelf.ts`，移开再回来不重画。
  - 升级 Mermaid：换 `vendor/mermaid/`，跑 `harness-markdown.mjs --only=mermaid`。格子的编号、类名是它内部的，变了会掉成「整张图」；指错了 `mermaid-random` 那一步会红。
- **文件的样子**（`editor-kit/src/face/`）：白板的大链接卡里画别的文件。取样子、一张卡从看见到收掉、各格式怎么画，不认识白板；网页交给上面那个框去跑。同时跑几张由白板的 `services/live-slots.ts` 发名额。加一种自己画的格式：`face/index.ts` 加一行，宿主的格式说明写上 `face`，模块的适配器给 `face`（[module-api.md](module-api.md) 的「文件卡面」）。
- **第三方许可**：
  - 几个编辑器共用两个目录：字体在 `plugin/view/fonts/`（各编辑器的样式用相对地址指过去），许可原文和清单在 `plugin/view/licenses/`。
  - 构建时记下真正进了产物的 node_modules 包（含 Inter 字体、Vite 注入的代码），把各自的许可原文放进 `plugin/view/licenses/`；那里的 `README.md` 列出包、版本、许可、进了哪几个目录、原文在哪。Vite 的许可文件只留进了产物的几段（它自己的、commonjs 插件的、polyfill 的），其余是它这个工具自己的依赖，代码不在产物里。认不出许可来源、或找不到许可文件，构建失败。白板和文档两个编辑器用同一版 DOMPurify（3.5.2，MPL-2.0 或 Apache-2.0）净化网页。
  - 预编译 WASM（`wasm-wb-geom`，里面有 Rust 标准库、wasm-bindgen 等）的声明在 `vendor/open-artifacts/packages/wasm-wb-geom/THIRD-PARTY-NOTICES.md`，复制到 `plugin/view/licenses/` 和 `plugin/lib/oa/wasm-wb-geom__THIRD-PARTY-NOTICES.md`（`board-core.mjs` 内嵌同一份 WASM）。
  - HTML 解析器 [parse5](https://github.com/inikulin/parse5)（MIT）和它用的 `entities`（BSD-2-Clause）打成一个文件 `plugin/lib/parse5/parse5.mjs`，没有改过代码。包、版本、许可列在同目录的 `README.md`，原文在 `licenses/`。
  - 模块认 Markdown 标题的那一份 `plugin/lib/oa/md-headings.mjs` 内含 markdown-it 和它的五个小库（MIT，`entities` 是 BSD-2-Clause），只压缩过。包、版本、许可写在文件开头，原文是同目录的 `<包名>__LICENSE`，由构建按真正进了产物的包放。
  - 运行时依赖不进仓库、不进 npm 包，装插件时从 npm 官方源装，许可原文在各包里：`@napi-rs/canvas` 1.2.1（MIT）、`jpeg-js` 0.4.4（BSD-3-Clause，解码部分 Apache-2.0）、`@fontsource-variable/noto-sans-sc` 6.0.0（OFL-1.1）。
- **构建**：`node scripts/build-editor.mjs` 出七个编辑器，`node scripts/build-board-core.mjs` 出模块用的 `board-core.mjs`，再接着跑 `scripts/build-parse5.mjs` 出 HTML 解析器。
  - 七个编辑器一次打包（`build/bundle.mjs`），都用到的 JS 只出一份，放 `plugin/view/shared/`；先打开一种再换到别的，那几块不再取。每份样式还是只有自己包里用到的类名（`ui/src/styles.css` 的 `source(none)`），打包时另外单独出一遍来比，差一个字节就失败；样式由各编辑器的入口引，不由共用的包引，不然换编辑器时开关不了它。加一个编辑器：`scripts/build-editor.mjs` 的 `EDITORS` 里加一行。
  - 依赖版本锁在 `build/package.json`、`build/package-lock.json`，七个编辑器和 `board-core.mjs` 共用；HTML 解析器的在 `build/parse5/`。各自在 `.cache/editor-build/`、`.cache/core-build/`、`.cache/parse5-build/` 组装工作副本并在里面 `npm ci`，不用 `build/node_modules`。
  - 产物先在工作副本里做完整（许可注释、许可清单、`workers.json`、字体和许可原文），全部成功后才动 `plugin/`：`plugin/view/` 下的那几个目录整套换，换到一半失败就换回去；`plugin/lib/oa/`、`plugin/lib/parse5/` 各自换。中途失败旧产物不动。
  - 产物可复现，项目检查会比对（第 9 节）。
- **编辑器没取到**（`view/host/editor-load.mjs`）：入口页、样式、脚本哪样没取到，插进页面的撤掉、记着的忘掉，停在「重新载入」。再点开一份文件：没取到的是入口页或样式，同一页里重新取；是脚本，就把页面设回入口地址（客户端给过打开参数的照参数开，没给的开刚点的那一份），因为 WebKit 在同一页里不再去取没取到过的脚本。只在人点的时候重新载入，不自动来。
- **裁掉的**：都是 Coda 里没有入口、或只为 OA 自己的外壳和服务存在的功能。从源头删掉，不用隐藏或开关，细节见 `vendor/open-artifacts/CHANGES.md`。插件目录从约 5.9 MiB（6082 KiB）降到约 3.9 MiB（4025 KiB，`coda plugin check` 的计法）。

| 裁掉的 | 为什么 |
| --- | --- |
| 整板导出（PNG、GIF、MP4、JSON）和 7 个导出相关的包 | 只能由 OA 外壳的「导出」发起，Coda 里没有入口 |
| 超限视频的压缩（mediabunny） | Coda 里用不上；去掉后产物和构建依赖不再带 mediabunny（MPL-2.0）。超过 20 MB 的视频直接不收 |
| 白板计时器的界面 | 用不上；格式里的 `timer` 元素照样显示 |
| 多人协作界面（在线成员、光标、跟随等） | Coda 里没有 OA 的 room |
| OA 自己装运行时的路径（broker、本地 provider） | 运行时由宿主装好（`window.openartifacts`），这条路走不到，还带着一处 `location.reload` |
| 只给 OA 外壳录帧用的样式（`html[data-frame-capture]`） | 只有 OA 外壳录视频帧时才设 |

- **以后要加回导出 PNG**，需要：
  - 恢复 `export.ts`、`png.ts` 和 PNG 优化用的 `wasm-export`（它的 Worker 要进 `workers.json`）；
  - 一个发起导出的入口（外壳菜单）；
  - 保存的去处：宿主现在不给编辑器 `downloads` 能力（随整板导出一起去掉），要加回它，`save` 经模块写进工作目录，或等平台提供保存文件的桥方法。

## 9. 检查

`.coda/workflows/check.bpmn` 加入挂点 `check`，开发流程每一块审查前对提交跑一遍。并行网关分两路，每一步都在自己的干净检出中运行：

- 单测一路，先照后端装插件的命令在 `plugin/` 里装依赖。
- 另一路依次做插件检查、重建编辑器和 `board-core.mjs`（构建脚本自己装依赖，要能连 npm 源，重建后 `git status` 要干净），再跑白板、文档、网页、参数页和「全部文件」测试台。「全部文件」也先装插件依赖。

白板、文档、网页、参数页各跑 Mac 和 `--ios` 两种尺寸，均加 `--quick`。清单在 `scripts/harness-quick.mjs`，清单里的步骤全部通过才退出 0。两个白板步骤各用自己检出里的浏览器数据目录。测试台逐个跑，给同时进行的单测留资源。网页的系统 WebKit 跑法（`--webkit`）需要桌面，手动跑。

并行后的耗时主要由较慢的一路决定。同机改动前量过单测约 8～10 分钟，重建约半分钟，测试台合计约 10～12 分钟。并行后在同一台还有其他任务的机器上跑了一次，两路均通过。单测 8 分 15 秒，插件检查、重建和测试台一路 13 分 29 秒，整次 13 分 30 秒。实际耗时随负载变化。

在交之前、发 npm 前各跑一次整组。白板、文档、网页、参数页各按默认和 `--ios` 两遍，不加 `--quick`，参数页另加一遍 `--size=320x700`。软件渲染下光白板和文档四遍就约 50 分钟。

测试台要本机的 Google Chrome（`/Applications` 下，或 `CHROME_PATH`），所以这几步写 `coda:runsOn="darwin"`：在不是 macOS 的电脑上，运行到这一步一开始就失败并说明缺什么；是 macOS 但找不到 Chrome，测试台报错失败。都不会误判为通过。Mac 跑法含事件流里一次写出超过 32 KB 时压住末尾、等下一次单独写出的模拟（查它的 `large-change-held` 只在整组里）。

两路都到达汇合点才算通过。任一步失败时，整个检查失败，引擎停止另一路在跑的步骤，尚未开始的步骤也不会启动。在跑的脚本收到 TERM，默认最多有 5 分钟收尾。

测试台的 `--webkit-limits` 跑法不在流程里，改视图时手动跑。

测试台依赖本机自动升级的 Chrome（启动时打印版本）。2026-12-12 Chrome 158 升到 159，`--ios` 有 30 项不通过：新版本下用 `Emulation.setDeviceMetricsOverride` 模拟 3 倍像素比时，跨进程的沙箱 iframe（视图）的布局视口被多除了一次 3，只有 130×281 CSS 像素（已核实：实测，视图里量到的值），点击落到工具栏按钮上。已改成用启动参数 `--force-device-scale-factor=3` 给像素比，`setDeviceMetricsOverride` 的像素比填 0（不覆盖），并在 `--ios` 开头自检视图的尺寸和像素比：不是 390×844、3 就立刻失败退出，不再跑出几十项连带不通过。
