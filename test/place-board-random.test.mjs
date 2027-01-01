// 白板的一处写成地址，随机考四条：写出去读得回同一处；没碰它的改动走过去再走回来，地址一字不差；删了只答没了，恢复了认回同一处；偏一位的拒得掉。
// 另两条：跟一步定得下来的跟得对；从任一旧版的地址走到现在，和批注账上跟着的一样（真的版本记录）。
// 种子区间可以用环境变量换：PLACE_FROM、PLACE_ROUNDS。
import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { normalizedElement } from '../plugin/lib/formats/board-elements.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { elementLayers, layerDrawn, layerPart, partLayer, partText, textParts } from '../plugin/lib/oa/board-core.mjs';
import { bring, linesOf, readAt, sameWords, walk, writeAt } from '../plugin/lib/place.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { spanAt } from '../plugin/lib/text/spans.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { placeHistory } from '../plugin/lib/place-history.mjs';
import { madeHistory } from './support/place-history.mjs';
import { random } from './support/random.mjs';
import { settledAt } from './support/place-oracle.mjs';

const FROM = Number(process.env.PLACE_FROM ?? 1);
const ROUNDS = Number(process.env.PLACE_ROUNDS ?? 60);
const seeds = Array.from({ length: ROUNDS }, (_, n) => FROM + n);
const THREAD = 't-b0d84b5315e1';

// ---- 随机的白板 ----

const BITS = ['甲', '乙', '丙', '周三', '同意', ' ', '  ', '\n', '#', '@3', '@3#', ' >> ', '%20', '%', '「', '」', '…', '[2:5]', '.', ',', '(', ')', '/', '😀', 'a', '\t', '　'];
const words = (r, most) => Array.from({ length: 1 + r.int(most) }, () => r.pick(BITS)).join('');
const nameOf = (r) => `${words(r, 5).replace(/[\n\t]/g, '')}图.board.json`;
const svgOf = (layers) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">${layers.map(({ id, d = 9 }) => `<g id="${id}"><rect width="${d}" height="9"/></g>`).join('')}</svg>`).toString('base64')}`;
const layerIds = ['天空', 'a b/c', '100%', '%20', '第[1]层', '一.二', '海(近)', '「框」', 'x,y', '地'];
const put = (documents, id, data) => (data === null ? documents.delete(`elements/${id}`) : documents.set(`elements/${id}`, data));
const at = (r) => ({ x: r.int(2000) - 1000, y: r.int(2000) - 1000 });
function boardOf(r) {
  const documents = new Map([['board/meta', { v: 1, title: '', order: [] }]]);
  const count = 3 + r.int(5);
  for (let n = 0; n < count; n += 1) {
    const id = r.pick([`n${n}`, `card.${n}`, `a:${n}@2`, `~${n}+x`]);
    put(documents, id, r.pick([
      () => ({ type: 'note', ...at(r), w: 260, h: 220, color: 'yellow', text: words(r, 40) }),
      () => ({ type: 'shape', kind: 'rect', ...at(r), w: 100, h: 60, color: 'blue', text: words(r, 6) }),
      () => ({ type: 'container', ...at(r), w: 500, h: 500, text: words(r, 4) }),
      () => ({ type: 'table', ...at(r), head: true, cols: { c1: { at: 1, w: 90 }, c2: { at: 2, w: 90 } }, rows: Object.fromEntries(['r1', 'r2', 'r3'].map((row, i) => [row, { at: i, c1: words(r, 5), c2: words(r, 5) }])) }),
      () => ({ type: 'image', ...at(r), w: 200, h: 100, src: svgOf([...layerIds].sort(() => r.next() - 0.5).slice(0, 1 + r.int(4)).map((one) => ({ id: one }))) }),
    ])());
  }
  return documents;
}
const elementsOf = (documents) => [...documents].filter(([path]) => path.startsWith('elements/')).map(([path, data]) => normalizedElement(path.slice(9), data));
const cornerOf = ({ x, y, w }) => ({ x: Math.round(x + (w ?? 0)), y: Math.round(y) });
/** 几个字的锚，像人选中的那样记着原话；半个表情补全。 */
function wordsOf(text, start, end) {
  const anchor = makeAnchor(text, start, end);
  return saying(anchor, text.slice(anchor.start, anchor.start + anchor.quote.length));
}
/** 一段字里随机几个字，像人选中的那样存下来。 */
function pickWords(r, element, part) {
  const text = partText(element, part);
  if (!text) return null;
  const start = r.int(text.length);
  const end = Math.min(text.length, start + 1 + (r.int(4) === 0 ? r.int(60) : r.int(8)));
  return { ...cornerOf(element), ids: [element.id], part, text: wordsOf(text, start, end) };
}
/** 空地上的数：带两位小数，地址写得尽。 */
const fine = (r, from, many) => (Math.round(from * 100) + r.int(many * 100)) / 100;
/** 随机一处，照画面存下来的样子造（不经 readPlace）。 */
function placeOf(r, documents) {
  const elements = elementsOf(documents);
  const one = r.pick(elements);
  const kind = r.int(8);
  if (kind === 0) return { x: fine(r, -1500, 3000), y: fine(r, -1500, 3000) };
  if (kind === 1) return boardFormat.readPlace([{ short: [fine(r, -1000, 2000), fine(r, -1000, 2000), fine(r, 0.01, r.pick([1, 900])), fine(r, 0.01, 900)] }], documents).location;
  if (kind === 2) return {};
  if (kind === 3) return { ...cornerOf(one), ids: [one.id] };
  if (kind === 4) return boardFormat.readPlace(elements.filter(() => r.int(2) === 0).concat(one).map(({ id }) => ({ short: id })), documents).location;
  const layers = elementLayers(one)?.layers;
  if (layers) return { ...cornerOf(one), ids: [one.id], part: layerPart(r.pick(layers).id) };
  const part = r.pick(textParts(one));
  if (one.type === 'table' && r.int(3) === 0) return { ...cornerOf(one), ids: [one.id], part };
  return pickWords(r, one, part) ?? { ...cornerOf(one), ids: [one.id] };
}
const lines = (location, options) => linesOf(boardFormat, { id: THREAD, location }, options);
const read = (line, names, documents) => {
  const { v, ...one } = readAt(line, names);
  return boardFormat.readPlace([{ ...one, v }], documents).location;
};

