# 公共时间线

音乐、视频共用的一份计算：原件加上记着的几步，算出现在的样子；人和助手说的一处现在在哪。纯函数，页面和模块用同一份，不引 `node:`。不认识任何一种文件，也不放声音。

**位置和改动都记在原件上，现在的样子每次重放出来。** 所以撤一步就是去掉那一条记录，别的一个字不用改；批注不用跟着挪。

| 文件 | 做什么 |
| --- | --- |
| `q.mjs` | 数：六位小数、区间、一段对一段、拍和秒。舍入只在这里 |
| `plan.mjs` | 重放：`project`，只要几条轨的先 `sliced`；片段的编排时间和素材时间互换：`materialOf` |
| `record.mjs` | 记一步：`record`；撤、重做之前问能不能做：`held` |
| `split.mjs` | 去掉几步以后，原来连着的现在分在几处：`split` |
| `pair.mjs` | 两版哪段对哪段：`pair`；换了原件照凭据换算：`across`；两版合成一根轴：`joined`、`onJoined` |
| `differ.mjs` | `pair` 的回答归拢成人看的几处：`differences`；交给 `joined` 的凭据：`timeEdges` |
| `places.mjs` | 三问 `placesFor`；页面用的 `resolve`、`hearing`、`reveal`、`under`；两边都用的 `keyOf` |

## 只有一种算法

**「对应」**是一个对象，上面两项是区间，说同一样东西在两根轴上各在哪。一共四根轴：

- `was`：内容在原件编排里的哪一段。内容凭「哪个片段、`was` 的哪一刻」认，挪到哪都不变。
- `on`：它现在摆在原件时间的哪一段。没挪过的和 `was` 一样。
- `now`：现在的时间。
- 素材时间：录音里的哪一秒。

重放、反查、比两版、换原件，都是把对应收窄、接起来（`narrow`、`through`、`without`）。一刻当成从它起最小的一格（`0.000001`），所以没有「点」的另一套算法，切点自然归右边。

## 给进来的

```ts
type Q = number        // 原件那根轴的单位（拍或秒），最多六位小数；加减完就归到六位，直接比大小
type Span = [Q, Q]     // 含起不含止，不空
type T = { src, unit: 'b' | 's', length: Q, tempo: [Q, 每分钟几拍, 'hold' | 'line'][], tracks: { key, name, up? }[],
           clips: { key, track, at: Span, media?, in, out, loop?: Span, stretch? }[] }
```

- `tempo`：`hold` 是到下一点都这么快，`line` 是匀着变到下一点（照轴上的单位匀：按拍的照拍数，按秒的照秒）。同一刻可以有两点：前一段变到这儿，后一段从这儿起。空着的当 120。
- `in`、`loop` 是素材时间：有录音的按秒，没有录音的（音符）按原件的轴。循环的第一遍从 `in` 放到 `loop[1]`，往后每遍从 `loop[0]` 放到 `loop[1]`。
- `stretch`：**轴上走一个单位，素材走几秒**（按拍的就是每拍几秒）。不写就是原速，快慢由速度表定。
- `in`、`out`、`loop`、`stretch` 是素材那一侧的数，照双精度原样给，**不归到六位**，这里也不舍；只有 `at`、`length`、`tempo` 里的时刻是 Q。整遍放完的循环，最后一遍正好停在 `at[1]`，由给 `T` 的那头对准。
- 片段的先后就是叠放的先后，后面的在上面。

## 改动

```ts
type When = { at: Q } | { start: Q, end: Q }
type Part = { time: When, track?, clip?, pass? }   // 没写轨：大家的时间。有轨有片段：那一截内容。有轨没片段：那条轨上空着的时间
type Seat = { part: Part, at: Q }                  // 一截内容，和它从哪一刻摆起
type Row  = { track, parts: Seat[] }               // 一条轨要铺的；at 从落处开头数起，没写到的是空白
type Edit = { src, id, order: [次序号, 批内序号], hid: Seat[], op }
  op: { cut: Span[] } | { move: Span[], before: Q | 'end' } | { clear: Part[] } | { paste: Row[], onto: Span[] }
```

`cut`、`move` 是全部的轨，动时间；`clear`、`paste` 是几条轨，动内容。内容不换轨。几段都照动手时看到的次序，不排。`hid` 是这一步当场盖掉、剪掉的内容，`at` 是它当时在原件的哪一刻。

重放的次序是定死的：先照先后做只动几条轨的，再照先后做全轨的挪，最后一起去掉全轨剪的。先后比次序号、批内序号、编号（照字符比）。

```ts
project(t, edits) → Plan
type Plan = { src, length, tempo,                          // tempo：现在的速度表，写法同 T
  toNow(Span[]) → Span[], toThen(Span) → Span[],           // 大家的时间：原件 ↔ 现在。toNow 排好并好；toThen 照看到的次序
  lanes: Map<轨, { clip, pass?, was: Span, now: Span }[]> } // 每条轨现在放着什么，照现在的先后
record(plan, { do: 'cut' | 'move', time, tracks?, to? }, id, edits) → Edit | null
held(t, was, next) → { by: 编号 | null, track, at: Span }[] | null
split(t, was, next) → { tracks, now: Span[] }[]
```

