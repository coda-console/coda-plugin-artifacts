// 整页打开的网页，页面那一层（view/host/capabilities/page.mjs）：画面上该是哪一份、当场换还是整页重来、停、试、看旧版本。
// 起跑用真的（lib/oa/page-frame.mjs），框、模块、钟是假的。真的框在测试台里（scripts/harness-page.mjs），模块给内容在 page-serve.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { wholeKey } from '../plugin/lib/oa/page-frame.mjs';
import { PATCH_MS, WHY_MS, connectPage } from '../plugin/view/host/capabilities/page.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { createAsker } from '../plugin/view/host/capabilities/why.mjs';

const ID = 'file';
/** 手说的一样东西，形状是全的：不全的框外不收。 */
const thing = (own) => ({ words: '', tag: 'p', drawn: false, rect: { x: 0, y: 0, width: 1, height: 1 }, size: [1, 1], wide: 700, ...own });
// 假的一份网页写成「结构/样式」：结构一样就能当场换。
const patch = (before, after) => (before.split('/')[0] === after.split('/')[0] ? (before === after ? [] : [after]) : null);

/** 一份文件、一个模块、一页。`rules` 随时改：`start(body)` 模块怎么答（不给就照内容核对），`load(text)` 框起不起得来，`patched(text)` 框怎么答当场换（true、false、'none' 是不答），`busy()` 问滚到哪时框正忙：过这么多毫秒答空的（true 是 200）。 */
function world(first, rules = {}, { here = 'yes', numbered = false } = {}) {
  let now = 0;
  const timers = new Set();
  const clock = { now: () => now, setTimeout: (callback, ms) => { const timer = { at: now + ms, callback }; timers.add(timer); return timer; }, clearTimeout: (timer) => timers.delete(timer) };
  const settle = () => new Promise((done) => setImmediate(done));
  const pass = async (ms) => {
    for (const end = now + ms; ; ) {
      for (let i = 0; i < 3; i += 1) await settle();
      const next = [...timers].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) { now = end; return; }
      timers.delete(next);
      now = Math.max(now, next.at);
      next.callback();
    }
  };
  const versions = [first];
  const module = { asked: [], watching: null, held: false };
  let file = first;
  const frames = {
    here,
    async start(body) {
      module.asked.push(body);
      const text = body.version === undefined ? file : versions[body.version];
      const said = rules.start?.(body, text);
      if (said instanceof Error) throw said;
      if (said) return said;
      return body.key === wholeKey(ID, text) ? { go: true, url: text } : { go: false, changed: true };
    },
    watch: async ({ watching }) => { module.watching = watching; },
    pulse: async () => {},
    hold: () => { module.held = true; return () => { module.held = false; }; },
  };
  const all = []; // 在页面上的框
  const stills = [];
  const keys = { pressed: 0, closed: false }; // 守键盘的那一块：判断在 frame-writing.test.mjs，这里只看怎么接
  const body = () => ({
    guard: (on) => Object.assign(keys, on, { guard: { pressed: () => { keys.pressed += 1; }, close: () => { keys.closed = true; } } }).guard,
    frame({ url, spots, on, hand }) {
      const one = { base: url, text: url, seen: false, spots, heard: [], on, scroll: null };
      all.push(one);
      let close = null;
      const say = (message) => {
        one.heard.push(message);
        if (message.kind === 'settle') one.base = one.text;
        if (message.kind === 'ring') clock.setTimeout(() => all.includes(one) && hand.hear({ kind: 'ring', at: thing({ n: message.at.n }), up: message.up, more: true }), 5);
        if (message.kind === 'reveal') clock.setTimeout(() => all.includes(one) && hand.hear({ kind: 'revealed', id: message.id, ok: true }), 5);
        if (message.kind === 'add') hand.hear({ kind: 'added', name: message.name, ok: rules.added ?? true });
        if (message.kind !== 'patch') return;
        const next = message.changes[0] ?? one.base;
        const ok = rules.patched?.(next) ?? true;
        if (ok !== 'none') clock.setTimeout(() => {
          if (!all.includes(one)) return;
          one.text = ok ? next : one.base;
          hand.hear({ kind: 'patched', id: message.id, ok });
        }, 5);
      };
      one.says = (message) => hand.hear(message);
      clock.setTimeout(() => {
        if (!all.includes(one)) return;
        const how = rules.load?.(url) ?? 'up';
        if (how === 'none') return void clock.setTimeout(() => all.includes(one) && on.quiet(), 1500);
        if (how === 'empty') return on.empty();
        close = hand.open(say);
        hand.hear({ kind: 'ready' });
        on.up();
      }, 20);
      let closed = () => {};
      const where = async () => {
        const ms = rules.busy?.();
        return ms ? new Promise((done) => { closed = () => done([]); clock.setTimeout(closed, ms === true ? 200 : ms); }) : one.scroll ?? [];
      };
      return { spots: where, show: () => { one.seen = true; }, close: () => { close?.(); closed(); all.splice(all.indexOf(one), 1); } };
    },
    still({ text }) {
      stills.push(text);
      return { drawn: Promise.resolve(1), close: () => stills.splice(stills.indexOf(text), 1) };
    },
    remove() {},
  });
  // 问样子的那一块是真的，算法是假的：答的就是框里那一刻的文字
  const tools = async () => ({ askAbout: (text) => ({ raw: [text], explain: ({ found }) => found }), lookWords: (facts) => facts[0].now, props: ['color'], code: '' });
  const page = connectPage({ asker: (options) => createAsker({ ...options, tools }), ...(rules.tuneAsker ? { tuneAsker: rules.tuneAsker } : {}), id: ID, signal: undefined, frames, body, patch, clock, read: async (version) => versions[version], open: async () => {} });
  const states = [], shown = [], heard = [], rings = [], reveals = [], linked = [];
  const event = (type, text) => (type === 'snapshot'
    ? { type, seq: 1, ...(numbered ? { version: versions.length - 1 } : {}), documents: [{ path: 'text/body', sha256: 'x', data: { text } }] } : { type, seq: 1, ...(numbered ? { version: versions.length - 1 } : {}), changes: { 'text/body': { text } }, hashes: {} });
  const view = page.capability.attach(null, { changed: (state) => states.push(state), shown: (one) => shown.push(one), linked: (href) => linked.push(href), heard: (message, one) => { heard.push([message.kind, one.text]); if (message.kind === 'ring') rings.push(message); if (message.kind === 'revealed') reveals.push(message.ok); } });
  page.take(event('snapshot', first));
  return {
    view, page, pass, keys, module, states, shown, heard, rings, reveals, linked, all, stills, versions, rules, timers,
    write(text) { file = text; versions.push(text); page.take(event('change', text)); return versions.length - 1; },
    file: () => file,
    front: () => all.find((one) => one.seen),
  };
}

