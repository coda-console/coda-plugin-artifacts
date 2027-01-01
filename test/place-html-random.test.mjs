// 网页的一处写成地址，随机考：写出去读得回同一处；没碰它的改动走过去再走回来，地址一字不差；删了只答没了，恢复了认回同一处；写偏了的拒得掉。
// 另几条：没说换了哪几段时，原样还在的元素跟得到、页面自己走的那一步和模块一样；说了的、没说的换行写法不影响答案；从任一旧版的地址走到现在，和批注账上跟着的一样（真的版本记录）。
// 种子区间可以用环境变量换：PLACE_FROM、PLACE_ROUNDS。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as main from '../plugin/main.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { anchorOf, findAnchor, followPlace, samePlace } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { bring, isWhole, linesOf, readAt, sameWords, walk } from '../plugin/lib/place.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { unix } from '../plugin/lib/text/diff.mjs';
import { spanAt } from '../plugin/lib/text/spans.mjs';
import { CHANGES, change, modelOf, write } from './support/html-model.mjs';
import { setup } from './support/mock-coda.mjs';
import { placeHistory } from '../plugin/lib/place-history.mjs';
import { madeHistory } from './support/place-history.mjs';
import { random } from './support/random.mjs';
import { isDeepStrictEqual } from 'node:util';

const FROM = Number(process.env.PLACE_FROM ?? 1);
const ROUNDS = Number(process.env.PLACE_ROUNDS ?? 40);
const seeds = Array.from({ length: ROUNDS }, (_, n) => FROM + n);
const THREAD = 't-b0d84b5315e1';
const FILE = '露营 a#1.html';
const PATH = 'text/body';

const docs = (text) => new Map([[PATH, { text }]]);
const lines = (location, v, text, more) => linesOf(htmlFormat, { id: THREAD, location }, { file: FILE, v, ...(text === undefined ? {} : { documents: docs(text) }), ...more });
const read = (line, text) => {
  const { v, ...one } = readAt(line, [FILE]);
  return htmlFormat.readPlace([{ ...one, v }], docs(text)).location;
};
const pageFor = (r) => write(modelOf(r).page, { pretty: r.next() < 0.6, crlf: r.next() < 0.3 }).text;
const spoken = (location, text) => (location.element?.part || !location.element ? { ...location, text: saying(location.text, text.slice(location.text.start, location.text.start + (location.text.length ?? location.text.quote.length))) } : location);

/** 随机一处，照画面存下来的样子造（不经 readPlace）：{ location, plain（一行写得尽） }。 */
function placeOf(r, text) {
  const { elements } = pageOf(text);
  const one = r.pick(elements);
  const view = { wide: 1200, of: [900, 400], at: [0.8, 0.2] };
  const kind = r.int(10);
  if (kind === 0) return { location: { whole: true }, plain: true };
  if (kind === 1) return { location: { whole: true, view: { ...view, empty: true } } };
  if (kind === 2) return { location: { whole: true, view, seen: { words: '还剩 3 个', trail: [['p', 0, 1]] } } };
  if (kind === 3) return { location: anchorOf(text, one.n, { view: { ...view, empty: true } }) };
  if (kind === 4) return { location: anchorOf(text, one.n, { seen: { words: '还剩 3 个', trail: [['p', 0, 1]] }, view }) };
  if (kind === 5) return { location: anchorOf(text, one.n, { seen: { words: '还剩 3 个', copy: [1, 3] } }) };
  if (kind === 6) return { location: anchorOf(text, one.n, r.int(2) ? { view } : {}), plain: true };
  if (kind === 7) { // 账上的旧记录：外面没有标签的几个字，只记着字
    const all = unix(text);
    const start = r.int(8);
    return { location: { text: saying(makeAnchor(all, start, start + 3), all.slice(start, start + 3)) }, plain: true };
  }
  const start = one.start + r.int(one.end - one.start);
  const end = Math.min(one.end, start + 1 + r.int(12));
  const inner = elements.filter((each) => each.start <= start && each.end >= end).at(-1);
  return { location: spoken(anchorOf(text, inner.n, { from: start, to: end }), text), plain: true };
}