- `record`：全轨挪的 `to` 是「插到现在第几刻前面」，几条轨的 `to` 是落处的开头。选全了轨等于没写 `tracks`。原地不动、什么都没动着回 `null`，越界的、没有的轨抛 `invalid`。
- `held`：撤、重做问的是同一句——少了的每一截，**动完以后是谁把它弄没的**。是别的步，就是那一步占着；正是放回来的这一步，占着的是那截内容自己，`by` 是把它放到那里的那一步，没动过的是 `null`。`at` 是占着的原件时刻，不是内容老家。
- `split`：内容一拍没丢、只是不挨着了的，给人说一句用，不拦。去掉之前就分开的不算，只被补回来的东西隔开的也不算。
- 拍号、标记这些挂在时间上的，照 `toNow` 换。

## 一处

```ts
type L = { whole: true } | ({ src, tracks: 键[] } | { src, clip: 键 } | { src, parts: Part[], box? }) & { as? }
```

`as` 只有换过原件、又有凭据的才有：`{ src: 新的, tracks | clip | parts, sure?: 'likely' }`，是照凭据换算过的那一处。当初的一个字不动，所以原件换回来就还是它，不拿推过的再推。照哪一份原件说，就用哪一份：都对不上是说不准。

地址照写明的那一版的**现在**写，方括号里 `b` 是拍、`s` 是秒，片段里的是素材时间。`tell` 写完先照这一版读回来，和原来是同一处才给 `path`；断成几段、中间插了别的、有一截剪掉了的，都不给，只在 `note` 里说在哪几段、少了多少。推的、说不准的也不给。素材秒写到读回来逐位相等为止，所以可能多于六位。

`placesFor({ index, evidence, names: { whole, clip(键, documents) }, framed? })` 回三问。它认三种文档：`timeline`（交给 `index`，只要求有 `src`）、`tracks/<键>`（只看 `gain`、`mute` 变没变）、`edits/<编号>`。`framed` 是有画面的格式，收 `[横,纵,宽,高]`。

## 比两版

```ts
type Edge = { from: Part, to: Part | null, points: [旧, 新][], why, sure?: 'likely', changed?: 哪几样[] }
type Spot = { track?, clip?, at: Span }            // 没写轨的是大家的时间；at 是那一版的现在
type Delta = { was: Spot | null, now: Spot | null, sure?: 'likely' | 'guess', moved?: true, changed? }[]
pair(a: Plan, b: Plan, proof?: Edge[]) → Delta
```

- `Edge`：`points` 从头到尾成对的分界点，段内均匀，段间可以调次序；`to` 是 `null` 才是确证没了。两条凭据争同一截，那一截都不算。说着时间、说着一条轨的空处，也要各自的凭据。
- `Delta`：两边都有是还在，只有 `was` 是没了，只有 `now` 是新来的；`guess` 是没凭据，不能当成没了或新来的。`moved` 是内容离开了它原来待的那一刻，跟着大家平移的不算。

```ts
joined(proof: Edge[], was: Plan, now: Plan) → { kind: 'both' | 'cut' | 'new' | 'unsure', at: Span, was: Span | null, now: Span | null }[]
onJoined(rows, 从哪根, 到哪根, x) → { row, x: Q | null } | null   // 三根：'at'、'was'、'now'
differences(pair(…)) → { kind: 'gone' | 'more' | 'moved', tracks?, was: Span | null, now: Span | null }[]
```

- `joined`：两版的时间依次排在一根轴 `at` 上，各自一刻不漏、一刻不重，照新版的先后；剪掉的插在它前面那一截的后头。从凭据算出来，不存。
- 同一份原件的两版，把 `pair` 说的「大家的时间」那几条当凭据交给 `joined`（`timeEdges`）：切过去停在哪，和标出来的是同一份。
- `differences`：没写 `tracks` 的是全部的轨一起；跟着大家的时间一起没了、多了的，不在轨上再说。全部轨换了先后的，加起来最长的那一串算没挪。说不准的不在里头。

## 页面

```ts
resolve({ from, scale, rows: { track, top, bottom }[], snap? }, { x?, y? }, plan) → L[]   // x、y 是一个数或 [从, 到]，像素
hearing(plan, { at?, loop?, solo? }) → detail                                             // 说一句时怎么听着的，照原处记
under(l, src) → 当初那一份 | as | null                                                     // 照原件 src 说，用哪一份说法；都对不上是 null
keyOf(l, src) → 一串                                                                       // 比是不是同一处就比它：照 under 取的那份说法，推的和准的一样算；说不准的、整份的比原文
reveal(l, plan, detail?) → { targets: { track?, clip?, now }[], view?: { at?, loop?, solo? }, reason? }
```

`resolve`：不给 `y` 是标尺上的（所有轨），不给 `x` 是轨头上的（整条轨）；点一下，先是那里的片段，再是那一刻。

## 怎么测

`test/timeline-examples.test.mjs` 是设计稿的例子，数照原文抄；`timeline-places.test.mjs` 是地址、跟一步、页面；`timeline-random.test.mjs` 随机跑，两份裁判另写、不引这里的东西。多跑：`TIMELINE_ROUNDS=20000 TIMELINE_SEED=1`。
