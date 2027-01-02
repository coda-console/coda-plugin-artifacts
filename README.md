# Coda Artifacts

Coda 插件：把文件用 Artifacts 的方式打开。人和 Agent 在同一个界面里精细编辑、批注，批注以线程形式送进会话，所有改动经插件的缓冲层写回真实文件。

能打开白板（`.board.json`）、Markdown 文档（`.md`）、网页（`.html`、`.htm`）、图片（`.jpg`、`.png`、`.webp`、`.heic`）、三维模型（`.glb`，点几个词请助手换色、挪、转、改大小，也能拿旋钮自己拨）和音乐（`.dawproject` 工程，能剪、挪、调音量，能让助手给几个方案挑着听；`.mp3`、`.wav`、`.m4a` 录音只听、只说，不改文件）。编辑器借用 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）的源码，由本仓库维护和裁剪。

这份说明写给开发者。插件能做什么、怎么装、怎么用、已知局限，见 [plugin/README.md](plugin/README.md)（npm 包页面显示的也是它）。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `plugin/` | 插件本身：清单 `package.json`、模块 `main.mjs`、`lib/`、视图 `view/`（宿主代码 `view/host/` 和编辑器产物 `view/editor/`、`view/editor-markdown/`、`view/editor-html/`、`view/editor-tune/`、`view/editor-image/`、`view/editor-model/`、`view/editor-music/`，都用到的在 `view/shared/`）、技能 `skills/`、示例白板 `fixtures/sample.board.json`。发布到 npm 的就是这个目录 |
| `vendor/open-artifacts/` | 我们维护的 Open Artifacts 源码（起点上游 0.26.3），编辑器和白板核心从这里构建，见 [vendor/open-artifacts/README.md](vendor/open-artifacts/README.md) |
| `build/` | 构建编辑器和白板核心用的依赖清单（`package.json`、`package-lock.json`）和七个编辑器的打包配置（`bundle.mjs`） |
| `scripts/` | 构建脚本、测试台 |
| `test/` | 单元测试 |
| `docs/` | 架构、设计、模块接口、界面原型、给 Coda 的 issue 草稿、视图沙箱实测记录 |

OA 源码、构建依赖和脚本留在插件目录外，不随插件安装。

## 文档

- [架构：分层、格式适配器、协议、状态目录、平台约束](docs/architecture.md)
- [界面怎么摆](docs/design.md)
- [协作协议与可调面板](docs/runtime.md)
- [人和助手协作的模型](docs/protocol.md)
- [界面原型](docs/prototype/)
- [给 Coda 的 issue 草稿](docs/coda-issues/)
- [模块接口：缓冲层、批注、agent 工具、版本](docs/module-api.md)
- 给 agent 的技能说明：[白板](plugin/skills/board/SKILL.md)、[文档](plugin/skills/markdown/SKILL.md)、[网页](plugin/skills/html/SKILL.md)、[图片](plugin/skills/image/SKILL.md)、[三维](plugin/skills/three-d/SKILL.md)、[音乐](plugin/skills/music/SKILL.md)
- [视图沙箱实测记录](docs/spike/platform-findings.md)、[真机检查步骤](docs/spike/device-check.md)

## 构建

- `node scripts/build-editor.mjs`：从 `vendor/open-artifacts/` 的源码构建七个编辑器：白板放进 `plugin/view/editor/`，文档（Markdown）放进 `plugin/view/editor-markdown/`，网页放进 `plugin/view/editor-html/`，参数页放进 `plugin/view/editor-tune/`，图片放进 `plugin/view/editor-image/`，三维放进 `plugin/view/editor-model/`，音乐放进 `plugin/view/editor-music/`。七个一次打包，都用到的代码只出一份，在 `plugin/view/shared/`。那里的 OA 代码是我们直接维护的（起点 0.26.3，改动见 `vendor/open-artifacts/CHANGES.md`）。构建依赖在 `build/`，见 [vendor/open-artifacts/README.md](vendor/open-artifacts/README.md)。
- `node scripts/build-board-core.mjs`：把模块要用的 OA 白板代码（单文件格式、db 文档的拆分组合、规整、阅读顺序）从 `vendor/open-artifacts/` 打包成 `plugin/lib/oa/board-core.mjs`，构建依赖同上，产物可复现。

改了 `vendor/open-artifacts/` 的代码，两个都重新跑，把产物一起提交。

## 测试和检查

