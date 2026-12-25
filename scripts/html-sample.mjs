// 网页测试台的样张（harness-html.mjs）：像助手会写的那种一页，有贴顶的导航、几张一样的卡片、脚本画的一块、按钮和大片留白。
// 里面有一小段测试用的：听外面问话，在网页里算一句（harness-html.mjs 的 inside）。

export const TALK = "addEventListener('message', ({ data, source }) => { if (data && data.run) Promise.resolve((0, eval)(data.code)).then((value) => source.postMessage({ ran: data.run, value }, '*')); });";

/** 各处可以换掉：`title` 是大标题，`cards` 是几张卡片（[名字, 说明]），`more` 接在正文后面，`head` 接在 <head> 末尾。 */
export function samplePage({ title = '周末去露营', cards = [['两天一夜', '营地、晚餐和篝火'], ['只待一天', '午餐和一段步道'], ['带上孩子', '帐篷、手工和星星']], cta = '立即报名', more = '', head = '', gap = 24 } = {}) {
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>周末露营</title>
<script>${TALK}</script>
<style>
:root { --main: #2f6f4f; --gap: ${gap}px }
* { box-sizing: border-box }
body { margin: 0; font: 16px/1.6 -apple-system, "PingFang SC", sans-serif; color: #24302a; background: #fbfaf6 }
nav { position: sticky; top: 0; display: flex; justify-content: space-between; align-items: center; height: 56px; padding: 0 24px; background: #fbfaf6 }
nav b { color: var(--main) }
nav a { margin-left: 16px; color: inherit; text-decoration: none }
header { padding: 56px 24px 40px }
h1 { margin: 0 0 12px; font-size: 44px; line-height: 1.2 }
header p { margin: 0 0 24px; max-width: 30em }
button { padding: 12px 22px; border: 0; border-radius: 10px; background: var(--main); color: #fff; font: inherit; cursor: pointer }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--gap); padding: 0 24px }
.card { padding: 20px 20px 48px; border-radius: 16px; background: #fff; box-shadow: 0 1px 6px #0001 }
.card h3 { margin: 0 0 6px }
.card p { margin: 0 }
#join { padding: 64px 24px 140px }
#join h2, #plan h2 { margin: 0 0 12px }
#plan { padding: 48px 24px 0 }
#plan li { margin: 6px 0 }
footer { padding: 32px 24px; background: #eef1ea; font-size: 14px }
@media (max-width: 640px) { h1 { font-size: 34px } nav a { display: none } }
</style>${head}
</head>
<body>
<nav><b>松果营地</b><span><a href="#plan">日程</a><a href="#join">报名</a></span></nav>
<header>
<h1>${title}</h1>
<p>离城一个小时，草地、松林和一条小溪。周六上午到，周日<b>下午</b>回。</p>
<button id="cta" onclick="this.textContent = '已经报名'">${cta}</button>
</header>
<section class="cards">
${cards.map(([name, words]) => `<div class="card"><h3>${name}</h3><p>${words}</p></div>`).join('\n')}
</section>
<section id="plan"><h2>日程</h2><ul id="list"></ul></section>
<section id="join"><h2>报名</h2><p>名额二十个，满了就不再收。<a id="map" href="https://example.com/map">怎么去</a></p></section>
${more}
<footer>松果营地，周末开放。</footer>
<script>
for (const words of ['周六 10:00 集合', '周六 16:00 搭帐篷', '周日 09:00 步道']) document.getElementById('list').append(Object.assign(document.createElement('li'), { textContent: words }));
</script>
</body>
</html>
`;
}