test('起跑：在起、在跑；说清楚是哪一份，模块按这份内容核对', async () => {
  const { view, pass, module, states, shown, heard, linked, front } = world('a/1');
  assert.equal(view.state().how, 'starting');
  assert.equal(view.shown(), null);
  await pass(100);
  assert.equal(module.asked[0].key, wholeKey(ID, 'a/1'));
  assert.ok(!('card' in module.asked[0]) && !('version' in module.asked[0]));
  assert.deepEqual(states.at(-1), { how: 'running', running: true, behind: false, silent: false, missing: 0, trial: 'none' });
  assert.deepEqual(shown, [{ text: 'a/1', trial: false }]);
  assert.deepEqual(heard, [['ready', 'a/1']], '起来以前说的换上以后补给外壳');
  front().on.missing(2);
  assert.equal(view.state().missing, 2);
  front().on.link('b.html');
  assert.deepEqual(linked, ['b.html']);
  await pass(10_000);
  assert.deepEqual([module.watching, module.held], [[], false], '稳定以后划掉');
});

test('文件现在的那一份：起来以前、停着的时候也有；变了说一声，只变了版本的不说', async () => {
  const { page, pass, view, write } = world('a/1');
  const heard = [];
  const stop = page.capability.onFile((file) => heard.push(file.text));
  assert.equal(page.capability.file().text, 'a/1');
  view.stop();
  write('a/2');
  assert.deepEqual([page.capability.file().text, heard], ['a/2', ['a/2']]);
  page.take({ type: 'change', changes: {}, version: 9 });
  assert.deepEqual(heard, ['a/2']);
  stop();
  write('a/3');
  await pass(10);
  assert.deepEqual([page.capability.file().text, heard], ['a/3', ['a/2']]);
});

test('文件改了：结构一样当场换，框没动；结构变了在后面起新的，好了才换上，带着原来滚到哪', async () => {
  const w = world('a/1');
  await w.pass(100);
  const first = w.front();
  w.write('a/2');
  assert.equal(w.view.state().behind, true);
  await w.pass(100);
  assert.equal(w.front(), first);
  assert.deepEqual([first.text, first.base, w.module.asked.length], ['a/2', 'a/2', 1]);
  first.scroll = [{ y: 40 }];
  w.write('b/1');
  await w.pass(10);
  assert.deepEqual([w.front(), w.view.state().how, w.view.state().running, w.view.shown().text], [first, 'running', true, 'a/2'], '起来以前还是原来的');
  await w.pass(100);
  assert.notEqual(w.front(), first);
  assert.deepEqual([w.front().text, w.front().spots, w.all.length], ['b/1', [{ y: 40 }], 1]);
});

test('试、不试了、采纳：都不重来；采纳只说一声算数，不还原再套一遍', async () => {
  const w = world('a/1');
  await w.pass(100);
  const first = w.front();
  w.view.trial('a/2');
  w.view.trial('a/3'); // 拖得快：上一个还没答
  w.view.trial('a/4');
  await w.pass(100);
  assert.deepEqual([first.text, first.base, w.view.state().trial, w.view.shown()], ['a/4', 'a/1', 'on', { text: 'a/4', trial: true }]);
  assert.deepEqual(first.heard.map(({ kind }) => kind), ['patch', 'patch'], '中间那个不用套');
  w.view.trial(null);
  await w.pass(100);
  assert.deepEqual([first.text, w.view.state().trial], ['a/1', 'none']);
  w.view.trial('a/5');
  await w.pass(100);
  first.heard.length = 0;
  w.write('a/5');
  await w.pass(100);
  assert.deepEqual([first.heard, first.base, w.view.state().trial, w.view.shown().trial, w.front()], [[{ kind: 'settle' }], 'a/5', 'none', false, first]);
});

test('试的那一份换不上：说试不了，画面是文件现在的样子；写进文件以后整页重来', async () => {
  const w = world('a/1');
  await w.pass(100);
  w.view.trial('a/2');
  await w.pass(100);
  w.view.trial('b/1');
  await w.pass(100);
  assert.deepEqual([w.view.state().trial, w.view.state().behind, w.front().text, w.module.asked.length], ['cannot', false, 'a/1', 1]);
  w.view.trial('a/3');
  await w.pass(100);
  assert.deepEqual([w.view.state().trial, w.front().text], ['on', 'a/3'], '换一个能试的接着试');
  w.view.trial('b/1');
  w.write('b/1');
  await w.pass(100);
  assert.deepEqual([w.view.state().trial, w.front().text], ['none', 'b/1']);
});

