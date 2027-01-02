# 改动清单

Coda Artifacts 借用的 Open Artifacts（OA）源码在仓库的 `vendor/open-artifacts/`，以上游 Release 0.26.3（提交 `d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954`）为起点，之后由 Coda Artifacts 直接修改。相对起点的全部改动记在 `vendor/open-artifacts/CHANGES.md`，按日期分节。

- Open Artifacts 以 Apache-2.0 许可发布（见同目录的 `LICENSE`、`NOTICE`，Copyright 2026 Jim Liu 宝玉）。
- 改过的文件第一行都有一句 `// 已修改（Coda Artifacts）：…`，说明改了什么并指向 `vendor/open-artifacts/CHANGES.md`。
- 新增的文件第一行写 `// 已修改（Coda Artifacts）：新增文件。…`。
- 原有的版权声明、`LICENSE`、`NOTICE` 不动。插件包里 `LICENSE`、`NOTICE` 和改动清单的摘要（这份清单第一个小节之前的部分）整个只带一份，在 `plugin/lib/oa/`，管着那里的模块代码和 `plugin/view/editor*/`、`plugin/view/shared/` 的编辑器产物；编辑器产物的每个 .js、.css 开头有一段 `/*!` 许可证注释指过去。字体在 `plugin/view/fonts/`，第三方许可原文在 `plugin/view/licenses/`，几个编辑器共用。
- 在仓库里核对哪些文件改过：`git diff --stat 5f66412 -- vendor/open-artifacts/packages`（5f66412 是开始直接修改前的最后一个提交，那时 `packages/` 与上游逐字节一致）。

## 2027-01-03：交出去的小条，回话、「打开」、面板都照正在说的那一轮取

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | 助手的一句回话可以带 `item`（答的是哪一轮）；面板可以带 `item`（为哪一轮给的） |
| `editor-kit/src/ask/strip.ts`、`strips.ts` | 挑回话、摆「打开」、点「打开」都照小条说着的那一轮：上一轮迟到的回话不顶替这一轮的。以前留下的话没记轮次，照旧按位置认 |
| `editor-kit/src/ask/shelf.ts`、`image-editor/src/remarks.ts`、`whiteboard-editor/src/chrome/ask.ts` | 小条上的面板也照那一轮：别的轮留下的不算，没记是哪一轮的照算；批注标记上的不变 |

## 2027-01-02：手机上留话框头那一行对齐

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/ask/styles.ts` | 只管手指点的那一种：引着的话和「再指一处」排成 44 高的一行，和「请助手做」、× 同一条中线。整张高矮不变。上面另有一条「听到哪」「几分几秒」时，两颗键挪下来跟引着的话一行 |

## 2027-01-02：手机上留话框里的「请助手做」看着瘦一点

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/ask/styles.ts` | 看得见 34 高，点得到的仍是 44（上下左右各一圈透明的边，和 `.ask-see button` 同一种写法）；从前满 44 高，贴着下面的输入框 |

## 2027-01-02：两版音乐的音量、静音哪一样变了，只照宿主说的写

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `music-editor/src/old-version.ts`、`runtime/src/capabilities.ts` | `MusicCompared` 的 `levels` 每一项多 `what`（`gain`、`mute`），「和现在比」那一句照它写，不再拿舍过位的 `times` 自己比：增益变了而倍率舍过以后一样时，从前写成「1 条轨的改过」 |

## 2027-01-02：同一句提示屏上只留一张

- `ui/src/toast-once.ts`（新，`onceEach`）、`ui/src/layout.tsx`：标题、说明都一样的提示还在屏上时不再添一张，那一张的时间重新算起，哪种格式、哪句话都一样。从前接连「先记下」几次就叠几张，盖住留话框和边上的批注。两句不同的话、带按钮的、要人关掉才走的照旧各是一张。

## 2027-01-02：四种格式的「请助手做」理成一份

- `editor-kit/src/ask/gate.ts`（新，`gated`）：什么时候开得了、开着时变成开不了的怎么收，三维、音乐、文档、网页从前各写一份，现在都用它。
- `editor-kit/src/ask/cover.ts` 多 `makeRoom`：底边那张卡片盖住多少、画面什么时候重新摆、说着的那几处什么时候再露一次，三维、音乐、白板都用它；键盘上来画面矮了也再露一次，从前只有白板会。
- `editor-kit/src/ask/AskCard.tsx` 多 `smallCard`：「说一句」什么时候是小号的「请助手做」，六种格式的 `RemarksView.tsx`（白板是 `collab/CommentPins.tsx`）都用它。
- `editor-kit/src/ask/table.ts`：`AskTable` 认得表分几类；四行四词收成一个 `FOUR_BY_FOUR`，由 `board.ts`、`doc.ts`、`page.ts`、`music.ts` 跟着表给，不再各处再写一遍；`check()` 多查一样：行名过了三个字的报出来。`board.ts`、`doc.ts` 的「另存一份」改叫「另存」，不折成两行。
- `html-editor/src/ask.ts`：卡片开着就是在指，点网页里的哪一样，说的就换成它，Mac、手机一条规矩；收起来回到打开之前的样子。卡片在说哪几处归卡片管，「指一处」只管还能不能再挑：开着时关掉它、整套收起、网页停了，说的还是原来那几处，写着的话不动。
- `html-editor/src/chrome/point.ts`：没在指的时候，上下键不再换成大一圈、小一圈。
- `runtime/src/capabilities.ts`：`PageTools.ask` 的 `kind`、`name` 改叫 `kindOf`、`nameOf`，`useful` 的次序是编号、位置、内容，和别的格式一样。
- `whiteboard-editor/src/collab/comment-places.ts`：批注的名字写成 `便签「…」`，从前是 `便签 "…"`。存着的旧批注照旧。

## 2027-01-02：批注上的那一排让开时间条

- `editor-kit/src/ask/StripsView.tsx`：停在底边上面的那一排要让开的，多一样共用的时间条（`time/`）。从前说的是整份、找不到说的是哪儿的时候，它正好落在时间条后面，看不见也点不着：音乐每次都这样，三维是会动的模型。

## 2027-01-02：白板接上「请助手做」

路径相对 `packages/`。说的是哪一类、外面一圈、一个词用不用得上，问插件的 `lib/board/useful.mjs`（经宿主给白板的 `asking`），模块用同一份。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/ask/board.ts`（新）、`index.ts` | 白板的词表：七行，整块、一张、几样、一个分区、一张图片五类；两颗整的各有哪几类 |
| `whiteboard-editor/src/collab/ask-words.ts`（新）、`services/session.ts` | 问宿主那三句，白板没变就记着答案；会话多一项 `asking` |
| `whiteboard-editor/src/chrome/ask.ts`（新）、`mount.ts`、`tools.ts` | 说的就是手上选中的，换到外面一圈就是选中它；选不住的几个字、一块地方另记着，手上没换就还说它；底边多「请助手做」；手机上卡片盖住底下多少，画面四边照着让，说着的那几样挪到卡片上面 |
| `whiteboard-editor/src/collab/CommentPins.tsx` | 「说一句」的留话框换成小号的卡片，开着时选了另一样，说的换成它；摆底边那张卡片和交出去以后的小条；小条、卡片说着的不另画标记 |
| `whiteboard-editor/src/collab/comments.ts` | 改一句交过的话，重新认里头的词 |
| `whiteboard-editor/src/chrome/act.ts`、`collab/say.ts`、`collab/restore-points.ts` | 认手上说的是哪儿、照它起草、看某一版，交给上面用 |
| `whiteboard-editor/src/chrome/bottom.ts` | 底边多了「请助手做」，窗口窄到 320 时放不下：「文字」「便签」最后折进「形状」那一层，笔、撤销重做和「收起」留在面上 |

## 2027-01-02：音乐接上「请助手做」

- `editor-kit/src/ask/` 新增 `music.ts`（音乐的词表），`index.ts` 导出它。
- 新增 `music-editor/src/ask.ts`：音乐这一侧的词卡（说的是谁、外面一圈是谁、一个词眼下有没有用、什么时候不能开、轨怎么让开卡片）。`main.ts`、`bars.ts`、`remarks.ts`、`RemarksView.tsx` 接上底边那颗、卡片、「说一句」的小号、批注上的那一排；说着话时点另一处、另圈一段，说的换成它，字留着。开着卡片声音照放。`remarks.ts` 里挂面板那一段改用 `ask/shelf.ts`。
- `music-editor/src/layout.ts`：`Screen` 多 `lift`、`covered`：时间条升上去、底下有卡片时，轨在它们上面重新排。`edits.ts` 多 `acted`，`old-version.ts` 多 `open`。
- `music-editor/src/score.ts`：是不是单条录音问宿主（`MusicCode.single`），不再自己照「一条轨、没有拍子」猜：按秒记的、只有一条轨的工程从前被当成录音，没有可调面板，旧版也回不去。
- `runtime/src/capabilities.ts`：`MusicCode` 多 `single`、`asksOn`，新增 `MusicAsks`。

## 2027-01-02：文档接上「请助手做」

- 新增 `editor-kit/src/ask/doc.ts`（`DOC_ASKS`、`DOC_WHOLE`，从 `ask/index.ts` 引）：文档的词表，整篇、一节、一段字、一张表、一张图五类，十行。做法在技能 `markdown` 的 `references/asks.md`，眼下有没有用在插件的 `lib/markdown/useful.mjs`。
- 新增 `markdown-editor/src/ask.ts`：文档这一侧的词卡。说着的那一处存成一个锚，和草稿的锚一样跟着正文走；类每次从位置现认，不另记。卡片开着时点标题、一段、一格，就换成说它。
- `markdown-editor/src/remarks.ts`、`RemarksView.tsx`、`document.tsx`、`styles.css`、`choices.ts`、`chrome/bar.ts`：底边那颗钮、两种大小的卡片、画面上的小条；说着一节、一张表时描一个框，别的垫选中的蓝色；手机上、窄处正文让出卡片那么高，说着的那处露在它上面，收了回到人停着的地方。
- `editor-kit/src/ask/ask.ts` 的 `AskHost` 多一个可选的 `finished`：「说一句」那张记下、交出去，收了。文档那时放下选着的字，贴着它的那一条不再留在正文上。

## 2027-01-02：「请助手做」接到网页

- `editor-kit/src/ask/page.ts`（新增）、`ask/index.ts`：网页的词表。
- `html-editor/src/ask.ts`、`chrome/ask.ts`（新增），`main.ts`、`remarks.ts`、`RemarksView.tsx`、`chrome/bottom.ts`、`chrome/point.ts`、`chrome/mount.ts`：底边「请助手做」、卡片、留话框里的那颗、交出去以后的小条；底边那张开着时选中条收着，窄处网页让开它。「指一处」只在这张卡片开着时按了不收卡片；平常的留话框照旧，再按一下就收，字留着。
- `runtime/src/capabilities.ts` 的 `PageTools` 多 `ask`：说着的是哪一类、叫什么、外面一圈、词用不用得上，宿主给（`plugin/lib/html/useful.mjs`）。

## 2027-01-02：「请助手做」给每种格式用的那一步

- `editor-kit/src/chrome/`：`Bottom` 多一个可选的 `ask`（开着没有、点了做什么、为什么用不了），那颗「请助手做」由外框摆：Mac 在底边最左，放不下时它的字最后收；iPhone 在左下，和右下那颗一起藏一起出来，刚改了东西时撤销、重做排在它右边（`place.ts` 的 `besideAsk`）。没给 `ask` 的什么都不变。iPhone 上一直开着的卡片，屏幕矮过 640 时最高放到七成六（`stayCap`）。图标搬进 `icons.ts`，`ask/button.ts` 删掉。
- `editor-kit/src/ask/table.ts`：`back` 多 `point`（只指出来）、`copy`（另存一份）；`clash` 一处答两个词能不能一起亮；`createAsks` 多收两颗整的各有没有、表最多几行几词；用不用得上改成三种回答（`Useful`），`rowsFor`、`wholeFor`、`asksIn` 都照它。
- `ask/ask.ts`、`AskCard.tsx`：`AskHost.useful` 收编号、回三种答；`AskHost.outer` 给外面一圈，卡片上多一颗，点了换过去、话跟着走。点画面出来的小的那张不再摆常用词，换成一颗「请助手做」，点了换成底边那张，话都带着。
- `ask/strip.ts`、`strips.ts`：助手给出了新文件的多一颗「打开」；`runtime/src/capabilities.ts` 的 `CommentMessage` 多 `files`。
- `collab/cds/comment-links.ts`：从 `markdown.tsx` 搬来 `linkRanges`，加 `hrefsIn`、`unlinked`；模块收回话时用打出来的同一份。
- `time/time.css`：左下有「请助手做」时，iPhone 的时间条升到它上面那一排。
- `image-editor`、`model-editor`：改交 `ask`；三维用不上的词不再灰着摆，不出。`ModelCode.ask.useful` 的参数次序改成编号、位置、内容。

## 2027-01-02：音乐的采纳也照同一条规矩

- `editor-kit/src/dials/changes.ts`、`panels.ts`：`AdoptionCode`、`PanelFormat.adoptions` 去掉，采纳怎么记、怎么退、怎么接着拨只有 `Changes` 一份，图片、三维、音乐都照它。`ItemCode` 多一个可选的 `nameOf`：编号会变的格式说得出两份是不是同一样；`onto` 多收三份整份的样子，和这一段里换没换过 `choice` 那种控件（`picked`）。`landed` 多收上次那次采纳。
- `proposals.ts`、`runtime/src/capabilities.ts`：`ProposalSettle` 多收一个 `landed`：给的是接在现在上面的那一份，里头会改到、去掉上次采纳的。
- `music-editor/src/panels.ts`：不再自己记一次次的前后，切成项用宿主的 `code.dialItems`（`MusicCode`）；`MusicAsked.takenBack` 去掉。采纳以后人又动过，再拨只接那一段；撤没撤看账。

## 2027-01-02：采纳以后人又动过，再拨只接那一段

- `editor-kit/src/dials/changes.ts` 加 `landOn`（经 `Changes.landed`）、`ItemCode.onto`；`proposals.ts` 加 `ProposalFormat.landed`、`effectAt` 里的 `restingAt`（停处的那一份，同一份内容只算一次）和 `landing`（落在现在的样子上再归整、再核）。起点照旧是退回采纳前的那几项；旋钮从停处拨到哪，一项一项比，没变的留着现在的，变了的接在现在的值上，格式不给 `onto` 的用算出来的。拨回停处就是现在这样，采纳点不着。不给 `landed` 的格式（白板、文档、网页、参数）和原来一样。
- 采纳还算不算在：看那一步撤没撤（`adoptionsOf` 的 `stands`），账上没说的才看那几处，全回到采纳前才算撤掉。`adoptionBook` 加 `tell`、`told`、`stands`，`ProposalPanel` 加 `heard`（新版本到了再问一次）。撤掉以后旋钮不再跟着现在的数；不给 `landed` 的格式，跟着的东西没了时旋钮还停在原处。
- `image-editor/src/changes.ts`：图层的位置给 `onto`。`runtime/src/capabilities.ts`：`adoptionsOf` 的 `stands`、`dialItems.onto`。

## 2027-01-02：面板停下、收着、不合规矩时

- `editor-kit/src/dials/panels.ts`：照着出的那份内容换了，手里算好的、正停着看的选项、「可以采纳」一起作废（`putAside`）；换回来照旋钮停着的重新算，画出来了才点得着。
- `model-editor/src/desk.ts`：手上没交的正盖着面板的同一项、两边不一样时也算「先收着」，头一下「采纳」把手上的交掉、把面板的画出来，再点才写。`tune.ts` 收着那一句改成「手上正改着」，摆放、颜色都说得通。
- `model-editor/src/tune.ts`：面板算出来的先核形状，再过模块收采纳时问的那个 `panelRefused`，都过了才归整；`runtime/src/capabilities.ts` 的 `ModelCode` 加 `panel`。

## 2027-01-02：三维的词卡摆在时间条上面

- `model-editor/src/main.ts`：词卡（大号、小号）要让开的那几块里加上露着的时间条，`bars.ts` 的 `strip` 说它占着哪儿。摆法还是 `editor-kit` 的 `placeStay`，没有动。

## 2027-01-02：音乐的可调面板并进公用的那一份

- `editor-kit/src/dials/panels.ts`：多两样可选的：`fetch`（开始算之前要先取到手的，取不到说一句、隔一会儿再要）、`bare`（算完了没有什么可盖）。`settle` 多收是哪一块面板和取来的，`cover` 多收是哪一块、照哪组取值。
- `editor-kit/src/dials/connect.ts`：`sameId`，同一样东西的号有几种写法时由格式说是不是同一样。不给就照字比。
- `music-editor/src/{panels,tune}.ts`：只剩音乐自己的那几样，开、拨、采纳、还原、接到外框上都用公用的。`main.ts`：圈着的换了叫一声。做出来的样子、说的话都没有变；图片、三维的文件没有动。
- `editor-kit/src/chrome/{mount,styles}.ts`：看旧版本那一条在最窄的手机（320）上，几档都放不下时字收小一号，不用滑就看得到「看现在的」；放得下的照旧。
- `runtime/src/capabilities.ts`：`MusicAsked.settle` 不再收没写版本时照的那一版。
- `music-editor/src/old-version.ts`：看旧版时有「回到这一版」，先等手上和路上的改动有准话；单条录音没有。`main.ts` 说这一份是不是单条录音。

## 2027-01-02：三维接上「请助手做」

- 新增 `model-editor/src/ask.ts`：三维这一侧的词卡（选着的是谁、一个词眼下有没有用、什么时候不能开、手机上画面怎么让开）。`main.ts`、`bars.ts`、`RemarksView.tsx`、`remarks.ts` 接上卡片、「说一句」的小号、批注上的那一排；`old-version.ts` 加 `open`。`tune.ts` 里面板先收着那一句改了字。正在「多选」时撤回交出去的话，不抢着开卡片，话留在原处、说一声。
- `editor-kit/src/ask/` 新增 `button.ts`（底边那颗钮）、`shelf.ts`（挂在批注上的面板）、`cover.ts`（卡片盖住内容多高），从 `image-editor` 的 `bottom.ts`、`remarks.ts`、`ask.ts` 提出来，两家都用。
- `editor-kit/src/ask/ask.ts`、`collab/comments.ts`：说的是不是同一处由批注那一层答（`sameSpot`）。同一样东西换了写法，话还是一份，点过的词、没交成的原因都跟着；原来会变成两份。
- `editor-kit/src/ask/{table,ask,AskCard,styles}.ts`：编辑器说眼下没用的词灰着、点不动，一行里一个有用的都没有就不出这一行；自己打出来的用不上的词不点亮。不答这一问的编辑器照旧。
- `editor-kit/src/ask/AskCard.tsx`、`collab/CommentViews.tsx`：小号卡片带得上留话框头上多的那一行、说着的几处和「再指一处」。`ask/styles.ts`：那几行右边和下面的输入框齐，手机上的 × 和头一行齐。`collab/CommentViews.tsx`、`chrome/standing.ts` 的注释不再举某一种格式的例子。
- `runtime/src/capabilities.ts`：`ModelCode.ask`。

## 2027-01-02：三维接上可调面板

- 新增 `model-editor/src/tune.ts`：三维交给 `editor-kit/src/dials/` 的那几个小函数（一件怎么切成项、外形怎么量、写进去会是什么样、盖在画面上），和拨旋钮、点「采纳」时先问手上那只手的一层。`main.ts` 接上它，件数太多、改不了的那种文件不接。
- `model-editor/src/desk.ts`：面板试着的样子只占 `cover` 一格，`raw`、`attempt`、`settle`、`drop` 里没有它。位置、转动、大小同一时刻只有一只手：拿着工具、填着数字时面板摆的先不画，颜色、质感照画，画哪几项只有 `covering` 一处答。有没画出来的，头一下「采纳」只把它画出来，再点才写；人再拨摆放的旋钮，工具先收，没交的照交。`moving.ts` 拿起、放下工具时说一声。
- `model-editor/src/world.ts`：`outlines()` 量每一件自己最靠外的那些点，照原件静止的样子，用的是模块给的 `outliner`；`center` 改调模块的 `middleOf`，中心只留一份公式。`worn.ts` 加 `still`，`three.ts` 补用到的几个类型。
- `model-editor/src/{focus,remarks}.ts`：套着面板时告诉助手正在试哪一块，这时指的先不亮；带面板的批注标记点开的是面板。
- `editor-kit/src/dials/panels.ts`、`tune/{dock,body}.ts`：格式可以给 `ended(proposal)`。照着出的那份内容整个换过了，面板停下说那一句，效果和描线收掉，旋钮、采纳都不起作用。`PanelFormat.still`：框照原样量、不跟着内容变的，从采纳前的样子算起时也带着框。都不给就和原来一样。
- `runtime/src/capabilities.ts`：`Proposal.base`；`parts` 能力加 `docs()`、`caughtUp()`、`words`、`replaced`；交给编辑器的函数加 `putItem`、`checkEdits`、`middleOf`、`outliner`。

## 2027-01-02：三维的词表

- 新增 `editor-kit/src/ask/model.ts`（`MODEL_ASKS`，从 `ask/index.ts` 引）：颜色、质感、大小、摆放四行，十六个词。选中的是整个模型、一件、几件三类。做法在技能 `three-d` 的 `references/asks.md`，眼下有没有用在插件的 `lib/three-d/useful.mjs`。

## 2027-01-02：词卡能说着几处，也能问编辑器一个词眼下有没有用

- `editor-kit/src/ask/ask.ts`：`AskSubject` 除了头一处 `anchor`，能带别的几处 `others`。写了一半的话、点过的词、没交成的原因都跟着这几处，和只说头一处的分开；换选、圈一块回来、撤回来的也照这几处走。
- `editor-kit/src/collab/comments.ts`：`setDraft`、`resizeDraft`、`writeDraft`、`wordsIndex`、`create`、`hand` 都收 `others`，`hand`（`↑` 走的）把每一处都写进批注，写的是此刻的写法；加 `spotOf(thread)`。`CommentViews.tsx` 的 `CommentComposer` 收 `others`。
- `editor-kit/src/ask/{ask,table,strips}.ts`、`AskCard.tsx`：编辑器可以给 `useful(word, subject)`。摆哪几行、点亮、交出去认哪几个词问的都是它；自己打的字碰上没用的词，照样交那句话，只是不算点着。不给就和原来一样。
- 适配器的 `asks` 多收一个 `spot`：改一句交过的话时，说的是哪一处（几处）。`image-editor/src/remarks.ts` 跟着写成两个参数。图片的行为、字、存下来的东西都没有变。

## 2027-01-02：切得成项的格式，可调面板通用的那几份提到 editor-kit

- 新增 `editor-kit/src/dials/{index,same,changes,panels,connect}.ts`（入口 `./dials`、`./dials/connect`）：采纳改了哪几处、退回和跟着停，开着的那一块怎么开、试看、采纳、收起，怎么接到「调整」上。原来在 `image-editor/src/{changes,panels,tune}.ts` 里，照样搬过来，不认识任何一种格式。
- 格式只交几个小函数：一份文档怎么切成项（`itemsOf`、`putItem`，可选 `blankOf`、`zero`）、一条路径是画面上的哪一样（`idOf`）、可选的量框（`boxes`）、写进去会是什么样（`settle`）、盖在画面上（`cover`）。同时选着几样、一条批注说着几处的也接得上。
- `image-editor/src/{changes,panels,tune}.ts` 只剩图片自己的那几个。图片的行为、字、存下来的东西都没有变。
- `runtime/src/capabilities.ts`：`ProposalArtifact.boxes` 里一个框什么样由格式定，不再写死是 `x`、`y`、`w`、`h`。

## 2027-01-02：音乐的可调面板：几个方案轮着听，挑一个采纳

路径相对 `packages/`。面板、图钉、右上的「调整」、采纳、还原都是公用的；单子落成文档、盖在现在上怎么画怎么放都是宿主的，编辑器里没有另一份规矩。

| 文件 | 改动 |
| --- | --- |
| `music-editor/src/panels.ts`、`tune.ts`（新增） | 音乐交给公用面板的那几样：效果盖在现在的编排上；地址照的那几版先取到才算；采纳过又来调的从去掉上次那几步起。没在放时点一个方案，从它说的那一段前一小节放起 |
| `music-editor/src/{main,remarks,focus,old-version,edits}.ts` | 画的是盖好的那一份；有面板的批注图钉按下去开面板；盖着时报给助手的带上正看着哪块面板；看旧版时不盖；盖着时剪、挪照看见的那几拍问 |
| `music-editor/src/{bars,layout,main}.ts`、`styles.css` | 手机上「调整」的抽屉开着时，时间条让到它上面；底边那条不在，轨一直排到时间条上面 |
| `runtime/src/capabilities.ts` | `TracksCapability` 多 `laid`、`lay`、`past`、`settled`、`caughtUp`、`words`，`hear` 多第二个参数；`MusicCode` 多 `asked` |

## 2027-01-02：音乐看旧版时和现在比，两版切着听

路径相对 `packages/`。哪里没了、多了、挪了只有宿主的 `code.compared` 一处答，编辑器不另算；切过去停在哪、说什么也是宿主的。

| 文件 | 改动 |
| --- | --- |
| `music-editor/src/old-version.ts` | 打开公用的「和现在比」；看着旧的那一版时切到现在的、再切回来，画和声音一起换；和现在差几处的那一句，音量、静音分开说；时间线上标哪几块 |
| `music-editor/src/{marks,main,bars}.ts`、`styles.css` | 标记多三种样子：没了红、多了绿、挪了橙，一条轨一块；时间也没了的是一道缝。打开「和现在比」时看整首；时间条上面那一条多一句「没了几段」和一颗「听现在的 / 听旧的」 |
| `runtime/src/capabilities.ts` | `MusicCode` 多 `compared` |

## 2027-01-02：拍和小节的算法由宿主交来，和说给助手的是同一份

- `music-editor/src/{grid,score,places,bars}.ts`、`runtime/src/capabilities.ts`（`MusicCode` 多 `grid`）：第几小节、一段怎么说挪到宿主的 `lib/music/grid.mjs`，编辑器里只留类型和尺子上的字。顺带改对一处：一段正好停在某一拍前，末尾说的是它前面那一拍（原来多说一拍）。

## 2027-01-02：音乐的页面动得了手：剪、挪、音量、静音、撤销重做

路径相对 `packages/`。收不收、盖住什么都问宿主（`tracks.can`、`tracks.act`），编辑器里没有另一份规矩。

| 文件 | 改动 |
| --- | --- |
| `music-editor/src/edits.ts`（新增） | 人动手：手上正做到哪、做完圈着的放哪、没成说什么。挪着的那一段记的是圈着的那一处，拖到一半别人改了也照现在的编排算 |
| `music-editor/src/hands.ts` | 圈着的里头拖是挪（手指要先按住 350 毫秒），按过「挪」的按在哪儿都是；⌘Z、⇧⌘Z、删除键。Mac 上指着边线、里头，指针换样子 |
| `music-editor/src/{bars,heads,marks}.ts`、`styles.css` | 选中条多剪、挪、静音、音量，剪了以后怎么样写在钮上；底边多撤销、重做；没撤成的那一句带「看看」；Mac 轨头上独听、静音两颗，静音着的带图标；挪着的虚框、要插到哪的那一道、挪好闪一下 |
| `music-editor/src/{layout,places,score,main}.ts` | 一段落在哪（两头哪头近照哪头吸）、按没按在里头；放到哪儿怎么说；一条轨自己的音量和静音 |
| `music-editor/src/transport.ts` | 就在播放头这儿换了内容、接不上的，那一行先滑到零、换完再滑回来；停下也滑到零才停。谱上本来的剪口照旧逐采样 |
| `runtime/src/capabilities.ts` | `TracksCapability` 多 `can`、`act`、`trying`、`steps`、`undo`、`redo`；`MusicCode` 多 `timesOf`（音量是原来的几倍）；`MusicTrack` 多改的那半 |

## 2027-01-02：音乐认「是不是同一处」照眼前这份录音，批注的位置放得下才带听法

- `music-editor/src/{places,remarks,main}.ts`、`runtime/src/capabilities.ts`（`MusicCode` 多 `placeKey`）：是不是同一处问模块的同一条。换过录音以后，跟过来的圈和重新点的同一处是一处，再点一下就取消。
- `music-editor/src/{places,remarks,main}.ts`、`runtime/src/capabilities.ts`（`MusicCode` 多 `most`）：圈得很多、加上当时的听法和叫法就超过一条批注记得下的字数时，先去掉听法，再去掉叫法，位置一字不少，话照样发得出去。

## 2027-01-02：三维和音乐共用的几份搬进 editor-kit

音乐的页面原来直接引三维编辑器的源码。两边都用的搬到 `editor-kit/`，两个编辑器互相不引；行为没变。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/watched.ts` | 从 `model-editor/src/watch.ts` 搬来；样子直接用外框的 `Watched` |
| `editor-kit/src/collab/over.tsx`，`react.ts` | 从 `model-editor/src/over.tsx` 搬来，经 `editor-kit/react` 给 |
| `editor-kit/src/time/{time.ts,time.css,icons.ts}` | 时间条和它的三颗图标，从 `model-editor/src/` 搬来 |
| `editor-kit/src/chrome/icons.ts` | 多一颗 `MANY`（圈一块） |
| `editor-kit/package.json` | 多四个出口：`watched`、`time`、`time.css`、`chrome/icons` |
| `model-editor/src/`、`music-editor/src/` | 改成从 `editor-kit` 引 |
| `runtime/src/capabilities.ts`、`music-editor/src/places.ts` | `MusicCode` 多 `under`：一处照眼前这份原件用哪一份说法，由公共时间线给，页面不再自己写一份 |

## 2027-01-02：三维的手柄、位置、转和缩绕着的点，都是画面上看得见的那个中心

- `model-editor/src/{worn,world}.ts`：一件此刻的中心只有 `world.center` 一处答：原件静止时的中心，过一遍它此刻的摆法（上面几层、改动、它自己的动画）；几件的取各自中心的正中间。一件自己带着动画、停在中间时，手柄原来留在它静止时的地方。
- `model-editor/src/{moving,numbers,main}.ts`、`runtime/src/capabilities.ts`（`dragged` 的 `pivot`、`inside`）：手柄摆在哪，转、缩就绕哪，由叫的人交给 `dragged`；从零件表上另推中心的三处都删了。拖时间条时「位置」跟着画面重写。
- 静止的时候，单件的和从前一样；几件一起选、里头又有东西单独挪过，或者有一件先前斜着转过的，手柄从改动后外框的中心换到各自现在中心的正中间。存下来的改动怎么记、怎么写回没有变。

## 2027-01-02：三维的数字框读不成一个数就不改，拖着时撤销是放下

- `model-editor/src/{numbers,one}.ts(x)`：位置、转动的格子里整串是一个数才算（`numberIn`），全角的数字、句点、减号照半角读，后面可以跟这一格自己的单位；别的不改，框里回到原来的数。原来先删掉不是数字的字符，`1。5` 变 15。
- `model-editor/src/main.ts`：手柄拖着还没松时按撤销，放下手里这一下，不算数，也不去撤先前那一步。

## 2027-01-02：三维认动画段照零件，停在哪一刻只有一处取

- `model-editor/src/{stage,main}.ts`：接着放记整张零件表，认段和批注、比两版是同一个函数；两边照的都是穿上改动以后的样子，挪过几件再换文件、翻旧版本照样认得。
- `model-editor/src/{focus,remarks,main}.ts`：停在哪一段、第几秒都问 `thisMoment`。
- `model-editor/src/main.ts`：看历史时连几何和层级的指纹一起用版本记录的；关掉再打开，上次停着的那一刻也照 `momentAt` 找，停在末尾的还在末尾。
- `runtime/src/capabilities.ts`：`view` 多 `thisMoment`、去掉 `roundTime`，`clipNow` 收两张零件表；`ModelData` 补上 `form`。
- `model-editor/src/{look,main,focus}.ts`：段名在哪儿留下来都带着照哪一份原件说的，换了文件都问 `clipNow`：放着的自己那一份整份换（藏着的号、段名、`src`）；停在哪记了时刻也写 `src`，再打开时对不上的「第N段」不照号取；看着旧版本时记的是现在这一版的叫法。`runtime` 的 `view` 类型补上 `sameSource` 和 `clipNow` 的第四个参数。

## 2027-01-01：三维看旧版本穿那一版的改动，能回到这一版

- `model-editor/src/{screen,main,old-version,desk}.ts`：旧版本画的是那一版的原件穿上那一版记下的改动；同一份原件的两版来回翻各是各的。穿哪一版只在 `main.ts` 的 `rewear` 定，`screen.ts` 连记下的表一起交。
- `model-editor/src/old-version.ts`、`runtime/src/capabilities.ts`（`PartsCapability.settled`）：底边那一条上有「回到这一版」，写之前等手上和路上的改动有准话；自己换过去的原件不说「在外面换过」。
- `model-editor/src/old-version.ts`：和现在比，自己挪了、改了名、自己的料换了样的上层照样列，整个模型挪了列整个模型；认法不同、有几项没比的写「有几项没比」，开的时候整句说一遍。
- `model-editor/src/desk.ts`、`runtime/src/capabilities.ts`（`skipped[].name`）：换过文件以后撤不成，叫回执带的名字；说不准是哪一件又没有名字的，不拿旧号去查新表。
- 整个模型自己换了色（一整块、没有零件的模型），「和现在比」照样描它：原来一件都不列。
- 穿哪一版的改动挪进 `desk.dress`，页面和单测走同一处；旧版本穿不上时照实说眼前是没改过的样子。

## 2027-01-01：三维修正换版与末帧

- `model-editor/src/stage.ts`、`runtime/src/capabilities.ts`：换原件时用新旧动画表认段，画面暂时空着也记得上一张表。
- `model-editor/src/{stage,three,world}.ts`：直接取指定时刻的姿势，停在末尾能看到最后一帧。
- `model-editor/src/screen.ts`：旧原件到了手才换上旧画面；等待时照常换新，现在的打不开时保留旧画面，回来后说原因。
- `model-editor/src/main.ts`、`model-editor/src/old-version.ts`：藏法、描线、清单和焦点照已经上屏的版本；看历史时用版本记录的动作指纹接续动画。

## 2027-01-01：音乐的页面

`music-editor/` 有了页面：打开 `.dawproject` 工程或一条录音，看得见轨、片段、波形、尺子，能走、能缩放、能放；圈一段、点一条轨，能循环、独听、说一句、再指一处；助手指着的亮在现在的对应处；能看、能听旧版本。只看不写：播放头、缩放、循环、独听是这个窗口自己的，不进文件，也不往上交。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `music-editor/src/layout.ts`（新增） | 版面：只有它会算坐标。纯函数，没有状态，不碰 DOM |
| `music-editor/src/{grid,score}.ts`（新增） | 拍和小节；编排换成要画的。没有像素 |
| `music-editor/src/{sight,paint,waves,heads,needle}.ts`（新增） | 看着哪；画轨、波形、轨名列；播放头单独一层。录音放不了的和没有录音的一样画成空心，点它都说为什么；波形照正看着的那一版要，旧版的没了不连累现在的 |
| `music-editor/src/{places,picked,marks}.ts`（新增） | 说着的一处：记的是原件上的拍和轨，亮在哪、叫什么都现问编排；圈着哪几处；亮着的框。换了原件，有凭据的跟过去、标推的（标记是 `moved`），卡片里说一句；是不是推的只看眼前这份原件用的是哪一份说法 |
| `music-editor/src/{remarks,focus,old-version}.ts`、`RemarksView.tsx`（新增） | 批注、助手指着的、旧版本，都接公用的那几套；批注带着说的时候循环、独听着什么，点回来照着听 |
| `music-editor/src/{hands,bars,main}.ts`、`styles.css`、`index.html`（新增），`package.json` | 手势、外框的几条和时间条、入口 |
| `runtime/src/capabilities.ts` | 能力表多一项 `tracks`：一份音乐的文档、编排（都能按版取）、放音，和宿主交过来的时间线那几个函数（`TracksCapability`、`MusicCode`）；波形（`peaks`）能说要第几版的 |
| `protocol/src/link-target.ts` | 链接里打得开的扩展名多了音乐的四种 |
| `model-editor/src/time.ts` | 时间条可以给一个 `words`，说这一刻叫什么，字的宽照最后一刻的留；不给照旧说几秒 |
| `model-editor/src/time.css`（新增），`styles.css` | 时间条的样式单独一份，音乐也引它。原来的规则一字没改，多一条给 `words` 的字留宽 |

## 2027-01-01：音乐的走带

新的一个包 `music-editor/`，现在只有走带：照宿主给的谱（每条轨第几帧起放哪段录音的哪里）把一块一块的声音排进 Web Audio。还没有编辑器的页面，不进产物，别的编辑器一点不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `music-editor/src/transport.ts`（新增） | 走带：2 秒一块、缓 20 秒、起步等齐；换谱只重排不一样了的那几行；没赶上、没取到的只少那一行那一截并报出来；走开停住，回来接上 |

## 2027-01-01：三维（.glb）接进插件

打开 `.glb` 能转着看、凑近、换段、停在一刻点一件说一句，文件一个字节不动。画面是新的一个包 `model-editor/`，three 不打进来，由宿主从服务地址载好交给它。外框为它多三个口子，别的编辑器不给，和原来一样。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `model-editor/`（新增） | 三维编辑器，连同独立的试验页和走查（`trial/`，不进产物） |
| `editor-kit/src/chrome/{index,mount}.ts` | 看旧版本时的「和现在比」「回到这一版」可以不给，不给就不画；编辑器说得出底边那一条上面又摆了一条、顶到多高，提示话往上让 |
| `editor-kit/src/collab/version-chrome.ts` | 能不能比、能不能恢复由编辑器说 |
| `editor-kit/src/collab/CommentViews.tsx` | 留话卡片头上能多一行 |
| `protocol/src/link-target.ts` | 链接认得 `.glb`，点了在这里打开 |
| `runtime/src/capabilities.ts` | 能力表多一项 `parts`：一份三维模型的零件表、原件、three 和认件那几个函数（`PartsCapability`、`ModelCode`、`PartData`、`ModelData`） |
| `model-editor/src/{host,eye,main}.ts` | 这几个类型改从能力表取；左右留边、挡没挡的余量问 `view.mjs`（后台画图问的同一份） |
| `model-editor/src/{time,bars}.ts` | 段名的菜单开着时再点那一颗就收起 |
| `model-editor/src/remarks.ts` | 说不准是哪件时，卡片叫最后认得的名字，和工具说的一样 |
| `model-editor/src/latest.ts`（新增），`main.ts` | 换文件只认最后一次：新表一来前一次作废，载好载坏都再核一遍是不是表上这一份 |
| `model-editor/src/{host,remarks,main}.ts` | 正写着的草稿、挑中的那一件跟着换过的文件走，用模块跟批注的同一份 `follow`；挑中的认得准才接着挑着 |
| `model-editor/src/{host,remarks,main}.ts` | 记的那一刻段没了、短了：照 `momentAt` 停，提示和卡片上说一句；时间轴上的批注点也照它摆 |
| `model-editor/src/remarks.ts` | 说不准是哪件、改说整个模型时，记的那一段动画照样跟着认（`第N段` 的号换了文件不照着取） |
| `runtime/src/capabilities.ts` | `ModelPlace` 补上 `clip`、`time`：编辑器照批注记的那一刻摆时间轴上的点，类型里原来没有这两样 |
| `model-editor/src/main.ts` | 交给载入器之前照描述算解开以后多大（`lib/three-d/size.mjs`，手机、电脑各一组线），超了说一句，不解开 |
| `model-editor/src/{host,main,remarks}.ts`、`runtime/src/capabilities.ts` | `momentAt` 改收 `model` 那一份：记着 `第N段`、又是照别的一版说的，当那段没了，时间轴上的点、提示同样 |
| `runtime/src/capabilities.ts` | `ModelCode` 多 `places`、`size`，`view` 多 `momentAt`、`momentNote`，去掉 `parts.matchParts` |
| `runtime/src/capabilities.ts` | `parts` 能改了：多 `act`、`undo`、`redo`、`steps`、`readOnly`，`onChange` 带要说的话和助手刚改了哪几处（`ModelAction`、`ModelReceipt`） |
| `model-editor/src/{worn,desk,numbers,grips,moving}.ts`、`one.tsx`（新增），`{main,world,three,hands,bars,picked,parts-list,icons}.ts`、`styles.css` | 人自己动手：挪、转、改大小（手柄和「这一件」里填数）、换颜色、粗糙、金属、开关花纹；先画再交，松手一笔；撤销、重做说退了什么，按住看原来的 |
| `runtime/src/capabilities.ts` | `ModelCode.edit` 的类型补上 `itemsOf`、`setItem`、`unitsIn`、`slotsOf`、`shiftOf`（函数原来就在） |
| `model-editor/src/{world,numbers,main,moving}.ts`、`one.tsx` | 「这一件」的「高」写最低的那一点离地多高（照画面上的顶点量，填 0 落在地上），左右、前后仍写中心 |
| `model-editor/src/{bars,picked,main,world}.ts` | 换不了色的，选中条上照样有「颜色」，点了在原地说为什么；「多选」那一条上选到两件起有「挪」「颜色」；选几件也写另外几件用着同样的料 |
| `../../editor-kit/src/chrome/{index,mount}.ts`、`collab/{places,picks}.ts` | 「多选」那一条上的钮也可以点开一层（开在这一条上面，再点收起）：色块不再盖住这一条 |
| `../../editor-kit/src/chrome/mount.ts` | iPhone 上从底下升起的那一块里打字时，整块让到键盘上面，矮屏上同时收矮到头还在屏幕里（「这一件」里填位置、转动的几格原来整个在键盘后面） |

## 2027-01-01：旧批注的原话、新批注的署名

没记过原话的批注，引文就是原话：指着的字没了，卡片和工具一样写「原来说的是」；文档页面给它重新记位置时把原来那几个字记下，长引文只记了两头的，记锚照的那一版上的全文。新批注没发出去时署名就是「我」，和发出去的一样。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `TextTools.anchor` 多 `was`：原来那个锚指着的全文 |
| `markdown-editor/src/tracker.ts` | 每一处记着锚照的那一版上的全文，重新记锚时交出去 |
| `markdown-editor/src/{remarks,choices}.ts` | 气泡里不再另引一遍原话：没了的和别的一样，只有卡片头下面那一行 |
| `whiteboard-editor/src/collab/say-words.ts` | 发出前跟着换锚时一样交出原来的全文 |
| `whiteboard-core/src/comment-anchors.ts`、`whiteboard-editor/src/collab/comment-places.ts` | 一块空地交给读它的一方时，给的就是那块矩形本身，不取整（细的取整会变成一条线、一个点）；只写一份 `areaLocationFor`，模块那一侧用的也是它 |
| `editor-kit/src/collab/comments.ts` | 新批注默认署名「我」 |
| `{html-editor,image-editor}/src/remarks.ts` | 去掉各自盖成「我」的那一处 |

## 2026-12-31：点选没下好时的小卡

点一下认东西要先下一次 60 MB。没下过、正在下、没下下来各一张小卡，贴着点的那一处；下好了当场补上那一点。去拖了、点了别处的不补，正在下的缩到角上。叉掉、取消以后点一下还是放圆，只是底边多一颗 `下载点选`。Mac 上没下下来时能自己在浏览器里下好，把文件挑进来。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LayersCapability` 多 `pick`：下到哪一步了、开始、停、交一个文件 |
| `image-editor/src/pick-gate.ts` | 什么时候出哪一张，等着的那一点补不补；开着裁剪时角上那一条先收着 |
| `image-editor/src/pick-card.ts`（新增） | 几张小卡长什么样、摆在哪 |
| `image-editor/src/styles.css` | 小卡的样式 |

## 2026-12-31：点一下就圈上

「圈一块」点一下，圈上那一处是哪一样东西。先问点选下好没有：说过先不下的照旧当场放一个圆，底边多一颗 `下载点选`；没下好的先出小卡；下好了去认。没认出来、没做成分开说。

认出来的边，模型拿不准的地方先理顺再切（`plugin/lib/image/pick.mjs` 的 `evenUnsure`）：虚背景和主体交界处的毛刺少了，吊绳、椅腿这些细东西不动。

「加一块」「减一块」点一下，只动连着点的那一处的一片：比长边 1/200 还细的脖子不算连着，合完顺着接缝补平一条，别的格子一个字节不变。减要从几种大小里挑：盖住点的那一处、又不到手上 45% 的头一张。拖框加减照旧是整个框。

等着的时候动了线、按了别的、换了照片或裁法，那一下就作废。改着的圈跟着字走、一格不是一个点的，点先换到照片上问，拿回来逐格换到它的格子上。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/pick-gate.ts`（新增） | 点选下好没有、出哪张小卡，都只问这里 |
| `image-editor/src/pick.ts`（新增） | 点一下给出哪一圈：放圆、等小卡、去认；不用问就知道的当场说，等久了说一句 |
| `image-editor/src/pick-ask.ts`（新增） | 问模块；拿起「圈一块」先让它看一遍照片 |
| `image-editor/src/area-touch.ts`（新增） | 加、减点一下怎么合 |
| `image-editor/src/area-draft.ts` | 点一下问回来的是几张蒙版，一张张试；等着时变了就作废；`passed` 收整圈 |
| `image-editor/src/{area-work,area-back}.ts` | 蒙版在后台线程里解开、摆好、合进来；刚认出来的不再清碎点，模块清过了 |
| `image-editor/src/area-place.ts` | 平面上一点是原图哪一处；原图上一张蒙版摆在手上的格子哪儿 |
| `image-editor/src/area-hands.ts` | Esc 先收小卡，再收亮着的灯 |
| `image-editor/src/area-bar.ts`、`area-mend.ts` | 说过先不下的，没有圈时底边是 `拖出一个框`、`下载点选`、`取消`；改换的背景时没有 `反过来` |
| `image-editor/src/main.ts` | 接上面几样；从「请助手做」来圈的，认出来的先交上去再接回去 |
| `editor-kit/src/ask/image.ts` | 「突出」多 `抠出来`、`换个背景` |
| `runtime/src/capabilities.ts` | `made` 多一种 `pick` |

## 2026-12-31：带圈的小图，页面也认；小图画得很大也打得开

换背景＝照片上面铺一张小图，把主体那块挖空。页面上：占哪照整张，点中照露着的（盖到一半以上才算），所以点到人像是照片、点到背景才是背景；描的是整张的框；批注的图钉落在露着的地方。照片、调色层照旧。

小图画得比照片大时，给不了的那几档不去要，照给得了的最细一档要来，只把看得见的几块放大。拖角、拨大小照文档收得下的停，不再另写一个上限。

背景露出来的边，人自己也改得了：`改圈` 时背景先收起来、照片整张显着，手上拿的是照片露着的那一块，和改抠过的照片一个样；羽化也拨得到。圈着自己的小图不给。

手按着时，画得很大的小图不取新的一档；松手那一刻一定重排一遍，把没去要的要来，文档没变也一样。背景的蒙版拿不到时，取样只当它自己那一张框里说不准，不再因为圈是反过来的就整张都不给。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/sight.ts` | 「占哪」和「圈在哪」分成两个问法；多 `tied`、`mendable`、`shows`、`shown`；`reach` 认得有自己框的；`createSight` 多一个参数：按像素存的圈从哪拿 |
| `image-editor/src/{outline,selection,props,remarks}.ts(x)` | 有自己框的小图描框；圈钉在照片上的给 `改圈`；图钉让到露着的地方 |
| `image-editor/src/pieces.ts` | 换算到给得了的一档再要；只放大眼前的几块；大的几档只留一档，手拖着时不取新的 |
| `image-editor/src/stage.ts` | 备料时说明眼前是哪一块；手拖着时备料用掉的时间算进这一帧；松手一律重排 |
| `image-editor/src/png.ts` | 多 `inflated`：解开的像素直接放进数组，不多占一份 |
| `image-editor/src/area-mend.ts` | 盖在照片上的小图：先收起来，手上那一圈和它自己的圈正好相反 |
| `image-editor/src/{knobs,hands}.ts` | 大小拨到多少为止，照文档的上限算；圈钉在照片上的小图多一根羽化 |
| `image-editor/src/thumbs.ts` | 图层名单里的小样，大图先隔着取再贴 |
| `runtime/src/capabilities.ts` | `doc` 多 `LIMITS`、`sizeAt` |

## 2026-12-31：抠过的 JPG，重开、重做以后照样有「另存」

「JPG 的外面是白的」原来记在页面里：重开没有，撤销时清掉、重做回不来。改成照图现在的样子给：画布是 JPEG、照片那一层带着圈就给；改着圈、看旧版本、只能看的时候照旧不给。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/{area-keep,status}.ts` | 去掉记着抠没抠过的那一个，`flat()` 现算 |

## 2026-12-31：改圈时撤回原样，画面就是原样

改圈时把大小调过去又撤回来，格子和拿起来时一样，却是另一个对象：画面照格子画，按 `完成` 因为内容没变、留着原来那一圈点，两边在歪着裁的图上差一级。画面改成和 `完成` 一样照内容认。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/area-mend.ts` | 手上的圈和拿起来时内容一样就照原来那一圈画 |

## 2026-12-31：蒙版说在路上就真去要

舞台先问有没有蒙版还在路上，有就一格都不画；蒙版却要等合成单子用到它才去取。拉正以后整个落在消失线另一头的一圈，单子跳过了它那一层，没人去要，画面就一直停着。现在答「在路上」的同时，还没要的当场要上。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/masks.ts` | `coming` 把缺的、没被回绝过的都要一遍 |

## 2026-12-31：取样只看取的那一块

整张里有一层少了阴影、高光，或一张蒙版拿不到，打字挑颜色从前就当哪儿都说不准，一律写深色。现在只有少着的碰得到要取的那一块（羽化化开的一圈也算）才不给；垫底是模糊的，透得出垫底的那几块照整张糊出来，少了哪儿都算碰到。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/stage.ts` | `look` 按取的那一块判断 |
| `image-editor/src/sight.ts` | `reach`：圈着的一层连羽化最多占到哪 |
| `image-editor/src/typing.ts` | 注释跟着改 |

## 2026-12-31：阴影、高光的底图一层一层看

一张底图要底下好几样（照片整张、字、小图、圈的蒙版），少一样都做不成。从前没画上的几层要的东西混在一起看，还有任何一样会来就不作声，取样也一直等。现在一层归一层：要的里头有一样确定拿不到就当场说，别的层照旧等。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/stage.ts` | 按层问做不做得成；底下带圈的层蒙版拿不到，也算做不成 |
| `image-editor/src/pieces.ts` | 照片缩 8 倍的几块里有一块取不到就算取不到，不管别的块还来不来 |
| `image-editor/src/masks.ts` | `lost` 能只问几层 |

## 2026-12-31：圈的蒙版只留眼前用着的

圈每改一回就换一份蒙版，旧的没人再要，从前一直攒到 128 MB 才开始扔。现在画完一帧就收一次，只留眼前这几份合成单子用着的；没有要算的那一帧不收。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LayersCode.scene` 多一个 `keepMasks` |
| `image-editor/src/stage.ts` | 一帧要算的都算完了，叫它一次 |

## 2026-12-31：连着点撤销，就一直是撤销

撤掉一步，底下常常整个换一条，手指底下就成了别的钮（`大一圈`、挪过来的 `重做`）。离上一下撤销、重做不到半秒、挪开不到 24 点的，落在外框里哪儿都还算点那一颗；现在没有那一颗、按不了，就当没点。别的钮不管，键盘、程序按的不管。「圈一块」里撤销、重做一直待在同一处、只留图标。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/again.ts`（新增） | 上面那条规矩 |
| `editor-kit/src/chrome/mount.ts`、`index.ts`、`README.md` | 接上它；`beside` 收 `[[]]`：那一排留着，现在没有钮 |
| `image-editor/src/area-bar.ts` | 没有圈时也留着那一排 |
| `image-editor/src/masks.ts` | 取不到的蒙版，没人用了就不接着取 |
| `image-editor/src/layers.ts` | iPhone 上「这一层」底下的撤销、重做带上编号 |

## 2026-12-31：小图也能只露一块

小图可以带圈，圈着照片或者圈着自己；字照旧不收。页面点图时问得出那一点露没露。这一笔只动类型。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `PictureLayer.area` 小图也收；`scene` 多 `showsAt`；`doc.circled` 多一个 `own`（圈是哪一层的），`doc.aim` 去掉第三个参数；`doc` 多 `sizeGiven`：小图的哪一档单给 |

## 2026-12-31：圈好的一块存得下、改得了、撤得回来

`只调这一块`、`抠出来`、`说一句` 接上手上的这一圈：没改过形状的框和圆照旧是一圈点，改过的编成一张蒙版交上去。撤了那一步，圈回到手上接着修。存下的圈能拿到手上再改（`改圈`），按完成才写一步；抠过的照片能 `回到整张`。批注说的是真的那一圈，不是它的外框。蒙版交上去了、写的那一步没收的（图快占满上限之类），账上还是旧样子：人没去做别的，这一圈就还在手上，拖小一点再按；已经选了别的层、拿起别的工具、手上又圈了一块、换了照片的不抢回来。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/area-store.ts`（新增） | 手上的一圈写成存得进文件的样子，要交的交上去 |
| `image-editor/src/area-keep.ts`（新增） | 圈好以后接着做的几颗；做了又撤，圈回到手上，照账上那一步的编号认。人在做别的、开着裁剪那一屏不放回来 |
| `image-editor/src/area-mend.ts`（新增） | 改圈：拿起来、完成、取消；别处也改了的先说一声 |
| `image-editor/src/rims.ts`（新增） | 存着的圈画成什么线，和手上的草稿同一份描法 |
| `image-editor/src/area-{draft,place,draw,hands,bar}.ts` | 现成的圈拿得到手上，跟着字、小图走的也行；账上的步子和圈的步子排在一起退 |
| `image-editor/src/{desk,hands}.ts` | 撤销先问手上的圈；圈多一种写法；交出去的每一步别处听得到 |
| `image-editor/src/{sight,outline,focus}.ts`、`remarks.ts`、`RemarksView.tsx` | 选中的、指着的、批注的圈都画真的那几条线，洞、反过来的都算 |
| `image-editor/src/{selection,props,knobs,status}.ts(x)`、`styles.css` | `改圈`、`回到整张`、`反过来`；抠过的 JPG 旁边给一颗另存成 PNG |
| `image-editor/src/{ask,main}.ts` | 「请助手做」圈一块的话跟着新圈法；接线 |
| `editor-kit/src/ask/image.ts` | 「请助手做」圈着一块时多一个词：只调背景 |
| `editor-kit/src/chrome/styles.ts` | iPhone 靠右那一条里蓝的「完成」四周留一圈白 |
| `runtime/src/capabilities.ts` | `PictureFollowed` 带上跟着谁 |

## 2026-12-31：外框多三个口子，给「做到一半」的那条用

正在做一件事时底下换成的那一条，怎么收尾由编辑器说，字还是外框写：给 `done` 是蓝的「完成」，给 `cancel` 是朴素字的「取消」，都给、都不给也行，「完成」永远最右。iPhone 上和撤销、重做同一排靠右能再放一条（`beside`），也能把收尾的两颗挪到这里。手在内容上拖着一样东西时叫 `motion.grab`，浮着的几条由外框让开。只给 `done` 的（文档、白板、网页、裁剪）和原来一样。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/{index,mount,place,styles}.ts` | 上面三样 |
| `editor-kit/src/chrome/{README.md,examples.ts}` | 说明和例子跟上 |
| `tune-editor/src/float.tsx` | 浮窗那份假外框补上 `motion.grab` |
| `runtime/src/capabilities.ts` | 撤销、重做说得出是账上哪一步：`steps()` 带 `id`，回执带 `step`、`undone.of` |
| `image-editor/src/{area-bar,area-hands,main}.ts`、`styles.css` | 圈一块换到这几个口子，自己藏「完成」、自己挪位置、自己调淡的几句样式拿掉 |

## 2026-12-31：按像素存的圈，页面画得出来

画面、图层的小图都照蒙版画；蒙版一张张取来，同一张只留一份。还在路上时那一层先不画，不拿外框顶着。把手上的一圈编成要存的那张 PNG 也在后台线程里。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/masks.ts`（新增） | 蒙版的取、留、丢。断网、在忙的一直接着取，只有明确说没有的才算取不到，记下为什么；人等着的最多等五秒 |
| `image-editor/src/area-png.ts`（新增） | 一张蒙版编成 8 位灰度 PNG，一行行喂；没有 `CompressionStream` 时存不压缩的 |
| `image-editor/src/area-{back,work,worker}.ts` | 后台线程多接一种活：编 PNG |
| `image-editor/src/png.ts` | 解灰度的 |
| `image-editor/src/{stage,thumbs,main}.ts` | 接上；小图里圈外面照蒙版压暗，反过来的压里面。怎么也取不到的，眼前这张真少了那一层才说一声，不算画全 |
| `runtime/src/capabilities.ts` | 图片算式的类型多几处：合成要的 `maskOf`、抠过的照片带 `mask`、`doc.shown`、`frame.KIT.times` |

## 2026-12-31：圈一块，按住边线拖着调（页面头一段）

「圈一块」整套换掉：点一下圈住那一处，拖是拖出一个框，按住边线拖着调，按在圈里整个挪；大一圈、小一圈、加一块、减一块、反过来。手上的圈是一张蒙版，格子照照片的大小定，从头到尾是同一种格子；每一下是一步，⌘Z 和底边的撤销都退它。算得久的在后台线程里。改过形状的圈这一段还存不进文件。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/area-{mask,edge,work}.ts`（新增） | 全是算式（格子怎么定问 `lib/image/area.mjs`）：一块蒙版；按住边线拖；大小、清碎点、加减、反过来 |
| `image-editor/src/{area-worker,area-back}.ts`、`worker.d.ts`（新增） | 后台线程（整个写在编辑器里，从 blob 地址起）；没起成时照样在页面里算 |
| `image-editor/src/area-{place,draft,hands,draw,bar}.ts`（新增） | 格子和眼前的照片怎么换算；手上这一圈和它的每一步；手势；线、压暗、放大镜；底边那条和圈旁边那条 |
| `image-editor/src/{hands,sight,outline,bottom,selection}.ts` | 去掉绕着画的那一套，交给上面这些 |
| `image-editor/src/desk.ts` | 手上拿的由一串点换成这一圈；撤销、重做先退它的一步 |
| `image-editor/src/{main.ts,styles.css}` | 接上；圈着的时候批注标记让开 |
| `editor-kit/src/chrome/mount.ts` | 没带动作的提示条不挡手 |
| `runtime/src/capabilities.ts` | 图片算式的类型多三处：`frame.through`、`frame.KIT.onPhoto`、`core.polygon` |

## 2026-12-31：圈的一块多一种写法，按像素存

圈的一块可以是一张蒙版，可以反过来，照片也可以只露一块。后台收、存、画都有了；页面上拖着调的那一半不在这一笔里。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `PictureArea` 分成两种，多 `invert`；`LayersCode` 多一份 `area`；`doc` 多 `ringOf`、`sameRing`、`circled`；`scene`、`basesOf` 多 `maskOf`（蒙版从哪拿），`PictureScene` 里照片的像素也可以带 `mask`，`PictureFollowed` 多 `by`；交大块内容时可以说明是蒙版（`as`） |
| `image-editor/src/sight.ts`、`thumbs.ts` | 圈的外框改问 `doc.ringOf`，两种都有 |

## 2026-12-31：圈的一块跟着谁走，只问一处

以前合成、回执、页面各判一遍「圈着照片还是跟着一层走」，现在都问 `lib/image/frame.mjs` 的 `followed`。画面不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LayersCode.frame` 多 `followed` 和 `through`，新的一种 `PictureFollowed` |
| `image-editor/src/sight.ts` | 圈的去和回、跟着哪一层、整圈在哪，改问 `followed` |

## 2026-12-31：调颜色多几样，页面这一半

路径相对 `packages/image-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `pieces.ts` | 阴影、高光的底图另要一份料：没裁的、缩 8 倍的照片整张，底下的字和小图各一份。只给认准的，没到就说没到；字和小图的这一份和画面用的分开放，画面不会拿它放大来垫 |
| `stage.ts` | 照底下几层合底图，各档共用。料没到先照这两样是 0 画，不算画全，到了补上；怎么也取不到、眼前这张又真的用得着的，说一声少了哪两样，一直不算画全。手按着时用按下那一刻的，松手重算。`show` 多收 `near`：人就要在哪一层上拨，料先要来 |
| `stage.ts` | 手按着时隔几点算，照「一个点要多久」乘这一帧真要算的点数估，不再照「一格要多久」：边上不满的格子算得快，又总是最后算，从前总是估低。一个点多久，照最近几帧一共多少毫秒、多少个点算：有的浏览器钟一毫秒才走一格，单看一格不准 |
| `main.ts` | 选中的是一层调色，就告诉画的那一头 |
| `desk.ts` | 试着的、模块收不收的，都先收成存着的写法（`plainAdjust`）。撤不掉时说得出是阴影还是绿色，不再笼统说「调色」 |
| `knobs.ts` | `partsOf`：一层有哪几组拨杆，Mac 和 iPhone 照同一份画。整张调色分成明暗、颜色、六种颜色、羽化四组；一种颜色的三个数一起写，拨回 0 就当没拨过 |
| `props.tsx` | 照那份单子画；多了六个色点（点、方向键都换得了，动过的有小点）。两头的字都在拨杆下面 |
| `styles.css` | iPhone 上「撤销」「重做」一直贴在那一栏底下，内容在上面滚：这一栏长了，不贴住就被推出屏幕 |
| `dials.ts` | 新的：拨到一半的几种下场。撤销先把这一下算一步再撤，换层、按别的钮、关掉这一栏算一步，Esc、系统收走手指、这一层没了都不要；余下的手势一律不算 |
| `changes.ts`、`panels.ts` | 面板采纳、退回了哪几处，用模块那一份分法：一种颜色、一圈各是一处 |
| `../../editor-kit/src/ask/image.ts` | 「请助手做」的「颜色」多一条「把天提蓝一点」 |

## 2026-12-31：调颜色新的几样，页面拿得到算法

阴影、高光、鲜艳度、按颜色调，画法和模块写回文件用的是同一份代码。这里只有类型。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LayersCode` 多两份：`base`（要不要底图、底图怎么合）、`items`（一份文档分成哪几项）；`doc` 多 `plainAdjust`；`scene` 多收 `bases`。`PictureScene` 的调色层多 `base`，另多 `lacks`：哪几层的底图没到。新的一种 `PictureBase` |

## 2026-12-31：图片裁剪，取块、取样和旧版比较改准

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/pieces.ts` | 「要哪几块」只有一张名单：裁剪时画面和小图要到同一格只取一次，后台不再整批拒掉；整块落在照片外的格子不取、不等，在平面上拿照片那一圈直接比 |
| `image-editor/src/stage.ts`、`crop-frame.ts` | 做底、取边上颜色的料连着「那时框在哪」一起带，模糊的底和边上的颜色随照片像素更新 |
| `image-editor/src/thumbs.ts` | 照片的小图等真要画的那几块到了才画 |
| `image-editor/src/selection.ts` | 换选下面那一层时，照点击那一刻的裁法换坐标 |
| `image-editor/src/sight.ts` | 特别长的图，远处也点得中照片；点记不下来的，只选中、不记位置 |
| `image-editor/src/main.ts` | 没有底图时，裁剪那一屏该离场的照样离场 |
| `image-editor/src/crop.ts` | 没收下的改动说一声，锁着的比例、用途、拿着的四个角都不动：锁着什么和框一起换（`together`、`loose`）；拉正以后的整张照共用的 `spelled` 补全，不再自己拼 |
| `image-editor/src/changes.ts`、`panels.ts` | 没有裁剪当什么、怎么分项，照模块的 `blankOf`，这边不另写一份（`changesOf`） |
| `runtime/src/capabilities.ts` | `LayersCode` 多 `doc.blankOf`、`frame.spelled` 的类型 |
| `image-editor/src/old-version.ts`、`editor-kit/src/collab/version-viewer.ts`、`version-chrome.ts` | 看旧版本和现在比时，裁剪不一样写在底边「哪一版」后面，不再另闪一句 |
| `editor-kit/src/chrome/index.ts`、`place.ts`、`mount.ts` | `Review` 多 `note`：跟在「哪一版」后面的一小句单独交，地方窄了只收短「哪一版」；`reviewLabels` 顶替 `shorterLabels`、`stackedLabels` |

## 2026-12-31：图片裁剪，手上的一下只有一份

路径相对 `packages/image-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `drag.ts` | 新增：手上的一下。`createDrag` 管按住横着拖的（尺子、数字前面的名字），`createHold` 管按着一根拨杆的（圆角） |
| `desk.ts` | 多 `grab`、`letGo`、`holding`：手上的一下同时只有一份，撤销、换图、换文档、离开、别的手按下都先收掉它，后面的挪动、松开不再写；抓的那一层被别处删了，这一下就没了；系统取消和按 Esc 是不要这一下。`same` 按内容比，键写的先后不算 |
| `hands.ts`、`crop-hands.ts`、`ruler.ts`、`task.tsx`、`CropPanel.tsx`、`crop-bar.ts` | 画布从 `desk.grab`，框、尺子、数字、圆角从 `crop.grab` 拿那一下；拖画面的不改东西，不抓，收尾只清自己的。「自己填」的两格不给拖；没填过大小、只是加边加出上限时也说一句，那时没有「照框里的」 |
| `crop.ts` | 自动摆平的请求有身份：离开、换图、动过框、开了别的工具就取消，手按着时答复先留着；框收不成回 `undefined`，不再当成整张；拉正、不拉正只写框；看原来的那一会儿改数，先回到裁着的再算；多 `ring()`，四个角理顺的那一圈只在这里理；人填的成品大小照收住以后的存，说是哪一条 |
| `crop-screen.ts` | 尺子接上 `crop.grab`；按住看原来的只认按下的那根指针 |
| `crop-math.ts` | `kept()` 收不成回 `undefined`；多 `under()`，平面上的一点换回照片 |
| `crop-frame.ts` | 拉四个角时圈、放大镜照 `ring()` 画，三分线用 `under()`，不再另写一遍透视换算 |

## 2026-12-30：「请助手做」多一行裁剪

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/ask/image.ts` | 整张图、原图多一行「裁剪」，排头一个：摆平、裁紧一点、裁几个给我挑 |

## 2026-12-30：自动摆平，页面问得到

路径相对 `packages/`。只有类型，页面还没用上。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `MadeAsk` 多一种 `level`，`MadeAnswer` 多它的回答，样子写在新的 `PictureLevel` |

## 2026-12-30：框里露着多少照片、怎么收到不露空，页面拿得到

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LayersCode` 的 `frame` 多七样：`outlineOf`、`visibleOf`（照片露着的那一块）、`enough`、`bareOf`、`insideOf`、`tilted`、`flatOf`；`overlapOf` 量的改成框里露着的照片；另多 `frameProblem`，框收不收只问它。`doc` 多 `framed` |

## 2026-12-30：裁剪是人的一个动作，采纳过的照六项退

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LayerAction` 多一种 `frame`（一键一项，`null` 是去掉），`set` 可以带 `offset`，加到那一刻的位置上 |
| `image-editor/src/changes.ts` | 采纳过的裁剪按六项记、按六项退，`box` 连四个点是一整项，和模块按步撤销的分法一样；没有这份和一项都没有算一回事 |

## 2026-12-30：图片页面拿得到裁过的画法

照裁过的样子排、垫底、切圆角、取照片，和模块写回文件用的是同一份代码。这里只有类型。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LayersCode`：`core` 多 `finish`、`soft`，`scene` 多几样入参和 `shotAt`，新的一份 `warp`；`MadeAsk`、`MadeAnswer`：切块可以带 `box`、`pose`，字的回答多 `size`，多一样 `color`，`n` 到 512；`PictureScene` 多 `end` 和画一张白纸的 `color` |

## 2026-12-30：图片页面拿得到裁剪的几何

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `PictureFrame`、`PicturePlane` 两种新的；`PictureDocs` 里可以有 `frame`；`LayersCode` 多一份 `frame` |

## 2026-12-30：图片的合成分成三份代码，圈的蒙版画到哪一块才算哪一块

排出一叠层来的那一段从 `doc` 里搬出来，单独一份 `scene`：`doc` 只管文档。圈的蒙版原来一圈一整张，圈多了大图存不回去；现在按块要。画出来的一个字节不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LayersCode` 从 `{ doc, core }` 变成 `{ doc, core, scene }` |
| `image-editor/src/{stage,thumbs}.ts` | 排层改问 `scene` 要 |
| `runtime/src/capabilities.ts`、`image-editor/src/stage.ts` | `core.ready`：一格要的蒙版先备好，不算进「画一格要多久」里，手按着时画得多粗和原来一样 |

## 2026-12-30：图片页面里，画布和屏幕之间只在一处换

「画布上的点在屏幕的哪」原来散在九个文件里各算各的，「让某一点居中」写了三遍。都改成问镜头。看着、用着没有变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/camera.ts` | 多三样：`toScreen`（一点在屏幕的哪）、`boxToScreen`（一块在屏幕的哪）、`center`（挪到让一点居中） |
| `image-editor/src/focus.ts`、`main.ts`、`outline.ts`、`place.ts`、`remarks.ts`、`RemarksView.tsx`、`selection.ts`、`stage.ts`、`typing.ts` | 位置都问镜头；`zoom` 只拿来换长短 |

## 2026-12-30：裁过的图上，点在哪、画在哪

文档里有 `frame`（裁剪、翻转、加边）的图，眼前那一张和原图是两套坐标。镜头只管眼前那一张和屏幕；眼前那一张和原图之间只在 `image-editor/src/sight.ts` 换，算法是 `lib/image/frame.mjs`。没有 `frame` 时两套一样，和原来一点不差。路径相对 `packages/image-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `sight.ts` | `plane` 眼前那一张；`box`、`ring`、`under` 改成眼前的，照片占的是露着的那一块，`boxOnPaper` 还是原图的；`toPlane`、`toOwn`、`toPaper` 换那一层自己的坐标，`anchor`、`atFor` 换字和小图的 `at`，`loop`、`loopOnPaper` 换圈，`cropped` 说在不在裁掉的地方。 |
| `camera.ts` | `toPaper` 改名 `fromScreen`：它回的是眼前那一张上的点。 |
| `hands.ts`、`selection.ts`、`desk.ts` | 拖一层、拉角每一下先换成要记的数，再照要记的数画，松手不跳；选中记的是那一层自己的坐标；圈的一块切到照片以内，不超过 200 点。裁剪撤不回去的说得出是哪几样。 |
| `typing.ts`、`fonts.ts`、`place.ts`、`knobs.ts` | 新加的字钉在照片的那一点上，打长了不跑；改完的字位置要补的，同一步带 `offset`；放图的正中钉在照片上。记不下是照片哪一点的地方说一句，不放。还没画好的字，页面自己量笔画。 |
| `remarks.ts`、`focus.ts`、`ask.ts`、`outline.ts` | 批注、圈、助手指着的，画的时候才换到眼前；落在裁掉的地方的，标记停右上角，说「在裁掉的地方」。看着哪儿、停在哪，都照原图报、照原图记。 |
| `stage.ts`、`main.ts` | 舞台照眼前那一张的大小铺，合成带上 `framed` 和字不缩时的大小；大小变了重新摆正。 |
| `layers.ts`、`old-version.ts`、`props.tsx`、`panels.ts`、`pieces.ts` | 图层那一行说「在裁掉的地方」；和现在比时裁剪不当图层，单独说一句；面板算法拿到的框还是原图的。 |

## 2026-12-30：裁过的图照成品画，裁剪能先试着

眼前那一张大小、照片取哪几块、垫什么底、角切多圆，全用模块写回文件的同一份代码（`scene.mjs`、`warp.mjs`、`core.mjs` 的 `finish`）。没有 `frame` 的图，要的块、画的步骤和原来一样。路径相对 `packages/image-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `pieces.ts` | 裁过、转过、拉正过的照片另切一套块，请求里带 `box`、`pose`；最粗的一档按眼前那一张多大往下翻，到缩 512 倍。另留一份没裁的小图（不超过 300 万点）：换了裁法、裁好的还没到，先拿它取一份最粗的顶着。垫底的颜色照图的色彩空间换好再给。 |
| `stage.ts` | 合成以后垫底、切圆角。照片的块照 `shotAt` 数，加出来的边不去要。换了裁法先把最粗一档一次画满，不空一下；顶着的换成取好的、垫底的换了，才重算那几格。不知道多大的字先去要，不然裁过的图上新加的字一直画不出来。 |
| `thumbs.ts` | 图层的小图照裁过的样子。 |
| `desk.ts`、`sight.ts` | 裁剪和图层的一项一样，能先试着、松手才记（`FRAME`）；`through` 是「把裁法换掉来看」的那一份，没变就还是同一份。 |
| `crop-math.ts` | 新增：裁剪那一屏的几何。整张照片摊在哪、框在屏幕上是正的那一块、拖角拖边收在哪、比例和拉直从原来那个框算。 |
| `old-version.ts` | 比新旧时裁剪单独说。 |

## 2026-12-30：图片的「裁剪」那一屏

从照片那条、底边的「裁剪」进去：眼前换成整张照片，框外压暗，出来才是成品。每一颗、每一拖松手都是一步，能撤。摆平、收框、露没露空只问 `lib/image/frame.mjs`，页面不另算。外框只多两个可选的开关，不给就和原来一样。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/{index,mount}.ts` | `PhoneMode` 多 `both`（Mac 也换成这一条）、`back`（左边那颗是「不做了」还是「返回」）；底边开出来的一层里按了一样，底中回的那句挪到这一层上面，不被它盖住 |
| `image-editor/src/crop.ts` | 新增：裁剪的状态，每一颗、拖一下把 `frame` 换成什么。换比例、拨尺子都从人想要的那个框算，来回拨不越收越小。 |
| `image-editor/src/crop-screen.ts` | 新增：进、出，收起图层和批注，接底边、右栏、「看原来的」 |
| `image-editor/src/{crop-hands,crop-frame,ruler}.ts` | 新增：框里拖框、框外拖画面、角和边；画变暗、框、参考线、放大镜、拉正的四个角、照着画的线；拨角度的尺子 |
| `image-editor/src/{CropPanel.tsx,crop-bar.ts,task.tsx}` | 新增：右栏和底边的内容；`task.tsx` 是一格一格的通用小件 |
| `image-editor/src/crop-math.ts` | 加「框伸出照片一截」和「四周是不是一片空白」两样 |
| `image-editor/src/{camera,stage,hands,layers,bottom,selection,main}.ts`、`styles.css` | 镜头能让开底边和右栏、能平着挪；舞台交回取空白用的小图；手势先问裁剪；入口和样式 |
| `image-editor/src/ask.ts` | 加 `want`：打开卡片、把一个词写进那句话，已经写着的不动。「请助手裁几个给我挑」和「请助手做」里那一颗写的是同一句 |

iPhone 和收起面板时，底边那一条的「更多」里「四边扩」下面有上、右、下、左四格，填哪个照哪个的意思（`crop.pad` 多收一个「是不是四边一起」，不看面板上那颗钉子）；「底色」最后有一颗「自己挑颜色」，挑着时边上跟着变，收起取色板或收起这一层算一步。最窄的手机上六颗加「完成」放不下，「底色」收进「更多」，点开还是它自己那一层。

## 2026-12-30：交到了、会话还没开始

升级 Coda 以前就开着、人还没再说过话的会话，收下批注以后不会自己开始。模块过一会儿看得出来，页面上原来仍写着「交给它了」、紫点一直亮着。现在小条照宿主说的那一句写，不带紫点。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `CommentDelivery.asleep`（可选）：会话收下了、还没开始，`text` 写着人要做什么 |
| `editor-kit/src/ask/strip.ts`、`strips.ts`、`StripsView.tsx` | 小条照它写，整句写出来，摆不下就换行。`StripFacts.wakes` 去掉：账上没写怎么交的，是以前的版本留的话，说「它下一轮会读到」 |

## 2026-12-30：说着几处的批注，卡片跟得到人点的那一处

一条批注说着几样、彼此离得很远时，从「全部批注」点进去，画面对准几样当中，常常一样也看不见、卡片也没有。文档里卡片开着时点另一处的小点会把卡片收掉；网页里点它是先收掉再在那一处重开，点贴着的那一处也重开、收不起来。现在开着时点贴着的那一处是收起，点别的一处是挪过去。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/collab/comments.ts`、`services/navigation.ts` | 从列表打开时几样一屏放得下照旧都放进画面，放不下去标记站着的那一样 |
| `whiteboard-editor/src/collab/board-places.ts`、`CommentPins.tsx` | 标记站着哪一样（`headBox`）挪出来，钉标记和打开时用同一个 |
| `markdown-editor/src/remarks.ts` | 开着的那条说着几处：点别处的小点或标记，卡片挪过去 |
| `html-editor/src/remarks.ts` | 同上 |
| `html-editor/src/page.ts`、`chrome/mount.ts` | 框里点一下标记，原来一律当成点在卡片旁边；开着的那条自己的标记、小点不算（`MarksSource.keeps`），点贴着的那一处这才收得起来 |
| `editor-kit/src/collab/CommentViews.tsx`、`PlaceLines.tsx` | 话写到一半点卡片里另一处那一行：白板上写话的卡片原来留在头一处，画面一走就看不见了；现在跟到那一行那一处。点行不再把焦点带走（三种格式），字接着打 |
| `editor-kit/src/collab/comments.ts`（`reveal` 多带一个 `thread`）、`html-editor/src/remarks.ts`、`markdown-editor/src/remarks.ts` | 两条批注头一处相同时，从列表打开第二条会照第一条的去：网页在全部批注里认头一处相同的第一条，文档靠开着的那条里有没有这个锚猜是不是点了一行。现在打开一条时带上是哪一条，只在这一条里找还在的第一处 |

## 2026-12-30：多选里笔的橡皮端擦不了；只存一处的不收几处

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/tools/eraser.ts` | 问 `canChangeBoard()`：多选里触控笔的橡皮端不再擦掉笔迹 |
| `runtime/src/capabilities.ts` | `CommentCreate.places` 写明：只能存一处的宿主要拒绝，不许只留第一处 |

## 2026-12-30：点小点开的卡片贴着那一处

一句话说着两样，头一样在画面上方很远时，点看得见的那颗小点，卡片不出来（卡片贴着出了屏的标记）。两样右上角重合时，第二处没有小点。和网页、文档一样：卡片贴着人点的那一处，收起为止不换。

路径相对 `packages/editor-kit/src/collab/`。

| 文件 | 改动 |
| --- | --- |
| `comments.ts` | 多记一样 `activeAt`：点开时点的是哪一处；`setActive(id)` 不给就清掉 |
| `CommentViews.tsx` | 从小点开的卡片贴着那一处（描得出边的贴边，没有就贴着小点）；点另一颗小点卡片挪过去，点标记挪回来，再点同一颗才收起。那一处的小点不画了就退回标记。整个在画面外的小点不画、点不到，从它开的卡片照样贴那一处 |
| `CommentViews.tsx`、`pins.ts`（`stickSpot`）、`whiteboard-editor/src/collab/CommentPins.tsx` | 卡片要贴的标记或小点出了画面、它站着的那样东西还露着（东西比画面大），就贴露着的那一块上离它最近的地方；整样出去了才跟着走掉。原来只认右上角那一点，卡片开着也看不见。编辑器给的从一个点换成那样东西的框（`spare` 改成 `markedBox`） |
| `CommentViews.tsx`、`PlaceLines.tsx` | 留下的那条点卡片里一行，卡片跟到那一处。原来只挪画面，卡片还贴着原处，出了屏就看不见 |
| `places.ts` | 标记站着的那一处只去掉一个，坐标一样的别处照样画小点 |

## 2026-12-30：手机上选着字，按钮在屏幕底下

手机上选了字，系统的菜单（拷贝、查询）贴着这段字出来，我们的条也贴着它，叠在一起。拖两头改长短时条会没：页面等不到松手、一头拖出了正文；没没的时候，位置和说的字也停在旧的。按下去那一刻系统可能先放掉选区，按钮就办成空的。

规矩：手指的设备上，系统选着的字，那一条一律在屏幕底下，内容和次序不变；还选着就一直在。编辑器只说「这是系统选的字」（`Selection.words`），放哪由外框定。Mac 不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/words.ts`（新增）、`editor-kit/package.json` | `watchWords`：还选着没有只看页面此刻的选区，听 `selectionchange`，选着时每 250 毫秒自己再看一眼，没选着就没有定时器。从按下外框的按钮起，说的那一段定住，到点完、取消为止；从那一条点开的层还开着时也一样；点按前把系统放掉的选区放回去。`watchPress` 是其中「正按着没有」那一半，网页单用 |
| `editor-kit/src/chrome/{index,mount}.ts` | `Selection.words`；底边多一种样子：选着字时换成那一条，字放下了原来的回来；键盘上有一排时，几颗说话的放进那一排最前面，最窄的手机放不下就先收紧、再让开撤销和重做，`完成` 一直看得到。不挪正文，不随滑动藏 |
| `markdown-editor/src/{document.tsx,preview,sheet,old-view,remarks}.ts`、`chrome/{bar,editor,tools}.ts` | 三处（预览、编辑、看旧版本）都从 `watchWords` 问选着哪一段；编辑时直接照页面的选区算，不等编辑器听到。手指选字时一头拖出正文的，算落在正文里的那一截。`pressed` 只管鼠标。一处一处加减时，手指一选着就有 `加上`、`去掉`，拖着不收，原来的 `caught` 并进来 |
| `whiteboard-editor/src/chrome/tools.ts` | 打字时选着几个字的，交 `words`；按着时不重画 |
| `markdown-editor/src/RemarksView.tsx`、`editor-kit/src/collab/CommentViews.tsx` | 一处一处加减时，页边的标记和小点让开，和白板一样：点不到，键盘也走不到。原来还露着，点了没反应。收起来共用 `asideStyle` 一份写法 |
| `html-editor/src/{remarks,skin}.ts` | 网页也一样：加减时标记还看得见，不接点按，点到的是它压着的那一样 |
| `html-editor/src/{desk,pointing,main}.ts`、`chrome/point.ts` | 照选着的几个字来的那一处记着 `system`，走到外面一圈也算；按着外框的按钮时，网页说字放掉了先攒着，这一下完了再算 |

## 2026-12-30：网页去掉一处以后马上再点原处，加得回来

外面已经去掉了，框里的圈还没撤，框里就替外面判成「点到了几号标记」，外面找不到这一号，点了没反应。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside.ts`、`inside-band.ts`、`inside-talk.ts` | 点在圈里照样说点到了哪一样（`pointed`），多带落在哪几圈里、先去掉的在前（`on`）。批注气泡那种标记照旧说 `mark` |
| `html-editor/src/{pointing,desk,page}.ts` | `onto`：带着 `on` 的挨个问还在不在手上，去掉头一个在的；都不在就当点了这一处 |
| `html-editor/src/remarks.ts` | 在不在手上只问 `picks`。只选中一处的圈，编号带着第几次指的，换了一处就认不到新的头上 |

## 2026-12-30：文档选着还没加上的字，和卡片贴着哪一处

手机上选好字、还没按「加上」时正文动了，会加到别的字上；一模一样的再选一次去不掉。卡片贴着的那处没了，和完整的标记去了两个地方；话发出去那一下，网页的卡片会换一处，文档的点过哪一行也会换回去。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/remarks.ts` | 选着还没加上的只存一份 `taken`（哪一段、停够了没有、选区没了算不算不要），原来三样各存各的，正文动了有一样没跟着挪。拖着选走 `toggle`；底下那一颗按会发生的事写 `加上`、`去掉`；按「说一句」「完成」时只加不减 |
| `markdown-editor/src/remarks.ts`、`document.tsx` | `caught` 回答按下那一刻手上选着字没有：蓝的被重画收走了，点别处也只是放下它 |
| `markdown-editor/src/remarks.ts`、`html-editor/src/remarks.ts` | 留下了的，贴着的那处没了就去还在的第一处（`headOf`，完整的标记也问它）；还写着的照旧挑眼前最后加上的。话留下那一下还贴着原来那处 |

## 2026-12-30：几处一起说，网页这边的三处

框出来只剩一处、走过「大一圈」以后，从它的字上拖却是框选；按 Esc 放下以后反而还是选字。加减时拖着框按 Esc 退出来，松手把刚框的几样选上了。页面底色上的空白点被当成整个网页，加不上。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside.ts`、`html-editor/src/remarks.ts` | 从哪拖是选字，只听外面交来的那一处（圈上带 `only`），框里不再自己记刚点过什么。开始、退出多选时，正按着的那一下作废，框收掉 |
| `html-editor/src/remarks.ts` | `isWhole`：底色上的一个点不算整个网页 |
| `editor-kit/src/chrome/mount.ts` | 底下那一条收紧了还放不下（320 宽、一处没选、带着「加上」），把左边那句叠成两行 |

## 2026-12-30：点到已经指着的一处，就是去掉它

选几处一起说：点到指着的一处里面（圈里的字、图、按钮）或它右上角的蓝勾，都是去掉那一处；原来网页里点到圈里的字是又加上一处，文档在手机上点蓝勾没反应。几圈叠着的先去最里头那一圈，手指也一样。指针旁边的减号和点下去问的是同一个函数。手机窄的时候，底下那一条先换短句、再收紧，蓝的那颗和「取消」不用滑就看得到。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside-band.ts` | `own` 说一个点落在指着的哪一处（先画着的蓝勾和空处的圆点，再从点中的那样往外找，说几个字的只认那几行；手指在空处点偏一点才放宽），代替 `dotAt`；`sign` 照它说加还是减。拖着选几个字也搬到这一段里，给手腾地方 |
| `editor-kit/src/frame/inside.ts` | 点下去先问 `own`，按编号报那一处。画着的几处换了，不等鼠标再动就重看一眼。同一处的圈只换样子时不拆了重画，不然下一帧量好以前点进去认不出是它。按着 ⇧ 点、拖的时候，选着的几个字等报完再放，原来先放掉就没加上 |
| `editor-kit/src/frame/inside-dom.ts` | 几个取方法的常量标上 `#__PURE__`，用不到的那一段打包时去得掉 |
| `editor-kit/src/frame/inside-pins.ts`、`html-editor/src/skin.ts` | 蓝勾摆在哪、多大只写一处，画和认都照它 |
| `html-editor/src/remarks.ts` | 没在加减时，贴着条的那一处、只选中一处的也交给框里认（不画），按着 ⇧ 点进里面也是去掉；剩一处就是平常选中一处的样子 |
| `markdown-editor/src/{remarks.ts,document.tsx,styles.css}` | `chosenAt` 先认画着的蓝勾（原来不认，手机上点它没反应），几处叠着时取最里头（最短）的一处，原来取后加上的；点完手没动，加减号当场跟着换 |
| `editor-kit/src/collab/picks.ts`、`editor-kit/src/chrome/{index,mount,styles}.ts` | 那一条多带一句短的（`已选 1 处`）；依次试长句、短句、短句加收紧间距，放得下就停 |

## 2026-12-30：白板多选时，点蓝勾就是去掉

多选时每样右上角那颗蓝勾，伸在外面的一半点了没反应，压着旁边那样的一半点下去加的是旁边那样。编在一组的几样，先去掉过一个以后，停在留下的那个上写着减号，点下去却把缺的加回来。指针旁边的加减号和点下去改成问同一个函数。

路径相对 `packages/whiteboard-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `tools/hit.ts` | `manyTargetAt` 说多选时这一点是哪一样、点下去是加上还是去掉：先认画着的蓝勾（看得见多大认多大），再认底下那样，手指在空处点偏一点才放宽；编在一组的整组都在才是去掉。勾的位置由 `checkPoint` 算 |
| `tools/hover.ts`、`tools/select.ts` | 加减号、点下去都问它 |
| `selection/SelectionOverlay.tsx` | 勾照 `checkPoint` 画，算箭头中点的两个小函数挪到 `tools/hit.ts` |

## 2026-12-30：几处一起说，手上是哪一列只由 `picks` 说了算

画布的手势、快捷键不再自己判断「现在加减的是哪一列」。加减停了，拖到一半的框当场作废；多选里按 ⌘K 就是按底下那一颗；已经没了的加不进去。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/comments.ts` | 认「说的是同一句」一处对一处：两处跟着文件并到了同一处的那份草稿，不会再被另外两处接着写。先后不同还是同一句。 |
| `editor-kit/src/collab/picks.ts` | 加一片、换一处时，已经没了的不算，也不占数；列里原来那处没了（几处全没了时留着的头一处），加上新的就让开。看得见的几行和存下的一直是同一份。 |
| `editor-kit/src/collab/picking.ts`、`react.ts` | 按底下那几颗的那一段拿出来叫 `pressPick`，快捷键也走它。 |
| `editor-kit/src/collab/places.ts`、`CommentViews.tsx` | `sparePoints`：别的几处各画一颗小点，标记站着的那一处不画，照位置认、不照先后。标记自己收到边上去了，还在眼前的几处照样有小点。 |
| `whiteboard-editor/src/collab/many.ts` | 不再加减的那一下，把画布上正拖着的框取消掉。原来按着拖时按 Esc、换工具、看旧版本，松手那一下会记到另一列上。 |
| `whiteboard-editor/src/collab/say.ts` | 多选里按 ⌘K 等于「说一句」「完成」，一样没选时什么也不做。原来写到一半再指一处时按它，会另开一张说整块白板的卡片。 |
| `whiteboard-editor/src/tools/select.ts` | 框作废、选中退回去时，拖着的时候被别人删了的不带回来。 |

## 2026-12-30：图片另存好的一份，没能打开时说清它已经建好了

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `LinksCapability.open` 多收一种去处 `{ kind: 'made', path }`：这一页刚写成的文件，不先问在不在，没能打开时要说清已经建好 |
| `image-editor/src/status.ts` | 「另存一份」存成以后走 `made`，不再当成点了一个链接 |

## 2026-12-30：图片页转到后台时放掉画布

一份文件一个标签以后，看另一份不再卸下这一页，它藏在后台还活着，几张大图各占一两百兆。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/stage.ts` | 新增 `rest()`：藏起来时画布、画好的格子都放掉，只备着最粗的一档，换了样的字和小图也先取来；露回来当场用它画，再取细的。藏着时量大小、换图都不会把画布撑回来 |
| `image-editor/src/pieces.ts` | 新增 `rest()`：原图只留最粗的一档，在路上的细的到了也不要。等着再试的那一趟到点时已经没有要的，就不再占着：原来放大看别处、断网再回来，那一档可能一直不来 |
| `image-editor/src/main.ts` | 听宿主的 `openartifacts:away`，藏着没有看 `<html data-ca-away>` |
| `image-editor/src/focus.ts` | 藏着时圈收掉，露回来重新画满一会儿才算人看过 |

## 2026-12-30：回答晚到的两处，等着它的都跟着换

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/panels.ts`、`tune.ts`、`main.ts` | 面板动的是哪几层是问来的：问到了叫一声，选中条上的「调整」、右上那一排都再看一遍，不等下一次重画 |
| `whiteboard-editor/src/chrome/file-list.tsx` | 换了词、新的还没搜到：摆着的几行先不接手，点、按 ↓ 都落不到上面，按回车照样等新的头一个 |

## 2026-12-30：送到了没记上的、收回的时候又有人说话的，都不当没有

交给助手，信送到了、送达状态没存下，「请助手做」却把那条批注收回去，再点一次就重发一封。撤回时等着模块回答，别处正好在那条上补了一句，整条删掉，那句也没了。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `sendToAgent` 的错误带 `noEcho` 或 `unsure` 的，都不能当没送到；`remove` 多一个可选的 `only`：只为收回那一句，条上有别的话就不删，报 `conflict` |
| `editor-kit/src/collab/comments.ts` | 送到了没记上的，那条批注留着、同一个编号还能再交，提示的标题就是宿主那句话；收回刚写的那一条带 `only`，没删成的重取一份清单 |
| `editor-kit/src/ask/strips.ts` | 撤回以后照现在的清单看：只有那一句才删；别处补过话的、没删成的，留着，打开它 |
| `editor-kit/src/ask/ask.ts` | 输入框交来的去掉了头尾的空白：和卡片里那句比的时候也去掉，交成了照样清空 |
| `editor-kit/src/face/life.ts` | 白板卡片上的照片取到了，就重新算「接着又没取到」：以后偶尔没取到一回，照样再取一次 |

## 2026-12-30：图片页说的、交的，照人看着的那一份

中间隔了一会儿的几件事，做完时照的不是开始时看着的那一份：图在外面换过还按旧坐标放图，拖图层时别处加了一层就落错地方，面板记着的是早一次的采纳，画面还没换就说看着的是新的一版。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/typing.ts` | 有的字删空了就是删掉这一层，打完和没打完就关了页面走同一步；没改过、新加的没写字，都不算一步 |
| `image-editor/src/place.ts` | 放图的框和它照着的底图一起记下、一起交；传着的时候图在外面换了，不放进新图，占位的小框收掉 |
| `runtime/src/capabilities.ts` | `LayerAction` 的 `add` 多一个可选的 `src`：照着哪张底图算的 |
| `image-editor/src/panels.ts` | 每一块面板只认最近一次采纳：手上的比清单里的旧，就当还不知道，再问；没打开过的面板也一样 |
| `image-editor/src/layers.ts` | 拖图层记的是落在哪一层上面，不是第几行；那一层没了就不放，说一句；自己没了当没拖 |
| `image-editor/src/pieces.ts` | 等着再试的那一趟到点时已经没有要取的，就不再占着；下回要当场去取 |
| `image-editor/src/stage.ts` | 答过「还没画完」的，画完了说一声（`drew`），只说一回 |
| `image-editor/src/focus.ts`、`main.ts` | 看着第几版，要那一版真的都画到屏幕上了才说：原图、改了的字和小图都算；看旧版本也一样；画完补报一回 |

## 2026-12-30：图片复验看到的三处

「不透明度」折成两行，用过「这一层」以后点「图层」看到的不是列表，点在字缝里选中的是照片。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/props.tsx` | 标签那一列放宽到 88 像素，「不透明度 100」一行放得下 |
| `image-editor/src/layers.ts` | `toggle()` 打开的总是图层列表；选中条上的「这一层」照旧直接到那一页 |
| `image-editor/src/sight.ts` | `under` 多认一种：没点到笔画、但落在字的框里（选中时描的那一块），排在真点到的后面、照片前面 |
| `image-editor/src/selection.ts` | 「上面是…／下面是…」照图层的先后说，不照 `under` 里排第几 |

## 2026-12-29：图片验收挑出来的几处

选中条压住选中的那一样，小东西的下角抓成上角，字上的标记压着字，手机上写字时说的那一处被卡片和键盘挡住。能在共用的地方改的改共用的。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/place.ts` | `placeClear` 把选中的那一样自己也算进要让开的，四边加把手那么宽：有不压它的地方就只在里面挑，它铺满了才照原来的摆。各编辑器的选中条、贴着它开的层都跟着 |
| `editor-kit/src/collab/version-viewer.ts` | 编辑器可以给第一版起名（`origin`），写在「谁」的位置；不给照旧 |
| `editor-kit/src/ask/strips.ts` | 从「请助手做」、「说一句」交出去做完的那条：小条还在由小条说，小条收了、重开以后标记照画，人关了才没有。原来一做完就不画，和别的批注不一样 |
| `image-editor/src/hands.ts` | 抓角取最近的那个；手机上挪一层、拉角，松手以后四角都叫回来 |
| `image-editor/src/knobs.ts` | 新增文件，从 `props.tsx` 搬出来的只算不画的那一半。「透明度」改叫「不透明度」；现在的颜色和哪一块看不出差别，就由它顶那一块 |
| `image-editor/src/props.tsx` | 两端的字排在拨杆底下 |
| `image-editor/src/{desk,selection,old-version}.ts` | 叫法跟着改；版本单子最底那条写「原图」 |
| `image-editor/src/{remarks.ts,RemarksView.tsx}` | 说的是字，标记挂在字右上角的外面；别的标记压着字就换一边；正改着的那几个字上的先藏起来 |
| `image-editor/src/ask.ts` | 卡片换了高矮、键盘上来下去，自己看着重新摆。键盘上来时照改字那样把画面挪上来，说的那一处露在卡片上面，不缩小；卡片收了放回去 |
| `image-editor/src/{typing,main}.ts` | 光标那一行不钻到左上、右上那两块底下 |

## 2026-12-29：圈一直画着满一会儿，才算画上了

人试着面板的效果，从名单里换走：面板先收，过一眨眼才真换走，这中间圈闪了一下，就算人看过了，那一份的小点也灭。改成一直画着满 250 毫秒才说。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/focus/pointed.ts` | 画上了由单独一个定时器数着说：收了、换了一处、位置又没了，从头数；画面一直在动不耽误数 |
| `runtime/src/capabilities.ts` | `drew` 的说明跟着改 |

## 2026-12-29：指着的那一处画上了，由画那一圈的说

宿主原来凭「取到了、页面露着、没说圈不出来」就当人看过了。网页的位置要等框里回话，这中间圈还没画，换走了那一份的小点也灭。改成画那一圈的一份（各编辑器共用的 `createPointed`）说一声画上了、收了，宿主只听它。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `FocusCapability` 多一个可选的 `drew`：画面上现在画着的是哪一处，收了是 `null` |
| `editor-kit/src/focus/pointed.ts` | 摆完一遍说一次，收掉说没有；编辑器可以给 `ready`，位置还没问回来的先不说 |
| `html-editor/src/focus.ts` | 给 `ready`：要问的每一处框里都回了话（回 `null` 也算）、画面上不是还没收回来的效果。问的编号带上第几回，换了一处指时，晚到的上一回的回话不再当成这一处的 |
| `image-editor/src/{focus,main}.ts` | 给 `ready`：图画出来过，指着的层里没有像素还没到、圈不出来的。`blank` 只留「图还没画出来」，它说的是人眼前空着；原来借它说的「指着的那一层还没画出来」不说了：那只管这一处，助手接着指别的层会被当成也看不见 |

## 2026-12-29：停在哪只有宿主那一份

同一页里换走再回来，文档先听自己在这一页里记着的，白板先听这个标签记着的镜头。于是从名单里去掉、再打开的，也回到老地方，整页重来以后却在开头。改成只听宿主的：去掉了的宿主就不说，两种时候一样。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/{whereabouts,document,main}.ts(x)` | 去掉这一页里的那份（`createWhereabouts`、`depart`、`arrive`、`leaving`），只留写给宿主的 `stayOf` 和摆回去的 `comeBack` |
| `markdown-editor/src/sheet.ts` | 编辑里按行号滚过去（点链接到第几行、切回编辑）也核对一次，和按位置摆的一样。刚打开就滚的，顶上的留白还没量过，按 0 算，那一行滚到了左上那一块底下；原来同一页里再打开时，旧位置先摆的那一下正好把它量过了 |
| `whiteboard-editor/src/services/{stay,boot}.ts` | 从哪看起收进 `startFirstView`：宿主有 `focus.stayed` 的只听它，没说就是打开时的样子；没有这一样的宿主、点着某个元素进来的，照旧用这个标签记着的镜头 |
| `html-editor/src/stay.ts` | 重来以后还没摆稳，人就回到现在、去看别的版本，也算人自己动了：不再替他摆，从这里起照眼前的说。原来一直当还没摆好，停在哪再也不说，下次重来又回到旧的那一版 |

## 2026-12-29：调整面板里也分开没听到回音和没送到

叫了助手、没听到回音的，它可能已经收到了。面板里的两句原来都当没送到说，改成照宿主的记号分。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts`、`editor-kit/src/tune/{dock,body}.ts`、`editor-kit/src/collab/TuneBlock.tsx` | 请助手重做：`askRedo` 带着 `noEcho` 失败的写「没听到回音，可以再点一次」。还没有面板时那句话没交成，写它是哪一种（同批注底下那一行）；前一次交到了、后来那次没交成的也照它写、能再发；别的页面正在交的写「正在发…」 |
| `{html-editor,markdown-editor}/src/tune.tsx`、`{tune-editor,image-editor}/src/tune.ts`、`whiteboard-editor/src/chrome/tune.tsx` | 把每条批注的送达结果交给面板 |

## 2026-12-29：几条一起没听到回音的，说清单挑一条会怎样

几条一封没听到回音，几条一起再交还是原来那封，单挑一条再试就是另一封，聊天里可能多出一条。提示里原来一概写「不会多出一条」。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/comments.ts` | `splitNotice`：没听到回音的不止一条时，写「几条一起再交一次不会多出一条，单挑一条再试可能会」；一条的照旧 |

## 2026-12-29：点一下链接卡只是选中它

链接卡整张脸都是链接，点一下过 250 毫秒就打开，想选中它、挪它都会被带走。改成和板上别的东西一样：点一下只是选中。打开走卡右边的箭头、双击、回车、选中条上的「打开」，⌘ 点照旧当场打开。指着本板一处的、指着网页的、手指点的、不能改的板，都是这一条。打不开的地址点一下照旧说明。字里的链接、图片角上的箭头不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/services/link-card.ts` | `clickBoardLink`：点在链接卡上、又不是箭头、也没按 ⌘，就到选中为止 |
| `whiteboard-editor/src/elements/elements.css` | 链接卡上只有箭头是手指形状；触屏上箭头点得到的范围放大到卡的那一头（看着不变） |
| `whiteboard-editor/src/{tools/select.ts,elements/PassiveLink.tsx}` | 只改开头的说明 |

## 2026-12-29：图片也能同时开着几份

换到别的文件再回来、页面被丢掉重来，图片还是那个位置、那么大，看着旧版本的还是那一版；只是整张放着的不算停在哪。换走时把画布、解好的像素、加给页面的字体都放掉，来回换几张大图不越攒越多。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/camera.ts` | `stays()`、`put()`：停在哪说的是内容那一块正中对着画布上的哪一点，和浮着的东西压住多少无关；停回去以后外框再摆、窗口再变都照它重摆，人动了画面才放开。 |
| `image-editor/src/{focus,main,old-version}.ts` | 停在哪交给宿主记着（`focus.watch` 的第二个函数），再打开时用 `focus.stayed()`；旧版本先读出来再算到了，读不出来就留在现在。 |
| `image-editor/src/{focus,main,stage}.ts` | 图还没画出来（画布大小先知道，像素后到）、指着的那一层还没画出来时照实报：助手指着的那一处不算人看过了，画出来再报一次。 |
| `image-editor/src/desk.ts` | 撤销还在路上就按重做、重做还在路上就按撤销，都接着交，不再丢掉那一下。 |
| `image-editor/src/layers.ts` | `turned()`：人关掉了、打开了「图层」那一块，跟着停在哪一起记，再打开照上次。 |
| `image-editor/src/{stage,pieces,thumbs,fonts}.ts` | 停下时画布缩成零、像素当场放手、加的字体拿掉。 |
| `editor-kit/src/collab/comments.ts` | `hand`（只有「请助手做」用它）：那条批注的编号用底里那句话自己的，回来原样再交还是那一条；人已经换走时，没交成也不收回那条批注。 |
| `editor-kit/src/ask/ask.ts` | `stop()`：已经记成批注、还在等回音的那句从底里清掉，不会既在批注里又留在卡片里。 |

## 2026-12-29：「请助手做」跟上「当场开始」

从卡片交出去，和批注气泡里交走同一条路、说同样的话：等着时写「正在交给它…」；没听到回音的那条留着，写明再试一次不会多出一条；会话归档了收回来，写明换一个。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/comments.ts` | `hand`：没听到回音的（`noEcho`）和说不准的一样，那条不收回；正在交的标记改成一条一个（`send:<线程>`）。 |
| `editor-kit/src/collab/CommentViews.tsx`、`collab/cds/comment-composer.tsx` | `card.handing`：正在交时，「发给 …」那一格写「正在交给它…」、不摆「先记下」，字换了读屏会念。 |
| `editor-kit/src/ask/{strip,strips}.ts` | 小条：账还没到手时照 `agent.how` 说；最近一次没交成（`missed`）就让开，由那条的气泡说。 |
| `editor-kit/src/ask/AskCard.tsx` | 把正在交告诉输入框。 |

## 2026-12-29：图片编辑器，等来的结果不打断人，手上的东西不丢

等网络的事（放的图传完、撤回收到回答）到的时候，人正打着字、拖着、拨着，就不收框、不换选中、不开卡片；看着旧版本时先留着，回到现在再加。正打着的字、正拨着的随时留着底，页面没了下次打开补上。正改着的那一层被别处删了，框不收，打的字另放一层。交给助手、还没有回音时换了选中，话先不搬，有了结果再跟过去，没交成的原因跟着话走。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/desk.ts` | `arrive`、`offer`：等来的结果只走这两个口子；`busy` 说人手上忙不忙；手上还没算一步的随时交得出来（宿主拿去留底）；做不了的说一句为什么。 |
| `image-editor/src/{typing,place,hands,ask,main}.ts` | 接上面那几样；层没了接着打；宿主说「这就要走了」（window 事件 `openartifacts:finish`）时把手上的算完。 |
| `image-editor/src/{stage,pieces}.ts` | 这一档的原图还在路上时不算画好了：改完字收框时不闪回旧的字。 |
| `editor-kit/src/ask/ask.ts` | 正在交的时候不搬话、不去圈；没交成的原因跟着话换地方；`calm` 说能不能换选中、开卡片。 |
| `editor-kit/src/ask/strips.ts` | 撤回的回答到了，人正忙就不打开那条批注。 |
| `runtime/src/capabilities.ts` | `LayersCapability` 多 `inHand`：手上还没算一步的由宿主随时来取。 |
| `whiteboard-editor/src/chrome/bottom.ts` | 只改注释：＋ 最上一排是六颗。 |

## 2026-12-28：开着的几份列在名字那一层，没在眼前的有要看的就亮个点

一页里可以开着几份，来回换。哪几份、哪份该亮点都是宿主说的，这里只画；只开着一份时不列。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/{index,mount,styles,icons}.ts` | `FileFacts` 多三样可选的：`opened`、`off`、`news`。名字那一层最上面列「开着的几份」，每行右边一颗 ×；名字旁、收起时的细条上亮小点。层里滚到一半时重画，不再跳回顶上。点一份时把编号一起交给宿主的 `open`：同一个名字可能已经是另一份。 |
| `editor-kit/src/collab/{comments,talk}.ts`、`runtime/src/capabilities.ts` | 批注没记上、没交成而编辑器已经换到另一份上了：编辑器不说，由宿主带上是哪一份的说。送达结果多一个可选的 `handing`：正在交（别的页面、换走以前点的也算），那一行写「正在交给它…」。 |
| `editor-kit/src/focus/pointed.ts`、`runtime/src/capabilities.ts` | 助手指着的那份没在眼前、人看见点才换过来的（`focus.brought`）：头一次画出来时看不见就带他过去。别的时候照旧不挪画面。 |

## 2026-12-28：页面重来、换走再换回来，停在原来那里

编辑器多交一样「停在哪、怎么看」：文档是第几行、预览还是编辑，白板是画面正中那一点和缩放，网页是画面正中那一列里最矮的一样，都带上正看着的旧版本。宿主按画面记着、不认识内容，打开时还回来。都不写像素：屏幕可能换了大小。点着某一处进来的不还，听那一处的。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `focus.watch` 多一个可选的 `stay`，多一个可选的 `stayed()`；`PageTools` 多 `mark`：第几个元素的锚。 |
| `markdown-editor/src/{whereabouts,document,pointing,old-view}.ts(x)` | 眼前头一行有字的写成几成屏高记着；上次是预览还是编辑、看着哪一版照旧。 |
| `markdown-editor/src/sheet.ts` | 编辑里滚到某一处以后核对一次：上面的标题离开眼前就不按大字量了，整个矮一截，编辑器不会补，每重来一次往上漂 10 像素。差了再滚一次。 |
| `whiteboard-editor/src/services/stay.ts`（新增）、`services/{boot,opening-view}.ts`、`collab/focus.ts` | 先听宿主记着的，再听这个标签自己记的镜头（同一页里几个画面共用那一格）；还是打开时那一眼的不算停在哪。位置和缩放存到小数后八位：换走再回来，画出来的变换一字不差。 |
| `html-editor/src/stay.ts`（新增）、`{main,focus,page}.ts` | 跑起来以后摆回去，三秒里一直试到稳，人一动手就不管了。 |
| `editor-kit/src/frame/{inside,inside-talk}.ts` | `seen` 带上拿来认位置的那一样 `first`；`reveal` 给了 `y` 就摆到原来站着的地方。转滚轮、按键多说一句 `rolled`：往上滚的、滚不动的，外面也知道人动了手。 |

## 2026-12-28：人自己放一份文件上白板

底边多一颗「文件」，层里上面一行搜名字，下面是「最近改过的」最多六个，打了字换成搜到的（最多二十个，回车放第一个）；点一个放到眼前的空处，选中、能撤销。照片放下直接是看得见画面的大卡，文档、白板、网页是小卡。每一行、小卡和大卡的图标跟着文件的格式走，和首页同一套。大卡比屏幕宽时（手机上），画面缩小到整张看得见，卡的大小不变。iPhone 的 ＋ 里同一颗。很窄时它第一个收进「形状」；看旧版本、只能看的白板没有它。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/chrome/file-list.tsx`、`lib/file-href.ts`、`ui/FormatIcon.tsx` | 新增：那一层的清单；从白板所在的文件夹指到文件的链接写法；格式图标。 |
| `whiteboard-editor/src/chrome/{act,bottom,draws,facts}.ts` | 底边和 ＋ 里的「文件」，点了放卡。 |
| `whiteboard-editor/src/elements/{CardViews,FileCard}.tsx`、`services/file-card.ts`、`export/{paint,board-face}.ts` | 指着工作目录里一份文件的卡，图标跟着它的格式；白板卡里画出的板同样。 |
| `whiteboard-editor/src/services/link-size.ts` | 大卡的大小给放卡用。 |
| `whiteboard-editor/src/services/navigation.ts` | 放下的那一样比屏幕大时缩小到整个看得见。 |
| `runtime/src/capabilities.ts` | `FacesCapability` 多一个 `icon(path)`，由宿主给。 |
| `editor-kit/src/chrome/{icons,mount,styles}.ts` | 多一个文件图标；左上「最近改过的」仍只摆三个，每一行前面是格式图标；＋ 里一排摆得下六颗。打字时弹出的键盘不盖住开着的那一层。 |
| `editor-kit/src/chrome/index.ts` | `FileRow`（`icon`、`big`）；`FileFacts` 多两样由宿主给的：`handy`（开着的别的几份，接着最近改过的：左上「最近改过的」不列开着的，放上白板时照样要挑得到）、按名字找文件的口子 `search`。 |

## 2026-12-28：白板上看得到照片

指着图片文件的小卡拉大以后，里面就是那张照片：整张放得下，不裁不拉，四周是白板的底色。双击进图片编辑器。画的小样由模块照磁盘上的文件出（`plugin/lib/formats/image.mjs`），页面只放一张图。

| 文件 | 改动 |
| --- | --- |
| `packages/editor-kit/src/face/desk.ts` | 交像素的同一份按看着的最大那张要；画面放大、卡拉大，停稳 300 毫秒换一张大的，不往小换；地址取不到的不带手上那一版再要一次。 |
| `packages/editor-kit/src/face/life.ts` | 交像素的那一张：图解开了才换上去，旧的留到那时，不闪白；取两回都不成只写文件名。 |
| `packages/editor-kit/src/face/index.ts` | `loadPicture`：取一张图并摆成整张放得下的样子。 |
| `packages/whiteboard-editor/src/elements/FileCard.tsx` | 按卡片在屏幕上的大小要图，跨到另一档才重画；接上 `loadPicture`。 |

## 2026-12-28：交给助手，照实写它什么时候开始

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts`、`editor-kit/src/{agent.ts,collab/comments.ts,collab/talk.ts}`、`whiteboard-editor/src/collab/{ideas.ts,CommentPins.tsx}` | 交给助手以后写什么照这一次的结果：`CommentAgentState` 多一个可选的 `how`，当场叫到了写「交给它了」，只留了话写「它下一轮会读到」；没说的才看 `wakesIdle`。没有线程的请求一律是它下一轮读到。 |
| `editor-kit/src/collab/{comments.ts,CommentViews.tsx}` | 当场叫到、那条的气泡又开着时，不再弹提示：气泡那一行已经写着「交给它了」。那一行标成 `role="status"`，先空着进来、下一帧再有字，读屏才念；没叫到的、几条一起交的照旧弹。 |
| `editor-kit/src/collab/{talk.ts,comments.ts,CommentViews.tsx}` | 等着的时候写「正在交给它…」，不摆一颗灰的按钮：`writing` 里的 `send` 改成一条一个（`send:<线程>`），只有正在交的那一条这样写，别的照样能点。没交成的提示：宿主的错带 `noEcho` 时标题写「没听到回音」，别的仍是「没有交给…」。 |
| `runtime/src/capabilities.ts`、`editor-kit/src/collab/comments.ts` | 「全部发给助手」有没成的：`undelivered` 的每一条多一个可选的 `noEcho`（叫了、没听到回音）。提示把没听到回音的和真没送到的分开数，标题各写各的。 |
| `editor-kit/src/collab/{CommentViews,TuneBlock}.tsx`、`tune/body.ts` | 现成答法底下那句、面板请重做和还没有面板时那一句，同样照当场叫不叫得到来写。 |

## 2026-12-28：文档的预览直接画出 Mermaid 图

正文里写成 ```` ```mermaid ```` 的几段，预览里画成图；点图上的一格等于选中它在源码里的那几个字，能对着它写批注。写错了留着源码，说第几行哪里不对。

白板的文档大卡里也画，只看：等人停手、卡片自己都画完了才画，画不出来的照旧是源码。防卡死的账和整页打开的共用，认每张图自己的指纹。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/paper/figures.ts` | 新增：正文里的图：哪几段是、画好了换上、记着上一张、点一格、描一圈。源码换成图时，点中的、找字停着的、引着的那一格横着露出来，还在原来那个高度。 |
| `editor-kit/src/paper/rounds.ts` | 新增：一轮一轮地画，先后、等人停手、画之前记一笔（用 `frame/start.ts` 的起跑）；有卡过的就一张一张分开问。 |
| `editor-kit/src/paper/{drawers,shelf}.ts` | 新增：一种画法要给什么（只有类型）；画好的放在哪、按什么认。 |
| `editor-kit/src/face/figures.ts` | 新增：白板的文档大卡里的图。先缩到字 6 像素，再放不下露着头一格。 |
| `editor-kit/src/face/ledger.ts` | 新增：`joinStarts` 让图和网页卡片排同一个起跑的队。 |
| `editor-kit/src/face/{index,markdown,pace}.ts` | 有图的才载入上面那份；截在图中间的那一段照旧是源码；`calm()` 说卡片画完多久了。 |
| `whiteboard-editor/src/services/file-card.ts`、`canvas/{surface.ts,BoardSurface.tsx}` | 镜头在动、手按着、卡片没画完时算忙着；`boardPressed` 说手按着没有。 |
| `editor-kit/src/paper/mermaid/{index,scan,cells,say}.ts` | 新增：载入 Mermaid、画前画后各拦一道；源码里每一格是哪几个字；和画出来的对上；写错了说哪一行。 |
| `editor-kit/src/paper/index.ts`、`content.css` | 块多一个 `fence`：围栏的语言、内容、里面第几个字在文档的哪里；会画成图的外面包一层。图和描边的样子。 |
| `editor-kit/package.json` | 导出 `./paper/figures`。 |
| `markdown-editor/src/{preview,document,old-view,effect,tune,tuning,preview-marks,main}.ts(x)` | 预览、旧版本、看效果都画图；点一格新开批注、找字、滚到哪、复制都认图上的格子；源码还露着时搜到的、选中的字，图换上以后圈在格子上；接上视图的 `starts` 能力。 |
| `editor-kit/src/chrome/{facts,mount}.ts`、`markdown-editor/src/{effect,old-view}.ts` | 「点下去自己有事做的」抽成一份名单 `PRESSABLE`：看效果时点「上次没画完」那颗钮不再退回原文，看旧版本时点它不算选中这一段。 |
| `markdown-editor/src/document.tsx`、`chrome/{editor,tools}.ts` | 「复制」写完剪贴板才说话，成、不成都只说一句；选中的字也先走视图桥。 |
| `editor-kit/src/clipboard.ts` | `copyWithCommand` 复制完把选着的字放回原处（原来只放回焦点）。 |

## 2026-12-29：文档卡和整篇文档认同一份标题

白板上的文档卡和打开的整篇，原来各认各的标题：数字开头加下划线、两行合成的、HTML 写的，`#…` 指到的不是同一处。现在只有一份规则。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/paper/headings.ts` | 新增：`headingsOf` 说每个标题在第几行、几级、叫什么、在不在最外层，`placeOf` 说 `#…` 指哪一处、这一节到哪为止（至少有标题自己那一行）。HTML 标签照浏览器分属性的规矩读一遍，里面的 `&…` 也照 HTML 的规矩解（markdown-it 本来就带着的 `entities`），没写分号的一样认。只认块，标题那几行才读里面的字。模块也问它（打包成 `plugin/lib/oa/md-headings.mjs`，指着标题时才载入）。 |
| `editor-kit/src/paper/reader.ts` | 新增：markdown-it 照什么选项读，排版和找标题共用。 |
| `editor-kit/src/paper/index.ts`、`package.json` | 改成引它；导出 `./paper/headings`。 |
| `markdown-editor/src/preview.ts` | `lineOfPlace` 问 `placeOf`，不再为了找标题把整篇画一遍。写着行号、却没有那一行的，按标题找（`#2024`）。 |
| `protocol/src/link-target.ts` | 重名标题编号记着数到几了，不每次从 1 找起；编出来的一样。 |

## 2026-12-29：双击网页大卡，等它跑起来就进去；停着的不占名额

双击（或选中按回车）一张网页大卡，早点晚点结果不一样：卡面还没回来会离开白板，还没跑的只起跑、没进去。停下的卡片划出画面再回来，会占掉一个名额却不跑。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/services/file-card.ts` | 卡片说自己到了哪一步（`cardInside`）；人要进的那一张记在这一处，能跑就起跑，露出来再把键盘交过去。人去做别的了、它跑不了，就作废，也不迟到地开链接。抢键盘停下的，双击、回车重新运行。 |
| `whiteboard-editor/src/services/live-slots.ts` | `offer` 多一项：这一份停着的，来排也只等人点。 |
| `whiteboard-editor/src/elements/FileCard.tsx` | 上面两样由它报；停着时不再另写「上次没跑完」。 |
| `whiteboard-editor/src/elements/embed-control.ts`、`HtmlView.tsx` | 「现在用得了它」「键盘在白板手里」各抽成一个函数。 |
| `runtime/src/capabilities.ts` | `faces` 能力加 `formatOf`：按名字是哪种格式。 |

## 2026-12-28：请助手做

图片底边「请助手做」点开一张卡片：点几个词，或者自己写，交给助手；交出去的在画面上留一条小条，看得见做到哪、能撤回、能回到这条之前；没结束的只占一行，状态后面带那句话的开头；它留的面板采纳了，那条小条就收掉。

外框给「一直开着的卡片」补了三样：点画面、换选别的都不收；高度自己给上限；停在底边那条上面或贴着说的那样东西时，让开别的。不用这三样的卡片（批注气泡、留话框、查找条）摆法和收法都不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/index.ts` | `Near` 多 `stays`、`tall`、`avoid()`。 |
| `editor-kit/src/chrome/{mount,place,styles}.ts` | 照上面的摆和收；提示条、底中那句话让开它。 |
| `editor-kit/src/collab/NearCard.tsx` | 把这三样递给外框；`docked` 停在底边那条上面。 |
| `editor-kit/src/chrome/styles.ts` | 手机上窗口不到 350 宽、名字旁写着出事的那句时，名字和那句话之间收紧 8 点：「再试一次」不再顶到右上那几颗下面，名字看得见的字不变。别的宽度不变。 |
| `editor-kit/src/chrome/README.md` | 写明这三样。 |
| `editor-kit/src/ask/{ask,AskCard,styles,react}`（新增） | 卡片背后和画出来的那一半，两种大小一个组件，不认识图片。从 `editor-kit/ask/react` 引，只有引它的编辑器多取。 |
| `editor-kit/src/collab/CommentViews.tsx` | `CommentPins` 的 `composer`：编辑器自己画留话框，那张卡片点画面不收；`CommentComposer` 的 `card`：做成一张大卡片里的一块。不给就和以前一样。 |
| `editor-kit/src/collab/cds/comment-composer.tsx` | `blocked`（这样的话交不出去）、`overlay`（盖在字上面画的）、`still`（交的时候不把光标带进来：iPhone 上键盘不跳出来）。 |
| `editor-kit/src/collab/comments.ts` | `hand`：送到了才算有这一条，没送到的收回来、把原因交给调用的，不弹提示；`create`、`edit` 带上认出来的词（`asks`）。 |
| `editor-kit/src/ask/table.ts` | `asksIn`：随那句话存下的一项。 |
| `runtime/src/capabilities.ts` | 批注的一句多 `asks`；没听到准话的错误带 `unsure`；`rounds`：每条最近一轮的账和撤回；`mark.item`：为哪一条问的。 |
| `editor-kit/src/ask/{strip,strips,StripsView}`（新增） | 小条：`strip` 是纯函数（账上的事实 → 写什么、带哪几颗；摆在哪；这一轮记着 `how` 就照它说会不会马上开始），`strips` 管哪几条、什么时候收、点了做什么，`StripsView` 画，也画助手为它指出来的几处（紫框紫字）。 |
| `editor-kit/src/collab/CommentViews.tsx` | `CommentPins` 的 `bare`：别的东西已经替这条说着，不画气泡和描边，卡片照开。 |
| `editor-kit/src/collab/restore-points.ts` | `go`：直接去看某一版。 |
| `image-editor/src/{main,remarks,RemarksView}` | 接上小条：说的东西在哪、面板是哪块、人动了内容就收。 |
| `image-editor/src/ask.ts`（新增）、`main.ts`、`bottom.ts`、`hands.ts`、`remarks.ts`、`RemarksView.tsx` | 底边那颗点得开；手上选中的是谁、圈一块、画面让到卡片上面。 |

## 2026-12-28：图片编辑器，外框补四处

图片第一步的页面。一张图是一层层叠起来的，画面在页面里现合成，用的是模块写回文件的那份代码（`plugin/lib/image/`，由宿主载入后交来，不打进这个包）。

外框补的四处都是通用的，不用它们的格式画面和行为不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/` | 新增：图片编辑器。各文件管什么见那里的 `README.md`。 |
| `protocol/src/link-target.ts` | 图片那几种扩展名也算我们自己打得开的。 |
| `runtime/src/capabilities.ts` | 加 `layers` 能力：图层文档、人的动作、撤销重做、没送到的动作留底再交、放图、字体、请后台算的像素、合成用的代码。 |
| `editor-kit/src/chrome/index.ts` | `BlockId` 多一个 `layers`；`Opener` 加 `text`（图标旁写字）、`again`（在 ＋ 里、收进别的层时点它，换成它自己的那一层）；`Block` 加 `old`（看旧版本时也开得了）。 |
| `editor-kit/src/chrome/{mount,items,state,place}.ts` | 照上面的画和收。 |
| `editor-kit/src/chrome/styles.ts` | iPhone 上名字旁有一句出事的话时，先让名字缩短，不挤掉那一句。 |
| `editor-kit/src/chrome/{index,mount}.ts` | `hint('')` 收掉正闪着的那一句：做成了就不用再教怎么做。 |
| `editor-kit/src/chrome/README.md` | 写明上面几样。 |

## 2026-12-28：白板卡里画出那块白板

指着白板文件的大卡，里面原来是首页那张缩略图，只有色块和灰条。现在按内容画到画布上，字、表格、记号、箭头、图片都在，和编辑器里同一套排版。首页缩略图不动。

画法是一个纯函数（`export/paint.ts`）：给元素、深浅色、框、比例和画布，字体和图片由外面给，不读页面上的状态。分区标题和板里别的字一个比例：编辑器缩小时把标题反着放大，卡里不放大，不然压住内容。板里的文件卡只画图标和文件名，网页只画灰框和名字，都不载入、不跑。模块交给卡片的是规整过的元素，网页卡的内容去掉只留标题，最多 512 KB，超了先去掉最大的图片。

画布按卡在屏幕上的实际像素出，缩放或改大小停下 200 毫秒后重画；一张最多约 400 万像素，整页合起来约 2400 万。画法和排版单独一块，板上有白板卡才取。

不画的：批注和查找的高亮、手绘质感、选中框和锁、图片上的链接角标、分区的锁。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/export/{paint,raster-text,text-layout}.ts` | 之前删掉的导图片画法拿回来，改成只往给它的画布上画；换行跟编辑器对齐。 |
| `whiteboard-editor/src/export/{measure,pixel-budget,board-face}.ts`（新增） | 量尺寸；像素怎么分；接到页面上。 |
| `whiteboard-editor/src/services/file-card.ts` | 白板卡的画法按需载入。 |
| `whiteboard-editor/src/elements/FileCard.tsx` | 画出来窄于 200 像素又选中着的卡不画卡角的「打开」：缩放把手盖在上面，选中条上已经有。 |
| `whiteboard-editor/src/lib/sticker-colors.ts`（新增）、`ui/StickerGlyph.tsx` | 图标贴纸的颜色挪出来共用。 |
| `editor-kit/src/face/index.ts` | `drawsOf` 收外面给的画法；把框的大小记在画的那一层上。删掉 `board.ts`。 |
| `runtime/src/capabilities.ts` | `FacesCapability` 去掉 `boardPicture`。 |

## 2026-12-28：白板上的大卡看得到文件的里面

大卡上面一条写文件名和「打开」，下面画文件里的东西：文档照排版画，白板画出里面的字、表格和箭头（下一节），网页先是静的样子、轮到了真的跑。只画快进画面的，移开满一秒收掉；文件改了跟着换，新的画好才换掉旧的。屏幕上太窄、在看旧版本时只写文件名。取样子和一张卡的一生在 `editor-kit/src/face/`，不认识白板。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | 新增 `FacesCapability`：别的文件是什么样子。 |
| `editor-kit/src/face/`（新增） | `desk.ts` 取样子（合用、排队、旧了重取、留最近 30 份）；`life.ts` 一张卡从看见到收掉（听说旧了，等画法、等画的都作废，画着的留着；核对说没变再排上）；`near.ts` 谁快进画面了；`pace.ts` 几张一起要画时分到几帧里；`markdown.ts` 文档怎么画（白板的见下一节）。 |
| `editor-kit/package.json` | 导出 `./face`、`./frame/start`。 |
| `whiteboard-editor/src/elements/FileCard.tsx`、`services/file-card.ts`（新增） | 大卡的样子；整块板共用的一套；`canLookInside`、`enterCard`、`runCard`。 |
| `whiteboard-editor/src/elements/CardViews.tsx`、`elements.css` | 有宽高的链接卡交给 `FileCard`。 |
| `whiteboard-editor/src/elements/HtmlView.tsx` | 导出三样给大卡共用，自己不变。 |
| `whiteboard-editor/src/services/session.ts`、`state/reset.ts` | 多要一项 `faces`；卸载时收掉。 |

网页同时最多真的跑 4 张（触屏 2 张）。看得见满 150 毫秒才起跑，离屏幕中间近的先；正在跑的不抢，点「换它跑」收回最久没点过的那张。上次跑死过的等人点「仍要运行」。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/services/live-slots.ts`（新增） | 发名额，和格式、页面都无关。「仍要运行」的许可跟着哪一份内容记，起跑时用掉（`spend`），换了内容就作废。 |
| `editor-kit/src/frame/PageFrame.tsx`、`index.ts` | 可选的 `pageKey`（指纹由外面给）、`wait`（先只画静的）、`forced`（起跑时问一次人点过「仍要运行」吗）、`onHow`；导出 `WHY`。 |
| `editor-kit/src/frame/start.ts` | `want` 可带 `force`。起跑记下以后要地址那一步抛了错，马上重报一次，不会留着一笔「在起跑」怪到它头上。 |

## 2026-12-28：按着外框的按钮时换了里面的字，松手照样算点了

右上「批注」的条数一变，按钮里的字整个换掉。鼠标正按在那几个字上时，按下的那个节点没了，浏览器不发这一下点按。现在外框按钮里面的东西都不接鼠标，按下、松手的目标总是按钮自己。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/styles.ts` | `.ca-chrome button > *` 不接鼠标。 |

## 2026-12-28：链接卡能拉大（数据这一层）

指着工作目录里文件的链接卡可以带 `w`、`h`，带上就是大卡（看得到里面的文件，里面怎么画另记）。两个要一起有，宽 240 到 1600、高 160 到 1600；大卡能缩放、不能转。宽高是一对：撤销、重做（采纳方案的那一步也一样）时，有一个后来被改过，两个都留现在的。

元素多大、转几度、能不能转和缩，存下来收成什么样，只有一份规则：保存、画、方案里的现成算法（打包成 `plugin/lib/oa/board-rules.mjs`，`scripts/build-board-core.mjs` 里的 `RULES` 是导出清单）都问它。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-core/src/element-frame.ts` | 新增：位置、大小、角度、字号、换行宽、笔宽、列宽怎么收（`keptFrame`、`keptSize` 等），不用量就知道多大的元素有多大（`frameSize`）。从 `normalize.ts` 挪来，数值没变。 |
| `whiteboard-core/src/schema.ts` | `LinkElement` 加可选的 `w`、`h`；加 `BIG_LINK_LIMITS`、`isBigLink`、`linkSize`；`isRotatableElement` 改成看元素。能缩放的类型和 `isResizableElement`、计时器大小、分区标题带高也放这里。 |
| `whiteboard-core/src/normalize.ts` | `w`、`h` 两个一起收或一起不要，取整、夹进范围；不是文件链接的不收。大小、角度都改问 `element-frame.ts`。 |
| `whiteboard-core/src/{geometry,selection}.ts` | 框按 `linkSize`；大卡能缩放、夹在范围里。计时器大小、分区标题带高、能缩放的类型挪去了 `schema.ts`（`layout.ts` 跟着改引处）。 |
| `whiteboard-core/src/history/board-diff.ts` | 加 `linkSizeChanged`：按字段合并时链接卡的 `w`、`h` 当一对，`mergeChangedFields`（普通撤销、重做）和 `withoutLaterChanges`（撤销采纳）都问它。 |
| `whiteboard-core/src/reading-order.ts` | 类型跟上：链接卡的 `w`、`h` 可以没有。 |
| `whiteboard-editor/src/selection/transform.ts` | 缩放手柄问 `isResizableElement`。 |
| `whiteboard-editor/src/elements/describe.ts` | 大卡读作「看得到里面的文件」。 |
| `whiteboard-editor/src/services/link-size.ts`（新增） | `lookInside`、`shrinkCard`，各是一步撤销。 |

大卡单击只选中；双击、回车先问卡片自己接不接，不接才打开链接。小卡照旧单击就开。指着画得出里面的文件的小卡，选中条和右键多一颗「看里面」，大卡多一颗「收成小卡」；只读、看旧版本、锁着时没有这两颗。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/services/link-card.ts` | 加 `openCard`：大卡先问 `enterCard`，不接的走 `openLink`。 |
| `whiteboard-editor/src/tools/select.ts`、`services/keyboard.ts` | 双击、回车打开链接卡改走 `openCard`。 |
| `whiteboard-editor/src/chrome/{facts,read,menus,selection,act,icons}.ts` | 快照里加 `card`；两颗钮和它们发的 `look-inside`、`shrink-card`。 |

## 2026-12-28：文档的排版和净化拆出来

白板上要放得下一份排好的文档，所以把预览里「Markdown 排成页面、按白名单净化」那一段挪到 editor-kit，文档编辑器改成用它，画出来的一字不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/paper/index.ts` | 新增：`drawPaper(text, dir)`，从 `markdown-editor/src/preview.ts` 的 `renderMarkdown` 挪来。 |
| `editor-kit/src/paper/front-matter.ts` | 新增：开头的元数据块怎么认，从 `markdown-editor/src/opening.ts` 挪来。 |
| `editor-kit/src/paper/content.css` | 新增：各样东西怎么排，从 `markdown-editor/src/styles.css` 挪来。 |
| `editor-kit/src/paper/paper.css` | 新增：放进影子树里用的一份，自己带配色、字体、边距。 |
| `editor-kit/package.json` | 导出上面四样；写明用到 markdown-it。 |
| `markdown-editor/src/{preview,effect,preview-marks,opening}.ts`、`styles.css` | 改成引它们。 |

开头的元数据块算到哪为止，只有 `editor-kit/src/paper/front-matter.ts` 一条规则：第一行 `---`，到后面头一个整行的 `---` 或 `...`；没有收尾的不是元数据。模块认标题、截卡面、方案里的现成算法也问它（打包成 `plugin/lib/oa/front-matter.mjs`）。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/paper/front-matter.ts` | 正则换成 `frontMatterEnd`、`frontMatterUnsure`，`\r\n` 也认。 |
| `editor-kit/src/paper/index.ts`、`face/markdown.ts` | `drawPaper` 可以说正文从哪起；卡片拿到的已经是正文，不再认一遍。 |
| `markdown-editor/src/opening.ts`、`paragraphs.ts` | 改问它；`paragraphs.ts` 自带的那条正则删了。 |

## 2026-12-28：四个编辑器一次打包

都用到的代码只出一份（`plugin/view/shared/`），插件小了约 1.9 MB，换到另一种格式时那几块不用再取。每份样式出来的字节和原来一样。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `ui/src/styles.css` | `@import "tailwindcss" source(none)`：Tailwind 只看各编辑器自己写明的那几处，不自己到处找。不然一次打包时四份样式会混进彼此用的类名。 |
| `{whiteboard,markdown,html,tune}-editor/vite.config.ts` | 删掉，设置并进仓库的 `build/bundle.mjs`。 |

## 2026-12-28：助手钉一个问题在画面上

助手开一条带现成答法的批注（「想问你」）：图钉里是问号，卡片里第一句是问的话，下面一排答法，点一下就答了；打字也行。回答当场交给提问的那个会话，不进待交队列，也没有「先记下」。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `CommentThread` 加可选的 `mark`；`CommentReplyOptions` 加 `choice`。 |
| `editor-kit/src/collab/comments.ts` | 回复带得上 `choice`（点现成答法）。 |
| `editor-kit/src/collab/CommentViews.tsx` | 卡片里的现成答法；没人答过的问题，图钉里画问号；这种线程的回复只能发出去。 |
| `editor-kit/src/collab/cds/comment-composer.tsx` | 加 `only`：不给「先记下」。 |
| `editor-kit/src/collab/cds/{comments.css,comments-css.ts}` | 现成答法的样子。 |
| `markdown-editor/src/RemarksView.tsx` | 页边标记：没人答过的问题画问号。 |
| `html-editor/src/{remarks,skin}.ts` | 网页的标记画在框里，是另一套：没人答过的问题同样画问号。 |

「全部发给助手」里带记号的批注回给各自的会话，一次点击可能是几封信：`runtime/src/capabilities.ts` 的 `CommentsHandout.send()` 多回 `undelivered`（没送到的和原因）、`unrecorded`（送到了但账没写成的条数，再点只补记、不重发）、`sessions`（分给了几个会话）；`editor-kit/src/collab/comments.ts` 照着如实提示（`splitNotice`）。

调整面板上拨了不起作用的那一项，话改成只说查到的那一件：`editor-kit/src/tune/body.ts` 的「这会儿不起作用，被「X」挡着」（原来说「在管同一处」，X 只是把它关掉时这句不对）。

## 2026-12-28：助手标出正在改的那一片

助手圈出它正弄着的地方，画面上是一圈虚框，左上一句话；整个框不在画面里时画面边上出一条，点它过去。画法不认识格式，白板、文档、网页的编辑器各交一份「框在哪」。和原来的指向一样不落盘。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/focus/working.ts`（新增）、`focus/index.ts` | 虚框和那一句话怎么画、摆在哪。 |
| `editor-kit/src/focus/pointed.ts` | 指向贴着的那一句让开虚框的那一句。 |
| `runtime/src/capabilities.ts` | `FocusCapability` 加可选的 `work()`。 |
| `whiteboard-editor/src/collab/focus.ts` | 白板的虚框：圈过的那块地方和归进来的元素合起来。 |
| `markdown-editor/src/pointing.ts`、`html-editor/src/focus.ts` | 文档圈小节或段落，网页圈元素。 |

## 2026-12-27：批注、指向能说到插图里的一层

点进一层以后那一条上的「说一句」、⌘K 和助手指向，落在那一层上：`location` 是 `{ ids: [<元素>], part: "layers/<层的编号>" }`。层按编号认，只认唯一的那一个；没了说找不到了，不挂到隔壁那层。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-core/src/drawn-svg/layer-part.ts` | 新增：层的地址写法，和照地址找那一层。模块和编辑器用同一份。 |
| `whiteboard-editor/src/collab/layer-spot.ts` | 新增：现在点着哪一层、那一层画在哪、挪标记落在哪一层。 |
| `whiteboard-editor/src/collab/{focus,say,say-words,said,row-spots,comments}.ts`、`CommentPins.tsx`、`chrome/act.ts` | 认 `layers/…`：焦点报这一层；说一句、标记、紫圈落在它现在画出来的地方；卡片上写「找不到了」「在藏着的那一层上」。说着一层的标记挪到同一张图上，改说落点那一层。 |
| `whiteboard-editor/src/services/drawing-layers.ts` | `topLayerAt` 给外面用。 |

## 2026-12-27：插图换画风

选中一张插图，多一颗「画风」：点开七张当场画的小图，点了就换，撤销一步退回。只有改画认得的插图出这一颗。换回「原样」以后图里的层照样点得到。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/chrome/looks.tsx` | 新增：七张小图那一层。 |
| `whiteboard-editor/src/chrome/{facts,selection,read,draws,icons}.ts(x)`、`tools.css` | 选中条多一颗「画风」。 |
| `whiteboard-editor/src/export/drawn-svg.ts` | 加 `restylable`：这样东西换不换得动。 |
| `whiteboard-editor/src/services/drawing-layers.ts`、`lib/layer-picking.ts` | `原样` 的插图也点得进层；删掉只为排除它的 `isLayeredStyle`。原来双击这种带名字分组的图进裁剪，现在进层（裁剪在条上）。 |
| `editor-kit/src/chrome/{index,mount,place}.ts` | 开层按钮可带 `away`：那一层尽量不盖选中那样东西（条上面、它下面、宽屏两侧，依次找）。没带的摆法不变。 |

## 2026-12-27：参数页先收起来

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `tune-editor/src/{talk,anchors,page,list,tune,focus,main}.ts`、`{TalkView,float}.tsx`、`chrome/{editor,tools}.ts`、`styles.css` | 清单的行上不能再开批注：去掉行尾的标记、贴着选中行的 `说一句` 和 `调整`、贴着行的卡片，右上藏标记的眼睛跟着没有。批注都说整份，在右上「批注」里写、里看。旧的行批注照整份的列，写明「说的是参数 X」（`anchors.ts` 的 `aboutOf`，读线程的 `location.keys`）；以前写在各行上、没发出去的几句也归到整份，原样留着，发掉一句露出下一句。旧面板归哪几个参数照样认。选中行、就地改、看旧版本时的「恢复这一个」照旧。 |
| `editor-kit/src/collab/comments.ts` | `writeDraft`：读成同一处的草稿有好几句时，正写着的一直排在它们最前，打一个字不会换成另一句。 |
| `editor-kit/src/chrome/README.md`、`swipe.ts` | 四层里的「领域层」改叫「对象层」，只有字。 |

## 2026-12-26：参数页（`.tune`）

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `tune-editor/`（新增） | 参数文件的编辑器：一行画面状态、一张参数清单，点值就地改，正试着的写成 `1800 → 3000`。清单不用 React；界面外框、调整面板、批注、看旧版本用 `editor-kit` 的（`TalkView.tsx`、`tune.ts`、`talk.ts` 是接上它们的）。`pointing.ts` 是在画面里选。`focus.ts` 是焦点：眼前几个参数、选着哪几个报给宿主，助手指的圈在那几行上。Mac 的收起、手机的划一下藏起来都是外框的。`float.tsx` 是弹出去的那块浮窗（`mountFloat`），和参数页用同一套面板、清单和画面状态，弹出、收起时两边带上能撤的步子，点了收起、停回去当场就不动了、只交一次；`steps.ts` 认撤销键，焦点在面板里也撤得了。面板用底子的 `follow`、`watchRevoked`：编号和参数同名的控件停在参数现在的值上，没拨过的不写回去，弹出去只带拨过的；采纳撤掉了，页里、浮窗、名字那一排都不再打勾。批注里的链接经 `links` 能力开，`#参数名` 选中那一行。没发出去的批注、「想怎么调」按会话和文件存草稿；发送认发起时选着的会话；右上的眼睛藏起行尾的标记。 |
| `runtime/src/capabilities.ts` | 新增 `params`（现在的值、就地改、撤销重做，`steps`、`merge` 把撤销的步子带到同一份文件的另一页，`stops` 答同名的控件停在哪，`theirs` 数别处改过几次：采纳前别处先改了同一处的不盖）和 `live`（画面的状态，允许、不接、重新载入，在画面里选，弹成浮窗的 `float`、`onHome`）两项能力；`ProposalsCapability` 加可选的 `drawn`、`cleared`：编辑器把效果画上了、收起了各叫一次，宿主据此往外发。 |
| `editor-kit/src/collab/talk-chrome.ts`（新增）、`react.ts` | 右上「批注」的数、助手回了几句、全部批注那一块接到外框上：原来是 `markdown-editor/src/chrome/talk.tsx`，参数页也要，挪过来共用，导出 `connectTalk`。下面几节里写在 `markdown-editor/src/chrome/talk.tsx` 名下的改动，现在都在这一份里。 |
| `markdown-editor/src/chrome/mount.ts`、`chrome/talk.tsx`（删除） | 改用上面那份。 |
| `editor-kit/src/chrome/index.ts`、`mount.ts`、`place.ts` | `ChromeOptions` 加可省的 `share`：某一块停下面时最多占几成高，不写照原来的。参数页的「调整」用六成。 |
| `editor-kit/src/chrome/index.ts`、`mount.ts` | iPhone 右下那颗多一种 `'more'`（⋯「更多」，铺开的和 ＋ 一样）；`ChromeOptions` 加可省的 `popOut`：「调整」弹到页面外面去，没弹成时宽的退回页内小窗。 |
| `editor-kit/src/collab/TuneBlock.tsx`、`TunePanel.tsx`、`cds/comments.css`（连同 `comments-css.ts`） | 可省的 `lit`（亮着的控件）、`typing`（不能打字时文字控件只写着值）；`onThread` 不给就不出「来自批注」；给了 `onUndo`，「还原」那颗的位置换成「撤销」。 |
| `editor-kit/src/focus/index.ts` | 圈往外让多少（`RING_GAP`）也导出：参数清单一行挨一行，圈画在行框上，挨着的两行不叠。 |
| `protocol/src/link-target.ts` | `.tune` 也算我们自己打得开的。 |
| `editor-kit/src/versions.ts`（新增）、`editor-kit/package.json` | 看旧版本的控制器单独一个出口 `@openartifactsai/editor-kit/versions`，只要它的编辑器不把整包带进来。 |

## 2026-12-26：名字那一层多一行「另一个会话里还有…　接过来」

同一个文件在别的会话里留下的批注和版本，等人点一下接过来（`docs/module-api.md` 第 17 节）。那一行在版本下面，不跟着版本滚；没有可接的不画。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/index.ts` | `FileFacts` 多一个可有可无的 `carry`。 |
| `editor-kit/src/chrome/mount.ts`、`styles.ts` | 画那一行：一句话加一颗「接过来」，正在接时点不动，没接上时换成原因。 |

## 2026-12-26：一模一样的话不止一份时，批注听模块说的是哪一份

两个页面开着同一份，在有批注的那段前面贴一份一样的，另一个页面只有前后两份字，会停在贴出来的那份上。模块现在会说是哪一份。

锚里的位置是模块某一版上的坐标，批注清单说是哪一版（`placedAt`）。页面上的字正是那一版，就照锚；有没存的、没合进来的，或只是平移、模块没说，就自己跟，到了那一版再照一次。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `TextTools` 多一个 `here`；`CommentsCapability` 多一个可选的 `placedAt`；`PageTools.kept` 可以带上模块交来的那个锚。 |
| `markdown-editor/src/tracker.ts` | `hold` 多一个参数：手里的字是不是锚照的那一版，是就先问 `here`。别处的改动套进来时只平移、就近找。自己跟丢了、模块没说没了的，再认一次。草稿、助手指着的（`fixed`）没人跟着换锚，不问 `here`。人把整行挪走，跟到新的地方。 |
| `markdown-editor/src/remarks.ts`、`document.tsx`、`pointing.ts` | 说明正文是第几版、哪几条是 `fixed`；存下了、合进来了再照一次。 |
| `whiteboard-editor/src/collab/said.ts`、`comments.ts` | 同一个锚对上过以后照改动平移；清单换了、白板正是它照的那一版时重新照锚。 |
| `html-editor/src/remarks.ts` | 交给 `kept` 模块给的那个锚。 |

## 2026-12-26：网页整页重来后，带人过去的不再被拉回原处

整页重来时引导脚本会在几秒里把画面滚回原来的地方。以前只有人动手才停，外面已经带人滚到别处的，又被拉回去。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/boot.ts` | 给手的口子上多一个 `stay()`：不再往回滚。 |
| `editor-kit/src/frame/inside.ts` | `reveal` 找到了那一处，滚之前先说一声。 |

## 2026-12-26：写入带上确切换了哪几处字

版本记录多记这一笔（`docs/protocol.md`），批注照它平移，不用比两份文字去猜。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `TextBinding.edited` 可以带上换了哪几处（`TextSpan`）和改之前的字；`DbCapability` 多一个可选的 `typed`。 |
| `markdown-editor/src/editor.ts`、`document.tsx` | 人改字时把 CodeMirror 的改动交出去；同一批里掺着别处来的就不给。 |
| `whiteboard-editor/src/elements/tell-typed.ts` | 新增：便利贴、格子里打字时，告诉宿主那一处的字从什么变成什么、光标在哪。 |
| `whiteboard-editor/src/elements/TextEditor.tsx` | 打进去的字经它写。 |

## 2026-12-26：Mac 上看网页，按钮不再自己收起

以前在 Mac 上往下滚网页、点进网页里的输入框，按钮会整套收起，要人点一下才回来；白板、文档没有这一条。现在三种格式一样，只有人自己收。iPhone 不变。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/tuck.ts`、`mount.ts`、`index.ts` | 去掉「开始用内容了自己让开」这个状态；`motion.swiped()` 在 Mac 上什么也不做。 |
| `html-editor/src/fingers.ts`、`still-fingers.ts`、`chrome/mount.ts` | 只转告手指划的；静态样子上不再听滚轮、鼠标。框里照旧报 `swiped`，「调整」面板靠它知道人动过。 |

## 2026-12-26：正试着面板的效果时，焦点不再说画面是第几版

以前白板、文档在效果画着时照报版本号和位置，助手会把眼前的当成那一版的内容。以效果有没有画在画面上为准，不以面板开没开为准。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/collab/focus.ts` | 效果画着时 `at` 是 `null`；眼前有哪些元素照旧报。 |
| `markdown-editor/src/pointing.ts`、`document.tsx` | 效果盖着时 `at`、`seeing`、`selected` 都是 `null`，只报正在试哪块面板：量得到的行号是底下那一份的。 |
| `html-editor/src/focus.ts` | `at` 原来就对；`trying` 改成看画面上跑着的是不是效果，拨了、还没换上时不先报。 |
| `runtime/src/capabilities.ts` | `Sight` 的 `at`、`trying` 写明这一条。 |

## 2026-12-26：贴纸跟着宿主走，由模块在写入时算

以前页面看到别人挪了宿主，隔一会儿替贴纸补写位置，会盖掉别人在它之后写进去的东西（采纳的改动、助手的修改）。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-core/src/sticker-follow.ts` | 新增：一批写完后，写到了宿主的贴纸、和写到且离开了记下位置的贴纸，照 `followStickerHosts` 该在哪、记着谁；助手新建、没写 `on` 的贴纸照放贴纸时的找法记上贴着谁。模块的规整和视图的规整用同一份。 |
| `whiteboard-core/src/settle.ts` | 采纳方案之前的规整带上这一步（新建的贴纸记上贴着谁）；锁着的贴纸跟着走不写进改动里，由模块带过去。 |
| `whiteboard-core/src/sync/live-board.ts`、`whiteboard-editor/src/services/sync.ts` | 页面补写贴纸位置可以关掉（`storeFollowedStickers: false`），编辑器关掉；显示位置照旧自己推。 |
| `live-store/src/engine.ts` | 编解码器可选的 `together(base, target, patch)`：一处改动里只有合在一起才有意义的字段一起写。 |
| `whiteboard-core/src/sticker-hosts.ts`、`sync/live-board.ts`、`settle.ts` | 贴纸换了宿主（含取下来）时 `x`、`y` 一起写，没变的那个也带上：模块可能刚替它跟着原来的宿主挪过，只写一个会拼出谁也没放过的地方。留底补交的那一份同样。宿主没换时仍只写变了的，别人单独挪的另一向留得住。 |

已知限制：

- 撤回一个删掉过“没贴着东西的贴纸”的方案时，重建出来的贴纸可能被记上宿主。
- 模块量不到字体，文字、长便签、表格的尺寸是估的：落在边缘上的贴纸，认的宿主可能和画面上不一致。
- 人在同一个宿主上把贴纸只横着（或只竖着）挪，写请求还在路上时别人把宿主横竖都挪了：贴纸在人挪的那一向不跟着走，再拖一下就好。

## 2026-12-26：「调整」那一块里头的内容画得晚，说的那段字也不再被它盖住

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/visit.ts` | 原来等正文的尺寸几帧没变就办，这时块里可能还只有标题：看着露着就不挪，内容画出来盖住了再没人带。现在等画着它的那一下说一声：办早了的，内容画出来再办一回；人这中间动过（滚、打字、换看法、开气泡）、收起了、换了一块都不补。 |
| `markdown-editor/src/borrow.ts` | 多答一句 `untouched`：从记下那时起人动过没有。补带的那一回不改人停在哪。 |
| `editor-kit/src/collab/TuneBlock.tsx`、`TuneDock.tsx` | 哪块面板的内容挂上页面了，告诉装它的编辑器（`drawn`，不接也行）。批注层分几拍才挂好，由里头自己说。 |
| `markdown-editor/src/tune.tsx` | 接线。 |

## 2026-12-26：白板上「调整」那一块的内容画得晚，说的那几张也不再被它盖住

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/collab/proposal-panel.ts` | 打开面板时把说的那几张摆进看得见的地方，原来只等算出是哪几张（最多 400 毫秒）再过两帧：那时块里可能还只有标题，看着露着就不挪。现在等两样都到：算出是哪几张、块里画着这块面板，外框让位停稳了再摆。400 毫秒只当「一直算不出」的退路，照退路摆过、后来才算出来的，还有被盖着的补一次，都露着就不动。从打开起人动过（平移、缩放、在板上按下、改选中、去了一条批注）都不摆不补。收起以后视角怎么回不变。 |
| `whiteboard-editor/src/chrome/tune.tsx` | 接线：画着哪块面板（`drawn`）、人去了一条批注。 |

## 2026-12-26：「调整」把说的那样东西带到眼前，三种格式用同一份规矩

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/tune/arrive.ts`（新增）、`package.json` | 什么时候带：块里画着这一块了，外框让好了地方（那一片连着四帧没变，最多等三十帧），而且从打开它起人没动过。人动过就不再带，头一回、换了停的地方都一样；换一块、收起再开从头算。 |
| `html-editor/src/arrive.ts`（新增）、`tune.tsx` | 原来打开后只等一帧就滚过去，那时块里可能还只有标题：看着露着就不滚，内容画出来盖住了再没人带。现在照上面那份。人动过：手指按下、划、滚轮和键盘往下滚、按了或指了网页里的东西、选了另一样、去看旧版本、去了一条批注。 |
| `markdown-editor/src/visit.ts`、`tune.tsx` | 等的那一段换成上面那份。不再先照只有标题的样子带一回，等画出来只带一回。人先动过的头一回也不带；在正文上按一下、用方向键和翻页键走也算动过。收起回哪不变。 |
| `whiteboard-editor/src/collab/proposal-panel.ts` | 等地方让好换成上面那份。换了停的地方时，人按过、改过选中、去过批注的也不再挪，原来只看视角挪没挪过。 |

## 2026-12-26：网页「画面到了没有」只问一处

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `html-editor/src/page.ts` | 新增 `arrivedAt`：画面是文件现在的那一份，或者正试着看的那一份，就算到了，并回那一份；还停在旧版本的不算。要带人去哪一处的都先问它，照它的文字找。 |
| `html-editor/src/remarks.ts` | 带人去批注说的那一处，原来要等画面和文件一字不差：「调整」里拨着控件时两者本来就不同，点「来自批注」等满 8 秒也不滚。现在问 `arrivedAt`。 |
| `html-editor/src/arrive.ts`、`tune.tsx` | 正看着旧版本时点开「调整」、又要整页重来的，原来按文件现在的编号叫旧画面去滚。现在等画面换上来再带，编号照画面上的那一份算。等的时候人动过、换了一块、收起了，都不带。 |
| `editor-kit/src/tune/arrive.ts` | 多一样可以不给的 `there`（画面到了没有）和 `changed`（画面换过了）：没到就先留着，换过了再从头等稳。文档和白板的画面当场就换，不给。 |

## 2026-12-26：点了「采纳」、还没交出去时别处先改了同一处，不盖

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/proposals.ts` | 记住点下去时看到的那一份，存完自己的、画面跟上、按现在的内容重算之后，交给宿主比一次。要写的那几处被别处改过，或算出来的不一样了，就不写，请人再看一眼；别处改的是别的地方，照旧写进去。原来只比算出来的改动：控件写的是定死的数时，别处刚改的会被盖掉；文档和网页按整份文字比，改在哪都拦。`ProposalFormat` 多一样可以不给的 `theirs`（别处的改动来过几次），不给就都算别处改的。 |
| `runtime/src/capabilities.ts` | `ProposalsCapability` 多 `asSeen`：怎么比由宿主定，三种格式同一份。 |
| `markdown-editor/src/panel.ts`、`whiteboard-editor/src/collab/proposal-panel.ts`、`whiteboard-editor/src/services/sync.ts`、`html-editor/src/panel.ts` | 数别处的改动来过几次。人自己打的字、挪的元素，网页上这一页自己采纳进去的那一份，都不算。 |

## 2026-12-26：手机转屏以后，最底下的几个字照样从留话框底下露出来

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/NearCard.tsx`、`html-editor/src/RemarksView.tsx` | 转屏那一刻量到的还是网页转以前报的位置，会以为没盖住。网页报来新的位置再量一次，只量这一次（后面是人在滚）；整页自己挪的不算。白板、文档不给 `inside`，不变。路径相对 `packages/`。 |

## 2026-12-26：在网页自己的滚动框里滚出去的，也说往哪边滚

原来被里层滚动框裁没了就和「没打开的」说成一样，助手指着的那一处画面上什么都没有。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside-talk.ts`、`inside-pick.ts`、`inside.ts` | 框里报位置时，在里层滚动框里滚出去的多一项 `out`：往哪边滚就出来，框是它整个的。滚不过去的（`overflow: hidden` 裁掉的、收成零高的）、折着的、拿掉了的仍是 `null`。 |
| `editor-kit/src/focus/pointed.ts` | 带 `out` 的不算露着：不贴那句话，写在边上那一条里；点在它的框上不算点着它。 |
| `html-editor/src/focus.ts` | 助手指着的几处把 `out` 带出去。手指点开页签、折着的，指着的那一处才露出来的，不再被同一下当成「点别处」收掉。 |
| `html-editor/src/page.ts`、`spot.ts`、`tune.tsx` | 贴着东西的条、气泡、调整的小窗、批注标记只要看得见的位置：带 `out` 的照旧当看不见。 |

## 2026-12-26：「调整」这一次拨动了的一定写进文件

规则里原来没有的声明、采纳补上以后同一行又被人加过东西，只拨一部分控件时拨了没反应。实在写不进去的不记成已采纳，面板上说是哪一样。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/proposals.ts` | 把「拨过的都放回」那一遍和各控件的试算交给宿主；没写进去的控件记回原处，面板状态多 `missed`。 |
| `editor-kit/src/tune/body.ts` | 面板上多一句「有 N 样写不进去：…」。 |
| `runtime/src/capabilities.ts` | `proposals.only` 多一个可选的 `pulled`，回答多 `missed`。 |

## 2026-12-26：整页重来后要跟的东西都没了，收掉旧位置

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `html-editor/src/page.ts` | 新起来的框说准备好了、又一处都不用跟时，把上一个框留下的几处位置收掉。还有要跟的照旧等它说。 |

## 2026-12-26：整屏都是固定的一层时也说有人在看；停下以后选着的字不算

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside.ts`、`inside-pick.ts` | 人停下来以后头一次总说眼前露着哪几样，空的也说：整屏都装在 `position: fixed` 一层里的网页，模块原来当没人开着。重新开始听时从头说起。 |
| `html-editor/src/focus.ts` | 网页没在跑时丢掉选着的几个字。 |

## 2026-12-26：文档批注在哪是猜的，也标明

原来的那几个字没了、重新打开后凭相近的字认到另一处时，文档和网页说同样的话、画同样的标记。只是显示，不存。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/maybe.ts`（新增）、`index.ts` | 「内容改过，可能是这一处」和空心标记的取值，从网页编辑器抽出来共用。 |
| `html-editor/src/remarks.ts`、`skin.ts` | 改用共用的那一份，字和画面不变。 |
| `markdown-editor/src/tracker.ts`、`keeper.ts` | 答得出现在指着的地方是不是猜的（`guessed`）；怎么认、存不存没变。 |
| `markdown-editor/src/remarks.ts`、`titles.ts`、`RemarksView.tsx` | 猜的：页边标记画成空心的，气泡标题下面、写着的那个框下面、列表那一行写这一句。 |

## 2026-12-26：看着的位置和它照的那一版一起报

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `Sight` 加 `at`：画面上这份内容是第几版，说不准是 `null`；`old` 只剩 `true`。`DbCapability` 加可选的 `version()`。 |
| `whiteboard-editor/src/services/sync.ts` | 新增 `boardVersion`：没有等着交的改动、都合进来了，才说是第几版。 |
| `whiteboard-editor/src/collab/focus.ts` | 说看着哪时带上 `at`；等着交的、载入的状态变了也叫一声。 |
| `markdown-editor/src/pointing.ts`、`document.tsx` | 说看着哪时带上 `at`：正文和模块对上了才说。`document.tsx` 里点回复提示那一步，没有批注时先返回，不用非空断言。 |
| `html-editor/src/focus.ts` | 说看着哪时带上 `at`：画面上那份文字是在看的旧版本、或正是文件现在的才说得出是第几版，试着面板的、还没换到新的是 `null`。点在框里的，按下时亮着的是哪一处也记下。 |
| `editor-kit/src/focus/pointed.ts` | `tap` 多收一个编号：按下时指着的是哪一处，抬手前换了一处就不收。 |

## 2026-12-26：别人改到批注说的那段上、或紧挨着它时，直接用 `trace` 回答的位置

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | 文字工具加 `fits`：从某处起是不是正是锚记的那段，两边紧挨着的字也一字不差。 |
| `markdown-editor/src/tracker.ts` | 别人改的几处碰到或紧挨着引文时，用 `trace` 的回答，不再只照改动段换算：前一句删了、后一句开头正好是同样的字，不会指着后一句里那几个字、还存下来。回答再过一遍 `realign`（恢复时一样的几句可能对错行）；`trace` 说没了、但换算到的地方和存着的锚一字不差（两边紧挨着的字也是）的，还是它。引文一字没动、只是换了地方，整份里又只有这一句的，停下来不按旧锚重找，认不出了就存一次新锚。改写过的又恢复成当初说的那句，指回那一句，不看原处这次换成了什么。人自己打字的走法没变。 |

## 2026-12-26：写批注、写回复带编号，回答丢了再点一次不会多出一条

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/operation.ts`（新增） | 一句话的编号怎么取。 |
| `editor-kit/src/collab/comments.ts` | 草稿、回复头一次交时定一个编号，和字一起存在本机；字改了就换，写成了就丢。编号随 `create`、`reply` 交出去，「写下并交给助手」的那次发送也带上。回复的编号另放一个键（`replyOperations`），旧页面照样读得到回复的字。宿主说编号对不上内容（`conflict`）时说清楚、放掉编号，再点一次另记一条。 |
| `editor-kit/src/tune/dock.ts`、`markdown-editor/src/tune.tsx`、`html-editor/src/tune.tsx`、`whiteboard-editor/src/chrome/tune.tsx` | 「想怎么调」那句话不经上面那一份，同样带编号。 |
| `runtime/src/capabilities.ts` | `CommentCreate`、`CommentReplyOptions`、`CommentSendOptions` 加可选的 `operation`。 |

## 2026-12-26：网页接上第 4 批的几个口子；圈不出来就说没亮

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `Sight` 多一个可选的 `blank`（这会儿圈不出来的缘故）；`focus.watch` 的回答多一个 `pressed()`：人按在宿主听不见的框里。 |
| `html-editor/src/focus.ts` | 网页没在跑时说一声；框里的按下转告宿主，刚点空处取消的选中照报。 |
| `html-editor/src/chrome/bottom.ts`、`chrome/talk.tsx` | 「指一处」标成拿在手上的工具；批注清单到手没有（`ready`）、「看看」开哪一条（`latest`）都交给外框。 |

## 2026-12-26：网页改了、新的锚还没到时，标记不先画到长得像的隔壁

| 文件 | 改动 |
| --- | --- |
| `html-editor/src/remarks.ts` | 原来只有认不出的才先照模块要换成的锚画；现在说不准的都先照它画，删掉的那一张不会闪到隔壁。 |

## 2026-12-26：网页滚到头了，最底下的几个字也不被留话框盖着

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/NearCard.tsx` | `reveal` 可以回答滚好没有；多一个可选的 `lift`：滚完再量一次还差多少，卡片变矮了、键盘收了是富余多少。没给 `lift` 的（文档）照旧。 |
| `html-editor/src/page.ts`、`chrome/point.ts`、`styles.css` | `lift()` 把装网页的那一层整个往上挪，网页自己不知道；`box()` 说它在哪，正在挪的那一会儿照挪完的算。 |
| `html-editor/src/remarks.ts`、`RemarksView.tsx` | 网页滚到头还被盖着的，差多少挪多少；放下、换了一处、那一处没了、看旧版本、转屏都挪回去。 |
| `editor-kit/src/frame/inside.ts` | 滚过去以后先报各处现在在哪，再说滚好了。 |

## 2026-12-26：批注说的那段删掉了就是没了，不挂到隔壁

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | 文字工具加 `trace`：一段字在改动之后是哪一段，另认清它那一行还在不在；删掉了回答 `null`。 |
| `markdown-editor/src/tracker.ts` | 引文连着旁边的字一起换掉、或整段没了时，照 `trace` 看是不是删了：删了就脱开，不跟到旁边那一行这次添的字上；那时按锚会找到的隔壁一处记着，不当成它，也不把那一处存下。 |

## 2026-12-26：框里的网页没人点，开不了网址；要地址一直没回音时不卡住后面的

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/boot.ts` | 网页换掉原型上的东西，也拿不到私有口子和引导脚本挂的监听：整段严格模式；口子上来的话用启动时记下的取值函数读，读出来的一层层去掉原型；挂回监听、告诉网页状态时按下标走，不叫数组自带的方法。口子的回调里只回心跳、记进出，会碰到网页代码、会改页面的都等回调完了再做：回调后面的微任务里 `window.event` 还是口子的事件。 |
| `editor-kit/src/frame/guards.ts`、`run.ts` | 框里说人点了链接，外面自己再核对：浏览器也说人刚动过手，离上一次打开够一秒，才开；整个视图共用一份。 |
| `editor-kit/src/frame/start.ts` | 对模块说的每句话（问能不能跑的那一句连同向客户端要地址）最多等 10 秒：到时间照「后台没回应」办，后面的接着起跑；晚来的「可以跑」不用，模块记的那一笔划掉。每句带着自己是第几句（`turn`），模块不拿晚到的早话盖掉后说的。「稳定了」正赶上后面一张在问、它又没跑成时，另说一声，不落下。 |

## 2026-12-26：网页写得特别、或存心捣乱时，手和外框照样好用

末尾多一行注释就让挡板赖着不走；带人过去会把整屏应用的外壳顶歪；形状不对的一句能让走圈一直错位；网页的脚本能在人写留话时把键盘拿走。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/boot.ts`、`inside.ts` | 网页是不是把自己整个重写了，由引导脚本查出监听真没了再告诉手（`HandLine.lost`），不再看 `document` 的孩子有没有变；不指了就收挡板，正按着的等那一下完。 |
| `editor-kit/src/frame/inside.ts`、`inside-dom.ts` | 带人过去不用 `scrollIntoView`，从里往外一层层滚，只滚人自己也滚得动的；最后真在画面里才答到了。 |
| `editor-kit/src/frame/inside-talk.ts`、`host.ts` | `readInside` 给条数、长短都加上限，导出给宿主页：框里说来的每一句先过它。`reveal`、`revealed` 带编号；加一句 `writing`。 |
| `editor-kit/src/frame/writing.ts`（新增）、`inside.ts`、`inside-dom.ts`、`host.ts` | 人在外框的输入框里写着时，网页叫 `focus()`、`select()` 不起作用；绕过去的由外面放回，抢个没完的停掉；留话框收掉了放不回去的，不算网页抢。 |
| `html-editor/src/page.ts`、`main.ts`，`runtime/src/capabilities.ts` | 滚过去的答话认编号，晚到的不算给后面那一回；停掉的原因多一个 `keyboard`，停的时候说一句。 |
| `html-editor/src/pointing.ts` | 走圈有一步出了错，后面的照样走得动。 |

## 2026-12-26：Mac 上开始用网页就告诉外框，在指的时候左上、右上让开

外框改成整套一起收（见它自己那一节）。网页在框里，往下滚、点进输入框、按 ⌘\ 外框都看不见，由框里的手说、编辑器转告。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside.ts`、`inside-talk.ts` | 滚轮、键盘往下一共滚过 48px（只看主要滚的那一层，往回滚的减掉），鼠标点进输入框、能打字的地方，也说 `swiped`；⌘\ 网页没用掉的说 `tuck`。自己那几条样式里重复的去掉，画出来一样。 |
| `html-editor/src/fingers.ts`、`still-fingers.ts`、`chrome/mount.ts` | 换成 `motion.swiped()`、`toggleTucked()`；Mac 上在指的时候滚不叫；iPhone 上照旧只认手指划的，接着键盘、触控板滚的不算。静态样子也一样报；影子树里的滚动原来传不出来，惯性没停时按一下会当成点了空处，一起修了。 |
| `html-editor/src/chrome/point.ts` | 在指时叫 `motion.aside()`；外框整套收起时把指的放下。 |

## 2026-12-26：网页上几个字的标记不盖后面的字；存下的锚换新以前也不说没了

几个字的标记原来齐着它们的右上角、尖角朝左上，正好盖住后面一个字。改成和白板一样：在右上、尖角在左下。贴着选中的条原来只让开同一处的标记，现在附近的都让开（里面几个字的、调整的滑杆）。
直接改文件时，存下的批注由模块换锚，过一会儿页面才拿到；旧锚自己认不出的，中间会闪一下「原来那一处没了」。页面先照同一套算法自己跟上。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside-pins.ts`（新增）、`inside.ts`、`package.json` | 标记摆在哪的几个数，手和外面用同一份；几个字的另用一组，标记多一个 `few`。导出 `./frame/pins`。 |
| `html-editor/src/pins.ts`（新增）、`page.ts`、`chrome/point.ts`、`skin.ts`、`remarks.ts` | `page.pins()`、`pinRects()`：各路画着的标记现在占着哪几块，选中了才量，贴着的条照它让开（`remarks.marks()` 没人用了，去掉）。旧锚认不出时先照 `tools.kept()` 画，模块交来新的就换掉。 |
| `runtime/src/capabilities.ts` | `PageTools` 加 `kept`：文字变了以后，模块会把存下的锚换成什么。 |

## 2026-12-25：iPhone 上划了藏、点空处出来，网页里也一样

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside.ts`、`inside-talk.ts` | 框里的手报手指按下、划过 8px；按了一下多说点到的是空处、分不清，还是别的。滚到哪、最多到哪（`scrolled`）没有人要了，去掉。 |
| `editor-kit/src/frame/inside-uses.ts`（新增）、`package.json` | 点得动的是哪几样，框里的手和静态样子用同一份；导出 `./frame/uses`。 |
| `html-editor/src/fingers.ts`、`still-fingers.ts`（新增）、`chrome/mount.ts`、`page.ts` | 把手指的动静换成外框的「划了」「点了空处」；分不清的等一秒。没在跑、画着静态样子的时候自己看手指。Mac 上四角的收起也接上，按网页自己的一份记着。 |

## 2026-12-25：网页里几个字的批注，描到那几个字

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside-few.ts`（新增） | 用到才送进框的一段：在那样东西里找到这几个字，一行一个框，跟着折行、滚动、改动走；找不到时描它整个。 |
| `editor-kit/src/frame/inside-talk.ts`、`inside.ts` | `Target` 加 `few`（第几个字起、哪几个字），`add` 多一种 `few`；量位置、滚过去时照那一段说的那一块，标记也贴着它。 |
| `html-editor/src/skin.ts`、`spot.ts` | `.ring.few` 自己不描边，里面一行一个 `<i>` 描；还选着字的时候照旧跟着它们所在的那一样。 |

## 2026-12-25：网页上一样东西的样子由谁决定，说一句时带上

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside-why.ts`（新增） | 问到才送进框的一段：走一遍正在用的样式表，算哪条声明赢、跟着外面哪一层、用到的变量、换个状态是谁、改它动几处。读不到的样式表照网页正用的地址另取一份，不带凭据。 |
| `editor-kit/src/frame/inside-talk.ts`、`inside.ts` | 加 `add`、`why` 两句问话和 `added`、`why` 两句答话；手在自己的影子根里跑送进来的那段。 |
| `editor-kit/src/frame/inside-dom.ts` | 导出取原型上方法的两个帮手，各个常量标上没有副作用，用不到的不进送进框的那一段。 |
| `editor-kit/src/collab/comments.ts` | 适配器可以给 `look`：留话框、卡片打开时先问，`create`、`reply` 时带上。没给的（白板、文档）照旧。 |
| `html-editor/src/looks.ts`（新增）、`page.ts` | `page.why(锚)`；说一句时附上那时网页上的样子，最多等 300 毫秒，没有就不带。 |
| `runtime/src/capabilities.ts` | `CommentMessage`、`CommentCreate`、`CommentReplyOptions` 加 `look`（`CommentLook`）；`PageView` 加 `why`（`PageWhy`）。 |

## 2026-12-25：网页编辑器

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `html-editor/`（新增） | 整页打开一份 `.html` 的界面：网页占满、在客户端的隔离框里跑，外框、批注、版本叠在上面。各路怎么接见它的 `README.md`。 |
| `html-editor/src/tune.tsx`、`panel.ts` | 网页的「调整」：试着看、采纳、角上的小滑杆、贴着选中那条和批注小卡片打开面板（经 `desk.panels`；选中的和面板管的地方套着也算，`PageTools.relation`）；小滑杆和批注标记一样跟着眼睛（`desk.eye`）；管整个网页的面板角上气泡和小滑杆都不画（`PageTools.wholePage`）；调整停右边要给网页留够 640。 |
| `runtime/src/capabilities.ts` | 加 `page` 能力的类型（`PageCapability`、`PageView`、`PageState`、`PageShown`、`PageTools`）；`PageTools` 有 `words`（选中的几个字）、`same`（两个锚说的是不是同一处）；看旧版本用的比对、放回一样、往文件里写一次（`rewrite`）；点了不是网址的链接（`linked`）。 |
| `html-editor/src/versions.ts` | 看旧版本：和现在比时点按归我们，不一样的几样描出来、一处处走，点中一样能恢复；描不出的写一句；读不出来的盖上一句。Esc 一下放一样（点中的、在比着、回到现在），接在 `chrome/point.ts` 那一串的最后；贴着选中的那一条只有一个位置，`point.ts` 只清自己放上去的。 换不了的分开说：没有这一样了、分不清哪一处是它、会动到旁边的；点中时底边也说，不只写在悬停提示里。 |
| `html-editor/src/focus.ts` | 焦点：眼前露着的行、选着的一处或几个字报给模块；助手指着的几处圈在网页上（框里画圈，那句话在框外）。Esc 排在最后收它。 |
| `editor-kit/src/frame/inside.ts`、`inside-talk.ts` | `listen` 多一样 `seen`：人停下来以后说眼前露着哪几样；`pressed` 带上按在哪里（`at`）。 |
| `editor-kit/src/focus/pointed.ts` | 加 `tap`：内容在另一个框里的，点了哪里由编辑器转告；`cornersAway` 也交出去。 |
| `html-editor/src/notices.ts`、`status.ts` | 出事的几句分两处：底边上方一直留着的只有一个位置，几路按要紧的先后说一句（上次卡住了、Coda 太旧、停了，和现在比描不出来的）；素材没载入放在名字旁，宿主有要人办的先说宿主的。 |
| `html-editor/src/look.ts` | 看手机版：网页收成 390 宽居中，按文件记着。 |
| `html-editor/src/links.ts` | 网页里的链接指着旁边别的文件：照 `follow-link.ts` 在本页换过去。 |
| `editor-kit/src/frame/{boot,talk,run,still}.ts` | 点了不是网址、不是 `#…` 的链接也告诉页面一声（`link`）；白板的网页卡片不接，和以前一样不动。 |
| `editor-kit/src/collab/text-version.ts` | 从 `markdown-editor/src/chrome/describe.ts` 搬来：文档、网页的一版「改了什么」同一句话。 |
| `editor-kit/package.json` | 导出 `./frame/inside`：框里的手说话的形状（`src/frame/inside-talk.ts`，只有类型）。 |

## 2026-12-25：焦点——人看着哪、选着什么报给助手，助手指着的几处画出来

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | 新增 `FocusCapability` 和 `Sight`、`PointedSpot`；能力表多一项 `focus`。 |
| `editor-kit/src/focus/`（新增）、`editor-kit/package.json` | 助手指着的几处怎么画，不认识格式：`pointed.ts` 画圈、贴着的一小句、边上能点的几条，点别处收掉；`place.ts` 算摆在哪（避开浮着的东西、正打字的那一行；边上那一条沿边放不下时往里让一行）；`styles.ts` 样式。编辑器只交一份 `PointSurface`。包多一个出口 `./focus`。 |
| `whiteboard-editor/src/collab/focus.ts`（新增）、`collab/index.ts`、`services/session.ts`、`styles.css` | 白板接上两半：眼前的范围和元素、选中的元素或格子或几个字；指着的元素画圈，两头都连着东西的箭头按画出来的那条线算。看旧版本、套着面板的效果时不画。 |
| `whiteboard-editor/src/services/keyboard.ts` | Esc 没有别的可退时收掉助手指着的。 |
| `markdown-editor/src/pointing.ts`（新增）、`document.tsx`、`main.ts`、`styles.css` | 文档接上两半：露着第几行、选着哪段字；指着的字加底色，跟着正文走，组字时先不动标记。 |
| `markdown-editor/src/{sheet,preview,old-view}.ts` | 两种看法各加：标几段字、一段末尾的空处、露着第几行到第几行；旧版本也说露着哪几行。 |
| `markdown-editor/src/{tune.tsx,tuning.ts}` | 套着哪块面板的效果时带上它的标题。 |
| `whiteboard-editor/src/collab/{flash-who,flash}.ts`（新增）、`collab/{index,focus}.ts`、`styles.css`、`runtime/src/capabilities.ts` | 助手刚改过的元素外圈闪一道细的，3.2 秒淡掉，和文档「刚改过的行」一样长。只认助手的、正在发生的改动：没连上时错过、现在补来的由宿主标上 `missed`，不闪。正指着的、手里拖着和打着字的让开；看旧版本、套着面板的效果时不闪。一起改的画成一条路径，只画眼前的。 |
| `markdown-editor/src/{marks,changes,editor}.ts`、`document.tsx`、`runtime/src/capabilities.ts` | 文档「刚改过的行」也只亮正在发生的：没连上时错过、现在补来的由宿主标上 `missed`，不亮；看着旧版本时改到的不亮，正亮着就去看旧版本的当场灭，回来都不再亮。 |
| `editor-kit/src/focus/{pointed,styles}.ts` | 和收起、滑动隐藏合到一起：外框让开的那几块底下算露着的，指示照着摆；细条和它长出来的「展开」、那一句「助手回了一句」照样让开。手机上藏着四角时，点空处只把四角放出来，指着的不收；点到别的东西照旧收。 |

## 2026-12-25：网页放进客户端的隔离框里跑，这一套抽成一个包

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/`（新增）、`editor-kit/package.json` | 一份网页从静态样子到跑起来的全部，不认识白板。`PageFrame.tsx`、`frame.css` 是组件和样式；`start.ts` 起跑；`still.ts` 静态样子；`boot.ts` 引导脚本和把它加进网页的办法，模块用同一份源码；`talk.ts` 口子上说的话；`guards.ts` 说得太多、不回话、跳走了怎么办；`keyboard.ts` 键盘归谁；`key.ts` 内容的指纹。`start.ts`、`still.ts` 从白板的 `elements/embed-start.ts`、`embed-still.ts` 搬来，引导脚本、几种防护从 `elements/embed.ts` 搬来。 |
| `whiteboard-editor/src/elements/embed.ts`（删） | `srcdoc`、`EMBED_CSP`、按平台补的策略都不要了：隔离由客户端的框保证。 |
| `whiteboard-editor/src/elements/HtmlView.tsx`、`embed-control.ts`、`elements.css`、`styles.css` | 只留白板自己的事：选中了才点得进去、键盘还给白板、缩放、停掉记在哪、状态存到哪；其余用 `PageFrame`。 |
| `whiteboard-editor/src/elements/embed-state.ts`（新增） | 卡片存下的状态写进白板（从 `HtmlView.tsx` 分出来）。 |
| `whiteboard-editor/src/services/{old-version,version-history,link-card}.ts`、`state/{shown-board,reset}.ts` | 看旧版本时带着版本号，卡片跑那一版的那一份；`link-card.ts` 导出打开链接的那一步。 |

## 2026-12-25：链接照 Coda 现成的规矩打开

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `protocol/src/link-target.ts`（新）、`protocol/src/index.ts`、`protocol/package.json` | 认链接的一处纯函数：写成什么样、去哪一类（网页、`coda://`、邮箱、本页的一处、工作目录里的文件）、相对路径按哪个文件夹拼、标题和行号怎么找、人手打的字认不认成文件。白板内核、两个编辑器、批注共用。 手打的 `.html`、`.htm` 也算工作目录里的文件。 |
| `runtime/src/capabilities.ts` | `links` 能力改成收认好的链接：回答要说的一句、本页要滚到的一处；换过来时带的那一处只给一次。 |
| `editor-kit/src/follow-link.ts`（新）、`index.ts`、`package.json`、`chrome/{index,mount,styles}.ts` | 点了链接以后的几句话一处写；点链接换过来、不用宿主返回的地方，名字前面有一个「回到 X」。 |
| `whiteboard-core/src/{links,anchors}.ts`、`text/{inline-markdown,links}.ts` | 链接卡、图片链接、文字里的链接收 `coda://`、`mailto:`、相对路径，按写的原样存。 |
| `whiteboard-editor/src/services/{link-card,actions,clipboard,deep-links}.ts`、`elements/{links.ts,PassiveLink.tsx,CardViews.tsx,describe.ts,rich-text.ts}`、`ui/{LinkCard.tsx,selection-links.ts}`、`collab/comments.ts` | 白板上按类别打开和说明链接；链接框里手打的文件路径不补 `https://`；换过来带着元素时跳到它。 |
| `markdown-editor/src/{preview,document,old-view}.ts(x)`、`remarks.ts`、`chrome/bar.ts`、`package.json` | 预览和旧版本里的链接照同一套：打不开的只剩字，只有网页地址写进 `href`；`#标题`、`#L12` 滚到那一处。 |
| `editor-kit/src/collab/cds/{comment-links.ts（新）,markdown.tsx,comments.css,comments-css.ts}`、`collab/{CommentViews.tsx,CommentList.tsx,comments.ts,talk.ts}` | 批注气泡里 `[字](地址)` 和裸的 http、https、coda 地址能点，相对路径从工作目录根算；「编辑」点得到的范围 Mac 24、手机 44；「全部批注」里带一句话的那一行另起一行写全。 |

## 2026-12-25：批注里自己写的话，没发给助手之前能改

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/comments.ts`、`CommentViews.tsx` | `canEdit` 收整条批注：是人写的、还没到助手手里（`sent`）才给「编辑」。原来拿作者名和界面的叫法比，两边对不上，这个按钮从来不出现；现在按身份认。 |
| `runtime/src/capabilities.ts` | `CommentMessage` 加 `sent`（模块照账算出，不存）、`CommentAuthor` 加可选的 `id`。 |

## 2026-12-25：白板上几处点了没用的东西

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/services/link-card.ts`、`services/session.ts`、`elements/links.ts`、`ui/LinkCard.tsx` | 网页链接经宿主的 `links` 能力交给系统浏览器，打不开时弹「打不开这个链接」和原因；原来走 `window.open`，真客户端里点了没反应。元素的「复制链接」只拷 `#element=<编号>`；原来拷出的是视图的内部地址。 |
| `ui/src/link-card-view.tsx`、`ui/src/index.ts` | 删掉整份 `link-card-view.tsx`（上游富文本里的链接卡和只读链接卡）和它的再导出：没有地方用它，里面的打开链接还走 `window.open`。 |
| `whiteboard-editor/src/lib/media.ts`、`services/files.ts`、`chrome/act.ts` | 没有上传能力，选文件框、拖入、粘贴不再收视频，拖、贴进来时说「白板放不了视频」。 |
| `whiteboard-editor/src/elements/{MediaViews.tsx,elements.css}`、`chrome/{selection,facts,read,tools,blocks,draws,icons}.ts(x)`、`chrome/tools.css`、`services/{keyboard,announce}.ts`、`tools/select.ts`、`state/reset.ts` | 文件里已有的视频元素只画封面和「视频放不了」，元素照旧留着；去掉播放键、进度和声音、按键播放。 |
| `whiteboard-editor/src/ui/VideoControls.tsx`、`elements/video-playback.ts`（删） | 只服务于视频播放。 |
| `whiteboard-editor/src/ui/{StickerGlyph,StickerPicker}.tsx`、`styles.css`、`lib/noto-emoji.ts`（删） | 表情贴纸直接画系统表情；原来每个先去外网取图，被拦下再退回。 |

## 2026-12-25：网页卡片跑不起来时显示静态样子，卡死过的先不跑

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/start.ts`（新增） | 框起不起得来只看它说没说话，晚到了也变活；一张载入完才起跑下一张，跑之前先经 `frames` 能力记一笔，稳定后划掉，上次没划掉的先不跑。换白板时从头来。 |
| `editor-kit/src/frame/still.ts`（新增） | 静态样子：同一份网页净化后画在影子树里，不跑脚本、不去取外面的东西，样式不漏到外面；数出有几个外部文件没加载；链接交给系统的浏览器。用 DOMPurify 3.5.2（MPL-2.0 或 Apache-2.0，和 `markdown-editor/` 同一版），锁在 `build/package.json`，许可原文随产物放在 `licenses/`。 |
| `whiteboard-editor/src/elements/HtmlView.tsx`、`elements.css` | 框活了才换上，之前和跑不起来时是静态样子；下面一行小字说为什么没在跑、有几个外部文件没加载；卡住过的带「仍要运行」。底色跟着深浅走。 |
| `editor-kit/src/frame/boot.ts` | 不再按字面拒绝整张网页（原来的 `embedRefusal`）；内容高过卡片时能滚，不再裁掉；没写底色的网页垫上它自己那套深浅的底。 |
| `whiteboard-editor/src/elements/embed-control.ts` | 没有框在跑的卡片，回车按普通元素处理。 |
| `whiteboard-editor/src/services/viewport.ts` | 滚轮落在影子树里滚得动的内容上时归它，不带走白板。 |
| `whiteboard-editor/src/state/reset.ts` | 卸下白板时把起跑也收掉。 |

## 2026-12-25：文件不在了时不恢复一段

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/old-version.ts`、`document.tsx`、`chrome/{editor,tools}.ts`、`choices.ts` | 看旧版本时文件不在了，「恢复这一段」灰着、写明原因，摊开的「换掉现在这一段」「两段都留」收起来；点到了也不写，说同一句。原来只写进编辑器就说恢复了，其实没进文件。文件回来又能点。 |
| `runtime/src/capabilities.ts` | `TextState` 加 `gone`：文件不在了，宿主还收着字，但写不进文件。 |

## 2026-12-25：打字时外框不跟着重画

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/halves.ts` | 右上两颗的数没变就不再交给外框。原来每打一个字、每挪一下光标都重交一次，外框（名字、右上、底边）跟着整个重画、重量一遍尺寸。 |

## 2026-12-25：藏了批注标记以后，程序自己打开的卡片不把它们放出来

## 2026-12-25：打开批注时一次滚到引着的字

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/comments.ts` | 存完一条、标成已处理没办成时，卡片是程序自己打开的：记一笔 `activeByItself`；人点开的不带。 |
| `editor-kit/src/collab/side-panels.ts` | 藏着的标记只在人动手的那一下回来：开始写、发出去、点开一条。发出去以后、存完以前藏的，存完时卡片照样打开，标记还藏着（原来会跟着冒出来，网络越慢越容易碰上）。 |
| `markdown-editor/src/remarks.ts` | 把引着的字带到眼前时一次量准、滚到位（`sheet.put`），不再隔几帧反复量、反复滚：机器慢时这中间人已经滚走了，会被拉回来，收起时还跳回打开前的地方。 |

## 2026-12-25：换上效果当场滚到位

## 2026-12-25：点一下以后程序滚的不藏四角；压在底边下面的批注气泡照样看得见；旧版本那条的时间不再像按钮

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/effect.ts` | 换上、换掉、收起效果时当场量好行高、滚到位，不等下一帧：机器慢时一帧能隔上一两百毫秒，这中间人滚过的会被拉回去。 |
| `editor-kit/src/chrome/swipe.ts`、`chrome/mount.ts` | 手指抬起以后那 150 毫秒的滚动，只在这根手指拖过（离落点超过 8px）或浏览器接管了它时才算人滚的。原地点一下接着程序滚，四角不再藏。 |
| `editor-kit/src/chrome/place.ts`、`chrome/mount.ts` | 批注气泡指的那段字压在底边条或顶上那排下面时照样摆出来（原来整张设成看不见，点图钉像没反应）；整个出了画面才收。 |
| `editor-kit/src/chrome/index.ts`、`chrome/items.ts`、`chrome/mount.ts`、`chrome/styles.ts` | 看旧版本那一条中间的时间只是一段字：不画成按钮（原来有悬停底色和手形，点了没事）。 |

## 2026-12-24：白板上对几个字、对一格说一句

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-core/src/text/part-text.ts`（新）、`index.ts` | 部件地址（便签、形状、文字的字；表格一格）换成画出来的字，模块和编辑器共用；一格叫「行 · 列」。 |
| `runtime/src/capabilities.ts`、`markdown-editor/src/keeper.ts`、`tracker.ts` | 文字锚换新的时候带上当初说的原话。 |
| `whiteboard-editor/src/elements/said-pieces.ts`、`surface-words.ts`、`drawn-words.ts`（新）、`markup.tsx`、`elements.css` | 画出来的第几个字和存着的字、屏上的节点互相换算；有批注、查找命中的字拆段上底色，格整格铺浅色。 |
| `whiteboard-editor/src/elements/BlockViews.tsx`、`CardViews.tsx`、`TextEditor.tsx` | 便签、形状、文字、分区标题、表格的格接上底色；打字时用 CSS 高亮画。 |
| `whiteboard-editor/src/collab/said.ts`、`row-spots.ts`（新）、`comments.ts`、`CommentPins.tsx`、`comment-places.ts` | 哪几个字、哪一格要上底色；标记站在元素边上、和那一行齐；「原来说的那一格已经删掉了」；标签引的字按画出来的算。 |
| `whiteboard-editor/src/find/board-find.ts`、`find-dom.ts`、`find.css` | 查找命中走同一套拆段，不再用 CSS 高亮。 |
| `whiteboard-editor/src/services/session.ts`、`runtime/src/capabilities.ts` | 多一项 words：部件里画出来的字，和模块同一份代码。 |
| `editor-kit/src/collab/said-note.ts`（新）、`index.ts`、`comments.ts`、`CommentViews.tsx`、`cds/comments.css`（连同 `comments-css.ts`） | 卡片上「原来说的是「……」」那一行。 |
| `editor-kit/src/collab/pins.ts`、`CommentViews.tsx` | 标记可以停在元素旁边（左右两侧），挤在一起往外叠。 |
| `markdown-editor/src/remarks.ts` | 文档的卡片带同一行。 |
| `editor-kit/src/collab/comments.ts`、`CommentViews.tsx`、`cds/comments.css`（连同 `comments-css.ts`）、`whiteboard-editor/src/collab/comments.ts` | 指着部件的批注，卡片标题放不下时折成两行，引的字看得见。 |
| `editor-kit/src/collab/talk.ts`、`CommentList.tsx`、`cds/comments.css`（连同 `comments-css.ts`） | 「全部批注」里这类批注的位置单占一行，不再挤在 7 个字宽的一列里。 |
| `whiteboard-editor/src/collab/part-label.ts`（新）、`said.ts`、`markdown-editor/src/titles.ts`（新）、`remarks.ts`、`RemarksView.tsx`、`editor-kit/src/collab/said-note.ts`、`comments.ts`、`CommentViews.tsx`、`CommentList.tsx`、`talk.ts` | 指着字的批注，标题按现在找得到的字画（存下的不改写）；字没了用存下的那句，下面只说改掉了。 |
| `markdown-editor/src/remarks.ts`、`document.tsx` | 取批注现在指着的字只取那一段（`slice`），不把整篇拼成字符串：1 MB 的文档带 20 条批注时，打字每键主线程的活曾是平时的近四倍。 |
| `whiteboard-editor/src/collab/say-words.ts`（新）、`say.ts`、`comments.ts`、`CommentPins.tsx` | 对几个字、对一格起一条批注：打字时的选区换成部件里的字，格子按屏上位置认；发之前等模块收下正文、锚跟一步。留话框在按下那一刻画出来并拿到焦点，然后收掉打字。 |
| `whiteboard-editor/src/collab/say-words.ts` | 指字那一句发出去之前等正文存上，最多 10 秒，和文档里建批注一样。原来跟着那一批写的时限走，断网时要等四十多秒才说没存上。 |
| `whiteboard-editor/src/chrome/selection.ts`、`act.ts`、`facts.ts`、`menus.ts` | 打字时选中条也出「说一句」；右键、长按一格有「在这里说一句」。 |
| `editor-kit/src/chrome/mount.ts`、`styles.ts` | 贴着选中的那一条放不下时收紧间距（按钮不缩小）。 |
| `editor-kit/src/collab/composer-focus.ts`（新）、`CommentViews.tsx`、`index.ts` | `focusComposer`：按下那一刻里把焦点放进正在写的那一框。 |

## 2026-12-25：打开时底边少盖一截；「全部批注」输入框的细线露全

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/lib/opening.ts`、`chrome/tools.ts` | 从左上角摆起时，内容只伸进底边那一条不超过上面留的那点空，就往上挪这么多。让位时多留的 24 提成 `FOOT_ROOM`，两处共用。 |
| `editor-kit/src/collab/CommentList.tsx` | 画在外框那一块里时，最上面的输入框上面留 4px，细线和贴身那层影子不被裁掉。 |

## 2026-12-24：外框接线修复，没写过的文档打开就是编辑

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/styles.ts`、`collab/cds/{comments,tune-block}.css`（连同 `comments-css.ts`）、`cds/cds.tsx`，`markdown-editor/src/styles.css` | 悬停的样子只给真有指针的，触屏上点完不留灰底；iPhone 右下那一颗的图标摆正（「层」里每行一颗的样式不再用到它身上）。 |
| `editor-kit/src/collab/CommentViews.tsx`、`whiteboard-editor/src/collab/CommentPins.tsx` | 圈起来的一片，批注卡片贴着整片摆，不盖住角上拉大小的那一颗（`drawnArea`）。 |
| `editor-kit/src/chrome/{index,items,mount,state,swipe}.ts` | 贴着出的那一层按谁放上去的来挂和收，换掉别人时先叫它收尾；切面板名字后焦点还在；进旧版本时收起开着的块，右上点开先回到现在；底边三颗再点的办法；组字时的键不当回车、Esc；程序滚的不算；按着的控件被换掉、触摸被取消都算松手；藏着的时候内容变短、滚不出来了就自己回来。 |
| `editor-kit/src/collab/{NearCard,CommentViews}.tsx`、`cds/{layer,cds}.tsx` | 批注卡片只收自己那一张；组字时的 Esc、回车留给输入法；写到一半的再打开，光标在最后。 |
| `editor-kit/src/collab/comments.ts`、`whiteboard-editor/src/collab/AreaGrip.tsx` | 拉大圈起来的那一片，写着的字跟着走（`resizeDraft`）。 |
| `editor-kit/src/collab/{TuneBlock,TuneDock,TunePanel}.tsx`、`editor-kit/src/tune/{body,dock}.ts` | 「想怎么调」里没发的字和批注草稿一样按文件存（`localDrafts`），发出去只清发的那一段；控件拿掉时放开拖动，旧控件动不了新面板；组字时的键不当快捷键。 |
| `whiteboard-editor/src/chrome/{blocks,tune}.tsx`、`chrome/bottom.ts`、`collab/EmptyBoard.tsx` | 画笔、形状、图片再点的办法；链接那一格、空白板的提示不认组字时的键；接上「想怎么调」的草稿。 |
| `markdown-editor/src/chrome/find.ts`、`tune.tsx` | 查找只收自己那一层；接上「想怎么调」的草稿。 |
| `markdown-editor/src/opening.ts`（新）、`document.tsx`、`preview.ts` | 除了标题什么都没写的文档打开就是编辑；人切过预览、编辑的照人的来（只记在这一页里）。 |

## 2026-12-24：「显示批注标记」搬到右上，一颗眼睛

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/mount.ts`、`icons.ts`、`styles.ts`、`index.ts`、`README.md` | 右上最左加眼睛按钮（睁开／带斜线），名字那一层去掉开关。左上不压右上：名字和那句话挤的时候省略，「重试」留在框里。 |
| `editor-kit/src/collab/comments.ts` | 从列表点开已经开着的那一条也算点开，藏着的标记回来。 |
| `markdown-editor/src/chrome/talk.tsx`、`chrome/editor.ts`、`document.tsx`、`main.ts` | 有可藏的标记或正藏着时才交开关。 |
| `whiteboard-editor/src/chrome/talk.tsx`、`collab/CommentPins.tsx` | 同上；藏起来时只藏标记，开着的气泡留着。 |

## 2026-12-24：恢复和批注发送绑定发起时的内容

- `runtime/src/capabilities.ts`、`editor-kit/src/collab/version-viewer.ts`、`whiteboard-editor/src/services/old-version.ts`：恢复使用同一份列表返回的版本和版本头。
- `markdown-editor/src/{paragraphs,old-version,document,main}`、`markdown-editor/src/chrome/{editor,tools}.ts`：旧段与同位置的新段落不像时，在选中条确认替换或留两段。
- `editor-kit/src/collab/comments.ts`、`editor-kit/src/tune/dock.ts`、两个编辑器的 `tune.tsx`：新建、回复、编辑后发送固定文件和收件人；全部发给助手、挪标记失败后重取的列表，换了文件就不再放进来。请重做的状态按收件人显示。
- 方案采纳前后的等待、白板旧版本收尾与建议发送回执核对原来的文件，避免操作换页后新挂上的编辑器。图片选择器随白板卸下，迟到的系统选择事件不再导入。

## 2026-12-24：气泡里画面板的那套代码删掉

面板都在界面外框的「调整」里，带面板的气泡只剩一张指过去的小卡片，和别的气泡一样交给外框摆。原来让那种气泡自己画在内容上、自己让开别的东西的代码没有用处了；下面几节里讲「带面板的气泡」的几处随它一起不在了。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/comments.ts` | 适配器去掉 `useThreadPanels`、`usePanelArea`、`onPanelPlaced`。 |
| `editor-kit/src/collab/CommentViews.tsx` | 去掉气泡里画面板、按面板要改的那片挪气泡、收起回复框、气泡自己接 Esc。 |
| `editor-kit/src/collab/CommentList.tsx`、`list-host.ts`、`react.ts` | 整份那条一律交给外框。提示让位还要知道右边停没停着一块，钩子只剩这一半（`useDockedBeside`）。 |
| `editor-kit/src/collab/comment-layout.ts` | 去掉带面板气泡的尺寸和摆位（`panelCardSize`、`placePanelCard`、`panelDocked`）。 |
| `editor-kit/src/collab/TunePanel.tsx`、`cds/comments.css`（连同 `comments-css.ts`） | 只留那组控件（`TuneControls`）和它们的样式；气泡里的整块面板和它的标题、底栏删掉。 |
| `markdown-editor/src/RemarksView.tsx`、`remarks.ts`、`tuning.ts`、`tune.tsx`、`choices.ts`、`document.tsx`、`styles.css` | 去掉给带面板气泡让地方的那一套：右边一列、正文往左让、宽屏也贴底、等引文带到眼前再摆。 |

## 2026-12-24：调整面板搬出气泡

右上「调整」、滑杆形的标记点一下直接开界面外框的那一块（`docs/design.md`「调整」），批注气泡里不再放面板。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/tune/dock.ts`、`pick.ts`（新增）、`collab/TuneDock.tsx`（新增） | 和格式无关的接线：开哪一块、块开着才开面板、收起就收效果、来新的只改数和点；从标记打开时焦点跟到面板上（Esc 到得了外框）。 |
| `editor-kit/src/collab/TuneBlock.tsx`、`collab/cds/tune-block.css`（连同 `comments-css.ts`） | 按过的按钮做完灰掉或换掉时焦点留在这一块上，撤销键和 Esc 还到得了。 |
| `editor-kit/src/proposals.ts` | `restChanges`：停着的取值在现在的内容上有没有改动，只算不画。 |
| `editor-kit/src/collab/comments.ts`、`CommentViews.tsx` | 适配器多 `usePinPanel`：有没采纳的面板的那条批注，图钉换成滑杆形（`TuneMark`），按它开面板。 |
| `whiteboard-editor/src/chrome/tune.tsx`、`collab/proposal-panel.ts`、`comments.ts`、`index.ts` | 面板接到外框上；视角按那一块让出来的地方挪，不再按气泡。删掉气泡里的面板 `collab/proposals.tsx`。 |
| `markdown-editor/src/chrome/tune.tsx`、`tune.tsx`、`tune-desk.ts`（新增）、`tuning.ts`、`panel.ts`、`document.tsx`、`remarks.ts`、`RemarksView.tsx` | 同上；面板要读、要做的经 `tune-desk.ts` 交给外框那一侧。 |
| `markdown-editor/src/effect.ts` | 指路的按钮避开浮着的左上右上和底边（`--ca-covered-*`）。 |
| `whiteboard-editor/src/chrome/tune.tsx`、`markdown-editor/src/chrome/bar.ts`、`document.tsx`、`tune.tsx`、`tuning.ts` | 选中归某块面板管的东西时，贴着的那一条最前面多一颗滑杆，点了开那一块。 |
| `whiteboard-editor/src/collab/arranged.ts`（新增）、`proposal-panel.ts` | 看着效果时拖过东西，拖前拖后画着的样子经 `artifact.arranged` 交给算法；拖的那几样挪开、撤销了就不带，还原、面板没了就忘掉。窗口里控件失焦不再当成按下结束。 |
| `whiteboard-editor/src/selection/SelectionOverlay.tsx` | 看着效果时，画得窄于 80 像素的不出改大小、旋转的把手和连线点。 |
| `editor-kit/src/collab/cds/tune-block.css` | 窄屏上滚动条不占点按区；紧凑排法里预设上面留出点按区。 |

## 2026-12-24：没确认的改动交给宿主留底

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `live-store/src/engine.ts`、`transport.ts`，`runtime/src/capabilities.ts` | 传输层（`db` 能力）加可选的 `unsent(changes)`：没确认的改动（在途的、攒着没发的，各在哪份文档上改的）变了就说一遍，空的表示都确认了。`db` 能力的这个再收一个 `settle(write, base)`：把一处改动和它改之前的文档都换成写进文件的样子，宿主留底时照这个记。 |
| `whiteboard-core/src/settle.ts` | 新增 `settleWrite`，就是上面的 `settle`：标签去掉首尾空格、删掉的行连涂色一起去掉这些，和模块写进去的一样；模块不收的照原样。见仓库的 `test/view-settle.test.mjs`。 |
| `whiteboard-editor/src/services/sync.ts` | 接上，带上 `settleWrite`；宿主说页面要走了（window 事件 `openartifacts:leaving`）就马上交攒着的改动。 |

## 2026-12-24：和底边、选中条合到一起以后补的几处

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/comments.ts`、`side-panels.ts`、`CommentList.tsx` | 从列表点开一条不再打开批注模式（那个模式里改不了板，底边也没有退出的地方）；藏着的标记照样回来。 |
| `whiteboard-editor/src/collab/comments.ts` | 打开一条批注时先放下手里的画笔、贴纸。 |
| `editor-kit/src/collab/CommentList.tsx`、`ui/src/layout.tsx` | 列表停在右边一列时提示让到它左边，不盖住「全部发给助手」。 |

## 2026-12-24：带面板的气泡让开外框浮着的东西，Esc 先收气泡

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/CommentViews.tsx` | 外框下自己画的气泡（带面板的）：焦点在哪一下 Esc 都先收它（`ca-escape` 和按键两路都接）；窄的时候从「全部批注」点开的先收掉列表。 |
| `editor-kit/src/collab/CommentList.tsx` | 列表在捕获阶段先把 Esc 交给开着的气泡，整份那个写字框不再抢先收掉列表。整份那条带面板的气泡摆在右边停着的那一块左边，让开上下浮着的按钮和工具条。 |
| `editor-kit/src/collab/list-host.ts`（`useChromeRoom`）、`react.ts`、`markdown-editor/src/RemarksView.tsx` | 文档带面板的气泡让开底边的工具条；外框重排了跟着重画，贴底时正文多让出那一截。 |

## 2026-12-24：线程和留话框交给界面外框摆

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/NearCard.tsx`（新增）、`list-host.ts`（`hostNear`）、`react.ts` | 线程、留话框、删掉了的提示交给 `chrome.near`：贴着说的那样东西，整份的停在右上，触屏从底下升起并让到键盘上面，盖住了就把内容往上挪。带面板的气泡照旧画在内容上（面板搬出气泡以前）。 |
| `editor-kit/src/collab/CommentViews.tsx`、`CommentList.tsx`、`cds/comments.css` | 图钉、整份批注按这个画；按图钉、列表里的行不算“点旁边”；卡片在外框的框里不再叠一层影子。 |
| `editor-kit/src/collab/comments.ts` | 「全部批注」打开时重新取「发给」的清单。 |
| `editor-kit/src/collab/cds/layer.tsx` | 卡片里自己用掉的 Esc 不再转告外框。 |
| `whiteboard-editor/src/chrome/talk.tsx`、`collab/CommentPins.tsx`、`AreaGrip.tsx`，`markdown-editor/src/chrome/talk.tsx`、`RemarksView.tsx` | 接上。 |
| `editor-kit/src/collab/restore-points.ts` | 「回到这条之前」按卡片现在的样子读：多了一句、助手开始新一轮时，上一轮读到的版本不先露出来。 |
| `editor-kit/src/collab/CommentList.tsx`、`cds/comments.css` | 焦点在列表里时 Esc 先收外框开着的那一层，再收列表；矮的地方列表至少露两行，挤不下整块滚；线程卡顶上那一行 36px。 |
| `markdown-editor/src/RemarksView.tsx` | 带面板的气泡不摆到右上那几颗底下。 |
| `whiteboard-editor/src/services/agent.ts` | 批注交给助手不记成一次提问：之后助手的改动不进人的撤销栈，要退回从卡片上回到之前。 |

## 2026-12-24：去掉「向助手提问」

对助手说话只剩批注这一个入口。路径相对 `packages/whiteboard-editor/src/`，另注明的除外。

| 文件 | 改动 |
| --- | --- |
| `collab/AskPanel.tsx`、`asks.ts`、`ask-status.ts`、`ask-group.ts`、`ask-marks.ts`、`ask-snapshot.ts`、`area-pick.ts`、`attached-files.ts`、`state/ask.ts`（删除） | 提问面板、框选提问、范围框和请求标记、底部状态条、随提问带的文字附件。 |
| `collab/view-context.ts`、`board-issues.ts`、`moving.ts`（删除）、`current-view-context.ts` | 随提问交出去的视图上下文没有别的用处；只留批注发给助手时带的那一点（看着哪里、选中什么）。 |
| `collab/claim-frames.ts`、`claims.ts`、`hooks.ts`、`activity-labels.ts` | 认领框一律用助手的颜色：「这一页的请求」不再存在，连同它的认领、按提问第一个动词起的标签。 |
| `collab/say.ts`、`ui/ContextMenu.tsx`、`ui/Toolbar.tsx`、`tools/select.ts`、`collab/empty-tips.ts`、`tip-scenes.ts` | ⌘K 对选中的说一句，没选中就对整块说；右键「询问助手」换成「说一句」；底栏的提问按钮、⌘ 框选提问去掉；空白板的提示改说批注。 |
| `services/files.ts` | 放不进白板的文件只提示「这种文件放不进白板」。 |
| `services/agent.ts`、`collab/ideas.ts`、`editor-kit/src/collab/comments.ts` | 编辑器不再自己接管「发给助手」（`sendToAgent`、`sendAll` 两个适配项去掉），只在交出时记一笔（`handing`），助手随后的改动仍能整个撤回；只放进了会话输入框的，提示照实说。 |
| `lib/regions.ts`、`services/regions.ts`、`styles.css`、`collab/collab.css`、`chrome/interim.css`、`editor-kit/src/agent.ts` | 跟着删掉的分区、样式和措辞。 |

## 2026-12-24：批注界面——全部批注、线程、留话框，写到一半的话不丢

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/comments.ts` | 写了一半的话按处记：新批注一处一份（`drafts`）、回复框一条线程一份、改了一半的话一句一份，经适配器的 `draftStore` 记着，刷新页面还在；只有打字和发成功能改它们。适配器加 `same`、`draftStore`、`openPanel`。开着的那条在别处删掉了记在 `gone`。跟着 `recipients`、面板清单和送达状态走。 |
| `editor-kit/src/collab/talk.ts`（新增） | 数字、线程底下那一行、全部批注的两段、发给谁。 |
| `editor-kit/src/collab/CommentList.tsx`、`CommentViews.tsx`、`cds/comment-card.tsx`、`cds/comment-composer.tsx`、`cds/comments.css`、`cds/comments-css.ts`、`cds/cds.tsx`、`TunePanel.tsx` | 全部批注：整块的框常开、列表、已处理收在最下面、全部发给助手、发给谁的单选。线程卡片：已处理、删除、关闭直接摆着，没有 ⋯；带面板的是一张小卡片。留话框：箭头发给助手，「先记下」只记下。没人用的旧卡片部件和样式删掉。 |
| `editor-kit/src/collab/restore-points.ts` | 「回到这条之前」现在直接摆在卡片上，等这次打开读回来才露出，不拿上一轮记着的版本。 |
| `runtime/src/capabilities.ts` | `comments.delivery`：每条交出去以后送到没有。 |
| `whiteboard-editor/src/collab/comments.ts`、`say.ts`、`CollabChrome.tsx` | 同一样东西再说一句接着写；东西删掉了，那段话在列表里接着写。 |
| `markdown-editor/src/remarks.ts`、`RemarksView.tsx`、`keeper.ts`、`posting.ts`、`choices.ts`、`document.tsx`、`main.ts` | 同一段字再说一句接着写；每处写了一半的在正文边上有标记；点别处收起开着的气泡，字留着。「全部批注」开着时气泡都让到它左边。 |

## 2026-12-24：文档的底边、选中条、旧版本接到外框上

规矩见仓库的 `docs/design.md`。路径相对 `packages/markdown-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `chrome/tools.ts`、`chrome/versions.ts`、`chrome/editor.ts`、`main.ts` | 底边、选中条、手机上贴着键盘的一排、版本列表、看旧版本那一条都交给外框。文档没打开时也挂着，要什么现问（`Desk`）。换掉骨架里薄的那份。iPhone 上批注的气泡开着时底下那一排让开，不压着它。 |
| `chrome/bar.ts` | 窄的时候链接、列表、粗体依次收进「标题」那一层；预览里选了字多一颗「复制」。 |
| `paragraphs.ts`（新增） | 正文切成一段一段（列表每项、表格、代码块各算一段），新旧两份对起来；`putBack` 认旧的几段现在在哪、放回去改哪几处，认不准的不写。 |
| `old-version.ts`（新增） | 交给公用控制器的那几样：先把打了一半的存一次再看；「恢复这一段」写进现在的正文，算普通的一步，能撤销。 |
| `old-view.ts`（新增） | 那一版的正文，只读，盖在现在的上面；滚到哪认内容；点一段、选几个字就选中那几整段；「和现在比」用看效果的那套记号。 |
| `effect.ts`、`preview-marks.ts`、`preview.ts` | 画记号的几个函数拿出来给旧版本用；占位上写什么由调用的一方给。 |
| `sheet.ts` | 顶上留多少白按正文的内边距算，不再写死；加「滚到这么高」「这一点是哪一段」；旁边停了一块、变宽变窄时眼前头一段留在原处。 |
| `document.tsx` | 预览、编辑的切换归文档自己；光标、键盘、选中的字都让开外框盖住的地方；切到编辑时光标放在眼前。看着旧版本时现在的那份照收，画面不动。 |
| `remarks.ts`、`RemarksView.tsx` | 选了字以后的那颗「说一句」挪到选中条上。看旧版本时标记和气泡收起，列表留着，点一条就回到现在。 |
| `find.ts`、`chrome/find.ts`（新增） | 找字：底边一颗「查找」，⌘F 也开；边打边数，前后走。预览里找画出来的字，编辑里找源码；`sheet.ts`、`preview.ts` 各自标出来、滚过去。 |
| `styles.css` | 正文的头尾按 `--ca-covered-*`、键盘的高度留白，最后一行滚得到浮着的按钮上面。 |
| `Versions.tsx`、`folded.ts`、`chrome/interim.css` | 删掉：旧版本面板、它的对比、过渡样式。 |

## 2026-12-24：刚给的面板不说变过；紧凑排法按这一块自己的高度

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `Proposal` 多一个 `givenVersion`：给它那一刻内容是第几版（以前存下的没有）。 |
| `editor-kit/src/proposals.ts` | `movedSince`：给了以后内容变过没有（没记版本的算变过）。默认取值就会改内容的面板，打开时直接画出效果（不写）：给了以后内容又变过、采纳过的不画；没动控件就关掉的不当成人拨过。先在旁边试算，改得出东西才算数：改不出时面板、画面、批注标记和视角都和以前一样；试算的工夫人拨过、还原了，这次结果丢掉。气泡里的面板也走这一段。「刚才那次没写进去」这句只在人看过以后收（拨控件、再采纳、关掉）：读不到、重算、换效果都不顶掉它，和读不到、算不出来的那句一起显示；别的窗口采纳了同一块也照样说。点「采纳」就锁住控件，要等画面跟上的（网页）也在锁里等（`drawn`），写进去的是点的那一档。 |
| `whiteboard-editor/src/collab/proposal-panel.ts` | 估「要让开哪儿」的那几次试算排在打开时的试算后面（沙盒一次只算一个）。打开时的试算画出来后视角跟过去；气泡这时才量好的，先停住自己还在走的滑动，关掉仍回到打开前。 |
| `editor-kit/src/tune/body.ts` | 「内容变过」要停着的取值算得出改动、并且内容比给面板时新。 |
| `editor-kit/src/tune/fit.ts`（新增）、`collab/TuneBlock.tsx`、`collab/cds/tune-block.css` | 紧凑排法不再看页面高度：先按完整的排，放不下才收紧（`data-compact`）。触屏或很窄时最后一根滑杆的点按区留在内容区里，不算进「放不下」。 |

## 2026-12-24：白板的底边、选中条、右键、旧版本接到界面外框上

规矩见仓库的 `docs/design.md`。路径相对 `packages/whiteboard-editor/src/`。旧的底栏、缩放条、选中条、右键菜单、版本面板都删了，每样东西只在外框的一处。

| 文件 | 改动 |
| --- | --- |
| `chrome/tools.ts` | 什么时候重算、交给外框；贴着选中的那一条在画面上的位置；外框盖住多少；停了一块以后把正在弄的那样挪回眼前。提示条放在底边上面，不压着它（`--toast-foot`，原来没有人设）；iPhone 上开着批注气泡时照原来的低处，正好在气泡下面。右键和「⋯」里办一件事就收，开关和几个里挑一个的留着。 |
| `chrome/read.ts`、`chrome/act.ts`、`chrome/draws.tsx`、`chrome/hints.ts`、`chrome/panel-of.ts`、`chrome/layer-thumb.tsx`（新增） | 从各处状态拼出快照；每一条命令对着现成的一个动作；要自己画的几块挂进外框；底中一闪的几句（助手加了东西、跳过去了可以回来、缩放到多少）；元素有没有面板由「调整」那一路接；图层的小图。 |
| `chrome/bottom.ts`、`chrome/facts.ts`、`chrome/rows.ts` | 画笔加细、中、粗三档和一块橡皮（整笔擦）。iPhone 的 ＋：常用五样带字，形状两排只有图标，贴纸一行横着滑。 |
| `chrome/versions.ts` | 看旧版本的列表和底边那一条用公用的；选中变过的几样时，贴着它的条上是「恢复这一样」。 |
| `tools/select.ts`、`tools/touch.ts` | Mac 拖空白处平移，⇧ 拖框选（2026-12-29 起拖空白处是框选，见那一天的「白板上选几样，再一起说」）；iPhone 照旧。⌘ 拖出来的一片改成「说一句」。长按已经选中的几样里的一样，几样都还选着。 |
| `state/tool.ts`、`tools/pen.ts`、`tools/eraser.ts` | 记住笔的粗细和是不是在擦；换颜色、换粗细就回到画。 |
| `services/context-menu.ts`、`services/hint.ts`、`services/text-format.ts`（新增） | 从删掉的组件里拆出来的：右键在哪里、对着什么（点在选中的箭头那条线上也算点中它；长按打开以后，浏览器补来的那一下点击吞掉，不然会按到菜单里正好在手指底下的那一颗）；底中一闪的那一句；正在打的字的粗斜体、列表和链接。 |
| `services/text-marks.ts`、`services/actions.ts`、`services/version-history.ts`、`services/follow-agent.ts`、`services/viewport.ts` | 整段文字的粗斜体、列表；换类型；去掉旧版本面板的开关；跟随和缩放变了告诉外框。 |
| `ui/Toolbar.tsx`、`ui/BoardPill.tsx`、`ui/SelectionBar.tsx`、`ui/FormatBar.tsx`、`ui/LayerBar.tsx`、`ui/ContextMenu.tsx`、`ui/VersionHistory.tsx`、`ui/FollowAgentBanner.tsx`、`ui/GestureNotice.tsx`、`ui/icons.tsx`、`selection/menu-store.ts`、`chrome/interim.css`，`editor-kit` 的 `FoldToolbar.tsx`、`toolbar-fold.ts` | 删除。 |

## 2026-12-24：界面外框挂上两个编辑器

- 新增 `editor-kit/src/chrome/`：按早先定下的接口写实的界面外框（状态规则、滑动隐藏、位置、样式、按钮和层）。接口本身没有改。怎么用见那里的 `README.md`。
- 白板、文档各新增 `src/chrome/`：`mount.ts` 挂外框，工具、批注、调整、旧版本一路一个文件。走通的线：撤销、重做、看全部（文档是预览｜编辑）进底边，批注列表停进外框的一块，左上是名字。
- `editor-kit/src/collab/`：批注列表可以画进外框给的地方（新增 `list-host.ts`；改 `CommentList.tsx`、`comment-layout.ts`）；事件盾拦下的按下和 Esc 转告外框（`cds/layer.tsx`）。
- `whiteboard-editor/src/App.tsx` 不再画左上的名字牌（`BoardPill`），文件名和缩放由外框接手；缩放菜单里的其余几项、跳到分区、只读标记暂时没有入口。
- `main.tsx`、`main.ts` 挂上和拆掉外框。
- `chrome/interim.css`：旧底栏、正文的头尾给外框让位的过渡样式，工具搬进外框以后删（文档的已删）。
- 接口补的三处实现了（`chrome/items.ts`、`mount.ts`）：`disabled` 给一句原因的写进悬停提示和读屏说明；层开着时点过、填过就再问一次 `rows()`；`menu` 收 `() => Rows`。
- 白板「看全部」和打开时让出的边，现在按外框盖住的地方算（顶上不小于原来的 56）。
- Esc：开着的层最先收；卡片、输入框、选中的东西自己用掉的不再往下走；这一下传完没人用掉，才收那一块（`editor-kit/src/chrome/mount.ts`）。
- 手机上撤销那一条和提示条回到下方：胶囊样式带的 `top` 压过了 `bottom`（`editor-kit/src/chrome/styles.ts`）。
- 文档挂外框处把外框留给测试台（`window.__codaArtifacts.chrome`），卸载时收掉。
- 手机上点能编辑的正文只放光标，不再切换四角；点下去自己有用处的东西标 `data-ca-own`，预览里的勾选框标上了（`editor-kit/src/chrome/mount.ts`、`markdown-editor/src/preview.ts`）。
- 外框让位时只收回自己在内容元素上写过的宽高，别处定的留着（`editor-kit/src/chrome/mount.ts`）。
- 左上能写 `只能看`：白板把 `mayEdit` 交给 `fileFacts`，写在出事那一句的位置（同样的颜色，手机上滑动时不藏），宿主有话要说时让宿主的（`editor-kit/src/chrome/facts.ts`、`whiteboard-editor/src/chrome/mount.ts`）。
- 看旧版本那一条放不下时依次收：「和现在比」换成图标、去掉「改的」、只留时间，「回到这一版」「看现在的」不用滑就看得到（`editor-kit/src/chrome/mount.ts`、`place.ts`）。手指点的按钮仍不小于 44：两颗箭头往中间那行字上叠一点（`chrome/styles.ts`）。
- 名字那一层重画时，焦点所在的那一版没了（自动保存把最新一版换了编号），焦点落在原来的位置上，不掉出层（`editor-kit/src/chrome/mount.ts`）。

## 2026-12-24：文档的底边、选中条各有什么，打开默认是预览，按自己的宽度分档

规矩见仓库的 `docs/design.md`。路径相对 `packages/markdown-editor/src/`。`chrome/` 下的只算出「有什么」和点了怎么改，还没接到外框上；后两样已经生效。

| 文件 | 改动 |
| --- | --- |
| `chrome/format.ts`（新增） | 标题、粗体、列表、链接：现在是什么样、能不能点和为什么、点了改哪几个字。只看正文和语法树。改完以后别的字也跟着变的，不算成（`holds`）。 |
| `chrome/press.ts`（新增） | 点一下变成一笔事务：先算，在改完的正文上再看一眼成没成，成了才写；单独是撤销的一步。没成说一句。 |
| `chrome/bar.ts`（新增） | 底边、iPhone 编辑时贴着键盘的一排、贴着选中的那一条。 |
| `chrome/describe.ts`（新增，后来搬到 `editor-kit/src/collab/text-version.ts`） | 版本列表里文档的一版「改了什么」说成一句话，照模块给的摘要。 |
| `main.ts` | 打开默认是预览，不再是编辑。 |
| `styles.css` | 宽窄几档从按窗口的 `@media` 改成按文档自己多宽（容器查询）：旁边停着东西、把它挤窄了，就照窄的排。 |

## 2026-12-24：几样一起说、带上正看着哪里、发给谁、一个入口

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-core/src/comment-anchors.ts` | 一条批注可以锚在几样东西上（最多 50 样）：锚点串 `<第一样的选择器> > wg:<编号,…>:nth-of-type(1)`，`location` 是 `{ x, y, ids, picked: true }`。读的时候按“记着的编号里还在的”算范围；两份编号对不上时按锚点串的老规矩认。 |
| `whiteboard-editor/src/collab/comment-places.ts`、`comments.ts`、`CollabBoardLayer.tsx` | 这种批注的图钉、范围框、点开后圈出的几样；`elementsCommentDraft` 开留话框。 |
| `whiteboard-editor/src/collab/current-view-context.ts`、`comments.ts` | 发给助手的那一刻带上视野、缩放、选中（`describeView`），不存进批注。 |
| `whiteboard-editor/src/collab/say.ts`、`main.tsx` | `codaBoard.say(target, message?)`：对一样、几样、一片、一处、整块说一句。 |
| `whiteboard-editor/src/services/session.ts`、`runtime/src/capabilities.ts` | `recipients` 能力：有哪些会话、现在发给谁、换人、变了通知。 |
| `editor-kit/src/collab/comments.ts` | 适配器可选的 `read(thread)`：读锚点时结合 `location`。 |

## 2026-12-24：调整面板的内容

面板要从批注气泡里搬到界面外框的「调整」那一块。这里先放不碰页面的部分和里头的画法，编辑器还没有接上。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/tune/`（新增） | `nav.ts`：交给外框什么（右上的数和蓝点、一排名字、先开哪一块、哪一块算看过了）。`body.ts`：里头显示什么（还原和采纳、已采纳、内容变过、算不出来、还没有面板时那句话到哪了）。 |
| `editor-kit/src/collab/TuneBlock.tsx`、`collab/cds/tune-block.css`（新增） | 那一块里的内容和样式，画在批注层里。 |
| `editor-kit/src/collab/TunePanel.tsx` | 那组控件单独导出成 `TuneControls`，气泡里的面板和新的一块画同一组。 |
| `editor-kit/src/collab/cds/comments.css`（连同生成的 `comments-css.ts`）、`scripts/build-comments-css.mjs` | 引进 `tune-block.css`；藏单选圆点的那条规则对新的一块也算；生成脚本多扫 `TuneBlock.tsx`。 |
| `editor-kit/src/react.ts`、`editor-kit/package.json` | 导出 `TuneBlock` 和 `./tune`。 |

## 2026-12-24：看旧版本时，画布就是那一版

规矩见仓库的 `docs/design.md`「看旧版本」。路径相对 `packages/whiteboard-editor/src/`。原来是盖一张大图，现在画布自己换成那一版：位置和缩放不变，能平移缩放，不能改；底边那一条和名字里的列表等外框接上，旧的版本面板先留着。

| 文件 | 改动 |
| --- | --- |
| `services/old-version.ts`（新增） | 白板交给公用控制器（`version-viewer.ts`）的那几样：怎么读成白板（有一份读不到就整版算读不出来）、怎么换上去和收掉、哪些和现在不一样（改过的、现在没有的、后来加的）、恢复一样或几样。不一样按存着的文档比，画出来一样的不算。 |
| `state/looking-back.ts`（新增） | 在不在看旧版本、那时点中了哪几样。点中的另存一份，不用平时的选中：平时的选中指的是现在的元素。 |
| `state/shown-board.ts` | 「画出来的白板」多一种：整块换成某一版，白板怎么变都不动它。没变的元素和现在的共用一个对象，不重画、不重量；量出来的大小单独存，不混进现在的。 |
| `services/sync.ts` | 旧版本和白板一样画：贴纸跟着贴着的东西、文字撑高；字体后到就再画一次。 |
| `state/board.ts`、`services/actions.ts`、`services/commands.ts` | 看着时不收改动、不撤销不重做，说一句为什么。白板自己的收拾和先前开始的（传图、认领到时、量出来的图层、转过的锚点）带 `regardless`，照样落下。 |
| `services/version-history.ts` | 只留把控制器接到这个页面，和旧面板开没开着。看之前先把打字、手势、裁剪、网页存的状态收尾。原来的 `previewVersion`、`togglePicked`、`restorePickedElements`、`restoreVersion`、`readVersionBoard`、`elementHistoryPaths` 去掉。 |
| `tools/old-version.ts`（新增）、`canvas/BoardSurface.tsx`、`services/keyboard.ts` | 看着时按下只做两件事：拖是平移，点是点中（先整组，再点进去；⇧、⌘ 加减）。键盘只留缩放、平移和 Esc（先放开点中的，再回到现在的）。 |
| `selection/OldVersionMarks.tsx`（新增） | 点中的框；开着「和现在比」时，改过的和现在没有的描橙色，后来加的在它现在的位置描虚线。 |
| `ui/VersionHistory.tsx` | 去掉大图。面板里点一版就在画布上看；顶上那一条加上一版、下一版、和现在比、恢复这一样。外框接上后连面板一起删。 |
| `App.tsx`、`styles.css` | 看着时收起跟着现在的白板走的：批注标记、认领框、选中条、链接卡、跟随提示、上传占位；底边只藏不卸，别的角按它量位置。 |
| `collab/`（`comments.ts`、`CommentPins.tsx`、`restore-points.ts`、`EmptyBoard.tsx`、`ideas.ts`、`proposal-panel.ts`）、`services/deep-links.ts`、`services/follow-agent.ts` | 打开一条批注、点元素链接：先回到现在的。批注上的「看那一版」也走控制器。助手在改时画面不跟，回来再提示。看着时不能采纳、不能换选项。 |
| `services/navigation.ts` | 「看全部」按画面上看到的算（`fitBoard` 一行）。 |
| `elements/HtmlView.tsx`、`elements/CardViews.tsx`、`find/FindBar.tsx`、`selection/SelectionOverlay.tsx`、`services/`（`files.ts`、`drop.ts`、`finger-taps.ts`）、`tools/hover.ts`、`ui/`（`ContextMenu.tsx`、`StickerPicker.tsx`、`sticker-drag.ts`） | 看着时不能改、不出右键菜单、不出查找；嵌入的网页存不了状态。 |
| `main.tsx` | `window.codaBoard.versions` 就是控制器：外框接上之前，测试台直接叫它。 |
| `export/`（`paint.ts`、`images.ts`、`frame.ts`、`raster-text.ts`、`text-layout.ts`）、`services/face-names.ts` | 删掉：只给那张大图用。 |
| `../../editor-kit/src/collab/history-wiring.ts` | 删掉：没有人用了。 |

## 2026-12-24：看旧版本，两个编辑器共用的控制器

路径相对 `packages/`。只有逻辑，不带界面；两个编辑器还没接上，原来的版本面板照旧（白板后来接上了，见上一节）。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/version-viewer.ts`（新增） | 在看哪一版、上一版下一版、和现在比、回到这一版、恢复一部分。版本列这份文件的全部，最新那一版就是现在。某一版怎么读、怎么摆上画面、和现在差在哪、一部分怎么恢复，由编辑器交。写之前先把没存的存完，列表之后有别人的改动就不写。 |
| `editor-kit/src/collab/version-chrome.ts`（新增） | 把上面那个变成外框要的两样：名字那一层里的列表、看旧版本时底边换成的那一条；变了才重交，点开名字那一层时重读一遍列表。 |
| `editor-kit/src/index.ts` | 导出这两个。 |

怎么接，写在两个文件的开头。

## 2026-12-24：白板的底边、选中条、右键各有什么

规矩见仓库的 `docs/design.md`。路径相对 `packages/whiteboard-editor/src/`。这里只算出「有什么」和画好要自己画的几块，接到外框见上一节。

| 文件 | 改动 |
| --- | --- |
| `chrome/facts.ts`、`chrome/rows.ts`、`chrome/selection.ts`、`chrome/menus.ts`、`chrome/bottom.ts`、`chrome/icons.ts`（新增） | 从一份快照算出底边、选中条、右键和各自点开的一层，点了只交一条命令，不碰页面。最多两级，一层里不再开菜单。 |
| `chrome/blocks.tsx`、`chrome/tools.css`（新增） | 要自己画的几块：贴纸（iPhone 是横滑一行）、贴链接、加一种颜色、视频的进度和声音、图层列表。加颜色改成选定了才加，不把拖动时经过的颜色都加进去。贴链接不用 `<form>`：视图的沙箱不让表单提交，回车和「好」直接办。挂上就画好，不会晚一拍变高、把同一层的按钮从手指底下顶走；触屏大小跟外框的 `cc-touch` 走。 |
| `lib/free-spot.ts`（新增） | 手指点一下就放时放在哪：眼前离中间最近、不压着东西的空处；没有就往下找。 |
| `elements/mark-across.ts` | 加整段文字贴链接、去链接（`linksInText`、`linkWholeText`），导出 `profileOf`。 |
| `ui/StickerPicker.tsx`、`ui/LayerBar.tsx` | 贴纸目录和搜索、图层的小图拿出来给 `chrome/blocks.tsx` 用，样子和行为不变。 |

## 2026-12-24：界面外框的接口草稿

路径相对 `packages/`。只有类型和用法示意，还没有实现，产物不变。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/index.ts`（新增） | 编辑器和宿主往外框交什么：底边、选中条、贴着出的框、临时的一块、看旧版本、名字那一层、让位后的尺寸。 |
| `editor-kit/src/chrome/examples.ts`（新增） | 各项最短用法，只做类型检查。 |
| `editor-kit/package.json` | 导出 `./chrome`。 |

## 2026-12-24：白板打开就读得到，之后画面不自己动

规矩见仓库的 `docs/design.md`「打开时的大小」。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/lib/opening.ts`（新增） | 打开时从哪看起：在 100% 和「正文 16 号画成 11px」（0.6875）之间放得下就居中；放不下就用 0.6875，从内容的左上角摆起。左上角那一屏什么都没有时（思维导图这类），从最上面一行摆起。空白板 100%，原点在内容会开始的地方。 |
| `whiteboard-editor/src/services/opening-view.ts`（新增），`services/auto-fit.ts`（删除） | 只管打开那一下：幕布拿开之前，内容、量到的尺寸、窗口变了就重摆，拿开以后不再动画面。原来内容变大、窗口变了都会重新铺满。另记一份「打开时摆在哪」：记住的画面还是那一份的，不算人的，下次重新摆；没有这份记录、又缩到看不清的（以前的版本自动铺的），不恢复。 |
| `whiteboard-editor/src/services/boot.ts`、`services/deep-links.ts` | 接上面两个。打开时指着的元素已经不在了，照平时打开的样子摆，不再铺满整块。 |
| `editor-kit/src/follow.ts` | 跟随器加 `added(keys)`：只记助手加了哪几个，不动画面。这里的宿主说不出助手在不在忙，原来的提示从来不出现。没听说过助手在忙，就不算在跟随。 |
| `whiteboard-editor/src/collab/activity.ts`、`services/follow-agent.ts` | 助手写进来的新元素交给跟随器：落在画面外就出现原有的「新增 N 项」，人点了才过去，过去时不缩到看不清（人原来就缩得更小的除外）。 |
| `whiteboard-editor/src/lib/follow-agent.ts` | 提示里的方位补上中文；点了不会接着跟随，说明跟着改。 |

## 2026-12-24：面板清单、看过没有、请助手重做

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `ProposalsCapability` 加 `shelf()`（一份文件的全部面板排好、带计数，类型 `PanelShelf`、`ShelfPanel`）、`see(id)`、`askRedo(id)`；`Proposal` 多可选的 `seen`；`ProposalArtifact` 多可选的 `arranged`（预览里拖动前后画在哪）；批注线程和新建批注多可选的 `wants`。只有类型，编辑器界面还没用。 |

## 2026-12-23：看效果时抓错张、触屏竖滑改滑杆

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/state/shown-board.ts` | 加 `seenBoard`（真的元素，摆在预览画着的位置；只在预览里有的不算）和 `seenPlaces`（手势只把自己动的那几个、自己写的那几项摆到画着的位置，取消时摆回）。裁剪中的图片和正在改字的一样，照真的画。 |
| `whiteboard-editor/src/tools/hit.ts`、`tools/select.ts` | 按住、框选、双击、箭头接头按画面上的位置认；点在只有预览里有的元素上，不动它下面的（手指仍可平移）。 |
| `whiteboard-editor/src/tools/select.ts`、`services/actions.ts`、`selection/transform.ts` | 拖动、⌥ 复制、创建副本、方向键微移、对齐、整理、改大小、旋转、按角度转、箭头路径、点圆点加一个：从看到的位置算（对齐吸附对着画着的邻居），只写原来就写的那几项。 |
| `whiteboard-editor/src/collab/comments.ts`、`CommentPins.tsx`、`AreaGrip.tsx` | 批注落点按画面上的位置认。 |
| `editor-kit/src/collab/TunePanel.tsx`、`cds/comments.css`（连同生成的 `comments-css.ts`） | 手指在滑杆上竖着滑是滚动，横着过一小段才算拖，点一下仍取值；二维方块、鼠标、笔照旧。 |

`whiteboard-editor/src/tools/sticker.ts`：给选中的东西投票仍按真的位置落，票跟着它。

还照真的位置认的：橡皮擦笔迹、右键菜单判断点没点在选区里、悬停保持、⌘C 多张复制的相对位置；贴纸工具点在被挪过的卡片上，贴纸写在点的地方，宿主按真的位置认。

## 2026-12-23：文档编辑器评审后改的

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/posting.ts`（新增） | 从 `remarks.ts` 挪出来：新批注等模块收下正文才建，等不到不建、草稿留着；等的时候人取消或搁下了也不建。原来最多等 2 秒，等不到照样建。不碰页面，单测直接用。 |
| `editor-kit/src/collab/history.ts` | 恢复前的 `settle` 失败时不恢复，说明原因；原来失败了照样恢复。只有文档编辑器给了 `settle`。 |
| `markdown-editor/src/document.tsx` | 恢复旧版本前正文没被收下就不恢复；文件没了的除外（正是要找回来）。 |
| `markdown-editor/src/panel.ts` | 编辑器卸下后，没交出去的采纳不再接着等。 |
| `markdown-editor/src/tune.tsx` | 组字结束后排的定时器，卸下时取消，不再轮询。 |
| `runtime/src/capabilities.ts` | `settled()` 的说明写准：等的是宿主收下，不是写回磁盘。只有注释。 |

## 2026-12-23：文档的编辑、合并、批注锚补随机测试时改的

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/history.ts`（新增） | 撤销历史自己带一份，照 `@codemirror/commands` 6.11.2 的 `history` 原样抄来（MIT，许可在文件头），改两处。**为什么非抄不可**：原来那份遇到别处的改动只会按位置挪，撤销里「删掉新字」那一半挪得掉，「放回旧字」那一半挪不掉，也没有留口子；人把 `40` 换成 `96`、别处改成 `98`，撤销就拼出 `408`。**改的两处**：① 别处的改动带着冻住的段（`Frozen`）时，从最上面一步往下，碰到冻住的那几处整处作废（新字不删、旧字不放回），其余照挪（`freeze`）；没带的一行不改。② 弹出一步时先问 `deciding`（一个 facet）实际动哪几处：采纳那一步只换还是它写的那几处，都在这一笔里做完；没照位置动的地方，那一摞里更早的几步也冻住；没人回答的照位置动，和原来一样。另加一个只读的 `popping`：从最上面往下，按弹出时的样子给出每一步动哪几处、带着什么记号。它是编辑器里唯一的一份，不是第二套：撤销、重做、快捷键、步数和标注都从这里引，`@codemirror/commands` 只剩默认按键。升级那个包时，照文件里写着「Coda Artifacts」的几段对一遍。 |
| `markdown-editor/src/changes.ts`（新增） | 从 `editor.ts`、`marks.ts`、`document.tsx` 挪出来：别处来的改动怎么标、撤销重做、这次改了哪几处。不碰页面，随机测试直接用。记着哪些字是人打的（`typed`），别处的改动能挪位置而结果不变时，不切开它们；采纳写进来的字按打的字记（`Adopted`）；别处的插入、删除、替换在结果不变的几种比法里挑括号成对的，撤销不剩半截；别处往人打的字里写进了字，写到的那几行里人打的部分从此冻住（随那一笔改动标上 `Frozen`，怎么挪历史见 `history.ts`），撤销、重做不从里面抽字、也不往里面放回旧字；采纳还没查清时到的、记着是人写的内容当作它自己的，不冻住（`waits.open`）；插入能往旁边挪多远、写到了哪几行、哪一处括号成对，都一遍算出来，大片一样的字、一层套一层的括号也不慢；提交期间的记账（`hold`、`holding`、`isPlacing`）也在这里。撤销、重做和按钮遇到占着的位置怎么办，经 `waits` 问 `placing.ts`；`stepsWatcher` 在按钮该亮灭的样子变了时才说。 |
| `markdown-editor/src/keeper.ts`（新增） | 从 `remarks.ts` 挪出来：停手存锚。草稿发出去成了线程，位置接着用；早一点的列表里漏掉的线程，位置不丢；锚没存上的，批注有变化时再试，没连上的隔 1、2、5、15 秒自己再试；字都存着时，别处改过正文也停手核对一次；草稿发出去的回答一到就按编号接上位置；送来的锚指到另一处一样的话时换回来（正文没变只换一次）；发草稿时先核对再建锚，说不准的用选中时的那句。 |
| `markdown-editor/src/tracker.ts` | 别处整份重写、恢复时，按改之前的前后文再对一下，不挂到重复的另一句上，说不准的先脱开；上次没存上的，没人打字也接着存；猜到的位置停手时重新找；存着的锚换了、照它找不到时先留在原处，并再核对一次（猜来的不留）；引文没了时，别处同样的一句算不算由宿主的算法说了算；`certain`：马上要建锚的先核对，猜来的不给。 |
| `markdown-editor/src/marks.ts` | 冲突两份各在哪用宿主给的 `parts`，不再自己猜。 |
| `markdown-editor/src/editor.ts` | CodeMirror 读屏念的「Selection deleted」给了中文。 |
| `runtime/src/capabilities.ts` | `TextConflict` 加 `parts`，`mine`、`theirs` 是现在的字；`TextTools.locate` 多可选的 `hint`，另加 `realign`。只有类型。 |
| `ui/src/history.tsx` | 每一处改动写「新增、修改、删除」，原来是 added、edited、deleted。白板的版本面板跟着变。 |

## 2026-12-23：文档的批注和版本

白板已有的批注、版本组件接到文档上；和格式无关的部分从白板挪进 `editor-kit`，白板改成引它，行为不变；样子只有一处不同：版本列表里每一处改动的标签从英文改成了中文（上一节的 `ui/src/history.tsx`）。做法见仓库的 `docs/plan-markdown.md` 第 6 节。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/` | 加 `document.tsx`（把各块接在一起）、`sheet.ts`、`tracker.ts`、`remarks.ts`、`RemarksView.tsx`、`Versions.tsx`、`folded.ts`、`lists.ts`、`tuning.ts`（面板的接缝）。`preview.ts` 的每一块记着源码的行，和源码互相对得上；网页链接交给宿主。`marks.ts` 的冲突按钮改成「只留这份」「都留」。「刚改过」只亮助手真改过的行，整行插入、删除时挨着的行不亮。挂在 `window.codaMarkdown` 的多了 `history`、`comments`、`steps`。样式引 `ui`、`editor-kit` 的，构建加 Tailwind。 |
| `runtime/src/capabilities.ts` | `text` 能力加 `tools`、`settled()`、`caughtUp()`、`resolve(…, 'both')`；加 `links` 能力的类型。只有类型。 |
| `editor-kit/src/collab/restore-points.ts` | 从 `whiteboard-editor/src/collab/` 挪来（「回到这条之前」）。 |
| `editor-kit/src/collab/coalesce.ts` | 从 `whiteboard-editor/src/collab/` 挪来（按会话分开排队读取），内容没改；白板的 `collab/asks.ts` 改成从 `editor-kit` 引。 |
| `editor-kit/src/collab/history.ts`、`HistoryViews.tsx` | 中文；加停下、「之后还有谁的改动」、范围切换、看旧版时顶上那一条（从 `whiteboard-editor/src/services/version-history.ts`、`ui/VersionHistory.tsx` 挪来）。去掉没有编辑器用的平移缩放预览框。 |
| `editor-kit/src/collab/side-panels.ts`（新增） | 右边一次只开一个面板；从列表点开一条时放出藏着的标记（从 `whiteboard-editor/src/collab/comments.ts` 挪来）。 |
| `editor-kit/src/collab/CommentList.tsx` | 可选的 `words`、`note`：整份内容叫什么、每行旁边补一句。不给就是白板的话。 |
| `editor-kit/src/collab/comments.ts` | 整份内容的锚可以是空串（原来当成没有，「添加批注」点了没反应）。 |
| `editor-kit/src/react.ts`、`index.ts` | 多导出 `Avatar`、`panelDocked` 和上面几样。 |

## 2026-12-23：文档（Markdown）编辑器

一个新的包，和白板编辑器并列，不引白板的任何东西；白板的源码没有改。分层见仓库的 `docs/plan-markdown.md` 第 6 节。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/`（新增） | 源码编辑（CodeMirror 6）和净化过的预览（markdown-it、DOMPurify），两边都改了的地方两份都留、上面带按钮，助手刚改过的行亮一下。只认宿主给的 `text` 能力，不知道哈希和重发。挂在 `window.codaMarkdown`：`mount(容器, 作用域)` 和 `modes`（编辑、预览的切换，按钮由宿主画）。还没定的取舍都在 `src/choices.ts`。 |
| `runtime/src/capabilities.ts` | 加 `text` 能力的类型（`TextCapability` 等），`CapabilityMap` 多一项。只有类型，白板的产物不变。 |
| `editor-kit/package.json` | 加一个出口 `./session`（`connectHost`）：总入口会带上 React、zustand，文档编辑器现在用不到。 |

## 2026-12-23：文档上的可调面板

和白板共用面板里和格式无关的部分（`editor-kit/src/proposals.ts`，见下一节）。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/panel.ts`（新增） | 文字怎么回答 `ProposalFormat`：整份文字是一个文档（按文件自己的换行写法，正文里一个换行也不剩时用原来的那种）；改过哪几处按差异认（宿主给的纯函数）；写好的改动当人的一步套进编辑器，提交期间同步核心压住；打字、点正文时效果收起、取值留着。不确定写没写成时放开同步、留着撤销的位置，查到写成了等字到了再填。回执到了而字还没到时先占住位置，等满 10 秒不再占着面板，字到了照样补上。没有画面代码。 |
| `markdown-editor/src/placing.ts`（新增）、`runtime/src/capabilities.ts`（`holding`、`step`） | 采纳这一步放在它发生的位置：提交期间人打的字在撤销历史里仍排在采纳之后（先退字、再退采纳），重做不丢。提交的那一下里撤销、重做不响应（按键、`historyUndo`、外壳按钮三处都拦）；打的字和采纳改到同一处时做不到，采纳记在最上面。回答丢到了总时限、不知道写没写成时不再按着：提交开始处先占一步什么也不改的（`keep`），查到写成了，没有等着重做的步子就把它换成平常的一步（撤到它、套上采纳、撤掉的原样放回；整批字没变，`document.tsx` 不让批注跟着挪，滚动位置照旧），还有的话先按字认、重做那一摞空了再换；正文越过依据起（改动可能已经在里面），撤销停在占的那一步上等它了结：写成了退它，没写成照常退更早的，等的时候按重做是取消，又打了字不再等；在那之前撤销越过它。撤销、重做的按钮按此刻按下去有没有用亮灭。占位置不丢掉能重做的步子。提交期间打了又删掉的字，不再让同一步在历史里记两遍。提交途中人回到正文，画面让开，没写成也不再盖回去（`panel.ts`）。采纳那一步另带记号，记着它把哪几处换成了什么、哪几处还在生效、哪几处是上次撤销退掉的：撤销只看生效的，重做只看退掉的；重做放回了的又算生效，没放回的从此两边都没有；别处改字不改这笔账。每一处要么整处换掉、要么原样不动：位置上现在的字正是要换掉的，照位置换（一个数、一个英文词是一个整体：别处把它接长了算变了，换回去会和旁边别处写的字拼成一个的也不换，切法经 `TextTurns.whole` 问宿主）；认哪几处还在时，和谁都配不上的先放一边，剩下的只看差的那几处，不按处数的平方填表（`intact`）；有一处不能换时只重看挨着它的，一处带倒一处也不从头看（`placed`）；一次采纳几千处、全被别处改掉时按钮照样跟得上；有哪处不是，而该动的正好是这次采纳的全部几处，按整份的字认得出这一次（`TextTurns`）就整次换，换的几段和原来记的几处对不上时（改了一处又加了一行，中间写进了别处的字），账也照这几段重记，接着重做、再撤销都对得上；不是全部或认不出，只换位置上还是的那几处；回执迟到、只认得出一部分的，从一开始就不算整次（经 `history.ts` 的 `deciding`，一笔做完）。一个字也不会变的步子，撤销越过它接着退更早的，按钮不为它亮。按钮和按键问同一个判断（`outcome`），还等着重做的从历史现读（`history.ts` 的 `popping`），不另记账。 |
| `markdown-editor/src/placing.ts`（新增）、`runtime/src/capabilities.ts`（`holding`、`step`） | 采纳这一步放在它发生的位置：提交期间人打的字在撤销历史里仍排在采纳之后（先退字、再退采纳），重做不丢。提交的那一下里撤销、重做不响应（按键、`historyUndo`、外壳按钮三处都拦）；打的字和采纳改到同一处时做不到，采纳记在最上面。回答丢到了总时限、不知道写没写成时不再按着：提交开始处先占一步什么也不改的（`keep`），查到写成了，没有等着重做的步子就把它换成平常的一步（撤到它、套上采纳、撤掉的原样放回；整批字没变，`document.tsx` 不让批注跟着挪，滚动位置照旧），还有的话先按字认、重做那一摞空了再换；正文越过依据起（改动可能已经在里面），撤销停在占的那一步上等它了结：写成了退它，没写成照常退更早的，等的时候按重做是取消，又打了字不再等；在那之前撤销越过它。撤销、重做的按钮按此刻按下去有没有用亮灭。占位置不丢掉能重做的步子。提交期间打了又删掉的字，不再让同一步在历史里记两遍。提交途中人回到正文，画面让开，没写成也不再盖回去（`panel.ts`）。采纳那一步另带记号，记着它把哪几处换成了什么、哪几处还在生效、哪几处是上次撤销退掉的：撤销只看生效的，重做只看退掉的；重做放回了的又算生效，没放回的从此两边都没有；别处改字不改这笔账。每一处要么整处换掉、要么原样不动：位置上现在的字正是要换掉的，照位置换（一个数、一个英文词是一个整体：别处把它接长了算变了，换回去会和旁边别处写的字拼成一个的也不换，切法经 `TextTurns.whole` 问宿主）；认哪几处还在时，和谁都配不上的先放一边，剩下的只看差的那几处，不按处数的平方填表（`intact`）；有一处不能换时只重看挨着它的，一处带倒一处也不从头看（`placed`）；一次采纳几千处、全被别处改掉时按钮照样跟得上；有哪处不是，而该动的正好是这次采纳的全部几处，按整份的字认得出这一次（`TextTurns`）就整次换；不是全部或认不出，只换位置上还是的那几处；回执迟到、只认得出一部分的，从一开始就不算整次（经 `history.ts` 的 `deciding`，一笔做完）。一个字也不会变的步子，撤销越过它接着退更早的，按钮不为它亮。按钮和按键问同一个判断（`outcome`），还等着重做的从历史现读（`history.ts` 的 `popping`），不另记账。 |
| `markdown-editor/src/effect.ts`、`preview-marks.ts`（新增） | 画效果：编辑里盖一份只读的正文，预览里逐块比出改过的块、块里只标改了的字（表格、代码块整块）。行里删的字画竖线，整行整节删掉留一行占位（只画，选不中）。换内容时按最上面起第一个换完还在的行对齐，人没滚过就一直按它。点效果回到正文只认没拖动、也没选中文字的点击。真的那份一个字不动。 |
| `runtime/src/capabilities.ts` | `EffectMarks` 多 `cuts`（行里删字的位置）、`gone`（整行删掉的地方：几行、第一行的字）；`gaps` 只剩「换成了更少的几行」。只有类型。 |
| `editor-kit/src/collab/tune-words.ts`（新增）、`react.ts`、`markdown-editor/src/tune.tsx`、`whiteboard-editor/src/collab/proposals.tsx` | 采纳后那一行里的取值两边共用一份，每项写成「名字：值」，用「 · 」隔开。 |
| `editor-kit/src/collab/TunePanel.tsx`、`cds/comments.css`、`cds/comments-css.ts` | 底部按钮栏不压住正在用的控件：控件按按钮栏高度留 `scroll-margin`（只给控件，按钮栏自己的按钮不算被挡）；点完、拖完、聚焦后把压着的控件提上来，按着的时候不动。 |
| `markdown-editor/src/remarks.ts`、`RemarksView.tsx`、`sheet.ts`、`preview.ts`、`styles.css` | 带面板的气泡在宽屏开着时正文往左让开一列（「全部批注」开着时气泡在它左边；两列放得下正文也让两列，放不下正文不动、气泡贴着引文；让开后正文不足 280 像素的贴底、正文不动），按读着的那一行对齐滚动；编辑里按正文位置滚，不改像素（行高是估的），关掉气泡回到原处也按位置记（`Sheet.spot`）。`preview.ts` 的「源码和画出来的字」抽成 `wordsIn` 共用。 |
| `markdown-editor/src/tune.tsx`（新增）、`document.tsx`、`main.ts`、`editor.ts`、`choices.ts`、`styles.css` | `tuning.ts` 这道接缝的面板一半：气泡里用 `editor-kit` 的 `TunePanel`，看效果时让标记让开；`document.tsx` 在有批注、宿主给了 `proposals` 时接上，采纳套进来之后核对一次锚。 |
| `runtime/src/capabilities.ts` | `TextEditorPort.step`（已经写进去的改动当人的一步套进来，第四个参数 `TextTurns` 供撤销按字认；`whole` 说一段的两头是不是都断得开，`part` 是后来才查清的那种另带的，整次认不出时只退还认得出的几处）、可选的 `holding`、`keep`（先占撤销的一步，`TextPlace`；参数说改动看得见了没有、是不是占在最上面）、`recheck`（看得见与否可能变了）；`TextBinding` 多 `raw`、`lined`（一个换行也不剩的文字上算出来的，用文件原来的换行写法）、`version`、`hold`（多 `has`、`keep`）、`keep`、`recheck`，`caughtUp` 按同步核心的账判（正在现取、纪元对不上时不算）；`ProposalsCapability` 多可选的 `text`（`TextProposals`：采纳改到哪几处、从哪份文字算、怎么画、面板上的话）。只有类型，白板的产物不变。 |

## 2026-12-23：助手的可调方案（批注气泡里的面板）

助手在批注里给一块带控件的面板，人拖动时白板当场变样（只在这个窗口里，不写文件），点「采纳」才写进去、算一步。设计见仓库的 `docs/runtime.md` 第 4 节。路径相对 `packages/`。没有这项能力的宿主照旧，面板不出现。

规则只有一条：**画的读「画出来的白板」，算写入的读真的白板**。

### 看效果：盖一层再画，不动文档

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/state/shown-board.ts`（新增） | `useShownBoard`：平时就是 `useBoard` 的那一份（同一个引用，不多渲染）；看效果时在真的白板上盖「路径 → 文档或 null」，按写进去之后的样子算出来（同一套合并、规整、箭头跟随）。真的白板变了就在新内容上重新盖。不产生写入、不进撤销、不发出去；去掉就是原样。 |
| `whiteboard-editor/src/services/sync.ts` | 把盖一层要用的算法交给上面那个文件；新增 `syncForProposals()`：取真的文档、等改动存完、采纳后记撤销的一步。`reserve()` 在提交之前占住撤销栈里的位置，回一个函数，写成之后把前后两份交给它（不看事件到时白板的样子）；重做用撤销时真正退掉的反向差别，再撤销用重做时真正放回的。确实没写成才交 `null`、位置归还；不确定写没写成时位置先留着。`reserve(there)` 的 `there` 说改动可能已经在白板上了没有：是的话撤销等这一步有着落。`recheck()`：`there()` 的回答可能变了时叫它，撤销、重做按钮跟着亮、灭。 |
| `whiteboard-editor/src/elements/ElementsLayer.tsx`、`elements/hooks.ts`、`elements/LockMarks.tsx`、`elements/CardViews.tsx`、`selection/SelectionOverlay.tsx`、`collab/CommentPins.tsx` | 只管画的地方改读 `useShownBoard`：元素、箭头、锁、选中框、批注标记一起跟着效果走。 |
| `whiteboard-editor/src/tools/gesture.ts` | 只在效果里存在、白板上还没有的元素点不中。 |
| `whiteboard-core/src/settle.ts`（新增）、`index.ts` | `settleDocuments(文档, 改动)`：把算法交回的改动换成写出再读回之后的样子（用写回文件的同一套读写和规整），认不出的列出来并说得出是哪个（「新加的箭头」「便签「甲」」）。看到的、交出去的、写进去的因此是同一份。和模块的规整对得上，见仓库的 `test/view-settle.test.mjs`。 |
| `whiteboard-editor/src/state/measures.ts`、`elements/ElementsLayer.tsx`、`elements/BlockViews.tsx`、`ui/SelectionBar.tsx`、`collab/claims.ts` | 量到的尺寸分两份：真的白板的（`currentMeasures`，算改动的只读它）和画出来的（`shownMeasures`、`useMeasures` 的 `measures`）。没有效果时是同一份；看效果时量到的归后一份，收起就扔掉，采纳了由真的接过去。见仓库的 `test/view-measures.test.mjs`。 |

### 采纳后的撤销：只退这一步、之后没人动过的字段

| 文件 | 改动 |
| --- | --- |
| `whiteboard-core/src/history/board-diff.ts` | 新增 `withoutLaterChanges`：撤销或重做前，把之后又被改过的字段从这一步里去掉（按字段比；一起才有意义的字段算一组）。字段和层级分开判断，只有这一步新建、删除的元素层级才跟着元素走；`asLeft`：形状被文字撑高、文字换行后的高、贴纸跟着走，这些页面自己规整出来的不算改动；贴纸换了宿主就是有人动过，这时它的位置和宿主算一处；只是跟着宿主走的，退回宿主上原来的地方。只有采纳方案的那一步用它，人自己的其他步骤照旧。 |
| `whiteboard-editor/src/services/sync.ts` | 采纳由宿主的模块写，写好的改动从事件流回来；这里据此往人的撤销栈里补一步，不再写一遍。 |
| `whiteboard-core/src/history/board-diff.ts` | 新增 `diffAdoption`：只换叠放先后的改动在事件里一个元素编号都没有（先后是白板自己那份文档的一个字段），按范围取差别时把换了位置的元素算进来，这样采纳也记得下、撤得回；和改元素混在一起时仍是一步。换了位置的只算最少的那几个（先后不变的最长一串之外的），撤销、重做时把它们放回没被别人挪过的邻居旁边，后来又被别人挪过的不动；人自己的其他步骤照旧。算「最少的那几个」的 `movedIds` 导出给 `origin.ts` 用；`movedBack` 看现在的先后离这一步之前近还是离之后近，已经回去了的不再退一次。 |
| `whiteboard-core/src/history/board-diff.ts`、`whiteboard-core/src/sync/live-board.ts`、`live-store/src/engine.ts` | 绘制顺序是一整份，别人换过之后不拿手里旧的一整份盖上去。编解码器多一个可选的 `order`（哪个字段是先后、怎么挪、什么时候不必写），不给就和从前一样；白板的给 `rebaseOrder`（在现在的先后上只挪自己动过的）和 `orderImplied`（只在最上面新建、只删掉的不写，存的那边自己会补、会去）。引擎记着每一笔改动是在哪份先后上做的，套到换过的先后上时重排；重读期间先后压着不发，读完再发，`flush()` 等它。等着的 `flush()` 在每次状态变化时都看一眼：待写的没经发送就没了（又改回来、别人删了、和别人的一样了）或这次没读成，也照样结束。 |
| `whiteboard-core/src/history/command-history.ts` | 新增 `reserve()`：先占住一步的位置，晚些再放进去。中间什么都没做过就是平常的一步；做过别的就只插进原来的位置，后面的步骤和重做都不动。占着的位置就排在撤销栈里，几个之间保持占的先后，和哪个先填无关；填 `null` 是不要了。`reserve(there)`：这一步的改动已经看得见时（`there()`），撤销到了这个位置就等它填上，不越过它退更早的；填上（或不要）之后接着做，其间按了重做、又做了一步就不算了。等上、取消都通知订阅者：等着的时候重做可用。 |
| `whiteboard-core/src/settle.ts` | 改动写出的箭头两端不是白板上的盒子时算放不进（原来当成删掉这条箭头；模块是整批拒收），面板删掉一端、连带走的箭头不变。改白板标题也算放不进：撤销步骤只装元素和先后，退不回来；模块侧同样拒收。 |

### 面板

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | 新增能力 `proposals`（`ProposalsCapability`）：`list`（采纳的取值读不出来时 `inputs` 是空的）、`onChange`、`version`（手里的文档是第几版，变了也走 `onChange`）、`isPast`（听说过的最新一版是不是已经越过某一版，不晚于改动画到页面上，也走 `onChange`）、`compute`（第四个参数可带 `settle`：看之前先规整一遍，认不出的由宿主说清楚并上报）、`isEnabled`、`release`、`basis`、`adoptionsOf`（一块面板的全部采纳）、`statesOf`（一次采纳前后的整份文档和取值，按操作编号；确实没有是 `null`，暂时没读到是失败）、`commit`（不确定写进去没有时以 `unsure` 失败，带 `operation`）、`outcomeOf`（不确定的那次后来怎样：回执，或那时没写成的 `null`；只查，弄清为止）。 |
| `editor-kit/src/proposals.ts`（新增）、`editor-kit/package.json` | 面板里和格式无关的部分（从白板那份挪出来，出口 `./proposals`）：一次只算一组取值、依据按整份文档、撤销按确切的前后两份、不确定写没写成时留着撤销的位置、按编号只查不交（`keep`）、查过说没写进去的请求可能更晚才到，在文件越过它的依据时再占一次位置、再查最后一次（`overtake`、`again`）、告诉格式改动可能已经看得见了没有（`begin`、`again` 的 `there`）、列表上没有了的面板不留状态、再调一路追到第一次采纳之前、没读到不当没有。画法、怎么认改过哪几处、怎么进编辑器由各格式的 `ProposalFormat` 回答。 |
| `editor-kit/src/collab/TunePanel.tsx`（新增）、`react.ts` | 八种控件（滑块、方块、几选一、开关、步进、颜色、文字、随机）、预设、「采纳」「还原」和一行小字。批注层在 shadow root 里拦指针事件，上游的 `SliderInput` 在这里拖不动，所以拖动自己用指针捕获做。控件可以带 `when`（另一个控件不是那几个值时置灰、点不动，位置和取值不变）；颜色里的「保持现在的颜色」（`asIs`）画成「原样」两个字，不是某个颜色；换过版的随机可以退回上一版。没有说明、名字又短的选项排两列。预设和标题排一行。控件没露全时按钮上面有一道细线、旁边写「下面还有」，点了往下走。拖动开始和结束经 `onHold` 报给编辑器。文字控件里输入法组字期间只在框里显示，选定之后才算。 |
| `editor-kit/src/collab/cds/comments.css`、`cds/comments-css.ts`、`scripts/build-comments-css.mjs` | 面板的样式（`cds-tune*`），颜色都用批注层现有的变量；生成脚本多扫一个文件。 |
| `editor-kit/src/collab/comments.ts`、`CommentViews.tsx`、`CommentList.tsx`、`comment-layout.ts` | 适配器多 `useThreadPanels`、`usePanelArea`、`onPanelPlaced`；有面板的气泡宽一点、避开面板要动的那一片，打开后位置不再跟着效果跑；窄屏停在底部（画面给了 `docked` 的宽屏也是），最高 60%，回复框先收成一个「回复」按钮。看效果时（适配器给的 `aside`）标记都淡出，开着的那条和它的选中框也是。 |
| `editor-kit/src/collab/cds/comment-card.tsx`、`cds/comments.css`、`TunePanel.tsx`、`CommentViews.tsx` | 气泡的头（谁提的、「处理」「⋯」「关闭」那一行）停在顶上，下面的内容照旧滚，滚过去之后头下面才有一道细线（不用滚的气泡没有）；打开时让开前面的话、跟到新回复，都按头占掉的高度少滚一点（`headRoom`）。 |
| `whiteboard-editor/src/collab/proposal-panel.ts`、`collab/proposals.tsx`（新增）、`collab/comments.ts`、`collab/index.ts`、`collab/CollabBoardLayer.tsx`、`services/session.ts` | 控件的取值（关掉再开停在上次的位置）、看效果、白板变了重新算、采纳（依据的版本和手里那份文档成对：重连后还在重读时等它读完；写成之后等白板读到那一版再记撤销；确实没写成就归还占的位置；重交到总时限还不确定的，面板放开、位置留着，按编号只查不交，查到了和平常写成的走同一段收尾，没有就归还并说一声）、改动可能已经在白板上而那一步还没记下时撤销先等着、从版本记录一路追到第一次采纳之前（白板每换一版都重新问，别的窗口采纳过的也算；暂时读不到就再试，不在采纳后的样子上算）、撤销后控件回到之前那一档。白板自己的部分在 `proposal-panel.ts`，和格式无关的在 `editor-kit/src/proposals.ts`，气泡里的面板在 `proposals.tsx`。面板打开时先悄悄试算几档，知道会动哪一片，气泡好避开。焦点在面板里时 ⌘Z、⇧⌘Z 照样是白板的撤销、重做。气泡怎么放都会挡住要动的那一片时，视角平移（窄屏上也可能缩小）让开；关掉气泡，人没动过视角就回到原处。小字写「已采纳」还是「上次采纳」：看白板现在的版本号是不是采纳写成的那一版；采纳的取值读不出来时只写这几个字，不列取值。接到一起的测试见仓库的 `test/view-adopt.test.mjs`、`test/view-adopt-cases.test.mjs`，随机的在 `test/view-adopt-random.test.mjs`（做法见 `test/support/adopt-rounds.mjs`、`test/support/adopt-late-rounds.mjs`）。 |
| `whiteboard-editor/src/lib/origin.ts`（新增） | 采纳之后再调从哪里算起：现在的白板，只把这块面板采纳时改到的那几处换回采纳前的样子；那几处自己又被改过就从现在的样子算、控件回默认。层级只看先后，别处加减元素不算改过；采纳改了元素的字段时，层级单独被动过也不算；只挪了层级的，先后已经离采纳前更近（或一样近）就算被动过；从版本记录里认的时候，只挪了层级的那次要连同它前面的一起看（`mayStand`）。页面自己撑高的大小不算改过，也不写出去。纯函数，见仓库的 `test/view-origin.test.mjs`。 |
| `whiteboard-editor/src/elements/measure-unseen.tsx`（新增）、`elements/hooks.ts` | 重新载入之后，采纳前那几处的文字和便签没画在屏幕上、没有量过的尺寸：照画的样子在看不见的地方排一次量出来（中文按估算，宽度会差近一倍）。`hooks.ts` 只导出取整。 |
| `whiteboard-editor/src/lib/room.ts`（新增） | 视角挪到哪：拖着时不动；松手、点选项或预设之后，改到的元素没露全才挪（面板管着的别的元素，原来看得见的一起留住），在气泡旁边的空地里挑看得最大、离得最近的一处，不比打开面板时更大。纯函数，见仓库的 `test/view-room.test.mjs`。 |

批注列表里（`editor-kit/src/collab/CommentList.tsx`）「已发给助手」的小图标：助手自己新开的批注，在人回了话并发出去之前不画。

原来的「想法」（`collab/ideas.ts`、`idea-edits.ts`、`IdeaMark.tsx`）没有动：一个「几选一」控件、每个选项带自己的改动，就是它的样子，以后可以去掉。

## 2026-12-17：视图侧的几处入口

原则：不加新面板、新侧栏、新页面；不用它的时候看不见或几乎看不见。路径相对 `packages/`。

### 版本历史入口挪到外壳栏的文件名下拉

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/ui/BoardPill.tsx`、`ui/VersionHistory.tsx` | 缩放菜单里的「版本历史」去掉，连同只为它存在的 `useVersionHistoryEntry`。入口只剩外壳栏文件名下拉里的一个（宿主代码，`plugin/view/host/shell.mjs`）。 |
| `whiteboard-editor/src/main.tsx` | `window.codaBoard` 多一个 `history`：`state()`（面板能不能开、开没开）、`toggle(open?)`、`subscribe(listener)`，给文件名下拉开关版本面板用。 |

### 批注总览的入口、「全部发给助手」、隐藏批注标记

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/ui/Toolbar.tsx` | 批注按钮旁多一个小菜单（`CommentMenu`，「批注选项」）：「显示全部批注」（开关批注列表，默认不展开）、「隐藏批注标记」（勾选）。上游的 `CommentsButton` 在 shadow root 里自带一个批注按钮和这样的菜单，白板的工具栏用的是自己的 `ToolButton`，所以只接上菜单这一半（菜单项沿用上游的两项，另加隐藏标记）。 |
| `whiteboard-editor/src/styles.css` | 窄屏（≤ 600 px）菜单箭头占 14 px，工具栏按钮宽度随之收窄一点（`8.8vw` 改 `8.5vw`），390 宽仍放得下一整行。 |
| `whiteboard-editor/src/collab/comments.ts` | `toggleCommentList`、`setCommentMarksHidden`；批注列表和版本面板同在右侧，开一个关另一个；开始批注（进批注模式、开始写一条）时，隐藏的标记自动回来；适配器多 `sendAll`、`useThreadItems`（见下）。 |
| `whiteboard-editor/src/state/preferences.ts` | 多一个 `hideCommentMarks`：每个人自己的显示偏好，存在浏览器本地存储（读写有 try/catch，读不到按「显示」处理），不写进文件。视图的沙箱里本地存储是内存实现（`plugin/view/host/shims.mjs`），所以这个偏好活到视图关掉为止。 |
| `whiteboard-editor/src/collab/CommentPins.tsx` | 隐藏标记时、预览旧版本时不画标记（卡片、批注本身不受影响）。 |
| `editor-kit/src/collab/CommentList.tsx` | 批注列表多一个 `bottom`（给底栏留的位置），白板传工具栏那一排加安全区的高度：长列表在工具栏上方结束，不再盖住批注小菜单，窄屏上点工具栏不会落到列表的一行上、开出卡片。 |
| `editor-kit/src/collab/comments.ts`、`collab/CommentList.tsx` | 「全部发给助手」：宿主给了 `handout`（见 runtime）就按它算可交的条数、写在按钮上，没有可交的不可点，点一次交出；适配器的 `sendAll` 包一层编辑器自己的请求跟踪和提示（`whiteboard-editor/src/collab/asks.ts` 的 `sendThreadsToAgent`）：一次交出 N 条（N ≥ 2）在工具栏上方的请求列表里只记一行「N 条批注 · 已发送」，不再每个线程一行；一条的照旧。点的时候是几条都一样：这一行的形状由实际交出的决定（0 条撤行、1 条是普通的一行、多条是合成的一行）。这一行跟着宿主回答里**实际交出的那几个条目**走（`send()` 的 `handed`，每条线程这一轮的编号；`LocalAsk` 多 `items`），不看线程的状态：助手对上一轮迟到的回报、之后再交出的一轮，都会改线程，但不算这一次的。批注一有变化就问宿主（`itemOutcomes`）这几个条目还欠着几个：处理完、没做成、被删、被撤回、人关闭都算结束，一个不欠了这一行才收尾淡出，写「已处理」，有助手报了没做成的写「已处理，其中 N 条没处理成」（这句话在 `whiteboard-editor/src/collab/ask-group.ts`）；失败时提示一句话，按钮仍可点。宿主没有 `handout` 时照上游的做法（每个线程各发一次）。 |
| `runtime/src/capabilities.ts` | `CommentsCapability` 多可选的 `handout`（`ready()`、`onChange`、`send()`）、`restorePoints()` 和 `onRestorePointsChange(listener)`（白板有改动、或重连后取了快照时通知，一阵连着的改动通知一次）、`itemOutcomes(items)`（交出去的这几个条目里，助手还欠着几个、报了没做成的几个）；`handout.send()` 多回答 `handed`（实际交出的每条线程和它这一轮的条目编号）；`HistoryCapability` 多可选的 `versionsAfter(n)`；`HistoryRestoreResult` 多可选的 `skippedLocked`。 |

### 锁的标记

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/elements/LockMarks.tsx`（新增）、`elements/ElementsLayer.tsx`、`elements/elements.css` | 锁着的元素（`locked` 为 `true`，分区除外：它的标题里本来就有锁）在右上角画一个很小的锁（屏幕上 12 px，不超过元素短边的三分之一，低对比度，不吃点击，对读屏隐藏），平时就在。只在 DOM 里：版本预览等画布画图从元素本身画，不认它。不改变锁对操作的限制。 |

### 批注卡片里的「回到这条之前」、预览里的「之后还有」、恢复时跳过锁着的元素

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/collab/restore-points.ts`（新增） | 助手为这条批注写过东西（宿主的 `restorePoints()` 给了这一轮之前的版本号）时，卡片「⋯」菜单里多「回到这条之前」；卡片开着、助手还没写时，靠宿主在白板有改动、或重连后取了快照时的通知重读，不靠定时器；读取按会话分开排队（`coalesce.ts`，现在在 `editor-kit/src/collab/`），换文件后旧读取结束不影响新文件：打开版本面板、预览那个版本，之后的恢复沿用面板原来的流程；版本已经不在记录里、或暂时读不了时各有一行说明，不打开面板。 |
| `editor-kit/src/collab/comments.ts`、`CommentViews.tsx`、`cds/cds.tsx` | 适配器多 `useThreadItems`（卡片「⋯」菜单里编辑器自己的项，排在编辑之后、删除之前）；图标表多 `Undo`。 |
| `whiteboard-editor/src/services/version-history.ts`、`ui/VersionHistory.tsx` | 预览横幅里多一行小字「之后还有：助手 3 次改动、你 2 次改动」（独占一行，放在标题和按钮下面，窄屏上也读得全；标题不再截断，放不下就换行；预览开着时有新版本，人数和次数跟着更新）（宿主的 `versionsAfter`，不管面板列的是本会话还是全部）；恢复的回答里有 `skippedLocked` 时提示一行「有 N 个锁着的元素没有恢复」，一个都没恢复时说明是因为都锁着、不说「已恢复」；没有这个键时和以前一样。 |

## 2026-12-16：撤销、重做涉及多个元素的一步时也按字段合并

人的撤销键只撤人自己的操作，不动助手的改动。

| 文件 | 改动 |
| --- | --- |
| `packages/whiteboard-core/src/history/board-diff.ts` | `applyBoardDiff` 不再把「改了多个元素、且改了位置、大小、锁定之外的字段」的一步整个值覆盖。每个元素像单元素的一步那样，只恢复这一步改过的字段（和同组联动的字段），助手之后改的别的字段保留。删去只为那条规则存在的 `GEOMETRY_FIELDS`、`diffChangesOnlyGeometry`。整个值覆盖仍用于 `force`（提交一步时落到当前文档、版本恢复），以及表格、重画的 SVG 图。 |

一步里新建、删除的元素处理不变，与单元素的一步一致：撤销时新建的元素整个删掉（助手后来改过它也一样），删掉的元素按删之前的样子放回；步骤之后助手已删掉的元素，撤销和重做都不把它救回来。人和助手改了同一个字段时，人撤销仍把助手的值盖回去（`mergeChangedFields`）；用过「问助手」后助手的写入记成一步「助手的回答」放进人的撤销栈（`services/sync.ts`）。这两处这次没动。

## 2026-12-12 白板窄屏布局和简体中文界面

- `whiteboard-editor/index.html` 和 `src/` 下的画布、工具、菜单、键盘操作、批注、提示及无障碍说明使用简体中文。顶端安全区由 Coda 外壳留出。窄屏工具栏保持单行，在空间不足时可横向滚动。
- `editor-kit/src/collab/comment-layout.ts` 为新增文件。批注列表与卡片按可用宽度并排或切换，卡片避开工具栏。关闭详情时保留原列表状态。共享组件的批注、时间、提问和滚轮缩放提示使用中文。
- `ui/src/` 中白板使用的版本面板、链接卡片、数值输入、弹窗等改为中文。
- `live-store/src/`、`runtime/src/shell.ts` 与 `export-kit/src/pictures.ts` 里的同步状态和文件、剪贴板错误改为中文。
- `whiteboard-core/src/` 中的元素名称、颜色、贴纸分类和提示、批注位置、计时与编辑反馈改为中文。文件中的元素类型、贴纸标识和字形不变。

## 2026-12-12：侧栏复用时卸载和重新挂载白板

以下路径相对 `whiteboard-editor/src/`。

- `main.tsx` 提供 `window.codaBoard.mount`，返回卸载函数。`App.tsx`、`services/boot.ts`、`services/session.ts` 在卸载时同步停止服务和释放会话，取消延迟停止机制。
- `state/reset.ts` 还原白板、选区和工具等状态。`services/storage-scope.ts` 按会话和文件隔离本地缓存。`services/load-recovery.ts`、`services/drawing-looks.ts`、`services/host-sync.ts` 清理加载保护、绘图 Worker 和保存状态。
- `collab/comments.ts`、`collab/asks.ts`、`collab/AskPanel.tsx` 和 `services/agent.ts` 隔离批注、提问和附件。`services/version-history.ts`、`services/clipboard.ts`、`services/files.ts` 清理预览、剪贴板状态，丢弃上块白板的异步结果。

## 2026-12-12：白板原型 SVG

- `whiteboard-core/src/` 删除 `drawn-svg/vetting.ts` 及 `index.ts` 的导出，`check.ts`、`drawn-svg/layers.ts` 去掉手绘白名单检查。
- `whiteboard-editor/src/export/drawn-svg.ts` 和 `services/drawing-looks.ts` 保留渐变定义、标题和说明，照常重绘其余几何图形。带文字、裁剪等内容的 SVG 跳过重绘，使用 `currentColor` 且根元素未指定 `color` 时补上画笔颜色。解码失败或 XML 不是有效 SVG 时显示占位图。
- `whiteboard-core/src/schema.ts`、`image-source.ts`、`codec.ts` 将内嵌图片和编辑器同步上限对齐到单元素 JSON 262,144 字节。

## 2026-12-12：裁剪编辑器

去掉在 Coda 里用不上的功能，从源头删：删掉功能的模块、它的导入和登记、只为它存在的类型、状态、菜单项和样式，产物里不再有它的代码。不用 CSS 隐藏、开关或空实现。白板的核心编辑、批注、版本面板、Ask、图片（含裁剪）、箭头不动。

JSON 文件（`package.json`）没法写注释，改动只记在这里。

### 整板导出（PNG、GIF、MP4、JSON）

只能由 OA 外壳的「导出」发起（`onShellCommand('export_format')`），Coda 里没有这个入口。

- 删掉 `whiteboard-editor/src/services/export.ts`、`services/export-formats.ts`、`services/bench.ts`（OA 的基准测试钩子，也调导出），以及 `export/png.ts`、`gif.ts`、`mp4.ts`、`board-file.ts`、`flow-frames.ts`、`file-budget.ts`。`services/boot.ts` 不再启动它们。
- 版本预览要用的 `faceNameResolver` 挪到新文件 `services/face-names.ts`。版本预览画图用的 `export/paint.ts`、`frame.ts`、`images.ts`、`drawn-svg.ts`、`look.ts` 等留着。（2026-12-24 去掉了那张大图，只留 `drawn-svg.ts`、`look.ts`。）
- 删掉 7 个包：`motion-export`、`motion-core`、`motion-audio`、`motion-stage`、`server-sdk`、`wasm-motion`、`wasm-export`。`whiteboard-editor/package.json` 去掉对它们的依赖。
- 删掉 `editor-kit/src/downloads.ts`（`saveFile`，只给导出用）。编辑器的会话不再要 `downloads` 能力。
- `editor-kit/src/session.ts` 删掉 `hostAbilities`、`mayExportHere`（按 `downloads` 能力推导谁能导出），`connectHost` 的权限直接取 `roleAbilities`；`roles.ts` 去掉只给它们用的 `canSaveToHost`。
- 产物里少了 MP4 用的 mediabunny、GIF 用的 wasm-motion 和它的 Worker、PNG 优化与 PDF、ZIP 用的 wasm-export 和它的 Worker，以及视频帧用的 30 多个字体文件和它们的 OFL 许可文本。

### 超限视频的压缩

`editor-kit/src/video-shrink/`（Worker 里用 mediabunny 重新编码）和 `VideoShrinkNotice.tsx` 删掉，`editor-kit/package.json` 去掉对应的两个出口和对 mediabunny 的依赖。`whiteboard-editor/src/services/files.ts` 里超过 20 MB 的视频直接不收（Coda 的视图没有 WebCodecs，本来就压不了）。

### 白板计时器

右上角 pill 里的计时器：倒计时、结束时的光晕、铃声、贴纸播放一次动画。

- 删掉 `ui/Timer.tsx`、`services/chime.ts`、`lib/sticker-party.ts`。
- `state/preferences.ts` 去掉铃声偏好，`ui/BoardPill.tsx` 去掉计时器按钮和「Timer chime」菜单项，`ui/StickerGlyph.tsx`、`elements/MediaViews.tsx` 去掉贴纸的一次性播放，`styles.css` 去掉计时器的样式。
- 白板格式里的 `timer` 元素（`TimerView`）和 `board/timer` 文档留着：它们是格式的一部分，文件里有就照样显示。

### 多人协作的界面

在线成员、别人的光标和选中框、别人正在画的笔画和箭头、光标聊天、跟随别人和「Follow me」、别人的上传占位、经 room 共享的请求。

- 删掉 `collab/` 下的 `presence.ts`、`presence-sender.ts`、`peers.ts`、`colors.ts`、`follow.ts`、`follow-rules.ts`、`cursor-chat.ts`、`live-gestures.ts`、`gesture-wire.ts`、`peer-hands.ts`、`upload-wire.ts`、`PeerCursors.tsx`、`PeerSketches.tsx`、`CursorChatBox.tsx`，以及 `state/presence.ts`、`state/shown.ts`（把别人进行中的手势叠在白板上画、滑回原位）。
- `collab/publish-context.ts` 换成 `collab/current-view-context.ts`：视图上下文不再经 `room.presence` 发布，请求发出时现取，随请求交给宿主。
- 调用方：
  - `collab/index.ts`、`CollabBoardLayer.tsx`、`CollabOverlay.tsx`、`CollabChrome.tsx`、`asks.ts`、`ask-status.ts`、`claim-frames.ts`、`hooks.ts`（这一页的颜色就是头像色）、`uploads.ts`、`UploadPlaceholders.tsx`、`EmptyBoard.tsx`、`empty-tips.ts`、`tip-scenes.ts`（光标聊天的提示和动画）、`AskPanel.tsx`。
  - `elements/ElementsLayer.tsx`、`elements/hooks.ts`（直接按存储的白板画）、`elements/MediaViews.tsx`、`selection/AreaMarquee.tsx`、`services/auto-fit.ts`、`services/follow-agent.ts`、`services/session.ts`（不再要 `room`，去掉 `peerId`）、`services/face-names.ts`、`ui/BoardPill.tsx`（「Follow」「Follow me」菜单项）、`collab.css`（对应样式）。
  - 注释：`state/board.ts`、`state/selection.ts`、`state/camera.ts`、`canvas/BoardSurface.tsx`。
- editor-kit：
  - `follow.ts` 去掉 `held`、`heldChanged`（看板者跟随别人时暂停跟随 agent）。
  - `collab/comments.ts` 的 @ 名单不再从 room 取在线的人和成员，`followPeople` 改为只问宿主看板者是谁的 `learnViewer`；`CommentViews.tsx` 跟着改。
  - 删掉 `collab/presence.ts`（经 room 的在线状态）、`collab/PresenceViews.tsx`（别人的光标、选中框、头像），`index.ts`、`react.ts` 不再导出它们。白板的头像色用的 `collab/peer-colors.ts` 留着。
- 宿主（`plugin/view/host/capabilities/index.mjs`）不再给 `room`、`downloads` 能力。

### OA 自己装运行时的路径

`editor-kit/src/session.ts` 的 `connectHost` 原来调 `installRuntime(createPageProvider())`：宿主没装运行时的话，经 OA 外壳中转（`broker.ts`），或连 OA 的本地类型服务（`local-provider.ts`，访问权变了时调 `location.reload()`）。Coda 的视图在编辑器加载前就装好 `window.openartifacts`，这条路走不到。

- `connectHost` 改为只用宿主装好的运行时（`runtime/src/client.ts` 新导出的 `installedRuntime`），没有就报错。
- 删掉 `runtime/src/broker.ts`、`local-provider.ts`，以及 `client.ts` 里的 `createRuntime`、`installRuntime` 和提供者接口。

### 只给 OA 外壳录帧用的样式

`html[data-frame-capture]` 只由 OA 外壳录视频帧时设置。删掉 `styles.css`、`collab/collab.css`、`find/find.css` 里的这几条。

### 许可证

- mediabunny（MPL-2.0）不再进产物，也不再是构建依赖（`build/package.json`、`build/package-lock.json` 去掉它和只给它用的 `@types/dom-webcodecs`、`@types/dom-mediacapture-transform`、`tslib`）。
- 产物里原来随视频帧字体带的 `assets/*-OFL-*.txt` 随字体一起没了。
- 第三方许可原文随产物分发（构建脚本改动，不是 OA 源码改动）：`scripts/build-editor.mjs` 构建时记下真正进了产物的 node_modules 包，把每个包的许可文件复制到 `plugin/view/licenses/`（几个编辑器共用，文件名带内容的散列），并在各编辑器的 `licenses/README.md` 列出包、版本、许可、原文在哪。找不到许可文件就构建失败。
  - 字体：产物里只有 Inter（`@fontsource-variable/inter` 5.3.0，OFL-1.1），许可原文在 `plugin/view/licenses/` 的 `fontsource-variable__inter-<散列>.txt`。裁剪前也带着它，但没附许可文本。
  - 代码：React、react-dom、scheduler、use-sync-external-store、Base UI（react、utils）、Floating UI（core、dom、react-dom、utils）、clsx、zustand、Tailwind（生成的样式）是 MIT，lucide-react 是 ISC。压缩后它们原来的许可注释没了，现在都有原文。
  - 别的资源：贴纸用的 Noto 表情图运行时从 fonts.gstatic.com 取（视图的 CSP 不放行，实际取不到），不在产物里；产物里的 `data:image/svg+xml` 是代码里拼出来的图标，没有单独的许可要求。
  - Vite 注入的代码：产物里有 Vite 的虚拟模块 `vite/modulepreload-polyfill.js`、`vite/preload-helper.js`，以及 Vite 内置的 @rollup/plugin-commonjs 注入的 `commonjsHelpers.js`，都算在 `vite` 名下，许可原文取 `build/node_modules/vite/LICENSE.md`（MIT；@rollup/plugin-commonjs 的声明在它里面）。modulepreload polyfill 改编自 es-module-shims（MIT），Vite 的许可文件里没有它的声明，构建脚本在 vite 那份许可原文末尾补上 es-module-shims 的 MIT 原文。
  - 预编译的 WASM：新增 `packages/wasm-wb-geom/THIRD-PARTY-NOTICES.md`，列出 `generated/` 下 WASM 里的第三方代码：Rust 标准库（core、alloc、std，rustc 1.99.1，版权方照 Rust 的 `COPYRIGHT`）和 `std` 带进来的 hashbrown 0.17.1、dlmalloc 0.2.14，以及 wasm-bindgen 0.2.117，都是 MIT OR Apache-2.0，附两种许可原文。这份清单是从 WASM 字节里认出的来源（`producers` 段和内嵌的源码路径）整理的，本仓库没有这个 crate 的 Rust 源码和 Cargo.lock，没法从依赖清单核对。编辑器产物用到 wasm-wb-geom 时构建脚本把它复制成 `plugin/view/licenses/` 的 `wasm-wb-geom__THIRD-PARTY-NOTICES-<散列>.md`；`plugin/lib/oa/board-core.mjs` 也内嵌同一份 WASM 字节，`scripts/build-board-core.mjs` 把它带进 `plugin/lib/oa/`。
  - 认不出许可来源就构建失败：产物里每个模块要么来自 node_modules 包、要么是 OA 自己的 `packages/`、要么是 Vite 的虚拟模块，别的一律报错。
- OA 的 `LICENSE`、`NOTICE` 原文不变。

## 2026-12-12：iPhone 上的版本面板，复制走 Coda 的桥

| 文件 | 改动 |
| --- | --- |
| `packages/whiteboard-editor/src/styles.css` | 窄屏（≤ 640 px）预览旧版本时，版本面板收成矮抽屉（`--wb-history-drawer`，30dvh），预览区在它上面结束（`margin-bottom`），预览画面不再被面板盖住。宽屏不变。 |
| `packages/editor-kit/src/clipboard.ts` | 复制文字先经 Coda 视图桥的 `window.coda.copy(text)`（`copyThroughBridge`），在不是安全上下文的视图里也能把文字放进本设备的剪贴板。`writeClipboardText` 先走桥，没有桥或桥失败再走原来的路（剪贴板接口、外壳、复制命令）；`writeClipboard` 只有 `text/plain` 时也先走桥。受影响的是「Copy link to item」和链接卡片的「Copy link」。 |
| `packages/whiteboard-editor/src/services/clipboard.ts` | 菜单的「Copy」「Cut」改用 editor-kit 的 `copyWithCommand`，删掉 OA 自己的那份复制命令实现（`copyThroughCommand`），只留一套。删掉没有任何地方调用的 `copySelectionAsText`。白板的复制、剪切要写带元素的 HTML，桥只能写文字，所以照旧走浏览器的复制命令和 copy 事件。 |

## 2026-12-11：编辑器改造（保存栏提示、版本面板、剪贴板、粘贴图片）

### 保存状态交给外壳

| 文件 | 改动 |
| --- | --- |
| `packages/whiteboard-editor/src/ui/BoardPill.tsx` | 去掉右上角 pill 里的保存状态（`SaveStatus`：保存中、离线、出错、存不了的图标）。保存状态由外壳栏显示，见 `docs/design.md` 第 10 节。 |
| `packages/live-store/src/engine.ts` | 快照加 `parked`：搁置、不再重试的文档（存储拒收或编码器挡下，且还有改动没写），按路径排序；不变时是同一个数组。判断和状态（`status: 'error'`）用的是同一条规则，所以撤销那处改动后它随之消失。加 `caughtUp()`：手里的文档是不是已经含着听说过的全部改动（重连后重读期间不是）。写入的回答（成功或失败）、从存着的副本重新载入的结果套上之前，先把还没记成文档的本地改动记下（原来这一瞬间，最多 16 毫秒里的改动会从视图里消失、也不发出去），见仓库的 `test/view-live-window.test.mjs`。 |
| `packages/whiteboard-editor/src/services/host-sync.ts`（新增） | 把同步状态（`status`、`pending`、`parked`）交给宿主页面：变了就发 window 事件 `openartifacts:sync`，最新的一份也放在 `window.__openArtifactsSync`。 |
| `packages/whiteboard-editor/src/services/sync.ts` | 每次发布快照时调 `reportHostSync`。 |

外壳（`plugin/view/host/save-state.mjs`、`shell.mjs`）据此显示「有 N 处改动模块没收下」，不再按被拒的整批写自己记路径（GitHub issue #2）。

### 版本面板

| 文件 | 改动 |
| --- | --- |
| `packages/runtime/src/capabilities.ts` | `HistoryCapability` 加可选的 `scope()`、`setScope(scope)` 和类型 `HistoryScope`（`'session'`、`'all'`）。没有它们的宿主照旧。 |
| `packages/ui/src/history.tsx` | `HistoryPanel` 加可选的 `scope` 属性（`HistoryPanelScope`）：列表上方一排切换按钮（`data-history-scope`，每个按钮 `data-scope`、`aria-pressed`）。 |
| `packages/whiteboard-editor/src/ui/VersionHistory.tsx` | history 能力有 `scope` 时，面板显示「本会话 / 全部」切换（中文；面板其余部分仍是英文）。 |
| `packages/whiteboard-editor/src/services/version-history.ts` | 「恢复选中元素」（`restorePickedElements`）改走 `history.restore(n, ['db/elements/<id>', …])`：先把本页没写出的改动写出，再由宿主做局部恢复，版本里记上 `restoredFrom`。原来是本页的一步可撤销改动，版本里看不出是恢复。新增 `elementHistoryPaths`。 |
| `packages/ui/src/layout.tsx` | 提示（toast）的层级从 1100 降到 950：在菜单、弹出层（1000）之下，仍在对话框（900、901）之上。原来右下角的提示（如「Sent to the agent」）会盖住缩放菜单最下面的「Version history」。 |

已知：恢复一个现在已删掉的元素时，只写回它自己的文档，不动 `board/meta` 里的顺序，它会排在最上层。

### 剪贴板和粘贴图片

| 文件 | 改动 |
| --- | --- |
| `packages/editor-kit/src/clipboard.ts` | 新增 `copyWithCommand`：经 `document.execCommand('copy')` 写文字格式（`text/plain`、`text/html`）。`writeClipboardText` 在没有 `navigator.clipboard`（不是安全上下文，如 Coda 的插件视图）或浏览器拒绝时改用它；`writeClipboard` 只有文字格式时也用它。白板的「Copy」「Cut」原本就经复制命令，不受影响；受影响的是「Copy link to item」、链接卡片的「Copy link」。 |
| `packages/whiteboard-editor/src/lib/pasted-paths.ts`（新增） | `pastedPicturePaths`：粘贴的文字是不是图片文件的路径（一行一个：绝对路径、`file://` 地址、相对路径）。 |
| `packages/whiteboard-editor/src/services/clipboard.ts` | 粘贴的文字是图片路径时：剪贴板里另有图片文件就插入文件；没有就经宿主的 `localFiles.readImage(path)`（Coda Artifacts 的模块按路径读会话工作目录里的图片）读出来插入；一张都读不出就照旧当文字贴。Mac 上在 Finder 里复制图片，剪贴板里只有路径。 |

## 2026-12-10：复制进本仓库

起点。复制的文件（根目录的 `LICENSE`、`NOTICE`、`tsconfig.json` 和 `packages/`，共 961 个）与上游逐字节一致，见 `SOURCE.md`。

## 2026-12-24：调整面板的三处收尾

- 文档：「调整」收起时，正文回到打开前看的地方，前提是这中间人没自己滚过（正文上的滚轮、手指滑动，或位置变了）、没打字、没从面板去别处（`markdown-editor/src/visit.ts`，新增；`sheet.ts` 的位置多了「还在不在原处」「跟着改动走」；`preview.ts`、`tuning.ts`、`document.tsx`、`tune.tsx`、`tune-desk.ts`、`chrome/tune.tsx` 接上）。和白板一致。
- 文档：打开面板时把引着的字带过来，改成等正文尺寸稳了再量。手机上块停在底边时，原来量早了，字会留在块后面。
- 外框：几块面板时，开着的那一块的名字滚到看得见；重画名字那一排时，横向位置等右边的钮装上以后再放回去；放不下时还有名字的一边淡出，和底边那条一样（`editor-kit/src/chrome/mount.ts`）。
- 提示条让开停在底下的块、浮着的条和升起的框：位置由外框给（`--ca-toast-foot`、`--ca-toast-right`，`place.ts` 的 `toastOf`），`ui/src/layout.tsx` 读这两个值；批注列表里另算右边的那一套删掉（`CommentList.tsx`、`list-host.ts`）。iPhone 上开着批注气泡时原来放回低处，气泡改成从底下升起的框以后会盖住它的回复框，那条规矩删掉（`whiteboard-editor/src/chrome/tools.ts`）。
- 点的地方和字号补到规矩上（手指 44、鼠标 24、字不小于 11）：手机上批注气泡和清单里的按钮、「发给助手」那个链接（`cds/comments.css`，连同 `comments-css.ts`）；正文旁标记的热区在窄屏往左挪，不让页边切掉（`markdown-editor/src/RemarksView.tsx`）；白板图钉手指点的范围从 36 放到 44，鼠标上不放（`cds/comments.css`）；头像里的字、版本和最近文件那一行的小字提到 11 以上（`cds/cds.tsx`、`CommentViews.tsx`、`chrome/styles.ts`）；看旧版本那一条上中间的时间不接指针，叠着的那一截归左右箭头（`chrome/styles.ts`）。
- 线程指着的东西删掉以后，从「全部批注」里点那一行照样开得出卡片（写明内容已删除）；原来只标成当前行，什么都不出（`editor-kit/src/collab/CommentViews.tsx`）。
- 焦点停在图钉上时按 Esc 收得掉开着的那一块（原来批注层把这一下拦在里面，外框收不到）；提示条让开手上的贴身条（`editor-kit/src/collab/cds/layer.tsx`、`chrome/mount.ts`、`chrome/place.ts`）。
- 提示条在比它窄的页面里收窄，关闭钮加大到点得着（`ui/src/layout.tsx`）。
- 手机上 `+` 那一层开着时从标记打开一块，那一层跟着收（原来没处摆，盖到左上右上，`chrome/state.ts`）；底中那一句（「看全部」「回到刚才的地方」）让到停在底下的块上面（`chrome/mount.ts`、`styles.ts`）；滑杆整根至少 24 高，手指上的预设钮 44（`cds/comments.css`）。
- `chrome/mount.ts`：底中那一句遇上贴身条时挪到它上面；提示条让开底中那一句。
- `chrome/place.ts`：能放的地方比贴身条还矮时，贴身条往上让一点（不盖左上右上那一排），尽量不压停在下面的块。
- `chrome/mount.ts`：按下不在浮层里、抬手才落到它上面的点按不算数（手机上点一下大件，贴身条弹到指尖下面，会点到「删除」）。
- `chrome/mount.ts`：面板名字那一排，人横着滑过以后，开着的那个名字只是变了宽窄时不再拉回去。
- `markdown-editor/src/remarks.ts`：气泡让出的地方变少、浏览器把滚动位置往回夹时，照样算没人滚过，收起后回原处。
- `collab/CommentViews.tsx`：图钉叠在页边「更多批注」撑大的热区上面。
- `collab/cds/comments.css`：页边「更多批注」的热区，手指点时往外撑 20（原来 8），够到 44。

## 2026-12-24：左上名字那一层补齐

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/mount.ts`、`chrome/styles.ts` | 名字那一层列出最近改过的文件，点了直接换过去；名字太长时中间省略；出事的那句话点开在下面写全；底边和选中条横着能滑时两头渐隐；批注气泡开着时点正文只收气泡。 |

## 2026-12-24：新布局预览里看着不对的三处

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/pins.ts`、`collab/CommentViews.tsx` | 批注标记和面板标记先挑不压字的一边：右下、右上、左下、左上。现在那一边还空着就不换，挪、缩时不来回跳；四边都占着才压。原来只按屏幕高度决定放上放下。给了 `obstacles` 的编辑器才这样，别的照旧。 |
| `whiteboard-editor/src/collab/pin-room.ts`（新增）、`collab/CommentPins.tsx` | 白板上要躲开的：画出来的每一行字，和左上、右上两块。 |
| `editor-kit/src/chrome/place.ts`、`chrome/mount.ts`、`chrome/styles.ts` | 看旧版本那一条只留时间还放不下时，日期叠到几点上面，两行小字。 |
| `whiteboard-editor/src/lib/opening.ts` | 打开时再缩不到 15% 就能全露出来的，缩一点居中；要缩得更多的照旧按 0.6875 从左上角摆起。 |

## 2026-12-24：贴身条不盖住选中那样自己的标记

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/index.ts`、`chrome/place.ts`、`chrome/mount.ts` | 选中可以带 `marks()`。贴身条先在上下两边里挑不盖住它们的（手指下按 44 见方算），正摆着的那边没被挡就不换；两边都挡就横着让，再不行越过标记远一点；实在让不开，至少让标记中心露着。 |
| `editor-kit/src/collab/CommentViews.tsx` | 图钉挪了告诉外框一声（拖着的不追）；没发出去的话的图钉带上是第几份。 |
| `whiteboard-editor/src/chrome/tools.ts` | 把挂在选中那几样上的图钉交给外框。 |
| `editor-kit/src/chrome/swipe.ts` | 拖完滑杆 600 毫秒里又碰了一下，或松开滑杆时还有手指按着，抬手后四角照样回来；原来靠滚动的文档会一直藏着。 |
| `editor-kit/src/chrome/mount.ts` | 手指正按在左上名字那一层里时，新到的版本、最近改过的单子先不换上，松手后再画：按着时整层换掉，这一下点按就丢了。 |

## 2026-12-25：读回记录之前拨了一个控件，别的控件不留在猜的取值上

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/proposals.ts` | 重新载入后、采纳记录读回来之前，控件先按上次采纳还立着停着。面板记下人拨过哪几个（`touched`，`set`、`touch`；还原、写进去时清掉）；改判立着哪一次时，拨过的不动，别的跟过去。原来人一拨，整组取值都留着，没碰过的停在旧取值上，再采纳就又来一遍。 |
| `whiteboard-editor/src/chrome/tune.tsx`、`markdown-editor/src/panel.ts` | 单个控件和预设经 `touch` 报上点到了哪几个（和停着的数一样也算）。 |

## 2026-12-25：「回到这一版」写的时候看得出来

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/index.ts`、`chrome/mount.ts`、`collab/version-chrome.ts` | 看旧版本那一条多带 `restoring`：从点下去到写完（先存没存的、重读版本列表、写），那一颗写「正在恢复…」、点不动。原来这一段界面什么都不变，再点也不理。 |
| `editor-kit/src/chrome/{index,place,mount,styles}.ts`、`README.md` | 底边上方能一直留一句话（`notice`，可带一颗按钮，iPhone 上跟着滑动藏）；编辑器能说调整停右边后内容至少留多宽（`tuneKeeps`，留不出停下面）；名字旁的话能标成一直在的（`standing`，跟左上一起滑动隐藏）。没有用到这三样的地方，界面不变。 |

## 2026-12-25：机器慢时收起「调整」，正文照样回到打开前

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/visit.ts` | 把面板说的字带到眼前以后，隔两帧才量停在哪；原来正好在这两帧里收起就不回去了。现在这一会儿也算「只被我们自己挪过」，收起回到打开前看的地方。 |
| `markdown-editor/src/steady.ts`（新增，从 `sheet.ts` 挪出来）、`document.tsx`、`old-view.ts` | 正文变宽变窄时，尺寸已经变了、浏览器的通知还没到的那一会儿不记「眼前是哪」。原来滚动停下的计时正好在这时到点，就把重折以后的位置记成人看的那一处，放回原处放错了地方，「调整」收起也不回去了。 |

## 2026-12-25：从标记打开「调整」，不抢人已经点进去的焦点

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/TuneDock.tsx` | 焦点晚一帧才跟到面板上；画得慢的时候，人可能已经点进里面的滑杆、输入框，再把焦点拿走，接着按的键、打的字就没处去了。现在焦点已经在面板里面就不动它。 |

## 2026-12-25：看旧版本时，跟着走的贴纸不再算不一样

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/services/old-version.ts` | 别人把贴着的那一张挪开后，页面过一两秒会把跟着走的贴纸写进文件，这张没人动过的贴纸于是出现在「和现在比」里，单独恢复它又会被页面写回去。现在把旧版本上的贴纸照同样的规则放到现在的那一张上，对得上就不算；人在卡片上挪过它、贴着的那一张没了，照旧算。人自己拖着卡片走、贴纸跟着的，也一样不算了。 |

## 2026-12-25：可调面板的控件照现在的内容停、撤掉的采纳当没采纳过

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/proposals.ts` | 面板可以跟着内容走（方案带 `start`，或格式的 `follow`）：没拨过的控件停在内容现在的地方，逐个记拨过哪几个；效果只留拨过的控件管得着的部分（拨过的一起放回原处算一遍，再各换别的取值算几遍，和哪一遍不一样的才留；后面这几遍有算不出来的、又落下了改动时记 `vague`，`tune/body.ts` 说一句）。`watchRevoked`：采纳改过的地方全回到采纳前的标出来。 |
| `editor-kit/src/tune/body.ts`、`tune/dock.ts` | 停着的取值跟内容走；撤掉的采纳不写「上次采纳」。「内容变过」在拨过控件以后照样算，按着滑杆时等松手。 |
| `runtime/src/capabilities.ts` | `Proposal.start`；`ProposalsCapability` 加 `measure`、`others`、`only`、`reverted`，`compute` 多可选的 `quiet`。 |
| `whiteboard-editor/src/collab/proposal-panel.ts`、`chrome/tune.tsx`、`markdown-editor/src/panel.ts` | 记下人拨的是哪个控件；内容变了看一遍哪些采纳撤掉了。 |

## 2026-12-25：文档换到别的文件再回来，停在读到的地方

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/whereabouts.ts`（新增）、`markdown-editor/src/document.tsx`、`markdown-editor/src/main.ts` | 关掉一份时记下眼前头一行写着什么、在多高，再打开时摆回那里（原来每次都回到最顶上）；离开时上面多了少了几行，跟着那一行的字走。只记在这一页里，整页重新载入从头看起。 |

## 2026-12-25：没收到回答的那一批，原样再交，不拆回待发

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `live-store/src/engine.ts` | 一批写以 `unavailable` 失败（没收到回答，可能已经写进去了）时，这一批仍算在途，隔一阵原样再交（`transport.write` 的 `again`），直到有说到这批写本身的答复（成功、`invalid`、`not_found` 等；忙 `resource_exhausted` 不算）。它等着再交时不发新的批，之后的改动排在它后面（`flush` 有新改动在等时马上再交它，新的批紧跟着交给传输层；`retry` 也催）。要求传输层按交来的先后发：一批没送成时，跟在它后面、还没发的几批以带 `held` 的错误交回，引擎并回待发。传输层说确定没写进去的批（一个请求都没发出去，或路上被明确挡下；在错误上标 `notWritten`）不算结果不明，同样拆回待发，改回去就抵掉，不拦别的改动。原来是拆回待发、和攒着的并起来重算成新的一批：撤销在途时按了重做会算成“没有要写的”；已经写进去的那批会再写一遍，盖掉别人之后的改动。见仓库的 `test/view-adopt-wire-random.test.mjs`、`test/view-abandoned-same-field.test.mjs`。 |
| `live-store/src/transport.ts`、`runtime/src/capabilities.ts` | `write` 加第二个参数 `again`：这个数组交过、没有答复；能认出来的存储不能写两遍。 |
| `whiteboard-editor/src/services/sync.ts` | 把 `again` 传给 `db.write`。 |

## 2026-12-25：收起、换文件，都回到人自己最后停的地方

路径相对 `packages/markdown-editor/src/`。人自己滚过、打过字之后，之前记的就作废。

| 文件 | 改动 |
| --- | --- |
| `borrow.ts` | 新增文件：「调整」面板和批注气泡把正文带到眼前记在同一笔账上。原来两边各记各的：气泡认像素（别人在上面插几行就不回去了），人滚走后又点开一条再收起会回到最早那处；面板在人滚过又带一回以后停在带到的地方；先收面板、后收气泡停在面板带到的地方。现在都回人停的那处，认字。开着两样时先收一样，另一样还看着它那段字，最后一样收起才回。 |
| `visit.ts` | 只剩等尺寸稳了再带、收起时等几帧两件事，记账交给 `borrow.ts`。 |
| `remarks.ts` | 气泡带正文、收起回原处改用同一笔账；让出地方时浏览器夹回的那一点不算人滚的。 |
| `whereabouts.ts` | 离开时记哪一处、回来摆回去收进 `depart`、`arrive`。只问记下的那一处在哪，不滚回去再看。 |
| `sheet.ts` | 记下的一处多答一句 `where`；正好在那一行头上插几行时认原来那几个字。`spot()` 没有用处了，删掉。 |
| `preview.ts`、`block-mark.ts`（新增） | 记下的一块跟过正文改动的话，重画掉了按正文位置再认（原来别人一改就认不出、不回去）；没跟过改动的照旧。同样多答 `where`，删掉 `spot()`。 |
| `steady.ts` | 「最顶上」那一处挪出来给 `borrow.ts` 共用。 |
| `document.tsx`、`tune.tsx`、`tuning.ts` | 接线。预览重画前后跟账本说一声；批注卡片里头的滚动不算人滚了正文。 |

## 2026-12-25：弹提示条、批注气泡长高时不再记一条没有来源的「Script error.」

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `ui/src/toast-fit.ts`、`ui/src/layout.tsx` | 提示条限高要看尺寸变化，改成下一帧才开始看（`watchSizes`）。原来组件库在自己的尺寸回调里量完提示条当场重画，限高的钩子跟着在回调里重跑、开始看新元素，浏览器这一帧派不到，报尺寸观察循环。客户端里视图的来源不透明，这一条只剩「Script error.」，错误收集器滤不掉，诊断里记成「未捕获的错误」。 |
| `markdown-editor/src/card-height.ts`（新增）、`RemarksView.tsx` | 手机上批注气泡长高时同样会报一次：量到高度的回调里正文马上改让出的地方，层级更浅的正文这一帧派不到。改成下一帧再告诉正文（头一次仍当场告诉）。 |

## 2026-12-25：框和起跑分出不用 React 的一半，整页打开的网页也用

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/run.ts`（新增） | 一次运行的那个框，从 `PageFrame.tsx` 分出来：挂监听、接口子、不回话和跳走；加了问滚到哪几处（`spots`）、和框里那只手说话（`hand`）。 |
| `editor-kit/src/frame/starts.ts`（新增）、`start.ts` | 组件看的那份状态（zustand）分到 `starts.ts`，`start.ts` 只剩起跑，不引别的库。 |
| `editor-kit/src/frame/host.ts`（新增） | 给宿主页打包的入口（`scripts/build-board-core.mjs` 打成 `plugin/lib/oa/page-frame.mjs`，`still.ts` 打成 `page-still.mjs`）。 |
| `editor-kit/src/frame/boot.ts`、`talk.ts` | 隔离框里的 `localStorage`、`sessionStorage` 换成内存里的替身；报没载入的文件带上几个；报滚到哪几处，重来以后滚回去，人一动手就停。 |
| `editor-kit/src/frame/key.ts` | 加 `wholeKey`：整个文件就是一份网页的指纹，连文件编号一起算。 |
| `editor-kit/src/frame/start.ts` | 宿主的能力改叫 `frames`（原来叫 `cards`），卡片和整页共用。 |
| `editor-kit/src/frame/inside.ts`、`inside-dom.ts`、`inside-find.ts`、`inside-patch.ts`、`inside-pick.ts`、`inside-talk.ts`（新增） | 框里的那只手，只给整页打开的网页用：认编号、指一处（含空处的一点、大一圈小一圈）、描边、画标记、报位置、就地换。打成一段脚本，跟着引导脚本进框。在指的时候，嵌着的网页（`iframe` 这几样）不收点按，点中的答它自己；从它上面滑照常滚，手指滑、里层滚得动时滚的是里层。没在指的时候按了 Esc、网页自己没用掉的，也报一声（`escape`）。 |
| `editor-kit/src/collab/comments.ts`、`CommentViews.tsx` | 适配器加可选的 `useNotes`：卡片头下面各占一行的提示。 |

## 2026-12-25：没有返回箭头时，左上名字的左边不再只剩 2px

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/styles.ts` | 名字紧贴返回箭头的那条规则只在箭头露着时生效（箭头收着时还在节点里，原来照样命中）。 |

## 2026-12-25：iPhone 上划了藏、点空处出来

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/{swipe,mount,styles,index,examples}.ts`、`README.md` | 三种格式一条规矩：划过 8px 藏，停下来不自己回来，点空处只管出来；正用着工具的那一颗不藏，放下工具、点「完成」、换了文件时一起出来。前面记着的「抬手回来」「往回滚出来」「到顶到底出」「内容变短出来」「点空白切换」都去掉了。`Chrome.motion` 换成 `swiped`、`tapped`、`hold`。左上名字旁没有「返回」时，名字左右留白一样宽。 |
| `whiteboard-editor/src/services/blank-tap.ts`（新增）、`tools/{select,old-version}.ts`、`chrome/tools.ts` | 画布上点到没有元素的地方时告诉外框。 |

## 2026-12-26：外框能整套收起

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/tuck.ts`（新增） | 收起的规矩：人收的、开始用内容自己让开的、指一处时让开的各算各的；哪几块让开、细条出不出；收着时来了什么新的、那一句怎么说。 |
| `editor-kit/src/chrome/{mount,styles,index,state,facts,examples}.ts`、`README.md` | Mac：底边末尾一颗「收起」，按了左上、右上、底边一起让开，只留底边正中一条细条，点它或按 ⌘\ 回来；收着时来了新东西，细条变成一句；要人办的话只有那一块出来。收着时看旧版本，左上、右上自己放出来，退出以后照旧收着。「看看」只回了一句就打开那一条。iPhone：右下那一颗后面接着「收起」，和划一下是同一个藏着。记在哪由宿主给（`ChromeOptions.tucked`，一个是或否）；`Chrome.motion` 多 `aside`，多 `toggleTucked()`，`ChromeState` 多 `tucked`，`Assistant.comments` 多 `replies`、`latest`。「只能看」算一直在的话，跟着收；要人办的话挤在一起时名字先缩。 |
| `editor-kit/src/collab/comments.ts`、`whiteboard-editor/src/chrome/{mount.ts,talk.tsx}`、`markdown-editor/src/chrome/{mount.ts,talk.tsx,editor.ts}`、`markdown-editor/src/{document.tsx,main.ts}` | 数出助手回了几句（`agentReplies`）、找出最后回话的那一条（`latestReplied`）交给外框；两个编辑器把记收没收的那一份接上。 |
| `whiteboard-editor/src/tools/{hit,select,old-version}.ts`、`services/blank-tap.ts`、`chrome/tools.ts` | iPhone 上四角藏着时，点分区里面的空白和点空处一样：只叫回四角，不选中（边框的手指容差也算空白）；标题和里面的东西照旧选中。 |

## 2026-12-26：批注正文里的链接不再被下面的「编辑」盖住

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/cds/comments.css`（重编 `comments-css.ts`） | 「编辑」为了好点往上借的地方压住了正文最后一行，那里的链接点成了编辑。正文里的链接抬到它上面一层，「编辑」的点按区大小照旧。 |

## 2026-12-26：收起、焦点的几处修正

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/{index,mount,examples}.ts`、`README.md`、`whiteboard-editor/src/chrome/bottom.ts` | 「正拿着工具」由格式标（`Act`、`Opener` 的 `tool`），不再从亮着推：文档收着时光标走到标题、粗体、列表、链接里，底边不再冒出来。白板的便签、文字、形状、画笔、图片、表格、分区都标了，和原来一样。 |
| `editor-kit/src/collab/comments.ts`、`chrome/{index,mount,tuck}.ts`、`whiteboard-editor/src/chrome/talk.tsx`、`markdown-editor/src/{document.tsx,main.ts}`、`markdown-editor/src/chrome/{editor.ts,talk.tsx}`、`editor-kit/src/tune/pick.ts` | 批注、调整的清单到手没有各自另外说（`listed`、`comments.ready`、`tune.ready`），各自到手了才各自开始数：收着重新打开、清单来得慢或头一次没取到时，早就答过的不再说成「助手回了一句」，早就有的不再说成「助手给了 2 块新的调整」；收着时换到另一份文件也一样，不和上一份的数比。 |
| `editor-kit/src/focus/pointed.ts` | 指着的几处一处都认不出、画面上什么也没有时，Esc 和点别处不再被它吃掉一次。 |
| `markdown-editor/src/pointing.ts` | 宿主改成一动就看一眼人选着什么，没选字时不再为它拼出整份正文。 |

## 2026-12-26：收起、点别处的五处修正

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/focus/pointed.ts` | 点别处只收按下时亮着的那一处：按下到收掉之间助手换了一处指，什么都不收。 |
| `editor-kit/src/chrome/{mount,tuck,index}.ts`、`README.md` | 收着时来没来新东西：清单第一次到手的数就是起点，不再等 1.5 秒（那一段里回的话会被吞掉）；清单一时又没了照上回的算；换文件重来。带蓝点的细条点下去和点「看看」一样。 |
| `editor-kit/src/chrome/mount.ts` | 收起不挪内容，面板停在底下的窄窗也一样：只有面板和细条落下去。 |
| `editor-kit/src/chrome/{swipe,mount}.ts` | 同一根手指只算一样：动过 8px 的（包括抬手时才超过的）只算划，不再接着当点了空处。 |

## 2026-12-26：界面用词统一

同一样东西只用一个叫法：插件、助手、批注、版本、别处、写进文件、没存上、再试一次。只改显示的字，不改行为。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/mount.ts`、`collab/{CommentViews,TuneBlock}.tsx`、`collab/{comments,restore-points,talk,version-viewer}.ts`、`frame/PageFrame.tsx` | 批注、版本、重试、关掉和网页卡片那几句的说法。 |
| `html-editor/src/{panel,status}.ts`、`live-store/src/engine.ts` | 保存状态和面板里的说法。 |
| `whiteboard-core/src/anchors.ts`、`whiteboard-editor/src/{App.tsx,collab,elements,lib,services}` | 网页卡片、素材、冲突提示的说法。 |

## 2026-12-26：别处挪了便签、贴纸跟着走，不拦「采纳」

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/proposals.ts`、`runtime/src/capabilities.ts` | 交出去之前再比一次时，把格式的规整一起给宿主：规整顺带改的不算别处改了那一处。原来模块替贴纸挪的那一下，会被当成别处刚改了贴纸，要人再点一次。 |

## 2026-12-26：左上那一句挤的时候，「再试一次」不伸到右上去

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/styles.ts` | 那颗按钮从两个字换成四个字，给它留的最小宽度没跟着加：窄窗口、手机上名字又长时会伸出左上那一块，碰到右上。加够；350 宽以下的手机上折成两行。 |

## 2026-12-26：批注指着哪里由模块照版本记录推，页面只管没存下的那一小会儿

位置记在版本记录旁边，来一版推一步（`plugin/lib/text/drift.mjs`）。页面不再停手核对、不再存锚。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `markdown-editor/src/tracker.ts` | 重写：打字、别处的改动套进来时平移（人打字没碰到的只换算坐标，不取整份正文：大文档上每键都拼一遍，每键多花约四分之一）；锚换了就用锚的；没了、说不准都听锚的。`anchorOf` 给要交的草稿照现在的字建锚，字刚被别处换过的不建，用原来的。 |
| `markdown-editor/src/keeper.ts` | 删掉。 |
| `markdown-editor/src/{remarks,posting,titles}.ts`、`{document,RemarksView}.tsx` | 跟着改接口：不存锚，`saved`、`move` 去掉。 |
| `runtime/src/capabilities.ts` | `TextTools`：加 `slide`、`pieces`、`near`、`standing`，去掉 `trace`、`realign`、`step`、`fits` 和 `locate` 的 `hint`。只有类型。 |
| `whiteboard-editor/src/collab/{said,say-words}.ts` | 几个字在哪：记住上一次的字和位置，跟着平移；补发时照现在的字换锚，没了的照原来的锚交，由模块说。 |
| `whiteboard-editor/src/collab/{said,comments}.ts` | 照改动推的位置，卡片上写「内容改过，可能是这一处」，和文档、网页一样。 |
| `html-editor/src/remarks.ts` | 文件变了，存下的每一条都问一遍要换成什么样，不先挑「说得准」的跳过：指着几个字的，前面多了几行也要跟着平移。不用换的由宿主挑。 |

## 2026-12-27：「正看着什么」只留焦点那一份

发批注时随信带去的「正看着哪里」，改成宿主当场向 `focus` 能力问一次：和助手用 `focus` 工具问到的是同一份，多了第几版、选中的一格和几个字、是不是在看旧版本、正试着哪块面板。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/collab/current-view-context.ts` | 删掉。 |
| `whiteboard-editor/src/collab/comments.ts` | 不再另外登记。 |
| `runtime/src/capabilities.ts` | `CommentsCapability` 去掉 `describeView`；`FocusCapability.watch` 写明交给助手时也会问。 |

## 2026-12-27：网页自己记住的东西，框里这一半

启动时给了记着的那一份，网页的 `localStorage` 从那儿接着，改了哪几项告诉页面，别处改了的也换进来。不给的（白板的网页卡片）照旧只在内存里。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/boot.ts` | `BootGift` 加 `kept`、`room`。改动头一次马上说，之后隔 100 毫秒；答滚到哪、把话交给手以前先说完；放不下时只说一声。别处改的换进来，照浏览器的规矩发 `storage`，自己还没交到的几项不盖。 |
| `editor-kit/src/frame/talk.ts` | 口子上多一种 `kept`，两头各一句。 |
| `editor-kit/src/frame/run.ts` | `giftFor` 收 `kept`、`room`；`FrameEvents.kept`、`FrameRun.tellKept`。 |
| `editor-kit/src/chrome/{index,mount,styles}.ts` | 名字那一层多一行「清掉网页记住的东西」，宿主给了 `FileFacts.kept` 才有。 |

## 2026-12-27：网页自己存的，不再送回给它自己

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/run.ts` | 网页存 `boardEmbed` 时先记下它手里是什么，再交出去，没收下才还原：以前交的当口各处对一遍，会把它刚存的又经 `onLoad` 送回给它。 |
| `editor-kit/src/frame/boot.ts` | 别处删光了也一项项发 `storage`，不合成一句 `key: null`；对面已经收到的那几项不再记着。 |

## 2026-12-28：画面上助手那句话点得开，能回一句

路径相对 `packages/`。

「看这儿」和「我在改这儿」的那句话是一颗按钮（手指按的地方不小于 44，鼠标不小于 24，键盘走得到）。点它在那一处起一句批注，上面写着助手那句话，只能发给说话的那个会话；那句话单独存在批注上，图钉挪走了还在。回过的再点，开原来那一条。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | 指向和虚框带 `session`、虚框带 `anchor`；`CommentCreate.mark`，`CommentThread.mark` 多 `id`。 |
| `editor-kit/src/focus/{pointed,working,styles}.ts` | 那句话从一块字改成按钮（`sayButton`），点了发 `ca-reply-mark`。点它不算「点了别处」。 |
| `editor-kit/src/collab/comments.ts` | 接 `ca-reply-mark`：回过的打开，没回过的起草稿；适配器可给 `marked`。回的是哪一句记在草稿那一条上（`Draft.mark`，跟着存下），一处、一个对象各留各的，发给开头时的那个；`setDraft` 带记号、`resumeDraft` 照图钉接着写。现成答法撞上已处理的：说模块那一句，清单重取，不重新打开。 |
| `editor-kit/src/collab/CommentViews.tsx`、`cds/comment-composer.tsx` | 这种草稿上面写着那句话（折行），下面一行「回给说这句话的会话」，没有「先记下」。 |
| `editor-kit/src/collab/{CommentViews.tsx,cds/comments.css}` | 「想问你」的问号和答法边框用助手那种紫，和两种框、那两句话一个颜色（之前是强调色蓝）。 |
| `whiteboard-editor/src/collab/{comments,comment-places,CommentPins}.ts(x)` | `marked`：落点当草稿，记下这会儿的位置（那样东西删了框子不跟着没）；虚框里不再套批注自己的框（`framed`）；回话时藏着的标记回来。 |
| `markdown-editor/src/remarks.ts`、`html-editor/src/remarks.ts` | `marked`：这两种的锚在落点的 `location` 里，不在 `anchor` 里；文档回「我在改这儿」时不给那几个字上底色。 |
| `whiteboard-editor/src/collab/EmptyBoard.tsx` | 助手手上正弄着（虚框画着，哪个会话的都算）时起步提示收掉，框没了再回来：以前只认旧的认领数据。 |

## 2026-12-28：调整面板先看再选、描出动了哪几处，停手以后说哪一项不起作用、合起来出了什么毛病

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/proposals.ts` | 先看（`peek`）只画，不动取值和「拨过哪几个」；画哪一份只有 `draw()` 说了算。算一组取值的结果都经 `effectAt`，算过的记着。停在名字上（`name`）、手指点的（`tapped`）叫格式描边。停手以后算两句：拨过却不起作用的、比原来多出的毛病（`Asides`）。格式多三样可以不给的：`outline`、`troubles`、`seek`。 窗口失焦、整页确实没有焦点了（`document.hasFocus()` 为假，焦点进了网页那个框不算）当作鼠标移开，收掉先看和名字上的描边；鼠标在原处再动一下又看得见。 |
| `editor-kit/src/tune/outline.ts` | 新增：描边共用的几个数和类型。 |
| `editor-kit/src/tune/{body,dock}.ts`、`collab/{TuneDock,TuneBlock,TunePanel}.tsx`、`collab/cds/{comments,tune-block}.css` | 选项、开关、颜色、预设和名字听鼠标停上去；开关的名字不再拨动开关。控件底下「这会儿不起作用」一行，按钮上面「这样拨，……压住了　看看」一行。 |
| `editor-kit/src/frame/inside-tune.ts`、`inside-talk.ts`、`inside.ts` | 新增一段问到才送进框里的：几条选择器现在选中了哪几样；页面是不是比画面宽了、哪几样的字被切掉了。 |
| `editor-kit/package.json` | 导出 `tune/outline`。 |
| `whiteboard-editor/src/collab/tune-outlines.ts` | 新增：描哪几样、亮一下。 |
| `whiteboard-editor/src/collab/{proposal-panel.ts,CollabBoardLayer.tsx,collab.css}`、`chrome/tune.tsx` | 在板子上画那几个框；压住了、出了分区照画出来量的大小问宿主；「看看」把视角移过去。 |
| `markdown-editor/src/outlines.ts` | 新增：两份正文差在哪几段，描出来。 |
| `markdown-editor/src/paragraphs.ts` | 多一样：两份正文差在哪几段、表格差在哪几格。 |
| `markdown-editor/src/{effect,panel}.ts`、`tune.tsx`、`styles.css` | 在效果预览上描那几段。 |
| `html-editor/src/{page,panel}.ts`、`tune.tsx` | 换得了现成画面的才先看；描边、毛病问框，毛病和没试时量的那一份比。 |
| `runtime/src/capabilities.ts` | 类型：`ProposalsCapability` 的 `tries`（原来的 `others` 去掉）、`troubles`，`PageView` 的 `fits`、`touched`、`flaws`。 |
| `tune-editor/src/{panels,tune}.ts` | 「这会儿不起作用」在参数页也写；先看和描边不接。 |

## 2026-12-28：上传目录里的文件，和开着时再点某一行

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `protocol/src/link-target.ts` | 出发的文件夹是绝对路径时（工作目录以外、宿主放行的目录里的文件），拼出来的链接仍是绝对路径。 |
| `runtime/src/capabilities.ts`、`markdown-editor/src/document.tsx` | `links` 能力多一个可选的 `onArrival`：开着的这一份从页面外面又被点到某一处时，照页内链接 `#…` 滚过去，正看着旧版本的先回到现在的。 |

## 2026-12-28：图片接上真的按步撤销

| 文件 | 改动 |
| --- | --- |
| `packages/image-editor/src/desk.ts` | 撤销、重做有几样没动时，说清是谁后来改过、哪几样（`stuck`）；不止一层、不认识的项照模块给的原因说。 |
| `packages/runtime/src/capabilities.ts` | `LayerReceipt` 的 `undone.skipped` 每条加可选的 `touched`：整层没退成时，别人在上面改过哪几项。 |
| `packages/editor-kit/src/chrome/mount.ts` | 底中一闪的那句不被手机上展开的 ＋ 盖住：在 ＋ 里按了一样、回的那句挪到它上面。 |

## 2026-12-28：「请助手做」的词表

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/ask/{index,table,image}.ts` | 新增：词表的样子和认词、加、拿掉、搜几个纯函数，和图片的那一张表。页面、模块、测试三处读同一张。 |
| `editor-kit/package.json` | 导出 `ask`。 |

## 2026-12-28：图片的颜色，画到屏幕那一下才换

带 Adobe RGB 这类配置的图，原来把文件里的数当 sRGB 贴上去，看着偏色。现在合成照旧用文件自己的数，和写进文件的一样；贴上画布那一下换成 Display P3，画布不会就换成 sRGB。sRGB、P3 的图不换、不多问。

| 文件 | 改动 |
| --- | --- |
| `packages/image-editor/src/color.ts` | 新增：一张图的数怎么给屏幕看。要查的表由模块照文件里的配置算好；认不得的当 sRGB。 |
| `packages/image-editor/src/pieces.ts` | 表从这里要，没到之前什么都不画。要字、小图时说清照哪张底图的色彩，底图换了就重要。 |
| `packages/image-editor/src/stage.ts` | 一格算好就换好；画布照换成的那一种开。 |
| `packages/image-editor/src/thumbs.ts` | 图层的小图走同一条路。P3 的图，小图原来也当 sRGB 贴，一起对了。 |
| `packages/runtime/src/capabilities.ts` | `made` 多一样 `screen`：换颜色要查的表；`text`、`scale` 带上 `src`。 |

## 2026-12-29：一句话说着几处，共用的那部分

没写完的话有了自己的编号，不再按「头一处在哪」认；说着的几处是一列，加、去、换只有一个入口。格式答了 `many` 才有这些，没答的（图片、参数文件，眼下白板、网页、文档也还没答）画面和存下的都不变。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/places.ts` | 新增：一列位置（`Place`）、存的样子（`Spot`）、格式要答的几样（`ManyPlaces`）。 |
| `editor-kit/src/collab/picks.ts` | 新增：加、去、换、圈一片、数上限、没了的去掉（`Picks`），和底下那一条写什么（`pickingBar`）。 |
| `editor-kit/src/collab/picking.ts` | 新增：把那一条交给外框，Esc 退一层，`说一句`、`完成` 以后光标当场回到框里。 |
| `editor-kit/src/collab/PlaceLines.tsx` | 新增：卡片上一处一行，超过三行折起；`再指一处`。 |
| `editor-kit/src/collab/told.ts` | 新增：头几次才说的提示，次数记在这一页的 `localStorage`（Coda 里只活到页面关掉，每次打开从头数）。 |
| `editor-kit/src/collab/comments.ts` | 草稿多 `id`、`places`、`others`；状态多 `open`（开着的那份，`draft`、`draftMark` 从它来）、`adding`、`chosen`；多 `openDraft`、`writeWords`、`placesOf`、`keepDrafts`、`picks`。交的编号跟着「字和人选的几处」走：人加一处、去一处就换，自己没了的、跟着文件挪的不换。留底、交出时几处的多一个 `places`，只有一处的和原来一字不差。问一处现在的写法时说明是不是存给下次打开的（`now` 的第二个参数）。 |
| `editor-kit/src/collab/CommentViews.tsx`、`CommentList.tsx` | 卡片、标记、草稿那一行认编号；几处的头上列出来，别的几处画小点（站在哪由编辑器的 `markedBox` 说）；加减时写着的那张卡片和标记先收着，回来时光标还在原处；几份草稿落在同一处时标记错开。 |
| `editor-kit/src/collab/NearCard.tsx` | 可选的 `keep`：同一份话去掉一处，卡片留在原地。 |
| `editor-kit/src/collab/cds/{comment-composer.tsx,comments.css}`（连同 `comments-css.ts`） | 上面那一行能放一块界面；几处那几行、小点的样子。 |
| `editor-kit/src/chrome/{index,mount,styles}.ts` | `picking`：加减时底下换成的一条，刚换上来的 0.4 秒不接点按；`selectionAside`：选中条让开；选中条的 `again`（`再指一处`）；`Near` 的 `holds`；`Act` 的 `short`（窄了只剩图标）；展开 ＋、开始加减时底中那一句收掉；蓝的那颗悬停深一点。 |
| `editor-kit/src/chrome/shift.ts` | 新增：正按着 ⇧ 加选没有。 |
| `editor-kit/src/{index,react}.ts`、`package.json` | 导出上面几样。 |
| `runtime/src/capabilities.ts` | `CommentThread`、`CommentCreate` 加可选的 `places`：第二处到最后一处。 |
| `whiteboard-editor/src/collab/comments.ts`、`chrome/{tools.ts,talk.tsx}` | 不再直接改 `draft`；没写完的话的标记按草稿编号找。 |

## 2026-12-29：白板上选几样，再一起说

鼠标拖空白处改成框选，挪画面用两指滑、按住右键或空格拖。底边多一颗「多选」（iPhone 在 ＋ 里）：点一下加上、再点去掉，拖一个框只加，什么也不挪、不打开。多选里只改选着的是哪几样，不改白板：剪切、粘贴、拖文件、撤销都先不管用，复制照旧。选好了说一句，或者写到一半点「再指一处」接着加减。几样各描一圈，画面上看得出是正在框、正在加减，还是在说着。

路径相对 `packages/whiteboard-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `tools/many.ts`（新增） | 正在加减没有、说着哪几样、框着哪几样、键盘走到哪一样。画布只看这一份，不认识批注。 |
| `collab/many.ts`（新增） | 上面那一份接到批注的 `picks` 上：点到一组一起加减，至少留一样；换工具、进批注模式、看旧版本就不再加减；反过来，不管从哪儿开始加减，批注模式都让开，只在这一处收住；白板变了，把没了的去掉。 |
| `collab/board-places.ts`（新增） | 几样怎么装进一个锚、怎么拆回来。存法没变，旧版读得了。超过 50 样时，这一片里的都选着就说这一片，夹着没选的不开卡片，说一声。没了的那一样还叫得出名字。 |
| `tools/select.ts` | 鼠标拖空白处、区域里空着的地方是框选：碰到就算，区域要整个框进去，锁着的不算；什么也没框到就是没选，不再退回去选外面那块区域。⇧ 只加不减。⇧ 在同一样上快点两下是加上又去掉，不当双击（原来会把链接卡打开、进去打字）。手指按住空白再拖，框完就在多选里。 |
| `tools/old-version.ts` | 看旧版本时鼠标拖是框选，几样能一起恢复；手指、空格照旧挪画面。 |
| `tools/hit.ts`、`tools/hover.ts`、`styles.css` | 多选时区域只认标题，里面空着的、挨着边框的都算空白；指针旁边带加号、减号；网页卡、计时器这时不接鼠标。 |
| `services/select-hints.ts`（新增） | 头两次框选说一句怎么挪画面；iPhone 头两次只选中一样，说一句多选在哪；想从里面拖着挪区域的，说一句拖它的标题。代替 `services/pan-hint.ts`（删除）。 |
| `services/keyboard.ts`、`services/context-menu.ts` | 多选时：Tab、⇧Tab、Home、End 逐样走，只挪焦点；回车加减；⌘A 全加；方向键挪画面；删除、创建副本、编组这些先不管用；不出右键和长按的菜单。 |
| `services/may-change.ts`（新增）、`services/actions.ts` | `canEditBoard()` 搬到这一份，加 `canChangeBoard()`：人的手和键盘现在能不能改白板，多选里不能。每个入口动手之前问这一句；正打着的字落下、传完的图、助手的改动不经过它，照旧进。 |
| `services/{clipboard,drop,commands,finger-taps}.ts` | 都问上面那一句：多选里不剪切、不粘贴，拖着文件经过时不亮、鼠标显示放不下，撤销、重做（键盘、两指三指点、宿主来的）不动。复制拷的是打着勾的那几样，从一句话进来加减时也拷得到。 |
| `elements/TableControls.tsx`、`services/link-card.ts` | 多选里只选着一张表格时，边上加行、加列、拖列宽的钮收着；停在链接上不出能改链接的卡。 |
| `collab/proposal-panel.ts`、`chrome/tune.tsx` | 多选里「采纳」灰着，取值照样能拨、看效果。 |
| `services/sync.ts` | 别人删了选着的几样，说一声少了几处。 |
| `selection/SelectionOverlay.tsx`、`selection/selection.css` | 三种样子：框着是虚线框、框到谁当场亮；多选是每样一圈、右上角打勾；说着几样是每样一圈。几样选着时，包住全部的大框退淡。 |
| `selection/AreaMarquee.tsx`、`selection/area-marquee.ts` | 删除，没有别处用。 |
| `collab/{comments.ts,say.ts,AreaGrip.tsx,CollabBoardLayer.tsx,CommentPins.tsx,collab.css}` | 说着几样时每样一圈；标记钉在还在的头一样右上角，别的几样各一颗小点。原来只有一个标记，钉在包住全部的框角上，看不出说的是哪几样。多选开着时标记、小点、页边的「更多批注」都让开，点得到底下的东西，退出来回到原处。离开批注模式照旧收掉没写完的话，正在给它加减时不收。 |
| `packages/editor-kit/src/collab/CommentViews.tsx`、`services/keyboard.ts`、`collab/CommentPins.tsx` | 焦点停在批注标记上时，Esc 和按在画布上一样一层一层退，光标回画布：标记层里没人要的那一下经可选的 `onEscapeLeft` 交给白板。原来收了卡片就到头，选着的放不掉。 |
| `packages/editor-kit/src/collab/{pins.ts,CommentViews.tsx,cds/comments.css}` | 标记先排好，小点再各自坐进最近的空位（`seatSpares`）：不落在哪个标记接点按的那一圈里，两颗之间隔得开，整颗在画面里；一样近的先右、再左、再上、再下，四格以内都满了待在原处。同一个角上有标记时小点照旧待在角上，只有一颗、又没被压着的一动不动，正写着的那句排最后，不挤走别人的。拖着标记时小点不躲。手指点标记的那一圈，朝着它指的那一点的一边不外扩（`pinReach`；原来四边各多 4px，压着同一个角上小点的正中）。标记和小点收起来是同一条，藏着时按 Tab 走不到、按回车开不出来。原来小点叠在一处，只有最后那条打得开；藏起来以后键盘还到得了。 |
| `packages/editor-kit/src/chrome/{index,items,mount}.ts` | 条上的一颗可以标 `card`：贴身卡片开着时按它不算点旁边，卡片由它自己收。底边的「多选」标着：写到一半按它，几样加到这句话上（原来那一下先把卡片收走了，只能另选几样）。 |
| `chrome/{act,bottom,facts,icons,read,tools,mount}.ts`、`chrome/talk.tsx` | 「多选」那一颗；框着的时候选中条收着；按着 ⇧ 时选中条让开；多选时底下换成那一条，不能批注的白板上没有「说一句」。 |

## 2026-12-29：一句话说着几处，网页和文档

网页、文档答了 `many`：一条最多 12 处；底下那条是 `取消` `[说一句]`，从卡片进来只有 `[完成]`。只说一处的照旧。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/frame/inside.ts`、`inside-talk.ts` | 指的时候鼠标拖一下是框选：按看得见的范围算，九成以上算整个，只管排版的外层拆开，拆开超过 12 样就不拆；从刚指过的那样的字上拖才是选字。多选（`point` 的 `many`）时一律框选，指针旁边画加号、减号，点中空处的圆点就是去掉。报 `area`、`shift`，`pointed` 带 `add`。 |
| `editor-kit/src/frame/inside-band.ts`（新增） | 上面这些里只在指的时候用得着的，开始指才送进框（`add` 的 `band`）：拖出来的框和描圈（一回算了多久，至少隔两倍那么久再描，几千行的表格上框也跟手）、判哪几样在框里、加减号、圆点、⇧。手每份网页都带，不超过 35 KB，装不下它。没送到就不能框选和拖着选字，点着指照旧。 |
| `html-editor/src/{pointing,desk,page}.ts` | 指的状态多 `area`（框到的、⇧ 点的）、`many`、`hold`；选中的一处带 `root`：走圈走出来的还是同一个。多选时大一圈走不到整页。 |
| `html-editor/src/remarks.ts`、`spot.ts`、`RemarksView.tsx` | 几处选着、多选、几处的卡片和标记；没写完的话认编号，文件一变就当场换成现在的位置，不再另记一张表；卡片贴着看得见的里最后加上的那处，决定了就不换。 |
| `html-editor/src/chrome/{mount,point,talk}`、`skin.ts`、`focus.ts` | 选中条的 `再指一处`，几处选着时只剩两颗；Esc 先退多选；头两次按 `指一处` 说能拖；勾、粗圈、小点的样子；告诉助手选着哪几处。 |
| `editor-kit/src/chrome/shift.ts` | 网页的框里报来「按着 ⇧」时，外面正在打字的不算。 |
| `markdown-editor/src/tracker.ts`、`posting.ts`、`titles.ts` | 每处一个槽，头一处的槽还是批注的编号；交的那一刻几处一起按现在的字写锚；标题是头一处加「等 N 处」，图片、画出来的图不写源码；全没了才说原文没了。存草稿时，别处刚改过的那句照一路跟到的位置写（`keptOf`），重开不认到隔壁一样的话上；对上过、字没变的只平移，不再照旧锚的前后文找。 |
| `markdown-editor/src/remarks.ts`、`RemarksView.tsx` | 选着的几处、没写完的话（认编号）、每处的标记和勾；卡片贴着看得见的里最后加上的那处，决定了就不换，换了也不滚，人点了哪一行才过去。预览改了字要等一会才重画：没画完之前不照旧画面量，画完再标底色、再量（只说一处的也是）。 |
| `markdown-editor/src/{sheet,preview}.ts`、`styles.css` | 点一下落在哪一整样上（源码的一行，预览的一段、一项、一格、一张图）；一次标几段，卡片贴着的那段深一点；图描一圈。 |
| `markdown-editor/src/document.tsx`、`pointing.ts`、`chrome/{bar,editor,mount}.ts`、`main.ts` | 选中条的 `再指一处`；加减时点一下是整样（快点两下是加上又去掉）、拖过是那几个字，链接不打开，手机上不叫出键盘；iPhone 选着的字停住了，底下多一颗 `加上`，按下那一刻就记着；告诉助手选着哪几处。 |

## 2026-12-30：一份文件一个标签，助手在别的几份里指着哪儿

页面一份文件一个标签时，外框里没有「开着的几份」可亮点：助手指着别的几份时，名字那一层最上面直接写出来。已经开着的白板、网页又被带位置的链接点到，也滚过去（文档原来就会）。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/index.ts` | `FileFacts` 多一项 `pointed`：别的几份里助手指着、人还没看过的 |
| `editor-kit/src/chrome/{mount,styles}.ts` | 名字那一层最上面，一份一行「助手在「…」指着：…」，点了走 `open`。没给就和原来一样 |
| `whiteboard-editor/src/services/deep-links.ts` | 听 `links.onArrival`：先回到现在的，再照板上的链接那样过去，能返回；板上没有那一处照样说 |
| `html-editor/src/links.ts` | 同上；画面正重来的，等它好了再滚 |

## 2027-01-01：白板指得到几个字、一格、空地

助手指着便签、图形、文字和表格格子里的几个字，白板给这几个字加底色和下划线，样子和文档里指着的字一样；跨行、转过角度、正打字没存时也照字走，不随「隐藏批注标记」收起。表格一格、空地一块圈在那一处，空地一点圈成和图片上一点一样大的一圈；以前这几样都圈整样东西或什么也不圈。画面外的照旧点边上那一条带过去。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `whiteboard-editor/src/collab/focus.ts` | 按位置分开画：空地一块、一层或整样东西、空地一点；一格量它画着的格子，几个字量画着的字 |
| `whiteboard-editor/src/collab/said.ts` | `createPointedTint`：指着的字加底色，单独一份，打字时跟着挪 |
| `whiteboard-editor/src/collab/{word-range,row-spots}.ts` | `wordRange`（从 `row-spots.ts` 分出来）：一段字在画面上的范围（含正打字时），图钉和指着的几处用同一个 |
| `whiteboard-editor/src/elements/{drawn-words,said-pieces}.ts`、`TextEditor.tsx`、`elements.css` | 整段字的范围和每一行的框；多一种着色 `pointed` |
| `editor-kit/src/focus/pointed.ts`、`markdown-editor/src/pointing.ts`、`html-editor/src/focus.ts` | `paint` 给了就叫，画不画圈只看那一处的 `box` 带不带 `bare`：自己标的编辑器带上，白板只给指着字的那几处带 |
| `whiteboard-core/src/{index.ts,text/part-label.ts}`、`whiteboard-editor/src/collab/say-words.ts` | `part-label.ts` 从 `whiteboard-editor/src/collab/` 挪进 core 并导出，模块用得到同一份标题写法 |
| `runtime/src/capabilities.ts`、`markdown-editor/src/tracker.ts` | `TextTools.settle`：账照的正好是这份字就听账的，不然自己平移，白板和文档共用 |

## 2027-01-01：网页批注指的东西改了、没了，卡片也说原话

网页的卡片原来只写「原来那一处没了」，几个字删掉、元素还在的只写「可能是这一处」；工具对助手却说得出原来是什么。现在和助手听到的同一处判、同一句话：指着几个字的，卡片头下面写「原来说的是「…」」，字没了的接「这几个字已经改掉了」（和文档同一个 `saidNote`），不再另说「没了」「可能是这一处」，「全部批注」那一行和写着话的留话框说的也是「这几个字已经改掉了」（`remarks.ts` 的 `notes()` 一处判）；指着整个元素、它没了的，标题里没有它的字时写「原来是 <标签>「…」」，有了就不重复。脚本画出来的照旧。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `PageTools.was`：卡片上要说原来是什么时回答原话或那一句，实现在插件的 `view/host/capabilities/page-comments.mjs` |
| `html-editor/src/remarks.ts` | 适配器给 `useSaidNote`；`notes()` 认得字没了；`useNotes` 去掉那一行已经说清的 |
| `editor-kit/src/collab/said-note.ts` | 那句话导出成 `GONE_WORDS`，网页别处说的是同一个字符串 |

## 2027-01-01：助手指着网页最后一行，带过去以后边上那一条收掉

网页滚到头时，最后几行落在底下外框占的那一条里，「看不看得见」一直答看不见：点了边上那一条，画面不动，它也不消。现在点了带过去以后，那一处只要在画面上就算到了；人滚开再照常写。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/focus/pointed.ts` | 记下点了带过去以后停在哪，判「看不看得见」时认 |

## 2027-01-01：iPhone 上圈着时也有「反过来」

原来怕底边放不下，手指的设备上圈着时没有这一颗，要到「这一层」里找。现在和 Mac 一样排在「大一圈 小一圈 加一块 减一块」后面，写字、按着的样子同「加一块」；放不下时那一排横着滑。改换的背景时照旧没有。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/area-bar.ts` | `反过来` 不再挑设备 |
| `editor-kit/src/chrome/{mount,styles}.ts` | 底边那一条收窄时 `取消` 仍宽 44；收窄了还放不下，`取消` 钉在右头，别的在它左边滑 |

## 2027-01-01：助手写到一层里一点的，哪一层都圈那一点

原来只有照片上圈那一点，字和小图上写到一点也圈整层，看不出指的是哪儿。要圈整层，写那一层就是。

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `image-editor/src/focus.ts` | 位置里带着一点的，不看是哪种层，都圈那一点 |

## 2027-01-01：三维挑和藏，能力表这一半

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `ModelCode` 多交藏和只看它的规则（`shown`）、两版怎么比（`compare`）、`parts.matchParts`；`ModelPlace` 多 `hidden`、`solo` |

## 2027-01-01：三维换色和挪，能力表这一半

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `ModelCode` 多交读零件表、放回、现在什么样（`edit`）；件上多 `looks`、`skinned`、`carrier`、`shared` 和改的四项（`ModelEdits`） |
| `runtime/src/capabilities.ts` | `PartsCapability.table()` 交现在什么样（改的已经合进去）；改过哪几件、改了什么另由 `edits()` 给 |
| `runtime/src/capabilities.ts` | `ModelLook` 的 `old` 换成 `fixed`（为什么换不了色），另多 `keep`（花纹去不掉） |
| `runtime/src/capabilities.ts` | `ModelCode.edit` 的 `tidy` 多收模型大小（定挪的步长），另有 `sizeOf`、`fixedOf`（换不了色的那句话） |
| `runtime/src/capabilities.ts` | `ModelCode.compare` 的回答多 `unchecked`（样子、外框、摆在哪三项）、`note`：两版认法不同时有几项没比；每件多 `moved`、`by`、`times`、`turned` |
| `model-editor/src/old-version.ts` | 「和现在比」：只是挪了的也列 |

## 2027-01-01：三维挑和藏，画面这一半

图片的图层和三维的零件清单共用「什么时候开着」。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/chrome/standing.ts`（新）、`editor-kit/package.json` | 一块什么时候开着：宽的时候打开文件自己停着，人关掉就不再自己回来，别的块占一下再还回来 |
| `image-editor/src/layers.ts` | 改引 `standing`，行为不变 |
| `model-editor/src/picked.ts`（新） | 选着的几件是一列位置，经共用的 `createPicks` 加减；`大一圈` `小一圈` 换掉那一处 |
| `model-editor/src/remarks.ts` | 批注答 `many`（一句最多 12 处）、`same`；角度、时刻在点 `说一句` 时补；草稿里每一处跟着文件走 |
| `model-editor/src/main.ts`、`bars.ts`、`hands.ts`、`focus.ts`、`icons.ts` | ⇧ 点、底边 `多选`、几件时写 `已选 3 件`；交给助手的是选着的全部几件 |
| `model-editor/src/parts-list.ts`（新）、`paint.ts`、`three.ts`、`styles.css` | 零件清单：树默认收着、按名字找、点一行和点画面是一回事，只画眼前的行；行头小图闲时一帧画一张；底边 `零件`（iPhone 在 `＋` 里） |
| `model-editor/src/box.ts`（新）、`hands.ts` | 框选：⇧ 拖、手指按住再拖；整件在框里又露着一点才算，收最上面那一件；Esc、第二根手指作废；手指框完进 `多选` |
| `model-editor/src/remarks.ts`、`RemarksView.tsx`、`stage.ts`、`main.ts` | 一句话说几件：清单里选的、框的不编一个点，看不见的用它离眼睛最近的一点（背面的也说得了）；标记站在头一处朝着人的上，别的画小点，一处朝着人的都没有才出淡点 |
| `model-editor/src/main.ts`、`stage.ts`、`world.ts`、`parts-list.ts`、`bars.ts`、`focus.ts`、`remarks.ts` | 藏和只看它：清单的勾、`只看它`、底边的 `藏着 N 件　全露出来`；藏一件是它的网格一层都不挂；批注记着当时藏什么，看不见时点它换成那个看法，`回刚才的视角` 一起换回；助手指着藏起来的只出淡点，点淡点转过去（背面的那颗原来点了不转） |
| `model-editor/src/main.ts`、`focus.ts`、`bars.ts`、`remarks.ts` | 换了文件藏着、只看着的认得到就换号、推的也算，认不到的露出来说一句（看着旧版本时换的也跟，草稿一样）；停在哪多记藏着的和它照的原件，对不上不还原；`stayed()` 只取一次（原来清单先取走了，角度、时刻、旧版本再打开回不来） |
| `model-editor/src/parts-list.ts`、`main.ts`、`styles.css` | 看旧版本时清单列那一版的零件，勾灰着、点行不做事（和图片的图层一样） |
| `model-editor/src/old-version.ts`、`main.ts` | 和现在比：两边都拿版本记录里的零件表（`code.compare`），旧画面上描改了的和认不到的，底下列了一件的上层不再列；现在多出来的写「现在多出 N 件」，一件都说不出来的写「说不出改了哪几件」（短一些：320 宽的手机上原来把「看现在的」挤出去一半）；没有「回到这一版」 |
| `model-editor/src/main.ts`、`runtime/src/capabilities.ts` | 认旧版本的零件时把数据块也交给 `tableOf`：带骨骼的件照绑定矩阵量外框，和模块记的同一张表 |
| `model-editor/src/RemarksView.tsx` | 点掉时刻那一颗不抢焦点：WebKit 里点完它焦点落到页面上，接着打的字进不了留话框。 |
| `editor-kit/src/chrome/styles.ts` | 一闪的那一句（`.cc-hint`）放不下时换行：原来只有一行，长的在手机上两头出屏（三维换文件后那句 390 宽就裁掉了）。各编辑器都受这条。 |

## 2027-01-01：三维看法分自己的和借来的

路径相对 `packages/model-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `look.ts`（新）、`main.ts`、`bars.ts`、`focus.ts` | 照批注看的时候眼前的看法是借来的，自己那一份整个放着：连点几条、关掉再开、进旧版本回来，「回刚才的视角」都还回角度、段和时刻、藏着的三样；停在哪里头号只写数字 |

## 2027-01-01：三维写了一半的那句换了文件一定发得出去

路径相对 `packages/model-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `host.ts`、`remarks.ts`、`main.ts` | 一句里每一处一起跟（`followedPlaces`）：认不到又没带点、算不出落在哪的，和别的处一起时去掉并说一声，只有它就是说整个模型；两处跟到同一件并成一处；中间有一版打不开的照最后认得的那张表跟；这几句话和「已经换成新的」并成一条，不再互相盖掉；打开页面读回来的草稿、头一份画出来之前打不开过的，头一份到了过一遍同一条规矩 |

## 2027-01-01：三维手势收尾只有一处

路径相对 `packages/model-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `hands.ts`、`main.ts` | 一根手指没了（抬起、取消、丢了指针捕获）只放那一根；Esc、丢了焦点、标签切走、换了画面整个收掉，原来记着的手指没人清，回来按一根会当成捏；正框着时滚轮、触控板捏合不动镜头 |

## 2027-01-01：三维眼前画哪一份只有一处定

路径相对 `packages/model-editor/src/`。

| 文件 | 改动 |
| --- | --- |
| `screen.ts`（新）、`main.ts` | 眼前画哪一份从现在的（或者为什么打不开）、旧的、正在取的三样算出来，画和收都只在这一处。原来四件事各自动画面：点了旧版本还没出来时文件换了，再看现在的，画面停在收掉的那一份上；看着旧版本时现在的打不开，旧的跟着没了。读不出来的旧版本照公用控制器的约定把那句话写在画面正中 |

## 2027-01-01：三维藏露只问两个问题

清单、画面、批注原来各问各的：只看着椅子的靠背时画面上画着椅子，说椅子的那条批注却算「藏着」。现在只有两个问题（这一片网格画不画、这一件露着没有连底下的），各有一个答法（`lib/three-d/shown.mjs`，一张表整个算一次记住）。路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts` | `shown` 多 `showsIn`；`carryShown` 多收换过以后的表，`shownAt` 多收点落在哪一件 |
| `model-editor/src/world.ts` | `landing`：一点落在哪一件的网格上 |
| `model-editor/src/{stage,main,remarks,focus}.ts` | 露没露照记下来的那一处问；画标记自己定的点只落在画着的那几片上，那一片后来藏了就换一个 |
| `model-editor/src/remarks.ts` | 点一条说着几处的批注、头一处找不到了：带人去后面头一处找得到的 |

## 2027-01-02：手机上「交给它了」只留最近一排，大号词卡写着那一刻

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/ask/{strips.ts,StripsView.tsx,styles.ts}` | `StripsHost` 多 `touch`：手机上只留最近交的一条，让了位的收成批注的标记，新的那条收了也不回来。原来是几条叠着、前一条缩成一行；缩成一行的写法、`Strip.older` 去掉。Mac 照旧 |
| `editor-kit/src/ask/AskCard.tsx` | 大号的也画得下「说的是谁」底下再多的一行；`AskCorner` 多 `over` |
| `editor-kit/src/ask/ask.ts` | 「先记下」交的是底里那一句照它自己的写法，和发出去的一样；原来照刚选的重写，带着的时刻可能和卡片上写的不是同一个 |
| `model-editor/src/{remarks.ts,RemarksView.tsx}` | 大号词卡写着交出去会带上的那一刻（`momentFor`），× 去掉，一直管到换了说的那几处、收了卡片；没停着动画、说的是整个模型的不出 |
| `model-editor/src/tune.ts`、`runtime/src/capabilities.ts` | 面板把一件切成哪几项用两头共用的 `edit.dialItems`（`lib/three-d/edit.mjs`），不再自己写一份 |
| `{image,model}-editor/src/main.ts` | 接上 `touch` |

## 2027-01-02：留话框的标题放不下时，先截前面，引的那几个字留着

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `editor-kit/src/collab/PlaceLines.tsx`、`collab/cds/comments.css`（连同生成的 `comments-css.ts`） | 手机上小号留话框的标题旁边多了「请助手做」，`便签「…」里的「下周三」` 放不下，截掉的正是引的那几个字。分成前后两截：先缩前一截，后一截自己也放不下才截 |

## 2027-01-02：一句话上的 `files` 一份一个对象

路径相对 `packages/`。

| 文件 | 改动 |
| --- | --- |
| `runtime/src/capabilities.ts`、`editor-kit/src/ask/strips.ts` | 回话里给出的新文件从路径改成 `{ path }`，小条的「打开」照着取。往后人说的话带文件也用这一格，要多记大小和哈希 |
