# 可调的方案面板（文档）

给人几个控件，人拖着看正文变样，满意了点「采纳」才写进文件。拖动时不经过你，效果全由你事先写好的 `compute` 算。写好、试过之后交给人。

给：人说「给我看几种」「我想自己调」「太啰嗦了／太正式了」这类说不准改到什么程度的话，或有几种合理写法要人挑。
不给，直接用 `coda-artifacts_text_write` 改：要求说得清楚（「删掉附录」「这句改成……」）、改错别字、补内容。

## 写法

方案是 `{ title, controls, compute, presets? }`，分两个文件写：`方案.json` 放 `title`、`controls`、`presets`，**不写 `compute`**；`函数.js` 里只放 `compute` 那一个函数。试过的这两个文件直接交，不用再抄：`coda-artifacts_artifact_propose({ file, thread, say, proposalFile: "方案.json", computeFile: "函数.js" })`。不用文件的话四项平铺着给，`compute` 是函数源码的字符串。

- `file` 是文档。三个路径都从会话工作目录算起，方案的两个文件要在里面。`thread`（回在那条批注上，填条目编号）和 `at`（新开一条批注：文里恰好出现一次的一小段原文）给一个。
- 带 `thread` 时 `say` 就是回给那条批注的话（按做完记），交完不用再 `reply`。只一句，不重复面板上写着的（长了挤掉控件）。
- 控件 1 到 3 个为宜（最多 8），用人的话起名（「详略」「语气」）；`value` 是**现在的样子**，打开面板什么都不变。
- `title` 八个字以内，几块面板的名字排成一行。同一件事接着在原来那条批注上给，新的换掉旧的；另一件事才另开。
- 预设 `{ label, inputs }` 最多 4 个，`inputs` 只写要动的控件，没写的取打开时的值。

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
- **两个控件别抢同一处**：都写同一处、后写的盖掉先写的，人拨先写的那个就没反应（试跑脚本会报）。照先后挑头一个说得通的：一个管整体、一个管细处（「风格」和「语气」），管整体的写成 `presets`，点一下把细处的控件拨过去，`compute` 只看细处的；一个只在另一个取某些值时有用，写 `when`；本来是一件事，合成一个控件。两个都算数的（一个换说法、一个删句子）不算抢。

## 文字里用哪种控件

| 人要调的 | 控件 | 用什么算 |
| --- | --- | --- |
| 语气 × 长短（最常见：「太正式也太长」） | `choice` 加 0 到 1 的 `slider` | `rewrite`：每处话的各种写法预先写好（算不出来） |
| 只调长短、靠删 | `slider` 0 到 1，`value: 0` | `ladder([kit.cut('句子'), kit.drop('附录')], inputs.brief)`：按轻重排 |
| 先说什么 | `choice`，`look: "cards"` | `reorder`、`reorderParagraphs` |
| 某一节要不要 | `toggle` | `drop` |

## `compute(inputs, artifact, kit)`

- 回答一组改动，用 `kit` 拼出来；`artifact.docs['text/body'].text` 是现在的全文，只读。
- 要同步返回；没有网络、页面、存储。限额：源码 48 KB、整个方案 64 KB。每次算在 250 毫秒以内才跟手，5 秒没算完会被停掉。
- 源码里不能出现 `import` 这个词（注释里也不行）；没有 `console`、计时器，也没有「现在」：`new Date()` 会报错。
- **没带 `start` 时，控件停在打开时的 `value` 就什么都别写**。人采纳过、或自己改过之后，调别的控件不该把字写回旧的。
- 采纳后页面重开，面板从现在的字算起：删掉的、改短的拉回 0 也回不来，选回打开时的语气也没反应；要退回靠撤销或恢复版本。
- 定位只按原文和标题。原文从 `coda-artifacts_text_read` 的结果里照抄（行号和制表符不是原文）。
- 别自己拼整份文字（`{ op: 'update', path: 'text/body', … }`）：会盖掉人后来写的字。

## `start(artifact, kit)`：控件照现在的内容停

控件管的是文里认得出来的东西（某一处话现在是哪种写法、某一节在不在）就带；抽象的（详略程度、热络程度）不带。回答 `{ 控件编号: 现在该停在哪 }`，例如 `function (artifact, kit) { return { plan: kit.which({ long: '建议采用方案三。', short: '用方案三。' }), appendix: kit.count('## 附录') > 0 }; }`；认不出的给 `null` 或不写，照 `value`。

