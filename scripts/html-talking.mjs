// 网页测试台里「指一处、留话」共用的办法（html-steps-point.mjs、html-steps-together.mjs）。
// 画在网页上的描边、标记都在封闭的影子里，外面看不见：描着哪一处问 desk，标记按它该在的地方真的去点，长什么样看交给框里的那一份（h.sent）。
import assert from 'node:assert/strict';

export function talking(h) {
  const { run, inside, until, sleep, DESK } = h;
  const store = `${DESK}.comments.store.getState()`;
  /** 占满一行的字：点在字上，不点它右边空着的地方。 */
  const WORDS = { fx: 0.08 };
  const POINT = '.ca-chrome [data-id="point"]';
  const picked = (one = h) => one.run(`(({ on, picked }) => ({ on, picked: picked && { up: picked.up, more: picked.more, words: picked.words ?? null, label: ${DESK}.page.tools.label(${DESK}.page.file().text, picked.anchor) } }))(${DESK}.pointing.get())`);
  const pointAt = async (one = h) => {
    await one.click(POINT);
    await until('在指了', async () => (await picked(one)).on);
  };
  /** 指中网页里的一样，等它选上。 */
  async function choose(selector, n, how, one = h) {
    const before = await one.run(`${DESK}.pointing.get().picked?.id ?? 0`);
    const spot = await one.touch(selector, n, how);
    await until(`选中「${selector}」`, () => one.run(`(${DESK}.pointing.get().picked?.id ?? 0) > ${before}`));
    return spot;
  }
  const field = (one = h) => one.run(`(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at?.tagName === 'TEXTAREA' ? at.value : null; })()`);
  /** 对选中的写一句；`send`：发给助手，不然先记下，`null` 是写了不交。 */
  async function say(words, send = false, one = h) {
    await one.click('button', '说一句');
    await until('留话框里有光标', async () => (await field(one)) === '');
    await one.type(words);
    await until('字写进去了', async () => (await field(one)) === words);
    if (send !== null) await one.click('button', send ? '发给助手' : '先记下');
  }
  /** 等它停住：说看不见了要过 0.4 秒才算（spot.ts 的 GONE_MS），那以前量的位置，点下去它已经挪走了。 */
  const steady = (selector) => until(`「${selector}」停住`, async () => {
    const where = () => run(`(() => { const find = (root) => root.querySelector(${JSON.stringify(selector)}) ?? [...root.querySelectorAll('*')].reduce((got, node) => got ?? (node.shadowRoot && find(node.shadowRoot)), null); const r = find(document)?.getBoundingClientRect(); return r ? [r.x, r.y].join() : null; })()`);
    const was = await where();
    await sleep(500);
    return was !== null && (await where()) === was;
  });
  const threads = (one = h) => one.run(`${store}.threads.map((t) => ({ id: t.id, text: t.messages[0].text, label: t.label, where: ${DESK}.comments.adapter.label(t.anchor), sure: ${DESK}.page.tools.target(${DESK}.page.file().text, t.anchor).sure, anchor: t.anchor }))`);
  const saved = (n, one = h) => until(`存下了 ${n} 条`, async () => { const all = await threads(one); return all.length === n && all; });
  const card = (one = h) => one.each('[data-comment-card]', '(n) => n.innerText');
  const notes = (one = h) => one.each('[data-comment-note]');
  /** 一样东西的标记在它那些字的右上角外面一点（inside.ts 的 OUT）。 */
  async function pressMark(selector, n = 0) {
    await h.spotOf(selector, n); // 滚过去
    await sleep(150); // 标记跟着画
    const [right, top] = await inside(`(() => { const words = document.createRange(); words.selectNodeContents(document.querySelectorAll(${JSON.stringify(selector)})[${n}]); return [words.getBoundingClientRect().right, document.querySelectorAll(${JSON.stringify(selector)})[${n}].getBoundingClientRect().top]; })()`);
    const { x, y } = await run("(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())");
    await h.press(x + right + 17, y + top + 4);
  }
  const openId = () => run(`${store}.active`);

  /** 记住的标记：每个是 { id, look, tone }。 */
  const marks = async () => ((await run('__rig.sent.marks?.marks ?? []'))).filter((one) => one.look === 'mark').map(({ id, tone, text }) => ({ id: id.split('\n')[1], tone, text }));
  const list = async () => {
    await h.click('.ca-chrome [data-id="comments"]');
    await until('全部批注', () => run(`${store}.listOpen`));
  };
  return { store, WORDS, POINT, picked, pointAt, choose, field, say, steady, threads, saved, card, notes, pressMark, openId, marks, list };
}
