# 人点着词说的，怎么做

人在「请助手做」里点了词，批注的 `pluginNote` 会写是哪几样、在这里的哪一节。**只读那几节。** 工具名省掉前缀 `coda-artifacts_`。

| 附注里写的 | 读哪一节 |
| --- | --- |
| 明暗 | 明暗 |
| 颜色 | 颜色 |
| 突出 | 突出 |
| 字 | 字 |
| 字句 | 字句 |
| 样子 | 样子 |
| 位置·躲开主角、位置·和别的字对齐 | 位置（字） |
| 位置·挪到不挡的地方、位置·放角上 | 位置（小图） |
| 融进去 | 融进去 |

## 每一节都照这几条

- **下面的 JSON 是 `{ 层的编号: 内容 }`。** 「明暗」「颜色」「突出」「字」「融进去」是新加的层：一项就是一条 `{ "op": "set", "path": "layers/<编号>", "data": 内容 }`，几项一批写。「字句」「样子」和两个「位置」改的是人说的那一层：一条 `update`，内容是 `patch`，带 `ifMatch`。编号已经有了就换一个，或者人说的就是改它，那就 `update`。
- **数是起步的**，照画布 1200×900、主角外框 `[330, 150, 540, 620]` 写。坐标、大小、羽化按你这张图重算；调色的数先照抄，量了看了再动。
- **一样一层，各管各的。** 明暗不碰冷暖浓淡，颜色不碰明暗，突出不改整张的冷暖。`tone` 四样都写，不归这一样管的写 0。
- **先后**：照附注从上往下做，后做的层放在先做的上面。图上有字，调色的层全放在字的下面（SKILL.md「先后」），不然字跟着变。做完一样，前面做的那几层原样留着，不改、不删。
- **圈的一块**：每一层都加 `"area": { "item": "<条目编号>", "feather": 圈的短边 ÷ 5 }`，点由模块填；圈外面一点都不许变。
- **留旋钮**：先写成合适的，再照 [tweak-panel.md](tweak-panel.md) 交面板，这几颗直接用。`` `strength` `` 这样的名字是控件的 `id`，后面是范围和现在停在哪；代码里写成 `inputs.strength`，起点用 `kit.get` 读回来（`fade` 对的是 `opacity`）。**几样都要留的合进一块**，每样先放头一颗，总共三到五颗。
- **给几个我挑**：一块面板一个 `choice`，头一项「原样」，下面每个样子一项，`compute` 里 `kit.set('<层>', 样子)`。样子照这张图改，两两要一眼看得出不同，也都不能过头：交之前每个都写一次看一眼，再写回去。
- 每样做完：`look` 整张和那一块，`read` 同一个 `area` 的数前后各一次，写进回复。

## 明暗

先 `read` 整张（圈了的就读那一块）的 `light`，三个数是最暗、中间、最亮。

### 救回暗处

看中间那个数和暗的地方有没有东西：毛、树荫、衣服的褶子还分得出，就救得回来。

```json
{ "lift": { "kind": "adjust", "name": "暗处救回来", "adjust": { "type": "curves", "rgb": [[0, 8], [32, 66], [80, 114], [130, 145], [180, 184], [255, 255]] }, "opacity": 0.7 },
  "light-more": { "kind": "adjust", "name": "补回颜色", "adjust": { "type": "tone", "light": 0, "contrast": 0, "warm": 0, "saturation": 18 } } }
```

- 不用 `light`：它抬的是中间，黑的还是黑。还暗就把 `opacity` 加到 1。
- 第二层是补：曲线抬暗处会把颜色冲淡，浓淡补回原来那样就停，不是要更鲜。灰白的图不用补，写 0。
- 过头：黑的发灰（最暗那个数过了 30）、暗处全是花点子、整张没了反差。
- 旋钮：`strength`「暗处」0～1，现在 0.7；`contrast`「对比」-30～30，现在 0。`kit.merge(kit.fade('lift', strength), kit.adjust('light-more', { contrast }))`。

### 压住过亮

