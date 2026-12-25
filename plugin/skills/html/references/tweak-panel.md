# 可调的方案面板（网页）

给人几个控件，人拖着看页面变样，满意了点「采纳」才写进文件。拖动时不经过你，效果全由你事先写好的 `compute` 算。写好之后交给人。

给：人说「太挤了」「能不能活泼一点」「换个色看看」「我想自己调」这类说不准改到什么程度的话。
不给，直接改文件：要求说得清楚（「标题改成 32px」「删掉这张卡片」）、改错别字、补内容、改结构。

## 写法

方案是 `{ title, controls, compute, presets? }`，分两个文件写：`方案.json` 放 `title`、`controls`、`presets`，**不写 `compute`**；`函数.js` 里只放 `compute` 那一个函数。交：`coda-artifacts_artifact_propose({ file, thread, say, proposalFile: "方案.json", computeFile: "函数.js" })`。不用文件的话四项平铺着给，`compute` 是函数源码的字符串。

- `file` 是网页。三个路径都从会话工作目录算起，方案的两个文件要在里面。`thread`（回在那条批注上，填条目编号）和 `at`（新开一条批注：页面里恰好出现一次的一小段原文）给一个。
- 带 `thread` 时 `say` 就是回给那条批注的话，交完不用再 `reply`。只一句，不重复面板上写着的。
- 控件 1 到 3 个为宜（最多 8），用人的话起名（「松紧」「主色」）；`value` 是**现在的样子**，打开面板什么都不变。
- `title` 八个字以内。同一件事接着在原来那条批注上给，新的换掉旧的。
- 预设 `{ label, inputs }` 最多 4 个，`inputs` 只写要动的控件。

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

「活泼」「专业」「高级」这类说不清的要求靠几样一起动：能连续变的（松紧、鲜艳、圆角、字号）并成一根滑块；要换说法、换版式的给几档 `choice`；开关只给有没有两种样子的东西。

## 先看页面里有什么

`compute` 按选择器、变量名、颜色改，名字要照页面里的写。大页面别整份读，列出来看：

```bash
node -e 'const fs=require("fs");import(require("path").join(fs.realpathSync(process.argv[1]),"../../lib/proposal/kits/html.mjs")).then(({htmlKit})=>{const kit=htmlKit({docs:{"text/body":{text:fs.readFileSync(process.argv[2],"utf8")}}});console.log(JSON.stringify({vars:kit.vars(),rules:kit.rules()}))})' <本技能目录> 页面.html
```

能调的只有 `<style>` 和 `style="…"` 里写着的。外链 `.css` 里的值、脚本里拼的样式、SVG 的 `fill="…"` 属性调不了。

## `compute(inputs, artifact, kit)`

- 回答一组改动，用 `kit` 拼出来；`artifact.docs['text/body'].text` 是现在的全文，只读。
- 要同步返回；没有网络、页面、存储。限额：源码 48 KB、整个方案 64 KB、每次 250 毫秒。
- 源码里不能出现 `import` 这个词（注释里也不行）；没有 `console`、计时器，也没有「现在」。
- **控件停在打开时的 `value` 时什么都别写**。倍数 1、原样的颜色函数本来就不写；`set`、`wording`、目标色要自己判断（人采纳过之后，写死的旧值会把它改回去）。
- 别自己拼整份文字（`{ op: 'update', … }`）。

## `kit`

改的方法回答一组改动（和现状一样的不出），别的字节一个不动。`选择器` 要和页面里写的整个一致（`.a, .b` 不能只写 `.a`），套着写的给数组 `['.card', '& h3']`。

| 方法 | 做什么 |
| --- | --- |
| `vars()` `rules(选择器?)` `text()` | 变量（名字、值、在哪、用了几处）；规则和声明；全文 |
| `set(选择器, 属性, 值, { at?, create? })` | 设一条声明。有就改赢着的那处，没有就在规则末尾补。默认只认不带 `@media` 的规则；`create: true` 才添新规则 |
| `scale(属性们, 倍数, 范围?)` | 带单位的长度、时间乘倍数。`0`、百分比、无单位的数、`auto` 不动；圆角 99 以上算「满」不缩。`padding` 连 `padding-left`，`font-size` 连 `font` 里的字号 |
| `leading(倍数, 范围?)` | 行距超出 1 倍的部分乘倍数（`1.6` 乘 1.5 得 `1.9`）；带单位的整个乘 |
| `recolor(函数或目标色, { in?, at?, from?, grays? })` | 整体换色。函数拿 `{ h, s, l, a, hex, prop }`，回答 `{ h, s, l }`、颜色字串或 `null`；目标色只换色相，`from` 限在同一色系。灰、黑、白、透明默认不动 |
| `contrast(选择器)` `contrast(字色, 底色)` | 对比度；规则自己没同时写字色和纯色底时回答 `null` |
| `legible(选择器, 下限)` `readable(字色, 底色, 下限)` | 不到下限（默认 4.5）就调字的深浅：前者回答改动，后者回答颜色 |
| `replace(原文, 新话)` | 换正文里的字：恰好出现一次，不跨标签 |
| `wording(几组写法, 哪一种, { skip })` | 成组换说法，现在是哪种认哪种 |
| `merge(改动, …)` | 几组拼成一组 |
| `after(改动)` | 改完之后的 `kit`，它交出的改动带着前面的 |
| `ladder(步子, t)` `clamp(数, 下, 上)` | n 步时做前 round(t×n) 步；夹数 |