test('② 去了回得来：随机一处写成地址，读回是同一处，再写一字不差', () => {
  let count = 0;
  for (const seed of seeds) {
    const r = random(seed);
    const documents = boardOf(r);
    const file = nameOf(r);
    for (let n = 0; n < 12; n += 1) {
      const location = placeOf(r, documents);
      const how = { file, v: 1 + r.int(99), documents };
      const written = lines(location, how);
      const each = written.map((one) => {
        assert.ok(one.at && !one.at.startsWith(THREAD) && !/[\n\r]/.test(one.at) && !one.gone && !one.sure, `种子 ${seed}：${JSON.stringify([location, one])}`);
        return { location: read(one.at, ['别的.md', file], documents) };
      });
      const back = each.length === 1 ? each[0].location : boardFormat.readPlace(each, documents).location;
      assert.deepEqual(back, location, `种子 ${seed}：${written.map((one) => one.at).join(' ')}`);
      assert.deepEqual(lines(back, how), written, `种子 ${seed}`);
      count += written.length;
    }
  }
  assert.ok(count >= ROUNDS * 12);
});

test('一块里有谁只有一个答案：给助手看的那句，和圈下它时记着的是同几样', () => {
  const both = (documents, [x, y, w, h]) => {
    const { location } = boardFormat.readPlace([{ short: [x, y, w, h] }], documents);
    const said = boardFormat.tell(location, documents).note;
    assert.deepEqual([...said.matchAll(/（([^（）]+)）/g)].map((found) => found[1]), location.ids.slice(0, 6), said);
    assert.deepEqual([said.includes('里面没有东西'), said.endsWith('……')], [location.ids.length === 0, location.ids.length > 6], said);
    return location.ids;
  };
  // 只碰到分区的一角、里面的一样没碰到；箭头跟着它的一头，不另算一样。
  const note = (x, y) => ({ type: 'note', x, y, w: 100, h: 100, color: 'yellow', text: '便签' });
  const board = new Map(Object.entries({
    'elements/box': { type: 'container', x: 0, y: 0, w: 1000, h: 1000, text: '分区' }, 'elements/a': note(1100, 100), 'elements/b': note(700, 700),
    'elements/arrow': { type: 'arrow', from: 'a', to: 'b' },
  }));
  assert.deepEqual(both(board, [950, 50, 300, 200]), ['a']);
  for (const seed of seeds) {
    const r = random(seed + 90_000), documents = boardOf(r);
    for (let n = 0; n < 6; n += 1) both(documents, [r.int(2000) - 1000, r.int(2000) - 1000, 1 + r.int(1500), 1 + r.int(1500)]);
  }
});

