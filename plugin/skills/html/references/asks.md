# 人点着词说的，怎么做

人在「请助手做」里点了词，批注的 `pluginNote` 会写是哪几样、在这里的哪一节。**只读开头和那几节。** 只要旋钮的（批注带 `wants: "panel"`）读开头和最后一节「人想自己调」。工具名省掉前缀 `coda-artifacts_`。

## 每一节都照这几步

1. **读**：`artifact_threads` 看说着哪一处，`text_read` 读全整份。大页面先跑 `node <本技能目录>/scripts/try-proposal.mjs --list 页面.html` 看有哪些规则。没指哪一处是整页。回答里的 `others` 是别的批注引着的地方：写的时候绕开，整句要换的，那几个字原样留在新句里（要改的正是那几个错字时照改，回话里说一声）。
2. **先分开再改**：说着一处时，要改的那条规则还管着别的元素（自己在源码里数；来信 `look` 写的「改它动 N 处」只报字色、底色、字号），就别动它：给这个元素加一个新类名，在原规则后面写一条压得过它的（`.card.x-big`）；说着的是几个字，先用 `<span>` 包住。同一样在 `@media`、`:hover` 里另写过的，新类也照样写一份，免得把它盖平。说整页才改共用的和变量。

**成批换色、缩间距用脚本算，别一条条自己抄**（`kit` 的写法同面板的 `compute`，见 [tweak-panel.md](tweak-panel.md)；整个用单引号括起来，里面的字串用双引号）：

```bash
node <本技能目录>/scripts/kit.mjs 页面.html 'kit.scale(["padding", "gap"], 1.2)'                        # 整页
node <本技能目录>/scripts/kit.mjs 页面.html 'kit.recolor("#1f7a55")' --only '<div class="card" id="b">'  # 只这一处
```

头一行就是 `text_write` 的 `edits`，原样贴；后面是改了哪几条，照着核对。`--only` 给人指的那一处的开头标签（或它里面独有的一长段原文，要在全文里只出现一次）：脚本给它添一个类、把用得着的规则抄一份只对它生效，共用的不动，第 2 步就不用自己做了。打印里说哪几条「没有带进来」的，这一处也要就自己补在那个类上；它说做不了的，照上面手做。
3. **写**：`text_write` 用 `edits`，带 `item`，一条批注只写一次，几样一起要的照附注从上往下做，后一样做在前一样的结果上。「给几个我挑」后面还点了别的：后面几样先不写，每个样子里一起做好；「原样」下面先摆一项只做后面几样的（`label` 照做的事写，如「只换深色」），想留着现在这样的人挑它。不重新排版，不换框架。**到哪为止**写在每个词下面。数字、链接、名字、价钱原样；没有根据的话不写上页面。
4. **你看不到网页跑起来的样子**：写完对着改动看一遍有没有碰到别处、`@media` 里有没有盖掉你改的；回话里请人看哪一处，拿不准的如实说。
5. **回**：`artifact_reply` 带 `result: "done"`；没什么可改的也是 `done`，照实说。要的东西没做出来的填 `failed`，`text` 写为什么、能换成什么。

改不到的（外链样式表、脚本拼的样式、SVG 的 `fill`）不硬盖：不写，回 `failed` 说改不到，问要不要在页面里另写一层。要改的那样整个写在外链样式表里的，也是这一种，哪怕页面看着什么颜色都没写、那个样式表文件找不到。

**指出来的**（点不动的、看不清的）不写文件：**一个毛病一次** `artifact_point`，两头对不上的，两头都写进这一次的 `at`，不分成两次。`at` 每处写那里恰好出现一次的一小段原文，`say` 一句说哪儿不对，`choices` 两三个做得到的答法，`item` 填条目编号。最多五个毛病；没有就回话说没有。

## 版面

### 手机上排好

