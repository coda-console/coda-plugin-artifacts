# 人点着词说的，怎么做

人在「请助手做」里点了词，批注的 `pluginNote` 会写是哪几样、在这里的哪一节。**只读开头和那几节。** 工具名省掉前缀 `coda-artifacts_`。

## 每一节都照这几步

1. **读**：`artifact_read` 拿一遍目录，再带 `ids` 读全说着的那几件（目录里的字去掉了换行、只到 200 字，不能照它改写）。要调先后的 `ids` 里带 `board/meta`。
2. **认清说的是哪些**，下面每个词的「到哪为止」是在这里头再收一层：
   - 整块：全部。
   - 一张、几样：批注指的那几件。
   - 一个分区：分区和里面的。中心落在框里的算里面的（便签按它的 `h` 取中心），里头的小分区要整个在框里；两头都在里面的箭头也算。
   - 图片：图片本身不动。
   - 你新加的算在内。别的一件都不改、不挪。锁着的也不动。
3. **量**：没有整张的 `look`，`read` 也不给画出来的大小。便签的字超出 `h` 会自己长高：汉字宽 = 字号（便签默认 15），一行装 `w − 32`，高约 `16 + 行数 × 字号 × 1.35 + 12`。文字元素没有 `w`、`h`，照最长一行估；字号（`size`）目录里不写，带 `ids` 读全了才有，没写的是 16。形状按 `h` 画，字变长了自己加大。
4. **试**（挪了、加了、改长了才要）：把这批改动（不带 `ifMatch`）写进一个函数，跑试跑脚本，照它报的「压住了」「出了分区」改：

   ```bash
   # 面板.json：{"title":"试","controls":[{"id":"go","kind":"toggle","label":"做","value":false}]}
   # 改动.js：function (inputs, artifact, kit) { return inputs.go ? [ …这批改动… ] : []; }
   node <本技能目录>/scripts/try-proposal.mjs 面板.json 白板.board.json --compute 改动.js --inputs '{"go":true}'
   ```

   排布可以直接用 `kit.row`、`kit.column`、`kit.grid`，打印出来的 `x`、`y` 就是要写的数。高度是估的。做词的时候别用 `kit.makeRoom`：它会推开说的以外的东西。
5. **写**：带 `ifMatch` 和 `item`。`stale` 了重读重算。
6. **几个词一起**：照附注从上往下做，后一个在前一个做完的样子上做，能并成一批就一批写；「挑毛病」里指出来的两个词在写完以后看。
7. **回**：`artifact_reply` 带 `result: "done"`，说改了几件、哪件没动和为什么。没看过画面，别说「看着整齐」。
8. **不硬做**：没什么可做就不写，照实说，`result` 仍填 `done`。做不到的（要画成框和线、图里却不是）填 `failed`，`text` 写为什么、能换成什么。缺依据、做了可能不是人要的，用 `artifact_point` 带 `choices` 问，`item` 填条目编号；问了就停，在原来那条回一句在等哪一处（不带 `result`），人答了再做、再报。
9. **删一件之前**：连它的箭头改接到留下的那件上（箭头缺一端会整条没掉），贴在它上面的贴纸一起挪走。上面钉着别的批注的，删了那一条就没了落脚的地方，回的时候说一声是哪条。

## 整理

### 归类分区

- 看：说着的全部文字，定二到五类，每类一个不超过十个字的名字；哪些已经在分区里、名字是什么；哪些连着箭头。
- 做：同类挪到一起，每类加一个 `container`（`text` 是类名），四边留 40。已有分区对得上的，散着的挪进去，不另开同名的。新加的、撑大的分区，在 `board/meta` 的 `order` 里都排到里面的东西前面，不然会盖住它们。
- 到哪为止：只改散件的 `x`、`y` 和 `order`，只加分区（已有的只许撑大 `w`、`h`）。字和颜色不改，不删、不加字条。原来在分区里的不搬出来。
- 算对：每件的中心正好在一个区里；区和区不叠；一个区里说的是一类事，区名说得中；箭头两头没变。分不出两类就照实说，不套框。

