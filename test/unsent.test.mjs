// 没交上的改动存在客户端的那一格里（plugin/view/host/unsent.mjs）：分条、原样带着别的条目、装不下时先保最近的、页面要走时先发再存。
// 白板一处处怎么比、怎么补（capabilities/unsent-board.mjs）的纯函数也在这里。接着真的缓冲层跑的在 view-db-write、markdown-sync。
import assert from 'node:assert/strict';
import test from 'node:test';
import { applied, compare, digest, marksOf, plan } from '../plugin/view/host/capabilities/unsent-board.mjs';
import { showUnsent } from '../plugin/view/host/unsent-bar.mjs';
import { draftStorage } from '../plugin/view/host/shims.mjs';
import { SPACE, fit, fitWords, watchLeaving } from '../plugin/view/host/unsent.mjs';
import { slot } from './support/kept.mjs';
import { random } from './support/random.mjs';
import { editorSource } from './support/editor.mjs';
import { virtualClock } from './support/sync-world.mjs';

const step = (key, words, after = 0) => ({ key, after, write: { op: 'update', path: key, patch: { text: words } }, was: [] });
const body = (steps, last = 0) => ({ prefix: 'p-', last, steps });

test('按会话和文件编号分条；存的时候原样带着载入时看到的别的条目；确认了只清自己的', () => {
  const client = slot();
  const one = client.page();
  one.unsent.opened('f', 's1');
  let mine = body([step('t', '甲')]);
  const draft = one.unsent.keep('f', 'text', () => mine);
  draft.changed();
  const two = client.page(); // 另一个会话，后载入的
  two.unsent.opened('f', 's2');
  assert.deepEqual(two.unsent.leftovers('f', 'text'), [], '别的会话的不拿来补交');
  two.unsent.keep('f', 'text', () => body([step('t', '乙')])).changed();
  assert.deepEqual(client.entries().map((entry) => [entry.session, entry.steps[0].write.patch.text]), [['s1', '甲'], ['s2', '乙']]);
  const three = client.page();
  three.unsent.opened('g', 's1');
  assert.deepEqual(three.unsent.leftovers('g', 'text'), [], '别的文件的也不拿');
  three.unsent.opened('f', 's1');
  assert.deepEqual(three.unsent.leftovers('f', 'board'), []);
  const [left] = three.unsent.leftovers('f', 'text');
  assert.equal(left.steps[0].write.patch.text, '甲');
  three.unsent.settle(left);
  assert.deepEqual(client.entries().map((entry) => entry.session), ['s2']);
  // 第一页还开着，它不知道别人存过什么：它清掉自己的，把格子整份盖过去。
  mine = null;
  draft.release();
  assert.equal(client.kept, null);
});

test('平时一改就存、最多隔 50 毫秒一次；没有改动就不碰那一格；页面要走时先让编辑器发、再马上存', async () => {
  const client = slot();
  const clock = virtualClock();
  let saves = 0;
  const { unsent, coda } = client.page({ clock });
  const real = coda.setState;
  coda.setState = (value) => { saves += 1; real(value); };
  unsent.opened('f', 's1');
  let steps = [];
  const draft = unsent.keep('f', 'text', () => body(steps));
  draft.changed();
  assert.equal(saves, 0);
  await clock.run(1000);
  steps = [step('t', '一')];
  draft.changed();
  assert.equal(saves, 1, '第一下马上存');
  for (const words of ['二', '三', '四']) {
    steps = [step('t', words)];
    draft.changed();
  }
  assert.equal(saves, 1);
  await clock.run(1100);
  assert.equal(saves, 2);
  assert.equal(client.entries()[0].steps[0].write.patch.text, '四');
  // 要走时：编辑器先把刚写的交出来，存下的才是最后的样子。
  const page = new EventTarget();
  page.addEventListener('openartifacts:leaving', () => { steps = [step('t', '五')]; });
  const handlers = {};
  watchLeaving({ on: (name, run) => { handlers[name] = run; } }, page, unsent);
  handlers.visibility(true);
  assert.equal(client.entries()[0].steps[0].write.patch.text, '四');
  handlers.visibility(false);
  assert.equal(client.entries()[0].steps[0].write.patch.text, '五', '宿主停下时客户端给的信号');
  page.addEventListener('openartifacts:leaving', () => { steps = [step('t', '六')]; });
  page.dispatchEvent(new Event('pagehide'));
  assert.equal(client.entries()[0].steps[0].write.patch.text, '六');
});

