# 可调的方案面板

给人几个控件，人拖着看效果，满意了点「采纳」才写进白板。拖动时不经过你，效果全由你事先写好的 `compute` 算。写好、试过之后用 `propose` 交给人；附的 `say` 只一句，不重复面板上写着的（长了挤掉控件）。

给：人说「给我看看」「我想自己调」「感觉不对」「太挤了／太死板了」这类说不准数值的话，或有几种合理做法要人挑。
不给，直接改：要求说得清楚（「间距改成 32」「标题改蓝色」）、改错别字、补内容。

## 写法

`{ title, controls, compute?, start?, presets? }`。控件 1 到 3 个为宜（最多 8）；预设 `{ label, inputs }` 最多 4 个。

- 用人的话起名：「松紧」「主次」，不是「gap 系数」。`title` 八个字以内（几块面板的名字排成一行）。同一件事接着在原来那条批注上给，新的换掉旧的；另一件事才另开。
- `value` 是**现在的样子**：打开面板什么都不变。量不出现状的（目标版式、整体风格），用 `kit.toward` 做成 0 起步的滑块，或给 `choice` 一项「原样」。
- **控件管的是量得出来的东西（间距、字号、颜色）就带 `start`**，让它跟着现在的内容停：`function (artifact, kit) { return { gap: kit.box('c2').x - kit.box('c1').x - kit.box('c1').w, tint: kit.element('c1').color }; }`，量不出的不写。打开时和内容每换一版都问。只拨几个时，界面只让跟着拨过的变的地方生效（按字段、文字按行、元素先后两两认），认不准归谁的保持现状。抽象的（热闹程度）不带，用 `kit.toward`。
- 带了 `start`，`compute` 照取值写，别拿「等于 `value`」当不改（人手改过后控件停的不是 `value`）；照 `start` 的答案算应当什么都不改。函数单独放一个 `.js`：试跑加 `--start`，交时填 `startFile`。

| `kind` | 字段（另有 `id`、`label`、`when?`） | 取值 |
| --- | --- | --- |
| `slider` | `min` `max` `step` `unit?` `ends?: [左, 右]` `value` | 数 |
| `pad` | `x` `y`（各 `{ "ends": [左, 右] }`）、`value: { x, y }`，都是 0 到 1 | `{ x, y }` |
| `choice` | `options: [{ value, label, note?, writes? }]` `look?: "cards"` `value` | 选中的 `value` |
| `toggle` | `value` | 真假 |
| `stepper` | `min` `max` `step?` `value` | 整数 |
| `color` | `swatches: [{ value, label, asIs? }]` `value` | 选中的 `value` |
| `text` | `maxLength` `placeholder?` `value` | 字符串 |
| `seed` | `value` | 整数，每按「换一版」加一 |

- 有名字的几档（语气、风格）用 `choice`，每一档的文字预先写好；滑块给不了每一档起名。`options` 里的 `writes` 只在不写 `compute` 时用（整块面板就一个 `choice`，每项自带改动）。
- `"when": { "id": "kind", "is": ["a", "b"] }`：另一个 `choice` 或 `toggle` 是这些值时这个控件才有用，否则置灰（取值照样传给 `compute`）。要看的另一个控件是滑块或步进器时用 `above`：`"when": { "id": "amount", "above": 0 }` 是它的值大于 0 才有用。`is`、`above` 给一个。
- **两个控件别抢同一处**：都写同一处、后写的盖掉先写的，人拨先写的那个就没反应（试跑脚本会报）。照先后挑头一个说得通的：一个管整体、一个管细处（「密度」和「间距」），管整体的写成 `presets`，点一下把细处的控件拨过去，`compute` 只看细处的；一个只在另一个取某些值时有用，写 `when`；本来是一件事，合成一个控件。两个都算数的（间距乘上整体缩放）不算抢。
- 颜色现状不止一种时，给一项 `{ "value": "keep", "label": "原样", "asIs": true }`，`compute` 里见到 `keep` 就不改色。
- 只在几组现成改动里挑一个时可以不写 `compute`：一个 `choice`，每项带 `writes`（原样那项写 `[]`）。坐标是写死的，人改过内容就可能压住，能用 `compute` 就用。

## `compute(inputs, artifact, kit)`

- 回答一组改动，同写工具（`set`、`update`、`delete`，不带 `ifMatch`），可以删元素、加新元素、改 `board/meta` 的 `order`；里面的 `title`（白板标题）改不了，采纳后撤销退不回来。
- `artifact.docs`：路径 → 文档，只读；`artifact.boxes`：元素编号 → 量出来的 `{ x, y, w, h }`（便签、文字的高度随字数长）。
- **顺序按位置算，不按固定编号**。人在预览里拖过东西才有 `artifact.arranged = { before, after }`（编号 → 框，拖前、放下后**画着**的位置）：按 `artifact.arranged?.after[id] ?? kit.box(id)` 排，整排的左上角用 `before`。
- 要同步返回；没有网络、页面、存储。限额：源码 48 KB、整个方案 64 KB、200 条改动。每次算在 250 毫秒以内才跟手，5 秒没算完会被停掉。源码里不能出现 `import` 这个词（注释里也不行）；没有 `console`、计时器，也没有「现在」：`new Date()`、`Date.now()` 会报错，给定日期（`new Date('2027-03-18')`）照常能算。
- 没带 `start` 时，人没动过的控件什么都别写。`text` 控件和打开时的 `value` 比，一样就跳过：`inputs.title === '原标题' ? [] : kit.texts({ t1: inputs.title })`。不然人后来改过的标题，调别的控件时会被旧字盖回去。
- 元素的取值（文字 `size`、`textAlign`、`turn`、`tilt`、颜色）见 SKILL.md「常用元素的模板」。

