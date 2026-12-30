# 写层的细处，和存不回去的图

`SKILL.md` 里只留了平时够用的，细处在这里。

## 字占多大

宽是最长一行的字数 × `size`（英文、数字按 0.6），往上到 `at` 的 y 减 0.86 × `size`，往下 0.1 × `size`。这是估的，准的看写完以后的 `boxes`。

## 几种调色各写什么

`tone` 不够用再换。每一种里点到的几样都要写，`curves` 除外，它有一条就行。

- `curves`：`rgb` `red` `green` `blue`，各 2～16 个 `[进, 出]`。
- `levels`：`black` `white` `outBlack` `outWhite`。
- `white balance`：`warm` `tint`。
- `hue/saturation`：`hue` −180～180、`saturation` `lightness`。
- `brightness/contrast`：`brightness` `contrast`。
- `black & white`、`invert`：只写 `type`。

**圈多细**：点 3～200 个，沿着边走一圈，8～20 个多半够。`feather` 太小看得出边。

## 先后

新的放在最上面。**调色作用在它下面的所有层上**：图上已经有字、只想调照片，就要放到字的下面。

`read` 带 `ids` 取 `photo` 和它上面那层的 `place.ord`，写一个排在两者中间的：`"place": { "in": null, "ord": "3" }`。`ord` 按字符串比，只有数字，末位不是 0：`"1"` 和 `"5"` 中间写 `"3"`，`"1"` 和 `"2"` 中间写 `"15"`。

## 存不回去的图

`read` 的 `problem` 是 `read_only` 时一样都写不进：

- `saveAs: true`（HEIC、四色 JPG）：**先另存一份 PNG 再改**。在 macOS 上自己转：`sips -s format png 小猫.heic --out "小猫 2.png"`，先看清没有同名的；不是 macOS 就请人点「另存一份」。之后改那份，回复里写明改的是哪一份、原来那张没动。
- `saveAs: false`：太大、动图、更新的版本改过。把 `message` 告诉人，不硬来。

能改、但存回去会变样的，`note` 说了变什么。`.webp` 第一次改之前都告诉人：存回去是无损的，文件会大不少。