test('偏一位的拒得掉：两头一起偏、只偏一头，那里的字不一样就不收，说写的是什么、那里是什么', () => {
  let count = 0;
  for (const seed of seeds) {
    const r = random(seed + 10_000);
    const documents = boardOf(r);
    for (const element of elementsOf(documents)) {
      for (const part of textParts(element)) {
        const location = pickWords(r, element, part);
        if (!location) continue;
        const text = partText(element, part);
        const { v, path, blocks: [block], words: said } = readAt(lines(location, { file: 'a.board.json', v: 3, documents })[0].at, ['a.board.json']);
        const [start, end] = block.split(':').map(Number);
        for (const [from, to] of [[start - 1, end - 1], [start + 1, end + 1], [start, end - 1], [start, end + 1], [start - 1, end], [start + 1, end]]) {
          if (from < 0 || to > text.length || from >= to) continue;
          const off = () => boardFormat.readPlace([{ path, blocks: [`${from}:${to}`], words: said, v }], documents);
          // 叠着的字（哈哈哈）、连着的空白，偏一位还是一样的话：凭原话分不出，写出来也一样。
          if (sameWords(text.slice(from, to), said)) assert.doesNotThrow(off);
          else {
            assert.throws(off, { code: 'invalid', message: /^对不上：写的是「[^]*」，第 3 版那里是「[^]*」。照原样抄，或者只写原文$/ }, `种子 ${seed}`);
            count += 1;
          }
        }
      }
    }
  }
  assert.ok(ROUNDS < 20 || count > ROUNDS * 10, `真拒掉的只有 ${count} 个`);
});

// ---- 走过几版 ----

/** 造几版：`change(documents, n)` 改一份副本，回答写的人说的换了哪几处（没有不答）。 */
function versions(first, count, change) {
  const states = [first];
  const spans = {};
  for (let n = 0; n < count; n += 1) {
    const next = new Map(states.at(-1));
    const s = change(next, n);
    states.push(next);
    if (s) spans[states.length] = { s, actor: 'person' };
  }
  return { states, spans };
}
const typed = (before, after) => [spanAt(before, after)];

