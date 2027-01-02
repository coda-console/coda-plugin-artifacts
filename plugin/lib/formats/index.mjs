// 格式适配器的登记：按扩展名找文件的格式。缓冲层只经适配器处理格式。
//
// 一个适配器（见 formats/board.mjs）：
// - name、extensions（登记的扩展名）、labels（给人看的叫法：file、entity、persistedPaths；whole 是指着整份的批注怎么叫，和批注列表里写的一样；at 是 `at` 写错时提示里怎么称呼它，如「元素编号」）；
// - live（可选）：能把值推到运行中的画面上（tuning.mjs）；
// - limits：{ entities（实体个数上限，超了不写回）, documentBytes（一个文档的 JSON 字节上限） }；
// - unwritable（可选）：每个文档都收得下、合起来却读不回来的，说给人看的原因（半句，buffer.mjs 的 unwritableReason 接着说）；
// - isPath(path)：合法的文档路径；isPersisted(path)：进文件的文档（别的只在内存里，不算版本）；
// - entityId(path)：计入限额的实体编号，别的路径为 null；countEntities(documents)；
// - parse(text) → { documents: Map, context }（读不了抛 bad_file），serialize(documents, context) → text；
// - validate(path, data, before) → 不能收时的原因（字符串），能收为 undefined。`before` 是改之前的那一份（没有为 null）：大小上限只卡变大的改动，
//   已经超了的（外部改动合进来超限）还能一步步删短；
// - face（可选）：只读卡面（faces.mjs）。face({ id, real, text, at, width, height, dark, signal }) → Promise<{ data, cut } 或 { made, content, width, height, dark? }>。
//   自己画的格式另给 faceBytes(at) → { limit, head?, all?, unsure? }（字节上限；head 为真只读开头，unsure(读到的) 为真时这一截还说不准，改成最多读 all）；交像素的自行读，text 为 null。
// - page（可选）：文件里有能放进客户端隔离框跑的网页时（pages.mjs）：{ path(处) → 文档路径或 null（处不给是整个文件就是一份网页）, text(文档) → 网页全文或 null, style（可选，排在网页自己的样式前面的一句）}；
// - refusesProposal(path, before, after)（可选）→ 采纳面板的提交不收这个改动时的原因；别的写入不问它；
// - merge(path, base, mine, theirs) → { value, conflict }，合不了为 null（外部改动与内存两边都改了时）；
// - mergeIncoming(path, current, incoming, exists) → 人（视图）写进来的文档和模块现在的合并后的值；
// - summarize(changes) → 版本列表上一条的摘要：changes 是这一条的 [{ path, op: added | edited | deleted }]（只含进文件的文档），
//   回答的对象并进列表条目（白板：{ elements: { count, ids }, meta }）。第二个参数是下面 annotate 记下的东西（按先后，只含 changes 里那些文档的）；改动告知用同一个；
// - annotate(path, before, after, documents)（可选；`documents`：现在的全部文档，要别处的东西时看它）→ 记版本时随这一行存进 ops.jsonl 的附注（要小；没有返回 undefined）：
//   摘要要看内容的格式用它，因为记录里的大段内容之后只剩哈希（Markdown：改了哪些行的指纹和所在标题）；
// - wordsChanged(path, before, after)（可选）→ [改前的字, 改后的字]：写入带的「换了哪几处」（text/spans.mjs）是哪两份字之间的；说不出（不止一处的字变了）回答 null。
// - diffText(before, after)（可选）→ 两个字符串之间改了哪些：[[start, end, insert], ...]（下标是 before 的，从前到后、互不重叠，见 text/splices.mjs）。
//   给了它的格式，版本记录把改过的大字符串存成和上一版的差异、隔一段存一份全文（blobs.mjs）；不给的照旧存全文；
// - splitText（可选）：版本记录把大段内容切成块存，同样的块只有一份（blobs.mjs）。文件里常带几百 KB 到几 MB 整段内嵌内容的格式才要（网页的图片、字体、脚本库）；
// - derived（可选）：成品的格式：文件是照文档算出来的，从文件读不回文档。缓冲层换一条路走（derived.mjs，docs/module-api.md 第 22 节）。有它的：
//   decode 原样回字节；parse(字节) 当一张平图读，文档里要有一处写着这份字节的 sha256（原图就按它留底）；读到一半的要抛 bad_file；不用给 serialize、merge。
//   originals（可选）{ path, keep, bytes, gone }：页面要用原件，path 是写着原件编号的那一份文档。头一次打开就真抄一份，不欠着；一份文件的旧原件合计留 bytes 字节、最近 keep 版一定留，
//   更早的清掉，页面来取回 gone 这一句（matter.mjs 的 trim、service.mjs）；
//   parse 另可以带 viewOnly（{ message, saveAs, usual? }：能看不能改，为什么、能不能另存一份再改；usual：这种文件向来不改，助手 read 时那句话是说明、不是毛病）和 note（能改，但存回去会丢什么）；
//   这两样问的是文档用着的那张原图：有 baseOf 的（见下面），磁盘上这份不是它时拿留着的原料 parse；
//   untouched(documents)（可选）→ 和认那张原图认出来的一模一样：写回就是那份字节原样放回去、不叫 render，只能看的原图上也只收做完以后是这样的；
//   refresh(documents, 原件认出来的 documents)（可选）→ 文档：照原件认出来的那半该换的换上（认法变了；认的时候还靠着别的文件，那边变了），改的照旧，用不着、对不上的原样。
//     载入时问一次（derived.mjs），只换内存里的，不算一版，记录不改写；
//   stale(documents)（可选，要有就还要有 refresh、baseOf）→ 这一版是不是从前的认法认的（给它的大段内容可能还是引用，只看认法的版次）：是的，交出去（past.mjs）时也照留底的原件 refresh；没有它的，从前的一版照记录里的交；
//   pieces(文档数据) → 它写了哪些大块内容的编号（matter.mjs），没有为 []；
//   pieceChecks（可选）→ { 用来做什么: (路径) → Promise，不收就抛 }：页面交大块内容时带 `as` 的，收完先照它核，核不过不留（第 21 节）；
//   render(documents, { to, source(编号) → Promise<路径>，没留着就抛, signal }) → Promise<{ hash, pixels? }>：照进文件的文档画出来，写进 `to`，自己读回来核过；hash 是字节的 sha256，pixels 是像素的哈希。
//   同样的文档画出来要是同样的字节；在缓冲层的队外跑，会不会卡住由格式自己管；
//   newer(entries)（可选）→ 记录里有没有这一版不认识的（以后的插件写的），entries 是没筛过的每一行 { path, before, after }：有就整份只能看，不许丢掉不认识的；
//   roomFor(documents, { held(原料编号) → 路径或 null })（可选，可以是异步的）→ 加完这一批就存不回去了时的一句，存得回去为 undefined；
//   lighter(before, after, path)（可选）→ 这一份是不是只变轻了：一批全是这样的和删掉的，不问 roomFor；
//   intake(writes, documents, { locate, held, original, put, convert })（可选）→ 助手的写里写着文件路径的，读进来留成原料、换成编号，回答 { writes, shrunk, picked }（hands.mjs 的 intakeHands 给这几样）；
//   convert({ src, to, max, side, signal })（有 intake 的要有）→ 转一份能用的；
//   made(body, documents, hand)、copy(documents, hand)（可选，要有就都有）→ 路由 /made、/save-as（第 23、27 节），hand 是 hands.mjs 的 handFor（带 beside，见 ranged 一条）；made 的 documents 可能是从前的一版（hand.past）；
//   busy(store)（可选）→ 有没有在算、要放进这一格的，清 made/ 之前问；close()（可选）→ 模块在关，停掉自己起的进程；
// - ranged（可选，只有 derived 的能声明）：原件几百兆的成品格式。哪一处要原件，给的都不是一串字节，是一份 Source { path, hash, size, read(at, length) → Buffer }（matter.mjs 的 sourceOf）：
//   parse(source, { signal, beside })、factsFit(documents, source)、render 里的 source(编号) → Promise<Source>。read 是同步的，只拿来读目录、清单这些小块；整份要流着读的（起进程转码）用 path，
//   path 只在这一次调用里有效。parse 可以返回 Promise（要起进程的不许在里面同步地起）：模块在关时 signal 叫停，认出来的不算；认的当口文件换了的也不算，照新的重认。
//   要读这份文件旁边的东西（工程里指着的录音）只有 beside(path) → Promise<{ path, size } 或 { lack: 'outside' | 'missing' }>（files.mjs 的 besideOf），格式拿不到目录和工作区；
//   没声明的照旧：parse 同步，拿到整份字节。怎么读、怎么认见 docs/module-api.md 第 22 节「按段读原件」；
// - agent（可选）：由部件拼成的文件，助手用 artifact@1 的 read、write、look 读写看（tools.mjs）。没有它的格式这三个工具不收。它有：
//   writable（能写哪些，报错用）、allows(path)；check(writes, documents, { spot(条目编号) → 那条批注的位置, file, v（文件名和 documents 是第几版，认地址用） }) → Promise<要写的几条>，写错了抛；
//   pinned（可选）→ check 照那一版把写入换算过（地址换成原件上的位置）：排到它写的时候已经不是那一版了，整批不写、答 stale，自己会话先写的也算；
//   draft(writes, documents, hand)（可选）→ 看一眼也收还没写的几条（look 的 writes）：check 过的这几条再收拾成缓冲层收的样子，看不了的抛。没有它的格式带了 writes 就拒绝；
//   read(docs, { ids, boxes }) → 并进回答的几样（docs：路径 → { data, sha256 }）；shows(data) → 冲突时给看的现在的样子；
//   look(documents, { only, area }, hand) → { bytes 或 path, mime }（两个入参都是字符串；`hand.place(only)` 把一处的写法走到现在这一版，回位置；`hand.unwritten`：documents 里有几处还没写进文件）；
//   measure(documents, hand, ids)（可选）→ 要排队算的，原样并进 read 的第二个参数（图片是 { boxes }，三维是现在占多大、离底下多远，音乐是一段时间里多响），ids 是这次要全文的几件；numbers(documents, area, hand)（可选）→ 那一块的数字，没有它的格式 read 不收 area；
//   wrote({ paths, documents, history, session, file, v, version }, hand)（可选）→ 写成以后并进回执的几样；`file`、`v` 是文件名和手上这一版（写地址用），`version` 是这次写成的第几版，没改出新版本的是 null；
// - alsoOf(notes)（可选）→ 一组字符串：人做完一步（连撤销、重做）要当场多说的几句，照 annotate 记下的附注说；进 /act 回执的 `also`，没有的格式不带。
// - itemsOf(path, data)、putItem(path, data, item, value)、heldBy(result, path, was)、sayOf(before, after, notes)（可选，要有就都有；`notes` 是这一批随版本记下的 annotate 结果）：一份文档切成一项一项，按步撤销和历史用
//   （steps.mjs、image/items.mjs）。itemsOf 回 Map(项 → 值)，`''` 是整份的有无，值变了的当整份换；kind 不算一项，前后不同也当整份换；
//   heldBy：撤、重做落下以前，会去掉一份、放回一份文档的都问；`result` 是做完的全部文档，`was` 是动之前的。回一组：
//   路径（别的一份圈着 `path`，只拦去掉的，占着的是自己的不算）；或 { stay: true, why, by?, held? }：整步不做，原因用 why，`by` 是占着的那一份的路径，`held` 原样进回执；
// - items（可选）：{ itemsOf(path, data) → Map(项 → 值) 或空（这一份不切）, putItem(path, data, item, value) }：步骤账说不准面板撤没撤时，按哪几项比（proposal/reach.mjs 的 reverted），
//   和页面那头的格式说明写成一样的。不给就按整份文档里的键比；
// - blankOf(path)（可选）→ 没有这份文档时当什么，没有这回事的路径回 undefined。给了的：写完和它一样的记成去掉，不带 ifMatch 的 update 写到没有的也收，
//   按步撤销时没有「整份的有无」这一项，永远按里面的项算（buffer.mjs 的 apply、steps.mjs）；记录里和 ifMatch 照旧是「没有」；
// - act(action, documents) → Map(路径 → 新的样子，null 是去掉)（可选，有它的要有上面四个）：人的一个动作（/act，第 24 节）照现在的文档算出来，做不了的抛 BufferError；
//   baseOf(documents) → 底图的编号，页面发动作时带着，对不上的不做；
//   ready(action, { held, put, convert })（可选）→ 排队之前先做的慢活，回答 { action, …并进回执的 }（hands.mjs 的 stepHands 给这几样）；
// - carry(before, after)（可选，给了 act 的）：外面换了文件，先前的步还接不接得住（steps.mjs、第 24 节「外面换了文件」）。before、after 是换之前、之后整份的
//   Map(路径 → 文档) → null（没换原件）或 Map(从前的路径 → { path, keeps(项), value(项, 值) }，认不准的 { path: null, name? }）。不给的，撤销、重做两栈清空；
// - partialReads（可选）：写到一半的文件也解析得过（任何前缀都是合法内容）。缓冲层对这样的格式，读外部改动、写回之前要确认文件静下来了（buffer.mjs）；
// - decode(bytes)（可选）→ 文件的字节解成文字；不给按 UTF-8 读（解不出的字节会变成替换字符）。解不了抛 bad_file；
// - ceiling（可选）：{ bytes, problem }：文件超过这么多字节的不读进来，直接回 bad_file 和这一句（读之前照 stat 比）；
// - isLocked(path, data)、withoutLock(data)、unlockHint（可选）：软锁。isLocked 回答这个文档现在锁着吗，withoutLock 去掉锁的标记（两个值只差锁就是纯粹的加锁、解锁），
//   unlockHint 写进 locked 错误里教 agent 怎么解锁。缓冲层据此让 agent 的写入和恢复不改锁着的文档（buffer.mjs 的 checkLocks、restore）；没有 isLocked 的适配器没有锁；
// - settled(path, data)（可选）→ 同一个意思的几种写法归成一种（不改传进来的），只用来比两份是不是一样：给方案套改动的 applyWrites
//   （proposal/apply.mjs）据此判断改没改，要和 normalize 的结果一致（归成一样的，存下来也得一样）。data 为 null 时原样回答。没有就按原样比；
// - normalize(documents, touched) → Map(路径 → 新值或 null)：让内存和写出再读回的文件一致要一并改的文档（touched：这一批写到的路径）；
// - versionForAgent(documents, { full }) → artifact@1 读某一版的内容（并进 { file, version, … }）：documents 是那一版的（路径 → 文档），
//   full 为真给整块的原文，否则给摘要（白板：full 是 { meta, elements: [{ id, data }] }，否则 { title, elements: [摘要] }）；
// - compareForAgent(before, after) → 两版比较的唯一入口（artifact@1 的 compare，并进 { file, from, to, … }）：before、after 是两版（路径 → 文档，只含进文件的文档），
//   形状由格式定（白板：{ added, removed, changed, meta }，在交给 agent 的样子上比；差异计算是白板适配器内部的函数）；
// - 一处在哪，只答三件（一行地址的写法、一版一版走、几处怎么排都在 lib/place.mjs）。location 是批注线程上存着的那个位置，形状由格式定，外面不看：
//   readPlace(list, documents) → { anchor, label, location, places? }：读出来，形状照批注线程的同名字段，落成批注直接用。documents 是写明的那一版的（没写版本是现在的）。
//     list 的每一项是三种之一：{ path, blocks, words?, v? }（拆好的地址：path 一段一段、没有转义，[] 是整份；blocks 是方括号里的原文，一个一个给，里面是字的范围、一点、一块还是一刻由格式认，
//     收几个也由格式定；words 是写着的原话；v 只用来写报错、判断有没有写明版本）、{ short }（手写的短写，原样）、{ location }（已经认得的一处，照 documents 配上 anchor 和 label）。
//     给了几项，合不合得成一条由格式答。写错了、对不上抛 invalid，没有这一样抛 not_found，都说清哪里不对；
//   follow(location, { path, before, after, s?, actor?, documents? }) → { location, touched, rough?, twins?, missed? }：一个文档从 before 改到 after，跟一步。同步，不改传进来的。
//     改动刚发生时（批注以外：指着的、圈着的），documents 只有声明了 wholeChanges 的格式才带得上（buffer.mjs 的 committed）。
//     before、after 是文档数据，那时没有是 null；before 是 undefined 就是不知道改之前，照 after 重认一次。s、actor 同版本记录里那一行的（写的人说的换了哪几处、谁写的）。
//     documents 是 { before, after }，改动两边的全部文档，tell 答了 wide 的才有。
//     location：不用换的原样是传进来的那个对象。touched：它自己变了、没了、回来了（只是挪了位置不算；重认的不算）。改完还在不在、准不准，照改完的内容问 tell。
//     rough：只知道这份文档变了，碰没碰到它说不清，touched 照碰到了答；twins：它挪了、或刚变成这样，而那里一模一样的话不止一份，光看字分不清是哪一份；
//     missed：重认时认不出来（那时没有这份文档的也是），这不等于没了；
//   tell(location, documents?) → { docs, moves, wide?, path?, blocks?, words?, note?, gone?, sure?, near?, each? }：叫什么，写地址要的几样。
//     不给 documents 就照位置自己记着的答，不核在不在（记得不全、写不出地址的不给 path）。
//     docs：在哪几个文档里，它们变了才要叫 follow，说不出是哪一处的是 []；moves：follow 会不会把它换掉，会的才要跟、才要记着当时的；
//     wide：样子由整份定。文件里哪一份变了都跟一步，一版只叫一次 follow（path 是 docs 头一个，before、after 是那一份的，documents 是整份）；
//     path、blocks 同上，说的是整份的 path 是 []、没有 blocks（问 place.mjs 的 isWhole）；words 是没截过的原话；note 只写地址说不出的（第几行、原来说的是什么、藏着）；gone：没有了，不给 path；sure：likely 是推的，guess 是说不准，没有就是准的，说不准的照给 path，外面不拿它当地址；
//     一行写不尽的不给 path，给 near：{ path, blocks?, words? }，最近的写得出的一处，差在哪由 note 说；
//     each：这个位置是几样合成的（白板选中几样），一样一个 location，次序照存着的，一样算一处，外面逐样再问。
// - placeKey(location, documents)（可选）→ 一串：比是不是同一处就比它（where.mjs 的 samePlaces），页面上比的也是这一条。有说不出地址、却认得出是哪一处的格式才要；没有的照 tell 的地址比，没地址比原文；
// - wholeChanges（可选）：改动刚发生时就要整份（tell 会答 wide、又等不到账走版本的）：onCommit 的头一条改动附上前后进文件的全部文档；
// - direct（可选）：位置记在原件上、和中间改过几版无关的：place.mjs 的 walk 从起点版一步比到终点版，不标推的；
// - folds(text)（可选）→ 助手读整份文字时折起来的几段 [{ start, end }]（按先后、不重叠）：内嵌的图片、字体、脚本库（lib/folds.mjs，写回时换回原文）；
// - wholeText（可选）：整份文字就是一个文档 text/body，助手用 text@1 读写（text-file.mjs 的 textMembers 带着它）；
// - working（可选，白板）：「我在改这儿」的框能圈空地、归几样元素时（focus.mjs）：{ area(spot), ids(spot), join(frame, changes, read), empty(frame, read) }，见 board-working.mjs。
//   没有它的格式，框就是指着的那几处，靠 follow 跟着改动走；
// - workUnframed（可选）→ 这种格式的编辑器不画这个框时，说给助手的那一句：point 带 work 时照记，回 shown: false；
// - focusForAgent({ seeing }, documents)（可选）→ 人正看着哪，给助手看的样子（artifact@1 的 focus）：{ seeing? }。
//   seeing 是这种格式的编辑器报上来的，形状不对的不带；documents 是画面报来的那一版的全部文档（位置就是在它上面量的，不一定是现在的）；
//   不知道是哪一版、读不出为 null，这时不说标题。选着什么不归它：照 tell 和 place.mjs 的 linesOf 答（where.mjs）；
// - sightForAgent(answer, stage)（可选，有它的要有 focusForAgent）→ 人发批注那一刻正看着哪里，写进那封信的一句（选着什么由通用代码接上）；answer 是 focusForAgent 的回答，stage 是「（第 12 版）」这样一段（没有为空串），
//   说不出看着哪回答 undefined。没有这个成员的格式，信里不带这一行；
// - pointNote（可选）→ point 说亮了时每次都带的一句：这种格式有哪些地方会圈不出来、画面又不报回来；
// - manyPlaces（可选）→ 一条批注最多说几处（places.mjs）；没有它的格式一条只说一处；
// - kit（可选）：给方案（docs/runtime.md 第 4 节）的现成算法，一个自成一体的函数 ({ docs, boxes }) → 一组回答改动的方法；它的源码原样送进跑方案的 Worker，
//   不能引用函数外的东西（白板见 proposal/kits/board.mjs）。没有 kit 的格式不收方案；
// - instead（可选）→ 这种文件助手写不了时说现在能怎么办的一句：propose 拒绝时带上。没有的格式照「要改就直接改」说；
// - wholePanel（可选）→ 面板挂在整份上的格式：新开的那条批注的锚 { anchor, label, location }。propose 不用给 at，给了也不看；没有它的格式照 at 走 readPlace；
// - panelGuide（可选，有 kit 时用）→ 面板写法的说明在哪：propose 收到写错的面板时接在原因后面；
// - panelProblem(panel, documents)（可选，有 kit 时用）→ 面板对着现在的内容不能收的原因（要动的东西不在），能收回答 undefined。算法只照字面看，不执行；
// - panelReplaced（可选，有 kit、baseOf 时用）→ 编号只在一份原件里作数的格式：原件换过以后，照从前那份出的面板不能再采纳，这是说给人的那一句；没有它的格式照样能用；
// - proposalHint(toolName)（可选，有 kit 时用）→ 批注的来信里多的一句：可以给一块能调的面板、用哪个工具、写法在哪；
// - keeps（可选）→ 这种文件自己会记东西（网页的 localStorage、boardEmbed），跟着文件存（kept.mjs）；
// - editHint → 知会（批注、提问）的最后一行，教 agent 用哪些工具改这类文件，一行字符串（白板：读写白板的工具名和 ifMatch 的用法）；
//   提到工具名的适配器给函数 (toolName) => 字符串，工具名问适配层（host.toolName）要，不自己写死；不提工具名的给字符串。取用走 editHintOf。
//   工具名要是清单生成的会话工具，test/skill.test.mjs 核对。
// - typed → 人会打的扩展名（小写，含登记的那几个）：新建时认出是哪一种、去掉多打的，显示名字、找回换名字时也去掉（names.mjs）。
//   每种都要有，列不列在「全部文件」里都一样；和视图侧格式说明的 typed 一致；
// - home（可选）：列在「全部文件」这一页（home.mjs）、「最近改过的」和白板的「文件」那一层里要的，没有它的格式能打开但不列：
//   - headBytes、titleOf(text)（可选，要有就都有）：取标题只读文件开头这么多字节，text 是解成的文字（末尾可能断在半截）；没有标题回答 null，用文件名。
//     和视图侧格式说明写在左上角的名字用同一份规则。没有这两样的（图片）不读文件，名字是带扩展名的文件名；
//   - thumb(text)（可选）：整份文字 → 缩略图的几何，视图侧格式说明的 home.thumb 认得的一份数据：只有数和编号，个数封顶；画不出回答 null，空的回答 { blank: true }；
//   - face（可选）：缩略图就是适配器的卡面 face，长边取这么多（要有 face，没有就没有缩略图）；
//   - blank(title)（可选）：新文件的全文。没有就不能在这一页新建；
//   - adopt（可选）：{ extensions, read(text) → { title, text(title) } }：别的扩展名的文件里就是这种内容时另存一份。不是的抛 bad_file，message 接在文件名后面读。
// labels.file 也用在发给会话的知会、版本恢复和批注线程上限的报错里（「用户在<file>上…」「<file>已经和版本 N 一样」「一块<file>最多…」）。
import { BufferError } from '../errors.mjs';
import { boardFormat } from './board.mjs';
import { htmlFormat } from './html.mjs';
import { markdownFormat } from './markdown.mjs';
import { tuneFormat } from './tune.mjs';

