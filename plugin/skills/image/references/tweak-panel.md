# 给人几颗旋钮

一块面板有几个控件，人拖着看图变样，点「采纳」才写进去。拖的时候不经过你，全由你事先写好的 `compute` 算。

给：人说「给我几颗旋钮」「我自己试试」「感觉不对」，或批注带 `wants: "panel"`。不给，直接改：说得清数的，「亮 20」「标题改白的」。

## 先有层，再给旋钮

面板**只调已有的层**，不能新加、不能换图；裁剪除外，没裁过也能直接给，写法见 [crop.md](crop.md)「给人旋钮」。照片上还没有要调的那一层，就先用 `artifact_write` 加一层全是 0 的。画面一点不变，人说只要旋钮时也照加：

```json
{ "file": "照片/小猫.jpg", "writes": [
  { "op": "set", "path": "layers/tone", "data": { "kind": "adjust", "name": "照片调色", "adjust": { "type": "tone", "light": 0, "contrast": 0, "warm": 0, "saturation": 0 } } }
] }
```

图上已经有字，这层要写 `place` 放到字的下面（写法见 [layers.md](layers.md)「先后」），不然字的颜色也跟着变。

## 挑哪几颗

**两到四颗，只给这张图最管用的。** 手机上三根滑杆正好一屏，第四颗要往下滚。先看图、量数：发灰的给「对比」，整张暗的给「明暗」，只有暗处看不清的给「暗处」，偏黄的给「冷暖」；已经合适的不给。用人的话起名：「明暗」「标题大小」，不写「light」「gamma」。

| 人想调 | 控件 | `compute` 里 |
| --- | --- | --- |
| 明暗、对比、冷暖、浓淡 | `slider` −40～40，`ends` 写「暗、亮」「冷、暖」 | `kit.adjust('tone', { light: inputs.light })` |
| 暗处、亮处、鲜艳度 | `slider`；暗处 0～100，亮处 −100～0，鲜艳度 −40～80 | `kit.adjust('tone', { shadows: inputs.dark })`，另两样是 `highlights` `vibrance` |
| 一种颜色（天多蓝、叶子多绿） | `slider` −50～50，一颗只管一种颜色的一个数；天是两种一起拨 | `kit.adjust('tone', { cyans: { saturation: inputs.sky }, blues: { saturation: inputs.sky } })` |
| 圈的那块调多重、边多软 | `slider`；羽化 0～200 | `kit.adjust('face', { light: inputs.face, feather: inputs.soft })` |
| 字的大小、粗细 | `slider` 从现在的一半起，最大一档也不能出画（试跑会报）；粗细 100～900，步长 100 | `kit.set('title', { 'text.size': inputs.size })` |
| 字的颜色 | `color`，三四个从图里取的，头一个是现在的 | `kit.recolor('title', inputs.color)` |
| 摆在哪 | `choice`：「顶上」「正中」「底下」，头一项「原样」 | `kit.align('title', 'top', { to: 'canvas', margin: 60 })` |
| 歪正 | `slider` −10～10，步长 0.5，照 crop.md 先写过 `box` | `kit.frame({ box: kit.tilted(inputs.tilt) })` |
| 淡一点 | `slider` 0～1，步长 0.05 | `kit.fade('logo', inputs.strength)` |

## 写法

面板是一份 JSON `{ title, controls, presets? }`，加两个函数 `compute`、`start`，各放一个文件（下面两个例子都是头一个函数是 `compute`、第二个是 `start`）。`title` 八个字以内。控件都有 `id`、`kind`、`label`、`value`；`value` 是**现在的样子**，打开面板什么都不变。

| `kind` | 另有 | 取值 |
| --- | --- | --- |
| `slider` | `min` `max` `step` `unit?` `ends?: [左, 右]` | 数 |
| `choice` | `options: [{ value, label, note? }]` | 选中的 `value` |
| `toggle` | | 真假 |
| `color` | `swatches: [{ value, label }]` | `#rrggbb` |
| `stepper` | `min` `max` `step?` | 整数 |
| `text` | `maxLength` | 字符串 |

- **带 `start`**：`function (artifact, kit) { … }`，照现在的层答各控件停在哪。人后来手改过，旋钮跟着走，不会把手改的拉回去。暗处、亮处、鲜艳度、一种颜色没动过就没有这一项，答的时候补 0：`kit.get('tone', 'adjust.blues.saturation') ?? 0`。
- 一个控件管一处，别两个写同一项。只在另一个取某值时有用的写 `"when": { "id": "place", "is": ["top"] }`。
- `presets` 最多 4 个：`{ "label": "傍晚", "inputs": { "warm": 30, "light": -10 } }`，点一下几颗一起拨过去。
- `compute(inputs, artifact, kit)` 回一组改动，直接拼成一个数组就行，同一层会自己合成一条。要同步返回；没有网络、计时器、`console`，不能出现 `import` 这个词。

## `kit`

层用编号叫；坐标是原图的画布像素，裁过、转过也一样，只有 `align`、`spread` 说的边和方向照眼前的样子。改东西的回一组改动，和现在一样的不写。

