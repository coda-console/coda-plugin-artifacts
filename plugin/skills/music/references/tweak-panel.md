# 给人几个方案听着挑

一块面板有几个控件，人拨一下就听到变样，点「采纳」才写进工程，一次算一步，撤一次全退。拨的时候不经过你，全由你事先写好的 `compute` 算。

给：人说「给我几个剪法」「我自己听听看」「哪种好我拿不准」，或批注带 `wants: "panel"`。不给，直接改：说得清哪几拍的，「把 8 到 16 拍剪掉」。**单条录音没有面板**，只给工程（`.dawproject`）。

## 挑哪几样

**一块面板一件事，一个 `choice` 摆两三个方案最好**：头一项是「原样」，别的各是一种剪法，名字说得出听起来差在哪（「少一遍副歌」「副歌提前」），`note` 里写动了哪几小节。要调多少的再加一根滑杆。最多四颗。

| 人想挑 | 控件 | `compute` 里 |
| --- | --- | --- |
| 怎么剪、怎么排 | `choice`，头一项「原样」回 `[]` | `kit.剪(地址)`、`kit.挪(地址, 到哪)`，几串摆在一个数组里就是一个方案 |
| 从第几拍剪起、剪几拍 | `stepper` 或 `slider`，步长是一小节或一拍 | `` kit.剪(`曲.dawproject@3#time[${from}b:${to}b]`) `` |
| 哪条轨大点小点 | `slider` 0～2，步长 0.05，`value` 是 1（原样） | `kit.音量('tracks/drums', inputs.drums)` |
| 要不要这条轨 | `toggle` | `kit.静音('tracks/drums', inputs.off)` |

做不了的别摆上去：音符、插件、淡入淡出、速度改不了；有自动化管着音量的轨，音量改不了（`read` 的 `lacks` 里写着）。

## 写法

面板是一份 JSON `{ title, controls, presets? }`，加一个函数 `compute`，放单独一个文件。`title` 八个字以内。控件都有 `id`、`kind`、`label`、`value`；手机上带说明的选项连「原样」放得下三个；`value` 是**现在的样子**，打开面板什么都不变。

| `kind` | 另有 | 取值 |
| --- | --- | --- |
| `choice` | `options: [{ value, label, note? }]` `look?: "cards"`（带说明时用） | 选中的 `value` |
| `slider` | `min` `max` `step` `unit?` `ends?: [左, 右]` | 数 |
| `stepper` | `min` `max` `step?` | 整数 |
| `toggle` | | 真假 |

- `compute(inputs, artifact, kit)` 回一组改动，几串 `kit` 的回答摆在一个数组里就行，次序就是做的先后。要同步返回；没有网络、计时器、`console`，不能出现 `import` 这个词。
- 只在另一个取某值时有用的写 `"when": { "id": "pick", "is": ["cut"] }`。
- `presets` 最多 4 个：`{ "label": "伴奏退后", "inputs": { "drums": 0.6, "bass": 0.8 } }`。
- 只有音量、静音的面板可以带 `start`（`function (artifact, kit) { … }`，另一个文件），照现在的样子答各控件停在哪：`return { drums: kit.现在('tracks/drums').音量 }`。剪、挪的面板不带。

## `kit`

| 方法 | 做什么 |
| --- | --- |
| `剪(地址)` | `time[…]` 剪掉这一段，后面往前合；`tracks/…`、`clips/…` 只剪那几条，那里空着 |
| `挪(地址, 到哪)` | 到哪写一刻的地址，或 `'end'`（最后）。`time[…]` 是插到那一刻前面；几条轨的盖到那一刻起一样长的一段上 |
| `音量(轨, 倍数)` | **原来的几倍**，1 是原样，不是再乘。轨写 `'tracks/drums'`、`'tracks/drums+bass'` 或一组 |
| `静音(轨, 要不要)` | 不写第二项就是静音 |
| `现在(轨)` | `{ 音量, 静音 }`，给 `start` 用 |

中文名可以直接拆出来用：`const { 剪, 挪, 音量, 静音 } = kit`。

