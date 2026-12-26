# 第三方许可

编辑器产物（`plugin/view/editor/assets/`）里带着下面这些第三方包的代码或资源（字体），包括 Vite 注入的代码和预编译 WASM 里的第三方代码。每个包的许可原文在同目录的文件里，由 `scripts/build-editor.mjs` 按构建时真正进了产物的包复制。

Open Artifacts 本身的许可见上一级的 `LICENSE`、`NOTICE`，改动见 `plugin/lib/oa/CHANGES.md`。

| 包 | 版本 | 许可 | 原文 |
| --- | --- | --- | --- |
| `@base-ui/react` | 1.8.0 | MIT | [base-ui__react.txt](base-ui__react.txt) |
| `@base-ui/utils` | 0.4.0 | MIT | [base-ui__utils.txt](base-ui__utils.txt) |
| `@floating-ui/core` | 1.8.0 | MIT | [floating-ui__core.txt](floating-ui__core.txt) |
| `@floating-ui/dom` | 1.8.0 | MIT | [floating-ui__dom.txt](floating-ui__dom.txt) |
| `@floating-ui/react-dom` | 2.1.9 | MIT | [floating-ui__react-dom.txt](floating-ui__react-dom.txt) |
| `@floating-ui/utils` | 0.2.12 | MIT | [floating-ui__utils.txt](floating-ui__utils.txt) |
| `@fontsource-variable/inter` | 5.3.0 | OFL-1.1 | [fontsource-variable__inter.txt](fontsource-variable__inter.txt) |
| `clsx` | 2.1.1 | MIT | [clsx.txt](clsx.txt) |
| `dompurify` | 3.5.2 | (MPL-2.0 OR Apache-2.0) | [dompurify.txt](dompurify.txt) |
| `lucide-react` | 1.65.0 | ISC | [lucide-react.txt](lucide-react.txt) |
| `react` | 19.2.4 | MIT | [react.txt](react.txt) |
| `react-dom` | 19.2.4 | MIT | [react-dom.txt](react-dom.txt) |
| `scheduler` | 0.27.0 | MIT | [scheduler.txt](scheduler.txt) |
| `tailwindcss` | 4.3.3 | MIT | [tailwindcss.txt](tailwindcss.txt) |
| `use-sync-external-store` | 1.7.0 | MIT | [use-sync-external-store.txt](use-sync-external-store.txt) |
| `vite` | 7.3.8 | MIT（只留进了产物的几段，末尾补了 modulepreload polyfill 的上游 es-module-shims 的 MIT 声明） | [vite.txt](vite.txt) |
| `zustand` | 5.0.10 | MIT | [zustand.txt](zustand.txt) |
| `@openartifactsai/wasm-wb-geom` 里预编译的 WASM：Rust 标准库、wasm-bindgen 等 | 见原文 | MIT OR Apache-2.0 | [wasm-wb-geom__THIRD-PARTY-NOTICES.md](wasm-wb-geom__THIRD-PARTY-NOTICES.md) |
