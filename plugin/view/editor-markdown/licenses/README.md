# 第三方许可

编辑器产物（`plugin/view/editor-markdown/assets/`，字体在 `plugin/view/fonts/`）里带着下面这些第三方包的代码，包括 Vite 注入的代码。许可原文在 `plugin/view/licenses/`，几个编辑器共用一份，由 `scripts/build-editor.mjs` 按构建时真正进了产物的包复制；文件名末尾是内容的散列。

Open Artifacts 本身的许可、声明和改动见 `plugin/lib/oa/` 的 `LICENSE`、`NOTICE`、`CHANGES.md`。

| 包 | 版本 | 许可 | 原文 |
| --- | --- | --- | --- |
| `@base-ui/react` | 1.8.0 | MIT | [base-ui__react-07fc1b39.txt](../../licenses/base-ui__react-07fc1b39.txt) |
| `@base-ui/utils` | 0.4.0 | MIT | [base-ui__utils-07fc1b39.txt](../../licenses/base-ui__utils-07fc1b39.txt) |
| `@codemirror/commands` | 6.11.2 | MIT | [codemirror__commands-05c6130c.txt](../../licenses/codemirror__commands-05c6130c.txt) |
| `@codemirror/language` | 6.13.1 | MIT | [codemirror__language-05c6130c.txt](../../licenses/codemirror__language-05c6130c.txt) |
| `@codemirror/state` | 6.7.6 | MIT | [codemirror__state-05c6130c.txt](../../licenses/codemirror__state-05c6130c.txt) |
| `@codemirror/view` | 6.44.5 | MIT | [codemirror__view-05c6130c.txt](../../licenses/codemirror__view-05c6130c.txt) |
| `@floating-ui/core` | 1.8.0 | MIT | [floating-ui__core-0e4c9a9b.txt](../../licenses/floating-ui__core-0e4c9a9b.txt) |
| `@floating-ui/dom` | 1.8.0 | MIT | [floating-ui__dom-0e4c9a9b.txt](../../licenses/floating-ui__dom-0e4c9a9b.txt) |
| `@floating-ui/react-dom` | 2.1.9 | MIT | [floating-ui__react-dom-0e4c9a9b.txt](../../licenses/floating-ui__react-dom-0e4c9a9b.txt) |
| `@floating-ui/utils` | 0.2.12 | MIT | [floating-ui__utils-0e4c9a9b.txt](../../licenses/floating-ui__utils-0e4c9a9b.txt) |
| `@fontsource-variable/inter` | 5.3.0 | OFL-1.1 | [fontsource-variable__inter-3b0a5fca.txt](../../licenses/fontsource-variable__inter-3b0a5fca.txt) |
| `@lezer/common` | 1.5.7 | MIT | [lezer__common-568902fb.txt](../../licenses/lezer__common-568902fb.txt) |
| `@lezer/highlight` | 1.2.5 | MIT | [lezer__highlight-568902fb.txt](../../licenses/lezer__highlight-568902fb.txt) |
| `@lezer/markdown` | 1.8.3 | MIT | [lezer__markdown-54bd812a.txt](../../licenses/lezer__markdown-54bd812a.txt) |
| `@marijn/find-cluster-break` | 1.0.4 | MIT | [marijn__find-cluster-break-9360b00f.txt](../../licenses/marijn__find-cluster-break-9360b00f.txt) |
| `clsx` | 2.1.1 | MIT | [clsx-9a9edad7.txt](../../licenses/clsx-9a9edad7.txt) |
| `dompurify` | 3.5.2 | (MPL-2.0 OR Apache-2.0) | [dompurify-cfc7749b.txt](../../licenses/dompurify-cfc7749b.txt) |
| `entities` | 8.1.0 | BSD-2-Clause | [entities-cb992345.txt](../../licenses/entities-cb992345.txt) |
| `linkify-it` | 6.1.2 | MIT | [linkify-it-95e3f7f0.txt](../../licenses/linkify-it-95e3f7f0.txt) |
| `lucide-react` | 1.65.0 | ISC | [lucide-react-b495047b.txt](../../licenses/lucide-react-b495047b.txt) |
| `markdown-it` | 15.2.0 | MIT | [markdown-it-792c48c5.txt](../../licenses/markdown-it-792c48c5.txt) |
| `mdurl` | 2.1.0 | MIT | [mdurl-6b6a356c.txt](../../licenses/mdurl-6b6a356c.txt) |
| `punycode.js` | 2.3.1 | MIT | [punycode.js-483acb26.txt](../../licenses/punycode.js-483acb26.txt) |
| `react` | 19.2.4 | MIT | [react-da6d3703.txt](../../licenses/react-da6d3703.txt) |
| `react-dom` | 19.2.4 | MIT | [react-dom-da6d3703.txt](../../licenses/react-dom-da6d3703.txt) |
| `scheduler` | 0.27.0 | MIT | [scheduler-da6d3703.txt](../../licenses/scheduler-da6d3703.txt) |
| `style-mod` | 4.1.5 | MIT | [style-mod-cb4474e2.txt](../../licenses/style-mod-cb4474e2.txt) |
| `tailwindcss` | 4.3.3 | MIT | [tailwindcss-60e0b68c.txt](../../licenses/tailwindcss-60e0b68c.txt) |
| `uc.micro` | 3.0.0 | MIT | [uc.micro-483acb26.txt](../../licenses/uc.micro-483acb26.txt) |
| `use-sync-external-store` | 1.7.0 | MIT | [use-sync-external-store-da6d3703.txt](../../licenses/use-sync-external-store-da6d3703.txt) |
| `vite` | 7.3.8 | MIT（只留进了产物的几段，末尾补了 modulepreload polyfill 的上游 es-module-shims 的 MIT 声明） | [vite-b44cae5f.txt](../../licenses/vite-b44cae5f.txt) |
| `w3c-keyname` | 2.2.8 | MIT | [w3c-keyname-869c30f3.txt](../../licenses/w3c-keyname-869c30f3.txt) |
| `zustand` | 5.0.10 | MIT | [zustand-c1e6e266.txt](../../licenses/zustand-c1e6e266.txt) |
