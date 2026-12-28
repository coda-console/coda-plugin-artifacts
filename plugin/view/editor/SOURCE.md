# 来源

本目录是 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）白板编辑器的构建产物，由 `scripts/build-editor.mjs` 从本仓库的源码构建，不要手改。源码在上游之上改过，改动见 `plugin/lib/oa/CHANGES.md`。

| 项 | 值 |
| --- | --- |
| 源码 | `vendor/open-artifacts/`：起点是上游 Release 0.26.3（提交 `d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954`），之后由本仓库直接修改，见 `vendor/open-artifacts/SOURCE.md` |
| 改动 | 全文在仓库的 `vendor/open-artifacts/CHANGES.md`；插件里只带摘要 `plugin/lib/oa/CHANGES.md` |
| 构建依赖 | `build/package.json`、`build/package-lock.json`（按上游 package-lock.json 锁版本） |
| 构建 | `packages/whiteboard-editor/vite.config.ts`，与上游 `scripts/build.mjs` 构建编辑器的方式相同 |

- `workers.json` 是构建脚本列出的 Worker 脚本，宿主代码据此改用 blob 地址起 Worker。
- OA 的 `LICENSE`、`NOTICE` 在 `plugin/lib/oa/`；字体在 `plugin/view/fonts/`；产物里第三方代码和字体的许可原文（含 Inter 字体的 OFL-1.1、Vite 注入的代码、预编译 WASM 里的 Rust 标准库和 wasm-bindgen）在 `plugin/view/licenses/`，清单见 `licenses/README.md`。这几样整个插件只放一份。
- `assets/` 下每个 .js、.css 开头有一段 `/*!` 许可证注释。
- 重新生成：`node scripts/build-editor.mjs`。
