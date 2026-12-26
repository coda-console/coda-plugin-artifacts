// 随机：几排很像的东西，编号每次从头重排；插、删、对调、搬、改字、删一张同时把隔壁几格改成和它一样、撤销，一步一步走。
// 是不是它，只看生成时自己记着的身份（每个元素一个记号），不拿另一套认法当标准：在的要么认对、要么说没了，删了的一定说没了，撤销回来的一定还认得。
// 「删一张，同时改隔壁」那一步单算：一次写入里两件事叠在一起，分不清是常事，只要求不说「准的」，「多半是」极少。
import assert from 'node:assert/strict';
import test from 'node:test';
import { findAnchor, anchorOf, keepAnchor } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { random } from './support/random.mjs';

const ROUNDS = Number(process.env.ROUNDS ?? 60);
const SEED = Number(process.env.SEED ?? 1);
const FRONT = ['个人', '团队', '企业', '学生', '家庭', '教育', '公益', '体验', '专业', '旗舰'];
const BACK = ['版', '套餐', '计划', '方案', '会员'];
const MORE = ['随时能退', '按月付', '七天试用', '送一个月', '不限人数', '可以开票'];
const WHO = ['刚开始用的人', '三五个人一起用', '人多的公司', '要专人帮忙的'];

/** 一排东西怎么写：`put(标签, 属性, 里面, 记号)` 写一个元素并记下它从哪开始。 */
const KINDS = {
  卡片: (one, n, put) => put('section', `class="plan" id="plan-${n}"`, () => [put('h3', '', one.name, 'h3'), put('p', '', `${one.name}${one.more}。`, 'p'), put('button', `id="buy-${n}"`, '立即购买', 'button')], ''),
  价目: (one, n, put) => put('section', `class="tier" id="tier-${n}"`, () => [put('h3', '', one.name, 'h3'), put('p', '', `${one.price} 元，${one.more}`, 'price'), put('p', '', `适合${one.who}`, 'who')], ''),
  按钮: (one, n, put) => put('button', `class="btn" id="b-${n}"`, `买${one.name}`, ''),
  列表项: (one, n, put) => put('li', `id="item-${n}"`, `${one.name} ${one.price} 元`, ''),
  标题: (one, n, put) => put('h2', `id="step-${n}"`, `第 ${n} 步：开通${one.name}`, ''),
  图片: (one, n, put) => put('img', `class="shot" id="shot-${n}" src="img/${one.price}.png"`, null, ''),
};
/** 写成源码，边写边记：`at` 是记号 → 开始标签在哪。 */
function write(rows, ids) {
  let text = '<!doctype html>\n<title>样子</title>\n<body>\n<h1>都在这里</h1>\n';
  const at = new Map();
  let mark = 0;
  const put = (tag, attrs, inside, part) => {
    at.set(`${mark}/${part}`, text.length);
    const written = ids ? attrs : attrs.replace(/ ?id="[^"]*"/, '').trim();
    text += `<${tag}${written ? ` ${written}` : ''}>`;
    if (inside === null) return;
    if (typeof inside === 'string') text += inside;
    else inside();
    text += `</${tag}>`;
  };
  for (const { kind, items } of rows) {
    text += `<div class="${kind === '列表项' ? 'list' : 'row'}">\n`;
    items.forEach((one, n) => {
      mark = one.mark;
      KINDS[kind](one, n + 1, put);
      text += '\n';
    });
    text += '</div>\n';
  }
  return { text: `${text}<footer>最后一行。</footer>\n</body>\n`, at };
}

/** 删一张时，隔壁那张哪几格可能改成和它一样（名字不改，那是它自己）。 */
const TAKES = { 卡片: ['more'], 价目: ['price', 'more', 'who'], 列表项: ['price'] };