test('存不进去（没有桥、平台不收）不影响别的', () => {
  const client = slot();
  const { unsent, coda } = client.page();
  coda.setState = () => { throw new Error('不收'); };
  unsent.opened('f', 's1');
  unsent.keep('f', 'text', () => body([step('t', '一')])).changed();
  unsent.leave();
  client.kept = { unsent: [{ 乱: 1 }, null, 3] };
  const next = client.page().unsent;
  next.opened('f', 's1');
  assert.deepEqual(next.leftovers('f', 'text'), [], '看不懂的条目不要');
});

test('装不下：先保最近的，同一个文档的几步一起留、一起丢，丢了的记得下来', () => {
  const big = 'x'.repeat(SPACE);
  const old = { id: '旧', session: 's', path: 'a', kind: 'board', prefix: 'o-', last: 1, at: 1, steps: [step('elements/a', 'y'.repeat(SPACE / 2))] };
  const now = { id: '新', session: 's', path: 'b', kind: 'board', prefix: 'n-', last: 9, at: 2, steps: [step('elements/pic', '一', 7), step('elements/note', '小', 8), step('elements/pic', big, 8)] };
  const [first, second] = fit([old, now]);
  assert.equal(first.id, '旧');
  assert.equal(first.steps.length, 1);
  assert.deepEqual(second.steps.map(({ key }) => key), ['elements/note']);
  assert.deepEqual(second.lost, [{ key: 'elements/pic', after: 7 }]);
  // 两条都大：留新的。
  const both = fit([old, { ...now, steps: [step('elements/n', 'z'.repeat(SPACE / 2))] }]);
  assert.deepEqual(both.map(({ id, steps, lost }) => [id, steps.length, lost?.length ?? 0]), [['旧', 0, 1], ['新', 1, 0]]);
});

test('随机：装得下就原样；装不下时总数不超、每一处不是留着就是记成没保住', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const { int } = random(seed);
    const entries = Array.from({ length: 1 + int(5) }, (_, n) => ({
      id: `e${n}`, session: 's', path: `p${int(3)}`, kind: 'board', prefix: 'p-', last: 9, at: int(1000),
      steps: Array.from({ length: 1 + int(6) }, (_, k) => step(`k${int(4)}`, 'x'.repeat(int(300)), k)),
    }));
    const space = 200 + int(2500);
    const kept = fit(entries, space);
    assert.ok(JSON.stringify({ unsent: kept }).length <= space, `种子 ${seed}`);
    if (JSON.stringify({ unsent: entries }).length + entries.length + 2 <= space) assert.deepEqual(kept, entries, `种子 ${seed}`);
    for (const entry of kept) {
      const whole = entries.find(({ id }) => id === entry.id);
      const lost = new Set((entry.lost ?? []).map(({ key }) => key));
      for (const key of new Set(whole.steps.map((one) => one.key))) {
        const [was, now] = [whole, entry].map((one) => one.steps.filter((each) => each.key === key));
        assert.deepEqual(now, lost.has(key) ? [] : was, `种子 ${seed}`);
      }
    }
  }
});

test('一处改动和现在比：还是改之前的样子才写，已经是改之后的样子不用写，都不是就不碰；键的先后不算', () => {
  const base = { type: 'shape', x: 1, text: '原', style: { a: 1, b: 2 } };
  const update = { op: 'update', path: 'elements/a', patch: { text: '新', style: { b: 3 }, w: 5, x: null } };
  const change = { write: update, was: marksOf(update, base) };
  assert.equal(compare(change, { style: { b: 2, a: 1 }, text: '原', x: 1, type: 'shape' }), 'write');
  assert.equal(compare(change, { ...base, type: '别的' }), 'write', '别的字段变了不碍事');
  assert.equal(compare(change, { ...base, text: '别人写的' }), 'clash');
  assert.equal(compare(change, { ...base, w: 9 }), 'clash');
  assert.equal(compare(change, applied(update, base)), 'done');
  assert.equal(compare(change, { ...base, text: '新' }), 'write', '一半已经是了');
  assert.equal(compare(change, undefined), 'clash');
  const made = { write: { op: 'set', path: 'elements/n', data: { text: '新的' } }, was: marksOf({ op: 'set' }, undefined) };
  assert.equal(compare(made, undefined), 'write');
  assert.equal(compare(made, { text: '新的' }), 'done');
  assert.equal(compare(made, { text: '别的' }), 'clash');
  const gone = { write: { op: 'delete', path: 'elements/a' }, was: marksOf({ op: 'delete' }, base) };
  assert.equal(compare(gone, base), 'write');
  assert.equal(compare(gone, undefined), 'done');
  assert.equal(compare(gone, { ...base, text: '别人刚改的' }), 'clash');
  assert.notEqual(digest('ab'), digest('ba'));
  assert.equal(digest(undefined), null);
});