test('试着的时候文件换了结构，外壳照新的重算一份：整页重来以后当场换上，不停在「试不了」', async () => {
  const w = world('a/1');
  await w.pass(100);
  w.view.trial('a/2');
  await w.pass(100);
  w.write('b/1');
  w.view.trial('b/2');
  await w.pass(200);
  assert.deepEqual([w.view.state().trial, w.front().text, w.front().base], ['on', 'b/2', 'b/1']);
});

test('网页自己改过那几处、或一直不答：文件里的整页重来，试的就试不了', async () => {
  for (const answer of [false, 'none']) {
    const w = world('a/1', { patched: (text) => (text === 'a/2' ? answer : true) });
    await w.pass(100);
    const first = w.front();
    w.view.trial('a/2');
    await w.pass(PATCH_MS + 100);
    assert.deepEqual([w.view.state().trial, w.front(), w.front().text], ['cannot', first, 'a/1']);
    w.write('a/2');
    await w.pass(PATCH_MS + 100);
    assert.notEqual(w.front(), first);
    assert.equal(w.front().text, 'a/2');
  }
});

test('看旧版本再回来：旧版本带着版本号去要，看的时候文件又变了不打扰；没有的版本抛错', async () => {
  const w = world('a/1', {}, { numbered: true });
  await w.pass(100);
  w.write('b/1');
  await w.pass(100);
  const seen = w.view.look(0);
  await w.pass(100);
  assert.equal(await seen, true);
  assert.equal(w.module.asked.at(-1).version, 0);
  assert.deepEqual(w.view.shown(), { text: 'a/1', version: 0, trial: false });
  w.write('b/2');
  await w.pass(100);
  assert.equal(w.front().text, 'a/1');
  const [late, back] = [w.view.look(1), w.view.look(null)];
  await w.pass(100);
  assert.deepEqual([await late, await back, w.view.shown()], [false, true, { text: 'b/2', trial: false }]);
  assert.deepEqual(w.page.capability.file(), { text: 'b/2', version: 2 }, '看现在的时候画面不带第几版，要的人拿文字和这个对');
  await assert.rejects(w.view.look(99), { code: 'not_found' });
});

test('正要地址时改看文字一样的另一版：照新说的那一版去要，文件再变也对得上', async () => {
  let wait = 3;
  const w = world('a/1', { start: () => (wait-- > 0 ? { go: false, wait: 100 } : null) });
  await w.pass(10);
  const seen = w.view.look(0);
  await w.pass(10);
  await seen;
  w.write('b/1');
  await w.pass(1000);
  assert.deepEqual([w.view.state().how, w.view.shown()], ['running', { text: 'a/1', version: 0, trial: false }]);
});

test('上次卡住了：先没跑，给静态样子；仍要运行；内容改过就自己跑', async () => {
  const w = world('a/1', { start: ({ force }, text) => (text === 'a/1' && !force ? { go: false } : null) });
  await w.pass(100);
  assert.deepEqual([w.view.state().how, w.view.state().missing, w.stills, w.all.length], ['held', 1, ['a/1'], 0]);
  w.view.again();
  await w.pass(100);
  assert.deepEqual([w.view.state().how, w.stills, w.module.asked.at(-1).force], ['running', [], true]);
  const other = world('b/1', w.rules);
  await other.pass(100);
  other.write('a/1');
  await other.pass(100);
  assert.deepEqual([other.view.state().how, other.view.state().running, other.stills], ['held', false, ['a/1']], '原来那一份不留着冒充');
  other.write('b/2');
  await other.pass(100);
  assert.deepEqual([other.view.state().how, other.stills], ['running', []]);
});

test('Coda 太旧、这里跑不了：不问模块，给静态样子，文件变了跟着换', async () => {
  for (const here of ['update', 'no']) {
    const w = world('a/1', {}, { here });
    await w.pass(100);
    w.write('a/2');
    await w.pass(100);
    assert.deepEqual([w.view.state().how, w.view.state().running, w.stills, w.module.asked, w.all], [here, false, ['a/2'], [], []]);
  }
});

test('停：人停的一直停到再来一次；网页自己跳走的，内容改过就再跑', async () => {
  const w = world('a/1');
  await w.pass(100);
  w.view.stop();
  assert.deepEqual([w.view.state().how, w.view.state().reason, w.all.length, w.stills], ['stopped', 'asked', 0, ['a/1']]);
  w.write('a/2');
  await w.pass(100);
  assert.deepEqual([w.view.state().how, w.stills], ['stopped', ['a/2']]);
  w.view.again();
  await w.pass(100);
  assert.deepEqual([w.view.state().how, w.front().text, w.stills], ['running', 'a/2', []]);
  w.front().on.stop('navigated');
  await w.pass(100);
  assert.deepEqual([w.view.state().how, w.view.state().reason], ['stopped', 'navigated']);
  w.write('a/3');
  await w.pass(100);
  assert.deepEqual([w.view.state().how, w.front().text], ['running', 'a/3']);
});

test('后台没回应：原来那一个留着，自己再试；从头就没回应给静态样子', async () => {
  let down = true;
  const rules = { start: () => (down ? new Error('连不上') : null) };
  const w = world('a/1', rules);
  await w.pass(100);
  assert.deepEqual([w.view.state().how, w.stills], ['offline', ['a/1']]);
  down = false;
  await w.pass(2000);
  assert.deepEqual([w.view.state().how, w.stills], ['running', []]);
  down = true;
  w.write('b/1');
  await w.pass(100);
  assert.deepEqual([w.view.state().how, w.view.state().running, w.front().text, w.stills], ['offline', true, 'a/1', []]);
});