/** 走 `ROUNDS` 份网页，每份十步，每个元素上一条批注。回答各种结果的次数；`tell` 收认错的那几条。 */
function walk(follow, tell = () => {}) {
  const count = { 对: 0, 还在却说没了: 0, 认错: 0, 删了说没了: 0, 删了还说有: 0, 回来了: 0, 没回来: 0, 准的: 0 };
  const both = { 认对: 0, 准的指错: 0, 多半是指错: 0, 可能是指错: 0, 原话在隔壁: 0, 还在却说没了: 0 }; // 「删改」和撤销它的那几步
  for (let round = 0; round < ROUNDS; round += 1) {
    const { int, next, pick } = random(810_000_000 + SEED * 100_000 + round);
    let marks = 0;
    const used = new Set();
    const make = (kind) => {
      for (;;) {
        const one = { name: pick(FRONT) + pick(BACK), more: pick(MORE), who: pick(WHO), price: 10 + int(90) };
        const key = kind === '图片' ? `${one.price}` : one.name;
        if (used.has(kind + key)) continue; // 同一排里不写两个一样的：一样的分不出谁是谁
        used.add(kind + key);
        return { mark: (marks += 1), ...one };
      }
    };
    let rows = Array.from({ length: 1 + int(2) }, () => pick(Object.keys(KINDS))).map((kind) => ({ kind, items: Array.from({ length: 2 + int(5) }, () => make(kind)) }));
    const past = [];
    const ids = next() < 0.7; // 有的网页不写 id
    let before = write(rows, ids);
    const held = [...before.at].map(([mark, start]) => ({ mark, right: true, location: anchorOf(before.text, pageOf(before.text).starts.get(start).n) }));
    for (let step = 0; step < 10; step += 1) {
      let what = '撤销';
      if (past.length > 0 && next() < 0.3) [rows, what] = past.pop();
      else {
        const back = [structuredClone(rows), '撤销'];
        past.push(back);
        const { kind, items } = pick(rows);
        what = pick(['插', '插', '删', '删', '对调', '搬', '改字', '删改']);
        if (what === '插') items.splice(int(items.length + 1), 0, make(kind));
        else if (items.length < 2) continue;
        else if (what === '删') items.splice(int(items.length), 1);
        else if (what === '删改') {
          if (!TAKES[kind]) continue;
          back[1] = '撤销删改';
          const at = int(items.length);
          const [gone] = items.splice(at, 1);
          const near = items[Math.min(at, items.length - 1)];
          for (const key of TAKES[kind]) if (next() < 0.6) near[key] = gone[key];
        } else if (what === '搬') items.splice(int(items.length), 0, ...items.splice(int(items.length), 1));
        else if (what === '对调') {
          const n = int(items.length - 1);
          [items[n], items[n + 1]] = [items[n + 1], items[n]];
        } else if (kind === '卡片') pick(items).more = pick(MORE);
        else pick(items).price += 100;
      }
      const after = write(rows, ids);
      for (const one of [...held]) {
        const [was, place] = [before.at.has(one.mark), after.at.get(one.mark)];
        one.location = follow(one.location, before.text, after.text) ?? one.location;
        assert.ok(JSON.stringify(one.location).length <= 4096);
        const { sure, element } = findAnchor(after.text, one.location);
        if (sure === 'exact') count.准的 += 1;
        if (what.endsWith('删改')) {
          // 里面的一格，一字不差的原话现在在隔壁：照原话认，不是凭编号。
          const words = one.mark.endsWith('/') || !was ? null : before.text.slice(before.at.get(one.mark)).split('</')[0];
          const kindOf = element?.start === place ? '认对' : !element ? '还在却说没了' : words && after.text.startsWith(`${words}</`, element.start) ? '原话在隔壁' : { exact: '准的指错', likely: '多半是指错', guess: '可能是指错' }[sure];
          both[kindOf] += 1;
          if (kindOf === '准的指错') tell({ kindOf, sure, what, where: `种子 ${SEED}，第 ${round} 份第 ${step} 步`, mark: one.mark, found: after.text.slice(element.start, element.end), before: before.text, after: after.text });
          if (kindOf !== '认对') held.splice(held.indexOf(one), 1); // 后面几步不再算它
          continue;
        }
        const kindOf = place === undefined ? (element ? '删了还说有' : '删了说没了') : !element ? (was ? '还在却说没了' : '没回来') : element.start !== place ? '认错' : was ? '对' : '回来了';
        count[kindOf] += 1;
        if (['认错', '删了还说有', '没回来', '还在却说没了'].includes(kindOf)) tell({ kindOf, sure, what, where: `种子 ${SEED}，第 ${round} 份第 ${step} 步`, mark: one.mark, found: element && after.text.slice(element.start, element.end), before: before.text, after: after.text });
      }
      before = after;
    }
  }
  return { count, both };
}

test('很像的一排、编号每次重排：插、删、对调、搬、改字、删一张同时改隔壁、撤销，没有一条说准了却认到隔壁，删了的没有一条还说有，撤销的都回来', (t) => {
  const bad = [];
  const { count, both } = walk(keepAnchor, (one) => bad.push(one));
  const line = (all) => Object.entries(all).map(([name, n]) => `${name} ${n}`).join('；');
  t.diagnostic(`${line(count)}\n删一张同时改隔壁：${line(both)}`);
  assert.ok(count.还在却说没了 < 0.01 * count.对);
  for (const kind of ['认错', '删了还说有', '没回来', '准的指错']) {
    const first = bad.find((one) => one.kindOf === kind);
    assert.equal(count[kind] ?? both[kind], 0, first && `${kind} ${count[kind] ?? both[kind]} 次，头一次：${first.where}，${first.what}，${first.mark}，${first.sure} ${first.found}\n${first.before}\n→\n${first.after}`);
  }
  assert.ok(both.认对 > ROUNDS && both.多半是指错 < 0.03 * both.认对 && both.还在却说没了 < 0.1 * both.认对);
  assert.ok(count.对 > 60 * ROUNDS && count.删了说没了 > ROUNDS && count.回来了 > ROUNDS / 2);
});
