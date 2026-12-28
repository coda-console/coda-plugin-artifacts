# 第三方许可

几个编辑器的产物里带着下面这些第三方包的代码或资源（字体），包括 Vite 注入的代码和预编译 WASM 里的第三方代码。「在哪」是 `plugin/view/` 下的哪几个目录，`shared/` 是几个编辑器都用到的。原文就在本目录，由 `scripts/build-editor.mjs` 按构建时真正进了产物的包复制；文件名末尾是内容的散列。

Open Artifacts 本身的许可、声明和改动见 `plugin/lib/oa/` 的 `LICENSE`、`NOTICE`、`CHANGES.md`。

| 包 | 版本 | 许可 | 在哪 | 原文 |
| --- | --- | --- | --- | --- |
| `@base-ui/react` | 1.8.0 | MIT | `shared/` | [base-ui__react-07fc1b39.txt](base-ui__react-07fc1b39.txt) |
| `@base-ui/utils` | 0.4.0 | MIT | `shared/` | [base-ui__utils-07fc1b39.txt](base-ui__utils-07fc1b39.txt) |
| `@codemirror/commands` | 6.11.2 | MIT | `editor-markdown/` | [codemirror__commands-05c6130c.txt](codemirror__commands-05c6130c.txt) |
| `@codemirror/language` | 6.13.1 | MIT | `editor-markdown/` | [codemirror__language-05c6130c.txt](codemirror__language-05c6130c.txt) |
| `@codemirror/state` | 6.7.6 | MIT | `editor-markdown/` | [codemirror__state-05c6130c.txt](codemirror__state-05c6130c.txt) |
| `@codemirror/view` | 6.44.4 | MIT | `editor-markdown/` | [codemirror__view-05c6130c.txt](codemirror__view-05c6130c.txt) |
| `@floating-ui/core` | 1.8.0 | MIT | `shared/` | [floating-ui__core-0e4c9a9b.txt](floating-ui__core-0e4c9a9b.txt) |
| `@floating-ui/dom` | 1.8.0 | MIT | `shared/` | [floating-ui__dom-0e4c9a9b.txt](floating-ui__dom-0e4c9a9b.txt) |
| `@floating-ui/react-dom` | 2.1.9 | MIT | `shared/` | [floating-ui__react-dom-0e4c9a9b.txt](floating-ui__react-dom-0e4c9a9b.txt) |
| `@floating-ui/utils` | 0.2.12 | MIT | `shared/` | [floating-ui__utils-0e4c9a9b.txt](floating-ui__utils-0e4c9a9b.txt) |
| `@fontsource-variable/inter` | 5.3.0 | OFL-1.1 | `fonts/` | [fontsource-variable__inter-3b0a5fca.txt](fontsource-variable__inter-3b0a5fca.txt) |
| `@lezer/common` | 1.5.7 | MIT | `editor-markdown/` | [lezer__common-568902fb.txt](lezer__common-568902fb.txt) |
| `@lezer/highlight` | 1.2.5 | MIT | `editor-markdown/` | [lezer__highlight-568902fb.txt](lezer__highlight-568902fb.txt) |
| `@lezer/markdown` | 1.8.3 | MIT | `editor-markdown/` | [lezer__markdown-54bd812a.txt](lezer__markdown-54bd812a.txt) |
| `@marijn/find-cluster-break` | 1.0.4 | MIT | `editor-markdown/` | [marijn__find-cluster-break-9360b00f.txt](marijn__find-cluster-break-9360b00f.txt) |
| `clsx` | 2.1.1 | MIT | `shared/` | [clsx-9a9edad7.txt](clsx-9a9edad7.txt) |
| `dompurify` | 3.5.2 | (MPL-2.0 OR Apache-2.0) | `shared/` | [dompurify-cfc7749b.txt](dompurify-cfc7749b.txt) |
| `entities` | 8.1.0 | BSD-2-Clause | `editor-markdown/` | [entities-cb992345.txt](entities-cb992345.txt) |
| `linkify-it` | 6.1.2 | MIT | `editor-markdown/` | [linkify-it-95e3f7f0.txt](linkify-it-95e3f7f0.txt) |
| `lucide-react` | 1.65.0 | ISC | `editor/`、`shared/` | [lucide-react-b495047b.txt](lucide-react-b495047b.txt) |
| `markdown-it` | 15.2.0 | MIT | `editor-markdown/` | [markdown-it-792c48c5.txt](markdown-it-792c48c5.txt) |
| `mdurl` | 2.1.0 | MIT | `editor-markdown/` | [mdurl-6b6a356c.txt](mdurl-6b6a356c.txt) |
| `punycode.js` | 2.3.1 | MIT | `editor-markdown/` | [punycode.js-483acb26.txt](punycode.js-483acb26.txt) |
| `react` | 19.2.4 | MIT | `shared/` | [react-da6d3703.txt](react-da6d3703.txt) |
| `react-dom` | 19.2.4 | MIT | `shared/` | [react-dom-da6d3703.txt](react-dom-da6d3703.txt) |
| `scheduler` | 0.27.0 | MIT | `shared/` | [scheduler-da6d3703.txt](scheduler-da6d3703.txt) |
| `style-mod` | 4.1.5 | MIT | `editor-markdown/` | [style-mod-cb4474e2.txt](style-mod-cb4474e2.txt) |
| `tailwindcss` | 4.3.3 | MIT | `editor/`、`editor-markdown/`、`editor-html/`、`editor-tune/`、`editor-image/`、`shared/` | [tailwindcss-60e0b68c.txt](tailwindcss-60e0b68c.txt) |
| `uc.micro` | 3.0.0 | MIT | `editor-markdown/` | [uc.micro-483acb26.txt](uc.micro-483acb26.txt) |
| `use-sync-external-store` | 1.7.0 | MIT | `shared/` | [use-sync-external-store-da6d3703.txt](use-sync-external-store-da6d3703.txt) |
| `vite` | 7.3.8 | MIT（只留进了产物的几段，末尾补了 modulepreload polyfill 的上游 es-module-shims 的 MIT 声明） | `editor/`、`shared/` | [vite-b44cae5f.txt](vite-b44cae5f.txt) |
| `w3c-keyname` | 2.2.8 | MIT | `editor-markdown/` | [w3c-keyname-869c30f3.txt](w3c-keyname-869c30f3.txt) |
| `zustand` | 5.0.10 | MIT | `editor/`、`shared/` | [zustand-c1e6e266.txt](zustand-c1e6e266.txt) |
| `@openartifactsai/wasm-wb-geom` 里预编译的 WASM：Rust 标准库、wasm-bindgen 等 | 见原文 | MIT OR Apache-2.0 | `editor/` | [wasm-wb-geom__THIRD-PARTY-NOTICES-a3d7ed03.md](wasm-wb-geom__THIRD-PARTY-NOTICES-a3d7ed03.md) |