// 等地址的时候旧的还在前面，人照样往下读：换上来要停在他最后看着的地方。
for (const [name, wait, start] of [
  ['别的设备正在起同一份，等它跑稳', 7000, { go: false, wait: 5000 }],
  ['后台一时没回应，过一会儿再问', 3000, new Error('连不上')],
]) test(`整页重来要等（${name}）：等的时候人接着滚，换上来停在最后看着的地方`, async () => {
  const w = world('a/1');
  await w.pass(100);
  const first = w.front();
  first.scroll = [[[], 0, 100]];
  let asks = 0;
  w.rules.start = () => ((asks += 1) === 1 ? start : null);
  w.write('b/1');
  await w.pass(200);
  assert.equal(w.front(), first, '还看着旧的');
  first.scroll = [[[], 0, 4000]];
  await w.pass(wait);
  assert.deepEqual([w.front().text, w.front().spots], ['b/1', [[[], 0, 4000]]]);
});

test('问滚到哪时旧的正忙、没答上来：回到上一次问到的地方，不回顶上', async () => {
  const w = world('a/1');
  await w.pass(100);
  w.front().scroll = [[[], 0, 100]];
  let asks = 0;
  w.rules.start = () => ((asks += 1) === 1 ? { go: false, wait: 5000 } : null);
  w.write('b/1');
  await w.pass(200);
  w.rules.busy = () => true; // 起之前再问的那一遍
  await w.pass(7000);
  assert.deepEqual([w.front().text, w.front().spots], ['b/1', [[[], 0, 100]]]);
  // 等着的时候文件又改了，又从头问一遍，这一遍也没答上来
  w.front().scroll = [[[], 0, 300]];
  w.rules.busy = () => false;
  w.rules.start = () => ({ go: false, wait: 5000 });
  w.write('c/1');
  await w.pass(100);
  Object.assign(w.rules, { busy: () => true, start: undefined });
  w.write('a/1');
  await w.pass(7000);
  assert.deepEqual([w.front().text, w.front().spots], ['a/1', [[[], 0, 300]]]);
});

test('有了地址、在问旧的滚到哪的那一会儿：文件又改了就起新的，停了就不起，旧的自己停了接着起', async () => {
  for (const [what, act, want] of [
    ['文件又改了', (w) => w.write('c/1'), ['running', 'c/1', 1]],
    ['停了', (w) => w.view.stop(), ['stopped', undefined, 0]],
    ['旧的自己跳走', (w) => w.front().on.stop('navigated'), ['running', 'b/1', 1]],
  ]) {
    let asks = 0;
    const w = world('a/1');
    await w.pass(100);
    w.rules.busy = () => (asks += 1) > 1; // 起之前那一遍才忙
    w.write('b/1');
    await w.pass(50);
    assert.deepEqual([asks, w.all.length], [2, 1], `${what}：正问着，新的还没起`);
    act(w);
    await w.pass(1000);
    assert.deepEqual([w.view.state().how, w.front()?.text, w.all.length], want, what);
    assert.equal(w.all.filter(({ base }) => base === 'b/1').length, want[1] === 'b/1' ? 1 : 0, what);
  }
});

test('整个页面停了一阵，问滚到哪的回答比「没有动静」还晚：那个地址作废，等再要来的', async () => {
  let asks = 0;
  const w = world('a/1');
  await w.pass(100);
  w.rules.busy = () => ((asks += 1) === 2 ? 4100 : false); // 起跑那边等 4 秒没动静就另要
  w.write('b/1');
  await w.pass(4050);
  assert.equal(w.view.state().how, 'empty');
  await w.pass(150);
  assert.deepEqual(w.all.map(({ base }) => base), ['a/1'], '不拿作废的地址起');
  await w.pass(30_000);
  assert.deepEqual([w.view.state().how, w.front().text, w.all.length], ['running', 'b/1', 1]);
});

test('载入的那一个自己跳走，文件这时已经又改了：停的不是现在的，现在的照跑', async () => {
  const w = world('a/1');
  await w.pass(100);
  w.write('b/1');
  await w.pass(5);
  const loading = w.all.find((one) => !one.seen);
  assert.equal(loading.base, 'b/1');
  w.write('c/1');
  loading.on.stop('navigated');
  await w.pass(200);
  assert.deepEqual([w.view.state().how, w.front()?.text], ['running', 'c/1']);
});

test('当场换没人答，说不准换上了没有：到重来的那一份起来以前，画面上是哪一份说的仍是文字，也说还不是该有的', async () => {
  const seen = [];
  const w = world('a/1', { patched: () => 'none' });
  await w.pass(100);
  w.write('a/2');
  w.rules.start = () => ({ go: false, wait: 5000 });
  await w.pass(PATCH_MS + 100);
  w.view.hand.set('marks', ({ text }) => { seen.push(text); return { kind: 'marks', marks: [] }; });
  w.front().says({ kind: 'down' });
  assert.deepEqual([w.view.shown().text, seen, w.heard.at(-1), w.view.state().behind], ['a/1', ['a/1'], ['down', 'a/1'], true]);
  // 编辑器照它画标记、建锚、数行号：一段文字才算得动
  const page = '<!doctype html><html><body><p>第一段</p></body></html>';
  const place = thing({ n: 2, words: '第一段' });
  const anchor = pageTools.anchor(page, place);
  assert.ok(anchor);
  const { text } = w.view.shown();
  for (const [name, run] of [['画标记', () => pageTools.target(text, anchor)], ['指一处', () => pageTools.anchor(text, place)], ['行号', () => pageTools.lines(text, [2])]]) assert.doesNotThrow(run, name);
  w.write('a/1'); // 改了回来：框里到底是哪一份还是说不准，不能当成已经对了
  assert.equal(w.view.state().behind, true);
  delete w.rules.start;
  await w.pass(20_000);
  assert.deepEqual([w.front().text, w.view.state().behind], ['a/1', false]);
});