test('③ 没碰的不动：前后左右怎么改，走过去地址还指着它；倒着走回来，除了版本一字不差', async () => {
  for (const seed of seeds) {
    const r = random(seed + 20_000);
    const first = boardOf(r);
    const own = Array.from({ length: 5 }, (_, n) => `第 ${n} 行原来就有，${words(r, 3).replace(/\s/g, '')}`);
    put(first, 'own', { type: 'note', x: 0, y: 0, w: 260, h: 220, color: 'yellow', text: own.join('\n') });
    put(first, 'pic', { type: 'image', x: 0, y: 0, w: 200, h: 100, src: svgOf([{ id: '天空' }, { id: '地' }]) });
    put(first, 'tab', { type: 'table', x: 0, y: 0, head: true, cols: { c1: { at: 1, w: 90 }, c2: { at: 2, w: 90 } }, rows: { r1: { at: 1, c1: '月', c2: '入' }, r2: { at: 2, c1: '三月', c2: '十二' } } });
    const row = r.int(own.length);
    const text = partText(normalizedElement('own', first.get('elements/own')), 'text');
    const line = text.split('\n')[row];
    const start = text.indexOf(line) + r.int(4);
    const picked = wordsOf(text, start, Math.min(text.indexOf(line) + line.length, start + 2 + r.int(8)));
    const quote = [picked.start, picked.start + picked.quote.length]; // 半个表情补全了的
    const kept = [
      { ids: ['own'], part: 'text', text: picked },
      { ids: ['pic'], part: layerPart('天空') }, { ids: ['tab'], part: 'rows/r2/c2' }, { ids: ['own'] }, { x: 10, y: 20 },
    ];
    let [head, tail] = [own.slice(0, row), own.slice(row + 1)];
    const { states } = versions(first, 2 + r.int(12), (documents, n) => {
      const change = r.int(7);
      const fresh = `新写的第 ${n} 句，种子 ${seed}`;
      const has = (id) => documents.get(`elements/${id}`);
      if (change <= 2) {
        const side = r.int(2) === 0 ? head : tail;
        if (change < 2 || side.length === 0) side.splice(r.int(side.length + 1), 0, fresh);
        else side.splice(r.int(side.length), 1, fresh);
        put(documents, 'own', { ...has('own'), text: [...head, own[row], ...tail].join('\n') });
      } else if (change === 3) put(documents, 'own', { ...has('own'), ...at(r) });
      else if (change === 4) put(documents, 'pic', { ...has('pic'), x: r.int(99), src: svgOf([{ id: '天空' }, { id: '地', d: 10 + n }].sort(() => r.next() - 0.5)) });
      else if (change === 5) put(documents, 'tab', { ...has('tab'), rows: { ...has('tab').rows, r1: { at: 1, c1: fresh, c2: '入' }, [`x${n}`]: { at: r.next() * 5, c1: fresh, c2: '1' } } });
      else put(documents, `more${n}`, { type: 'note', ...at(r), text: own[row] });
    });
    const past = madeHistory(states);
    for (const location of kept) {
      const how = (v) => ({ file: 'a.board.json', v, documents: states[v - 1] });
      const was = lines(location, how(1))[0];
      const there = await walk(boardFormat, location, { from: 1, to: past.head, history: past });
      const now = lines(there.location, how(past.head))[0];
      assert.ok(!now.gone && !now.sure, `种子 ${seed}：${JSON.stringify([was, now])}`);
      const [then, here] = [readAt(was.at, ['a.board.json']), readAt(now.at, ['a.board.json'])];
      assert.deepEqual([here.path, here.words], [then.path, then.words], `种子 ${seed}`);
      if (location.text) {
        const from = text.indexOf(line);
        const shift = partText(normalizedElement('own', states.at(-1).get('elements/own')), 'text').indexOf(line) - from;
        assert.deepEqual(here.blocks, [`${quote[0] + shift}:${quote[1] + shift}`], `种子 ${seed}`);
      }
      if (location.part) assert.deepEqual(there.touched, [], `种子 ${seed}`);
      const back = await walk(boardFormat, there.location, { from: past.head, to: 1, history: past });
      assert.deepEqual(lines(back.location, how(1))[0], was, `种子 ${seed}`);
    }
  }
});

