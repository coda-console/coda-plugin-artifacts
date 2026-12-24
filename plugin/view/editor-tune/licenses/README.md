# 第三方许可

编辑器产物（`plugin/view/editor-tune/assets/`）里带着下面这些第三方包的代码，包括 Vite 注入的代码。每个包的许可原文在同目录的文件里，由 `scripts/build-editor.mjs` 按构建时真正进了产物的包复制。

Open Artifacts 本身的许可见上一级的 `LICENSE`、`NOTICE`，改动见 `CHANGES.md`。

| 包 | 版本 | 许可 | 原文 |
| --- | --- | --- | --- |
| `react` | 19.2.4 | MIT | [react.txt](react.txt) |
| `vite` | 7.3.8 | MIT（末尾补了 modulepreload polyfill 的上游 es-module-shims 的 MIT 声明） | [vite.txt](vite.txt) |
| `zustand` | 5.0.10 | MIT | [zustand.txt](zustand.txt) |