test('自己写进去以后没人再动过，才接着往上写：回执要和快照对得上，内容变了、版本变了都照平常比', () => {
  const key = 'elements/a';
  const write = (text) => ({ op: 'update', path: key, patch: { text } });
  // 第一笔落了地、写出时去掉了末尾的空格，第二笔留着底；第二笔记的「改之前」是页面上的原话，只有「没人再动过」时才对得上。
  const entry = { steps: [{ key, after: 0, write: write('2 '), was: marksOf(write('2 '), { text: '1' }) }, { key, after: 1, write: write('4'), was: marksOf(write('4'), { text: '2 ' }) }] };
  const run = (receipt, { version = 8, sha256 = 'two' } = {}) => plan(entry, { version, documents: [{ path: key, sha256, data: { text: '2' } }] }, (step) => (step.after === 0 ? { hashes: { [key]: 'two' }, ...receipt } : null)).writes.length;
  const recorded = { recorded: true, version: 8, current: 8 };
  assert.equal(run(recorded), 1);
  assert.equal(run({ ...recorded, current: 9 }, { version: 9 }), 0, '问的时候就有人改过了');
  assert.equal(run(recorded, { version: 9 }), 0, '问完以后又有了新的一版');
  assert.equal(run(recorded, { sha256: 'three' }), 0, '外部改动还没记完：版本号没动，内容已经变了');
  assert.equal(run({ version: 8 }, { version: 12 }), 1, '内存里的回执只看那一处的内容');
  assert.equal(run({ version: 8 }, { sha256: 'three' }), 0);
});

test('没人再动过只算自己写的那几处：别的字段、整个换、删除照旧和留底时比；新建、整个换的才算整份', () => {
  const key = 'elements/a';
  const was = { text: '原来的', color: 'red', box: { w: 1, h: 1 } };
  const update = (patch) => ({ op: 'update', path: key, patch });
  const set = { op: 'set', path: key, data: { text: '人写的' } };
  const gone = { op: 'delete', path: key };
  // 头一笔写进去了，之后没人动过；第二笔留着底。`others`：头一笔落地之前助手改的，页面没听说。
  const run = (first, second, others = {}) => {
    const seen = applied(first, was);
    const now = { ...applied(first, { ...was, ...others }), ...(first.op === 'set' ? { size: '补上的' } : {}) };
    if (now.color) now.color = now.color.trim();
    const entry = { steps: [{ key, after: 0, write: first, was: marksOf(first, was) }, { key, after: 1, write: second, was: marksOf(second, seen) }] };
    const result = plan(entry, { version: 8, documents: [{ path: key, sha256: 'now', data: now }] }, (step) => (step.after === 0 ? { version: 8, hashes: { [key]: 'now' } } : null));
    return result.writes.length === 1 ? '写' : result.clashed.length === 1 ? '留' : '没有';
  };
  const color = update({ color: 'yellow ' });
  const theirs = { text: '助手改的' };
  assert.equal(run(color, update({ color: 'blue' }), theirs), '写', '同一处接着写');
  assert.equal(run(color, update({ text: '人写的' }), theirs), '留');
  assert.equal(run(color, update({ color: 'blue', text: '人写的' }), theirs), '留', '有一处不是自己的就都留着');
  for (const second of [set, gone]) {
    assert.equal(run(color, second, theirs), '留', `${second.op}：别处被助手改过`);
    assert.equal(run(color, second), '写', `${second.op}：没人改过，只是写出时规整了`);
  }
  assert.equal(run(update({ box: { w: 2 } }), update({ box: { w: 3 } }), { box: { w: 1, h: 9 } }), '写');
  assert.equal(run(update({ box: { w: 2 } }), update({ box: { h: 3 } }), { box: { w: 1, h: 9 } }), '留', '里面一层也分开算');
  for (const second of [update({ text: '又写的' }), { ...set, data: { text: '换掉' } }, gone]) assert.equal(run({ op: 'set', path: key, data: { text: '新建的' } }, second), '写', '头一笔是整份的');
});