const FORMATS = [boardFormat, markdownFormat, htmlFormat, tuneFormat];

/** 多登记一个适配器，回答取消登记的函数。图片、三维的后台画图要起进程，写不进上面那张表，由 main.mjs 起来时登记；别的只有测试用。 */
export function registerFormat(format) {
  FORMATS.push(format);
  return () => {
    const at = FORMATS.indexOf(format);
    if (at >= 0) FORMATS.splice(at, 1);
  };
}

/** 适配器给知会的 editHint 这一行：函数就用适配层的 `toolName`（host.toolName）取，字符串照原样。 */
export const editHintOf = (format, toolName) => (typeof format.editHint === 'function' ? format.editHint(toolName) : format.editHint);

/** 登记过的全部适配器。 */
export const allFormats = () => [...FORMATS];

/** 名字（适配器的 name）对应的格式：打开入口的请求用名字说要哪一种。没有这个名字抛 invalid。 */
export function formatNamed(name) {
  const format = FORMATS.find((one) => one.name === name);
  if (!format) throw new BufferError('invalid', `format 应为 ${FORMATS.map((one) => one.name).join('、')} 之一`);
  return format;
}

/** 路径对应的格式，扩展名不分大小写；没有登记的回答 undefined。 */
export const formatFor = (path) => FORMATS.find((one) => one.extensions.some((extension) => path.toLowerCase().endsWith(extension)));

/** 路径对应的格式；不是字符串或没有登记的扩展名抛 not_board。 */
export function formatOf(path) {
  const format = typeof path === 'string' ? formatFor(path) : undefined;
  if (!format) throw new BufferError('not_board', `只能打开 ${FORMATS.flatMap((one) => one.extensions).join('、')} 文件`);
  return format;
}
