# 给人几颗旋钮

一块面板有几个控件，人拖着看模型变样，点「采纳」才写进去。拖的时候不经过你，全由你事先写好的 `compute` 算。

给：人说「给我几颗旋钮」「我自己试试」「感觉不对」，或批注带 `wants: "panel"`。不给，直接改：说得清数的，「放大一成」「换成黑的」。

超过 2,000 件的模型给不了。人在外面换了模型文件，旧面板就停了（零件编号对不上）：照新的重读，重做一块。

## 挑哪几颗

**一到四颗，只给这一件最管用的。** 手机上三根滑杆正好一屏，第四颗要往下滚。先 `artifact_read` 带 `ids` 看它的 `looks`，再 `artifact_look` 看一眼。用人的话起名：「深浅」「大小」，不写「rough」「scale」。

| 人想调 | 控件 | `compute` 里 |
| --- | --- | --- |
| 深浅、浓淡 | `slider` −30～30，`ends` 写「深、浅」「素、鲜」 | `kit.paint(12, 0, { color: kit.shift(kit.get(12, 'looks.0.color'), { l: inputs.light / 100, s: inputs.rich / 100 }) })` |
| 换个颜色 | `color`，三四个，头一个是现在的 | `kit.paint(12, 0, { color: inputs.color })` |
| 哑还是亮 | `slider` 0～1，步长 0.05，`ends`「亮、哑」 | `kit.paint(12, 'all', { rough: inputs.rough })` |
| 像不像金属 | `slider` 0～1，步长 0.05 | `kit.paint(12, 'all', { metal: inputs.metal })` |
| 大小 | `slider` 0.5～2，步长 0.01 | `kit.scale(12, inputs.size)` |
| 转个方向 | `slider` −180～180，步长 5，`unit`「°」 | `kit.turn(12, 'y', inputs.turn)` |
| 高低、左右、前后 | `slider`，范围照它自己多大定（上下各半个身子） | `kit.move(12, [inputs.x, 0, 0])` |
| 几件离多远 | `slider` 0～现在的两倍 | `kit.gather([12, 15], inputs.gap)` |
| 给几个我挑 | `choice`，头一项「原样」 | `inputs.look === 'now' ? [] : kit.paint(…)` |

- **带花纹的**（`looks` 里有 `pic`）：颜色是乘在花纹上的，本来就是 `#ffffff` 的再调亮没用，调鲜、调素只会发灰，这种只给「深浅」往深里调、或给质感。带 `fixed` 的换不了。
- 已经到头的不给：`rough` 是 1 的没法更哑，是 0 的没法更亮。
- 玻璃、反光的那几件，看图看不准，别拿图说调得好不好。
- 放稳不做成旋钮：照 `under.gap` 直接写一次 `move`。

## 写法

面板是一份 JSON `{ title, controls, presets? }`，加两个函数 `compute`、`start`，各放一个文件（下面的例子头一个函数是 `compute`、第二个是 `start`）。`title` 八个字以内。控件都有 `id`、`kind`、`label`、`value`；`value` 是**现在的样子**，打开面板什么都不变。

| `kind` | 另有 | 取值 |
| --- | --- | --- |
| `slider` | `min` `max` `step` `unit?` `ends?: [左, 右]` | 数 |
| `choice` | `options: [{ value, label, note? }]` | 选中的 `value` |
| `toggle` | | 真假 |
| `color` | `swatches: [{ value, label }]` | `#rrggbb` |
| `stepper` | `min` `max` `step?` | 整数 |

- **带 `start`**：`function (artifact, kit) { … }`，照现在的样子答各控件停在哪。只答量得出现在是多少的：颜色、粗糙、金属答 `kit.get(…)`。深浅、大小、转、挪、间距这些**从现在起再动多少**的别答，`value` 写 1 或 0 就够：答了的话，人采纳完再拨，会从采纳前的样子算，一下跳回去。
- 一个控件管一样，别两个写同一项。只在另一个取某值时有用的写 `"when": { "id": "look", "is": ["gold"] }`。
- `presets` 最多 4 个：`{ "label": "旧铜", "inputs": { "rough": 0.4, "metal": 1 } }`，点一下几颗一起拨过去。
- `compute(inputs, artifact, kit)` 回一组改动，几样直接拼成一个数组就行，**照先后一样接一样做**：先放大再靠拢，靠拢照放大以后的算；左右、上下两颗各写一个 `move`，合起来都算。要同步返回；没有网络、计时器、`console`，不能出现 `import` 这个词。

## `kit`

件用编号叫（`12`、`'parts/12'` 都行，整个模型写 `'model'`），几件写成数组。坐标和 `artifact_read` 的 `extent` 一样：x 左右、y 高、z 前后，单位照文件。上一层转过也不用换算。

