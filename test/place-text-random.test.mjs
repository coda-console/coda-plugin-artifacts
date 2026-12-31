// 文档、参数文件的一处写成地址，随机考：写出去读得回同一处；没碰它的改动走过去再走回来，地址一字不差；删了只答没了，恢复了认回同一处；偏一位的拒得掉。
// 另两条：跟一步定得下来的跟得对；从任一旧版的地址走到现在，和批注账上跟着的一样（真的版本记录）。
// 种子区间可以用环境变量换：PLACE_FROM、PLACE_ROUNDS。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as main from '../plugin/main.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { tuneFormat } from '../plugin/lib/formats/tune.mjs';
import { bring, isWhole, linesOf, quoteOf, readAt, sameWords, walk } from '../plugin/lib/place.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { unix } from '../plugin/lib/text/diff.mjs';
import { spanAt } from '../plugin/lib/text/spans.mjs';
import { setup } from './support/mock-coda.mjs';
import { placeHistory } from '../plugin/lib/place-history.mjs';
import { madeHistory } from './support/place-history.mjs';
import { random } from './support/random.mjs';
import { settledAt } from './support/place-oracle.mjs';
import { isDeepStrictEqual } from 'node:util';

const FROM = Number(process.env.PLACE_FROM ?? 1);
const ROUNDS = Number(process.env.PLACE_ROUNDS ?? 60);
const seeds = Array.from({ length: ROUNDS }, (_, n) => FROM + n);
const THREAD = 't-b0d84b5315e1';
const PATH = 'text/body';
const FILE = '发布 清单#2.md';

