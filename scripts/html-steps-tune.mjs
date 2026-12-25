// 网页的「调整」：开面板、拖着看、采纳、角上的小标记。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { talking } from './html-talking.mjs';

const PANEL = {
  title: '卡片样子',
  controls: [{ id: 'round', kind: 'slider', label: '圆角', min: 0, max: 40, step: 1, unit: 'px', value: 16 }],
  compute: `function (inputs, artifact, kit) { return kit.set('.card', 'border-radius', inputs.round + 'px'); }`,
  start: `function (artifact, kit) { return { round: kit.number('.card', 'border-radius') }; }`,
};
const BUTTON = '.ca-chrome .cc-tr [data-id="tune"]';

export function steps(h) {
  const { run, inside, until, DESK } = h;
  const { store, pointAt, choose, WORDS } = talking(h);
  const dock = () => run('window.__codaArtifacts.chrome.layout.get().dock');
  /** 贴身条上的几颗，按先后。 */
  const bar = () => h.each('.ca-chrome [data-id="panel"], .ca-chrome [data-id="say"]', '(node) => node.dataset.id');
  /** 网页里卡片现在的圆角，px。 */
  const round = () => inside("parseFloat(getComputedStyle(document.querySelector('.card')).borderTopLeftRadius)");
  const panelOpen = () => run(`Boolean(document.querySelector('.ca-chrome [data-block="tune"]')?.getClientRects().length)`);
  /** 写一页，助手给一块面板。回答文件名。 */
  async function offered() {
    const name = await h.open();
    await h.artifact('propose', { file: name, at: '立即报名', say: '拖一下看看', ...PANEL });
    await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
    return name;
  }
  async function openPanel() {
    await h.click(BUTTON);
    await until('面板开了', panelOpen);
  }
  /** 滑块点到 part（0～1）处。 */
  async function slideTo(part) {
    const track = await until('滑块停稳', async () => {
      const look = () => h.each('.cds-tune-slider-track', '(node) => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, width: r.width }; }');
      const [one, two] = [await look(), (await h.sleep(60), await look())];
      return one.length > 0 && JSON.stringify(one) === JSON.stringify(two) && two[0];
    });
    await h.press(track.x + 1 + (track.width - 2) * part, track.y);
  }
  return [
    {
      id: 'tune-drag', title: '开面板拖着看：卡片当场变圆，文件不动，网页不重来、点过的还在',
      async run() {
        const name = await offered();
        const text = await h.disk(name);
        await inside('void (window.mine = 1)');
        await openPanel();
        await slideTo(0.9);
        const now = await until('卡片变了', async () => { const px = await round(); return px > 30 && px; });
        assert.equal(await inside('window.mine'), 1, '网页重来过');
        assert.equal(await h.disk(name), text);
        // 停右边以后网页不到 640 宽就停下面：面板宽 280。
        const side = h.width - 280 >= 640 ? 'right' : 'bottom';
        assert.equal(await dock(), side, '面板停的那一边');
        await h.shot(side === 'right' ? '拖着停右边' : '拖着停下面');
        await slideTo(0.4);
        await until('接着跟着变', async () => (await round()) === 16);
        return `圆角 16 → ${now} → 16`;
      },
    },
    {
      id: 'tune-adopt', title: '采纳：写进去的就是看到的那一份，画面不重来',
      async run() {
        const name = await offered();
        await inside('void (window.mine = 1)');
        await openPanel();
        await slideTo(0.9);
        const px = await until('卡片变了', async () => { const px = await round(); return px > 30 && px; });
        await h.click('.cds-tune-button', '采纳'); // 面板画在影子树里
        await until('写进去了', async () => (await h.disk(name)).includes(`border-radius: ${px}px`));
        await h.showing(await h.disk(name));
        assert.deepEqual(await inside('[window.mine, parseFloat(getComputedStyle(document.querySelector(".card")).borderTopLeftRadius)]'), [1, px]);
        await h.shot('采纳以后');
      },
    },
    {
      id: 'tune-mark', title: '指的时候能调的那一样角上有小滑杆，点它开那一块；平时没有',
      async run() {
        const name = await h.open();
        await h.artifact('propose', { file: name, at: '名额二十个', ...PANEL });
        await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
        await inside("void document.getElementById('join').scrollIntoView({ block: 'center', behavior: 'instant' })");
        /** 标记画在那一段写着字的地方的右上角（链接是最后几个字）。网页占满整页，框里的位置就是页面的。 */
        const corner = async () => {
          const [right, top] = await inside("[document.getElementById('map').getBoundingClientRect().right, document.querySelector('#join p').getBoundingClientRect().top]");
          return [Math.min(right + 17, h.width - (h.IOS ? 22 : 12)), top + 1];
        };
        await h.press(...(await corner()));
        await h.sleep(300);
        assert.equal(await panelOpen(), false, '没在指的时候那儿没有标记');
        await h.click('.ca-chrome [data-id="point"]');
        await until('在指了', () => run(`${DESK}.pointing.get().on`));
        const spot = await corner();
        await h.sleep(300);
        await h.shot('角上的标记');
        await h.press(...spot);
        await until('点标记开了那一块', panelOpen);
      },
    },
    {
      id: 'tune-bar', title: '选中归某块面板管的一样，贴身条最前面是一颗滑杆（面板后到也出得来）；批注里的小卡片也开得了',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('#join p', 0, WORDS);
        await until('条出来了', async () => (await bar()).length > 0 || (await h.each('.ca-chrome button', '(node) => node.innerText')).includes('说一句'));
        assert.equal((await h.each('.ca-chrome [data-id="panel"]')).length, 0, '没有面板的一样没有滑杆');
        await h.artifact('propose', { file: name, at: '名额二十个', say: '拖一下看看', ...PANEL });
        await until('滑杆出来了', async () => (await h.each('.ca-chrome [data-id="panel"]')).length === 1);
        await h.shot('贴着的条');
        // 助手改了那几个字：条上那一颗还在、开的还是这一块
        const next = (await h.disk(name)).replace('名额二十个', '名额三十个');
        await h.write(name, next);
        await h.showing(next);
        await h.sleep(600);
        await until('滑杆还在', async () => (await h.each('.ca-chrome [data-id="panel"]')).length === 1);
        await h.click('.ca-chrome [data-id="panel"]');
        await until('开了那一块', panelOpen);
        await h.click(BUTTON);
        await until('收起来了', async () => !(await panelOpen()));
        if ((await run(`${DESK}.pointing.get().on`))) await h.click('.ca-chrome [data-id="point"]');
        await run(`${store}.setActive(${store}.threads[0].id)`);
        await until('批注里有小卡片', async () => (await h.each('[data-comment-panel]')).length === 1);
        await h.click('[data-comment-panel]');
        await until('点小卡片开了那一块', panelOpen);
      },
    },
    {
      id: 'tune-two', title: '两块面板：切过去，上一块的效果收掉、拨到的还记着',
      async run() {
        const name = await h.open();
        await h.artifact('propose', { file: name, at: '立即报名', ...PANEL });
        await h.artifact('propose', { file: name, at: '名额二十个', ...PANEL, title: '另一块' });
        await until('两块都到了', () => run(`document.querySelector('${BUTTON} .cc-count')?.textContent === '2'`));
        await openPanel();
        const tabs = () => h.each('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]');
        await until('两页', async () => (await tabs()).length === 2);
        await slideTo(0.9);
        const px = await until('卡片变了', async () => { const px = await round(); return px > 30 && px; });
        const other = (await run(`[...document.querySelectorAll('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]')].find((one) => one.getAttribute('aria-selected') !== 'true').textContent`));
        await h.click('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]', other);
        await until('上一块的效果收掉', async () => (await round()) === 16);
        const first = (await run(`[...document.querySelectorAll('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]')].find((one) => one.getAttribute('aria-selected') !== 'true').textContent`));
        await h.click('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]', first);
        await until('回来还是拨到的那一档', async () => (await round()) === px);
      },
    },
    {
      id: 'tune-wish', title: '没有面板时写一句想怎么调：发给助手，知会里说人想要一块面板',
      async run() {
        await h.open();
        await h.click(BUTTON);
        await h.click('.cds-tune-wish');
        await h.type('卡片疏一点');
        await h.click('.cds-tune-button', '发送');
        await until('知会到了', () => JSON.stringify(h.told.at(-1) ?? '').includes('人想要一块能自己调的面板'));
      },
    },
  ];
}