test('和框里的手说话：一直算数的重来以后再说一遍，跟着文字变的才重说；换内容的话不让直接说', async () => {
  const w = world('a/1');
  await w.pass(100);
  const calls = [];
  w.view.hand.set('listen', { kind: 'listen', words: false });
  w.view.hand.set('marks', ({ text }) => { calls.push(text); return { kind: 'marks', marks: [text.split('/')[0]] }; });
  const first = w.front();
  assert.deepEqual(first.heard.map(({ kind }) => kind), ['listen', 'marks']);
  first.heard.length = 0;
  w.write('a/2');
  await w.pass(100);
  assert.deepEqual([first.heard.map(({ kind }) => kind), calls], [['patch', 'settle'], ['a/1', 'a/2']], '算过了，和说过的一样就不再说');
  w.write('b/1');
  await w.pass(100);
  assert.deepEqual(w.front().heard, [{ kind: 'listen', words: false }, { kind: 'marks', marks: ['b'] }]);
  assert.throws(() => w.view.hand.say({ kind: 'patch', id: 1, changes: [] }));
  assert.equal(w.view.hand.say({ kind: 'someday' }), true, '说给框里的不挑');
  w.front().says({ kind: 'tuck' });
  assert.deepEqual(w.heard.at(-1), ['tuck', 'b/1']);
});

test('框里说来的话形状不对、不认得：当没说，不转给外壳，也不算答过；控制台上记着，不会没完', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const w = world('a/1');
  await w.pass(100);
  const heard = w.heard.length;
  const odd = [null, 'ready', 7, {}, { kind: 'someday' }, { kind: 'where' }, { kind: 'where', select: null, places: [{ id: 5, rect: null }] }, { kind: 'mark', id: 'x' }, { kind: 'pointed', at: { n: 1 } }, { kind: 'added' }, { kind: 'why' }];
  for (const one of odd) w.front().says(one);
  assert.deepEqual([w.heard.length, warn.mock.callCount()], [heard, odd.length]);
  // 抢在手前面答一句缺东西的：那一问还等着真的那句；这时停下，照样补一句没有。
  w.view.hand.say({ kind: 'ring', at: { n: 3 }, up: 1 });
  w.front().says({ kind: 'ring', at: { n: 3, tag: 'p' }, up: 1, more: true });
  assert.deepEqual(w.rings, []);
  await w.pass(10);
  assert.deepEqual(w.rings.splice(0), [{ kind: 'ring', at: thing({ n: 3 }), up: 1, more: true }]);
  w.view.hand.say({ kind: 'ring', at: { n: 3 }, up: 2 });
  w.front().says({ kind: 'ring', at: { n: 3, tag: 'p' }, up: 2, more: true });
  // 冒充说「换上了」，编号不是数的不认。
  w.write('a/2');
  w.front().says({ kind: 'patched', id: 'x', ok: true });
  assert.equal(w.view.shown().text, 'a/1');
  w.view.stop();
  assert.deepEqual(w.rings, [{ kind: 'ring', at: null, up: 2, more: false }]);
  w.view.again();
  await w.pass(100);
  const before = warn.mock.callCount();
  for (let i = 0; i < 500; i += 1) w.front().says({ kind: 'someday' });
  assert.ok(warn.mock.callCount() - before <= 20, '一个框最多记二十句');
});

test('问大一圈：答了原样转；没答就整页重来、停下的，补一句没有；没有在跑的框问不出去', async () => {
  const w = world('a/1');
  const ask = (up) => w.view.hand.say({ kind: 'ring', at: { n: 3 }, up });
  assert.equal(ask(1), false);
  await w.pass(100);
  assert.equal(ask(1), true);
  await w.pass(10);
  assert.deepEqual(w.rings.splice(0), [{ kind: 'ring', at: thing({ n: 3 }), up: 1, more: true }]);
  w.write('b/1');
  await w.pass(18); // 新的那个马上就好
  ask(2);
  ask(3);
  await w.pass(3);
  assert.equal(w.front().text, 'b/1');
  const none = (up) => ({ kind: 'ring', at: null, up, more: false });
  assert.deepEqual(w.rings.splice(0), [none(2), none(3)]);
  ask(4);
  w.view.stop();
  assert.deepEqual(w.rings.splice(0), [none(4)]);
  await w.pass(5000);
  assert.deepEqual(w.rings, []);
});

test('滚过去也是每问必有一答：换掉时没答的补一句没有，一换上来就问的不算到上一个头上', async () => {
  const w = world('a/1');
  await w.pass(100);
  let id = 0;
  const go = () => w.view.hand.say({ kind: 'reveal', id: (id += 1), at: { n: 0 } });
  w.write('b/1');
  await w.pass(18);
  go();
  await w.pass(3);
  assert.deepEqual([w.front().text, w.reveals.splice(0)], ['b/1', [false]]);
  go();
  w.front().says({ kind: 'ready' });
  await w.pass(10);
  assert.deepEqual(w.reveals, [true]);
});

