# 界面外框

四个地方、盖在内容上的一层、临时的一块、滑动隐藏，都由这里画。规矩见 `docs/design.md`，接口见 `index.ts`（定了的，改动要先说）。
编辑器只交「有什么」；放哪、盖住谁、怎么藏由外框定。

## 你的东西放哪个文件

每一路一个文件，只导出一个 `connect…(chrome): () => void`（回答拆掉它的函数）。`mount.ts` 已经各叫了一行，不用再改。

| | 白板 `whiteboard-editor/src/chrome/` | 文档 `markdown-editor/src/chrome/` |
| --- | --- | --- |
| 底边、选中条、右键 | `tools.ts` | `tools.ts` |
| 右上的数、全部批注、线程、留话 | `talk.tsx` | `editor-kit` 的 `connectTalk`（参数页也用它） |
| 调整 | `tune.tsx` | `tune.tsx` |
| 旧版本 | `versions.ts` | `versions.ts` |

现在里面是走通接口用的最薄的一版，往里长。文档的接线另收一个 `editor`（`editor.ts`：看法、撤销重做、版本面板、批注，都是「读、订阅、切」）。
`interim.css` 是过渡用的（旧底栏抬高、正文让开左上右上），对应的东西搬完就删。

**右上两颗的数**两路各交一半：`mount.ts` 给批注、调整各一个外框替身（`halves.ts`），`assistant()` 只认自己那一半。
批注照常写 `chrome.assistant({ tune: null, comments: { count } })`，调整写 `chrome.assistant({ tune: { count, fresh, ready }, comments: { count: 0 } })`。

## 每一样来自哪一层

层名照 `docs/runtime.md` 第 1 节。接新格式、新宿主时照这个表就知道该谁交。

| 外框要的 | 哪一层交 |
| --- | --- |
| 文件（`FileFacts`：名字、路径、要紧的话、最近改过的） | 协作层（现在经宿主的 `file` 能力，`facts.ts`） |
| 版本（`versions`、`review`） | 协作层；「看那一版」怎么画归对象层 |
| 批注的数、全部批注、线程 | 协作层 |
| 面板的数、面板 | 协作层 |
| 底边的工具、选中条、右键、看法 | 对象层 |
| 批注标记看得见没有、怎么切（`marks`，右上那颗眼睛） | 对象层（标记画在内容上） |
| 划了、点了空处（`motion.swiped`、`tapped`，只在 `surface: 'manual'`；`canvas` 只叫 `tapped`）、正在指（`motion.aside`）、框里按的 ⌘\（`toggleTucked`） | 对象层 |

## 放一颗按钮

底边是一组组的数据，变了整个重交；`id` 一样的按钮节点不换。

```ts
chrome.bottom({
  phone: 'add', // iPhone 没有底边：右下一颗 ＋（'more' 是 ⋯，里面不是加东西时用），或单独一颗（文档的「编辑」）
  groups: [[{ kind: 'act', id: 'undo', label: '撤销', icon: 'undo', disabled: !canUndo, run: undo }]],
});
```

- `id` 为 `undo`、`redo` 的两颗，iPhone 上 `chrome.changed()` 时出现在左下。
- `wide`：只在宽处摆。`fold: { into, rank }`：放不下时收进哪颗的层里。
- 图标没有的给 `{ svg }`（24×24 描边的内部标记）。

## 开一层

按钮自己开层的写 `kind: 'open'`，`rows()` 打开时现问；层开着时，里面点过一下、填完一格，或重交了 `bottom`，再问一次照新的画（同一个 id 的 `Custom` 不重画）。
右键、长按用 `chrome.menu(点, () => rows)`，同样的规矩。变灰要说原因的，`disabled` 给那一句话。

```ts
{ kind: 'open', id: 'shape', label: '形状', icon: 'shape', rows: () => [[rect, round], [ellipse]], unroll: true }
```

