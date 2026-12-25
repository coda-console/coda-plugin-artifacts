// 网页看旧版本（html-editor/src/versions.ts）：和现在比、一处处走、恢复这一样，和同时发生的别的事。页面、外框是假的，控制器、比对、认位置都是真的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const load = editorSource({ 'editor-kit/src/collab/restore-points': 'export const useRestoreItems = () => [], forgetRestorePoints = () => {};' });
const { BACK, connectVersions, createVersions, sayRest } = await load('html-editor/src/versions');
const { besideName, createNotices } = await load('html-editor/src/notices');
const { createPointing } = await import('../vendor/open-artifacts/packages/html-editor/src/pointing.ts');
const { notesOf } = await load('html-editor/src/status');
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

const doc = (body, css = 'a{}') => `<!doctype html><html><head><style>${css}</style></head><body>${body}</body></html>`;
const FIRST = doc('<h1>露营</h1><p id="a">两天一夜，自己带水。</p><p id="b">营地有热水和厨房。</p><p id="c">先到先得，满了为止。</p>');

/** `texts` 是第 1 版起的每一版，最后一版是现在的。 */
function world(...texts) {
  const w = { texts, said: [], hands: [], notes: [], selection: null, review: null, hidden: new Set(), reveals: [], running: true, slow: 0, broken: undefined, interrupt: null };
  const listeners = new Map();
  const tell = (kind, event) => { for (const listener of [...(listeners.get(kind) ?? [])]) listener(event); };
  const now = () => w.texts.at(-1);
  let old = null;
  let looks = 0;
  let shown = { text: now(), trial: false };
  const sources = new Map();
  const owner = (kind) => (name, source) => {
    sources.set(kind, source);
    const again = () => queueMicrotask(() => {
      if (kind === 'places' && sources.get('places') === source) source.moved(new Map(source.places(shown).map(({ id, at }) => [id, { x: at.n * 10, y: 100, width: 50, height: 20 }])));
    });
    again();
    return { again, stop: () => sources.delete(kind) };
  };
  const node = () => ({ hidden: false, textContent: '', className: '', attrs: {}, setAttribute() {}, append() {}, remove() { w.noteGone = true; }, toggleAttribute(name, on) { this.attrs[name] = on; } });
  const keys = new Set();
  const page = {
    place: Object.assign(node(), { ownerDocument: { createElement: () => (w.note = node()), defaultView: { addEventListener: (_, hear) => keys.add(hear), removeEventListener: (_, hear) => keys.delete(hear) } }, getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }) }),
    tools: pageTools, file: () => ({ text: now(), version: w.texts.length }), state: () => ({ how: 'running', running: w.running, missing: 0 }), shown: () => (w.running ? shown : null), again() {},
    trial: (text) => w.hands.push(`trial ${text}`), point: (on) => { w.pointing = on; }, skin() {}, marks: owner('marks'), places: owner('places'),
    old: () => old, onPage: (rect) => rect,
    async look(n) {
      const mine = (looks += 1);
      if (n !== null) await tick(w.slow);
      if (w.broken === n) throw new Error('读不到');
      if (mine !== looks) return false;
      old = n === null ? null : { text: w.texts[n - 1], version: n };
      w.arrive = () => {
        shown = { text: old?.text ?? now(), trial: false };
        tell('shown', shown);
      };
      if (!w.late) w.arrive();
      return true;
    },
    reveal: async ({ n }) => { w.reveals.push(n); await tick(); return !w.hidden.has(n); },
    async rewrite(edit) {
      for (;;) {
        const from = now();
        const next = edit(from);
        await tick();
        w.interrupt?.();
        w.interrupt = null;
        if (next === null || next === from) return false;
        if (now() !== from) continue;
        w.write(next, 'owner');
        return true;
      }
    },
    on(kind, listener) { listeners.set(kind, (listeners.get(kind) ?? new Set()).add(listener)); return () => listeners.get(kind).delete(listener); },
  };
  const authors = new Map();
  const heard = new Set();
  const history = {
    list: async () => ({ canRestore: true, notices: [], current: w.texts.length, versions: w.texts.map((_, i) => ({ n: i + 1, at: '2026-12-24T00:00:00Z', first: '2026-12-24T00:00:00Z', files: [], author: authors.get(i + 1) ?? { kind: 'agent', id: 'agent:s', name: '助手' } })).toReversed() }),
    restore: async () => ({ version: null, changed: [] }), onChange: (listener) => { heard.add(listener); return () => heard.delete(listener); },
  };
  w.write = (text, by) => {
    const before = now();
    w.texts.push(text);
    if (by === 'owner') authors.set(w.texts.length, { kind: 'person', id: 'owner', name: '我' });
    if (old === null) { shown = { text, trial: false }; tell('shown', shown); }
    tell('file', { text, before });
    for (const listener of heard) listener({ n: null });
  };
  const chrome = {
    layer: null, state: { get: () => ({ layer: chrome.layer }), subscribe: () => () => {} }, layout: { get: () => ({ covered: { top: 40, bottom: 60 } }) },
    review: (bar) => { w.review = bar; }, versions() {}, selection: (bar) => { w.selection = bar; }, moved() {},
  };
  const versions = createVersions({ page, notify: ({ title, description }) => w.said.push([title, description].filter(Boolean).join('：')) });
  const pointing = createPointing({ page, old: versions, notify() {} });
  const notices = createNotices((note) => { w.notes.push(note?.text ?? null); });
  const stop = connectVersions(chrome, { page, pointing, caps: { history } }, versions, notices);
  const n = (id) => pageOf(w.texts[versions.get().n === null ? w.texts.length - 1 : versions.get().n - 1]).elements.find((one) => one.attrs.some(([name, value]) => name === 'id' && value === id)).n;
  return Object.assign(w, {
    page, versions, viewer: versions.viewer, pointing: null, stop, chrome, n, keys, point: pointing,
    tap: (which, own = {}) => tell('heard', { message: { kind: 'pointed', at: { n: typeof which === 'string' ? n(which) : which, ...own } }, shown }),
    says: (message) => tell('heard', { message, shown }),
    rings: () => sources.get('marks')?.draw(shown).map(({ at, tone }) => [at.n, tone]) ?? [],
    tool: (id) => w.selection?.tools.flat().find((one) => one.id === id),
    note: w.note, last: () => w.notes.at(-1) ?? null, shown: () => shown,
    key: () => { const event = { key: 'Escape', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; for (const hear of keys) hear(event); return event.defaultPrevented; },
  });
}
const settle = async () => { for (let i = 0; i < 12; i += 1) await tick(); };
async function opened(n, ...texts) {
  const w = world(...texts);
  await settle();
  await w.versions.show(n);
  await settle();
  return w;
}

