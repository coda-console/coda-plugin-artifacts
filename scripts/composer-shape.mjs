// 「说一句」的留话框长什么样：有哪几样、次序、大小、位置，一样一样和记下的比；整张停在哪不比（跟着画面挪到哪走，各格式自己那一步查它贴不贴着、盖没盖住），
// 说的那样东西叫什么、名字多宽也不比（前面几步改过它的字）。四种格式共用一张卡片，给一种格式加东西时别的不能跟着变。
// 记下的在 composer-shape.json，是「请助手做」那行词加进来以前的样子。真要改样子时：COMPOSER_RECORD=1 跑带这一项的步骤，重新记，再看差别对不对。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const FILE = new URL('composer-shape.json', import.meta.url);
/** 字的宽窄跟着机器的字体走一点。 */
const NEAR = 1;

const LOOK = `(() => {
  const found = [];
  const walk = (root) => { for (const node of root.querySelectorAll('*')) { if (node.localName === 'textarea' && node.getClientRects().length > 0) found.push(node.closest('[data-comment-card]') ?? node.closest('[data-comments-composer]')); if (node.shadowRoot) walk(node.shadowRoot); } };
  walk(document);
  const [card] = found.filter(Boolean);
  if (!card) return null;
  const at = card.getBoundingClientRect();
  const round = (all) => all.map((one) => Math.round(one * 2) / 2);
  const parts = [...card.querySelectorAll('*')].filter((node) => node.getClientRects().length > 0 && !node.closest('svg svg, svg > *')
    && (node.matches('button, textarea, input, svg, [data-cds-part], [role]') || [...node.childNodes].some((one) => one.nodeType === 3 && one.data.trim())));
  return { place: round([at.x, at.y]), card: round([at.width, at.height]), parts: parts.map((node) => {
    const r = node.getBoundingClientRect(), own = [...node.childNodes].filter((one) => one.nodeType === 3).map((one) => one.data.trim()).join('');
    return { is: [node.localName, node.dataset.cdsPart, node.getAttribute('aria-label'), node.placeholder, own.replace(/[“"「].*[”"」]/, '…'), node.disabled && '灰'].filter(Boolean).join(' '), at: round([r.x - at.x, r.y - at.y, r.width, r.height]) };
  }) };
})()`;

/** `run`：在页面里算一句；`name`：哪种格式、多大、写了没有。要在框停稳以后叫。 */
export async function sameComposer(run, name) {
  let now = null;
  for (let same = 0, i = 0; same < 3 && i < 60; i += 1) { // 连着三次量得一样才算停稳
    const next = await run(LOOK);
    same = next && JSON.stringify(next) === JSON.stringify(now) ? same + 1 : 0;
    now = next;
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.ok(now, '没有留话框');
  const { place: _, ...shape } = now; // 位置只用来看停稳没有
  const all = JSON.parse(await readFile(FILE, 'utf8').catch(() => '{}'));
  if (process.env.COMPOSER_RECORD) {
    all[name] = shape;
    const lines = Object.keys(all).sort().map((key) => `  ${JSON.stringify(key)}: ${JSON.stringify(all[key])}`);
    return writeFile(FILE, `{\n${lines.join(',\n')}\n}\n`);
  }
  const was = all[name];
  assert.ok(was, `没有记过「${name}」`);
  assert.deepEqual(now.parts.map(({ is }) => is), was.parts.map(({ is }) => is), `${name}：有哪几样、次序`);
  const off = (a, b) => a.some((one, i) => Math.abs(one - b[i]) > NEAR);
  // 说的那样东西叫什么不比，它又只占自己那么宽：宽也不比。
  const fixed = (is, at) => (/^span .*…$/.test(is) ? [at[0], at[1], at[3]] : at);
  const moved = [...(off(now.card, was.card) ? [`整张 ${was.card} → ${now.card}`] : []), ...now.parts.flatMap(({ is, at }, i) => (off(fixed(is, at), fixed(is, was.parts[i].at)) ? [`${is} ${was.parts[i].at} → ${at}`] : []))];
  assert.deepEqual(moved, [], `${name}：大小、位置`);
}