| 方法 | 做什么 |
| --- | --- |
| `get(层, 项)` `set(层, { 项: 值 })` | 读、改一项：`'text.size'`、`'adjust.light'`、`'at'`、`'opacity'`、`'area.feather'`、`'area.invert'`、`'glow.blur'`；`null` 去掉 |
| `ids(种类…)` `spots(层)` | 有哪些层，从下到上；圈着这层的调色 |
| `box(层)` `bounds(几层)` | 占的框 `{ x, y, w, h }` |
| `adjust(层, { light, contrast, warm, saturation, shadows, highlights, vibrance, blues: { … }, feather, invert })` | 拨调色层，超范围的夹进来；一种颜色只写要拨的数；`invert` 是真假，圈里圈外换过来；别的种类用它自己的几项 |
| `recolor(层, 颜色, { glow })` `fade(层, 0～1)` `show(层, 真假)` | 字色、不透明度、藏起来 |
| `moveBy(几层, dx, dy)` | 一起挪 |
| `align(几层, 边, { to, margin, together })` | 边：`left` `hcenter` `right` `top` `vcenter` `bottom`；`to`：`'canvas'` 或另一层；`together: true` 当一整块 |
| `spread(几层, { axis, gap })` | 隔开 |
| `frame()` `frame({ box, pose, … })` | 读、改裁剪；写了的那几项整个换，`null` 去掉 |
| `tilted(度)` `inside(框)` | 现在的框摆到几度（四边加过边的不收）、框收到不露空，回一个框，给 `frame` 用 |
| `shift(颜色, { h, s, l })` `mix(甲, 乙, t)` `contrast(甲, 乙)` `hsl` `hex` | 颜色 |
| `merge(…)` `after(改动)` | 拼起来；`after` 是改完以后的 `kit`，先改大小再对齐时用 |
| `clamp` `lerp` | 夹住、取中间 |

圈在字上的调色，字换了内容、颜色或光晕就停用了：别给这样的字配换色的旋钮。圈本身面板换不了，只能拨软硬和里外。

## 例子一：照片的三颗

```json
{
  "title": "照片调色",
  "controls": [
    { "id": "light", "kind": "slider", "label": "明暗", "ends": ["暗", "亮"], "min": -40, "max": 40, "step": 1, "value": 0 },
    { "id": "contrast", "kind": "slider", "label": "对比", "ends": ["柔", "硬"], "min": -40, "max": 40, "step": 1, "value": 0 },
    { "id": "warm", "kind": "slider", "label": "冷暖", "ends": ["冷", "暖"], "min": -40, "max": 40, "step": 1, "value": 0 }
  ],
  "presets": [
    { "label": "原样", "inputs": { "light": 0, "contrast": 0, "warm": 0 } },
    { "label": "傍晚", "inputs": { "light": -8, "contrast": 12, "warm": 30 } }
  ]
}
```

```js
function (inputs, artifact, kit) {
  return kit.adjust('tone', { light: inputs.light, contrast: inputs.contrast, warm: inputs.warm });
}
```

```js
function (artifact, kit) {
  const { light, contrast, warm } = kit.get('tone', 'adjust');
  return { light, contrast, warm };
}
```

## 例子二：标题的三颗

```json
{
  "title": "标题样式",
  "controls": [
    { "id": "size", "kind": "slider", "label": "大小", "min": 72, "max": 180, "step": 2, "value": 144 },
    { "id": "color", "kind": "color", "label": "颜色", "swatches": [{ "value": "#ffffff", "label": "白" }, { "value": "#ffe9c9", "label": "暖白" }, { "value": "#f2b84b", "label": "琥珀" }], "value": "#ffffff" },
    { "id": "place", "kind": "choice", "label": "摆在哪", "options": [{ "value": "now", "label": "原样" }, { "value": "top", "label": "顶上" }, { "value": "bottom", "label": "底下" }], "value": "now" }
  ]
}
```

```js
function (inputs, artifact, kit) {
  const styled = kit.merge(kit.set('title', { 'text.size': inputs.size }), kit.recolor('title', inputs.color));
  if (inputs.place === 'now') return styled;
  // 先改大小，再照改完的样子对齐
  return kit.merge(styled, kit.after(styled).align('title', inputs.place, { to: 'canvas', margin: 60 }));
}
```

```js
function (artifact, kit) {
  return { size: kit.get('title', 'text.size'), color: kit.get('title', 'text.color'), place: 'now' };
}
```

## 先自己试一遍，再交

1. 在工作目录里写 `面板.json` 和 `算.js`、`起点.js`（各就一个函数，JSON 里不再写它们）。
2. 把 `artifact_read`（`ids` 带上 `canvas` 和面板要动的每一层；裁过的、要动裁剪的，再带 `frame`）的回答存成 `图层.json`：只存 `{` 到 `}` 那一段 JSON，后面「记录：…」那行不要。
3. 跑：

   ```bash
   node <本技能目录>/scripts/try-proposal.mjs 面板.json 图层.json --compute 算.js --start 起点.js
   ```

   它把每颗的两端、中间、预设都试一遍。「要改的地方」必须改完；「注意」看情况。看某一组改了什么，加 `--inputs '{"warm":30}'`。图变成什么样脚本看不到：两头会不会过头拿不准，就把范围收窄。
4. 交：`artifact_propose`，`proposalFile`、`computeFile`、`startFile` 填这三个文件。回一条批注的给 `thread`（条目编号，等于报了「已处理」，不用再 `reply`）；没有批注的给 `at`：要调的那一层的编号。要动的层不在，交的时候就退回来，说是哪一层。`say` 一句话，调过色的把前后两次量到的数写在里面。交完三个文件可以删。

交了以后：同一件事接着在同一个 `thread` 上给，新的换掉旧的。人采纳了，你下次读写的回答里带 `adoptNotice`；算不出来的带 `troubleNotice`，照报错改好再交一次。
