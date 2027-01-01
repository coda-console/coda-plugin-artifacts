# Mermaid

文档里的 ` ```mermaid ` 画成图用的。[Mermaid](https://github.com/mermaid-js/mermaid) 11.17.2，MIT。整个 npm 包有 84 MB，构建时不装它，只收压过的这一份。

| 文件 | 是什么 |
| --- | --- |
| `mermaid.js.br` | 发布的 `dist/mermaid.min.js`，一个字节没改，用 brotli 压过（质量 11、窗口 24）。解开后 3,572,661 字节，SHA-256 `581ed7d74bd9048d0e3a91363927d72ef22942d7722546b27f7cc29e35390eb8` |
| `packages.json` | 这一份里打包了哪些第三方包：名字、版本、许可、原文在哪 |
| `licenses/` | 许可原文，内容一样的只留一份 |

`scripts/build-editor.mjs` 核对散列，把压过的那份抄到 `plugin/view/mermaid/`，许可接进 `plugin/view/licenses/` 那一份清单。页面解不开 brotli，由模块解开递（`plugin/lib/libs.mjs` 的 `own/`）。

`packages.json` 怎么来的：

- 没压的 `dist/mermaid.js` 每一段前面写着出自哪个包、哪一版。
- 它的解析器 `@mermaid-js/parser` 是先打包好的，没写出处：照 Mermaid 这一版的锁文件找依赖（langium、chevrotain 等），再到代码里认。
- 几个包发布时又打包了别人的：roughjs（hachure-fill、path-data-parser、points-on-curve、points-on-path）、venn.js（fmin）、cytoscape（heap、lodash）。
- 许可原文取自各包发布的那一版；fastdom 没有单独的许可文件，取它 README 里那一段。DOMPurify 是两种许可任选，这里用 Apache-2.0。

## 升级

换 `mermaid.js.br`、散列、`packages.json` 和 `licenses/`；散列的前 12 位另有两处写着：`plugin/lib/libs.mjs` 的 `MERMAID`、`plugin/view/host/capabilities/index.mjs` 的地址（`test/own-libs.test.mjs` 核对）。图上的编号、类名是 Mermaid 内部的，换一版可能就变，变了批注会指错。所以 `scripts/harness-mermaid.mjs` 要整套跑过：使坏的一个请求都没有，随机的图对错是 0。