test('原来没有的那一层里，自己只写了一格：旁边那格是助手涂的，就不当成自己的', () => {
  const key = 'elements/t';
  const paint = (cell, color) => ({ op: 'update', path: key, patch: { fills: { r2: { [cell]: color } } } });
  const [first, second] = [paint('c1', 'pink'), paint('c2', 'blue')];
  const table = { type: 'table' };
  const entry = { steps: [{ key, after: 0, write: first, was: marksOf(first, table) }, { key, after: 1, write: second, was: marksOf(second, applied(first, table)) }] };
  const run = (fills, receipt) => plan(entry, { version: 9, documents: [{ path: key, sha256: 'now', data: { type: 'table', fills } }] }, (step) => (step.after === 0 ? receipt : null));
  for (const receipt of [{ version: 8, hashes: { [key]: 'now' } }, { recorded: true, version: 8, current: 9, hashes: { [key]: 'now' }, wrote: { [key]: 'now' } }]) {
    const theirs = run({ r2: { c1: 'pink', c2: 'green' } }, receipt);
    assert.deepEqual([theirs.writes, theirs.clashed.length], [[], 1]);
    assert.equal(run({ r2: { c1: 'pink' } }, receipt).writes.length, 1, '没人涂过的照样补上');
  }
});

// 一个会规整的小模块：标签去掉首尾空格，坐标有上限，新建的补一个默认字段。人写、助手写、别处有人写随便排，写的几批依次落地、随时断开。
test('随机：补交不盖掉页面没听说过的改动；没有这种改动时一处不少地补上，也不误报', () => {
  const key = 'elements/a';
  const seen = { clashed: 0, written: 0, apart: 0 };
  const tidy = (data) => (data === undefined ? undefined : { size: '默认', ...data, ...(data.label === undefined ? {} : { label: data.label.trim() }), ...(data.x === undefined ? {} : { x: Math.min(data.x, 100) }) });
  const spots = { label: (n) => ({ label: `字${n} ` }), x: (n) => ({ x: n % 3 === 0 ? 900 + n : n }), one: (n) => ({ fills: { r: { a: `色${n}` } } }), two: (n) => ({ fills: { r: { b: `色${n}` } } }), color: (n) => ({ color: `漆${n}` }) };
  for (let seed = 1; seed <= 6000; seed += 1) {
    const { int, pick } = random(seed);
    let n = 0;
    let [version, module] = [1, tidy({ type: 'arrow', label: '原', ...(int(2) === 0 ? { fills: { r: { a: '底' } } } : {}) })];
    let heard = module; // 页面听说的最近一份
    let unheard = false; // 页面最后一次听说之后，助手动过这个元素
    let deaf = false; // 已经听不到了
    const steps = [];
    const receipts = [];
    const versions = []; // 每一批落地之后模块写出的样子
    let [settled, gap] = [true, false]; // settled：头一批落地之后助手没再动过它；gap：两批落地之间别处有人写过
    let elsewhere = false;
    const local = () => steps.reduce((data, step) => applied(step.write, data), heard);
    const land = () => {
      const step = steps[receipts.length];
      if (!step || (step.write.op === 'update' && module === undefined)) return;
      if (receipts.length > 0 && elsewhere) gap = true;
      elsewhere = false;
      module = tidy(applied(step.write, module));
      version += 1;
      versions.push(module);
      receipts.push(version);
    };
    const agent = () => {
      module = module === undefined ? undefined : int(6) === 0 ? undefined : tidy(applied({ op: 'update', patch: spots[pick(Object.keys(spots))](1000 + (n += 1)) }, module));
      version += 1;
      elsewhere = true;
      if (receipts.length > 0) settled = false;
      if (!deaf && receipts.length === 0 && int(2) === 0) heard = module; // 有落了地的之后就算断开了：回执没等到，事件也没到
      else unheard = true;
    };
    for (let acts = 3 + int(6); acts > 0; acts -= 1) {
      const what = int(7);
      if (what < 3) {
        const base = local();
        const write = base === undefined ? { op: 'set', path: key, data: { type: 'arrow', ...spots.label((n += 1)), ...spots.x(n) } }
          : int(4) === 0 ? { op: 'delete', path: key } : { op: 'update', path: key, patch: spots[pick(Object.keys(spots))]((n += 1)) };
        steps.push({ key, after: steps.length, write, was: marksOf(write, base) });
        deaf = true; // 有没确认的写了：之后助手改的都算没听说，免得要模仿引擎怎么叠
      } else if (what < 5) land();
      else if (what === 5) agent();
      else {
        version += 1;
        elsewhere = true;
      }
    }
    if (steps.length === receipts.length) continue;
    const restarted = int(2) === 0;
    const landed = (step) => {
      const at = steps.indexOf(step);
      if (at >= receipts.length) return null;
      const [now, then] = [digest(module), digest(versions[at])];
      return restarted ? { recorded: true, version: receipts[at], current: version, hashes: { [key]: now }, wrote: { [key]: then } } : { version: receipts[at], hashes: { [key]: then } };
    };
    const documents = module === undefined ? [] : [{ path: key, sha256: digest(module), data: module }];
    const { writes, clashed } = plan({ steps }, { version, documents }, landed);
    const after = tidy(writes.reduce((data, write) => applied(write, data), module));
    const wanted = tidy(local());
    const which = `种子 ${seed}`;
    if (!unheard && (!gap || receipts.length < 2)) {
      assert.deepEqual([clashed.length, after], [0, wanted], which);
      seen.written += 1;
    } else if (clashed.length > 0) {
      assert.deepEqual(after, module, `${which}：说了对不上就一处都不写`);
      seen.clashed += 1;
    } else if (settled || unheard) {
      // 没说对不上：写到的每一处，现在的样子都得是页面看到过的（或本来就和要写的一样）。
      let page = heard;
      for (const step of steps) {
        if (landed(step)) {
          page = applied(step.write, page);
          continue;
        }
        const whole = step.write.op !== 'update';
        const spotsOf = whole ? [[]] : marksOf(step.write, page).map(([keys]) => keys);
        const value = (data, keys) => keys.reduce((one, part) => one?.[part], data);
        for (const keys of spotsOf) {
          const now = digest(value(module, keys));
          const fine = [digest(value(page, keys)), digest(value(tidy(page), keys)), digest(value(tidy(applied(step.write, page)), keys)), digest(value(applied(step.write, page), keys))];
          if (steps.findIndex((one) => !landed(one)) === steps.indexOf(step)) assert.ok(fine.includes(now), `${which}：盖掉了页面没听说过的 ${keys.join('.') || '整个元素'}`);
        }
        page = applied(step.write, page);
      }
      seen.apart += 1;
    }
  }
  assert.ok(Object.values(seen).every((count) => count > 100), JSON.stringify(seen));
});