```json
{ "hold": { "kind": "adjust", "name": "亮处压住", "adjust": { "type": "curves", "rgb": [[0, 0], [130, 128], [190, 170], [230, 198], [255, 226]] }, "opacity": 0.7 } }
```

- 已经一片死白的（`white` 占了好几成）压下来只是灰，细节回不来：照样压一点，回复里说明白。
- 过头：白墙、白云、白毛发灰发脏。
- 旋钮：`strength`「亮处」0～1，现在 0.7；`light`「明暗」-30～30，现在 0。`kit.merge(kit.fade('hold', strength), kit.adjust('light-more', { light }))`。`light-more` 是另加的一层 `tone`，四样全 0。

### 更通透

灰蒙蒙的，是最暗的不够黑、最亮的不够白。照量到的数算两头：甲＝最暗 × 0.7，乙＝255 −（255 − 最亮）× 0.7，中间两点在四分之一、四分之三的地方。下面是量到 `[80, 150, 205]` 的写法，甲 56，乙 220：

```json
{ "clear": { "kind": "adjust", "name": "通透一点", "adjust": { "type": "curves", "rgb": [[56, 0], [97, 56], [179, 200], [220, 255]] }, "opacity": 0.7 } }
```

- 两头本来就够的，算出来差不多是 `[[0, 0], [64, 56], [191, 200], [255, 255]]`，只加一点反差，是对的。
- 过头：黑的糊成一片，白的没了层次，天上起了道道。
- 旋钮：`strength`「通透」0～1，现在 0.7；`light`「明暗」-30～30，现在 0。`kit.merge(kit.fade('clear', strength), kit.adjust('light-more', { light }))`，`light-more` 同上。圈的一块不要第二颗，换成 `feather`「边多软」0～200。

### 提亮

圈的一块。先看圈的是什么：脸、招牌要亮得明显，墙角一点就够。

```json
{ "brighter": { "kind": "adjust", "name": "这块亮一点", "adjust": { "type": "curves", "rgb": [[0, 6], [40, 80], [110, 164], [190, 222], [255, 255]] }, "opacity": 0.7, "area": { "item": "t-3f8a#1", "feather": 60 } } }
```

- 过头：像打了一盏灯，边上看得出一圈。先加大 `feather`，再减 `opacity`。
- 旋钮：`strength`「亮多少」0～1，现在 0.7；`feather`「边多软」0～200，现在 60。`kit.merge(kit.fade('brighter', strength), kit.adjust('brighter', { feather }))`。

### 压暗

```json
{ "darker": { "kind": "adjust", "name": "这块暗一点", "adjust": { "type": "curves", "rgb": [[0, 0], [128, 76], [255, 160]] }, "opacity": 0.7, "area": { "item": "t-3f8a#1", "feather": 60 } } }
```

- 过头：成了一块黑斑，东西看不清了。
- 旋钮：`strength`「暗多少」0～1，现在 0.7；`feather`「边多软」0～200，现在 60。`kit.merge(kit.fade('darker', strength), kit.adjust('darker', { feather }))`。

## 颜色

这一节的几个词同在 `color` 这一层上，一起要的数写到一起。先 `read` 一块本来该是白的、灰的地方（墙、路面、白毛），`mean` 里红比蓝高多少，就是现在有多暖。

### 偏暖

```json
{ "color": { "kind": "adjust", "name": "颜色", "adjust": { "type": "tone", "light": 0, "contrast": 0, "warm": 24, "saturation": 0 } } }
```

- 本来就暖的（灯光下、夕阳里）从 15 起。过头：白的成了黄的，绿叶发枯。
- 旋钮：`warm`「冷暖」-60～60，现在 24；`saturation`「浓淡」-40～40，现在 0。`kit.adjust('color', { warm, saturation })`。

### 偏冷

```json
{ "color": { "kind": "adjust", "name": "颜色", "adjust": { "type": "tone", "light": 0, "contrast": 0, "warm": -24, "saturation": 0 } } }
```