- 打开时和内容每换一版都问。只拨几个时，界面只让跟着拨过的变的行生效；认不准归谁的（整行被人换过、要删的行和现在不是一字不差）保持现状。一行只交给一个控件管，归两个的整行照算出来的。
- 带了 `start` 的控件，`compute` 照取值写，别拿「等于 `value`」当不改。
- 整篇换语气的（例子一）不带：`rewrite` 传 `null` 时每处保持自己现在的语气，带了反而可能把人单独改过的一行一起换掉。
- 函数单独放一个 `起点.js`：试跑加 `--start 起点.js`，交时填 `startFile`。

## `kit`

改的方法回答一组改动（和现状一样的不出）。一处原文可以写成几种（数组，或 `{ 名字: 写法 }`），文里现在是哪种认哪种，一种是另一种的一部分时认长的；同一处原文出现多次一律报错，多抄几个字。

| 方法 | 做什么 | 指的东西文里没有时 |
| --- | --- | --- |
| `rewrite(行, { tone, brief })` | 语气和长短一起调，见例子一 | 那一行不动 |
| `wording(几组写法, 哪一种, { skip })` | 成组整体换过去；只有一组直接给对象也行 | 报错；`skip: true` 跳过 |
| `cut(原文, …)` `drop(标题)` | 每个参数删一处；删整节 | **静悄悄什么都不做** |
| `replace(原文, 新话)` | 换一处 | 报错 |
| `which(几种写法)` `count(原文)` | 现在是哪一种（名字或下标）；出现几处（按字面，子串也算） | `null`；0 |
| `text()` `outline()` `section(标题)` `find(原文)` | 全文；段落树 `{ title, level, line, paragraphs, children }`；读一节、一处 | 后两个报错 |
| `reorder([标题, …])` `reorderParagraphs([原文, …])` | 同级几节、几个段落换顺序 | 报错 |
| `promote(标题, n)` `demote(标题, n)` | 连子标题一起升降 | 报错 |
| `merge(改动, …)` | 几组拼成一组（一组也不给、给 `[]` 都行） | |
| `after(改动)` | 改完之后的 `kit`，它交出的改动带着前面的。可层层接，下一处要在新给的这个上算 | |
| `ladder(步子, t)` `clamp(数, 下, 上)` | n 步时做前 round(t×n) 步；夹数 | |

- 标题写文字本身，不带 `#`，序号（一、1.（一））写不写都认；同名的写成 `['外层', '标题']`；换过语气有几种叫法的写 `{ a: '原因', b: '为什么改' }`。删掉、挪动章节后标题序号自动接上，别自己算（正文里「见第三节」这类引用不会跟着改）。
- 列表项只写文字，不带 `- `、`1. `：`- 临时到访的现场补登。` 写 `'临时到访的现场补登。'`，整项删掉时记号一起走。有序列表的号不改写（预览照样按顺序显示）。
- `reorder` 只在列到的几节原来占的位置之间换，没列的原地不动：把一节提到最前，它越过的每一节都要列上。
- 几组改动压在一起时：删的并在一起；落在删掉范围里的换字作废；别的重叠报错。

## 例子一：语气和长短

一篇发布周报：本周结论、背景、风险、下周计划、附录。

```json
{
  "title": "周报的语气和长短",
  "controls": [
    {"id": "tone", "kind": "choice", "label": "语气", "value": "official", "options": [{"value": "official", "label": "官方"}, {"value": "casual", "label": "口语"}]},
    {"id": "brief", "kind": "slider", "label": "详略", "ends": ["详细", "精简"], "min": 0, "max": 1, "step": 0.01, "value": 0}
  ]
}
```

```js
function (inputs, artifact, kit) {
  return kit.rewrite([ // 一行一处话；每种语气从长到短，'' 是删掉；at 是滑块走到哪里换短的
    { official: '离线模式可以按原计划在下周四发布。', casual: '离线模式下周四照常发。' },
    { official: ['剩下两个风险都有兜底办法，不需要额外加人。', ''], casual: ['还有俩风险，都有后手，不用加人。', ''], at: 0.9 },
    { official: ['这周两处都改完了，复测超时率降到千分之二以下。', '两处已改完，超时率低于千分之二。'], casual: ['这周俩都修好了，再一测超时不到千分之二。', '俩都修好了，超时不到千分之二。'], at: 0.5 },
    { official: ['顺手清理了三个没人用的旧接口。', ''], at: 0.2 }, // 没写 casual：语气怎么换都是这一句
    { official: ['回滚脚本还没有在预发环境完整演练过。', '回滚脚本尚未完整演练。'], casual: ['回滚脚本还没在预发上完整跑过。', '回滚脚本还没完整跑过。'], at: 0.6 },
    { official: ['发布后值班两天，每天下午同步一次指标。', ''], casual: ['发完盯两天，每天下午对一下数。', ''], at: 0.4 },
  ], {
    tone: inputs.tone === 'official' ? null : inputs.tone, // 停在打开时的值：保持文里现在的语气
    brief: inputs.brief, // 0：保持现在的长短
  });
}
```