test('看旧版本：正试着的、正指着的先收掉；点按照常归网页，比着的时候才归我们，走开都还回去', async () => {
  const w = world(FIRST, FIRST.replace('自己带水', '有水'));
  await settle();
  w.point.point(true);
  await w.versions.show(1);
  await settle();
  assert.deepEqual([w.hands, w.point.get().on, w.pointing], [['trial null'], false, false]);
  assert.equal(w.rings().length, 0);
  w.viewer.compare(true);
  await settle();
  assert.equal(w.pointing, true);
  assert.deepEqual(w.rings(), [[w.n('a'), 'back']], '一开就走到第一处');
  w.viewer.compare(false);
  assert.deepEqual([w.pointing, w.selection, w.rings()], [false, null, []]);
  w.viewer.compare(true);
  await settle();
  w.versions.now();
  await settle();
  assert.deepEqual([w.pointing, w.selection, w.rings(), w.last(), w.shown().text], [false, null, [], null, w.texts[1]]);
});

test('箭头一处处走，走到头绕回来；没打开的地方跳过去，一处都看不见就说一声；点中的不在那几处里也接着走', async () => {
  const w = await opened(1, FIRST, FIRST.replace('自己带水', '有水').replace('有热水', '没有热水').replace('满了为止', '不限人数'));
  w.viewer.compare(true);
  await settle();
  const [a, b, c] = ['a', 'b', 'c'].map(w.n);
  assert.equal(w.tool('which').label, '1/3');
  w.tool('next-part').run(); await settle();
  assert.deepEqual([w.tool('which').label, w.rings()], ['2/3', [[a, 'differs'], [b, 'back'], [c, 'differs']]]);
  w.tool('next-part').run(); await settle();
  w.tool('next-part').run(); await settle();
  assert.equal(w.tool('which').label, '1/3');
  w.tool('prev-part').run(); await settle();
  assert.equal(w.tool('which').label, '3/3');
  w.hidden.add(b);
  w.tool('prev-part').run(); await settle();
  assert.equal(w.tool('which').label, '1/3');
  w.tap(pageOf(FIRST).elements.find((one) => one.tag === 'h1').n);
  assert.equal(w.tool('which').label, '–/3');
  assert.equal(w.tool('restore-part').disabled, BACK.same);
  w.tool('next-part').run(); await settle();
  assert.equal(w.tool('which').label, '1/3');
  for (const n of [a, c]) w.hidden.add(n);
  w.tool('next-part').run(); await settle();
  assert.equal(w.last(), '不一样的 3 样在没打开的地方');
});