test('补上了在名字旁说一句、几秒就收；外壳自己有话时让给它；界面没好之前的话留到好了再说', async () => {
  const { unsent } = slot().page();
  const { unsent: fresh } = { unsent };
  let facts = { name: '甲', path: 'a.md' };
  const file = { watchers: new Set(), get: () => facts, subscribe: (one) => { file.watchers.add(one); return () => file.watchers.delete(one); } };
  const wrapped = showUnsent({ id: 'f', file, unsent: fresh, flashMs: 20, page: null });
  assert.equal(wrapped.get(), facts, '平时就是外壳给的那份');
  fresh.tell({ id: 'f', restored: 1, lost: 0, stuck: null });
  fresh.tell({ id: '别的', restored: 0, lost: 3, stuck: null });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(wrapped.get().problem.text, '刚写的补上了', '外框还没画出来，不数时间');
  const seen = [];
  const stop = wrapped.subscribe((next) => seen.push(next.problem?.text));
  assert.equal(wrapped.get(), wrapped.get());
  facts = { ...facts, problem: { text: '写回失败' } };
  assert.equal(wrapped.get().problem.text, '写回失败');
  facts = { name: '甲', path: 'a.md' };
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(seen, [undefined]);
  stop();
  assert.equal(file.watchers.size, 0);
});

/** 只有那一条用得到的几样 DOM。每个元素的下沿由 `bottoms` 给。 */
function smallPage() {
  const style = new Map();
  const sizes = [];
  const marks = new Set();
  const make = (tag) => ({
    tag, children: [], dataset: {}, listeners: {}, hidden: false, bottom: 0,
    append(...more) { for (const one of more) { one.parent = this; this.children.push(one); } },
    after(one) { one.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, one); },
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); },
    addEventListener(name, run) { this.listeners[name] = run; },
    getBoundingClientRect() { return { bottom: this.bottom }; },
  });
  const bars = make('div'), gone = make('div'), leave = make('div');
  bars.append(gone, leave);
  class ResizeObserver {
    constructor(run) { this.run = run; this.seen = new Set(); sizes.push(this); }
    observe(one) { this.seen.add(one); }
    unobserve(one) { this.seen.delete(one); }
    disconnect() { this.seen.clear(); }
  }
  return {
    bars, gone, leave, style, marks,
    resized: (one) => sizes.filter((size) => size.seen.has(one)).forEach((size) => size.run()),
    page: { createElement: make, getElementById: (id) => ({ 'ca-gone': gone, 'ca-bars': bars })[id], defaultView: { ResizeObserver }, documentElement: { toggleAttribute: (name, on) => (on ? marks.add(name) : marks.delete(name)), style: { setProperty: (name, value) => style.set(name, value), removeProperty: (name) => style.delete(name) } } },
  };
}