- `goto: true` 的 `act` 点完把层收掉；换颜色、撤销这类当场生效的不给。
- 开层的钮要带字给 `text`。
- 收进 ＋ 或别的层里的开层按钮：`unroll` 铺开，`press` 只办那件事；给了 `again` 的点它就换成它自己那一层，摆在原来那颗按钮上（＋ 里的和 ＋ 右边对齐），再点那颗按钮就收掉。盖在内容上的始终是一层。
- 层里没有别的再开层的东西（`Rows` 里写不出）。自己画的内容用 `{ kind: 'custom', id, mount }`，里面不许再开菜单。
- 贴着某样东西的线程、留话框、查找条用 `near`，同时只有一张。**再交一张（换了一个对象）先收掉前一张，叫它的 `closed()`**；同一个对象再交一次什么都不换，东西挪了叫 `moved()`。
- `near` 回答一个函数，只收自己这一张（已经换成别人的就什么都不做），没有 `near(null)`。自己这样收的不调 `closed()`；外框收掉时才调：点旁边、Esc、开了别的层、交来了下一张。
- 画到外框外面的浮层（提及列表这类）带上 `data-ca-keep`，点它不算点旁边。
- 批注卡片的事件盾拦下的按下和 Esc 到不了页面，它发 `ca-press`、`ca-escape`、`ca-escape-left`（层里没人用的那一下 Esc）转告外框。以后别处拦事件的也照这样转告。外框靠按下落在哪认一次点按算不算数（按下不在那一块浮层里的不算，免得手指下刚弹出的钮被点到），浮层里拦了按下却不转告，里面的点按会被吞掉。
- Esc 一下收一样：开着的层最先；卡片、菜单、输入框、选中的东西自己用掉的（`preventDefault`）不往下传；最后才收那一块。

## 放一块临时的

```ts
chrome.block('tune', { tabs, current, pick, content: (host) => { /* 画进 host */ return () => { /* 卸载 */ }; } });
```

- 交了内容的块才打得开；`chrome.block(id, null)` 撤掉，开着的会关。
- 同一块开着时 `content` 只调一次；停右、停下、弹成小窗只改位置大小。
- 给了 `popOut`，「调整」头上那颗改成弹到页面外面去，窄处也有；回答 `false` 时宽的退回页内小窗，窄的底中说一句。
- `host` 是一列 flex（`min-height: 0`）。自己的根节点要能缩、自己滚；不写的话整个格子滚。
- 停下面时高度跟着内容走，调整最多四成、全部批注最多六成、图层最多四成四。
- 右上只有调整和批注两颗。「图层」（`layers`）由编辑器自己的钮调 `open('layers')`，别的摆法和那两块一样。
- 看旧版本时一开块就先回到现在；说的就是眼前那一版的块给 `old: true`：进去时开着就留着，看着旧版本也打得开。
- 内容窄了摆不开的格式给 `tuneKeeps`：调整停右边以后内容留不出这么宽，就停下面。全部批注不受它管，弹出去的小窗也不受。
- 内容要留在原来那棵 React 树里的，用 `createPortal` 画进 `host`（批注列表就是这样，见 `collab/list-host.ts`）。

## 底边上方那一句

一直要让人看见、又不属于任何一块的话（这次没跑、客户端太旧）用 `chrome.notice({ text, act })`，撤掉交 `null`。它摆在底边那条上面居中，底下停着面板时在面板上面；`hint` 叠在它上面；贴身条落到它那儿时它让到条上面。iPhone 上跟着滑动藏。它不算进 `covered`。

名字旁那一句（`FileFacts.problem`）分两种：要人办的（没存上、没送到）不跟着滑动藏；`standing: true` 的是一直在的，跟左上一起藏。

## 收起

只有 Mac。左上、右上、底边整套一起收、一起回来，三种格式一套，白板、文档什么也不用做。

