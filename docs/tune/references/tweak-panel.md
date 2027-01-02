# 调参面板的写法

什么时候给、控件怎么起编号，见 [SKILL.md](../SKILL.md)。这里是字段和一个能直接交的例子。

## 入参

`coda-artifacts_artifact_propose({ file, at, say, title, controls, compute, start?, presets? })`

- `at`：参数名的数组，新开一条批注；回在已有批注上改用 `thread`。两个给一个。
- `say`：可以不写，不写就用 `title`。写就一句、二十来个字，说怎么用或为什么给；面板上写着的不重复。带 `thread` 时它就是给那条批注的回复。
- `title`：八个字以内，几块面板的名字排成一行。
- `compute`、`start`：都是**一段函数源码，写成字符串**，不是函数，也不是文件名。源码里有 `//` 注释时换行（`\n`）要留着。
- 嫌转义麻烦就分文件写在会话工作目录里：`proposalFile`（JSON，放 `title`、`controls`、`presets`）、`computeFile`、`startFile`（各放一个函数），代替上面那几项。

## 控件

1 到 3 个为宜，最多 8 个。

| `kind` | 字段（另有 `id`、`label`、`when?`） | 取值 | 管什么参数 |
| --- | --- | --- | --- |
| `slider` | `min` `max` `step` `unit?` `ends?: [左, 右]` `value` | 数 | 数；抽象的程度用 0 到 1 |
| `stepper` | `min` `max` `step?` `value` | 整数 | 个数：几条命、几个敌人 |
| `toggle` | `value` | 真假 | 真假 |
| `choice` | `options: [{ value, label, note? }]` `look?: "cards"` `value` | 选中的 `value` | 只能填几种的字，或几档 |
| `color` | `swatches: [{ value, label, asIs? }]` `value` | 选中的 `value` | 颜色（写成 `"#ff8800"` 这样的字） |
| `text` | `maxLength` `placeholder?` `value` | 字符串 | 随便写的字；手机小窗里打不了 |
| `pad` | `x` `y`（各 `{ "ends": [左, 右] }`）、`value: { x, y }`，都是 0 到 1 | `{ x, y }` | 两个方向的抽象程度 |
| `seed` | `value` | 整数，每按「换一版」加一 | 随机种子 |

- `id` 是字母开头的字母、数字、下划线，最长 40。参数名不是这样的（中文、带 `-`），另起一个编号，用 `start` 回答它现在是多少。
- `min`、`max` 要包得住现在的值，两头留到「明显过了」，人才试得出边界。
- `choice`、`color` 的 `value` 必须是其中一项。同名的，把文件里现在的值也列进去；各项的类型和参数一样（参数是 `"2"` 就别写 `2`），不然画面不认。
- `"when": { "id": "trail", "is": [true] }`：另一个 `choice` 或 `toggle` 是这些值时这个才有用，否则置灰；看 `slider`、`stepper` 用 `"above": 0`。置灰的取值照样传给 `compute`。

## 预设

`presets: [{ "label": "轻飘飘", "inputs": { "gravity": 1200, "height": 140, "crisp": 0 } }]`，最多 4 个。

- `inputs` 的键是**控件的 `id`**，不是参数名（同名的那几个恰好一样）；值和那种控件的取值一样。
- **每个控件都写上**：没写的会跳回 `value`，不是停在人现在拨的地方。
- 键写错的、超出 `min`、`max` 的不报错：前者当没写，后者收到边上。交之前自己对一遍。

## `compute(inputs, artifact, kit)`

`inputs` 是 `{ 控件 id: 取值 }`，每个控件都有。回答一组改动的数组，用 `kit` 拼，几组用 `...` 接起来；什么都不改回答 `[]`。

| `kit` | 做什么 |
| --- | --- |
| `kit.get('gravity')` | 文件里现在的值；没有这个参数是 `undefined` |
| `kit.set({ gravity: 2000, trail: false })` | 改成这些值，和现在一样的不写。名字写错会在文件里多出一个参数 |
| `kit.toward({ shake: 6 }, t)` | 从现在的值往目标走 t 成，0 是不动、1 是到头；只认数，别的报错 |

- 要整数的，`set` 之前自己 `Math.round`；`toward` 走到一半会带小数，页面用的时候取整。
- 要当场回答（不能 `async`），没有网络、页面、计时器，也问不到现在几点；源码里不能出现 `import` 这个词，注释里也不行。每次算在 250 毫秒以内才跟手，5 秒没算完会被停掉；`compute` 和 `start` 合起来 48 KB。

## `start(artifact, kit)`

回答 `{ 控件 id: 现在该停在哪 }`，只写和参数不同名、又算得出来的；同名的不用写。规矩和 `compute` 一样，能用的也一样，这里只用 `kit.get`。认不出就别写那一项，控件停在 `value`。

## 例子

重力、跳多高、爽快程度。整个就是入参，参数文件是 SKILL.md 里那一份（现在跳高约 107）：

```json
{
  "file": "feel.tune",
  "at": ["gravity", "jumpSpeed"],
  "say": "拖着试试，满意了点「采纳」。",
  "title": "跳跃手感",
  "controls": [
    { "id": "gravity", "kind": "slider", "label": "重力", "min": 800, "max": 3200, "step": 50, "value": 1800 },
    { "id": "height", "kind": "slider", "label": "跳多高", "min": 60, "max": 180, "step": 1, "value": 107 },
    { "id": "crisp", "kind": "slider", "label": "爽快", "min": 0, "max": 1, "step": 0.05, "ends": ["稳", "爽"], "value": 0 }
  ],
  "compute": "(inputs, artifact, kit) => [\n  // 改重力时保住跳的高度：起跳速度跟着算。\n  ...kit.set({ gravity: inputs.gravity, jumpSpeed: Math.round(Math.sqrt(2 * inputs.gravity * inputs.height)) }),\n  ...kit.toward({ coyote: 0.14, shake: 6, hitstop: 0.07 }, inputs.crisp),\n]",
  "start": "(artifact, kit) => ({ height: Math.round(kit.get('jumpSpeed') ** 2 / (2 * kit.get('gravity'))) })",
  "presets": [
    { "label": "轻飘飘", "inputs": { "gravity": 1200, "height": 140, "crisp": 0 } },
    { "label": "利落", "inputs": { "gravity": 2800, "height": 100, "crisp": 0.6 } }
  ]
}
```

`gravity` 和参数同名，自己跟着文件走；`height` 不是参数，靠 `start` 算；`crisp` 是抽象的，0 就是现状。
