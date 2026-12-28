# 图片的内核

一张图是若干份文档：`canvas` 一份，`layers/<编号>` 一层一份。这个目录只管算：文档收不收、层怎么叠成像素、几种图片文件怎么读写。不碰登记、版本、写回的次序，那些在 `derived.mjs`。

| 文件 | 做什么 | 能进页面吗 |
| --- | --- | --- |
| `doc.mjs` | 文档收不收、先后、坐标、圈的那块现在在哪、转成合成要的样子 | 能 |
| `core.mjs` | 混合、调色、圈的一块、羽化、光晕、合成 | 能 |
| `items.mjs` | 一份文档切成一项一项，撤销和历史用 | 能 |

能进页面的不引 `node:`、不引三个图片库，也不用三角、乘方、指数：各家引擎算得不一样。同一张图、同样的层，页面和后台算出来一个字节不差（不缩的时候）。`test/image-core.test.mjs` 头一条守着。

## 文档

坐标都是**转正以后**的画布像素，整数，左上角是 0。颜色 `#rrggbb`，按 sRGB。

- `canvas`：`{ v: 1, w, h, src, kind, space }`。`src` 是原图字节的 sha256。
- 每一层：`kind`（`photo` `picture` `text` `adjust`）、`name`、`place: { in: null, ord }`、`by`（`file` `agent` `person`）；可以有 `hidden` `locked`（只在是 `true` 时写）、`opacity`、`blend`。
- `photo`：`px` 等于 `canvas.src`。恰好一层，编号 `photo`，永远在最下面，只能藏。
- `picture`：`px`、`of`（原料多大）、`at`（左上角）、`size`（画多大）。
- `text`：`at`（第一行基线上的对齐点）、`text: { t, size, weight, color, align, line }`、可选的 `glow`。
- `adjust`：`adjust: { type, … }`，可选的 `area`：`{ type: 'polygon', points, feather, about }`。作用在它下面所有的层上。

**那一层自己的坐标**：原图、调色就是画布；字从 `at` 起算；小图是原料的像素。`matrixOf` 换到画布。

**圈的一块跟着谁**：`about` 记圈的时候那几层在哪（`was`）、什么样（`saw`）。`aim` 每次现算：一起挪了就跟着挪；散了、藏了、换了样子就停用，变回来自己就好。比的是数据，不比像素。

## 不认识的写法

`problemOf` 每一级都查：多一个键、换一种没见过的种类、值出了范围，都不收。`known` 就是「`problemOf` 说没问题」。版本记录里有一样这一版不认识，整份图只能看。所以：

- 加东西就加新的路径、种类或键，旧的插件认得出自己不认识；
- 同一个键换了意思，把 `canvas.v` 加一；
- **放宽一个范围也算加东西**：旧的插件会说不认识，这是对的。收紧范围不行，旧图会变成只能看。

## 合成

`scene(documents, { n, pieceOf })` 回 `[doc, get]`，直接给 `render`。像素从 `pieceOf` 来，换了就要给新的 `data`，别在原来那份上改：光晕的缓存、哪儿该重画，都照它是不是同一个来认。光晕和圈的一块各有一份缓存，最多 100 份、64 MB。