- 看：固定宽度、并排的列、超宽的图和表、比屏幕宽的字、有没有 `viewport` 那行。
- 做：在 `@media (max-width: 600px)` 里改成一列、固定宽度改百分比或 `max-width`、大标题缩小；缺 `viewport` 就补。
- 到哪为止：只加窄屏规则和缺的那行 `viewport`；宽屏一点不变。说着一处的只管这一处不撑宽，别处还撑着的回话里说。
- 算对：390 宽下没有横向滚动；字不小于 12px；内容一样没藏掉。本来就排得下的照实说，不写。回话里请人点「看手机版」。

### 照样再来一个

- 看：人指的是一组里的哪一种（卡片、列表项）；旁边几个长什么样。
- 做：整段抄一份放在它后面，类名照旧，`id` 换新的；字换成明显的占位（「第四项的标题」）。
- 到哪为止：只多出这一个；原有的一字不改。
- 算对：结构和类名跟旁边一样；新的这个里没有编出来的价钱、人名、日期；一排放不下会换行。回话里问要写什么。旁边没有同样的就问照谁的样子，不写。

### 给几个我挑

- 看：现在是几列、主次怎么摆。
- 做：不先写。`artifact_propose` 一个 `choice`，头一项「原样」回 `[]`，下面三种（换列数、主次换位置、紧凑列表），用 `kit.set(…, { create: true })` 写：有这条规则就改它，没有才新起一条。只说着一块的，三种换的是这一块排在哪、占多宽、里头怎么摆；还没写文件、加不了类名，用 `.card:nth-child(2)` 这样的选择器只认它。
- 到哪为止：只动版面；字和颜色不动。
- 算对：采纳前文件不变；三种改的声明两两不同，字一个没少。

## 颜色

### 换成深色

- 看：底色、字色在哪几条里写着，是页面里的还是外链样式表里的；彩色块上的字是什么色。
- 做：整页直接换成深底浅字（不是只在系统深色时变）。底和灰按明暗翻过来、彩色的底不动、彩色的字提亮，用脚本算：
  `kit.after(kit.recolor((c) => (c.s > 0.4 && c.l > 0.2 && c.l < 0.85 ? (c.prop === "color" ? { h: c.h, s: c.s, l: Math.max(c.l, 0.72) } : null) : { h: c.h, s: c.s, l: 1 - c.l * 0.9 }), { grays: true })).set("button", "color", "#fff")`
  彩色按钮上的白字会被翻深，末尾的 `set` 写回白色，照原来的写法写（原来是 `#ffffff` 就写 `#ffffff`）：`"button"` 换成页面里定那个字色的整个选择器，没有彩色块就去掉。还有别处要写回的，把前面整个再套一层：`kit.after(前面整个).set(…)`。彩色写成变量、又当底又当字的，变量不动，字那几条另写一个亮的。页面自己写了字色、只是没写底色的，照样再套一层 `.set("body", "background", "#161616", { create: true })`，字色也一层。
- 到哪为止：只换颜色值；图片和版面不动。
- 算对：底是深的、字是浅的，每处对比度不低于 4.5；彩色按钮上的字没翻黑；红绿警示仍分得开。本来就是深的照实说，不写。

### 给几个我挑

- 看：页面是什么气质、现在的主色。
- 做：不先写。`artifact_propose` 一个 `choice`，头一项「原样」，下面三套配色（素的、暖的、醒目的），用人话起名。
- 到哪为止：只换颜色。
- 算对：采纳前文件不变；三套主色两两一眼分得开，每套对比度都不低于 4.5。

## 字句

### 更简短

- 看：这一块里啰嗦、重复的话。
- 做：缩到六七成。
- 到哪为止：只换这一块里的文字节点；标签、样式不动；按钮和导航本来就短的不动。
- 算对：数字、名字、链接、条款里的「不」「须」，还有「现在、满多少、至少、全部」这类限定，一个不丢；比原来短一成以上。本来就紧的照实说，不写。

### 更好懂

- 看：这一块里的行话、缩写、长句。
- 做：换白话，拆长句。
- 到哪为止：只换这一块里的文字节点。
- 算对：事实不变；每个行话、缩写换掉了或解释了；总长没长出一成半。