- 过头：白的发蓝，吃的、动物的毛没了热气。
- 旋钮：`warm`「冷暖」-60～60，现在 -24；`saturation`「浓淡」-40～40，现在 0。`kit.adjust('color', { warm, saturation })`。

### 更鲜

```json
{ "color": { "kind": "adjust", "name": "颜色", "adjust": { "type": "tone", "light": 0, "contrast": 0, "warm": 0, "saturation": 28 } } }
```

- 本来就艳的从 12 起。过头：红花、绿叶成了一整片，看不出里面的深浅。
- 旋钮：`saturation`「浓淡」-40～60，现在 28；`warm`「冷暖」-40～40，现在 0。`kit.adjust('color', { warm, saturation })`。

### 黑白

```json
{ "mono": { "kind": "adjust", "name": "黑白", "adjust": { "type": "black & white" } } }
```

- 单独一层。同时要了「偏暖」「偏冷」的，`color` 放在它**上面**，出来是带一点暖、带一点冷的黑白；放在下面就白调了。

### 褪成黑白

圈的一块。

```json
{ "faded": { "kind": "adjust", "name": "这块黑白", "adjust": { "type": "black & white" }, "area": { "item": "t-3f8a#1", "feather": 40 } } }
```

- 羽化比别的小一点，圈短边的八分之一；边上还带颜色就把圈往外放一点。

### 给几个我挑

还没有 `color` 这一层，先加一层 `tone` 四样全 0 的。

```json
{ "傍晚": { "adjust.warm": 38, "adjust.saturation": 12 }, "清冷": { "adjust.warm": -40, "adjust.saturation": 0 }, "褪色": { "adjust.warm": 14, "adjust.saturation": -60 }, "浓郁": { "adjust.warm": 0, "adjust.saturation": 40 } }
```

- 圈的一块也是这几个，`color` 那层带 `area`。本来就暖的，「傍晚」减到 24；本来就艳的，「浓郁」减到 25。

## 突出

先认主角：人的批注说了是谁就是谁；没说，就是画面上最大、最清楚的那一个。拿不准问一句，别猜。

**圈主角**：`look` 整张定个大概，再 `look` 带 `area` 放大四条边，记下外框 `[x, y, 宽, 高]`。**核对**：拿外框当 `area` 再 `look` 一次，耳朵、尾巴、手都在里面，四边各剩一点空，就对了。只要外框，不描轮廓：贴着轮廓调，边上会露一圈光。

**椭圆**：圆心是外框的正中，横半径＝宽 ÷ 2 × 倍数，竖半径＝高 ÷ 2 × 倍数，绕一圈取 32 点，出画也照写。**椭圆外面**：一笔画成，画布四角走一圈回到第一个角，再走椭圆一圈回到椭圆第一点，椭圆里面就空出来了。点自己写个小脚本算。

### 托出主角

两层：外面压下去，主角提一点。外面那层的椭圆 1.4 倍、羽化取外框短边的 0.45；主角那层 1.1 倍、0.3。羽化都不过 500。`points` 只写了开头，照上面算全。

```json
{ "around": { "kind": "adjust", "name": "主角外面暗一点", "adjust": { "type": "curves", "rgb": [[0, 0], [255, 140]] }, "opacity": 0.75, "area": { "type": "polygon", "points": [[0, 0], [1200, 0], [1200, 900], [0, 900], [0, 0], [978, 460]], "feather": 243 } },
  "star": { "kind": "adjust", "name": "主角提一点", "adjust": { "type": "tone", "light": 6, "contrast": 12, "warm": 0, "saturation": 0 }, "area": { "type": "polygon", "points": [[897, 460], [891, 527], [874, 590]], "feather": 162 } } }
```