**地址照 `read` 给的整行抄，带上版本**：`曲.dawproject@3#time[8b:16b]`。

- 说的永远是第 3 版的那几拍。面板开着时别人剪了前面，采纳进去也还落在原来那几拍，不用你管。
- 一个方案里几步都照同一版写，不用算前一步做完以后的拍数。
- **带拍数的地址没写版本的交不上**（调音量、静音的 `tracks/…` 不用写）：读完到交面板之间你自己也可能剪过一刀，没有版本就说不准是哪几拍，猜错了落错拍。`compute`、`start`、选项里都一样；挪到哪的那一刻不写版本照挪的那一头。
- 一条地址只能指连着的一段。要先剪再挪同一段、两步碰同一处的，想清楚再给。

方案里有一步做不了（那几拍刚被人剪掉、没有这条轨），人会看到是第几步、为什么，整个方案不画也不写。

## 例子一：三种剪法

```json
{
  "title": "副歌怎么剪",
  "controls": [
    { "id": "pick", "kind": "choice", "label": "剪法", "look": "cards", "value": "now", "options": [
      { "value": "now", "label": "原样" },
      { "value": "short", "label": "少一遍副歌", "note": "剪掉第 5～6 小节" },
      { "value": "late", "label": "副歌放最后", "note": "第 5～6 小节挪到结尾，贝斯托一把" }
    ] }
  ]
}
```

```js
function ({ pick }, artifact, { 剪, 挪, 音量 }) {
  const chorus = '曲.dawproject@1#time[16b:24b]';
  if (pick === 'short') return 剪(chorus);
  if (pick === 'late') return [挪(chorus, 'end'), 音量('tracks/bass', 1.2)];
  return [];
}
```

## 例子二：两条轨多大声

```json
{
  "title": "鼓和贝斯",
  "controls": [
    { "id": "drums", "kind": "slider", "label": "鼓", "ends": ["没有", "两倍"], "min": 0, "max": 2, "step": 0.05, "value": 1 },
    { "id": "bass", "kind": "slider", "label": "贝斯", "ends": ["没有", "两倍"], "min": 0, "max": 2, "step": 0.05, "value": 1 }
  ],
  "presets": [{ "label": "伴奏退后", "inputs": { "drums": 0.6, "bass": 0.8 } }]
}
```

```js
function (inputs, artifact, kit) {
  return [kit.音量('tracks/drums', inputs.drums), kit.音量('tracks/bass', inputs.bass)];
}
```

```js
function (artifact, kit) {
  return { drums: kit.现在('tracks/drums').音量, bass: kit.现在('tracks/bass').音量 };
}
```

## 先自己试一遍，再交

1. 在工作目录里写 `面板.json` 和 `算.js`（带 `start` 的再写 `起点.js`），各就一个函数，JSON 里不再写它们。
2. 跑：

   ```bash
   node <本技能目录>/scripts/try-proposal.mjs 面板.json 曲.dawproject --compute 算.js
   ```

   它把每个选项、滑杆的两端和中间、预设都试一遍，每一步收不收、写不写得进工程都问到。「要改的地方」必须改完；「注意」看情况。看某一组做了哪几步，加 `--inputs '{"pick":"short"}'`。好不好听它听不到。改过几步的工程，它照磁盘上那份算：片段地址会对不上，改用 `tracks/…[起:止]`；几倍都从 1 起，页面上照工程里现在的倍数起，代码不用改。
3. 交：`artifact_propose`，`proposalFile`、`computeFile`、`startFile` 填这几个文件（`title`、`controls` 在文件里，不再另给）。回一条批注的给 `thread`（条目编号，等于报了「已处理」，不用再 `reply`）；没有批注的给 `at`：要动的那一段。`say` 一句话，说几个方案差在哪。交完几个文件可以删。

交了以后：同一件事接着在同一个 `thread` 上给，新的换掉旧的。人采纳了，你下次读写的回答里带 `adoptNotice`；算不出来的带 `troubleNotice`，照报错改好再交一次。