## 说法

### 短一点

- 看：这几个字要紧的是哪层意思。
- 做：先把新的那句拟好：砍到一半上下，数一遍长短，再读一遍顺不顺；都行了才写，写完不再改字。
- 到哪为止：只换文字节点，标签、样式不动。
- 算对：不超过原来的三分之二；数字、否定、条件、「现在、满多少、至少、全部」这类限定还在；按钮仍看得出点了做什么。

### 更好懂

- 看：行话、缩写。
- 做：换白话。
- 到哪为止：只换文字节点。
- 算对：意思不变；按钮仍看得出点了做什么；长短没长出一半，按钮的字不超过原来加两个字（英文一个词算一个字）。

### 给几个我挑

- 看：这句在页面上是干什么的（标题、按钮、说明）。
- 做：不先写。`artifact_propose` 一个 `choice`，头一项原样，下面三种差别明显的说法，`label` 写头几个字。
- 到哪为止：每一项只换这几个字。
- 算对：采纳前文件不变；三种两两不一样；没有页面上没有的数字和承诺；「现在、满多少、至少、全部」这类限定每一种里都在。

## 挑毛病

### 改错字

- 看：错别字、重字漏字、标点混用、病句；连 `alt`、`title`、占位提示一起看。
- 做：改掉。
- 到哪为止：只动那几个字；读得通的不算错，啰嗦、不好听也留着。
- 算对：错的都改了、专名没动、标签一个没变；回话里列改了哪些；没有就说没有，不写。

### 点不动的

- 看：`href="#"`、指着没有的 `id` 或文件、长得像按钮却没有链接的；读脚本看绑了哪些事件。
- 做：指出来，`choices` 给接到哪儿。
- 到哪为止：只打标记，不改页面。
- 算对：标的每一处确实点了没反应；脚本接着的不算；拿不准的写「可能」。

### 看不清的

- 看：字色和它实际压着的底色、字号。
- 做：对比度不到 4.5 的、小于 12px 的指出来；大字（24px 起，粗体 18.7px 起）的线是 3。
- 到哪为止：只打标记，不改页面。
- 算对：`say` 写现在的对比度或字号，数是对的；压在图上、渐变上的说明是估的。

## 人想自己调

批注带 `wants: "panel"`，或人说「给我几颗旋钮」：交一块面板，`thread` 填条目编号。大小、松紧、颜色、圆角、轻重这些程度都在这里，词里没有。这一节里的「回话里说」写在面板的 `say` 里：带 `thread` 时它就是回话。

- **整页**：不改文件，直接交。
- **一处**：先照第 2 步给它单独的类（手做：脚本停在原样时什么都不写，`--only` 用不上），再交面板。这是唯一的一次写入，写完宽屏、窄屏都得和写之前一样。下面写法里的 `.x` 换成那条新规则的整个选择器。新规则里把要拨的每一样按**现在生效的值**写出来：
  - 本来就没写、默认就是「没有」的照默认写：圆角 `0px`、`filter: brightness(1)`；字号 `1em` 只用在新包的 `<span>` 和哪条规则都没给它写过字号的普通块上。标题、按钮、自己写过字号的块**不能**用 `1em` 顶替，会把原来的字号冲掉。
  - 没写在它身上的（字号照上一条），顺着继承往上找：源码里找得到就照那个值写；找不到、靠浏览器默认的（标题的字号、按钮的字色），那一颗不给，回话里说。
  - `@media` 里另有一份的照抄进同样的 `@media`；那一份不跟着旋钮走，回话里说。
  - 里头的元素另有自己规则的（如 `.card h3`），照它现在的值也写一条（`.x h3`），下面的 `in` 里一起写上（`in: [".x", ".x h3"]`），整块才一起变；给不了的回话里说。
  - 原来写的是变量的（`var(--accent)`），写它现在的色值。
  - 原有别的 `filter` 接在 `brightness(1)` 后面一起写。
