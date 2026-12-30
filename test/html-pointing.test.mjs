// 网页编辑器「指一处」的状态（vendor 的 html-editor/src/pointing.ts）：点按归谁、选中哪一处、走圈。锚的算法用真的，框是假的：
// 照一份文字答话，慢半拍，随时可能换掉。界面在 scripts/html-steps-point.mjs 里走。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { createPointing } from '../vendor/open-artifacts/packages/html-editor/src/pointing.ts';
import { random } from './support/random.mjs';

const tick = () => new Promise((done) => setImmediate(done));

/** 一层套一层的几块，每块自己一个 id、自己一句话。`gone` 里的整块不写，`extra` 接在最前面。 */
const SAID = { a: '松果营地离城一个小时', b: '周六上午先到的人搭帐篷', c: '晚饭吃炖菜和烤玉米', d: '下雨改去旁边那间木屋', e: '小孩的睡袋另外准备', f: '报名费用包含来回车票', g: '名额一共二十个先到先得' };
const TREE = { a: null, b: 'a', c: 'b', d: 'c', e: 'b', f: 'a', g: 'f' };
const KIDS = Object.groupBy(Object.keys(TREE), (id) => TREE[id] ?? 'root');
const write = (gone, extra = 0) => {
  const one = (id) => (gone.has(id) ? '' : `<div id="${id}">${SAID[id]}${(KIDS[id] ?? []).map(one).join('')}</div>`);
  return `<!doctype html><html><body>${'<p>新的一段</p>'.repeat(extra)}${one('a')}</body></html>`;
};
const outside = (gone, id) => {
  for (let up = id; up; up = TREE[up]) if (gone.has(up)) return false;
  return true;
};

function world(text = write(new Set()), more = {}) {
  const listeners = new Map();
  const tell = (kind, event) => { for (const listener of [...(listeners.get(kind) ?? [])]) listener(event); };
  const w = { file: text, shown: { text, trial: false }, asked: [], points: [], notes: [], n: null, state: { how: 'running', running: true } };
  const describe = (shown, one, own) => ({ n: one.n, tag: one.tag, words: one.words, drawn: false, rect: { x: 0, y: 0, width: 300, height: 40 }, size: [300, 40], wide: 700, ...own });
  const find = (id) => pageOf(w.shown.text).elements.find((one) => one.attrs.some(([name, value]) => name === 'id' && value === id));
  const watchers = new Set();
  const page = {
    tools: pageTools,
    file: () => ({ text: w.file }), state: () => w.state, shown: () => w.shown,
    point: (on) => w.points.push(on),
    onPage: (rect) => rect,
    ring: (at, up) => new Promise((done) => w.asked.push({ at, up, done })),
    on(kind, listener) {
      (listeners.get(kind) ?? listeners.set(kind, new Set()).get(kind)).add(listener);
      return () => listeners.get(kind).delete(listener);
    },
  };
  Object.assign(w, {
    pointing: createPointing({ page, old: { get: () => ({ n: w.n }), subscribe: (one) => (watchers.add(one), () => watchers.delete(one)) }, notify: ({ title }) => w.notes.push(title), ...more }),
    /** 人指中了 `id`。 */
    point: (id, own) => tell('heard', { message: { kind: 'pointed', at: describe(w.shown, find(id), own) }, shown: w.shown }),
    words: (id, words) => tell('heard', { message: { kind: 'words', at: words && describe(w.shown, find(id)), text: words ?? '', before: '', after: '' }, shown: w.shown }),
    /** 框里答一句：真的往外数。 */
    answer() {
      const { at, up, done } = w.asked.shift();
      let one = pageOf(w.shown.text).elements[at.n];
      let went = 0;
      while (went < up && one.tag !== 'body') [one, went] = [one.parent, went + 1];
      done({ at: describe(w.shown, one), up: went, more: one.tag !== 'body', shown: w.shown });
    },
    /** 文件变了；`draw` 画面也跟上，框里没答的不会再答。 */
    write(next, draw = true) {
      const before = w.file;
      w.file = next;
      tell('file', { text: next, before });
      if (draw) w.draw();
    },
    draw() {
      for (const { done } of w.asked.splice(0)) done(null);
      w.shown = { text: w.file, trial: false };
      tell('shown', w.shown);
    },
    look(n) {
      w.n = n;
      for (const watcher of watchers) watcher({ n });
    },
    say(state) {
      w.state = state;
      tell('state', state);
    },
    /** 选中的现在是哪一块。 */
    now() {
      const { on, picked } = w.pointing.get();
      if (!picked) return { on, id: null };
      const { sure, at } = pageTools.target(w.file, picked.anchor);
      const one = pageOf(w.file).elements[at.n];
      return { on, id: one.attrs.find(([name]) => name === 'id')?.[1] ?? one.tag, up: picked.up, more: picked.more, sure, ...(picked.words === undefined ? {} : { words: picked.words }) };
    },
    async settle() {
      await tick();
      while (w.asked.length > 0) {
        w.answer();
        await tick();
      }
    },
  });
  return w;
}