test('② 去了回得来：随机一处写成地址，读回是同一处，再写一字不差；写不成一行的只有脚本画的、空白处、抄出来的', () => {
  let count = 0;
  for (const seed of seeds) {
    const r = random(seed);
    const text = pageFor(r);
    for (let n = 0; n < 24; n += 1) {
      const { location, plain } = placeOf(r, text);
      const why = `种子 ${seed}：${JSON.stringify(location)}`;
      const [{ at, gone, sure }, ...more] = lines(location, 3, text);
      assert.deepEqual([more.length, gone, sure], [0, undefined, undefined], why);
      if (!plain) {
        assert.equal(at, `${THREAD}:1`, why);
        const [near] = linesOf(htmlFormat, { location }, { file: FILE, v: 3, documents: docs(text) });
        assert.ok(near.note && read(near.at, text), why);
        continue;
      }
      if (location.text && !location.element) { // 旧记录写得出、说得出原话，照它读不回一处
        assert.throws(() => read(at, text), { code: 'invalid', message: /外面没有标签，网页里指不到/ }, why);
        continue;
      }
      const back = read(at, text);
      assert.deepEqual(lines(back, 3, text)[0].at, at, why);
      if (location.element) assert.ok(samePlace(text, { text: location.text, element: location.element }, { text: back.text, element: back.element }), `${why}\n${at}`);
      else assert.deepEqual(back, location, why);
      count += 1;
    }
  }
  assert.ok(count > ROUNDS * 8);
});

test('写偏了的拒得掉：几个字偏一位、标签的号错一个，和原话对不上就不收；没写版本的号不收', () => {
  let count = 0;
  for (const seed of seeds) {
    const r = random(seed + 10_000);
    const text = pageFor(r);
    const { elements } = pageOf(text);
    for (let n = 0; n < 12; n += 1) {
      const { location } = placeOf(r, text);
      if (!location.element || location.element.seen || location.view?.empty) continue;
      const { path, blocks, words } = readAt(lines(location, 3, text)[0].at, [FILE]);
      assert.throws(() => htmlFormat.readPlace([{ path, blocks, words }], docs(text)), { code: 'invalid', message: '网页的编号只在写明的那一版里作数。带上版本，或者写原文' });
      const own = elements[Number(path[1].slice(1))];
      const tries = blocks.length === 0
        ? [elements[own.n - 1], elements[own.n + 1]].filter(Boolean).map((one) => [{ path: ['dom', `n${one.n}`], blocks }, one.words || `<${one.tag}>`])
        : [[-1, -1], [1, 1], [0, 1], [1, 0]].map(([a, b]) => { const [from, to] = blocks[0].split(':').map(Number); return [from + a, to + b]; })
          .filter(([from, to]) => from >= 0 && from < to && own.start + to <= own.end).map(([from, to]) => [{ path, blocks: [`${from}:${to}`] }, text.slice(own.start + from, own.start + to)]);
      for (const [asked, here] of tries) {
        const off = () => htmlFormat.readPlace([{ ...asked, words, v: 3 }], docs(text));
        if (sameWords(here, words)) assert.doesNotThrow(off);
        else {
          assert.throws(off, { code: 'invalid', message: /^对不上：写的是「[^]*」，第 3 版那里是「[^]*」。照原样抄，或者只写原文$/ }, `种子 ${seed}`);
          count += 1;
        }
      }
    }
  }
  assert.ok(ROUNDS < 20 || count > ROUNDS * 5, `真拒掉的只有 ${count} 个`);
});

// ---- 走过几版 ----

const card = ([title, body]) => `<div class="card"><h3>${title}</h3><p>${body}</p></div>`;
const pageWith = (cards, eol = '\n') => ['<!doctype html>', '<title>露营</title>', '<h1>周末去露营</h1>', '<section class="cards">', ...cards.map(card), '</section>', '<footer>松果营地，周末开放。</footer>', ''].join(eol);
const states = (texts) => texts.map(docs);