test('④ 删了不乱挂：旁边几样一模一样的，删掉它只答没了；原样恢复认回同一处', async () => {
  for (const seed of seeds) {
    const r = random(seed + 30_000);
    const first = boardOf(r);
    const same = words(r, 4).replace(/\s/g, '') || '同';
    const copies = 2 + r.int(4);
    const mine = r.int(copies);
    const each = Array.from({ length: copies }, (_, n) => n);
    for (const n of each) put(first, `same${n}`, { type: 'note', x: n * 300, y: 0, w: 260, h: 220, color: 'yellow', text: same });
    const rows = Object.fromEntries(each.map((n) => [`r${n}`, { at: n, c1: same, c2: same }]));
    put(first, 'tab', { type: 'table', x: 0, y: 0, cols: { c1: { at: 1, w: 90 }, c2: { at: 2, w: 90 } }, rows });
    put(first, 'pic', { type: 'image', x: 0, y: 0, w: 200, h: 100, src: svgOf(each.map((n) => ({ id: `层 ${n}` }))) });
    const text = each.map(() => same).join('\n');
    put(first, 'own', { type: 'note', x: 0, y: 500, w: 260, h: 220, color: 'yellow', text });
    const drawn = (id, part) => partText(normalizedElement(id, first.get(`elements/${id}`)), part);
    const own = drawn('own', 'text');
    const step = drawn('same0', 'text').length + 1;
    const around = (id, part, whole, from, to) => ({ ids: [id], part, text: wordsOf(whole, from, to) });
    const id = `same${mine}`;
    const { [`r${mine}`]: _row, ...others } = rows;
    const cases = [
      [{ ids: [id] }, id, null],
      [around(id, 'text', drawn(id, 'text'), 0, drawn(id, 'text').length), id, null],
      [{ ids: ['tab'], part: `rows/r${mine}/c2` }, 'tab', { ...first.get('elements/tab'), rows: others }],
      [around('tab', `rows/r${mine}/c1`, drawn('tab', `rows/r${mine}/c1`), 0, 1), 'tab', { ...first.get('elements/tab'), rows: others }],
      [{ ids: ['pic'], part: layerPart(`层 ${mine}`) }, 'pic', { ...first.get('elements/pic'), src: svgOf(each.filter((n) => n !== mine).map((n) => ({ id: `层 ${n}` }))) }],
    ];
    // 一段字里几行一模一样的：删的是哪一行，只有写的人说得出。
    if (own === text) cases.push([around('own', 'text', own, mine * step, mine * step + same.length), 'own', { ...first.get('elements/own'), text: each.slice(1).map(() => same).join('\n') }, [[Math.max(0, mine * step - (mine === copies - 1 ? 1 : 0)), Math.min(own.length, (mine + 1) * step - (mine === copies - 1 ? 1 : 0)), 0]]]);
    for (const [location, changed, data, s] of cases) {
      const later = r.int(4);
      const { states } = versions(first, 2 + later, (documents, n) => {
        if (n === 0) put(documents, changed, data);
        else if (n <= later) put(documents, `more${n}`, { type: 'note', ...at(r), text: same });
        else put(documents, changed, first.get(`elements/${changed}`));
      });
      const past = madeHistory(states, { spans: s ? { 2: { s, actor: 'person' } } : {} });
      const how = (v) => ({ file: 'a.board.json', v, documents: states[v - 1] });
      const why = `种子 ${seed}：${JSON.stringify(location)}`;
      const was = lines(location, how(1))[0];
      const asked = readAt(was.at, ['a.board.json']);
      const gone = await walk(boardFormat, read(was.at, ['a.board.json'], first), { from: 1, to: past.head - 1, history: past });
      const told = lines(gone.location, { ...how(past.head - 1), first: [was.at] });
      assert.deepEqual([told.length, told[0].gone, told[0].at], [1, true, was.at], why);
      const back = await bring(boardFormat, asked, { file: 'a.board.json', history: past });
      assert.deepEqual(lines(back.location, how(past.head))[0], { ...was, at: was.at.replace('@1#', `@${past.head}#`) }, why);
    }
  }
});

test('⑥ 没查到不说没有：拿掉最早几版、弄坏一版的内容，走得到的答案照旧，走不到的只答缺哪一版', async () => {
  for (const seed of seeds) {
    const r = random(seed + 40_000);
    const first = boardOf(r);
    put(first, 'own', { type: 'note', x: 0, y: 0, text: '下周三之前交' });
    const { states } = versions(first, 3 + r.int(8), (documents, n) => put(documents, 'own', r.int(6) === 0 && n > 0 ? null : { type: 'note', x: n + 1, y: 0, text: `${'垫。'.repeat(r.int(4))}下周三之前交` }));
    const whole = madeHistory(states);
    const from = 1 + r.int(whole.head);
    const { location } = boardFormat.readPlace([{ short: 'own' }], first);
    const right = await walk(boardFormat, location, { from, to: whole.head, history: whole });
    const early = r.int(whole.head);
    const bad = 1 + r.int(whole.head);
    for (const [history, lacks] of [
      [madeHistory(states, { lost: Array.from({ length: early }, (_, n) => n + 1) }), (v) => v <= early],
      [madeHistory(states, { broken: [bad] }), (v) => v === bad || v === bad + 1],
    ]) {
      const got = await walk(boardFormat, location, { from, to: whole.head, history });
      if (got.missing === undefined) assert.deepEqual(got, right, `种子 ${seed}`);
      else assert.ok(got.missing > from && lacks(got.missing), `种子 ${seed}：第 ${from} 版起，说缺第 ${got.missing} 版`);
    }
  }
});