test('平时指中的不算；打开以后指中就选上，指完还在指；Esc 先放下选中的，再不指了', () => {
  const w = world();
  w.point('c');
  assert.deepEqual(w.now(), { on: false, id: null });
  w.pointing.point(true);
  w.point('c');
  w.point('e');
  assert.deepEqual(w.now(), { on: true, id: 'e', up: 0, more: true, sure: 'exact' });
  assert.deepEqual([w.pointing.escape(), w.now()], [true, { on: true, id: null }]);
  assert.deepEqual([w.pointing.escape(), w.now()], [true, { on: false, id: null }]);
  assert.equal(w.pointing.escape(), false);
  assert.deepEqual(w.points, [true, false]);
});

test('走圈：大一圈、小一圈回到原来那一处（空处还是那一点）；到了整页不再往外', async () => {
  const w = world();
  w.pointing.point(true);
  w.point('d', { empty: true, spot: [0.3, 0.7] });
  const { anchor } = w.pointing.get().picked;
  w.pointing.step(1);
  await w.settle();
  assert.deepEqual(w.now(), { on: true, id: 'c', up: 1, more: true, sure: 'exact' });
  w.pointing.step(-1);
  await w.settle();
  assert.equal(w.pointing.get().picked.anchor, anchor);
  for (let i = 0; i < 9; i += 1) w.pointing.step(1);
  await w.settle();
  assert.deepEqual(w.now(), { on: true, id: 'body', up: 4, more: false, sure: 'exact' });
});

test('走圈：有一步出了错，后面的照样走得动', async () => {
  const w = world();
  w.pointing.point(true);
  w.point('d');
  const wrong = w.pointing.step(1);
  w.pointing.step(1); // 排在后面的那一步跟着作废，不留到下一回
  w.asked.shift().done({ up: 1, more: true, at: null, shown: w.shown });
  await assert.rejects(wrong, TypeError);
  assert.equal(w.now().id, 'd');
  w.pointing.step(1);
  await w.settle();
  assert.deepEqual(w.now(), { on: true, id: 'c', up: 1, more: true, sure: 'exact' });
});

test('手机上按着外框的按钮时，网页说字放掉了：选着的不动，这一下完了才放下；又选了别的就换成最后那几个字', () => {
  let held = false, free;
  const w = world(undefined, { press: (done) => ((free = done), { held: () => held, stop() {} }) });
  const now = () => { const { picked } = w.pointing.get(); return picked && [picked.words ?? null, picked.system ?? false]; };
  w.pointing.point(true);
  w.words('d', '旁边那间');
  assert.deepEqual(now(), ['旁边那间', true]);
  held = true;
  w.words('d', null);
  assert.deepEqual(now(), ['旁边那间', true], '按着的时候定住');
  held = false;
  free();
  assert.equal(now(), null, '这一下完了，照最后说的办');
  w.words('d', '旁边那间');
  held = true;
  w.words('d', null);
  w.words('c', '炖菜');
  held = false;
  free();
  assert.deepEqual(now(), ['炖菜', true]);
  free();
  assert.deepEqual(now(), ['炖菜', true], '没有攒着的就不动');
});

