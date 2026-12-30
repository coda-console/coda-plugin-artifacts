// 白板测试台共用的一双手：在界面外框上点底边、＋、贴着选中的那一条、右键、名字那一层里的版本。
// `h` 是 harness.mjs 交来的那套工具，用到 evaluate、view、until、mouseClick、key、tool、IOS。

const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

/** 页面里的一句：让「今天」晚 `days` 天（0：拨回来）。只改不带参数的 `new Date()`，查旧版本的时间带上日期、年份时怎么摆。 */
export const laterToday = (days) => `(() => { const real = window.__RealDate ??= Date, by = ${days} * 86400000; window.Date = by ? class extends real { constructor(...args) { if (args.length) super(...args); else super(real.now() + by); } } : real; })()`;

/**
 * 页面里的一句：看旧版本的那一条现在什么样。`out`：要滑才看得全的、出了视口的；`small`：不到 44 的（只在 `touch` 上查）；
 * `lines`：时间那颗上的字占几行、是什么字，`cut`：它装不下。
 */
export const reviewBar = (touch) => `(() => {
  const bar = document.querySelector('.ca-chrome .cc-bar[data-mode="review"]'), box = bar.getBoundingClientRect(), shown = [...bar.querySelectorAll('[data-id]')].filter((n) => n.getClientRects().length);
  const when = bar.querySelector('[data-id="version"]'), tops = [];
  const walker = document.createTreeWalker(when, NodeFilter.SHOW_TEXT);
  for (let text; (text = walker.nextNode());) {
    const range = document.createRange();
    range.selectNodeContents(text);
    for (const r of range.getClientRects()) if (r.width > 1 && !tops.some((top) => Math.abs(top - r.top) < 6)) tops.push(r.top);
  }
  return {
    over: bar.scrollWidth - bar.clientWidth,
    out: shown.filter((n) => { const r = n.getBoundingClientRect(); return r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.left < 0 || r.right > innerWidth; }).map((n) => n.dataset.id),
    small: ${touch} ? shown.map((n) => ({ id: n.dataset.id, r: n.getBoundingClientRect() })).filter(({ r }) => r.width < 43.5 || r.height < 43.5).map(({ id, r }) => id + ' ' + Math.round(r.width) + '×' + Math.round(r.height)) : [],
    lines: tops.length, when: when.innerText, cut: when.scrollWidth > when.clientWidth + 1 || when.getBoundingClientRect().height > box.height + 0.5,
    kept: ['restore', 'leave'].filter((id) => shown.some((n) => n.dataset.id === id)).length,
  };
})()`;

/** 那一条对不对：两颗按钮在、什么都不用滑、按钮够大、时间上该有的字都在。 */
export function reviewBarWrong(seen, days) {
  const day = days === 0 ? /^\d{1,2}:\d{2}/ : days < 300 ? /\d{1,2}月\d{1,2}日[\s\S]*\d{1,2}:\d{2}/ : /\d{4}年\s*\d{1,2}月\d{1,2}日[\s\S]*\d{1,2}:\d{2}/;
  return seen.over > 0 || seen.out.length > 0 || seen.small.length > 0 || seen.cut || seen.kept !== 2 || !day.test(seen.when);
}

/** 选中的那一条：贴着选中的；手机上打字时选着几个字，就在屏幕底下。 */
export const POP = '.ca-chrome :is(.cc-pop, .cc-bar[data-mode="words"]):not([hidden])';

