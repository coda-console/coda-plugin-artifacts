# 网页编辑器

网页占满，在客户端的隔离框里真的跑；指一处、批注、版本、调整叠在上面。入口 `src/main.ts` 挂 `window.codaHtml = { mount }`，产物在 `plugin/view/editor-html/`（`node scripts/build-editor.mjs html`）。

## 接一路进来

每一路导出一个 `connect…(…, desk)`，回答拆掉它的函数，在 `chrome/mount.ts` 里叫一行。它只碰外框和 `desk`（`src/desk.ts`），不去碰别路的文件；`mount.ts` 的 `connect(desk, { versions, remarks })` 第二个参数只给这两路自己用：

| `desk.` | |
| --- | --- |
| `page` | 网页那个框，`src/page.ts`。**只有它碰宿主的整页能力**，见下 |
| `pointing` | `{ on, able, picked }`：点按归我们还是归网页、现在能不能指（看旧版本、没有框在跑时不能，正指着的自动停）、选中了哪一处。开着面板不是另一种状态，要停就 `point(false)`。`picked` 是 `{ id, anchor, up, more, words?, box? }`：文件变了 `anchor` 会跟着换，还是同一处的 `id` 不变。`step(±1)` 走圈，`drop()` 放下，`escape()` 一下放一样 |
| `old` | 看旧版本：`{ n }` 是第几版，`null` 是现在的；`show(n)`、`now()`，`escape()` 一下放一样，最后回到现在。`src/versions.ts` 交的。开着「和现在比」时点按、贴着选中的那一条（`chrome.selection`）归它，别的路这时不动这两样 |
| `panels` | 「调整」那一路 `offer({ of(锚), open(编号) })`：哪一处归哪块面板管，贴着选中的条最前面就多一颗滑杆，批注里多一张小卡片；变了换一个对象再交 |
| `pointed` | 助手指着的几处 `{ dismiss() }`：收掉，本来就没有是 `false`。`src/focus.ts` 交的，它也把人看着哪、选着什么报给宿主的 `focus` 能力；没有这项能力就什么也不做 |
| `eye` | 右上眼睛的开关（`hidden`），只读；调整那一路照它画不画角上的小滑杆 |
| `comments` | 批注的控制器（`editor-kit` 的 `CommentsController`），锚是字符串，空串是整页 |
| `caps` | 宿主别的能力：`comments`、`history`、`proposals`、`text`、`agent`、`links`，没有的是 `null` |
| `goto(anchor)` | 带人去某一处，说不出在哪是 `false` |
| `chrome/mount.ts` 里的 `notices` | 一直留着的那一句：几路各按自己的名字放，只说最要紧的（`src/notices.ts`），不要自己调外框的 `notice`。名字旁那一句（素材没载入）在同一个文件的 `besideName` |
| `notify`、`scope` | 底边一闪的一句；哪一份文件（记在这台设备上的东西按它分） |

`page` 上常用的：

- `file()` 是文件现在的整份文字和版本，`shown()` 是画面上那一份（可能是旧版本、试着的一份、还没换上的）。**编号只对 `shown()` 的文字算数**，锚和编号之间用 `page.tools` 换。要带人去哪一处的，先问 `page.ts` 的 `arrivedAt(page)`：画面到了没有（试着看的也算到了）、照哪一份找，只在那里说。
- `trial(text | null)` 试着看一份；`look(version | null)` 看旧版本；`again()`、`stop()`；`state()` 跑没跑、为什么没跑（各值见 `runtime/src/capabilities.ts` 的 `PageState`）。
- 往网页上放东西，按自己的名字放，互不影响：`marks(名字, { draw(shown), press })`、`places(名字, { places(shown), moved })`（跟着滚的位置，页面坐标）、`skin(名字, css)`。`draw`、`places` 是照那一份文字现算的函数，画面换了一份会重算；自己这边变了叫回来的 `again()`。
- `pins(moved)` 是各路画着的标记说的那几样现在在哪（只有选中了东西时在量），`src/pins.ts` 算出标记占着哪几块，贴着的条照它让开。标记摆在哪几个数在 editor-kit 的 `frame/pins`：一整样的在右上角外面，几个字的在字的右上。
- `select`、`selected()` 只有一处，归 `pointing.ts` 和 `remarks.ts`。`ring(at, up)`、`reveal(at, { top, bottom })` 问一句答一句。
- 位置都是页面坐标，那块地方变了大小、挪了，会按新的再告诉一次。
- `lift(by)` 把装网页的那一层整个往上挪 `by` 像素（不给数只问现在挪了多少），网页自己不知道：滚到哪、一屏多高、固定在底边的东西都不变。只有一处用它：iPhone 上网页滚到头了，说的那一处还被从底下升起的留话框盖着（`src/remarks.ts` 的 `raise`、`lower`），放下、换一处、转屏就挪回去。**网页在页面上占哪一块问 `page.box()`，不要自己量 `page.place`**：正在挪的那一会儿量到的是半路上的。
- 人怎么用网页，外框看不见，由这里转告（`src/fingers.ts`，在跑的由框里的手报，静态样子由 `src/still-fingers.ts` 报）。iPhone：手指划过 8px 四角藏（接着键盘、触控板滚的不算），点了空处一起出来；画布上、网页自己拦下来的分不清，等一秒没再碰才算；在指的时候点按不拿来叫它们。Mac：往下滚过 48px、点进输入框叫 `motion.swiped()`，在指的时候滚是在找要指的，不叫；焦点在网页里时按的 ⌘\，网页没用掉就叫 `toggleTucked()`（静态样子没有焦点，直接到外框）。
- 在指的时候叫 `motion.aside(true)`，放下叫 `aside(false)`，两种设备都叫；外框整套收起时（`state.tucked`）把指的放下（`src/chrome/point.ts`）。
- `rewrite(edit)` 往文件里写一次整份，别处先改了会拿新的再问。
- `why(anchor, props?)`：这个锚说的那一处，样子由哪条样式决定、那是第几版；答不出是 `null`，不报错。`words` 是能直接给人看、记进批注的几句话。只猜得出在哪的锚不答。
- `on('state' | 'shown' | 'file' | 'heard' | 'selected' | 'link' | 'failed', …)`；`heard` 是框里的手说的，形状见 `editor-kit/src/frame/inside-talk.ts`。