const BITS = ['甲', '乙', '待定', '周三', ' ', '  ', '\n', '\n\n', '#', '@3', '@3#', ' >> ', '%20', '「', '」', '…', '[2:5]', '😀', 'a', '\t', '- '];
const words = (r, most) => Array.from({ length: 1 + r.int(most) }, () => r.pick(BITS)).join('');
const docs = (text) => new Map([[PATH, { text }]]);
const wordsAt = (text, start, end) => {
  const anchor = makeAnchor(text, start, end);
  return { text: saying(anchor, text.slice(anchor.start, anchor.start + (anchor.length ?? anchor.quote.length))) };
};
function placeOf(r, source) {
  const text = unix(source);
  if (r.int(12) === 0 || text === '') return { whole: true };
  const start = r.int(text.length);
  return wordsAt(text, start, Math.min(text.length, start + 1 + (r.int(5) === 0 ? r.int(1800) : r.int(12))));
}
const lines = (location, v, source, more) => linesOf(markdownFormat, { id: THREAD, location }, { file: FILE, v, ...(source === undefined ? {} : { documents: docs(source) }), ...more });
/** 原话里恰好有一截像 `」 >> 文件@数字#` 的读不出，说好了先不管（lib/place.mjs 的 insideOf）。 */
const misread = ({ text }, source) => text !== undefined && / >> /.test(source) && />> [^\s#>]+@\d+/.test(quoteOf(text.quote + (text.tail ?? '')));
const read = (line, source) => markdownFormat.readPlace([readAt(line, [FILE])], docs(source)).location;
const eolOf = (r) => (r.int(3) === 0 ? '\r\n' : '\n');
const docOf = (r, eol) => words(r, r.int(8) === 0 ? 900 : 60).replaceAll('\n', eol);

test('② 文档：去了回得来，随机一处写成地址，读回一字不差，再写也一字不差；照位置自己记着的写，也是这一行', () => {
  for (const seed of seeds) {
    const r = random(seed);
    const source = docOf(r, eolOf(r));
    for (let n = 0; n < 12; n += 1) {
      const location = placeOf(r, source);
      if (misread(location, source)) continue;
      const why = `种子 ${seed}：${JSON.stringify(location)}`;
      const [one, ...more] = lines(location, 3, source);
      assert.ok(more.length === 0 && !one.gone && !one.sure && one.at && !one.at.startsWith(THREAD) && !/[\n\r]/.test(one.at), why);
      const back = read(one.at, source);
      assert.deepEqual(back, location, `${why}\n${one.at}`);
      assert.deepEqual(lines(back, 3, source), [one], why);
      assert.equal(lines(location, 3)[0].at, one.at, why);
    }
  }
});

test('几处原文合成一条：头一处在 location，其余在 places，只标前 12 处；整份的不能和别的一起', () => {
  const text = Array.from({ length: 20 }, (_, n) => `第${n}件事`).join('\n');
  const spot = markdownFormat.readPlace(Array.from({ length: 14 }, (_, n) => ({ short: `第${n}件` })), docs(text));
  assert.deepEqual([spot.label, spot.location.text.quote, spot.places.length, spot.places.at(-1).text.quote], ['「第0件」 等 14 处', '第0件', 11, '第11件']);
  assert.throws(() => markdownFormat.readPlace([{ short: '第1件' }, { path: [], blocks: [] }], docs(text)), { code: 'invalid', message: '整份的要单独说，不能和别的一起给' });
  assert.throws(() => markdownFormat.readPlace([{ short: '件事' }], docs(text)), { code: 'invalid' });
  assert.throws(() => markdownFormat.readPlace([{ short: '没有这句' }], docs(text)), { code: 'not_found' });
  assert.throws(() => markdownFormat.readPlace([{ short: [1, 2, 3, 4] }], docs(text)), { code: 'invalid' });
});

test('偏一位的拒得掉', () => {
  let count = 0;
  for (const seed of seeds) {
    const r = random(seed + 10_000);
    const source = docOf(r, eolOf(r));
    const text = unix(source);
    for (let n = 0; n < 8; n += 1) {
      const location = placeOf(r, source);
      if (location.whole || misread(location, source)) continue;
      const { v, path, blocks: [block], words: said } = readAt(lines(location, 3, source)[0].at, [FILE]);
      const [start, end] = block.split(':').map(Number);
      for (const [from, to] of [[start - 1, end - 1], [start + 1, end + 1], [start, end + 1], [start + 1, end]]) {
        if (from < 0 || to > text.length || from >= to) continue;
        const off = () => markdownFormat.readPlace([{ path, blocks: [`${from}:${to}`], words: said, v }], docs(source));
        if (sameWords(text.slice(from, to), said)) assert.doesNotThrow(off);
        else {
          assert.throws(off, { code: 'invalid', message: /^对不上：写的是「[^]*」，第 3 版那里是「[^]*」。照原样抄，或者只写原文$/ }, `种子 ${seed}`);
          count += 1;
        }
      }
    }
  }
  assert.ok(ROUNDS < 20 || count > ROUNDS * 10);
});

test('③ 没碰的不动：前后怎么改，走过去地址还指着它；倒着走回来，除了版本一字不差', async () => {
  for (const seed of seeds) {
    const r = random(seed + 20_000);
    const eol = eolOf(r);
    const mine = '- 只待一天，午餐和一段步道';
    const sides = [0, 1].map((k) => Array.from({ length: 1 + r.int(4) }, (_, n) => `- 原来的${k ? '后' : '前'}面第 ${n} 行`));
    const make = () => [...sides[0], mine, ...sides[1], ''].join(eol);
    const texts = [make()];
    for (let n = 0; n < 2 + r.int(10); n += 1) {
      const side = r.pick(sides);
      const fresh = `- 种子 ${seed} 新写的第 ${n} 行`;
      if (r.int(3) === 0 || side.length === 0) side.splice(r.int(side.length + 1), 0, fresh);
      else side.splice(r.int(side.length), 1, ...(r.int(2) ? [fresh] : []));
      texts.push(make());
    }
    const past = madeHistory(texts.map(docs));
    const start = unix(texts[0]).indexOf(mine) + r.int(6);
    const location = wordsAt(unix(texts[0]), start, start + 2 + r.int(6));
    const [was] = lines(location, 1, texts[0]);
    const there = await walk(markdownFormat, location, { from: 1, to: past.head, history: past });
    const [now] = lines(there.location, past.head, texts.at(-1));
    const why = `种子 ${seed}：${JSON.stringify([was, now])}`;
    const shift = unix(texts.at(-1)).indexOf(mine) - unix(texts[0]).indexOf(mine);
    const { start: from, quote } = location.text;
    assert.deepEqual([now.gone, now.sure, there.touched, readAt(now.at, [FILE]).blocks], [undefined, undefined, [], [`${from + shift}:${from + shift + quote.length}`]], why);
    const back = await walk(markdownFormat, there.location, { from: past.head, to: 1, history: past });
    assert.deepEqual(lines(back.location, 1, texts[0])[0], was, why);
  }
});

test('④ 删了不乱挂：几行一模一样的，写的人说删的是哪一行，只答没了；原样恢复认回同一处', async () => {
  for (const seed of seeds) {
    const r = random(seed + 30_000);
    const eol = eolOf(r);
    const copies = 2 + r.int(4);
    const mine = r.int(copies);
    const row = '- 负责人：待定';
    const all = ['# 清单', ...Array(copies).fill(row), '完。', ''];
    const first = all.join(eol);
    const start = unix(first).indexOf(row) + mine * (row.length + 1);
    const texts = [first, all.toSpliced(1 + mine, 1).join(eol)];
    for (let n = r.int(3); n > 0; n -= 1) texts.push(`${texts.at(-1)}又加了一行${eol}`);
    texts.push(first);
    const past = madeHistory(texts.map(docs), { spans: { 2: { s: [[start, start + row.length + 1, 0]], actor: 'agent' } } });
    const location = wordsAt(unix(first), start + 6, start + 8);
    const [was] = lines(location, 1, first);
    const went = await walk(markdownFormat, read(was.at, first), { from: 1, to: past.head - 1, history: past });
    const [told] = lines(went.location, past.head - 1, texts.at(-2), { first: [was.at] });
    assert.deepEqual([told.gone, told.at, told.note], [true, was.at, '原来说的是「待定」'], `种子 ${seed}`);
    const back = await bring(markdownFormat, readAt(was.at, [FILE]), { file: FILE, history: past });
    assert.equal(lines(back.location, past.head, first)[0].at, was.at.replace('@1#', `@${past.head}#`), `种子 ${seed}`);
  }
});

test('分不清是哪一份：挪了、或刚变成一模一样的才说一次；它自己没了的，别处还有一样的也不说', () => {
  const row = '- 负责人：待定\n', all = row.repeat(60), at = row.length * 30;
  const location = wordsAt(all, at + 2, at + 7);
  const step = (before, after, more) => markdownFormat.follow(location, { path: PATH, before: { text: before }, after: { text: after }, ...more });
  const said = { s: [[at, at + row.length, 0]], actor: 'agent' };
  const gone = step(all, all.slice(row.length), said);
  assert.deepEqual([markdownFormat.tell(gone.location, docs(all.slice(row.length))).gone, gone.touched, gone.twins], [true, true, undefined]);
  const moved = step(all, `新的一行\n${all}`, { s: [[0, 0, 5]], actor: 'agent' });
  assert.deepEqual([moved.location.text.start, moved.touched, moved.twins], [at + 7, false, true]);
  assert.equal(step(all, `${all}末尾`, { s: [[all.length, all.length, 2]], actor: 'agent' }).twins, undefined, '没挪、本来就有几份的不再说');
});

test('⑥ 没查到不说没有：改之前那份不知道的，认得出就换、认不出说 missed，都不说没了', () => {
  for (const seed of seeds) {
    const r = random(seed + 40_000);
    const source = docOf(r, eolOf(r));
    const location = placeOf(r, source);
    if (location.whole) continue;
    const here = markdownFormat.follow(location, { path: PATH, after: { text: source } });
    assert.deepEqual([here.location === location, here.touched, here.missed], [true, false, undefined], `种子 ${seed}`);
    const away = markdownFormat.follow(location, { path: PATH, after: { text: '别的' } });
    if (!'别的'.includes(location.text.quote)) assert.deepEqual([away.location === location, away.touched, away.missed], [true, false, true], `种子 ${seed}`);
  }
});

test('文档：跟一步——定得下来的跟到哪、碰没碰到；换了才给新的一份；在第几行和原话对得上；不知道改之前的照内容重认', () => {
  let [still, lost] = [0, 0];
  for (const seed of seeds) {
    const r = random(seed + 50_000);
    const eol = eolOf(r);
    let source = docOf(r, eol);
    let held = Array.from({ length: 8 }, () => placeOf(r, source));
    // 从前照 \r\n 记的也在里面。
    if (eol === '\r\n' && source.length > 40) held.push({ text: makeAnchor(source, 5, 30) });
    for (let n = 0; n < 8; n += 1) {
      const text = unix(source);
      const from = r.int(text.length + 1);
      const next = text.slice(0, from) + (r.int(3) ? words(r, 4) : '') + text.slice(Math.min(text.length, from + r.int(12)));
      const after = next.replaceAll('\n', eol);
      const change = { path: PATH, before: { text: source }, after: { text: after }, ...(r.int(2) && next !== text ? { s: [spanAt(text, next)], actor: r.pick(['person', 'agent']) } : {}) };
      held = held.map((location) => {
        const why = `种子 ${seed} 第 ${n} 步：${JSON.stringify([location, change])}`;
        const got = markdownFormat.follow(location, change);
        assert.equal(got.location === location, isDeepStrictEqual(got.location, location), why);
        const { docs: paths, moves } = markdownFormat.tell(location);
        assert.deepEqual([paths, moves], [[PATH], Boolean(location.text)], why);
        const told = markdownFormat.tell(got.location, docs(after));
        if (location.text) {
          const { start, quote, tail, lost: was } = location.text;
          const sure = markdownFormat.tell(location, docs(source));
          const known = was || tail !== undefined || quote.includes('\r') || sure.gone || sure.sure ? null : settledAt(text, next, start, quote);
          if (known?.lost) {
            assert.equal(got.touched, true, why);
            lost += 1;
          } else if (known) {
            assert.deepEqual([got.touched, told.gone, told.sure, told.words, told.blocks], [false, undefined, undefined, quote, [`${known.start}:${known.start + quote.length}`]], why);
            still += 1;
          }
          if (!told.gone && told.sure !== 'guess') {
            const [a, b] = told.blocks[0].split(':').map(Number);
            assert.equal(told.words, next.slice(a, b), why);
            assert.match(told.note, new RegExp(`^第 ${next.slice(0, a).split('\n').length}(?:–\\d+)? 行`), why);
          }
          const again = markdownFormat.follow(location, { path: PATH, after: change.after });
          if (!again.missed) assert.equal(markdownFormat.tell(again.location, docs(after)).gone, undefined, `${why}：重认说认得出，却是没了的`);
          else assert.equal(again.location, location, why);
        } else {
          assert.deepEqual([got.location === location, got.touched], [true, source !== after], why);
        }
        return got.location;
      });
      source = after;
    }
  }
  assert.ok(ROUNDS < 20 || (still > ROUNDS && lost > ROUNDS), `定得下来的只有 ${still}、${lost} 步`);
});

test('两条路一个答案：真的版本记录里，任一旧版的地址走到现在，和批注账上跟着的一样', async (t) => {
  for (const seed of seeds.slice(0, Math.ceil(ROUNDS / 6))) {
    const r = random(seed + 60_000);
    const eol = eolOf(r);
    const rows = ['# 清单', '', '- 验收：待定', '- 负责人：待定', '- 场地：待定', '完。'];
    const text = () => rows.join(eol) + eol;
    const { state, workspace, mock } = await setup();
    await writeFile(join(workspace, 'a.md'), text());
    await main.activate(mock.coda);
    const { buffer, comments } = main;
    t.after(() => buffer.close().catch(() => {}));
    const { id } = await buffer.open({ session: 's1', path: 'a.md' });
    const now = async () => (await buffer.snapshot(id)).documents[0].data.text;
    const start = unix(await now()).indexOf('待定', 20);
    const thread = await comments.create(id, { anchor: '', label: '待定', location: wordsAt(unix(await now()), start, start + 2), text: '看看' });
    const ledger = async () => (await comments.thread(id, thread.id)).location;
    const old = [];
    for (let n = 0; n < 8; n += 1) {
      const { version } = await buffer.snapshot(id);
      const [{ at, gone }] = lines(await ledger(), version, await now());
      if (!gone && !at.startsWith(THREAD)) old.push([version, at]);
      const k = 2 + r.int(rows.length - 2);
      if (r.int(3) === 0) rows.splice(k, 0, `- 第 ${n} 件：待定`);
      else if (r.int(2) && rows.length > 4) rows.splice(k, 1);
      else rows[k] += r.pick(['，好', '？', '，待定']);
      const [before, next] = [await now(), text()];
      await buffer.write(id, [{ op: 'set', path: PATH, data: { text: next }, ...(r.int(2) ? { s: [spanAt(unix(before), unix(next))] } : {}) }], { actor: 'person', session: 's1' });
    }
    const history = await placeHistory(state, id);
    const [{ note: _note, ...right }] = lines(await ledger(), history.head, await now());
    for (const [v, line] of old) {
      const got = await bring(markdownFormat, readAt(line, [FILE]), { file: FILE, history });
      const [{ note: _said, ...one }] = lines(got.location, history.head, await now());
      assert.deepEqual(one, right, `种子 ${seed}：第 ${v} 版的 ${line}`);
    }
    await buffer.close();
  }
});

// ---- 参数文件 ----

test('参数文件：随便什么名字写成地址都读得回；几个一起的一样一处；删了的留在原位，恢复了还是它；别的参数变了不算碰到', async () => {
  for (const seed of seeds) {
    const r = random(seed + 70_000);
    const names = [...new Set(Array.from({ length: 6 }, () => words(r, 5).replace(/[\n\t]/g, '/') || 'a'))];
    const first = new Map(names.map((name, n) => [`keys/${name}`, { value: n }]));
    const keys = names.filter(() => r.int(2)).concat(names[0]).filter((name, n, all) => all.indexOf(name) === n);
    const location = { keys };
    const how = (v, documents) => ({ file: '手感.tune', v, documents });
    const was = linesOf(tuneFormat, { id: THREAD, location }, how(1, first));
    assert.equal(was.length, keys.length);
    const back = tuneFormat.readPlace(was.map(({ at }) => readAt(at, ['手感.tune'])), first);
    assert.deepEqual([back.location, linesOf(tuneFormat, { id: THREAD, location: back.location }, how(1, first))], [location, was], `种子 ${seed}`);
    const [gone, other] = [r.pick(keys), names.find((name) => !keys.includes(name))];
    const second = new Map(first);
    second.delete(`keys/${gone}`);
    const third = new Map(first);
    if (other !== undefined) third.set(`keys/${other}`, { value: 99 });
    const past = madeHistory([first, second, third]);
    const went = await walk(tuneFormat, location, { from: 1, to: 2, history: past });
    assert.deepEqual([went.location === location, went.touched], [true, [{ v: 2, path: `keys/${gone}` }]]);
    assert.deepEqual(linesOf(tuneFormat, { id: THREAD, location }, { ...how(2, second), first: was.map(({ at }) => at) }).map((one) => [one.gone, one.at.replace(/@\d+#/, '#')]), keys.map((name, n) => [name === gone ? true : undefined, was[n].at.replace(/@\d+#/, '#')]), `种子 ${seed}`);
    if (keys.length > 1 || gone !== keys[0]) continue;
    const { told } = await bring(tuneFormat, readAt(was[0].at, ['手感.tune']), { file: '手感.tune', history: past });
    assert.equal(told.gone, undefined);
  }
  assert.throws(() => tuneFormat.readPlace([{ short: '没有' }], new Map()), { code: 'not_found' });
  assert.throws(() => tuneFormat.readPlace([{ path: ['keys', 'a'], blocks: ['1:2'] }], new Map([['keys/a', { value: 1 }]])), { code: 'invalid' });
  assert.deepEqual(tuneFormat.tell({ keys: ['a'], from: '主角' }, new Map([['keys/a', { value: 1 }]])), { docs: ['keys/a'], moves: false, path: ['keys', 'a'], note: '现在是 1；从画面里的「主角」点过来' });
  assert.equal(isWhole(tuneFormat.tell({})), true);
});

test('参数文件：真的版本记录里，任一旧版的地址走到现在，和批注账上的一样；动过它的每一版都说碰到', async (t) => {
  for (const seed of seeds.slice(0, Math.ceil(ROUNDS / 6))) {
    const r = random(seed + 80_000);
    const { state, workspace, mock } = await setup();
    await writeFile(join(workspace, '手感.tune'), '{ "速度": 1, "跳 高/低": 2, "a.b": 3 }\n');
    await main.activate(mock.coda);
    const { buffer, comments } = main;
    t.after(() => buffer.close().catch(() => {}));
    const { id } = await buffer.open({ session: 's1', path: '手感.tune' });
    const now = async () => new Map((await buffer.snapshot(id)).documents.map(({ path, data }) => [path, data]));
    const names = [...(await now()).keys()].map((path) => path.slice('keys/'.length));
    assert.equal(names.length, 3);
    const mine = r.pick(names);
    const thread = await comments.create(id, { anchor: '', label: mine, location: { keys: [mine] }, text: '看看' });
    const kept = async () => (await comments.thread(id, thread.id)).location;
    const old = [];
    for (let n = 0; n < 8; n += 1) {
      const { version } = await buffer.snapshot(id);
      const documents = await now();
      const [{ at, note, gone }] = linesOf(tuneFormat, { id: THREAD, location: await kept() }, { file: '手感.tune', v: version, documents });
      assert.deepEqual([note, gone], documents.has(`keys/${mine}`) ? [`现在是 ${documents.get(`keys/${mine}`).value}`, undefined] : [undefined, true], `种子 ${seed}`);
      if (!gone) old.push([version, at]);
      const path = `keys/${r.pick(names)}`;
      await buffer.write(id, [documents.has(path) && r.int(3) === 0 ? { op: 'delete', path } : { op: 'set', path, data: { value: 10 + n } }], { actor: 'person', session: 's1' });
    }
    const history = await placeHistory(state, id);
    const location = await kept();
    const { docs: paths } = tuneFormat.tell(location);
    assert.deepEqual(paths, [`keys/${mine}`]);
    const how = { file: '手感.tune', v: history.head, documents: await now() };
    for (const [v, line] of old) {
      const got = await bring(tuneFormat, readAt(line, ['手感.tune']), { file: '手感.tune', history });
      assert.deepEqual(got.location, location, `种子 ${seed}：第 ${v} 版的 ${line}`);
      assert.deepEqual(linesOf(tuneFormat, { id: THREAD, location: got.location }, how), linesOf(tuneFormat, { id: THREAD, location }, how));
      const { touched } = await walk(tuneFormat, location, { from: v, to: history.head, history });
      const steps = [...await history.steps(v, history.head, paths)];
      assert.deepEqual(touched.map((one) => one.v), steps.map((one) => one.v), `种子 ${seed}：从第 ${v} 版起`);
    }
    await buffer.close();
  }
});