| 方法 | 做什么 |
| --- | --- |
| `ids(件?)` | 有哪几件的编号；给了一件只要它直接底下的 |
| `get(件, 项?)` | 现在的样子：`'looks.0.color'` `'looks.0.rough'` `'looks.0.metal'` `'scale'` `'move.1'`；不给项回整份 |
| `box(几件, 改动?)` | 真占的框 `{ min, max, size, center }`，连底下几件；给了改动就量改完的 |
| `gap(几件, { axis })` | 相邻两件现在隔多远（平均），负的是叠着 |
| `paint(几件, 第几种料, { color, rough, metal, plain })` | 改到多少，只写要改的；`'all'` 是这件上换得了的每一种。只管件自己的料，一组要把底下几件写全 |
| `dress(几件, (look) => 改成什么)` | 连底下几件，换得了的每一种料各算一次。`look` 是现在的 `{ color, rough, metal, pic, gray, mapped }`（带花纹、本来就是灰的、另有质感的图），回 `{ color, rough, metal }` 里要改的，不改回 `false` |
| `match(主, 几件)` | 几件都换成主的颜色和质感；料一样多的一对一，带花纹的不碰 |
| `move(几件, [x, y, z])` | 从现在的地方挪多少 |
| `turn(几件, 轴, 度)` | 从现在的样子绕 `'x'` `'y'` `'z'` 再转几度，中心不动 |
| `upright(几件)` | 转歪的绕它自己的正中转回来，和转之前一样；挪过、缩过的不动 |
| `scale(几件, 倍)` | 现在的几倍，底不动；几件当一整块 |
| `gather(几件, 间距?, { axis, keep })` | 相邻两件隔多远，正中不动；`keep` 写哪一件不动，别的从它往两边让（要给间距）；不给间距就两头不动、中间匀开；`axis` 不给就挑摆得更开的那个方向 |
| `align(几件, 轴?, 哪一头?)` | 在这根轴上对齐，不写轴就对成一条线：`'center'`（默认，有没挪过的就照它们的）、`'min'`（y 就是底）、`'max'` |
| `set(件, { 项: 值 })` | 直接写：`'move.1'` `'rotate'` `'scale'` `'paint.0.color'`；`null` 退回原件的样子，转歪的摆正就是 `{ rotate: null }` |
| `shift(颜色, { h, s, l })` | 在这个颜色上加减：`h` 是转几度，`s`、`l` 按 0～1 算，加一成写 0.1 |
| `mix(甲, 乙, t)` `contrast(甲, 乙)` `hsl(颜色)` `hex({ h, s, l })` | 颜色；`h` 0～360，`s`、`l` 0～1 |
| `merge(…)` `after(改动)` | 拼起来；`after` 是改完以后的 `kit`，要照改完的样子读数时用 |
| `clamp` `lerp` | 夹住、取中间 |

连着骨骼单挪不了的会报错，换它上面那一层；颜色和质感照样能调。

## 例子：一只花盆的三颗

```json
{
  "title": "花盆",
  "controls": [
    { "id": "light", "kind": "slider", "label": "深浅", "ends": ["深", "浅"], "min": -30, "max": 30, "step": 1, "value": 0 },
    { "id": "rough", "kind": "slider", "label": "质感", "ends": ["亮", "哑"], "min": 0, "max": 1, "step": 0.05, "value": 0.75 },
    { "id": "size", "kind": "slider", "label": "大小", "unit": "倍", "min": 0.5, "max": 1.5, "step": 0.01, "value": 1 }
  ]
}
```

```js
function (inputs, artifact, kit) {
  return [
    ...kit.paint(12, 0, { color: kit.shift(kit.get(12, 'looks.0.color'), { l: inputs.light / 100 }), rough: inputs.rough }),
    ...kit.scale(12, inputs.size),
  ];
}
```

```js
function (artifact, kit) {
  return { rough: kit.get(12, 'looks.0.rough') };
}
```

## 先自己试一遍，再交

1. 在工作目录里写 `面板.json` 和 `算.js`、`起点.js`（各就一个函数，JSON 里不再写它们）。
2. `artifact_read` 带上 `ids`（面板要动的几件），回答里的 `trial` 是试跑用的那份在哪。人或你又改过模型，就重读一次；放久了会清掉，没了也重读。回答里没有 `trial` 的是没量成（看 `unmeasured`），过一会儿再读；一直没有，就只给颜色和质感，不试跑直接交。
3. 跑：

   ```bash
   node <本技能目录>/scripts/try-proposal.mjs 面板.json <trial 那个路径> --compute 算.js --start 起点.js
   ```

   它把每颗的两端、中间、预设都试一遍。「要改的地方」必须改完；「注意」看情况（说 `start` 没答「再动多少」的那几颗，是对的，不用改）。加 `--inputs '{"size":1.5}'` 看某一组改了什么、改完多大。模型变成什么样脚本看不到：两头会不会过头拿不准，就把范围收窄。
4. 交：`artifact_propose`，`proposalFile`、`computeFile`、`startFile` 填这三个文件。回一条批注的给 `thread`（条目编号，等于报了「已处理」，不用再 `reply`）；没有批注的给 `at`：那一件的整行地址。要动的件不在，交的时候就退回来。交完三个文件可以删。

交了以后：同一件事接着在同一个 `thread` 上给，新的换掉旧的。人采纳了，你下次读写的回答里带 `adoptNotice`；算不出来的带 `troubleNotice`，照报错改好再交一次。
