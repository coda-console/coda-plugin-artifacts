# 第三方许可

编辑器产物（`plugin/view/editor-markdown/assets/`）里带着下面这些第三方包的代码，包括 Vite 注入的代码。每个包的许可原文在同目录的文件里，由 `scripts/build-editor.mjs` 按构建时真正进了产物的包复制。

Open Artifacts 本身的许可见上一级的 `LICENSE`、`NOTICE`，改动见 `plugin/lib/oa/CHANGES.md`。

| 包 | 版本 | 许可 | 原文 |
| --- | --- | --- | --- |
| `@base-ui/react` | 1.8.0 | MIT | [base-ui__react.txt](base-ui__react.txt) |
| `@base-ui/utils` | 0.4.0 | MIT | [base-ui__utils.txt](base-ui__utils.txt) |
| `@codemirror/commands` | 6.11.2 | MIT | [codemirror__commands.txt](codemirror__commands.txt) |
| `@codemirror/language` | 6.13.1 | MIT | [codemirror__language.txt](codemirror__language.txt) |
| `@codemirror/state` | 6.7.6 | MIT | [codemirror__state.txt](codemirror__state.txt) |
| `@codemirror/view` | 6.44.4 | MIT | [codemirror__view.txt](codemirror__view.txt) |
| `@floating-ui/core` | 1.8.0 | MIT | [floating-ui__core.txt](floating-ui__core.txt) |
| `@floating-ui/dom` | 1.8.0 | MIT | [floating-ui__dom.txt](floating-ui__dom.txt) |
| `@floating-ui/react-dom` | 2.1.9 | MIT | [floating-ui__react-dom.txt](floating-ui__react-dom.txt) |
| `@floating-ui/utils` | 0.2.12 | MIT | [floating-ui__utils.txt](floating-ui__utils.txt) |
| `@fontsource-variable/inter` | 5.3.0 | OFL-1.1 | [fontsource-variable__inter.txt](fontsource-variable__inter.txt) |
| `@lezer/common` | 1.5.7 | MIT | [lezer__common.txt](lezer__common.txt) |
| `@lezer/highlight` | 1.2.5 | MIT | [lezer__highlight.txt](lezer__highlight.txt) |
| `@lezer/markdown` | 1.8.3 | MIT | [lezer__markdown.txt](lezer__markdown.txt) |
| `@marijn/find-cluster-break` | 1.0.4 | MIT | [marijn__find-cluster-break.txt](marijn__find-cluster-break.txt) |
| `clsx` | 2.1.1 | MIT | [clsx.txt](clsx.txt) |
| `dompurify` | 3.5.2 | (MPL-2.0 OR Apache-2.0) | [dompurify.txt](dompurify.txt) |
| `entities` | 8.1.0 | BSD-2-Clause | [entities.txt](entities.txt) |
| `linkify-it` | 6.1.2 | MIT | [linkify-it.txt](linkify-it.txt) |
| `lucide-react` | 1.65.0 | ISC | [lucide-react.txt](lucide-react.txt) |
| `markdown-it` | 15.2.0 | MIT | [markdown-it.txt](markdown-it.txt) |
| `mdurl` | 2.1.0 | MIT | [mdurl.txt](mdurl.txt) |
| `punycode.js` | 2.3.1 | MIT | [punycode.js.txt](punycode.js.txt) |
| `react` | 19.2.4 | MIT | [react.txt](react.txt) |
| `react-dom` | 19.2.4 | MIT | [react-dom.txt](react-dom.txt) |
| `scheduler` | 0.27.0 | MIT | [scheduler.txt](scheduler.txt) |
| `style-mod` | 4.1.5 | MIT | [style-mod.txt](style-mod.txt) |
| `tailwindcss` | 4.3.3 | MIT | [tailwindcss.txt](tailwindcss.txt) |
| `uc.micro` | 3.0.0 | MIT | [uc.micro.txt](uc.micro.txt) |
| `use-sync-external-store` | 1.7.0 | MIT | [use-sync-external-store.txt](use-sync-external-store.txt) |
| `vite` | 7.3.8 | MIT（只留进了产物的几段，末尾补了 modulepreload polyfill 的上游 es-module-shims 的 MIT 声明） | [vite.txt](vite.txt) |
| `w3c-keyname` | 2.2.8 | MIT | [w3c-keyname.txt](w3c-keyname.txt) |
| `zustand` | 5.0.10 | MIT | [zustand.txt](zustand.txt) |