test('跟一步：别的元素动了不换不碰；指着字的，字没变不碰、定得下来的跟得对；重认认得出的就不是没了的', () => {
  let [words3, still, lost] = [0, 0, 0];
  for (const seed of seeds) {
    const r = random(seed + 50_000);
    let documents = boardOf(r);
    let locations = Array.from({ length: 10 }, () => placeOf(r, documents));
    for (let n = 0; n < 12; n += 1) {
      const next = new Map(documents);
      const one = r.pick(elementsOf(documents));
      if (!one) break;
      const path = `elements/${one.id}`;
      const data = documents.get(path);
      const cut = (text) => { const from = r.int(text.length + 1); return text.slice(0, from) + (r.int(2) ? words(r, 3) : '') + text.slice(Math.min(text.length, from + r.int(6))); };
      const now = r.int(8) === 0 ? null : typeof data.text === 'string' ? { ...data, text: cut(data.text) } : data.rows ? { ...data, rows: r.int(4) === 0 ? { r1: data.rows.r1 } : { ...data.rows, r1: { ...data.rows.r1, c1: cut(data.rows.r1?.c1 ?? '') } } } : { ...data, src: svgOf([{ id: r.pick(layerIds), d: n }]) };
      put(next, one.id, now);
      const pair = now && boardFormat.wordsChanged(path, data, now);
      const change = { path, before: data, after: now, ...(pair && r.int(2) ? { s: typed(...pair), actor: 'person' } : {}) };
      locations = locations.map((location) => {
        const why = `种子 ${seed} 第 ${n} 步：${JSON.stringify([location, change])}`;
        const got = boardFormat.follow(location, change);
        assert.equal(got.location === location, isDeepStrictEqual(got.location, location), why);
        const ids = location.ids ?? [];
        const mine = ids.includes(one.id);
        const { docs, moves } = boardFormat.tell(location);
        assert.deepEqual([docs, moves], [ids.map((id) => `elements/${id}`), location.part !== undefined], why);
        if (!mine) assert.deepEqual([got.location === location, got.touched], [true, false], why);
        else if (location.part === undefined) assert.deepEqual([got.location === location, got.touched], [true, !isDeepStrictEqual(data, now)], why);
        else {
          const drawn = (element) => (element ? (partLayer(location.part) === null ? partText : layerDrawn)(normalizedElement(one.id, element), location.part) : null);
          const [was, is] = [drawn(data), drawn(now)];
          if (!location.text) assert.deepEqual([got.location === location, got.touched], [true, was !== is], why);
          else if (was === is) assert.deepEqual([got.location === location, got.touched], [true, false], why);
          else if (is === null) assert.deepEqual([got.location === location, got.touched], [true, was !== null], why);
          else if (was !== null) {
            const { start, quote, tail, lost: dropped } = location.text;
            const before = boardFormat.tell(location, documents);
            const known = dropped || tail !== undefined || before.gone || before.sure ? null : settledAt(was, is, start, quote);
            if (known?.lost) {
              assert.equal(got.touched, true, why);
              lost += 1;
            } else if (known) {
              const told = boardFormat.tell(got.location, next);
              assert.deepEqual([got.touched, told.gone, told.sure, told.words, told.blocks], [false, undefined, undefined, quote, [`${known.start}:${known.start + quote.length}`]], why);
              still += 1;
            }
          }
        }
        if (mine && now) {
          const again = boardFormat.follow(location, { path, after: now });
          if (again.missed) assert.equal(again.location, location, why);
          else if (ids.length === 1) assert.ok(!boardFormat.tell(again.location, next).gone, `${why}：重认说认得出，却是没了的`);
        }
        if (location.text) words3 += 1;
        return got.location;
      });
      documents = next;
    }
  }
  assert.ok(ROUNDS < 20 || words3 > ROUNDS * 10, `指着字的只考了 ${words3} 步`); // 轮数少时碰巧没有，不算错
  assert.ok(ROUNDS < 20 || (still > ROUNDS / 2 && lost > ROUNDS / 2), `定得下来的只有 ${still}、${lost} 步`);
});