test('照系统选的字走到外面一圈：字还选着，还算系统选的；字放下了，圈还在、不再算', async () => {
  const w = world();
  const system = () => w.pointing.get().picked?.system ?? false;
  w.pointing.point(true);
  w.words('d', '旁边那间');
  w.pointing.step(1);
  await w.settle();
  w.pointing.step(1);
  await w.settle();
  assert.deepEqual([w.now().id, system()], ['c', true]);
  w.words('d', null);
  assert.deepEqual([w.now().id, system()], ['c', false]);
  w.point('e');
  assert.equal(system(), false, '点一下指中的不是系统选的');
});

test('几个字：外面第一圈是它们所在的那一样；取消选字就放下；源码里没有的字，指那一样', async () => {
  const w = world();
  w.pointing.point(true);
  w.words('d', '旁边那间');
  assert.deepEqual(w.now(), { on: true, id: 'd', up: 0, more: true, sure: 'exact', words: '旁边那间' });
  w.pointing.step(1);
  await w.settle();
  assert.deepEqual(w.now(), { on: true, id: 'd', up: 1, more: true, sure: 'exact' });
  w.words('d', null);
  assert.equal(w.now().id, 'd', '走出去以后不再是那几个字了');
  w.pointing.step(-1);
  await w.settle();
  assert.equal(w.now().words, '旁边那间');
  w.words('d', null);
  assert.equal(w.now().id, null);
  w.words('d', '脚本写的字');
  assert.deepEqual(w.now(), { on: true, id: 'd', up: 0, more: true, sure: 'exact' });
});

test('画面是旧的一份、指着的已经不在文件里：说再指一次，原来选中的还在', () => {
  const w = world();
  w.pointing.point(true);
  w.point('f');
  w.write(write(new Set(['e'])), false);
  w.point('e');
  assert.deepEqual([w.now().id, w.notes], ['f', ['网页刚变了，再指一次']]);
  w.point('g');
  assert.equal(w.now().id, 'g', '画面旧、那一处还在的，照样指得中');
});

test('看旧版本、网页停了：不能指，正在指的就停；回来以后可以再指', () => {
  const w = world();
  w.pointing.point(true);
  w.point('c');
  w.look(3);
  assert.deepEqual([w.now(), w.pointing.get().able], [{ on: false, id: null }, false]);
  w.pointing.point(true);
  assert.equal(w.now().on, false);
  w.look(null);
  assert.equal(w.pointing.get().able, true);
  w.pointing.point(true);
  w.say({ how: 'starting', running: false });
  assert.equal(w.now().on, true, '只是在换另一份');
  w.say({ how: 'stopped', running: false });
  assert.equal(w.now().on, false);
});

