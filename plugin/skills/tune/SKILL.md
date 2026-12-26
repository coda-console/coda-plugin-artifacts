---
name: tune
description: Coda Artifacts 的可调参数（.tune）用法：做小游戏、动画、界面这类网页，数值要人边看画面边试（手感、节奏、幅度）时读；收到关于 .tune 文件的「[Coda Artifacts 批注]」知会时读。写参数文件、给页面接两行线、交调参面板、给画面链接。
---

# 边看画面边调参数

工程里放一个参数文件，网页自己读它。交一块面板，人拖着看**运行中的画面**跟着变，点「采纳」才写进文件（记一个版本，能撤销、恢复）。拖动时不写文件，也不经过你。

## 参数文件

扩展名 `.tune`，内容是**一层** JSON，值只有数、字、真假；最多 200 个键、64 KB。范围和控件写在面板里，不进文件。

```json
{
  "gravity": 1800,
  "jumpSpeed": 620,
  "coyote": 0.1,
  "shake": 2,
  "hitstop": 0.02
}
```

新建、改值都用你自己的写文件工具直接改。两边改不同的键会自动合。

人在会话侧栏的「Artifacts」里打开它，看到的是**参数页**：一行画面状态、一张照文件先后排的清单，点值能就地改（直接写进文件，能撤销）。相关的参数挨着写，人好找。

## 页面接线

两行：引脚本，把读来的参数交给它。

```html
<script src="/__tune/tune.js"></script>
<script type="module">
  const params = await (await fetch('./feel.tune', { cache: 'no-store' })).json();
  window.tune?.(params, (now) => { /* 开局时抄走的值在这里重设；不需要就省掉 */ });
  // …游戏照常跑
</script>
```

- 推来的值**改在 `params` 这个对象上**，只改本来就有、类型一样的键。要每帧、每次动作现读 `params.gravity`，别开局抄一份。
- **`tune.js` 放在页面所有脚本前面**。放后面，人「在画面里选」的时候游戏会先收到那一下。
- 没装插件、不经转发口打开时这个脚本不存在，`window.tune?.` 什么都不做，页面照常跑。

## 登记画面里的东西

登记以后，人在参数页点「在画面里选」，再点画面里的角色，管它的那几个参数就亮出来，还能就着它说一句。

```js
// 画布里的：box 用画布自己的像素（canvas.width 那套）
window.tune?.part?.('主角', { params: ['gravity', 'jumpSpeed'], on: canvas,
  box: () => player.alive ? { x: player.x, y: player.y, w: player.w, h: player.h } : null });
window.tune?.part?.('敌人', { params: ['enemySpeed'], on: canvas, box: () => enemies.map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h })) });
// 普通网页：直接给元素；会重画的给函数
window.tune?.part?.('标题', { params: ['titleSize'], box: () => document.querySelector('h1') });
```

- 名字用人的话。`params` 写文件里的键名。一样东西登记一次就行；同名再登记是换成新的。
- `box` 是一个元素，或一个函数，回答框、元素、它们的数组，看不见时 `null`。只在人点的那一刻调，写现在的位置。
- 画布有镜头、缩放，或按屏幕像素比放大过的，框要照画的时候同样换算：`x: (player.x - camera.x) * scale * ratio`。
- 同一张画布里后登记的在上；不是这个顺序时在框里加 `z`，大的在上。

`coda-artifacts_artifact_versions({ file: "feel.tune" })` 在有画面接着时多一个 `live`，可以自己查接对了没有：`screens` 里每张画面用上了第几版、出没出错、登记了什么（`unknown` 是文件里没有的键名），`unread` 是页面没认出的参数（多半是名字或类型对不上），`unclaimed` 是没有哪样东西提到的参数。

批注里写着「从画面里的「主角」点过来」的，说的就是那样东西。

## 交面板

人说「跳起来发飘」「打击感弱」「想自己调」这类说不准改到多少的话，给面板；要求说得清楚（「重力改成 2000」）直接改文件。

`coda-artifacts_artifact_propose({ file: "feel.tune", at: ["gravity", "jumpSpeed"], say, title, controls, compute, start?, presets? })`

