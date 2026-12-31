# 写层的细处，和存不回去的图

`SKILL.md` 里只留了平时够用的，细处在这里。

## 字占多大

宽是最长一行的字数 × `size`（英文、数字按 0.6），往上到 `at` 的 y 减 0.86 × `size`，往下 0.1 × `size`。这是估的，准的看写完以后的 `boxes`。

## 只动暗处、亮处、一种颜色

都写在 `tone` 里，和必写的四样并排：−100～100，不动的不写，`null` 是去掉。

| 人要的 | 写 | 从多少起 |
| --- | --- | --- |
| 暗处看得清 | `shadows` 正的 | 50；黑毛、夜景 80～100。纯黑的还是黑，所以不发灰。颜色会跟着浓一点，嫌浓就 `saturation` −10 |
| 天、窗边、浅色的墙沉一点 | `highlights` 负的 | −40。亮的那一片连中间一起沉，纯白的还是白；只想把最白的压灰用 `curves`，见 asks.md「压住过亮」 |
| 整张鲜艳一点 | `vibrance` | 40，本来就艳的 20。淡的多加、艳的少加；用 `saturation` 加，艳的会先糊成一片 |
| 只动一种颜色 | `reds` `yellows` `greens` `cyans` `blues` `magentas` | `saturation` 30，`lightness` ±8，`hue` 不过 ±15 |

- 一种颜色三个数：`hue` 正的，红往黄、黄往绿、绿往青、青往蓝、蓝往洋红、洋红往红；`saturation` 浓淡；`lightness` 明暗。没写的当 0；改已有的，没写的不动。
- **天多半在青和蓝中间，两种一起写**，只写一种会偏色：`"cyans": { "hue": 10, "saturation": 30, "lightness": -8 }, "blues": { "hue": 0, "saturation": 30, "lightness": -8 }`。草、树叶同理，是黄和绿。
- **先不圈**：照颜色挑，房顶、树枝的边比圈的准；`shadows` `highlights` 自己认暗处、亮处。
- **别处也有这种颜色、又不许动的，才圈**（天和海、蓝天前的蓝衣服）：两处先各 `read` 一下 `mean`，颜色一家的就给这一层加 `area`，沿着边描：清楚的边（海平线、桌沿）`feather` 写 2～4，宽了边上留一道；毛边（树梢、头发）10～20。做完把圈外面那处再 `read` 一次，数没变才算对。
- 几乎没颜色的（白天、灰墙）照颜色调不动：圈起来，用 `warm`。

## 几种调色各写什么

`tone` 不够用再换。每一种里点到的几样都要写，`curves` 除外，它有一条就行。

- `curves`：`rgb` `red` `green` `blue`，各 2～16 个 `[进, 出]`。
- `levels`：`black` `white` `outBlack` `outWhite`。
- `white balance`：`warm` `tint`。
- `hue/saturation`：`hue` −180～180、`saturation` `lightness`。
- `brightness/contrast`：`brightness` `contrast`。
- `black & white`、`invert`：只写 `type`。

**圈多细**：点 3～200 个，沿着边走一圈，8～20 个多半够。`feather` 太小看得出边；正好描在一条清楚的边上的反过来，要小（2～4）。

圈里不动、外面全调，加 `"invert": true`：描的还是里面那一圈，不用绕着画布画。去掉它写 `null`。

## 只留一块

把主角抠出来：`area` 写给原图，圈外面就不露了。照片还是整张留着，随时回得来。

```json
{ "op": "update", "path": "layers/photo", "patch": { "area": { "type": "polygon", "points": [[470, 320], [730, 325], [760, 560], [600, 660], [440, 550]], "feather": 2 } }, "ifMatch": "<读到的 hash>" }
```

- 点要贴着轮廓描，30～80 个，分几段带 `area` 放大了看；`feather` 1～3，毛的边 4～8。人圈过的写 `"area": { "item": "<条目编号>", "feather": 2 }`，人圈的比你描的准：轮廓复杂的，先请人圈。
- 圈外面：PNG、WebP 是透明的，要一种底色就写 `frame` 的 `fill`（[crop.md](crop.md)）。JPG 总是白的，换不了：`fill` 只管加出来的边和空角。要换成别的背景，见 [asks.md](asks.md)「换个背景」。
- 别的层照旧盖在整个画面上，落在空处的也在。`"area": null` 回到整张。
- 小图也收 `area`，只露那一块。`about` 只有两种：不写是圈着照片，小图怎么挪，露的都是照片上那一处；写 `[{ "layer": "<它自己的编号>" }]` 是圈着自己，跟着它挪、跟着变大变小。字不收。

## 先后

新的放在最上面。**调色作用在它下面的所有层上**：图上已经有字、只想调照片，就要放到字的下面。

`read` 带 `ids` 取 `photo` 和它上面那层的 `place.ord`，写一个排在两者中间的：`"place": { "in": null, "ord": "3" }`。`ord` 按字符串比，只有数字，末位不是 0：`"1"` 和 `"5"` 中间写 `"3"`，`"1"` 和 `"2"` 中间写 `"15"`。

## 存不回去的图

`read` 的 `problem` 是 `read_only` 时一样都写不进：

- `saveAs: true`（HEIC、四色 JPG）：**先另存一份 PNG 再改**。在 macOS 上自己转：`sips -s format png 小猫.heic --out "小猫 2.png"`，先看清没有同名的；不是 macOS 就请人点「另存一份」。之后改那份，回复里写明改的是哪一份、原来那张没动。
- `saveAs: false`：太大、动图、更新的版本改过。把 `message` 告诉人，不硬来。

能改、但存回去会变样的，`note` 说了变什么。`.webp` 第一次改之前都告诉人：存回去是无损的，文件会大不少。