test('对不上的那一条：内容让到它下面，「不要了」就收回去；换到别的文件时撤掉，那份底还在', () => {
  const { unsent } = slot().page();
  const settled = [];
  const listening = { ...unsent, settle: (entry) => settled.push(entry.id) };
  const { bars, gone, leave, style, resized, page } = smallPage();
  const file = { get: () => ({}), subscribe: () => () => {} };
  const stuck = (id) => ({ id: 'f', restored: 0, lost: 0, stuck: { id, stuck: { count: 1, words: ['我写的'], why: null } } });

  const first = new AbortController();
  showUnsent({ id: 'f', file, unsent: listening, page, signal: first.signal });
  unsent.tell(stuck('甲'));
  const [, bar] = bars.children;
  assert.deepEqual(bars.children, [gone, bar, leave], '挨着「连不上…了」，在一会儿就收的那几条上面');
  bar.bottom = 86.4;
  resized(bar);
  assert.equal(style.get('--ca-unsent-bottom'), '86px');
  bar.bottom = 120;
  resized(gone);
  assert.equal(style.get('--ca-unsent-bottom'), '120px', '上面那条变高，它跟着挪了');
  bar.children.find((one) => one.dataset.action === 'drop').listeners.click();
  assert.deepEqual(settled, ['甲']);
  assert.deepEqual(bars.children, [gone, leave]);
  assert.equal(style.get('--ca-unsent-bottom'), '0px');

  unsent.tell(stuck('乙'));
  assert.equal(bars.children.length, 3);
  first.abort();
  assert.deepEqual(bars.children, [gone, leave], '换走以后不挂在别的文件上');
  assert.equal(style.has('--ca-unsent-bottom'), false);
  assert.deepEqual(settled, ['甲'], '没点「不要了」，底还留着');
});

test('那一句：要紧的放在最前面；补上了不用出错的颜色，没保住、外壳自己出错时照用；收了、换走了都不留记号', async () => {
  const { unsent } = slot().page();
  const { page, marks } = smallPage();
  let facts = {};
  let changed = () => {};
  const file = { get: () => facts, subscribe: (one) => { changed = one; return () => {}; } };
  const opened = new AbortController();
  const wrapped = showUnsent({ id: 'f', file, unsent, page, flashMs: 20, signal: opened.signal });
  wrapped.subscribe(() => {});
  const told = (restored, lost) => { unsent.tell({ id: 'f', restored, lost, stuck: null }); return wrapped.get().problem.text; };

  assert.equal(told(2, 0), '刚写的补上了');
  assert.ok(marks.has('data-ca-restored'));
  facts = { problem: { text: '写回失败' } };
  changed();
  assert.equal(marks.size, 0, '外壳自己出错：照用出错的颜色');
  facts = {};
  changed();
  assert.ok(marks.has('data-ca-restored'));
  assert.equal(told(0, 3), '3 处没保住：改动太大');
  assert.equal(marks.size, 0);
  assert.equal(told(1, 3), '3 处没保住：改动太大；别的补上了');
  assert.equal(marks.size, 0);
  told(1, 0);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(marks.size, 0, '几秒后收了');
  told(1, 0);
  opened.abort();
  assert.equal(marks.size, 0, '换走了');
});

test('存一次要几毫秒的长文档：不在按键那一下里存，隔开到只占五十分之一的时间；要走时照样马上存', async () => {
  const client = slot();
  const clock = virtualClock();
  let ticks = 0;
  let saves = 0;
  const { unsent, coda } = client.page({ clock, tick: () => ticks });
  const real = coda.setState;
  coda.setState = (value) => { saves += 1; real(value); };
  unsent.opened('f', 's1');
  let words = '零';
  const draft = unsent.keep('f', 'text', () => {
    ticks += 4;
    return body([step('t', words)]);
  });
  const typed = (next) => { words = next; draft.changed(); };
  await clock.run(1000);
  typed('一');
  assert.equal(saves, 1);
  await clock.run(1100);
  typed('二');
  assert.equal(saves, 1);
  await clock.run(1199);
  assert.equal(saves, 1);
  await clock.run(1200);
  assert.equal(saves, 2, '隔了 4 × 50 毫秒');
  await clock.run(5000);
  typed('三');
  assert.equal(saves, 2, '隔得够久了也不在按键里存');
  await clock.run(5050);
  assert.equal(saves, 3);
  typed('四');
  unsent.leave();
  assert.equal(client.entries()[0].steps[0].write.patch.text, '四');
});