test('随机的先后：指、选字、走圈、放下、文件变、画面晚到、框换掉，随时停下来看，都和一步一步照着数的一样', async () => {
  const ids = Object.keys(TREE);
  let [deep, late, unasked] = [0, 0, 0];
  for (let seed = 1; seed <= 400; seed += 1) {
    const { int, pick, next } = random(seed);
    const w = world();
    const log = [];
    let gone = new Set();
    let drawn = gone; // 画面上那一份里没有哪几块
    // 照着数的一份：`from` 从哪一块数起，`few` 是不是几个字，`up` 走了几圈，`queue` 还没走的几步；`flight` 正问着的那一句还算不算数。
    let model = { on: false, from: null, few: false, up: 0, queue: [], flight: null };
    const reset = (own = {}) => { model = { ...model, from: null, few: false, up: 0, queue: [], flight: model.flight && 'stale', ...own }; };
    const chain = () => {
      if (model.from === 'body') return ['body'];
      const out = model.few ? [model.from] : [];
      for (let id = model.from; id; id = TREE[id]) out.push(id);
      return [...out, 'body'];
    };
    /** 这一块（`few`：里面选中的那几个字）从 `text` 改到文件现在的，还说得准是哪个：改得太多、锚的算法已经说不准的，也算没了（单独拿它问）。 */
    const held = (one, text, few = false) => {
      if (one === 'body' || text === w.file) return true;
      if (!outside(gone, one)) return false;
      const it = pageOf(text).elements.find((each) => each.attrs.some(([, value]) => value === one));
      const at = { n: it.n, tag: it.tag, words: it.words, size: [300, 40], wide: 700 };
      const anchor = pageTools.follow(few ? pageTools.words(text, at, { text: SAID[one].slice(2, 6), before: '', after: '' }) : pageTools.anchor(text, at), text, w.file);
      return !/guess|gone/.test(pageTools.target(w.file, anchor).sure);
    };
    /** 走得动的下一步问出去；走不动的（到头了）跳过。 */
    const pump = async () => {
      await tick();
      while (!model.flight && model.queue.length > 0) {
        const [by] = model.queue;
        if (by > 0 ? model.up === chain().length - 1 : model.up === 0) model.queue.shift();
        else if (w.asked.length > 0) model.flight = 'live';
        else {
          model.queue.shift(); // 在画面上那一份旧的里认不出从哪一处问起
          unasked += 1;
        }
      }
      assert.equal(w.asked.length > 0, model.flight !== null, `种子 ${seed}：问着没有对不上：${log.join(' ')}`);
    };
    const answer = async () => {
      const { flight } = model;
      w.answer();
      model.flight = null;
      if (flight === 'live') {
        const to = model.up + model.queue.shift();
        if (to < chain().length && held(chain()[to], w.shown.text)) model.up = to;
      }
      await pump();
    };
    for (let i = 0; i < 40; i += 1) {
      const kind = next();
      const here = ids.filter((id) => outside(drawn, id));
      if (kind < 0.03 || i === 0) {
        w.pointing.point(!model.on);
        reset({ on: !model.on });
        log.push('开关');
      } else if (kind < 0.13 && here.length > 0) {
        const [id, few, notes] = [pick(here), next() < 0.3, w.notes.length];
        if (few) w.words(id, SAID[id].slice(2, 6));
        else w.point(id);
        log.push(`${few ? '选字' : '指'}${id}`);
        if (!model.on) assert.equal(w.pointing.get().picked, null);
        else if (w.notes.length === notes) {
          assert.ok(outside(gone, id), `种子 ${seed}：指中了文件里没有的`);
          reset({ from: id, few });
        }
      } else if (kind < 0.6) {
        const by = next() < 0.7 ? 1 : -1;
        w.pointing.step(by);
        log.push(by);
        if (model.from) model.queue.push(by);
      } else if (kind < 0.85) {
        if (w.asked.length > 0) {
          log.push('答');
          await answer();
        }
      } else if (kind < 0.87) {
        w.pointing.drop();
        reset();
        log.push('放下');
      } else {
        const id = pick(ids);
        gone = new Set(gone);
        if (!gone.delete(id)) gone.add(id);
        const [before, draw] = [w.file, next() < 0.6];
        log.push(`${gone.has(id) ? '删' : '放回'}${id}${draw ? '' : '（画面没跟上）'}`);
        if (w.asked.length > 0) late += 1;
        w.write(write(gone, int(3)), draw);
        if (model.from) {
          const now = chain()[model.up];
          if (!held(now, before, model.few && model.up === 0)) reset();
          else if (!held(model.from, before) || (model.few && !held(model.from, before, true))) reset({ from: now });
        }
        if (draw) {
          drawn = gone;
          if (model.flight === 'live') model.queue.shift(); // 换掉的框不会再答，这一步不算
          model.flight = null;
        }
      }
      await pump();
      if (next() < 0.3) while (w.asked.length > 0) await answer();
      const all = model.from ? chain() : null;
      const want = all ? { on: model.on, id: all[model.up], up: model.up, more: model.up < all.length - 1 } : { on: model.on, id: null };
      const { sure, words, ...got } = w.now();
      if (model.up > 1) deep += 1;
      assert.deepEqual(got, want, `种子 ${seed}：${log.join(' ')}`);
      assert.equal(words !== undefined, Boolean(all) && model.few && model.up === 0, `种子 ${seed}：${log.join(' ')}`);
    }
  }
  assert.ok(deep > 500 && late > 100 && unasked < 100, `走到第二圈以上 ${deep} 次，问着的时候文件变了 ${late} 次，问不出去 ${unasked} 次`);
});
