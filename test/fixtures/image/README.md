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

**`*.heic.gz`**：真的 HEIC 只留盒子，画面的字节全抹成 0 再压，所以打不开，只用来考「里面有哪些图、拍摄信息在哪」。原图取自 pillow_heif 的测试目录（BSD 3-Clause，Copyright (c) 2021-2023, Pillow-Heif contributors；许可全文在最后）：

| 文件 | 原图 | 里面有什么 |
| --- | --- | --- |
| `phone` | `arrow.heic` | 切成小块的主图、缩略图；拍摄信息留着（没有定位） |
| `phone-hdr-depth` | `pug.heic` | 另有 HDR 的增益图、景深图；拍摄信息抹掉了 |
| `stereo` | `spatial.heic` | 立体照片的两张；主图的拍摄信息和说明（XMP）留着：拍摄时间只写在说明里，定位那几格全是 0 |

三份原图各一兆上下，不放仓库。放在一个目录里，用 `IMAGE_REAL_DIR` 指过去，`test/image-other.test.mjs` 最后三条就会拿它们真的另存一遍；没有就跳过。

> Copyright (c) 2021-2023, Pillow-Heif contributors.
> All rights reserved.
>
> Redistribution and use in source and binary forms, with or without
> modification, are permitted provided that the following conditions are
> met:
>
>     * Redistributions of source code must retain the above copyright
>        notice, this list of conditions and the following disclaimer.
>
>     * Redistributions in binary form must reproduce the above
>        copyright notice, this list of conditions and the following
>        disclaimer in the documentation and/or other materials provided
>        with the distribution.
>
>     * Neither the name of the Pillow-Heif nor the names of any
>        contributors may be used to endorse or promote products derived
>        from this software without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
> "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
> LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
> A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
> OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
> LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
> DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
> THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
> OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