### 并掉重复的

- 看：意思一样的几件（字不必一样），各自多出来的细节、连着的箭头、贴着的批注。拿不准是不是一个意思的不算。
- 做：每组留信息最全的那件，别件多出来的细节并进它的字里，删别件，箭头改接到它。
- 到哪为止：只动重复的那几件和连它们的箭头、贴纸。不重复的一件不碰，留下的那件不挪。
- 算对：每个意思还在且只剩一件；每件独有的数字、人名、日期、限定词在留下那件里；原来连着的关系还在；回复里列出并了哪几组。没有重复就说没有，不写。

### 排整齐

- 看：现在是几行几列，哪些有箭头连着、本来就是有形状的图。
- 做：照原来的行列对齐、匀开。
- 到哪为止：只改 `x`、`y`（分区只许往空地方撑）。不重排次序，不把流程图、树这类有结构的硬拢成格子。
- 算对：同一行的 `y` 一样、同一列的 `x` 一样、间距一致，读的次序和原来一样，不叠。本来就齐的不写，照实说。

### 合成一张

- 看：选着的那几件的全文和连它们的箭头。
- 做：写成一件：重复的话只留一遍；改头一件的字，删其余，箭头改接到它。
- 到哪为止：只动选着的那几件和连它们的箭头、贴纸。头一件的位置、颜色不变（字装不下只加高）。
- 算对：只剩一件；人名、数字、日期、链接和「不」「之前」这类限定一个不少；没添原来没有的话。

### 做成表格

- 看：选着的几件是不是在说同一类东西、有没有共同的几项（名称、负责人、日期）。
- 做：加一个 `table`（`head: true`），一件一行，放在原处旁边的空地。没有共同的几项，就问人要哪几列，不硬凑。
- 到哪为止：只加这一个元素。原来那几件一个不改、不删，回复里问一句要不要删。
- 算对：行数等于件数（另加表头），每格的字都出自那一件的原文，原文没有的格子留空。

## 讲清楚

### 连上关系

- 看：字里说得出的关系：依赖、导致、包含、先后。猜的不算。
- 做：加 `arrow`（`from`、`to` 填编号）。箭头顺着先后走：先做的、原因、前提在 `from`，后做的、结果、要靠它的在 `to`；包含是大的指小的。关系不是一眼明白的写 `label`，要顺着箭头念得通。
- 到哪为止：只加箭头，两头都是说着的元素。什么都不挪，已有的箭头不动。
- 算对：每条两头都在、方向对、不和已有的重复；回复里每条一句凭什么连。一条都说不出就不连。

### 排成流程

- 看：从字里排出先后和分叉。排不出先后的，问，不猜。
- 做：从左到右或从上到下摆成一条，分叉的并排，相邻的加箭头。
- 到哪为止：只改选着的那几件的 `x`、`y`，只在它们之间加箭头。
- 算对：箭头顺着一个方向、没有回头（本来是环的除外），不叠，一件不少。

### 写个小结

- 看：说着的全部内容里的结论、分歧、下一步。
- 做：写三句以内，有哪样写哪样，加一张便签或文字放在旁边空地（说的是分区就放在区里）。
- 到哪为止：只加这一个元素（分区装不下时只往空地方撑它）。原有的一件不动。
- 算对：数字、人名、日期和原文一致，没下原文没有的结论，不压别的。

## 说法

### 短一点

- 看：那一张的全文。
- 做：删套话和重复。
- 到哪为止：只改这一张的 `text`。
- 算对：少至少两成；数字、日期、链接、人名、代码和「不」「至少」「之前」这类限定一个不少，加粗和分行的意思还在。删不动的不改，照实说。

### 更好懂

- 看：长句、术语、指代不明的地方。
- 做：长句拆短，术语换白话或括号里解释一句。
- 到哪为止：只改这一张的 `text`（形状装不下加高）。
- 算对：意思和原来一样（没说反、没说丢），专名和数字都在，长度不超过原来的一倍半。本来就是大白话的不改，照实说。