test('两条路一个答案：真的版本记录里，任一旧版的地址走到现在，和批注账上跟着的一样', async (t) => {
  for (const seed of seeds.slice(0, Math.ceil(ROUNDS / 6))) {
    const r = random(seed + 60_000);
    const env = await baselineEnv(t);
    const LONG = r.int(2) ? `\n${'垫'.repeat(1500)}` : ''; // 四千多字节：版本记录里只放引用
    const write = (text) => env.buffer.write(env.id, [{ op: 'set', path: 'elements/own', data: { type: 'note', x: 0, y: 0, w: 260, h: 220, color: 'yellow', text: text + LONG } }], { actor: 'person', session: 's1' });
    const snapshot = async () => new Map((await env.buffer.snapshot(env.id)).documents.map((one) => [one.path, one.data]));
    const rows = ['一：同意，周三前', '二：同意，周四前', '三：再议'];
    await write(rows.join('\n'));
    const text = partText(normalizedElement('own', (await snapshot()).get('elements/own')), 'text');
    const start = text.indexOf('同意', 8);
    const thread = await env.comments.create(env.id, { anchor: '#wb-own', label: '同意', location: { ids: ['own'], part: 'text', text: saying(makeAnchor(text, start, start + 2), '同意') }, text: '看看' });
    const ledger = async () => (await env.comments.list(env.id)).threads.find((one) => one.id === thread.id).location;
    const old = [];
    for (let n = 0; n < 8; n += 1) {
      const v = (await env.buffer.snapshot(env.id)).version;
      const { at: line } = lines(await ledger(), { file: 'a.board.json', v, documents: await snapshot() })[0];
      if (line) old.push([v, line]);
      if (r.int(3) === 0) rows.splice(r.int(rows.length + 1), 0, `加的第 ${n} 行：同意`);
      else if (r.int(2) && rows.length > 2) rows.splice(r.int(rows.length), 1);
      else rows[r.int(rows.length)] += r.pick(['，好', '？', '，同意']);
      await write(rows.join('\n'));
    }
    const documents = await snapshot();
    const history = await placeHistory(env.state, env.id);
    const how = { file: 'a.board.json', v: history.head, documents };
    const [right] = lines(await ledger(), how);
    assert.ok(old.length > 0);
    for (const [v, line] of old) {
      const got = await bring(boardFormat, readAt(line, ['a.board.json']), { file: 'a.board.json', history });
      const [{ note: _note, ...one }] = lines(got.location, how);
      const { note: _said, ...want } = right;
      assert.deepEqual([one, Boolean(got.told.gone)], [want, Boolean(want.gone)], `种子 ${seed}：第 ${v} 版的 ${line}`);
    }
    // 记录最早几版没了：从没了的那几版起、经过它们的都只答「不在了」，别的答案不变。
    const log = await readHistory(env.state, env.id);
    const early = 2 + r.int(log.head - 2);
    const short = await placeHistory(env.state, env.id, { ...log, versions: log.versions.filter(({ v }) => v > early), snapshots: [] });
    for (const [v, line] of old) await assert.rejects(bring(boardFormat, readAt(line, ['a.board.json']), { file: 'a.board.json', history: short }), { code: 'not_found', message: /^第 \d+ 版的记录已经不在了/ }, `种子 ${seed}：第 ${v} 版`);
    await env.buffer.close();
  }
});
