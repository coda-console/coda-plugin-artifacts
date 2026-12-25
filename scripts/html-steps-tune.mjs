// 网页的「调整」：开面板、拖着看、采纳、角上的小标记。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';

const PANEL = {
  title: '卡片样子',
  controls: [{ id: 'round', kind: 'slider', label: '圆角', min: 0, max: 40, step: 1, unit: 'px', value: 16 }],
  compute: `function (inputs, artifact, kit) { return kit.set('.card', 'border-radius', inputs.round + 'px'); }`,
  start: `function (artifact, kit) { return { round: kit.number('.card', 'border-radius') }; }`,
};
const BUTTON = '.ca-chrome .cc-tr [data-id="tune"]';

export function steps(h) {
  const { run, inside, until, DESK } = h;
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
        // 窄到放不下时面板停在下面：用 --size=600x760 跑出那一张。
        await h.shot(h.width < 640 ? '停下面' : '拖着');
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
        const [x, y] = await corner();
        await h.sleep(300);
        await h.shot('角上的标记');
        // 提面板时带的那句话让这一段也有批注标记（右上跟着有眼睛那颗）的话，同一个角上滑杆叠在它下面
        const below = (await h.each('.ca-chrome [data-id="marks"]')).length ? 30 : 0;
        await h.press(x, y + below);
        await until('点标记开了那一块', panelOpen);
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