- 跑单测前装一次插件的依赖：`cd plugin && npm ci --omit=dev --include=optional --ignore-scripts`（和后端装插件是同一条命令）。没装的话，用到真库的那几条会红，第一句话写着这条命令；别的不受影响。插件检查、重建比对、测试台不需要它。
- `node --test --test-timeout=180000 --test-force-exit 'test/*.test.mjs'`（每条用例最多三分钟，卡住会报出是哪一条）：单元测试（格式转换、缓冲层、入口服务（列出和搜索文件、上次打开、按路径打开、能发批注的会话）、批注和投递文字、送达状态、视图启动的分步记录和等待上限、传输测试的服务和视图里的测量、自动留证据和诊断落盘、agent 工具、技能里的元素模板、版本、粘贴图片的服务、编辑器构建产物，以及视图的 db、comments、history 能力接真实的模块）。不要在仓库根目录直接跑不带参数的 `node --test`：它会把 `vendor/` 里的 `hit-test.ts` 当成测试文件；传目录（`node --test test/`）也不行，Node 不会递归。
- 回归基线（改版本、批注、工具的内部实现时看它们红不红）：`test/baseline-*.test.mjs` 把读写看、批注和版本这几个 agent 工具的结果、视图用的各服务地址的回答、发给会话的批注和提问知会全文整体存成 `test/fixtures/baseline/*.json`，有意改了对外结果时 `UPDATE_BASELINE=1 node --test test/<文件>` 重写、看 `git diff` 再提交；`test/state-sample.test.mjs` 载入 `test/fixtures/state-0.1.2/`（0.1.2 真实生成的状态目录，生成方式见它的 README）；`test/text-format.test.mjs` 用假的文本适配器（`test/support/text-format.mjs`，经 `registerFormat` 登记）试内核对整份文本的支持，过不了的几条是 `todo`。
- `node scripts/harness.mjs`：在无头 Chrome 里复刻 Coda 视图沙箱，加载真实的插件模块（mock 的 coda）和一个临时工作目录，跑平台检查和端到端检查（新建示例白板、编辑后写回文件、重新打开直接回到上次的白板且一秒内启动完、外部改文件和 agent 改动实时出现、冲突提示、断线重连（补发；纪元对不上时收 reset、经请求重取快照，不来回重取）、大白板照样在上限内打开、Mac 上大的实时改动的末尾被压住时（冲刷块放出，或冲刷块没起作用时由心跳放出）照样出现、事件流一直连不上时批注和版本面板照样有内容、加批注、发给 agent 和送达状态、用工具回复、标记已处理和改元素，版本的会话和身份、用工具恢复、编辑器的版本面板和面板里的「本会话 / 全部」，换一个文件、按路径打开、文件被删后不再重连，点开「发给」时重新取会话列表（模块列不出会话时留着已有的列表和选中的），模块请求过了上限才回答时先提示、给「重新载入」「关掉视图」、马上自动存一份诊断（白板相关项记为未到这一步），回答到了白板照常打开、提示收起，诊断报告带事件流的连接时序，诊断面板的「传输测试」只在点按钮时跑、五种情况都记全，以及编辑器改造：编辑器里没有重复的保存状态、拒收后撤销提示消失、恢复选中元素、粘贴图片路径和图片文件）。默认按 Mac 跑，照真机上传输测试的结果，事件流里一次写出超过 32 KB 时压住它的末尾，等这条流后面另有一次单独的写出才交给页面（同一个宏任务里紧跟着的写出不算），模块的心跳注入成 2 秒（[issue 草稿 7](docs/coda-issues/7-mac-stream-large-write-tail-held.md)）；加 `--ios` 按 iPhone 尺寸（390×844、像素比 3）跑，不压：像素比由 Chrome 的启动参数 `--force-device-scale-factor=3` 给，不用 `Emulation.setDeviceMetricsOverride` 模拟（Chrome 159 起，模拟 3 倍像素比会让跨进程的视图只有 130×281 的视口），视图加载后先自检它的尺寸和像素比，对不上就立刻失败退出；每次开头都打印 Chrome 的版本；加 `--webkit-limits` 复刻真机上 Chrome 没有的限制（Worker 只放行 blob 地址、非安全上下文），并检查没有 `navigator.clipboard` 时复制能用。
- 入口测试覆盖已有文件时新建空白板、目录读取出错后重试、每种先列最近的 50 个。测试台还核对中文按钮、会话切换、送达面板刷新以及标题、目标选择、批注和底栏的可用空间。`--ios` 用 Chrome 模拟 iPhone 尺寸和视图桥，真机触控、系统键盘和安全区需另行验证。
- 浏览器 90 秒没回答一个请求，几个测试台都会停下：说出停在第几步、哪个请求，收掉浏览器，汇总跑过的，退出码 1（`scripts/cdp.mjs` 的 `connect`）。
- 白板里的网页卡片（`scripts/harness-embed.mjs`，是上一个测试台的一部分，单独跑加 `HARNESS_ONLY=embed`）：跑在 `scripts/harness-embeds.mjs` 照客户端规矩假的隔离框里。查跑起来看到什么、够不到什么、存下的状态、按进去打字、链接、拖动和撤销不重来、改内容和看旧版本换新的；老客户端和访客那里的静态样子；取不到、来得晚、上次卡住、起跑记录坏了时怎么办；加了引导脚本浏览器读出来的还是原来那棵树。真的客户端拦下框自己跳走、换了机器后不认地址，这里没有复刻。
- `node scripts/harness-page.mjs`：整页打开一份网页，只有能力和框、没有界面（`scripts/page-rig.mjs`，隔离框是假的）。走一遍起跑、指一处、标记跟着走、试调整、采纳、助手改结构、看旧版本、停和重来；`--webkit` 用系统的 WebKit，`--phone` 用手机的大小。
- `node scripts/harness-html.mjs`：网页界面的测试台，真的模块、真的视图，隔离框是假的。`--ios` 是 iPhone 尺寸，`--webkit` 用系统的 WebKit，`--only=<名字>` 只跑几项；步骤按哪一路分文件，写法见 `vendor/open-artifacts/packages/html-editor/README.md`。
- `node scripts/harness-why.mjs`：网页上一样东西的样子由哪条样式决定，手写的样张逐条对答案，加几件先后强行摆出来的事；`--webkit` 用系统的 WebKit。`node scripts/why-rulers.mjs <网页>` 拿一份真的网页量准不准（和调试协议比、改掉再看），一份几秒。
- `node scripts/harness-image.mjs`：图片界面的测试台，真的模块（算图的进程也是真的）、真的视图。走一遍打开、切块、加字、挪、放图、批注、试看和采纳、助手用工具改、看旧版本、断线、图在外面换过、只能看的图、写回手机照片和有损的 WebP；头一步拿页面画出来的和写进文件的逐点比。`--ios`、`--webkit`、`--only=<名字>` 同上，`--photo=<文件>` 拿一张真照片当底图。认东西的进程是假的（照颜色连成一片），下载走本机的假服务器；拿真模型在真页面上点真照片的几步要自己给文件，用法写在 `scripts/image-steps-pick-real.mjs` 开头。HEIC 和 Display P3 的样本由系统的 `sips` 现转，只在 macOS 上跑得全。
- `node scripts/harness-cards.mjs`：白板上的文件卡，照检验白板（`test/fixtures/formats/`）走：看里面、换着跑、进去再回来、断线、晚到的旧结果。`--ios`、`--webkit-limits` 各走一遍；`--only=<步骤开头>`。
- `node scripts/harness-several.mjs`：一份文件一个标签的测试台，真的模块、真的页面，标签由假的宿主管（`scripts/tabs-rig.mjs`），页面和模块在 `scripts/several-rig.mjs`。`--mac`、`--ios` 只跑一种，`--only=<名字>` 只跑几项，`--only=随机 --seeds=1-8 --rounds=60` 是随机走，换种子、换轮数。
- `node scripts/harness-files.mjs`：「全部文件」这一页单独的测试台（真的模块和页面，自己造的工作目录）；`--shots <目录>` 只截图，`--dir <工作目录>` 指一个现成的目录看，只读。
- `node scripts/harness-markdown.mjs`：文档界面的测试台，外框和上一个共用（`scripts/harness-host.mjs`）：首页（按种类分段、搜索、新建、从一种格式换到另一种、上次打开）、打字时助手同时改、冲突、组字、断线、模块重启、换文件、预览净化、1 MB 文件的打字延迟。`--ios` 是 iPhone 尺寸，`--only=<名字>` 只跑几项。
- `node scripts/harness-tune.mjs`：参数页（`.tune`）的测试台：旁边再开一页真的小网页当运行中的画面，经转发口接上，从「没有画面」走到「点头、拖动画面跟着变、采纳、撤销、就地改、重新载入、在画面里选、批注、画面关了」，端口被占、不接、接着另一份也走；「调整」弹成浮窗以后怎么拖、怎么在画面里选、什么时候自己收掉也走。`--ios` 是 iPhone 尺寸，`--size=320x700` 换尺寸。
- 四个界面测试台（`harness.mjs`、`harness-markdown.mjs`、`harness-html.mjs`、`harness-tune.mjs`）加 `--quick` 只跑要紧的几步，清单在 `scripts/harness-quick.mjs`：清单里的每一步都通过才退出 0，编号在测试台里找不到（改了名、删了）也算没过。改步骤编号时连清单一起改。整组（不带 `--quick`）在交之前、发 npm 前各跑一次，白板、文档、网页、参数页各按默认和 `--ios` 两遍，参数页另加一遍 `--size=320x700`。
- `coda plugin check plugin` 按真实宿主检查插件和会话工具大小。
- 项目检查（`.coda/workflows/check.bpmn`，开发流程每一块审查前跑）分两路同时跑。一路跑单测，另一路依次做插件检查、从源码重建比对、八个 `--quick` 测试台（白板、文档、网页、参数页各按 Mac 和 `--ios`）和「全部文件」测试台。两路都通过才算过，总耗时主要取决于较慢的一路和机器负载。
- 每个 PR 另在 GitHub 的 Linux 上跑一遍单元测试（`.github/workflows/test.yml`），和发布时跑的是同一条命令，改一处要两处一起改。平时都在 macOS 上开发，只在那里过的测试别等到发布才发现；开发流程会等它的结果。

