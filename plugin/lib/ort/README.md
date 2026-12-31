# 跑模型的两个脚本

由 `scripts/build-ort.mjs` 从 npm 上的 [onnxruntime-web](https://github.com/microsoft/onnxruntime) 1.31.1 打成，没有改过代码，不要手改。版本锁在 `build/ort/package-lock.json`。

| 文件 | 出处 | 许可 |
| --- | --- | --- |
| `ort.mjs` | `onnxruntime-web` 的 Node 版连同 `onnxruntime-common` | MIT，`LICENSE` |
| `ort-wasm-simd-threaded.mjs` | `onnxruntime-web` 的 `dist/` 里同名的文件，原样 | MIT，`LICENSE` |

wasm 本体不在这里：人点了才下（`lib/models.mjs`，同一版的 npm 包在公开镜像上的文件），它里面带着的第三方代码和声明见上游 v1.31.1 的 `ThirdPartyNotices.txt`。