## `kit`

改东西的方法回答一组改动（和现状一样的不出），读的方法回答值。`ids` 是编号数组，里面再套数组表示当一整块（同一级）。

| 方法 | 说明 |
| --- | --- |
| `element(id)` `ids(类型?)` `box(id)` `bounds(ids)` `members(分区)` | 读。`ids` 也收判断函数：`kit.ids((e) => e.type === 'note' && !e.locked)`。分区的标题画在框的上面，也占地方，`box`、`bounds` 不算它 |
| `row(ids, { gap, x, y, align })` | 排成行；`align`：`top`（默认）`center` `bottom` `keep`（上下不动） |
| `column(ids, { gap, x, y, align })` | 排成列；`align`：`left`（默认）`center` `right` `keep` |
| `grid(ids, { columns, gap, gapX, gapY, x, y, align })` | `align`：`left` `center` `right`；`x`、`y` 默认是现在的左上角 |
| `spread(ids, { axis })` `align(ids, 边)` | 等距（`axis`：`x` `y`）；对齐 `left` `hcenter` `right` `top` `vcenter` `bottom` |
| `along(ids, 曲线, { gap, turn, anchor })` | 沿曲线按顺序摆。曲线是 `t（0 到 1）=> ({ x, y })`（y 向下），只管形状；大小自动定到两两不压、间距 ≥ `gap`。`turn` 0 正着、1 顺着线（不会倒着）。`anchor`：`center`（默认，中心不动）`top-left`（只往右下长） |
| `circle()` `arch(高=0.3)` `wave(高=0.15, 起伏数=1)` | 现成曲线；高是占宽度的几成 |
| `toward(改动, t)` | 从现在的样子往改动后走 t 成：0 一点不变，1 全到位；颜色、文字、增删过半才换 |
| `makeRoom(改动, { gap })` | 回答改动加上「把下面、右边的内容推开」，装不下的分区撑开。只撑不缩 |
| `refit(分区, 改动)` | 回答分区跟着里面内容收放的改动，四边留白不变；要和原改动 `merge` |
| `overlaps(ids?, 改动?)` | 哪几对压住了 `[{ a, b, depth }]`，算上倾斜；本来在分区里的、垫在下面明显更大的形状或图片不算 |
| `scalePositions(ids, 倍数)` `moveTo({ id: { x, y } })` `moveBy(ids, dx, dy)` | 挪动 |
| `resize(ids, 倍数或 { w, h })` | 原地缩放 |
| `emphasize(从主到次的 ids, 0到1, { first: 1.4, last: 0.85 })` | 拉满时最主要的 `first` 倍、最次要的 `last` 倍。原地缩放，会压到邻居 |
| `recolor(ids, 颜色)` `texts({ id: 文字 })` `set(id, 补丁)` | 改色（或 `#rrggbb`）、换字（箭头换标签）、改字段（`null` 删） |
| `jitter(ids, { amount, seed, shift, turn })` | 随手感：`amount` 0 到 1；为 1 时每向最多偏 `shift` px（默认 10）、转 `turn` 度（默认 4） |
| `random(seed)` `lerp(a, b, t)` `clamp(v, min, max)` `pick(t, 列表)` | `random` 回答一个出 0 到 1 的函数；`pick` 的 `t` 是 0 到 1 |
| `merge(…)` `after(改动)` | 拼改动；`after(改动)` 是改完之后的 `kit`（先改大小再排布时用，大小已收进白板允许的范围） |

挪分区时里面的元素、贴纸跟着走；箭头两端跟着元素，不用写。换了排列方向，钉死的边要放开：`kit.set(箭头, { fromSide: null, toSide: null })`。

## 抽象的感觉怎么换成改动

| 人说的 | 动什么 |
| --- | --- |
| 紧凑 ↔ 疏朗 | `row`、`grid`、`along` 的 `gap`，分区跟着 `refit` |
| 规整 ↔ 随意 | `jitter` 的 `amount`；`shift` 小于间距的一半，免得撞上 |
| 主次、突出重点 | `emphasize`，或重点上色、其余 `white`（形状上画出来是浅灰，标签别写「变白」） |
| 语气、风格 | 算不出来：`choice` 几档，文字预先写好，现在的原文那档什么都不改 |

常见错误：用绝对坐标摆（从 `kit.bounds(ids)` 现在的位置起算）；区域变大没管下面的内容（用 `makeRoom`）；按数值拉开不封顶（挨得太近的往下错一行，并限制最大范围）。