- 先 `read` 主角中间那一块。`light` 中间那个数低于 90 的（黑猫、暗处的人），`contrast` 只写 6，`light` 写 10：对比会把暗的压得更暗。做完再 `read` 一次，这个数不许比原来低。
- 过头：看得出一个椭圆的亮圈，四周像关了灯。主角旁边是净墙、天空这样的净底最容易露出来，写完看那一片；露了就把外面那层的 `opacity` 降到 0.6，主角的 `light` 写 0。
- 旋钮：`strength`「外面暗多少」0～1，现在 0.75；`contrast`「主角」0～40，现在 12。`kit.merge(kit.fade('around', strength), kit.adjust('star', { contrast }))`。

### 四角压暗

椭圆换成画布正中的，两个半径是画布宽、高的 0.52；只要外面那一层。羽化取短边的 0.22，最多 500。

```json
{ "corners": { "kind": "adjust", "name": "四角暗一点", "adjust": { "type": "curves", "rgb": [[0, 0], [255, 115]] }, "opacity": 0.75, "area": { "type": "polygon", "points": [[0, 0], [1200, 0], [1200, 900], [0, 900], [0, 0], [1224, 450]], "feather": 198 } } }
```

- 主角贴着边的，先看它压没压着；压着了改做「托出主角」，回复里说一声。
- 过头：四角发黑，像从筒子里看。
- 旋钮：`strength`「暗多少」0～1，现在 0.75；`feather`「化开多宽」60～400，现在 198。`kit.merge(kit.fade('corners', strength), kit.adjust('corners', { feather }))`。

### 更抢眼

圈的一块。

```json
{ "louder": { "kind": "adjust", "name": "这块抢眼一点", "adjust": { "type": "tone", "light": 14, "contrast": 22, "warm": 0, "saturation": 18 }, "area": { "item": "t-3f8a#1", "feather": 60 } } }
```

- 圈外面不动。够不着就是旁边有更抢眼的，回复里提一句「旁边那块可以压一压」，别自己动。
- 旋钮：`contrast`「对比」-10～60，现在 22；`saturation`「浓淡」-10～60，现在 18；`feather`「边多软」0～200，现在 60。`kit.adjust('louder', { contrast, saturation, feather })`。

### 别抢眼

```json
{ "quieter": { "kind": "adjust", "name": "这块别抢眼", "adjust": { "type": "tone", "light": -14, "contrast": -32, "warm": 0, "saturation": -40 }, "area": { "item": "t-3f8a#1", "feather": 60 } } }
```

- 亮着的（灯、反光、白牌子）抢眼是因为亮：`light` 减到 -45。
- 前面刚做过「颜色」的，`saturation` 只写 -15，再多就把刚调的颜色收回去了。过头：糊成一块灰布。
- 旋钮：`light`「明暗」-60～10，现在 -14；`saturation`「浓淡」-80～10，现在 -40；`feather`「边多软」0～200，现在 60。`kit.adjust('quieter', { light, saturation, feather })`。

## 字

### 配一行标题

写什么：先听人的话；没说就照画面上看得见的写，4～8 个字，不编日期、地点、价钱。摆哪儿、多大、什么颜色，从头到尾照 [examples.md](examples.md) 第一件做。

```json
{ "title": { "kind": "text", "name": "标题", "at": [600, 120], "text": { "t": "今天也要晒太阳", "size": 80, "weight": 700, "color": "#ffffff", "align": "center", "line": 1.2 } } }
```

- 颜色照量到的数定：底暗用白的，底亮用 `#1a1a1a`，两头都不够就换地方。
- 压着主角、压着图里原来的字、出了画、离边不到短边的 5%，都要挪。
- 旋钮：`size`「大小」48～110，现在 80；`weight`「粗细」300～900，现在 700。`kit.set('title', { 'text.size': size, 'text.weight': weight })`。最大一档也不能出画；颜色、摆在哪见 tweak-panel.md 例子二。

### 给几个我挑

先照上一段加好 `title`；只要挑、没说要配的，那层带 `"hidden": true`，人挑了才出来。

```json
{ "大字": { "hidden": null, "text.t": "今天也要晒太阳", "text.size": 80, "text.weight": 900 }, "小字": { "hidden": null, "text.t": "午后三点，院子里", "text.size": 44, "text.weight": 400 }, "两行": { "hidden": null, "text.t": "晒太阳\n是正经事", "text.size": 64, "text.weight": 700 } }
```

