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
  /** 外面选上了，还要说给框里、框里再画出来。台子几毫秒就来下一下，浏览器又先办鼠标后办这句话；人没这么快，等它画过两帧。 */
  const heard = (one = h) => one.inside('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))').catch(() => {});
  /** 指中网页里的一样，等它选上。 */
  async function choose(selector, n, how, one = h) {
    const before = await one.run(`${DESK}.pointing.get().picked?.id ?? 0`);
    const spot = await one.touch(selector, n, how);
    await until(`选中「${selector}」`, () => one.run(`(${DESK}.pointing.get().picked?.id ?? 0) > ${before}`));
    await heard(one);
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
  const threads = (one = h) => one.run(`${store}.threads.map((t) => ({ id: t.id, text: t.messages[0].text, label: t.label, where: ${DESK}.comments.adapter.label(t.anchor), sure: ${DESK}.page.tools.target(${DESK}.page.file().text, t.anchor).sure, anchor: t.anchor }))`);
  const saved = (n, one = h) => until(`存下了 ${n} 条`, async () => { const all = await threads(one); return all.length === n && all; });
  const card = (one = h) => one.each('[data-comment-card]', '(n) => n.innerText');
  const notes = (one = h) => one.each('[data-comment-note]');
  /** 一样东西的标记在页面上的哪里：它那些字的右上角外面一点（inside.ts 的 OUT）。 */
  async function markSpot(selector, n = 0) {
    await h.spotOf(selector, n); // 滚过去
    await sleep(150); // 标记跟着画
    const [right, top] = await inside(`(() => { const words = document.createRange(); words.selectNodeContents(document.querySelectorAll(${JSON.stringify(selector)})[${n}]); return [words.getBoundingClientRect().right, document.querySelectorAll(${JSON.stringify(selector)})[${n}].getBoundingClientRect().top]; })()`);
    const { x, y } = await run("(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())");
    return { x: x + right + 17, y: y + top + 4 };
  }
  async function pressMark(selector, n = 0) {
    const { x, y } = await markSpot(selector, n);
    await h.press(x, y);
  }
  const openId = () => run(`${store}.active`);

  /** 记住的标记：每个是 { id, look, tone }。 */
  const marks = async () => ((await run('__rig.sent.marks?.marks ?? []'))).filter((one) => one.look === 'mark').map(({ id, tone, text }) => ({ id: id.split('\n')[1], tone, text }));
  /** 要点左上、右上的：Mac 上在指的时候它们让开了，先放下。 */
  const corners = async () => { if (!h.IOS && (await picked()).on) await h.click(POINT); };
  const eye = async (how) => { await corners(); await h.click('.ca-chrome button', `${how}批注标记`); };
  const list = async () => {
    await corners();
    await h.click('.ca-chrome [data-id="comments"]');
    await until('全部批注', () => run(`${store}.listOpen`));
  };
  return { heard, store, WORDS, POINT, picked, pointAt, choose, field, say, threads, saved, card, notes, markSpot, pressMark, openId, marks, eye, list };
}