### 给几个我挑

- 看：那一张的全文和它旁边几张的口气。
- 做：不先写。交一块面板（见 [tweak-panel.md](tweak-panel.md)）：一个 `choice`，头一项「原样」回 `[]`，下面三个说法各带 `writes`。
- 到哪为止：人采纳之前什么都不写；每一项只改这一张的 `text`。
- 算对：三个说法长短或语气一眼分得开，事实都没变。

## 往下想

### 再想几个

- 看：说着的那几件的角度、长短、口气，和板上别处已经有的。
- 做：再写三到五张，颜色、大小照原来的，放在旁边空地排成一列。
- 到哪为止：只加新的。
- 算对：数量对、和板上任何一件都不是一个意思、不叠。

### 拆成几张

- 看：那一张里有几件事。只有一件的不拆，照实说。
- 做：一件一张，二到六张；头一张沿用原编号，其余新建在旁边。
- 到哪为止：只改原来那张的字、只加新的。原来的箭头、批注留在头一张上。
- 算对：原文每个要点正好在一张里，没添新内容，不叠。

## 图里的

### 照着画出来

- 看：`artifact_look` 带 `only` 取原图看清有几个框、什么字、谁连谁。
- 做：框画成 `shape`，连线画成 `arrow`，字抄进去，相对位置照原图。
- 到哪为止：只在图片旁边的空地加元素。**图片不动、不删、不盖住。** 照片、插画这类画不成框和线的不硬画：报 `failed`，问一句要不要照 [drawing.md](drawing.md) 另画一张能改的。
- 算对：框数、字、谁连谁和原图一致；认不清的字写 `？`，回复里说。

### 抄出字来

- 看：取原图看。图小、字糊的认不全。
- 做：照原文抄，按原来的分块分行，在图片旁边加文字元素（或一块一张便签）。
- 到哪为止：只加新的，图片不动。不改错字、不翻译。
- 算对：图里读得清的一处不漏；读不清的标 `□`，不猜；图里没字就说没字，不写。

## 挑毛病

### 说不通的

- 看：全部文字和箭头方向：同一件事两个数、两个日期、两种结论，箭头和字说的相反。
- 做：**不许写。** `artifact_point`：`at` 给矛盾的两头，`say` 一句话说哪两句对不上，`choices` 两三个做得到的答法，头一个是建议，最后一个是「就这样」，`item` 填条目编号。
- 到哪为止：只指。最多五处。
- 算对：每处说得出是哪两句对不上；风格问题、错别字不算；没有就说没有。

### 没接上的

- 看：`read` 的 `from`、`to`：没有任何箭头的框和便签、一头悬空的箭头、和主线断开的一小串。
- 做：**不许写。** `artifact_point`，写法同上。
- 到哪为止：只指。最多五处。
- 算对：指的每处确实没连；标题、说明文字、小结、图例不算；整块都没打算用箭头串起来的那一片也不算；没有就说没有。

## 另存

### 写成文档

- 看：说着的全部内容、分区和箭头关系。
- 做：用你自己的写文件工具写一个 `.md` 放在白板旁边：分区当小标题，没分区的按从上到下、从左到右；箭头关系写成句子。名字是白板名加一截，有同名的加编号。
- 到哪为止：**白板一个字不改**，别的文件不覆盖。只收说着的那几件。
- 算对：每件的意思都在，数字、链接、人名一个不少，没添结论；`artifact_reply` 的 `text` 里带新文件的链接（批注那里的「打开」照它画）。

### 列成清单

- 看：哪些是要做的事，各自写没写负责人和日期。
- 做：写一个 `.md`，只把要做的事列成 `- [ ]`，带上写明的负责人和日期；不是任务的不收，或另起「其他」。
- 到哪为止：同上：白板不改，不覆盖别的文件。
- 算对：每一条在板上找得到出处，负责人和日期没张冠李戴；`artifact_reply` 的 `text` 里带链接。一件要做的事都没有就说没有，不建文件。