test('内容读到了、网页还没换上来：换上来那一下才走到第一处，不对着原来那一份滚', async () => {
  const w = world(FIRST, FIRST.replace('自己带水', '有水'));
  await settle();
  w.late = true;
  await w.versions.show(1);
  w.viewer.compare(true);
  await settle();
  assert.deepEqual([w.reveals, w.selection], [[], null]);
  w.arrive();
  await settle();
  assert.deepEqual([w.reveals, w.rings()], [[w.n('a')], [[w.n('a'), 'back']]]);
});

test('描不出的照实说一句，比着的时候一直在；几样一起、一样都没有各有说法', async () => {
  const w = await opened(1, FIRST, FIRST.replace('a{}', 'a{color:red}'));
  assert.equal(w.review.compare.disabled, false, '只改了样式也比得了');
  w.viewer.compare(true);
  await settle();
  assert.deepEqual([w.last(), w.rings(), w.selection], ['改了样式 1 处', [], null]);
  w.write(FIRST.replace('a{}', 'a{color:red}').replace('</body>', '<h2>报名</h2><script>go()</script></body>'));
  assert.equal(w.last(), '改了样式 1 处、脚本 1 处，现在多了 1 样');
  w.running = false;
  w.write(w.texts.at(-1).replace('自己带水', '有水'));
  assert.equal(w.last(), '有 1 样不一样，网页跑起来才描得出；改了样式 1 处、脚本 1 处，现在多了 1 样');
  assert.equal(sayRest([{ rest: { added: 0, styles: 0, scripts: 0, others: 2 } }]), '改了看不见的 2 处');
  const same = await opened(1, FIRST, FIRST.replace('露营', '出海'), FIRST);
  assert.equal(same.review.compare.disabled, true);
});

test('恢复这一样：只换那一样；认不准的灰着写原因；整页的不给；点在不一样的那一样里面算那一样', async () => {
  const now = FIRST.replace('自己带水', '有水').replace('<p id="c">先到先得，满了为止。</p>', '');
  const w = await opened(1, FIRST, now);
  w.viewer.compare(true);
  await settle();
  w.tap('a');
  assert.equal(w.tool('restore-part').disabled, false);
  w.tool('restore-part').run(); await settle();
  assert.deepEqual([w.texts.at(-1), w.said], [FIRST.replace('<p id="c">先到先得，满了为止。</p>', ''), [BACK.done]]);
  assert.equal(w.versions.get().n, 1, '还在看那一版');
  assert.equal(w.tool('restore-part').disabled, BACK.same);
  w.tap('c');
  assert.equal(w.tool('restore-part').disabled, BACK.unsure);
  w.tap(1 + pageOf(FIRST).elements.findIndex((one) => one.tag === 'style'));
  assert.equal(w.selection, null, 'body 没有这一颗');
  w.tap(-1);
  assert.equal(w.selection, null);
  const card = (cls) => doc(`<div id="card"${cls}><h3 id="t">轻装上阵的一天</h3><p>两天一夜，自己带水。</p></div>`);
  const into = await opened(1, card(''), card(' class="on"'));
  into.viewer.compare(true);
  await settle();
  into.tap('t');
  assert.deepEqual(into.rings(), [[into.n('card'), 'back']]);
});

