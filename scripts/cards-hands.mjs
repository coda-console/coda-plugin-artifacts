// 检验白板测试台的一双手：大卡只认它身上的记号（接口第 8 节），等状态变，不按时间等。
// `evaluate(代码)` 在视图里算一句；`until(在等什么, 看一眼, 时限)` 回答第一个为真的结果；`click({ x, y })` 点视图里的一处。

const q = JSON.stringify;
const READ = `(node) => ({
  id: node.dataset.wbId ?? null, href: node.dataset.wbCard, state: node.dataset.wbCardState ?? null, rev: node.dataset.wbCardRev ?? null,
  why: node.querySelector('[data-wb-card-why]')?.textContent ?? null, run: node.querySelector('[data-wb-card-run]')?.textContent ?? null,
  inside: node.querySelector('[data-wb-card-in] > *')?.shadowRoot?.textContent ?? null,
})`;

export function cardHands({ evaluate, until, click }) {
  const cards = () => evaluate(`[...document.querySelectorAll('[data-wb-card]')].map(${READ})`);
  const card = async (id) => (await cards()).find((one) => one.id === id) ?? null;
  const told = async () => (await cards()).map((one) => `${one.id} ${one.href} ${one.state}${one.why ? `（${one.why}）` : ''}`).join('；') || '一张大卡也没有';
  /** 等不到时把每一张卡现在什么样写进错误里。 */
  const wait = (what, probe, ms) => until(what, probe, ms).catch(async (error) => {
    throw new Error(`${error.message}；现在：${await told()}`);
  });
  const state = (id, wanted, ms) => wait(`${id} 到 ${wanted.join('、')}`, async () => {
    const one = await card(id);
    return wanted.includes(one?.state) && one;
  }, ms);
  /** 等它换上另一版：`rev` 是画好以后才改的。 */
  const changed = (id, rev, ms) => wait(`${id} 换一版（原来 ${rev}）`, async () => {
    const one = await card(id);
    return one?.rev && one.rev !== rev && one.state !== 'wait' && one;
  }, ms);
  /** `selector` 中心那一点：露在外面、最上面就是它（或它里面的）才算。 */
  const spot = (selector) => wait(`点得到 ${selector}`, () => evaluate(`(() => {
    const node = document.querySelector(${q(selector)});
    const box = node?.getBoundingClientRect();
    if (!box?.width) return null;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  })()`));
  const tap = async (selector) => click(await spot(selector));
  /** 大卡上的那颗钮：`open` 是右上的「打开」，`run` 是「换它跑」「仍要运行」。 */
  const press = (id, part) => tap(`[data-wb-id=${q(id)}] [data-wb-card-${part}]`);
  return { cards, card, told, state, changed, spot, tap, press };
}
