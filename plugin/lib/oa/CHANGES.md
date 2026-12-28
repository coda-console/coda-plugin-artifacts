# 改动清单

Coda Artifacts 借用的 Open Artifacts（OA）源码在仓库的 `vendor/open-artifacts/`，以上游 Release 0.26.3（提交 `d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954`）为起点，之后由 Coda Artifacts 直接修改。相对起点的全部改动记在 `vendor/open-artifacts/CHANGES.md`，按日期分节。

- Open Artifacts 以 Apache-2.0 许可发布（见同目录的 `LICENSE`、`NOTICE`，Copyright 2026 Jim Liu 宝玉）。
- 改过的文件第一行都有一句 `// 已修改（Coda Artifacts）：…`，说明改了什么并指向 `vendor/open-artifacts/CHANGES.md`。
- 新增的文件第一行写 `// 已修改（Coda Artifacts）：新增文件。…`。
- 原有的版权声明、`LICENSE`、`NOTICE` 不动。插件包里 `LICENSE`、`NOTICE` 和改动清单的摘要（这份清单第一个小节之前的部分）整个只带一份，在 `plugin/lib/oa/`，管着那里的模块代码和 `plugin/view/editor*/`、`plugin/view/shared/` 的编辑器产物；编辑器产物的每个 .js、.css 开头有一段 `/*!` 许可证注释指过去。字体在 `plugin/view/fonts/`，第三方许可原文在 `plugin/view/licenses/`，几个编辑器共用。
- 在仓库里核对哪些文件改过：`git diff --stat 5f66412 -- vendor/open-artifacts/packages`（5f66412 是开始直接修改前的最后一个提交，那时 `packages/` 与上游逐字节一致）。

这一份是摘要。逐次改了哪些文件、为什么，全文在公开仓库 [coda-console/coda-plugin-artifacts](https://github.com/coda-console/coda-plugin-artifacts) 的 `vendor/open-artifacts/CHANGES.md`。
