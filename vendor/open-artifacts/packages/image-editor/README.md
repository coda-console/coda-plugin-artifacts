<!-- 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。 -->
# image-editor

图片编辑器。一张图是一层层叠起来的（原图、字、小图、调色），记录里只有这些层；画面在页面里现合成，用的就是模块写回文件的那份代码（`plugin/lib/image/doc.mjs`、`scene.mjs`、`core.mjs`，宿主动态载入后随 `layers` 能力交来，不打进这个包）。

| 文件 | 管什么 |
| --- | --- |
| `main.ts` | 入口：挂外框、连宿主、把下面几样接起来，什么时候重画 |
| `desk.ts` | 手上正在弄的：选中谁、圈着哪一块、正拖着谁；此刻画着的那一份图层 |
| `pieces.ts`、`png.ts` | 合成要的像素：原图切成的块、画好的字、缩好的小图。要哪些、先要哪些、留多少 |
| `color.ts` | 合成出来的数怎么给屏幕看 |
| `stage.ts`、`camera.ts` | 舞台：取哪一档、一格格合成、先粗后细；看哪儿、多大 |
| `sight.ts` | 哪一层在哪、点着谁、改了要重画哪一块 |
| `outline.ts`、`hands.ts` | 描边；手指、鼠标、键盘 |
| `bottom.ts`、`layers.ts`、`thumbs.ts`、`selection.ts`、`status.ts` | 接外框的几处：底边、图层那一块和小图、选中条、只能看的那一句 |
| `area-draft.ts`、`area-hands.ts`、`area-draw.ts`、`area-bar.ts` | 圈一块：手上这一圈和它的每一步；手势；线和压暗；底边那条、圈旁边那条 |
| `area-place.ts`、`area-mask.ts`、`area-edge.ts`、`area-work.ts` | 圈一块的算式：格子和画面怎么换；一块蒙版；描边、按住边线拖；大小、加减 |
| `area-back.ts`、`area-worker.ts` | 圈一块的后台线程；没起成时照样在页面里算 |
| `area-store.ts`、`area-png.ts`、`area-keep.ts`、`area-mend.ts` | 圈存成蒙版；圈好接着做的几颗和撤回来；改一个存着的圈 |
| `masks.ts`、`rims.ts` | 存着的蒙版取来留着；存着的圈画成什么线 |
| `typing.ts`、`fonts.ts` | 在画面上打字：原处的输入框、键盘上来时的镜头；打字用的字体 |
| `place.ts` | 放图：挑、粘贴、拖进来 |
| `props.tsx` | 「这一层」：大小、颜色、明暗那几根拨杆 |
| `panels.ts`、`tune.ts`、`changes.ts` | 助手给的可调面板，图片自己的那几个小函数：怎么切成项、量框、盖上去、写不进时怎么说；试看、采纳、恢复、接到「调整」上在 editor-kit 的 `dials/` |
| `old-version.ts` | 看旧版本 |
| `focus.ts` | 人看着哪儿、选着什么；助手指着的、正在改的 |
| `remarks.ts`、`RemarksView.tsx`、`over.tsx` | 批注 |
| `ask.ts` | 「请助手做」：手上选中的是谁、圈一块、画面让到卡片上面；卡片、小条在 editor-kit 的 `ask/` |

- 画面上隔几点算、先粗后细都只是看的：写回文件由模块另算，不从画布上读。
- 像素一律是文件自己的数，只有贴上画布那一下照 `pieces.color()` 换成屏幕认得的，画布也开成那一种颜色。会把像素画出来给人看的只有舞台和图层的小图两处，新加一处也要走这里；量像素、写文件的不换。
- 缩到第 `n` 档时整份文档照档缩了再合成，`n` 是 1 时和写进文件的逐字节一样。
- 量像素的地方一律照 `pieces.held`：手上最细的那一份。
- 画着的那一份图层是一层层盖出来的：旧版本整份换掉；不然是存着的，盖上面板在试的，再盖上手里正拖正拨的，最后是停在选项上先看看的。只有松了手的那一步才交出去。
- `hands.ts`、`typing.ts`、`props.tsx`、`place.ts` 都经 `desk.act` 写，一次一步；撤销、重做由模块算，这里只请它撤。
- 随机测试在 `test/image-desk.test.mjs`：每一步补几格的画面等于整张重算，一路撤到头和刚打开的一样。