// ---- 没发出去的话：写到一半的批注、「想怎么调」，和没交上的改动存在同一格 ----

const { localDrafts } = await editorSource()('editor-kit/src/collab/comments');
/** 新载入一页，按编辑器的写法存取草稿（localDrafts 经 localStorage）。 */
const reload = (client, options) => {
  const page = client.page(options);
  const storage = draftStorage(page.unsent.words);
  const use = (run) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
    try {
      return run();
    } finally {
      if (before) Object.defineProperty(globalThis, 'localStorage', before);
      else delete globalThis.localStorage;
    }
  };
  return {
    ...page, storage,
    read: (scope) => use(() => localDrafts(scope).read()),
    write: (scope, text) => { use(() => localDrafts(scope).write(text)); page.unsent.leave(); },
  };
};

test('没发出去的话：重新载入还在，按会话和文件分开；清空、发出去以后不再冒出来；别的键只活在这一页', () => {
  const client = slot();
  const [comments, tune, other] = ['["s1","f"]', 'tune:["s1","f"]', '["s1","g"]'];
  const one = reload(client);
  one.write(comments, '{"drafts":[{"anchor":"a","text":"写到一半"}]}');
  one.write(tune, '疏一点');
  one.storage.setItem('coda-artifacts-markdown-hide-marks', '1');
  one.unsent.opened('f', 's1');
  one.unsent.keep('f', 'text', () => body([step('t', '没交上的')])).changed();
  one.unsent.leave();
  const two = reload(client);
  assert.equal(two.read(comments), '{"drafts":[{"anchor":"a","text":"写到一半"}]}');
  assert.equal(two.read(tune), '疏一点');
  assert.equal(two.read(other), null, '别的文件的看不到');
  assert.equal(two.storage.getItem('coda-artifacts-markdown-hide-marks'), null);
  assert.equal(client.entries()[0].steps[0].write.patch.text, '没交上的', '两样互不挤掉');
  two.write(tune, null);
  assert.equal(reload(client).read(tune), null);
  assert.equal(reload(client).read(comments), '{"drafts":[{"anchor":"a","text":"写到一半"}]}');
  two.storage.clear();
  two.unsent.leave();
  assert.equal(reload(client).read(comments), null);
  assert.equal(client.kept.words, undefined);
});

test('装不下：先舍话，没交上的改动都在；地方腾出来话又存上；一条太长就留它最后存得下的那一份', () => {
  const client = slot();
  const page = reload(client);
  page.write('a', '短的一句');
  page.write('b', '后写的一句');
  page.unsent.opened('f', 's1');
  let steps = [step('t', 'x'.repeat(SPACE - 300))];
  const draft = page.unsent.keep('f', 'text', () => body(steps));
  draft.changed();
  page.unsent.leave();
  assert.equal(client.entries()[0].steps.length, 1, '改动留着');
  assert.deepEqual((client.kept.words ?? []).map(({ text }) => text), ['后写的一句'], '剩下的地方先留新的');
  steps = [];
  draft.changed();
  page.unsent.leave();
  assert.deepEqual(client.kept.words.map(({ text }) => text), ['短的一句', '后写的一句']);
  page.write('a', '短的一句'.repeat(SPACE));
  assert.equal(page.read('a').length, 4 * SPACE, '这一页里是全的');
  assert.equal(reload(client).read('a'), '短的一句', '不截半句');
  page.write('a', '改短了');
  assert.equal(reload(client).read('a'), '改短了');
});