- 底边那条末尾一颗 `收起`（提示「收起 ⌘\」），按下去三块一起让开，只剩底边正中一条细条；鼠标移到细条上变成「展开 ⌘\」，点它整套回来。开着的调整、全部批注不动。
- `⌘\`：焦点在页面里时外框自己听（编辑器用掉了这一下的不管）；焦点在别的框里时，那一头调 `chrome.toggleTucked()`。
- 只有人收，滚动、打字都不自动收。收着没有记着（`ChromeOptions.tucked`，一个是或否；`get` 要当场答得出，第一帧就照它摆）。
- 要人办的话（没存上、没送到）只把左上叫出来。看旧版本那一条、拿着笔时底下那一条不走，这时末尾那一颗反过来写「展开」。
- 什么算「拿着」由格式标：`Act`、`Opener` 的 `tool: true`（形状、画笔、图片、指一处），标了的亮着才留。光标在标题、粗体里那几颗也亮，那不是拿着，不标。iPhone 右下那一颗跟不跟着滑动藏也看它。
- 正在指：调 `motion.aside(true)`，左上、右上让开，底边留着；放下调 `aside(false)`。这时点 `⌄` 整套收起：编辑器看 `state.tucked` 变真就把指放下。
- 收着时助手回了话、给了新的调整：细条变成一句（「助手回了一句　看看」），5 秒后缩回，旁边留一个点；点这一句、点带点的细条，整套回来并到新来的那一样跟前（没带点的细条、`⌘\` 只展开）。回话按 `assistant()` 里的 `comments.replies` 认；批注、调整两样的清单各说各的，还没到手（包括没取到）时交 `ready: false`。一样清单第一次到手的数就是起点（那一次不算新事），之后有增加才说，一样没到手不耽误另一样；到手过又交 `ready: false`（断线重连）照上回的数算，接上来多出的是新的；换了文件重新定起点。
- 收着的那一块不设 `hidden`，只淡出：`covered` 不变，内容一个像素不动。
- 规矩在 `tuck.ts`，画法在 `mount.ts`。

## 让位

内容元素的宽高由外框改，编辑器里的东西跟着它排。订 `chrome.layout`：

- `covered`：浮着的东西压住四边各多少。同样的数写在内容元素的 `--ca-covered-top/right/bottom/left` 上，样式里直接用。
- 内容缩小后，外框不替编辑器挪画面：正在弄的那样东西、光标，自己在下一帧挪进来。

缩内容元素时量到过、要各路在自己那边改的：

| 现象 | 归谁 |
| --- | --- |
| 落在新边界外面的元素看不见 | 订 `layout`，把正在弄的挪进来 |
| 文档光标在下半部时缩矮，打一个字才滚过来 | 文档订 `layout` 后滚到光标 |
| 白板右键菜单按窗口夹，会伸到让出去的地方 | 改走 `menu` |
| 链接卡、提及列表按窗口定位 | 改按内容元素，或画进 `near` |
| 文档的页边距断点看的是视口 | 宽度 `@media` 改成按容器 |

宽窄分开看：**外框的宽窄按整页**（`page`，≥640 算宽），**编辑器自己的断点按内容元素**。

## 滑动

只在 iPhone 生效，三种格式一条规矩：划过 8px，左上、右上、右下那一颗和底边上方那一句一起淡出，停下来不自己回来；点一下空处一起出来（只管出来，不管藏）。正用着工具时那一颗不藏，放下工具、点了「完成」、换了文件时一起出来。

挂的时候说 `surface`。`canvas`（白板）和 `scroll`（文档）的手指由外框自己看；点到的是不是空处，`scroll` 也由外框认，`canvas` 只有编辑器知道，由它叫 `chrome.motion.tapped()`。`manual`（跨框的网页）外框看不到，划了叫 `chrome.motion.swiped()`，点了空处叫 `tapped()`。

文档里能编辑的字（放光标）、按钮、链接、带 `data-opens`、`data-ca-keep` 的不算空处；别的点下去自己有用处的东西（勾选框、能点开的图、划了线的批注文字）带上 `data-ca-own`。只认得到元素：用 CSS 高亮画的线拦不住。
拖块里的 `input[type=range]`、`[role=slider]` 时外框自己知道；别处的滑杆调 `chrome.motion.hold(true / false)`。
画在批注层（shadow root）里的滑杆也算别处：事件盾不让触摸传出来，要自己调。

## 标记（给脚本）

`data-opens="<层或块>"` 点了开一层或一块，`data-goto` 点了去内容上，`data-layer`、`data-block` 是开着的那一个。
外框画的由外框打；编辑器画在内容上的（图钉、滑杆标记）自己打。走通这条线的步骤在 `scripts/chrome-steps.mjs`。

## 测试步骤

- 外框走通的那条线在仓库根的 `scripts/chrome-steps.mjs`（白板、文档共用）：白板 `HARNESS_ONLY=chrome node scripts/harness.mjs`，文档 `node scripts/harness-markdown.mjs --only=chrome`，都认 `--ios` 和 `--size=宽x高`。
- 打开调整面板只用那里的 `openTunePanel`；面板搬家时改它。
- 因为别的东西还没搬过来而跳过的旧步骤，清单在各测试台开头的 `WAITING`：搬到哪一样，把那几步改到新位置、从清单里删掉。

## 代码

| 文件 | 是什么 |
| --- | --- |
| `state.ts`、`swipe.ts`、`place.ts` | 规矩、滑动隐藏、摆在哪。不碰界面，`test/chrome-rules.test.mjs` |
| `mount.ts`、`items.ts`、`styles.ts`、`icons.ts` | 照着画 |
| `halves.ts`、`facts.ts` | 两路各交一半的数；左上那一块的数据 |
| `examples.ts` | 最短用法 |
