<!-- 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。 -->
# image-editor

图片编辑器。一张图是一层层叠起来的（原图、字、小图、调色），记录里只有这些层；画面在页面里现合成，用的就是模块写回文件的那份代码（`plugin/lib/image/doc.mjs`、`core.mjs`，宿主动态载入后随 `layers` 能力交来，不打进这个包）。

| 文件 | 管什么 |
| --- | --- |
| `main.ts` | 入口：挂外框、连宿主、把下面几样接起来，什么时候重画 |
| `desk.ts` | 手上正在弄的：选中谁、圈着哪一块、正拖着谁；此刻画着的那一份图层 |
| `pieces.ts`、`png.ts` | 合成要的像素：原图切成的块、画好的字、缩好的小图。要哪些、先要哪些、留多少 |
| `stage.ts`、`camera.ts` | 舞台：取哪一档、一格格合成、先粗后细；看哪儿、多大 |
| `sight.ts` | 哪一层在哪、点着谁、改了要重画哪一块 |
| `outline.ts`、`hands.ts` | 描边；手指、鼠标、键盘 |
| `bottom.ts`、`layers.ts`、`thumbs.ts`、`selection.ts`、`status.ts` | 接外框的几处：底边、图层那一块和小图、选中条、只能看的那一句 |
| `remarks.ts`、`RemarksView.tsx`、`over.tsx` | 批注 |

- 画面上隔几点算、先粗后细都只是看的：写回文件由模块另算，不从画布上读。
- 缩到第 `n` 档时整份文档照档缩了再合成，`n` 是 1 时和写进文件的逐字节一样。
- 量像素的地方一律照 `pieces.held`：手上最细的那一份。