test('随机：几页先后写、删、重新载入，存得下时和一张普通的表一样；装不下时留下的都是真写过的整句，改动一处不少', () => {
  for (let seed = 1; seed <= 80; seed += 1) {
    const { int } = random(seed);
    const small = seed % 2 === 0;
    const client = slot();
    const truth = new Map();
    const wrote = new Map();
    let page = reload(client);
    for (let i = 0; i < 40; i += 1) {
      const key = `k${int(4)}`;
      if (int(6) === 0) page = reload(client);
      else {
        const text = int(4) === 0 ? null : `${i}`.repeat(small ? 1 + int(9) : 1 + int(60_000));
        page.write(key, text);
        if (text === null) truth.delete(key);
        else truth.set(key, text);
        if (text !== null) wrote.set(key, (wrote.get(key) ?? new Set()).add(text));
      }
      const kept = reload(client);
      for (let n = 0; n < 4; n += 1) {
        const got = kept.read(`k${n}`);
        if (small) assert.equal(got, truth.get(`k${n}`) ?? null, `种子 ${seed} 第 ${i} 步`);
        else assert.ok(got === null || wrote.get(`k${n}`).has(got), `种子 ${seed} 第 ${i} 步：存了没写过的`);
        if (!truth.has(`k${n}`)) assert.equal(got, null, `种子 ${seed} 第 ${i} 步：删掉的又冒出来`);
      }
    }
  }
  // 挑哪几条：和一条条试的笨办法比。
  for (let seed = 1; seed <= 300; seed += 1) {
    const { int } = random(seed);
    const words = Array.from({ length: int(7) }, (_, n) => ({ key: `k${n}`, text: 'x'.repeat(int(80)), at: n * 7 % 5 + n / 10, ...(int(2) ? { kept: { text: 'y'.repeat(int(20)), at: 0 } } : {}) }));
    const room = int(400);
    let left = room;
    const want = new Map();
    for (const one of [...words].reverse().sort((a, b) => b.at - a.at)) {
      for (const [text, at] of [[one.text, one.at], one.kept && [one.kept.text, one.kept.at]].filter(Boolean)) {
        const cost = JSON.stringify({ key: one.key, text, at }).length + 1;
        if (cost > left) continue;
        left -= cost;
        want.set(one.key, { key: one.key, text, at });
        break;
      }
    }
    assert.deepEqual(fitWords(words, room), words.flatMap(({ key }) => want.get(key) ?? []), `种子 ${seed}`);
  }
});

test('随机：留底、放弃、放一边、交底、换到哪一份、重新载入随便排，格子里的和笨办法算的一样', () => {
  const seen = { gone: 0, stayed: 0 };
  for (let seed = 1; seed <= 2000; seed += 1) {
    const { int, pick } = random(seed);
    const client = slot();
    let { unsent } = client.page();
    const records = []; // 笨办法：每份底记着哪个文件、现在的字、这一页还拿没拿着、放没放弃、放一边了没有、清了没有
    const trail = [];
    let words = 0;
    for (let n = 0; n < 40; n += 1) {
      const file = pick(['a', 'b', 'c']);
      const held = records.filter((one) => one.held);
      const kind = int(8);
      if (kind === 0 && records.length < 8) {
        const one = { file, words: null, held: true, dropped: false, aside: false, gone: false };
        unsent.opened(file, 's');
        one.draft = unsent.keep(file, 'text', () => (one.words === null ? null : body([step('t', one.words)])));
        records.push(one);
        trail.push(`留 ${file}`);
      } else if (kind <= 2 && held.length) {
        const one = pick(held);
        one.words = kind === 1 ? `w${(words += 1)}` : null;
        one.draft.changed();
        trail.push(`${one.file} 的字 ${one.words}`);
      } else if (kind === 3 && held.length) {
        const one = pick(held);
        one.draft.release();
        one.held = false;
        trail.push(`交底 ${one.file}`);
      } else if (kind === 4) {
        const aside = int(3) > 0;
        unsent.discard(file, { aside });
        for (const one of held.filter((each) => each.file === file && !each.dropped)) Object.assign(one, { dropped: true, aside, gone: !aside });
        trail.push(`${aside ? '放一边' : '放弃'} ${file}`);
      } else if (kind === 5) {
        unsent.opened(file, 's');
        unsent.arrived(file);
        for (const one of records.filter((each) => each.aside)) {
          one.aside = false;
          if (one.file !== file && !one.gone) {
            one.gone = true;
            seen.gone += 1;
          } else if (one.file === file && one.words !== null) seen.stayed += 1;
        }
        trail.push(`换到 ${file}`);
      } else if (kind === 6 && int(4) === 0) {
        unsent.leave();
        ({ unsent } = client.page()); // 页面换了：记号没了，存下的都当平常的底
        for (const one of records) Object.assign(one, { held: false, aside: false });
        trail.push('重新载入');
      }
      unsent.leave();
      assert.deepEqual(client.entries().map((entry) => entry.steps[0].write.patch.text).sort(),
        records.filter((one) => !one.gone && one.words !== null).map((one) => one.words).sort(), `种子 ${seed}：${trail.join('；')}`);
    }
  }
  assert.ok(seen.gone > 100 && seen.stayed > 50, `清掉 ${seen.gone} 份，留下 ${seen.stayed} 份`);
});