- 色块头一个写 `"asIs": true` 的现色。写法见 [tweak-panel.md](tweak-panel.md)，交之前用 `try-proposal.mjs` 试。

| 说着 | 哪几颗 | 各管什么 | 起止（打开时） | 打开时为什么不变 |
| --- | --- | --- | --- | --- |
| 整页 | 松紧、字号、主色 | 全页间距；全页字号；主色一族 | 0.7～1.5（1）；0.85～1.3（1）；三个色块（现色） | 倍数 1 不写；主色等于现值不写 |
| 一块 | 松紧、字号、圆角 | 这一块的间距、字、角 | 0.7～1.5（1）；0.85～1.3（1）；0～32px（现值） | 倍数 1 不写；圆角等于现值不写 |
| 字 | 字号、字重、颜色 | 这几个字 | 0.8～1.5（1）；300～900（现值）；三个色块（现色） | 新类里写 `1em` 和现值，停着就和现状一样 |
| 按钮 | 大小、圆角、底色 | 字号连内边距；角；底 | 0.8～1.4（1）；0～32px（现值）；三个色块（现色） | 新类里写现在的字号和现值（字号不写 `1em`） |
| 图片 | 大小、圆角、亮度 | 宽；角；明暗 | 0.6～1.6（1）；0～32px（现值）；0.5～1.2（1） | 新类里写现在的宽、圆角和 `brightness(1)` |

按现值停的控件都带 `起点`：采纳后重开，控件停在新的值上，不会写回旧的。停在 1 的倍数不用写进 `起点`，试跑说它们「没有答」不用管。图片的宽只有源码里写着 px（样式或 `width` 属性）才给「大小」。人打了字说要偏暖偏冷，「主色」换成一颗「冷暖」：`kit.recolor(…, { grays: true })` 往橙、往蓝掺，-0.3～0.3，0 时不写。

**整页**

```json
{"title": "整页", "controls": [
  {"id": "air", "kind": "slider", "label": "松紧", "ends": ["紧凑", "疏朗"], "min": 0.7, "max": 1.5, "step": 0.05, "value": 1},
  {"id": "size", "kind": "slider", "label": "字号", "min": 0.85, "max": 1.3, "step": 0.05, "value": 1},
  {"id": "accent", "kind": "color", "label": "主色", "value": "#3b6cf6", "swatches": [{"value": "#3b6cf6", "label": "现在", "asIs": true}, {"value": "#1f7a55", "label": "绿"}, {"value": "#b4531f", "label": "橙"}]}
]}
```

```js
function (inputs, artifact, kit) {
  const now = kit.value(':root', '--accent'); // 页面没有变量就把现在的主色写在这里
  const spaced = kit.merge(
    kit.scale(['padding', 'margin', 'gap'], inputs.air),
    kit.scale(['font-size'], inputs.size),
  );
  if (now === null || inputs.accent === now) return spaced;
  return kit.after(spaced).recolor(inputs.accent, { from: now });
}
```

起点：`function (artifact, kit) { return { accent: kit.value(':root', '--accent') }; }`

- 正文没写字号的（`html`、`body` 里都没有），上面那段拨不到正文：`merge` 里另接 `kit.value('body', 'font-size') === null && inputs.size !== 1 ? kit.set('body', 'font-size', 16 * inputs.size + 'px', { create: true }) : []`（浏览器默认 16px；采纳过以后 `body` 有了字号，就归 `kit.scale` 管）。页面里有用 `em`、`%` 写字号的就不接（会乘两遍），回话里说正文拨不动。
- 表示好坏的红、绿和主色是同一个色相时，`recolor` 会带着一起换：改成只换变量，`kit.set(':root', '--accent', inputs.accent)`。

**一块**

```json
{"title": "这一块", "controls": [
  {"id": "air", "kind": "slider", "label": "松紧", "min": 0.7, "max": 1.5, "step": 0.05, "value": 1},
  {"id": "size", "kind": "slider", "label": "字号", "min": 0.85, "max": 1.3, "step": 0.05, "value": 1},
  {"id": "radius", "kind": "slider", "label": "圆角", "min": 0, "max": 32, "step": 1, "unit": "px", "value": 12}
]}
```