## 人想自己调

人点了「给我几颗旋钮」，或批注带 `wants: "panel"`：不改白板，用 `artifact_propose` 交一块面板，`thread` 填条目编号。写法见 [tweak-panel.md](tweak-panel.md)，先用 `try-proposal.mjs` 试跑。别的方面不加旋钮。

| 说的是 | 旋钮（范围，打开时停在） | 打开时画面为什么不变 |
| --- | --- | --- |
| 整块 | 间距 1～1.6，停 1；字大小 0.85～1.3，停 1；颜色（原样／一区一色／都用黄色），停原样 | 两个倍数是 1、颜色是原样时一条改动都不写 |
| 几样 | 间距 1～1.8，停 1；字大小 0.85～1.3，停 1；颜色（原样＋六色），停原样 | 同上 |
| 一个分区 | 间距 1～1.6，停 1；字大小 0.85～1.3，停 1；颜色（原样＋六色），停原样 | 同上 |
| 一张便签、形状 | 字号 12～32 px；宽窄 120～400 px；颜色（原样＋六色）。字号、宽窄停在 `start` 量出的现值 | 只写和现值不同的那几项 |
| 一张文字 | 字号 12～32 px，停在现值；颜色（原样＋五种墨色） | 同上 |
| 图片 | 没有 | |

各管什么：

- **间距**：彼此拉开几倍，从左上角往右、往下散开。锁着的不动，里面有锁着的分区也不拉开（只点了它一个时才拉开里面）。分区里头也拉开，分区跟着长大。下限是 1（现状）：想给收拢的，放到 0.8 试跑，报压住就收回 1。
- **字大小**：每件现在的字号乘几倍，便签字多了自己长高。
- **字号、宽窄**：这一张的字号、宽度。现值在范围外的，把范围放宽到包住它。
- **颜色**：便签和形状的底色（文字是墨色）。「一区一色」只在有两个以上分区时给。

字或框变大会压到邻居，两段代码都用 `kit.makeRoom` 把下面、右边挡着的往外推。**这是唯一动到说的那几件以外的地方**，`say` 里说一声。分区套着分区的不给「间距」。没有一件调得了的（只选着箭头、笔迹）就不交面板，照实说。

**整块、几样、一个分区**

面板（`title` 依次用「整块板」「这几样」「这一区」，间距的上限照上表）：

```json
{"title":"这几样","controls":[
 {"id":"space","kind":"slider","label":"间距","ends":["现在","散开"],"min":1,"max":1.8,"step":0.05,"value":1},
 {"id":"type","kind":"slider","label":"字大小","ends":["小","大"],"min":0.85,"max":1.3,"step":0.05,"value":1},
 {"id":"color","kind":"color","label":"颜色","value":"keep","swatches":[{"value":"keep","label":"原样","asIs":true},{"value":"yellow","label":"黄"},{"value":"peach","label":"橙"},{"value":"pink","label":"粉"},{"value":"green","label":"绿"},{"value":"blue","label":"蓝"},{"value":"purple","label":"紫"}]}
]}
```

整块时第三颗换成：

```json
{"id":"color","kind":"choice","label":"颜色","value":"keep","options":[{"value":"keep","label":"原样"},{"value":"zone","label":"一区一色"},{"value":"yellow","label":"都用黄色"}]}
```

`compute`（只改头一行的 `PICKED`；不写 `start`，两个倍数都是从现状起算）：