## 照抄的写法

```js
// 任何目标版式 → 默认等于现状的滑块（板子本来不整齐也行）
return kit.toward(kit.makeRoom(kit.grid(notes, { columns: 4, gap: 48 })), inputs.tidy);

// 挑一种形状。先让分区贴合，再推开下面的内容
if (inputs.shape === 'now') return [];
const curve = { circle: kit.circle(), arch: kit.arch(0.35), wave: kit.wave(0.15, 1.5) }[inputs.shape];
const placed = kit.along(notes, curve, { gap: inputs.gap, turn: inputs.bend, anchor: 'top-left' });
return kit.makeRoom(kit.merge(placed, kit.refit('s1', placed)));

// 主线放大、旁支缩小，一组算一级
return kit.emphasize([mainIds, sideIds], inputs.big, { first: 1.25, last: 0.9 });

// 给标题垫一块底牌：新元素默认画在最上面，要把它排到前面
const t = kit.box('t1');
return [
  { op: 'set', path: 'elements/bg', data: { type: 'shape', kind: 'rounded', x: t.x - 16, y: t.y - 12, w: t.w + 32, h: t.h + 24, color: 'yellow', text: '' } },
  { op: 'update', path: 'board/meta', patch: { order: ['bg', ...artifact.docs['board/meta'].order] } },
];
```

## 先自己试一遍

在会话工作目录里跑，脚本写本技能目录下的全路径。`compute` 可以单独写在 `.js` 文件里（就一个函数），不用塞进 JSON。交给人时不用抄内容：`propose` 的 `proposalFile`、`computeFile` 直接填这两个文件（要在会话工作目录里，路径和试跑时一样写）。

```bash
node <本技能目录>/scripts/try-proposal.mjs 方案.json 白板.board.json --compute 函数.js
node <本技能目录>/scripts/try-proposal.mjs 方案.json 白板.board.json --inputs '{"gap":120}'   # 看某一组逐字段改了什么
```

不带 `--inputs` 会把默认值、每个控件的两端和中间、组合、预设都试一遍。「要改的地方」退出码非 0：默认取值就有改动、新出现的重叠和出分区、会被格式丢掉的字段、预设写错、控件怎么调都没效果、人改过的字被写回旧的。故意压的（贴角的装饰）看清楚就行。「注意」退出码 0：缺 `when` 要改（抄它给的）；摊得太开、手机上放不下看情况，大小是估的，只超出一点、又是人要的可以不改。画面长什么样脚本看不到。

## 例子一：一个滑块

```json
{
  "title": "时间线的卡片间距",
  "controls": [
    {"id": "gap", "kind": "slider", "label": "间距", "min": 16, "max": 120, "step": 4, "unit": "px", "value": 48}
  ],
  "presets": [
    {"label": "紧凑", "inputs": {"gap": 24}},
    {"label": "疏朗", "inputs": {"gap": 88}}
  ],
  "compute": "（下面这个函数的源码，作为一个字符串）"
}
```

```js
function (inputs, artifact, kit) {
  const cards = ['c1', 'c2', 'c3', 'c4'];
  const moves = kit.row(cards, { gap: inputs.gap, align: 'keep' });
  return kit.merge(moves, kit.refit('s1', moves)); // 分区跟着变宽变窄
}
```

## 例子二：抽象的版面和主次

四张便签现在排成一行、间距 24。一个二维控件管松紧和随意，一个滑块管主次，背后同时动位置、大小、倾斜。

```json
{
  "title": "风险便签版面",
  "controls": [
    {"id": "feel", "kind": "pad", "label": "版面", "x": {"ends": ["紧凑", "疏朗"]}, "y": {"ends": ["规整", "随意"]}, "value": {"x": 0.5, "y": 0}},
    {"id": "rank", "kind": "slider", "label": "主次", "ends": ["一视同仁", "突出第一个"], "min": 0, "max": 1, "step": 0.05, "value": 0}
  ],
  "presets": [
    {"label": "现在这样", "inputs": {"feel": {"x": 0.5, "y": 0}, "rank": 0}},
    {"label": "像便签墙", "inputs": {"feel": {"x": 0.6, "y": 0.7}, "rank": 0.3}}
  ],
  "compute": "（下面这个函数的源码，作为一个字符串）"
}
```

```js
function (inputs, artifact, kit) {
  const notes = ['n1', 'n2', 'n3', 'n4']; // 从最要紧的排起
  const gap = kit.lerp(8, 40, inputs.feel.x); // 0.5 正好是现在的 24
  const area = kit.bounds(notes);
  const sized = kit.emphasize(notes, inputs.rank);
  const placed = kit.after(sized).row(notes, { gap, x: area.x, y: area.y, align: 'center' });
  const tidy = kit.merge(sized, placed);
  // 偏移和倾斜跟着间距走，挤的时候收着点，免得撞上。
  const loose = kit.after(tidy).jitter(notes, { amount: inputs.feel.y, seed: 7, shift: gap / 4, turn: gap / 10 });
  return kit.merge(tidy, loose, kit.refit('s2', tidy));
}
```