test('指着、点在哪、是不是空处、画面上是哪一份：整页重来以后一字不差地再说一遍', async () => {
  const w = world('a/1');
  await w.pass(100);
  const at = { n: 2, words: '卡片', trail: [['li', 0, 3]], copy: [1, 4], near: [2, '甲'], spot: [0.25, 0.5], empty: true };
  const said = [{ kind: 'point', on: true }, { kind: 'listen', words: true, press: true }, { kind: 'marks', marks: [{ id: 'm', look: 'mark', at }] }, { kind: 'select', at }, { kind: 'follow', places: [{ id: 'm', at }] }];
  for (const message of said) w.view.hand.set(message.kind, () => message);
  w.write('b/1');
  await w.pass(200);
  const [first, ...rest] = w.front().heard;
  assert.deepEqual([first.kind, first.name, rest], ['add', 'band', said], '开始指以前先送拖着圈一片的那一段');
  for (const on of [false, true]) w.view.hand.say({ kind: 'point', on });
  assert.equal(w.front().heard.filter(({ kind }) => kind === 'add').length, 1, '一个框送一回');
  w.front().says({ kind: 'pressed' });
  assert.deepEqual(w.heard.at(-1), ['pressed', 'b/1']);
});

test('人在外框里写着：告诉框里的手，整页重来以后再说；人碰网页的几句转给守键盘的；反复抢的停掉，重来一次又跑', async () => {
  const w = world('a/1');
  await w.pass(100);
  assert.deepEqual(w.front().heard, [], '没在写时什么也不说');
  w.keys.tell(true);
  assert.deepEqual(w.front().heard, [{ kind: 'writing', on: true }]);
  w.write('b/1');
  await w.pass(100);
  assert.deepEqual(w.front().heard, [{ kind: 'writing', on: true }], '新的一个起来就知道');
  w.keys.tell(true);
  w.keys.tell(false);
  assert.deepEqual(w.front().heard.map(({ on }) => on), [true, true, false], '放回去以后要再说一遍，不省');
  for (const kind of ['down', 'pressed', 'swiped', 'tuck']) w.front().says({ kind });
  w.front().says({ kind: 'mark', id: 'x' }); // 不合形状
  assert.equal(w.keys.pressed, 2);
  w.write('c/1');
  await w.pass(5); // 新的一个正在起
  w.keys.stop();
  await w.pass(5000);
  assert.deepEqual([w.view.state().how, w.view.state().reason, w.all.length, w.stills], ['stopped', 'keyboard', 0, ['c/1']]);
  w.view.again();
  await w.pass(100);
  assert.equal(w.view.state().how, 'running');
  w.keys.stop();
  w.write('c/2');
  await w.pass(100);
  assert.equal(w.view.state().how, 'running', '文件变了自己会再跑');
  w.view.detach();
  assert.equal(w.keys.closed, true);
});

test('撤下来：框、计时器、连接都收掉，之后什么也不说', async () => {
  const w = world('a/1');
  await w.pass(100);
  w.write('b/1');
  await w.pass(10);
  w.view.detach();
  const said = w.states.length;
  w.write('b/2');
  await w.pass(20_000);
  assert.deepEqual([w.all.length, w.states.length, w.module.watching, w.module.held, w.timers.size], [0, said, [], false, 0]);
});