- 三个的说法、轻重都不一样，才好挑。每个都按它的字数算一遍，不出画、不压主角。

## 字句

只改 `text.t`，别的都不动。改完照样看 `boxes`：出画了、压着东西了，就把 `size` 减到放得下，回复里说一声。日期、地点、名字、价钱一个字都不许改丢。

### 短一点

留下最要紧的那件事，砍到原来的一半上下。原来是「这个周末欢迎大家都来领养小动物」：

```json
{ "title": { "text": { "t": "这个周末来领养" } } }
```

### 活泼一点

像跟熟人说话：用动词，说给「你」听。标点最多一个，不堆感叹号，不用表情符号。长短和原来差不多：

```json
{ "title": { "text": { "t": "这个周末，领一只毛孩子回家吧" } } }
```

### 给几个我挑

```json
{ "短的": { "text.t": "周末领养日" }, "活泼的": { "text.t": "带一只毛孩子回家吧" }, "问一句": { "text.t": "你家缺一只猫吗？" } }
```

- 面板里 `choice` 的 `label` 就写那句话的头几个字。

## 样子

先 `read` 带 `ids` 看这行字现在的 `size`、`weight`、`color`，再量字底下那块：把字藏起来量不方便，就量紧挨着它的上下两条。

### 更显眼

`size` 是现在的 1.25 倍，`weight` 加 200，最多 900。下面是 64 号、500 的：

```json
{ "title": { "text": { "size": 80, "weight": 700 } } }
```

- 居中的字从中间往两头长；放大以后出画、压着主角，就少放一点。底下太花、数不够的（SKILL.md「数字怎么看」），加 `"glow": { "color": "#000000", "blur": 24, "opacity": 0.6, "dx": 0, "dy": 0 }`，深字用白的。
- 旋钮：`size`「大小」48～100，现在 80；`weight`「粗细」300～900，现在 700。`kit.set('title', { 'text.size': size, 'text.weight': weight })`。

### 更安静

`size` 是现在的 0.8 倍，`weight` 减 200，最少 300，再淡一点。下面是 64 号、500 的：

```json
{ "title": { "text": { "size": 51, "weight": 300 }, "opacity": 0.85 } }
```

- 还得看得清：小到不足短边的 3% 就别再小了，只减粗细。
- 旋钮：`size`「大小」36～80，现在 51；`strength`「浓淡」0.4～1，现在 0.85。`kit.merge(kit.set('title', { 'text.size': size }), kit.fade('title', strength))`。

### 和画面更配

颜色从画面里取：`read` 主角身上最亮、或者最有颜色的一点（`area` 写 `[x, y, 1, 1]`）。字要浅的，就把取来的颜色往白里调到七八成；要深的，往黑里调。**调完还得过「数字怎么看」那几条**，过不了就再浅、再深一点。

```json
{ "title": { "text": { "color": "#ffe3bd" } } }
```

- 只换颜色，不换大小、位置。取来的颜色和原来的几乎一样，就说「现在的就很配」，不硬改。

### 给几个我挑

```json
{ "粗大": { "text.size": 86, "text.weight": 900, "text.color": "#ffffff", "opacity": null }, "细巧": { "text.size": 51, "text.weight": 300, "text.color": "#ffffff", "opacity": 0.9 }, "取画面的色": { "text.size": 64, "text.weight": 700, "text.color": "#ffd28a", "opacity": null } }
```

- 大小按现在的 1.35、0.8、1 倍算；颜色照上一段取。每个都要看得清、不出画。

## 位置（字）

先记下两个框：字的（`read` 的 `box`）和主角的（圈法、核对见「突出」）。字的框和主角的框搭上了，才算挡着。

### 躲开主角

1. 主角的上、下、左、右各剩多宽一条，拿掉离边那 5%，哪条放得下字的框就试哪条，先试离现在最近的。
2. **整个框都要落在一片干净的底上**：拿新的框当 `area` 去 `read`，最亮减最暗不过 80，颜色也看得清。
3. 都放不下：把 `size` 减到放得下，不小于原来的六成。还不行，先躲开脸和手上正做的事，回复里说清。

