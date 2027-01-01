# 音乐：读工程文件和单条录音

把 `.dawproject` 和单条录音（`.mp3`、`.wav`、`.m4a`）认成三种文档。只读，不写用户的文件。

| 文件 | 做什么 | 能在页面里用 |
| --- | --- | --- |
| `read.mjs` | `read(source, ext, options)`：认一份文件 | 只在模块里 |
| `documents.mjs` | 三种文档；`index(documents)` 回公共时间线要的 `T` | 能（不引 `node:`） |
| `daw.mjs` | 从 `project.xml` 认轨、片段、速度、拍号、标记 | 能（不引 `node:`） |
| `single.mjs` | 单条录音：一条轨一个片段 | 能（不引 `node:`） |
| `tempo.mjs` | 六位小数、拍秒互换 | 能（不引 `node:`） |
| `xml.mjs` | 严格的小扫描器，记着原文里的字节位置 | 能（不引 `node:`） |
| `pack.mjs` | zip：只读末尾的目录，条目按段取 | 只在 Node 里 |
| `media.mjs` | 认录音、数时长、用 `afconvert` 转、`open(ref, expected)` | 只在 Node 里 |

## XML 为什么自己写

第七段写回是在原文上换几段，要每个元素、每个属性值的起止位置。`@xmldom/xmldom` 只给开头的行列，不给结尾；
它压缩前 95 KB，比整个音乐部分的预算还大。`xml.mjs` 一百来行，不装依赖：

- 位置是**字节**偏移（轨名有中文时和字符下标不一样）。
- 见到 `<!DOCTYPE` 整份拒掉，所以没有外部实体、没有实体套实体。
- 不递归；层数、元素个数、属性个数、大小都有上限。只认 UTF-8。
- 比 expat 松的地方只有跳过不读的部分：XML 声明里头、处理指令的名字、注释里的 `--`。

## 怎么叫

```js
const { documents, problem } = await read(source, ext, { dir, root, tmp, afconvert, signal });
```

- `source` 是 `{ path, hash, size, read(at, length) }`。录音从 `path` 流着读。
- `dir` 是用户那份工程文件所在的目录（`source.path` 可能是另存的一份，不能当它），`root` 是工作区。
  外链解开链接后在 `root` 里面才读；**没给这两样，一个外链都不读**。
- 读不了回 `{ documents: 空, problem }`，不抛。系统错误（读原件出错、磁盘满）照常抛。

## 三种文档

`timeline`：`src`、`by`（认法号）、`unit`（`b` | `s`）、`length`、`tempo`、`meter`、`marks`、`media`、`order`，认不了的整份级的东西在 `lacks`。
`tracks/<键>`：`name`、`kind`、`up`、`level`、`muted?`、`lacks?`、`clips`。`edits/` 这里一份都不出。

- 轨的键用原文件的 `id`；重号的、没有的、带 `+ / [ # @ .` 这类字符的按次序编成 `t<几>`。
- 片段键 `<轨键>-<第几个>`，从 1 起，按开始时刻排。
- `level` 是线性增益（分贝换过了）；原件里静音的带 `muted: true`。改的那半写 `gain`、`mute`，盖过它们。原件的独听不认。
- `media` 的键是录音内容（解开后）的 SHA-256：换个压法重新导出还是同一段。

## 片段的几个数

| 项 | 是什么 |
| --- | --- |
| `at` | 编排里的位置，单位看 `unit`（拍或秒） |
| `in`、`out` | 素材时间：录音是秒；音符这类没有录音的，按编排的单位（拍或秒） |
| `loop` | 素材里绕的那一段。**只有真的绕回去才有**：从 `in` 放到 `loop[1]`，之后在 `loop` 里绕，最后停在 `out` |
| `stretch` | 编排走一个单位（拍或秒），素材走几秒，和公共时间线同一个定义。照原速放的没有这一项 |
| `level` | 只有原件停用的片段有，为 0 |

公开样本 canon 的吉他：外层 `Clip`（0–48 拍，循环区 0–48）套 `Clips` 套内层 `Clip` 套 `Warps`（0 拍→0 秒，48 拍→19.2 秒）。
150 bpm 下 48 拍正好 19.2 秒，认成 `at: [0, 48]`、`in: 0`、`out: 19.2`，不拉伸、不循环。

一个放置里套着好几段的，或者循环里不止一段的，摊成几个 `Clip`，各带一句话。

## 认得的

拍和秒两种时间；片段套片段、按 `reference` 引用的内容；循环；`playStart`、`playStop`；`Warps` 对出来的拉伸；
速度（含直着变的）、拍号、标记；编组轨、母线、效果轨；音量、静音；停用的片段；包里的和外链的录音。

## 认不了的（都写进 `lacks`，位置照认）

- 整份：不认识的元素和属性（逐个点名）；场景（Clip Launcher）里的片段；不属于任何轨的混音通道和片段；指着不存在的轨的片段；写错的速度、拍号。
- 轨：插件和效果；音符轨（没有乐器）；音量、静音和别的自动化；声像；发送到效果轨；输出接到别处；认不得的音量单位；编号重了；直接放在轨上、不在片段里的内容；时间写错、没写多长的片段。
- 片段：拉伸过、拉得不匀；时间对照写错；淡入淡出；视频；片段里的自动化；没有内容；引用找不到、绕成圈；录音丢了、在工作区外面、超过 500 MB、没写完、比这一段短、认不出。

不认、也不说的：颜色、备注、插件的参数和状态、音符本身、`metadata.xml`。

## 单条录音的时长

只认数出来的帧：PCM 的 `.wav` 数它自己的，别的先用 `afconvert` 转成 WAV 再数。没写总帧数的 `.mp3` 转出来头尾多一点静音，长度照转出来的。
没有 `afconvert` 的机器上 `.mp3`、`.m4a` 打不开，说清楚。

看得出没写完的：WAV 的 `data` 比文件长或长度留成 0；m4a 的盒子超出文件或没有 `moov`；mp3 开头记了总字节数而文件更短。
**看不出的**：没记总数的 mp3 从帧中间或帧边上断掉，只是短一截。包里压着的 mp3、m4a 没法跳着读，只看开头认不认得。

## 上限

一份文件、一段录音 500 MB；`project.xml` 32 MB；轨 2000、片段 20000、条目 10000；全部解开 4 GB，超过 512 MB 时最多是文件的 100 倍；
展开套娃和循环的步数 300 万。超了回「读不了」。

## 测试

```sh
node test/fixtures/music/fetch.mjs    # 公开样本取到 .cache/music/，没取就跳过那几条
node --test 'test/music-*.test.mjs'
MUSIC_ROUNDS=20000 node --test test/music-random.test.mjs    # MUSIC_TRACE=1 每例先印种子
```

`test/fixtures/music/` 里的 `tone.mp3`、`tone-bare.mp3`（没记总帧数）、`tone.m4a` 是合成的单音，`node test/fixtures/music/make.mjs` 重造（要 `lame` 和 `afconvert`）。