- `at` 是这块面板关系到的参数名（新开一条批注）；回已有批注改用 `thread`。
- 人能把面板弹成浮在画面上的小窗，手机上就这么边看边调：那里没有键盘，要打字的控件只能看，别靠它。
- **控件的 `id` 直接用参数名**：它就停在文件里现在的数上，人改过也跟着走；人在画面里点到一样东西，同名的那几个会亮起来。管的不是那个参数的值（比如倍数），就另起一个编号。
- 不同名、但从现在的数算得出来的（跳多高），用 `start(artifact, kit)` 回答 `{ 控件编号: 现在该停在哪 }`；抽象的（爽快）不用写，0 就是现状。
- 控件 1 到 3 个为宜，用人的话起名；`value` 是现在的样子；想推荐别的数，放进 `presets`，别写在 `value` 里。控件写法同别的面板（`slider`、`toggle`、`choice`、`stepper`…）。
- `compute(inputs, artifact, kit)` 回答改动：`kit.get(名)` 读现在的值，`kit.set({ 名: 值 })` 改，`kit.toward({ 名: 目标 }, t)` 从现在往目标走 t 成（t 为 0 不动）。
- 有一个同名的控件，或带了 `start`，`compute` 就照取值直接写：人没拨过的控件由参数页保证不改任何地方。两样都没有的，停在 `value` 时什么都别写，不然会把人后来改的数写回去。

「重力、跳多高、爽快程度」的例子（参数同上，现在跳高约 107）：

```json
{
  "title": "跳跃手感",
  "controls": [
    { "id": "gravity", "kind": "slider", "label": "重力", "min": 800, "max": 3200, "step": 50, "value": 1800 },
    { "id": "height", "kind": "slider", "label": "跳多高", "min": 60, "max": 180, "step": 1, "value": 107 },
    { "id": "crisp", "kind": "slider", "label": "爽快", "min": 0, "max": 1, "step": 0.05, "ends": ["稳", "爽"], "value": 0 }
  ]
}
```

```js
(inputs, artifact, kit) => [
  // 改重力时保住跳的高度：起跳速度跟着算。
  ...kit.set({ gravity: inputs.gravity, jumpSpeed: Math.round(Math.sqrt(2 * inputs.gravity * inputs.height)) }),
  ...kit.toward({ coyote: 0.14, shake: 6, hitstop: 0.07 }, inputs.crisp),
]
```

```js
// start：跳多高不是文件里的参数，从现在的两个数算出来
(artifact, kit) => ({ height: Math.round(kit.get('jumpSpeed') ** 2 / (2 * kit.get('gravity'))) })
```

## 给画面链接

起好开发服务器后交面板，回答里带 `live.link`（形如 `http://127.0.0.1:…/__tune/open?file=…&port=PORT`）。

- `PORT` 换成开发服务器的端口；页面不在根路径另加 `&to=/路径`。写进回复给人点。
- 人第一次打开会看到一句话，要到参数页（侧栏「Artifacts」里打开这个 `.tune`）点「允许」。**你不能替人点。** 换了端口要人再点一次。一次只接一个画面。换去接另一个之前，请人先关掉旧的那个画面：几个画面共用一个地址，旧的还开着，它发的请求会到新的那边。
- 回答带 `live.problem`（端口被占）就原样告诉人，别换端口自己起转发。
- 链接在 Coda 的网页预览里打开。预览说端口没开放时，告诉人把链接里的端口号加进后端状态目录的 `web-preview-ports`；那个文件由人改。

## 经这个口不灵的

- 没有热更新和页面自己的 WebSocket：改完代码请人点参数页的「重新载入画面」。开发服务器在本机直接打开时热更新正常，**不代表**人那边也有。
- Cookie 登录、跳到外站、超过 8 MiB 的上传不行。
- 页面里写死 `localhost:别的端口` 的接口，别的设备到不了；接口走相对路径。
- `python3 -m http.server` 要加 `--bind 127.0.0.1`；它的音频、视频在预览里放不了。
- 改过 `hmr.port`、`base`、HTTPS 的开发服务器没试过。