- 范围：选择器，或几个（数组），或 `{ in, at, vars }`。`at` 是 `'@media (max-width: 600px)'` 这样的整句。不给就是全页，含 `style="…"`。
- `scale`、`leading` 碰到 `var(--gap)`：默认改变量定义处（用它的地方一起变）；给了范围而定义在范围外，只在用的地方套 `calc()`。`vars: 'define'` 一律改定义，`vars: 'use'` 一律改用处。`recolor` 带范围时不顺着变量走，要走给 `vars: 'define'`。
- 几组改动碰到同一处会报错（整值 `set` 和缩放、两个倍数缩同一个变量）：先后有讲究就用 `after`。
- 深色模式常另写一份变量：`set` 只改默认那份，另一份用 `{ at: '@media (prefers-color-scheme: dark)' }`。

## 例子一：松紧

一个落地页。批注是「这页太挤了，松一点」。

```json
{
  "title": "页面松紧",
  "controls": [
    {"id": "air", "kind": "slider", "label": "松紧", "ends": ["紧凑", "疏朗"], "min": 0.7, "max": 1.6, "step": 0.05, "value": 1}
  ],
  "presets": [{"label": "紧凑", "inputs": {"air": 0.8}}, {"label": "疏朗", "inputs": {"air": 1.35}}]
}
```

```js
function (inputs, artifact, kit) {
  return kit.merge(
    kit.scale(['padding', 'margin', 'gap'], inputs.air),
    kit.leading(1 + (inputs.air - 1) * 0.6), // 行距跟着动，动得少一点
  );
}
```

## 例子二：活泼一点

同一页。「能不能活泼一点」：颜色、圆角、标题字号并成一根滑块，说法给三档，按钮形状给开关。

```json
{
  "title": "活泼一点",
  "controls": [
    {"id": "mood", "kind": "slider", "label": "活泼", "ends": ["现在", "很活泼"], "min": 0, "max": 1, "step": 0.05, "value": 0},
    {"id": "voice", "kind": "choice", "label": "说法", "value": "now", "options": [{"value": "now", "label": "现在的"}, {"value": "casual", "label": "口语"}, {"value": "playful", "label": "俏皮"}]},
    {"id": "pill", "kind": "toggle", "label": "胶囊按钮", "value": false}
  ]
}
```

```js
function (inputs, artifact, kit) {
  const m = inputs.mood;
  const look = kit.merge(
    // 更鲜艳、亮一点，色相不动。m 是 0 时算出来和原来一样，什么都不写。
    kit.recolor((c) => ({ h: c.h, s: c.s + (1 - c.s) * m, l: c.l + 0.06 * m })),
    kit.scale(['border-radius'], 1 + 1.5 * m),
    kit.scale(['font-size'], 1 + 0.2 * m, { in: ['h1', 'h2'] }),
    inputs.voice === 'now' ? [] : kit.wording([ // 语气算不出来，几档的话预先写好
      { now: '三分钟装好', casual: '三分钟就能装好', playful: '泡杯茶的工夫就装好啦' },
      { now: '下载之后按提示操作即可。', casual: '下载完跟着提示点就行。', playful: '下载，然后一路点「好」。' },
    ], inputs.voice),
  );
  // 胶囊要盖过上面缩出来的圆角：接在改完的样子上设。
  return inputs.pill ? kit.after(look).set('.btn', 'border-radius', '999px') : look;
}
```

## 例子三：换主色

同一页。「主色换绿，圆角大点，卡片字调大」。色块第一个是现在的颜色（`asIs`）。

```json
{
  "title": "主色和圆角",
  "controls": [
    {"id": "accent", "kind": "color", "label": "主色", "value": "#3b6cf6", "swatches": [{"value": "#3b6cf6", "label": "原样", "asIs": true}, {"value": "#1f9d6b", "label": "绿"}, {"value": "#f2b705", "label": "黄"}]},
    {"id": "radius", "kind": "slider", "label": "圆角", "min": 0, "max": 24, "step": 1, "unit": "px", "value": 8},
    {"id": "size", "kind": "slider", "label": "卡片字号", "min": 13, "max": 20, "step": 0.5, "unit": "px", "value": 15}
  ]
}
```

```js
function (inputs, artifact, kit) {
  const kept = inputs.accent === '#3b6cf6';
  const changes = kit.merge(
    // from 一给，和它同一色系的浅底、阴影跟着换；只想动变量就写 kit.set(':root', '--accent', …)。
    kept ? [] : kit.recolor(inputs.accent, { from: '#3b6cf6' }),
    inputs.radius === 8 ? [] : kit.set(':root', '--radius', inputs.radius + 'px'),
    inputs.size === 15 ? [] : kit.set('.card', 'font-size', inputs.size + 'px'),
  );
  // 换成浅的主色后，按钮上的白字看不清：压到对比度不低于 4.5。
  return kept ? changes : kit.after(changes).legible('.btn');
}
```