test('③ 没碰的不动：前后左右怎么改，走过去地址还指着它；倒着走回来，除了版本一字不差', async () => {
  for (const seed of seeds) {
    const r = random(seed + 20_000);
    const eol = r.int(3) === 0 ? '\r\n' : '\n';
    const mine = ['只待一天', '午餐和一段很长很长的步道'];
    let [head, tail] = [Array.from({ length: 1 + r.int(3) }, (_, n) => [`前 ${n}`, `前面第 ${n} 张卡片的说明`]), Array.from({ length: r.int(3) }, (_, n) => [`后 ${n}`, `后面第 ${n} 张卡片的说明`])];
    const make = () => pageWith([...head, mine, ...tail], eol);
    const texts = [make()];
    const told = {};
    for (let n = 0; n < 2 + r.int(8); n += 1) {
      const side = r.int(2) ? head : tail;
      const kind = r.int(3);
      if (kind === 0 || side.length === 0) side.splice(r.int(side.length + 1), 0, [`新 ${n}`, `种子 ${seed} 新写的第 ${n} 张`]);
      else if (kind === 1) side.splice(r.int(side.length), 1);
      else side.splice(r.int(side.length), 1, [`改 ${n}`, `种子 ${seed} 改过的第 ${n} 张`]);
      texts.push(make());
      if (r.int(2)) told[texts.length] = { s: [spanAt(unix(texts.at(-2)), unix(texts.at(-1)))], actor: 'agent' };
    }
    const past = madeHistory(states(texts), { spans: told });
    const page = pageOf(texts[0]);
    const h3 = page.byTag.get('h3').find((one) => one.words === mine[0]);
    const p = page.elements[h3.n + 1];
    for (const location of [anchorOf(texts[0], h3.n), anchorOf(texts[0], p.n), anchorOf(texts[0], h3.n - 1), spoken(anchorOf(texts[0], p.n, { from: p.tagEnd + 1, to: p.tagEnd + 5 }), texts[0])]) {
      const [was] = lines(location, 1, texts[0]);
      const there = await walk(htmlFormat, location, { from: 1, to: past.head, history: past });
      const [now] = lines(there.location, past.head, texts.at(-1));
      const why = `种子 ${seed}：${JSON.stringify([was, now])}`;
      assert.ok(!now.gone && !now.sure, why);
      assert.equal(readAt(now.at, [FILE]).words, readAt(was.at, [FILE]).words, why);
      assert.deepEqual(there.touched, [], why);
      const back = await walk(htmlFormat, there.location, { from: past.head, to: 1, history: past });
      assert.deepEqual(lines(back.location, 1, texts[0])[0], was, why);
    }
  }
});

test('④ 删了不乱挂：旁边几张一模一样的，写的人说删的是它，只答没了；没说的不许说准；原样恢复认回同一处', async () => {
  for (const seed of seeds) {
    const r = random(seed + 30_000);
    const eol = r.int(3) === 0 ? '\r\n' : '\n';
    const copies = 2 + r.int(4);
    const mine = r.int(copies);
    const same = Array.from({ length: copies }, () => ['两天一夜', '营地、晚餐和篝火']);
    const first = pageWith([['开头', '开头那一张的说明'], ...same, ['末尾', '末尾那一张的说明']], eol);
    const row = card(same[0]) + eol;
    let from = first.indexOf(row);
    for (let n = 0; n < mine; n += 1) from = first.indexOf(row, from + 1);
    const cut = (text) => text.slice(0, from) + text.slice(from + row.length);
    const start = unix(first.slice(0, from)).length;
    const gone = { s: [[start, start + unix(row).length, 0]], actor: 'agent' };
    const later = r.int(3);
    const texts = [first, cut(first)];
    for (let n = 0; n < later; n += 1) texts.push(texts.at(-1).replace('<footer>', `<p>又加了第 ${n} 段</p>${eol}<footer>`));
    texts.push(first);
    const page = pageOf(first);
    const box = page.starts.get(from);
    const [h3, p] = [page.elements[box.n + 1], page.elements[box.n + 2]];
    for (const location of [anchorOf(first, box.n), anchorOf(first, h3.n), anchorOf(first, p.n), spoken(anchorOf(first, p.n, { from: p.tagEnd, to: p.tagEnd + 2 }), first)]) {
      const [was] = lines(location, 1, first);
      for (const spans of [{ 2: gone }, {}]) {
        const past = madeHistory(states(texts), { spans });
        const why = `种子 ${seed}，${copies} 张里的第 ${mine + 1} 张${spans[2] ? '，说了删哪张' : ''}：${was.at}`;
        const went = await walk(htmlFormat, read(was.at, first), { from: 1, to: past.head - 1, history: past });
        const [told] = lines(went.location, past.head - 1, texts.at(-2), { first: [was.at] });
        if (spans[2]) assert.deepEqual([told.gone, told.at], [true, was.at], why);
        else assert.ok(told.gone || told.sure, `${why}：${JSON.stringify(told)}`);
        const back = await bring(htmlFormat, readAt(was.at, [FILE]), { file: FILE, history: past });
        const [now] = lines(back.location, past.head, first);
        if (spans[2]) assert.equal(now.at, was.at.replace('@1#', `@${past.head}#`), why);
      }
    }
  }
});