```js
function ({ space, type, color }, artifact, kit) {
  const PICKED = []; // 整块留空；几样写它们的编号；一个分区写 ['s1']
  const named = { small: 14, body: 16, large: 28, title: 48, huge: 96 }, HUES = ['yellow', 'blue', 'green', 'pink', 'purple', 'peach'];
  const top = PICKED.length ? PICKED : kit.ids((e) => e.type !== 'arrow' && !e.locked);
  const zones = top.filter((id) => kit.element(id).type === 'container');
  const scope = [...new Set([...top, ...zones.flatMap((z) => kit.members(z))])];
  const painted = (list) => list.filter((id) => ['note', 'shape'].includes(kit.element(id).type));
  const font = type === 1 ? [] : kit.merge(...scope.map((id) => {
    const e = kit.element(id), px = named[e.size] ?? e.size ?? (e.type === 'text' ? 16 : 15);
    return ['note', 'shape', 'text'].includes(e.type) ? kit.set(id, { size: Math.round(px * type) }) : [];
  }));
  const paint = color === 'keep' ? []
    : color === 'zone' ? kit.merge(...zones.map((z, n) => kit.recolor(painted(kit.members(z)), HUES[n % HUES.length])))
    : kit.recolor(painted(scope), color);
  // 锁着的不动；里面有锁着的分区也站在原地，只点了这一个分区时才拉开它里面
  const free = (id) => !kit.element(id).locked, loose = (id) => free(id) && kit.members(id).every(free);
  // 从左上角散开：最靠左、最靠上的站着不动，别的往右、往下
  const first = (k, ids, at, size) => Math.min(...ids.map((id) => k.box(id)[at] + k.box(id)[size] / 2));
  const apart = (k, ids) => k.scalePositions(ids, space, { center: { x: first(k, ids, 'x', 'w'), y: first(k, ids, 'y', 'h') } });
  // 先让字变大撑开，再拉开分区里面，最后拉开分区和散件之间
  const roomy = kit.makeRoom(font), sized = kit.after(roomy);
  const inner = space === 1 ? roomy : kit.merge(roomy, ...zones.filter((z) => top.length === 1 || loose(z)).map((z) => {
    const moves = kit.merge(roomy, apart(sized, sized.members(z).filter(free)));
    return kit.merge(moves, kit.refit(z, moves));
  }));
  const mid = kit.after(inner), held = new Set(zones.flatMap((z) => sized.members(z)));
  const outer = space === 1 ? [] : apart(mid, top.filter((id) => !held.has(id) && loose(id)));
  return kit.merge(kit.makeRoom(kit.merge(inner, outer)), paint);
}
```

**一张**

便签、形状：

```json
{"title":"这一张","controls":[
 {"id":"size","kind":"slider","label":"字号","min":12,"max":32,"step":1,"unit":"px","value":15},
 {"id":"width","kind":"slider","label":"宽窄","min":120,"max":400,"step":10,"unit":"px","value":180},
 {"id":"color","kind":"color","label":"颜色","value":"keep","swatches":[{"value":"keep","label":"原样","asIs":true},{"value":"yellow","label":"黄"},{"value":"peach","label":"橙"},{"value":"pink","label":"粉"},{"value":"green","label":"绿"},{"value":"blue","label":"蓝"},{"value":"purple","label":"紫"}]}
]}
```

文字元素：去掉 `width`，色板换成 `keep`、`ink`、`terracotta`、`blue`、`green`、`purple`。

`compute` 和 `start`（两个文件，编号换成那一张的）：

```js
function ({ size, width, color }, artifact, kit) {
  const id = 'n1'; // 说的那一张
  const e = kit.element(id), named = { small: 14, body: 16, large: 28, title: 48, huge: 96 };
  return kit.makeRoom(kit.merge(
    size === (named[e.size] ?? e.size ?? (e.type === 'text' ? 16 : 15)) ? [] : kit.set(id, { size }),
    width === undefined || width === e.w ? [] : kit.set(id, { w: width }),
    color === 'keep' ? [] : kit.recolor([id], color)));
}
```

```js
function (artifact, kit) {
  const e = kit.element('n1'), named = { small: 14, body: 16, large: 28, title: 48, huge: 96 };
  return { size: named[e.size] ?? e.size ?? (e.type === 'text' ? 16 : 15), ...(e.w === undefined ? {} : { width: e.w }), color: 'keep' };
}
```