- 一行一处话（一句或一段），原文照抄。名字（`official`、`casual`）就是 `choice` 的取值。长短只有一种的直接写字符串。
- `at` 不写就把 0 到 1 平分；三种长短给两个数 `[0.3, 0.8]`。`brief` 只会换到这一行里排在后面的写法，不换回前面的；后面那句是不是真的更短看你写的，脚本不数字数。
- 这一行没写要的语气，沿用现在那种。一种写法也认不出的行（删过了、人改过）不动；原文抄错试跑会报。几种语气某一种长度写得一样没关系：分不出时跟多数行的语气。
- 标题行写 `'## 调整原因'`，不带序号（沿用文里的）。只有语气或只有长短也能用，另一个不给。

## 例子二：先说什么

一篇改造方案：背景、可选的方案（列了三条）、建议、附录。批注是「老板只看前两段」：把建议那一节提到最前。

```json
{
  "title": "方案先说什么",
  "controls": [
    {"id": "lead", "kind": "choice", "label": "开头", "look": "cards", "value": "background", "options": [{"value": "background", "label": "按原顺序"}, {"value": "advice", "label": "建议先行", "note": "只看开头也知道要做什么"}]}
  ]
}
```

```js
function (inputs, artifact, kit) {
  if (inputs.lead === 'background') return [];
  // 原话只说「方案三」，提到前面时读者还没看到它是什么，补全。
  const said = kit.wording({ short: '建议采用方案三。', full: '建议采用方案三：客户端把图片分片直传到对象存储。' }, 'full', { skip: true });
  return kit.after(said).reorder(['建议', '背景', '可选的方案']);
}
```

- **挪到前面的话要能单独读懂**：「方案三」「上述问题」「因此」在原处读得通，提前了就要补一句。
- 补句用 `wording` 给长短两种，别用 `replace`：采纳后重开，文里已经是长的那句，`replace` 找不到原话会报错。

几个控件放在一块面板里时，换字和删减先拼起来，再在改完的样子上接着改（`ROWS` 照例子一给这篇写，`appendix` 是个 `toggle`）：

```js
const words = kit.rewrite(ROWS, { tone: inputs.tone === 'official' ? null : inputs.tone, brief: inputs.brief });
const edited = kit.merge(words, inputs.appendix ? [] : kit.drop('附录')); // 同一份文字上算的用 merge
if (inputs.lead === 'background') return edited;
const next = kit.after(edited);
// 补全的这一句不放进 ROWS（要跟着换语气的话，按语气各备一句补全的）。
const said = next.wording({ short: '建议采用方案三。', full: '建议采用方案三：客户端把图片分片直传到对象存储。' }, 'full', { skip: true });
return next.after(said).reorder(['建议', '背景', '可选的方案']);
```

## 先自己试一遍

在会话工作目录里跑，脚本写本技能目录下的全路径，几个文件的路径就和交给 `propose` 的一样。要 Node 20 及以上（`node` 自己起不来就换一个装好的）。

```bash
node <本技能目录>/scripts/try-proposal.mjs 方案.json 文档.md --compute 函数.js
node <本技能目录>/scripts/try-proposal.mjs 方案.json 文档.md --compute 函数.js --inputs '{"brief":0.6}' --full   # 一组的改前改后，加全文
```

「要改的地方」退出码非 0，改完才能交：默认取值就有改动；`cut`、`drop`、`rewrite`、带 `skip` 的 `wording` 指的东西文里没有；算出错；控件怎么调都没效果；人改过或刚采纳的字被写回旧的；预设写错；标题下面空了、列表或表格断了、代码块没合上。

「注意」退出码仍是 0：

- 要改：缺 `when`（抄它给的）；「采纳过…之后再调…会算不出来」（人采纳一次，面板就坏了）。
- 可以不改：手机上只高出十来点（高度是估的），控件又都是人要的；高得多才删选项说明、预设或控件。有序列表跳号、表格只剩表头、连着空行，看一眼改后的文字没问题就行。「时间到了」「组合太多」只是说有几种没试。通不通顺脚本看不出来，改后的样子自己读一遍。
