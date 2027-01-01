# 给 Coda 的 issue 草稿

Coda Artifacts 需要 Coda 平台补的能力。Coda 后端的仓库不公开，issue 提在公开的插件仓库 [coda-console/coda-plugins](https://github.com/coda-console/coda-plugins)。

## 草稿与状态

2026-12-12 按 Coda 后端 20261211010922（API Level 69）重新核对过。核对时读到的平台事实见 [plan.md](../plan.md) 第 7 节，这些 issue 拦着哪一步见第 4 节「要平台」。

| 编号 | 草稿 | 内容 | 状态（2026-12-12） |
| --- | --- | --- | --- |
| 1 | [1-file-viewer-write-back.md](1-file-viewer-write-back.md) | 文件查看器：打开时带上文件的位置，多段后缀，只进菜单不当默认 | **没提**，已改成瘦身版：只提三点（打开时带会话和工作区相对路径；扩展名支持多段后缀如 `board.json`；可以只进「打开方式」菜单、不抢默认）。旧版「可写文件句柄」那一套删掉了。三处等真机试验补数据。要不要提、何时提由用户定，建议试验后提 |
| 2 | [2-isolated-content-frame.md](2-isolated-content-frame.md) | 插件视图里可嵌入的隔离内容框 | **已提** [#632](https://github.com/coda-console/coda-plugins/issues/632)，正文不变，已加评论：静态预览先用净化加 Shadow DOM 做，只有要跑脚本的 HTML 需要它，优先级降低。sandbox 子框的试验结果之后补在评论里 |
| 3 | [3-session-inbox.md](3-session-inbox.md) | 插件模块投递：送达前看得见、能撤回、查得到，每件带来源标签 | **已提** [#634](https://github.com/coda-console/coda-plugins/issues/634)，2026-12-30 改了正文：原来要的「唤醒」「按 `key` 合并」平台有了（API Level 115 的 `wake`、`tell`，0.3.4 用上了 `wake`），正文改成还差的两条。维护者当天答复：撤回和按 `key` 查询会做，`wake` 也会带 `key`；变化通知和来源标签先不加，是谁说的由插件写进话里 |
| 4 | [4-local-web-preview-for-plugins.md](4-local-web-preview-for-plugins.md) | 应用内本机网页预览向插件开放，并支持一组来源 | **不再需要，不提**：本地守护进程那条路线已放弃，静态预览在视图里做。原文保留作记录 |
| 5 | [5-plugin-size-limit.md](5-plugin-size-limit.md) | 插件视图静态文件：按插件版本在设备上持久缓存（并适度放宽上限） | **已提** [#635](https://github.com/coda-console/coda-plugins/issues/635)，已改标题和正文：主诉求改为视图静态文件的设备持久缓存，放宽上限降为次要。整个包的上限 2027-01-01 提到了 100 MiB（另提的 [#979](https://github.com/coda-console/coda-plugins/issues/979)）；单个文件还是 8 MiB |
| 6 | [6-plugin-view-workers-and-secure-context.md](6-plugin-view-workers-and-secure-context.md) | 插件视图：允许用自己的文件起 Worker，`coda-view:` 视为安全来源，提供可用的本地存储，重新载入视图 | **已提** [#633](https://github.com/coda-console/coda-plugins/issues/633)，已改正文：场景按现在的计划写，补分层图片的编解码；去掉 WebGPU；重新载入降到最后 |
| 7 | [7-mac-stream-large-write-tail-held.md](7-mac-stream-large-write-tail-held.md) | Mac 上服务流式回答里一次大的写出，末尾要等下一次写出才交给页面 | **没提**，等真机复测；还在就按单纯的传输问题提 |

草稿 3（2026-12-30）、5、6 的正文已换成线上现行的正文，以 GitHub 上的 issue 为准；草稿 3 开头另抄了维护者的答复。草稿 6 末尾另存了 2026-12-11 的剪贴板补充（线上没有）；草稿 1 末尾另存了两条旧记录。其余草稿保留写的时候的样子：其中的 API Level 67、客户端源码的行号是当时的依据。

## 等什么

- 真机试验（[plan.md](../plan.md) 第 5 节）：定草稿 1 提不提；补 #632 的子框结果；定草稿 7 提不提。
- 「视图可自报任意会话、模块无法核实」要不要单独提一份：见草稿 1 末尾，还没定。

会话列表不需要新的 issue：外壳的「发给」用 `coda/thread@1` 的权限组 `read` 列出本机会话（`coda.list`），再逐个查 `workspace` 比较目录（[module-api.md](../module-api.md) 第 9 节）。
