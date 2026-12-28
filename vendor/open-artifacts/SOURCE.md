# 来源

本目录是 [Open Artifacts](https://github.com/openartifactsai/open-artifacts)（Apache-2.0）的部分源码。起点是上游 Release 0.26.3（提交 `d1bcf6a`），2026-12-10 复制进来时与上游逐字节一致；从 2026-12-11 起它就是我们自己维护的代码，直接修改，不再要求与上游一致，改动见 [CHANGES.md](CHANGES.md)。

以后不跟随上游更新。上游有好的功能、修复，按需移植过来，移植的改动同样记进 CHANGES.md（写明取自上游哪个提交）。

| 项 | 值 |
| --- | --- |
| 上游 | https://github.com/openartifactsai/open-artifacts |
| 起点 | `d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954`（Release 0.26.3） |
| 改动 | [CHANGES.md](CHANGES.md)；改过的文件第一行有「已修改（Coda Artifacts）」 |
| 根目录文件 | `LICENSE`、`NOTICE`、`tsconfig.json` |
| 包 | `packages/` 下 19 个，见下表；每个包取上游已跟踪的全部文件，去掉 `test/` |

本文件、`README.md` 和 `CHANGES.md` 是本仓库写的，不属于上游。

## 包清单

2026-12-12 裁剪编辑器后（见 CHANGES.md）留下 12 个包：

| 包 | 被谁依赖 | 它依赖的工作区包 |
| --- | --- | --- |
| `whiteboard-editor` | 入口 | canvas-engine、editor-kit、export-kit、runtime、ui、whiteboard-core |
| `canvas-engine` | whiteboard-editor | wasm-canvas |
| `editor-kit` | whiteboard-editor | design-system-core、runtime、ui |
| `export-kit` | whiteboard-editor | 无 |
| `runtime` | whiteboard-editor、editor-kit | protocol |
| `ui` | whiteboard-editor、editor-kit | 无 |
| `whiteboard-core` | whiteboard-editor | live-store、protocol、wasm-wb-geom |
| `wasm-canvas` | canvas-engine | 无 |
| `design-system-core` | editor-kit | 无 |
| `protocol` | runtime、whiteboard-core | 无 |
| `live-store` | whiteboard-core | 无 |
| `wasm-wb-geom` | whiteboard-core | 无 |

删掉的 7 个：`motion-export`、`motion-core`、`motion-audio`、`motion-stage`、`server-sdk`（视频和动画导出）、`wasm-motion`（GIF 导出）、`wasm-export`（PNG 优化、PDF、ZIP 导出）。

起点（2026-12-10 复制时）是白板编辑器 `packages/whiteboard-editor` 及它经 `dependencies`、`devDependencies` 传递依赖的全部 `@openartifactsai/*` 工作区包，共 19 个：

| 包 | 被谁依赖 | 它依赖的工作区包 |
| --- | --- | --- |
| `whiteboard-editor` | 入口 | canvas-engine、editor-kit、export-kit、motion-export、runtime、ui、wasm-export、wasm-motion、whiteboard-core |
| `canvas-engine` | whiteboard-editor | wasm-canvas |
| `editor-kit` | whiteboard-editor | design-system-core、runtime、ui |
| `export-kit` | whiteboard-editor | 无 |
| `motion-export` | whiteboard-editor | motion-audio、motion-core、motion-stage、wasm-export、wasm-motion |
| `runtime` | whiteboard-editor、editor-kit | protocol |
| `ui` | whiteboard-editor、editor-kit | 无 |
| `wasm-export` | whiteboard-editor、motion-export | 无 |
| `wasm-motion` | whiteboard-editor、motion-export、motion-core | 无 |
| `whiteboard-core` | whiteboard-editor | live-store、protocol、wasm-wb-geom |
| `wasm-canvas` | canvas-engine | 无 |
| `design-system-core` | editor-kit | 无 |
| `motion-core` | motion-export、motion-audio、motion-stage | wasm-motion |
| `motion-audio` | motion-export、motion-stage | motion-core |
| `motion-stage` | motion-export | motion-audio、motion-core、server-sdk |
| `protocol` | runtime、whiteboard-core、server-sdk | 无 |
| `live-store` | whiteboard-core | 无 |
| `wasm-wb-geom` | whiteboard-core | 无 |
| `server-sdk` | motion-stage | protocol（开发依赖 editor-kit、runtime、ui，已在表中） |

- `wasm-*/generated/` 是上游提交的 WebAssembly 构建产物（Rust 源码在上游 `crates/`，没有复制），构建时不重新生成。
- `motion-core/fonts/` 曾是产物里视频导出用的那些字体的来源（随视频导出删掉）。
- 五个编辑器的入口页在各自的包里（如 `whiteboard-editor/index.html`）；打包配置是仓库的 `build/bundle.mjs`，五个一次打包。上游 `whiteboard-editor/vite.config.ts` 里的设置并进了它。
- 根目录的 `tsconfig.json` 也参与构建：Vite 用它的 `"jsx": "react-jsx"` 等设置编译 TypeScript。
- 上游的 `scripts/build.mjs` 没有复制。它构建全部编辑器和服务端，对这个编辑器只是在上游根目录运行 `vite build --config packages/whiteboard-editor/vite.config.ts --logLevel warn`；这里由 `scripts/build-editor.mjs` 运行 `build/bundle.mjs`。
- 第三方依赖的版本按上游的 `package-lock.json` 锁定，见 `build/package.json`、`build/package-lock.json`。

## 复制方法（起点，留作记录）

下面是 2026-12-10 复制起点时的做法和核对结果。以后不再整体重新复制；要移植上游某处改动时，从上游取那几个文件对照着改。

上游 GitHub 仓库访问不到时，从任意一份含该提交的克隆复制（2026-12-10 用的是本机已有的克隆）。在本仓库根目录：

```sh
git clone <OA 仓库地址或本机克隆> .cache/open-artifacts
git -C .cache/open-artifacts checkout d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954

# 要复制的路径（sh、bash、zsh 都适用）
set -- LICENSE NOTICE tsconfig.json packages/whiteboard-editor packages/canvas-engine packages/design-system-core \
  packages/editor-kit packages/export-kit packages/live-store packages/motion-audio packages/motion-core \
  packages/motion-export packages/motion-stage packages/protocol packages/runtime packages/server-sdk packages/ui \
  packages/wasm-canvas packages/wasm-export packages/wasm-motion packages/wasm-wb-geom packages/whiteboard-core
git -C .cache/open-artifacts archive HEAD "$@" | tar -x -C vendor/open-artifacts --exclude 'packages/*/test'
```

核对逐字节一致（比较 git blob 哈希，输出为空即一致；接着上面的 `set --` 在同一个 shell 里运行）：

```sh
git -C .cache/open-artifacts ls-tree -r HEAD -- "$@" \
  | awk '{print $3" "$4}' | grep -v ' packages/[^/]*/test/' | sort > .cache/upstream.txt
(cd vendor/open-artifacts && find . -type f ! -path ./SOURCE.md ! -path ./README.md | sed 's#^\./##' \
  | while read f; do echo "$(git hash-object "$f") $f"; done) | sort > .cache/vendor.txt
diff .cache/upstream.txt .cache/vendor.txt
```

2026-12-10 复制时核对结果：961 个文件全部一致。2026-12-11 起开始直接修改，这个核对只对 5f66412 及更早的提交成立；之后与上游的差别就是 CHANGES.md 列的那些。

## 补丁流程（已停用）

2026-12-10 到 12-11 之间的做法：vendor/ 保持与上游逐字节一致，对 OA 的改动做成补丁放在仓库根目录的 `patches/`，构建脚本在工作副本里用 `git apply` 应用；原则是「能用宿主代码垫上的，就不改 OA 代码」。那段时间一个补丁也没有。2026-12-11 用户改了原则（不跟随上游，OA 代码当作自己的代码直接改），`patches/` 删掉，构建脚本不再打补丁。