```js
function (inputs, artifact, kit) {
  return kit.merge(
    kit.scale(['padding', 'margin', 'gap'], inputs.air, { in: ['.x'], vars: 'use' }),
    kit.scale(['font-size'], inputs.size, { in: ['.x'], vars: 'use' }),
    kit.set('.x', 'border-radius', inputs.radius + 'px'),
  );
}
```

起点：`function (artifact, kit) { return { radius: kit.number('.x', 'border-radius') }; }`

**字**

```json
{"title": "这几个字", "controls": [
  {"id": "size", "kind": "slider", "label": "字号", "min": 0.8, "max": 1.5, "step": 0.05, "value": 1},
  {"id": "bold", "kind": "slider", "label": "字重", "min": 300, "max": 900, "step": 100, "value": 400},
  {"id": "tint", "kind": "color", "label": "颜色", "value": "#222222", "swatches": [{"value": "#222222", "label": "现在", "asIs": true}, {"value": "#3b6cf6", "label": "主色"}, {"value": "#b4531f", "label": "橙"}]}
]}
```

```js
function (inputs, artifact, kit) {
  return kit.merge(
    kit.scale(['font-size'], inputs.size, { in: ['.x'], vars: 'use' }),
    kit.set('.x', 'font-weight', String(inputs.bold)),
    kit.set('.x', 'color', inputs.tint),
  );
}
```

起点：`function (artifact, kit) { return { bold: kit.number('.x', 'font-weight'), tint: kit.value('.x', 'color') }; }`

**按钮**

```json
{"title": "这个按钮", "controls": [
  {"id": "size", "kind": "slider", "label": "大小", "min": 0.8, "max": 1.4, "step": 0.05, "value": 1},
  {"id": "radius", "kind": "slider", "label": "圆角", "min": 0, "max": 32, "step": 1, "unit": "px", "value": 8},
  {"id": "fill", "kind": "color", "label": "底色", "value": "#3b6cf6", "swatches": [{"value": "#3b6cf6", "label": "现在", "asIs": true}, {"value": "#1f7a55", "label": "绿"}, {"value": "#b4531f", "label": "橙"}]}
]}
```

```js
function (inputs, artifact, kit) {
  return kit.merge(
    kit.scale(['font-size', 'padding'], inputs.size, { in: ['.x'], vars: 'use' }),
    kit.set('.x', 'border-radius', inputs.radius + 'px'),
    kit.set('.x', 'background-color', inputs.fill),
  );
}
```

起点：`function (artifact, kit) { return { radius: kit.number('.x', 'border-radius'), fill: kit.value('.x', 'background-color') }; }`

**图片**

```json
{"title": "这张图", "controls": [
  {"id": "size", "kind": "slider", "label": "大小", "min": 0.6, "max": 1.6, "step": 0.05, "value": 1},
  {"id": "radius", "kind": "slider", "label": "圆角", "min": 0, "max": 32, "step": 1, "unit": "px", "value": 0},
  {"id": "light", "kind": "slider", "label": "亮度", "ends": ["暗", "亮"], "min": 0.5, "max": 1.2, "step": 0.05, "value": 1}
]}
```

```js
function (inputs, artifact, kit) {
  const rest = (kit.value('.x', 'filter') ?? '').replace(/brightness\([^)]*\)/, '').trim();
  return kit.merge(
    kit.scale(['width'], inputs.size, { in: ['.x'] }),
    kit.set('.x', 'border-radius', inputs.radius + 'px'),
    kit.set('.x', 'filter', ('brightness(' + inputs.light + ') ' + rest).trim()), // 别的 filter 接着留
  );
}
```

起点：`function (artifact, kit) { const f = /brightness\(([\d.]+)\)/.exec(kit.value('.x', 'filter') ?? ''); return { radius: kit.number('.x', 'border-radius'), light: f ? Number(f[1]) : 1 }; }`
