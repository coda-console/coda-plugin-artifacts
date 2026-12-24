# 单测用的 CodeMirror

由 `scripts/build-editor.mjs markdown` 从文档编辑器锁定的依赖里原样抄来，不要手改。只给单测用（`test/support/headless-markdown.mjs`、`test/support/markdown-tools.mjs`），不进插件。

| 文件 | 出处 | 许可（同名的 .LICENSE） |
| --- | --- | --- |
| `state.mjs` | `@codemirror/state` 6.7.6 的 `dist/index.js` | MIT |
| `commands.mjs` | `@codemirror/commands` 6.11.2 的 `dist/index.js` | MIT |
| `find-cluster-break.mjs` | `@marijn/find-cluster-break` 1.0.4 的 `src/index.js` | MIT |
| `lezer-common.mjs` | `@lezer/common` 1.5.7 的 `dist/index.js` | MIT |
| `lezer-highlight.mjs` | `@lezer/highlight` 1.2.5 的 `dist/index.js` | MIT |
| `lezer-markdown.mjs` | `@lezer/markdown` 1.8.3 的 `dist/index.js` | MIT |