```json
{ "title": { "at": [600, 110] } }
```

- `at` 是第一行字的底线：框的上边在 y，`at` 就是 y + 0.86 × `size`。居中的字，`at` 的 x 是框的正中。
- 原来的颜色在那儿看不清才换深的、浅的，也说一声。

### 和别的字对齐

挑离它最近的那行字对。上下排的对左边（都居中的就对正中），并排的对底线：`align` 写成一样，`at` 的那一个数抄过来，另一个数不动。

```json
{ "title": { "at": [120, 700], "text": { "align": "left" } } }
```

- 对完两行挨得太近，留出小的那行半个字高。图上只有这一行字，就对画面正中，或者对离它最近的那条边留 5%，说一声。
- 别的字一个都不动。

## 位置（小图）

比例不许变：`size` 要改就两个数一起乘。

### 挪到不挡的地方

圈出主角的外框（「突出」），找一块放得下小图、最干净的空地：几处都 `read` 一下，挑最亮减最暗最小的。先试四角和主角对面那一侧；离边至少短边的 4%。

```json
{ "logo": { "at": [930, 60] } }
```

- 哪儿都放不下，就一起缩小，最多缩到六成；再放不下就说，别硬盖。圈在它身上的调色、影子自己跟着走。

### 放角上

人没说哪个角：挑离主角最远、底最干净的那个。离边两头一样，取短边的 4%。

```json
{ "logo": { "at": [964, 804] } }
```

- 右下角的左上点＝`[画布宽 − 边 − 宽, 画布高 − 边 − 高]`。角上已经有东西就换一个角。

## 融进去

小图底是透明的，下面两样的圈都要沿着它的轮廓描，不能用方框，不然连后面的照片一起变。`about` 都写上，它挪了跟着挪。

### 光色跟上底图

量两份 `numbers`：小图占的那块（`area` 写它的框），和它要融进去的四周（往外放一倍，或者整张）。照差多少定四样：四周比它暗，`light`、`contrast` 减；四周红比蓝高得多，`warm` 加；四周比它素，`saturation` 减。**一次走一半多，别走满**：走满了小图就没了自己的颜色。

```json
{ "match": { "kind": "adjust", "name": "小图跟上底图", "adjust": { "type": "tone", "light": -12, "contrast": -20, "warm": 25, "saturation": -40 }, "area": { "type": "polygon", "points": [[930, 60], [1146, 60], [1146, 132], [930, 132]], "feather": 0, "about": [{ "layer": "logo" }] } } }
```

- 放在小图上面、挨着它。人的标、商标的颜色不能动：先说一声，人点头再做。
- 旋钮：`light`「明暗」-50～30，现在 -12；`warm`「冷暖」-50～50，现在 25；`saturation`「浓淡」-80～20，现在 -40。`kit.adjust('match', { light, warm, saturation })`。

### 加点影子

影子也是一层调色，**放在小图的下面**：形状和小图一样，往下挪短边的 5%，往右挪 3%，羽化短边的 5%。`place.ord` 写在它下面那层和小图的中间。

```json
{ "shadow": { "kind": "adjust", "name": "小图的影子", "adjust": { "type": "curves", "rgb": [[0, 0], [255, 75]] }, "opacity": 0.75, "area": { "type": "polygon", "points": [[932, 64], [1148, 64], [1148, 136], [932, 136]], "feather": 4, "about": [{ "layer": "logo" }] }, "place": { "in": null, "ord": "3" } } }
```

- 照片里的光从哪边来，影子就往另一边挪。底本来就黑的看不出影子，说一声。
- 过头：黑得比照片里别的影子还深。
- 旋钮：`strength`「深浅」0～1，现在 0.75；`feather`「多软」0～60，现在 4。`kit.merge(kit.fade('shadow', strength), kit.adjust('shadow', { feather }))`。