test('⑥ 没查到不说没有：弄坏一版的内容、拿掉最早几版，走得到的答案照旧，走不到的只答缺哪一版', async () => {
  for (const seed of seeds) {
    const r = random(seed + 40_000);
    const texts = Array.from({ length: 3 + r.int(5) }, (_, n) => pageWith([['第一张', `说明 ${n}`], ['只待一天', '午餐和一段步道']]));
    const whole = madeHistory(states(texts));
    const location = anchorOf(texts[0], pageOf(texts[0]).byTag.get('h3')[1].n);
    const from = 1 + r.int(whole.head);
    const right = await walk(htmlFormat, location, { from, to: whole.head, history: whole });
    const [early, bad] = [r.int(whole.head), 1 + r.int(whole.head)];
    for (const [history, lacks] of [
      [madeHistory(states(texts), { lost: Array.from({ length: early }, (_, n) => n + 1) }), (v) => v <= early],
      [madeHistory(states(texts), { broken: [bad] }), (v) => v === bad || v === bad + 1],
    ]) {
      const got = await walk(htmlFormat, location, { from, to: whole.head, history });
      if (got.missing === undefined) assert.deepEqual(got, right, `种子 ${seed}`);
      else assert.ok(got.missing > from && lacks(got.missing), `种子 ${seed}`);
    }
  }
});

// ---- 随便改着跟 ----

/** 一页改几次，每个元素上一处，随便改；`see(location, 改动, 种子)` 回答跟过去的。 */
function follows(from, see) {
  for (const seed of seeds) {
    const r = random(seed + from);
    const model = modelOf(r);
    const style = { pretty: r.next() < 0.6, crlf: r.next() < 0.3 };
    let before = write(model.page, style).text;
    let held = Array.from({ length: 14 }, () => placeOf(r, before).location);
    for (let n = 0; n < 4; n += 1) {
      for (let k = 1 + r.int(2); k > 0; k -= 1) change(model, r.pick(CHANGES));
      const after = write(model.page, style).text;
      const one = { path: PATH, before: { text: before }, after: { text: after } };
      held = held.map((location) => see(location, one, `种子 ${seed} 第 ${n} 步：${JSON.stringify(location)}`));
      before = after;
    }
  }
}

test('没说换了哪几段的：原样还在、前后都只此一个的元素跟过去还是它；换了才给新的一份；重认认得出的就不是没了的', () => {
  let [kept, same] = [0, 0];
  const sourceOf = (text, path) => {
    const found = pageOf(text).elements.find((one) => `n${one.n}` === path?.[1]);
    return found && text.slice(found.start, found.end);
  };
  const once = (text, part) => text.indexOf(part) !== -1 && text.indexOf(part) === text.lastIndexOf(part);
  follows(50_000, (location, change, why) => {
    const got = htmlFormat.follow(location, change);
    assert.equal(got.location === location, isDeepStrictEqual(got.location, location), why);
    const [before, after] = [change.before.text, change.after.text];
    const { docs: paths, moves } = htmlFormat.tell(location);
    assert.deepEqual([paths, moves], [[PATH], !location.whole], why);
    if (location.whole) {
      assert.deepEqual([got.location === location, got.touched], [true, before !== after], why);
      assert.equal(isWhole(htmlFormat.tell(location)), !(location.view?.empty || location.seen), why);
    }
    if (location.element) { // 页面自己走的那一步，还在不在、准不准和 tell 答的一样
      const [told, own] = [htmlFormat.tell(got.location, docs(after)), followPlace(location, before, after, change)];
      assert.deepEqual([Boolean(own.gone), own.sure, own.location], [Boolean(told.gone), told.sure, got.location], why);
      const was = htmlFormat.tell(location, docs(before));
      const element = !was.gone && !was.sure && !location.element.part && !location.seen ? sourceOf(before, was.path) : undefined;
      if (element && once(before, element) && once(after, element)) {
        assert.deepEqual([Boolean(told.gone), sourceOf(after, told.path)], [false, element], why);
        same += 1;
      }
    }
    const again = htmlFormat.follow(location, { path: PATH, after: change.after });
    if (!again.missed) assert.equal(htmlFormat.tell(again.location, docs(after)).gone, undefined, `${why}：重认说认得出，却是没了的`);
    if (location.whole || again.missed) assert.equal(again.location, location, why);
    kept += 1;
    return got.location;
  });
  assert.ok(kept > ROUNDS * 40 && (ROUNDS < 20 || same > ROUNDS), `${kept} ${same}`);
});