// 乱来一通：写文件、试、看旧版本、停、重来、网页跳走、模块不答、框不起来、当场换不上……停下来等一阵，画面上应当正好是该有的那一份（笨办法：照三条规矩直接写出来）。
test('随机先后：最后画面上正好是该有的那一份，只剩一个框，每次告诉外壳的都和框里的一样', async () => {
  const [from, to] = (process.env.PAGE_SEEDS ?? '1-400').split('-').map(Number);
  for (let seed = from; seed <= to; seed += 1) {
    let state = seed * 2654435761 % 2 ** 32;
    const random = () => { state = (state * 1664525 + 1013904223) % 2 ** 32; return state / 2 ** 32; };
    const pick = (list) => list[Math.floor(random() * list.length)];
    let wild = true;
    const trouble = (list) => (wild && random() < 0.15 ? pick(list) : undefined);
    const w = world('a/0', {
      start: () => trouble([new Error('连不上'), { go: false, wait: 40 }, { go: false, changed: true }]),
      load: () => trouble(['none', 'empty']),
      patched: () => trouble([false, 'none']),
      busy: () => trouble([true]),
    });
    const text = () => `${pick('abc')}/${Math.floor(random() * 4)}`;
    let [trial, old, asked, self] = [null, null, false, null];
    const goal = () => (old === null ? w.file() : w.versions[old]);
    const log = [];
    let [asks, goes] = [0, 0];
    for (let step = 0; step < 25; step += 1) {
      const what = pick(['write', 'write', 'trial', 'trial', 'untry', 'adopt', 'look', 'now', 'stop', 'again', 'leave', 'crash', 'ring', 'ring', 'reveal']);
      log.push(what);
      const before = goal();
      if (what === 'write') w.write(text());
      else if (what === 'trial') w.view.trial(trial = text());
      else if (what === 'untry') w.view.trial(trial = null);
      else if (what === 'adopt' && trial !== null) w.write(trial);
      else if (what === 'look') { old = Math.floor(random() * w.versions.length); await w.view.look(old); }
      else if (what === 'now') { old = null; await w.view.look(null); }
      else if (what === 'stop') { w.view.stop(); asked = true; self = null; }
      else if (what === 'again') { w.view.again(); asked = false; self = null; }
      else if (what === 'leave' && w.front() && w.view.state().how === 'running') { w.front().on.stop('navigated'); if (w.view.state().how === 'stopped') self = goal(); else assert.ok(w.view.state().how !== 'running', `${seed}`); } // 新的一个已经在起了就接着起
      else if (what === 'crash') { // 正在载入的那一个自己跳走：是旧的一份就换现在的接着起
        const loading = w.all.find((one) => !one.seen);
        loading?.on.stop('navigated');
        if (loading && w.view.state().how === 'stopped') { assert.equal(loading.base, goal(), `${seed}`); self = goal(); }
      } else if (what === 'ring' && w.view.hand.say({ kind: 'ring', at: { n: 0 }, up: asks })) asks += 1;
      else if (what === 'reveal' && w.view.hand.say({ kind: 'reveal', id: goes, at: { n: 0 } })) goes += 1;
      if (trial === w.file()) trial = null;
      if (self !== null && goal() !== before && goal() !== self) self = null;
      if (random() < 0.7) await w.pass(pick([0, 3, 10, 30, 200, 3000]));
      const front = w.front(), said = w.view.shown();
      assert.ok(said === null || typeof said.text === 'string', `${seed}：说不出是哪一份`);
      if (front && said) assert.ok([front.text, front.base].includes(said.text) || w.view.state().behind, `${seed}：说的和框里的对不上`);
    }
    wild = false;
    await w.pass(120_000);
    const about = `${seed}：${log.join(' ')}`;
    assert.deepEqual(w.rings.map(({ up }) => up), Array.from({ length: asks }, (_, n) => n), about); // 每问一答，按先后
    assert.equal(w.reveals.length, goes, about);
    if (asked || self !== null) {
      assert.deepEqual([w.view.state().how, w.all.length, w.stills], ['stopped', 0, [goal()]], about);
      continue;
    }
    if (w.view.state().how === 'empty') { // 试过几次都没动静，说了就不再试
      w.view.again();
      await w.pass(20_000);
    }
    const now = goal();
    if (trial !== null) { // 捣乱时网页说过换不上的，安静下来再试一次
      w.view.trial(null);
      w.view.trial(trial);
      await w.pass(20_000);
    }
    const trying = trial !== null && old === null;
    const want = trying && patch(now, trial) !== null ? trial : now;
    assert.equal(w.view.state().trial, !trying ? 'none' : want === now ? 'cannot' : 'on', about);
    assert.equal(w.all.length, 1, `${about} ${JSON.stringify(w.view.state())} ${JSON.stringify(w.module.asked.slice(-4))}`);
    assert.ok(w.front(), `${about} ${JSON.stringify(w.view.state())} ${JSON.stringify(w.module.asked.slice(-4))} ${now}`);
    assert.deepEqual([w.front().text, w.view.shown().text, w.view.state().how, w.view.state().behind, w.stills], [want, want, 'running', false, []], about);
    assert.equal(w.view.shown().trial, want !== now, about);
    assert.deepEqual([w.module.watching, w.module.held], [[], false], about);
  }
});

test('说到里面几个字：送描它们的那一段，一个框一回；没说到的不送；送没送到都不转给外壳', async () => {
  const w = world('a/1');
  await w.pass(100);
  const adds = (one) => one.heard.filter(({ kind }) => kind === 'add').map(({ name }) => name);
  w.view.hand.set('select', () => ({ kind: 'select', at: { n: 1 } }));
  await w.pass(0);
  assert.deepEqual(adds(w.front()), []);
  w.view.hand.set('select', (text) => ({ kind: 'select', at: { n: 1, few: [0, text] } }));
  w.view.hand.set('marks', () => ({ kind: 'marks', marks: [{ id: 'm', at: { n: 1, few: [1, '/'] }, look: 'mark' }] }));
  await w.pass(0);
  assert.deepEqual(adds(w.front()), ['few']);
  assert.ok(w.front().heard.findIndex(({ kind }) => kind === 'add') < w.front().heard.findIndex(({ at }) => at?.few), '先送');
  w.front().says({ kind: 'added', name: 'few', ok: true });
  w.write('b/1');
  await w.pass(100);
  w.view.hand.set('select', () => ({ kind: 'select', at: null }));
  w.view.hand.set('marks', null);
  w.write('c/1');
  await w.pass(100);
  assert.deepEqual(adds(w.front()), []);
  w.view.hand.say({ kind: 'reveal', at: { n: 1, few: [0, '甲'] } });
  assert.deepEqual(w.front().heard.slice(-2).map(({ kind }) => kind), ['add', 'reveal'], '只说一次的也先送');
  assert.equal(w.heard.some(([kind]) => kind === 'added'), false);
});

test('调整面板问里层页面的一直不答：到时限当说不出来', async () => {
  const silent = () => new Promise(() => {});
  const w = world('a/1', { tuneAsker: () => ({ flaws: silent, touched: silent, close() {} }) });
  await w.pass(100);
  let got = '还没答';
  w.view.flaws('a/1').then((answer) => { got = answer; });
  await w.pass(3100);
  assert.equal(got, null);
});

// ---- 问样子由谁决定：答话只认它问的那一份 ----

/** 框里等着答的那几句，和答它的办法：答的是 `now`。 */
const questions = (one) => one.heard.filter(({ kind }) => kind === 'why');
const found = (now) => [{ prop: 'color', now, by: null, up: 0, vars: [], later: [] }];
const reply = (one, n, now) => one.says({ kind: 'why', id: questions(one)[n].id, found: found(now), unread: [] });
async function asking(rules) {
  const w = world('a/1', rules, { numbered: true });
  await w.pass(100);
  let answer;
  const asked = w.view.why((text) => ({ n: 1, text })).then((got) => { answer = got; });
  await w.pass(0);
  return { ...w, asked, answer: () => answer };
}

