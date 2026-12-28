# 这些图从哪来

都很小，单测用。大的真文件不放仓库。

**`basn*.png`、`ibasn*.png`、`ft*.png`**：PngSuite，Willem van Schaik，1999、2011、2012。许可原话：「Permission to use, copy, modify, and distribute these images for any purpose and without fee is hereby granted.」取自 `pnggroup/libpng` 的 `contrib/pngsuite/`（libpng16 分支）。名字里 `n0` 灰度、`n2` RGB、`n3` 查色表、`n4` 灰度带透明、`n6` RGBA，后面是位数；开头多个 `i` 的是隔行的同一张。

**`*.jpg`**：自己造的，17 × 33 的随机色块加噪点。底图用 ImageMagick 的 `plasma:red-blue` 加 `+noise Gaussian`，再用 libjpeg-turbo 3.2.0：

| 文件 | 怎么造的 |
| --- | --- |
| `plain-444` `-422` `-420` `-440` | `cjpeg -quality 88 -sample 1x1`、`2x1`、`2x2`、`1x2` |
| `progressive-444` `-420` | 上面的过一遍 `jpegtran -progressive` |
| `progressive-440-restart` | 再加 `-restart 3B` |
| `progressive-420-fine-restart` | `jpegtran -scans … -restart 2B`，亮度分四次、色差分两三次逼近 |
| `progressive-422-apart-restart` | `jpegtran -scans … -restart 2B`，三个分量全分开扫，不逼近 |
| `plain-420-apart` | `jpegtran -scans …`，普通式，三个分量各扫一次 |
| `progressive-gray`、`-restart` | `cjpeg -grayscale -quality 80 -progressive`，后一份加 `-restart 5B` |