## 开发与发布

开发就在本仓库（https://github.com/coda-console/coda-plugin-artifacts）进行，改动走 PR 合进 `main`。本仓库从 0.1.3 起接着开发，更早的历史在原来的私有开发仓里。

这是公开仓库，提交前自己留意，别带进本机路径、邮箱、令牌这类内容。

发布 npm 包 `@coda-console/coda-artifacts`：

1. 本机跑通 `coda plugin check plugin` 和整组测试台（见「测试和检查」，六遍，不带 `--quick`），改 `plugin/package.json` 的 `version`，合并到 `main`。插件检查放在本机跑，是因为 npm 上的 `@coda-console/plugin-check` 跟不上这个插件用到的 Coda 清单类型。
2. 运行 `gh workflow run publish.yml --ref main`。工作流先看这个版本是不是已在 npm 上，已有就跳过；发布信的是一棵测过的树：`test.yml` 通过后记下一份名叫 `tested-tree-<文件树哈希>` 的产物（拉取请求测的是并进目标分支以后的树，留 30 天）。新版本发布前，只有找得到和当前提交的文件树同名的产物、没过期、出自本仓库、那次运行是 `test.yml` 在 `pull_request` 上跑成功的，才跳过安装和单测，并在摘要里附上运行链接。找不到、查不通、对不上，一律照旧安装依赖、跑单元测试、检查工作区差异。随后从 `plugin/` 发布。包里放哪些文件由 `plugin/package.json` 的 `files` 决定，发布前可以先在本机 `npm pack --dry-run` 看清单：里面要有 `npm-shrinkwrap.json`（`prepack` 照 `package-lock.json` 生成），没有的话从 npm 装的依赖版本会漂。