test('点下去的当口：那一样被别人改了不写、说一声；改的是别处照样写，两边都在', async () => {
  const w = await opened(1, FIRST, FIRST.replace('自己带水', '有水'));
  w.viewer.compare(true);
  await settle();
  w.interrupt = () => w.write(w.texts.at(-1).replace('有水', '水另算'));
  w.tool('restore-part').run(); await settle();
  assert.deepEqual([w.said, w.texts.at(-1)], [[BACK.changed], FIRST.replace('自己带水', '水另算')]);
  w.interrupt = () => w.write(w.texts.at(-1).replace('露营', '秋天露营'));
  w.tool('restore-part').run(); await settle();
  assert.deepEqual([w.said.at(-1), w.texts.at(-1)], [BACK.done, FIRST.replace('露营', '秋天露营')]);
  w.write(FIRST.replace('自己带水', '有水'));
  w.interrupt = () => w.write(FIRST);
  w.tool('restore-part').run(); await settle();
  assert.equal(w.said.at(-1), BACK.changed, '别人正好改回了那时的样子：也没写');
});

test('Esc 一下放一样：先放下点中的，再不比了；开着层的时候轮不到它；框里按的也一样', async () => {
  const w = await opened(1, FIRST, FIRST.replace('自己带水', '有水'));
  assert.equal(w.key(), false);
  w.viewer.compare(true);
  await settle();
  w.chrome.layer = 'name';
  assert.equal(w.key(), false);
  w.chrome.layer = null;
  assert.equal(w.key(), true);
  assert.deepEqual([w.selection, w.pointing], [null, true]);
  w.says({ kind: 'point-end' });
  assert.deepEqual([w.viewer.store.getState().comparing, w.pointing], [false, false]);
});

test('读不出来的那一版盖上一句，不让人以为眼前的就是它；换一版就没了', async () => {
  const w = await opened(1, FIRST, FIRST.replace('露营', '出海'), FIRST.replace('露营', '爬山'));
  assert.equal(w.note.hidden, true);
  w.broken = 2;
  await w.versions.show(2);
  assert.deepEqual([w.note.hidden, /读不出来/.test(w.note.textContent)], [false, true]);
  await w.versions.show(1);
  assert.equal(w.note.hidden, true);
  w.stop();
  assert.equal(w.noteGone, true);
  assert.equal(w.keys.size, 0);
});

test('一直留着的那一句：只说最要紧的，过去了露出下一句；断线、没存上不在这里说', () => {
  const said = [];
  const notices = createNotices((note) => said.push(note?.text ?? null));
  const state = (more) => ({ how: 'running', running: true, behind: false, silent: false, missing: 0, trial: 'none', ...more });
  let again = 0;
  const say = (more, touch = false) => { const notes = notesOf(state(more), { touch, again: () => { again += 1; } }); notices.put('stopped', notes.stopped); return notes; };
  assert.deepEqual([3, 1, 0].map((missing) => say({ missing }).missing), ['3 样网上的素材没载入', '1 样网上的素材没载入', null]);
  notices.put('compare', { text: '改了样式 1 处' });
  const { stopped } = say({ how: 'held', running: false, missing: 3 });
  assert.equal(stopped.act.label, '仍要运行');
  stopped.act.run();
  assert.equal(again, 1);
  say({ missing: 3 });
  notices.put('compare', null);
  say({});
  assert.deepEqual(said, ['改了样式 1 处', '上次运行时卡住了，这次先没跑', '改了样式 1 处', null]);
  assert.equal(say({ missing: 3 }, true).missing, '素材没载全');
  assert.equal(say({ how: 'update', running: false }).stopped.text, '更新 Coda 后，就能在这里运行');
  for (const how of ['offline', 'unsaved', 'starting']) assert.equal(say({ how, running: false }).stopped, null, how);
  assert.equal(say({ how: 'held', running: true }).stopped, null, '原来那一份还在跑，就不说没跑');
  assert.equal(say({ how: 'stopped', reason: 'asked', running: false }).stopped, null);
});