test('换行写成 \\r\\n 的网页，写的人说的换了哪几段一样用得上', () => {
  // 两处：前面添了一行，这一张的标题整个换掉。
  const answers = ['\n', '\r\n'].map((eol) => {
    const cards = [['一', '甲'], ['只待一天', '午餐']];
    const before = pageWith(cards, eol);
    const after = pageWith(cards.with(1, ['看星星去', '午餐']), eol).replace(`<h1>`, `<p>新的</p>${eol}<h1>`);
    const [top, name] = ['<h1>', '只待一天'].map((one) => unix(before).indexOf(one));
    const change = { path: PATH, before: { text: before }, after: { text: after }, s: [[top, top, 10], [name, name + 4, 4]], actor: 'agent' };
    const location = anchorOf(before, pageOf(before).byTag.get('h3')[1].n);
    return [change, { ...change, s: undefined }].map((one) => {
      const got = followPlace(location, one.before.text, one.after.text, one);
      return [got.touched, got.gone, got.sure, findAnchor(after, got.location).element?.words];
    });
  });
  assert.deepEqual(answers[0], [[true, undefined, undefined, '看星星去'], [true, true, undefined, undefined]], '没说的，光看两份字认不出来');
  assert.deepEqual(answers[1], answers[0]);
});

async function opened(t) {
  const { state, workspace, mock } = await setup();
  await writeFile(join(workspace, 'a.html'), '<!doctype html>\n');
  await main.activate(mock.coda);
  const { buffer } = main;
  t.after(() => buffer.close().catch(() => {}));
  return { state, buffer, id: (await buffer.open({ session: 's1', path: 'a.html' })).id };
}

test('旁边有一张一模一样的，写的人说整张换掉的是这一张：说可能是换上来的那一张，不认到旁边去', () => {
  const same = ['两天一夜', '营地、晚餐和篝火'];
  const before = pageWith([same, same]);
  const [old, now] = [card(same), card(same).replace('</div>', '<i>新</i></div>')];
  const from = before.indexOf(old, before.indexOf(old) + 1);
  const after = before.slice(0, from) + now + before.slice(from + old.length);
  const location = anchorOf(before, pageOf(before).starts.get(from).n);
  const got = followPlace(location, before, after, { s: [[from, from + old.length, now.length]], actor: 'agent' });
  assert.deepEqual([got.sure, got.touched, findAnchor(after, got.location).element.start], ['guess', true, from]);
});

test('两条路一个答案：真的版本记录里，任一旧版的地址走到现在，和一版一版跟着走的一样', async (t) => {
  for (const seed of seeds.slice(0, Math.ceil(ROUNDS / 6))) {
    const r = random(seed + 60_000);
    const { state, buffer, id } = await opened(t);
    const now = async () => (await buffer.snapshot(id)).documents[0].data.text;
    const long = r.int(2) ? `<p>${'垫'.repeat(3000)}</p>` : '';
    const cards = [['两天一夜', '营地'], ['只待一天', '午餐'], ['只待一天', '午餐'], ['带上孩子', '帐篷']];
    const put = (text, s) => buffer.write(id, [{ op: 'set', path: PATH, data: { text }, ...(s ? { s } : {}) }], { actor: 'person', session: 's1' });
    await put(pageWith(cards) + long);
    let text = await now();
    let location = anchorOf(text, pageOf(text).byTag.get(r.pick(['h3', 'p', 'div']))[1 + r.int(2)].n);
    const old = [];
    for (let n = 0; n < 7; n += 1) {
      const { version } = await buffer.snapshot(id);
      const [{ at, gone }] = lines(location, version, text);
      if (at && !gone && !at.startsWith(THREAD)) old.push([version, at]);
      const k = r.int(cards.length);
      if (r.int(3) === 0) cards.splice(k, 0, ['只待一天', '午餐']);
      else if (r.int(2) && cards.length > 2) cards.splice(k, 1);
      else cards[k] = [cards[k][0], `${cards[k][1]}，${r.pick(['好', '？', '改过'])}`];
      const next = pageWith(cards) + long;
      const s = r.int(2) ? [spanAt(text, next)] : undefined;
      await put(next, s);
      const stored = (await readHistory(state, id)).versions.at(-1).entries.at(-1);
      location = htmlFormat.follow(location, { path: PATH, before: { text }, after: { text: next }, ...(stored.s ? { s: stored.s, actor: stored.actor } : {}) }).location;
      text = next;
    }
    const history = await placeHistory(state, id);
    const [{ note: _note, ...right }] = lines(location, history.head, text);
    for (const [v, line] of old) {
      const got = await bring(htmlFormat, readAt(line, [FILE]), { file: FILE, history });
      const [{ note: _said, ...one }] = lines(got.location, history.head, text);
      assert.deepEqual([one.at, Boolean(one.gone)], [right.at, Boolean(right.gone)], `种子 ${seed}：第 ${v} 版的 ${line}`);
    }
    await buffer.close();
  }
});
