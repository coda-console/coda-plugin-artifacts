# Open Artifacts 源码

白板编辑器用的 Open Artifacts（OA，Apache-2.0）源码。起点是上游 Release 0.26.3（提交 `d1bcf6a`），之后由本仓库直接修改。起点的提交、包清单和复制方法见 [SOURCE.md](SOURCE.md)，改动见 [CHANGES.md](CHANGES.md)。

## 原则

- 这里的代码就是我们自己的代码，可以直接改。不跟随上游更新，上游有好的功能、修复时按需移植。
- 遵守 Apache-2.0：
  - 保留 `LICENSE`、`NOTICE` 和文件里原有的版权声明。
  - 改过的文件（含新增的）第一行写一句 `// 已修改（Coda Artifacts）：<改了什么>。见 vendor/open-artifacts/CHANGES.md。`（CSS 用 `/* … */`）。
  - 每次改动在 [CHANGES.md](CHANGES.md) 里按日期记下：哪个文件、改了什么、为什么。
- `LICENSE`、`NOTICE` 整个插件只带一份，在 `plugin/lib/oa/`；那里的 `CHANGES.md` 是摘要，由 `scripts/build-board-core.mjs` 取 [CHANGES.md](CHANGES.md) 第一个 `##` 小节之前的部分生成；编辑器产物的第三方许可原文在 `plugin/view/licenses/`（几个编辑器共用，构建脚本按真正进了产物的包复制），每个 .js、.css 开头有一段 `/*!` 许可证注释（构建脚本加）。

## 构建

- `node scripts/build-editor.mjs`：从这里的源码构建白板编辑器，产物替换 `plugin/view/editor/`。
- `node scripts/build-board-core.mjs`：把模块要用的白板核心代码打包成 `plugin/lib/oa/board-core.mjs`。
- 改了这里的代码，两个都重新跑，把产物一起提交。核对产物和源码一致：重新跑一遍，`git status plugin/view/editor plugin/lib/oa` 应当没有变化。
- 改完再跑 `node --test 'test/*.test.mjs'`、`node scripts/harness.mjs`（默认、`--ios`、`--webkit-limits` 各一次）和 `coda plugin check plugin --module`。

## 移植上游的改动

1. 在上游的克隆里找到要的提交，看它改了哪些文件。
2. 对照着改这里的文件（这里已经和上游不同，不要整份覆盖），文件第一行照规矩写「已修改」。
3. 在 CHANGES.md 记下：取自上游哪个提交、移植了什么。
4. 上游的改动要新的第三方依赖时，照上游 `package-lock.json` 的版本改 `build/package.json`，再重新生成 `build/package-lock.json`（见下）。
5. 构建和核对同上。

## 依赖与 lock 的说明

- `build/package-lock.json` 只含第三方包。`@openartifactsai/*` 不经 npm 安装，由构建脚本在工作副本的 `node_modules/` 里链接到 `packages/`。
- 重新生成 lock：在一个临时目录里放 `build/package.json` 和上游的 `package-lock.json`，运行 `npm install --package-lock-only --ignore-scripts`，把得到的 `package-lock.json` 拷回 `build/`；核对新 lock 里每个包的版本、`resolved` 和 `integrity` 都能在上游 lock 里找到。
- d1bcf6a9 的上游 lock 没有列出 `@tailwindcss/oxide-wasm32-wasi` 包内自带的 6 个打包依赖（`inBundle`），新 lock 列出了。它们装在那个包的 tarball 里，tarball 的 `integrity` 与上游相同，只在 wasm32 平台用到。
