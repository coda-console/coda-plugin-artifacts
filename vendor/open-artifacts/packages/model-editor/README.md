<!-- 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。 -->
# model-editor

三维（`.glb`）：转着看、点一件或几件、从零件清单里挑、藏起来或只看它、播动画、停在某一刻说一句、和旧版本比。只看不写，文件一个字节不动。

three 不打进来：包里没有 `import … from 'three'`，由宿主从服务地址载好（0.188.0），连同零件表、原件的字节、`plugin/lib/three-d/` 的几个文件，经 `parts` 能力交进来（`host.ts`）。认件、叫法、角度、时刻、点的写法、藏的规则、两版怎么比全用那几个文件的函数，这里不另写规则。

| 文件 | 管什么 |
| --- | --- |
| `main.ts`、`latest.ts`、`watch.ts` | 入口：挂外框、连宿主、从原件到画面、换了文件怎么换（藏着的怎么跟过去）、藏着什么、什么时候重画 |
| `host.ts`、`three.ts` | 和宿主的约定；three 用得到的那几样的样子 |
| `world.ts` | 一份打开了的模型：对象树和零件表对上、一点怎么记怎么找回来、动画、花纹缩小、收干净 |
| `stage.ts`、`eye.ts`、`paint.ts` | 画面：从哪看、哪一刻、要动了才画；眼睛（只管转、挪、远近，放得下要离多远问 `view.mjs`）；灯和描线 |
| `hands.ts`、`box.ts` | 手指、鼠标、触控板、键盘；框选 |
| `picked.ts` | 选着的那一列：画面、清单、选中条、告诉助手的读的都是它 |
| `parts-list.ts` | 零件清单：按名字找、勾、`只看它` |
| `bars.ts`、`time.ts`、`icons.ts` | 接外框的几处：底边、选中条、上方那一句；时间条 |
| `remarks.ts`、`RemarksView.tsx`、`ghosts.ts`、`over.tsx` | 批注；转到背面的那几颗空心点 |
| `old-version.ts` | 看旧版本、和现在比 |
| `focus.ts` | 人从哪看、选着什么；助手指着的、正弄着的 |
| `trial/` | 独立的试验页和走查，不进产物 |

- 没人碰、不在播的时候一帧也不画。画面被系统收走，重开一张再画；再被收走就说一句。
- 眼前还是换之前的那一份时，标记先不画：批注说的已经是新的那一版。
- iPhone 上文件超过 60 MB 不开，花纹长边缩到 2,048。

## 试验页

先构建过一次编辑器（用它装好的依赖），再：

```
THREE=<three 0.188.0 那个目录> node vendor/open-artifacts/packages/model-editor/trial/serve.mjs 8090
```

打开它印出来的地址，`?file=` 换样本，`&platform=ios` 看 iPhone 的摆法。宿主是假的，批注和版本只在那一页里。走查：`node …/trial/walk.mjs <哪几段> mac|ios <宽> <高> [截图目录]`。
