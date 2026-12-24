# Markdown 编辑器的验证和样子

结论在 `docs/plan-markdown.md` 第 1、2 节。这里是能重跑的代码；第三方包装在 `.cache/`，不提交。

```sh
node docs/spike/markdown-editor/build.mjs <目录>            # 打出 harness.html、prototype.html
node docs/spike/markdown-editor/verify.mjs <目录>           # 无头 Chrome：光标、撤销、组字、1 MB
node docs/spike/markdown-editor/verify-prototype.mjs <目录> # 把样子点一遍
swift docs/spike/markdown-editor/wk.swift <目录>/harness.html # macOS 的 WKWebView（同一目录里的样子也走一遍）
```

要本机装了 Chrome（别处的用环境变量 `CHROME` 指）。第一次打包从 npm 官方源按锁文件装依赖。

| 文件 | 是什么 |
| --- | --- |
| `cm.mjs` | CodeMirror 6 接同步核心的那一层 |
| `server.mjs` | 页面里的假服务端 |
| `harness.mjs` | 验证页 |
| `prototype/` | 能点的样子；`tune.mjs` 是批注里面板的正文一侧。顶上预览工具条能换「删掉的内容」的两种画法（短线、划线），产品定哪种还没定 |
| `scripts/cdp.mjs`（已挪出这里，文档的测试台也用它） | 驱动 Chrome 的最小实现，只用 Node 自带的东西 |

面板另用到这几个包（npm 官方源，版本和插件构建里的一致）：`react`、`react-dom` 19.2.4，`@base-ui/react` 1.8.0，`clsx` 2.1.1，`lucide-react` 1.65.0。
面板的控件和样式直接取自 `vendor/open-artifacts`。
