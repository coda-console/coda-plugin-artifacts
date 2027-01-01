# 来源

本目录是白板编辑器的构建产物，由 `scripts/build-editor.mjs` 从本仓库的源码构建，不要手改。白板编辑器来自 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）的代码，在上游之上改过，改动见 `plugin/lib/oa/CHANGES.md`。

| 项 | 值 |
| --- | --- |
| 源码 | `vendor/open-artifacts/packages/`，入口 `whiteboard-editor/`：起点是上游 Release 0.26.3（提交 `d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954`），之后由本仓库直接修改，见 `vendor/open-artifacts/SOURCE.md` |
| 改动 | 全文在仓库的 `vendor/open-artifacts/CHANGES.md`；插件里只带摘要 `plugin/lib/oa/CHANGES.md` |
| 构建依赖 | `build/package.json`、`build/package-lock.json` |
| 打包 | `build/bundle.mjs`：几个编辑器一次打包，都用到的 JS 在 `plugin/view/shared/` |

- `workers.json` 是构建脚本列出的 Worker 脚本（名字和内容哈希），用 brotli 压着放（`.js.br`）；宿主代码据此向模块取解开的，改用 blob 地址起 Worker。
- 整个插件只放一份的：OA 的 `LICENSE`、`NOTICE` 在 `plugin/lib/oa/`；字体在 `plugin/view/fonts/`；第三方代码的许可原文和清单在 `plugin/view/licenses/`，见那里的 `README.md`。
- 每个 .js、.css 开头有一段 `/*!` 许可证注释。
- 重新生成：`node scripts/build-editor.mjs`。
