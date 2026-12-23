# 文本状态目录样本（每版存全文）

由提交 8539204 的插件代码真实跑出来的一个 Markdown 文件的状态目录（`state/` 是 `files/<编号>/`），和跑完时的文件、读出来的预期（`expected.json`）。
那时版本记录里每个版本的正文是一份全文；`test/text-storage.test.mjs` 用现在的代码读它、接着往里写，核对一字不差。
重新生成见 `test/support/make-text-sample.mjs` 开头；编号和时间会变，整个目录一起提交。
