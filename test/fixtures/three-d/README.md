# 三维样本

进仓库的三份都是 CC0 1.0（全文见 `CC0-1.0.txt`），2026-12-27 下载，原样没改。

| 文件 | 是什么 | 谁导出的 | sha256 | 许可写在哪 | 下载地址 |
| --- | --- | --- | --- | --- | --- |
| `robot.glb` | 玩具机器人：骨骼、表情、14 段动画 | FBX2glTF | `047f5e5fb3bb6d378bd1df16ca6137f2a596c99b3a1b5690b4020c05aaf6f319` | 发布处同一目录的 README.md | https://raw.githubusercontent.com/mrdoob/three.js/r188/examples/models/gltf/RobotExpressive/RobotExpressive.glb |
| `cube-visibility.glb` | 几个方块 | Godot Engine | `a4a2863c99bf6f2f008558c995ad176979f920bd235190970fb02e1142faac41` | 发布处的 LICENSE.md | https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CubeVisibility/glTF-Binary/CubeVisibility.glb |
| `instancing.glb` | 一个方块摆 125 处 | JglTF | `1c9425627481346a8c226118f7000db7cd7f80198e9f54331f8b664d16726f3f` | 发布处的 LICENSE.md | https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/SimpleInstancing/glTF-Binary/SimpleInstancing.glb |

`robot-0.4.0.json` 是 0.4.0（`05b2f00a`）打开 `robot.glb` 时记下的零件表（`[[路径, 文档], …]`，那时的 `threeDFormat.parse` 的 `documents`），考从那时升上来的记录。别拿现在的代码重新生成。

## 不进仓库的几份

大的、许可不是 CC0 的、许可写得不一致的（扫描椅子：发布方两处说法对不上）不放进来。`node test/fixtures/three-d/fetch.mjs` 按地址取到 `.cache/three-d/`，
核对 sha256；没取过的，用到它们的测试自己跳过并说出来。
