# 来源

本目录是文档（Markdown）编辑器的构建产物，由 `scripts/build-editor.mjs` 从本仓库的源码构建，不要手改。编辑器是 Coda Artifacts 写的，和白板编辑器共用 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）的公共包，那些包在上游之上改过，改动见 `plugin/lib/oa/CHANGES.md`。

| 项 | 值 |
| --- | --- |
| 源码 | `vendor/open-artifacts/`：起点是上游 Release 0.26.3（提交 `d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954`），之后由本仓库直接修改，见 `vendor/open-artifacts/SOURCE.md` |
| 改动 | `plugin/lib/oa/CHANGES.md`（即 `vendor/open-artifacts/CHANGES.md`，整个插件只放这一份） |
| 构建依赖 | `build/markdown/package.json`、`build/markdown/package-lock.json` |
| 构建 | `packages/markdown-editor/vite.config.ts` |

- `LICENSE`、`NOTICE` 取自 OA 根目录；`licenses/` 是产物里第三方代码的许可原文，清单见 `licenses/README.md`；`assets/` 下每个 .js、.css 开头有一段 `/*!` 许可证注释。
- 重新生成：`node scripts/build-editor.mjs markdown`。