## 说一句时带上那时的样子

`src/looks.ts`，接在 `src/remarks.ts` 给批注控制器的 `look` 上；写的时候文件变过，按跟到现在的那个锚问。

留话框、卡片打开时控制器自己先问（`ahead`），`create`、`reply` 时带上（`take`，最多等 300 毫秒，发送不会因为它失败）。不走批注控制器、另写留话框的：打开时叫 `ahead(锚)`，发时 `await take(锚)`，有就放进 `caps.comments.create({ …, look })`、`reply(编号, 话, { look })`。

## 测试台的步骤

`node scripts/harness-html.mjs [--ios | --webkit] [--only=名字开头,…] [--size=宽x高]`。一路一个 `scripts/html-steps-<路>.mjs`，导出 `steps(h)`，回答 `{ id, title, run }` 的数组，在 `scripts/harness-html.mjs` 的 `STEPS` 里加上名字；`run` 抛错就是不过，回答的字印在下面。先开自己的一份文件，别指望上一步留下什么。

`h` 里有：

- 文件：`open(文字?, { name?, wait? })` 写一份、换过去、等它跑起来，回答文件名；`go(name)`、`visit(name)`（整页重开）；`samplePage({ title, cards, cta, more, head, gap })` 是样张；`write`（文件在别处被改）、`disk`、`agent(name, old, new)`（助手改）、`tool`、`artifact`（助手的两组工具）、`told`（发给会话的知会）、`buffer`。
- 等：`running()`、`showing(文字)`、`state()`、`until(说法, 问)`、`sleep`。
- 看：`run(代码)` 在视图里算，`inside(代码)` 在网页里算，`each(选择器, 函数源码?)` 看得见的每一个（连影子树里的），`shot(名字)`；`DESK` 是页里 `desk` 的写法。
- 动手：`click(选择器, 文字?)` 点界面（影子树里的也找，选择器别跨着影子树写），`touch(选择器, 第几个?, { fx, fy }?)` 点网页里的（被外框盖住会报），`spotOf` 只量不点，`press(x, y)`、`key(名字)`、`type(字)`、`act(…)`（按住、拖、滑，见 `scripts/inside-browsers.mjs`；手指的只有 Chrome 有）。
- 第二个窗口：`second(文件名)` 开着同一份（或另一份），回答的东西和 `h` 一样，看、等、动手的几个都在那一页上；用完 `close()`。同一份刚起跑的五秒里再开，要等模块看它没卡死（最多十秒）。只有 Chrome 有，WebKit 是 `null`。
- `work`：这一种跑法自己的目录，模块的状态在它的 `state/` 里。
- 指、留话的现成办法在 `scripts/html-talking.mjs`：`pointAt()`、`choose(选择器, 第几个?)`、`say(话, 发给助手?)`、`threads()`、`marks()`（网页上画着哪些标记、什么样）。画在网页上的东西在封闭的影子里，长什么样只能问 `run('__rig.sent')`：说给框里的话，各记最后一份。
- 框里说的话：`dropped()` 取走这一步里因为形状不对丢掉的几句。一步做完还有没取走的，那一步就红：多半是 `inside-talk.ts` 的 `readInside` 把真话当成不对的了。
- 网：`net`（`frames`、`lose`、`before`…）、`hold(路径里的字)`、`offline(真假)`、`embeds`。

三种跑法都要过：Chrome 的 Mac 和 `--ios`、系统的 WebKit。分几份同时跑时各加一个 `--as=名字`，截图不打架。偶尔红的，先加 `--lag=300`（框里的手说的话晚这么多毫秒才到外面）看是不是每次都红：外面的东西要等框里报了位置才跟上。`why-` 两步在 300 以上会红，那是产品定的最多等多久。`shuffle` 那一步每次随便走三十下，`SEED=数字` 换一种走法。