test('随机：看哪一版、比不比、走、点、恢复、文件被改、关上混着来，停下来以后画面、点按、描的都和现在该有的一致', async () => {
  const words = ['两天一夜，自己带水。', '营地有热水和厨房。', '先到先得，满了为止。', '下雨照常，带好雨衣。'];
  for (let seed = 1; seed <= 120; seed += 1) {
    const rng = random(seed);
    const edit = (text) => { const id = rng.pick(['a', 'b', 'c']); return text.replace(new RegExp(`(<p id="${id}">)[^<]*`), `$1${rng.pick(words)}`); };
    const texts = [FIRST];
    for (let k = 0; k < 3; k += 1) texts.push(edit(texts.at(-1)));
    const w = world(...texts);
    await settle();
    const did = [];
    for (let k = 0; k < 14; k += 1) {
      const what = rng.pick(['show', 'show', 'compare', 'compare', 'next', 'tap', 'restore', 'write', 'now', 'older', 'escape']);
      did.push(what);
      w.slow = rng.int(2);
      if (what === 'show') void w.versions.show(1 + rng.int(w.texts.length));
      else if (what === 'compare') w.viewer.compare();
      else if (what === 'next') w.tool('next-part')?.run();
      else if (what === 'tap') w.tap(rng.pick(['a', 'b', 'c']));
      else if (what === 'restore') { const one = w.tool('restore-part'); if (one && !one.disabled) one.run(); }
      else if (what === 'write') w.write(edit(w.texts.at(-1)));
      else if (what === 'now') w.versions.now();
      else if (what === 'older') void w.viewer.older();
      else w.key();
      if (rng.next() < 0.5) await tick();
    }
    await settle();
    const about = `种子 ${seed}：${did}`;
    const { viewing, comparing } = w.viewer.store.getState();
    const wanted = w.texts[(viewing?.n ?? w.texts.length) - 1];
    assert.equal(w.shown().text, wanted, about);
    assert.equal(Boolean(w.pointing), Boolean(viewing && comparing), about);
    // 笨办法：三段一段段比。
    const idOf = (text, id) => new RegExp(`<p id="${id}">([^<]*)`).exec(text)[1];
    const differs = viewing && comparing ? ['a', 'b', 'c'].filter((id) => idOf(wanted, id) !== idOf(w.texts.at(-1), id)).map(w.n) : [];
    const drawn = w.rings();
    assert.deepEqual(drawn.filter(([n, tone]) => tone === 'differs' || differs.includes(n)).map(([n]) => n), differs, about);
    assert.ok(drawn.filter(([, tone]) => tone === 'back').length <= 1, about);
    if (!viewing) assert.equal(w.selection, null, about);
    assert.ok(w.said.every((one) => Object.values(BACK).includes(one)), w.said.join());
    w.stop();
  }
});

test('名字旁那一句：宿主有要人办的先说它的，说完露出素材没载入；没事就是宿主原来那份', () => {
  const base = { name: 'a', path: 'a.html', recent: [] };
  let host = base;
  const listeners = new Set();
  const { file, say } = besideName({ get: () => host, subscribe: (one) => { listeners.add(one); return () => listeners.delete(one); } });
  const heard = [];
  const off = file.subscribe((facts) => heard.push(facts.problem?.text ?? null));
  const tell = (next) => { host = next; for (const one of listeners) one(host); };
  assert.equal(file.get(), base);
  say('3 样网上的素材没载入');
  assert.deepEqual(file.get().problem, { text: '3 样网上的素材没载入', standing: true });
  assert.equal(file.get(), file.get(), '没变就是同一份');
  const unsaved = { ...base, problem: { text: '没存上', retry() {} } };
  tell(unsaved);
  assert.equal(file.get(), unsaved);
  say('1 样网上的素材没载入');
  tell({ ...base, name: 'b' });
  assert.deepEqual([file.get().name, file.get().problem.text], ['b', '1 样网上的素材没载入']);
  say(null);
  assert.equal(file.get(), host);
  off();
  say('x');
  assert.deepEqual([heard, listeners.size], [['3 样网上的素材没载入', '没存上', '没存上', '1 样网上的素材没载入', null], 0]);
});