工作流用 npm 可信发布，不需要令牌。在 npm 上 `@coda-console/coda-artifacts` 的可信发布要这样填：Organization or user 填 `coda-console`，Repository 填 `coda-plugin-artifacts`，Workflow filename 填 `publish.yml`，并勾选 Allow npm publish。只有手动运行才会发布，合并到 `main` 不会自动发布。

发布后 npm 可能要约 10 分钟才公开，工作流最多等 15 分钟确认。超时会显示失败，但摘要里写着「发布已接受，公开确认超时，不要重发」：包已经发出，不要重跑工作流，先到 npm 上查这个版本。

## 许可

MIT，见 [LICENSE](LICENSE)（`plugin/LICENSE` 是同一份，随 npm 包分发）。

Open Artifacts 的部分是 Apache-2.0：`vendor/open-artifacts/`（源码）、`plugin/view/editor/`、`plugin/view/editor-markdown/`、`plugin/view/editor-html/`、`plugin/view/editor-tune/`、`plugin/view/editor-image/`、`plugin/view/editor-model/`、`plugin/view/editor-music/`、`plugin/view/shared/`（编辑器产物）、`plugin/lib/oa/`（模块用的白板核心代码）。Open Artifacts 的 `LICENSE`、`NOTICE` 原样放在 `plugin/lib/oa/`（整个插件一份），改动记在 `vendor/open-artifacts/CHANGES.md`（插件里只带它开头的摘要 `plugin/lib/oa/CHANGES.md`）；编辑器产物里第三方包（含字体）的许可原文在 `plugin/view/licenses/`，几个编辑器共用，随包分发。

`plugin/lib/parse5/` 是 HTML 解析器 parse5（MIT，连它用的 entities，BSD-2-Clause）打成的一个文件，版本和许可原文在同一个目录里。

`plugin/lib/ort/` 是跑模型的两个脚本（`scripts/build-ort.mjs` 从 onnxruntime-web 打成，MIT，原文在同一个目录）。点选要的模型和运行库不进仓库也不进插件包，人点了才下（`plugin/lib/models.mjs`）：MobileSAM（用的是 `Acly/MobileSAM` 转成 ONNX 的那份，标的是 MIT；原模型 Apache-2.0）、onnxruntime 的 wasm（MIT）。

插件另有三个运行时依赖，装插件时从 npm 装，不在仓库里，许可原文在各包里：`@napi-rs/canvas`（MIT）、`jpeg-js`（BSD-3-Clause，解码部分 Apache-2.0）、`@fontsource-variable/noto-sans-sc`（中文字体 Noto Sans SC，OFL-1.1）。