test('问样子：带上是第几版、照哪一份文字问的；送进框的那一段一个框只送一回', async () => {
  const w = await asking();
  assert.deepEqual(questions(w.front()).map(({ at, props, raw }) => ({ at, props, raw })), [{ at: { n: 1, text: 'a/1' }, props: ['color'], raw: ['a/1'] }]);
  reply(w.front(), 0, '一');
  await w.asked;
  assert.deepEqual(w.answer(), { version: 0, facts: found('一'), unread: [], words: '一' });
  const again = w.view.why(() => ({ n: 2 }), ['opacity']);
  await w.pass(0);
  assert.deepEqual(questions(w.front())[1].props, ['opacity']);
  reply(w.front(), 1, '二');
  assert.equal((await again).words, '二');
  assert.equal(w.front().heard.filter(({ kind }) => kind === 'add').length, 1);
  assert.equal(w.heard.some(([kind]) => kind === 'why' || kind === 'added'), false, '不转给外壳');
  const clocks = w.timers.size;
  assert.equal(await w.view.why(() => null), null, '说不出在哪就不问');
  assert.equal(w.timers.size, clocks, '不留着钟');
});

test('问着的时候网页整页重来：旧框的答话不要，在新的一份上重问，记的是新的那一版', async () => {
  const w = await asking();
  const old = w.front();
  w.write('b/1');
  reply(old, 0, '旧框答晚了'); // 新的已经在起，旧的还看得见
  await w.pass(0);
  assert.equal(w.answer(), undefined);
  await w.pass(100);
  assert.notEqual(w.front(), old);
  old.says({ kind: 'why', id: questions(old)[0].id, found: found('撤下以后又答'), unread: [] });
  await w.pass(0);
  assert.equal(w.answer(), undefined);
  assert.deepEqual(questions(w.front()).map(({ at }) => at.text), ['b/1']);
  reply(w.front(), 0, '新的');
  await w.asked;
  assert.deepEqual([w.answer().version, w.answer().words], [1, '新的']);
});

test('问着的时候文件当场换了一版：换的前后、正在换的当口答的都不要；换回原样也重问', async () => {
  for (const when of ['正在换', '换好以后']) {
    const w = await asking();
    w.write('a/2');
    if (when === '换好以后') await w.pass(5);
    reply(w.front(), 0, '照旧的一份答的');
    await w.pass(10);
    assert.equal(w.answer(), undefined, when);
    assert.deepEqual(questions(w.front()).map(({ at }) => at.text), ['a/1', 'a/2'], when);
    reply(w.front(), 1, '新的');
    await w.asked;
    assert.deepEqual([w.answer().version, w.answer().words], [1, '新的'], when);
  }
  const w = await asking(); // 试了一下又不试了：文字、版本都和问的时候一样，答话却可能是试着的时候算的
  w.view.trial('a/9');
  await w.pass(10);
  w.view.trial(null);
  await w.pass(10);
  reply(w.front(), 0, '试着的时候算的');
  await w.pass(0);
  assert.equal(w.answer(), undefined);
  reply(w.front(), 1, '没在试的');
  await w.asked;
  assert.equal(w.answer().words, '没在试的');
});

test('问着的时候去看旧版本、又回到现在：每次照画面上的那一份重问，带的是那一版的号', async () => {
  const w = await asking();
  reply(w.front(), 0, '第一版');
  await w.asked;
  w.write('a/2');
  await w.pass(10);
  const ask = async () => {
    const box = { got: undefined };
    void w.view.why((text) => ({ n: 1, text })).then((got) => { box.got = got; });
    await w.pass(0);
    return box;
  };
  const last = () => questions(w.front()).length - 1;
  const now = await ask();
  await w.view.look(0);
  reply(w.front(), last(), '现在的样子'); // 问的是现在的，答到的时候已经要看旧的了
  await w.pass(100);
  assert.equal(now.got, undefined);
  assert.equal(questions(w.front())[last()].at.text, 'a/1');
  reply(w.front(), last(), '旧的样子');
  await w.pass(0);
  assert.deepEqual([now.got.version, now.got.words], [0, '旧的样子']);
  const then = await ask();
  await w.view.look(null);
  reply(w.front(), last(), '旧的样子');
  await w.pass(100);
  assert.equal(then.got, undefined);
  reply(w.front(), last(), '现在的样子');
  await w.pass(0);
  assert.deepEqual([then.got.version, then.got.words], [1, '现在的样子']);
});

test('问不出来的都是 null、不报错：在试的、停着的、送不进去的、一直不答的、卸下的', async () => {
  const trying = await asking();
  reply(trying.front(), 0, '一');
  await trying.asked;
  trying.view.trial('a/9');
  await trying.pass(10);
  let answer;
  void trying.view.why(() => ({ n: 1 })).then((got) => { answer = got; });
  await trying.pass(WHY_MS - 1);
  assert.deepEqual([answer, questions(trying.front()).length], [undefined, 1], '试着的时候不问');
  await trying.pass(1);
  assert.equal(answer, null);

  const stopped = await asking();
  stopped.view.stop();
  await stopped.asked;
  assert.deepEqual([stopped.answer(), await stopped.view.why(() => ({ n: 1 }))], [null, null]);
  const refused = await asking({ added: false });
  await refused.asked;
  assert.deepEqual([refused.answer(), questions(refused.front()).length], [null, 0]);
  const silent = await asking();
  await silent.pass(WHY_MS);
  assert.equal(silent.answer(), null);
  const left = await asking();
  left.view.detach();
  await left.asked;
  assert.equal(left.answer(), null);
});