/** 外框上点东西用的：两种摆法同一套名字。 */
export function toolHands(h) {
  const ev = (code) => h.evaluate(h.view(), code);
  const has = (selector) => ev(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
  /** 点 `selector`；点之前确认露在外面、没被盖住、没变灰。 */
  const click = async (selector) => {
    const at = await h.until(`${selector} 点得到`, () => ev(`(() => {
      const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.getClientRects().length);
      if (!node || node.disabled) return null;
      node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = node.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
      return hit && (node.contains(hit) || hit.contains(node)) ? { x, y } : null;
    })()`), 5000).catch(async (error) => {
      throw new Error(`${error.message}；${await ev(`JSON.stringify([...document.querySelectorAll('.ca-chrome [data-layer], .ca-chrome .cc-pop, .ca-chrome .cc-bar, .ca-chrome .cc-plus')].filter((n) => n.getClientRects().length).map((n) => [n.dataset.layer ?? n.className, [...n.querySelectorAll('[data-id]')].map((b) => b.dataset.id + (b.disabled ? '(灰)' : '')).join(' ')]))`)}`);
    });
    await h.mouseClick(at);
  };
  const layer = (id) => `.ca-chrome [data-layer="${id}"]`;
  const open = async (id, from) => {
    if (await has(layer(id))) return;
    await click(`${from === '.cc-pop' ? POP : `.ca-chrome ${from}`} [data-opens="${id}"]`);
    await h.until(`「${id}」那一层开了`, () => has(layer(id)));
  };
  const escape = () => h.key('Escape', 'Escape', 27);
  const noLayer = async () => {
    for (let i = 0; i < 3 && await has('.ca-chrome [data-layer]'); i += 1) await escape();
  };
  // 名字那一层一打开画的是上次读到的列表，新的一到行往下挪：照旧位置点会点在别的行上。
  // 所以等到最上面那一行（现在）就是模块现在的版本号，才算列好了。
  const listed = async () => {
    await open('name', '.cc-tl');
    return h.until('名字那一层列到了现在这一版', async () => {
      const file = await ev(`document.querySelector('#ca-shell .ca-path').textContent`);
      const { current } = await h.tool('versions', { file });
      const rows = await ev(`[...document.querySelectorAll('.ca-chrome [data-layer="name"] .cc-versions [data-id]')].map((node) => ({ n: Number(node.dataset.id), on: node.classList.contains('cc-on'), text: node.innerText.replace(/\\s+/g, ' ') }))`);
      return rows[0]?.n === current && rows;
    });
  };
  const reviewing = () => has('.ca-chrome .cc-bar[data-mode="review"]');
  return {
    ev, has, click, layer, open, escape, noLayer,
    /** 底边（iPhone 在 ＋ 里）的一颗。`inside`：Mac 上它在哪颗点开的那一层里。 */
    async bar(id, inside = null) {
      if (h.IOS) {
        await open('add', '.cc-plus');
        await click(`${layer('add')} [data-id="${id}"]`);
      } else if (inside === null) await click(`.ca-chrome .cc-bar [data-id="${id}"]`);
      else {
        await open(inside, '.cc-bar');
        await click(`${layer(inside)} [data-id="${id}"]`);
      }
    },
    /** 贴着选中的那一条上的一颗；`value`：点开的那一层里挑哪一个。 */
    async pop(id, inside = null, value = null) {
      if (inside === null) return click(`${POP} [data-id="${id}"]`);
      await open(inside, '.cc-pop');
      return click(`${layer(inside)} [data-id="${id}"]${value === null ? '' : ` [data-value="${value}"]`}`);
    },
    popIds: () => ev(`(() => { const pop = document.querySelector('${POP}'); return pop?.getClientRects().length ? [...pop.querySelectorAll('[data-id]')].filter((n) => n.getClientRects().length).map((n) => n.dataset.id).join(' ') : null; })()`),
    hint: () => ev(`(() => { const node = document.querySelector('.ca-chrome .cc-hint'); return node && !node.hidden ? node.textContent : null; })()`),
    /** 右键（长按）那一层里的一颗；点完那一层就收。 */
    async menu(id) {
      await click(`${layer('menu')} [data-id="${id}"]`);
      await h.until('点完那一层收了', async () => !(await has(layer('menu'))));
    },
    /** 左上名字那一层里列的版本，新的在前：[{ n, on, text }]，`on` 是正看着的那一行。看完收起来。 */
    async versions() {
      const rows = await listed();
      await noLayer();
      return rows;
    },
    /** 从名字那一层里点开看版本 `n`（几次改动并成一行时，是包着它的那一行）。 */
    async look(n) {
      const row = (await listed()).findLast((one) => one.n >= n);
      must(row, `名字那一层里没有版本 ${n}`);
      await click(`${layer('name')} .cc-versions [data-id="${row.n}"]`);
      await h.until('底边换成看旧版本的那一条', reviewing);
    },
    reviewing,
    /** 看旧版本时底边那一条上的一颗：prev、next、compare、restore、leave。 */
    review: (id) => click(`.ca-chrome .cc-bar[data-mode="review"] [data-id="${id}"]`),
    /** 收起开着的层；看着旧版本就回到现在。 */
    async back() {
      await noLayer();
      if (!(await reviewing())) return;
      await click('.ca-chrome .cc-bar[data-mode="review"] [data-id="leave"]');
      await h.until('回到现在', async () => !(await reviewing()));
    },
    /** 右上「批注」：全部批注那一块开、关各点一下。 */
    comments: () => click('.ca-chrome .cc-tr [data-id="comments"]'),
    /** 右上那颗眼睛点一下：藏、显批注标记。没有可藏的标记又没藏着时它不在，这里会报点不到。 */
    marks: () => click('.ca-chrome .cc-tr [data-id="marks"]'),
  };
}
