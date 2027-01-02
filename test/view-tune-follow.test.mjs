// 格式说「这几个控件我知道停在哪」（ProposalFormat.follow，参数文件的控件和参数同名时用）：不写 start 也跟着内容走。
// 用一个假格式单测共用的面板（editor-kit/src/proposals.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { reaching } from '../plugin/lib/proposal/probe.mjs';
import { leavesOut, onlyReached } from '../plugin/lib/proposal/reach.mjs';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const { adoptionBook, panelStore, ProposalPanel } = await editorSource()('editor-kit/src/proposals');

const sliders = ['gap', 'size', 'mood'].map((id) => ({ id, kind: 'slider', label: id, min: 0, max: 100, value: 1 }));

/** `work(inputs, params)`：算出来的 params；给了它，换取值试算和只留跟着变的就用真的。 */
function setup({ follow, start, controls = sliders, params = { gap: 10, size: 20 }, work } = {}) {
  let docs = { params };
  let artifact = { docs, boxes: {} };
  const shown = [];
  const states = new Map();
  const proposal = { id: 'p', thread: 't', at: '', title: '参数', controls, givenVersion: 1, adopted: [], ...(start ? { start: '有' } : {}) };
  const host = {
    version: () => 1,
    adoptionsOf: async () => [],
    measure: async () => ({ ...start }),
    tries: async () => ({ reaching: (at, ask) => reaching(proposal, at, ask) }),
    compute: async (_id, inputs, over) => ({ changes: { params: { ...over.docs.params, gap: inputs.gap, size: inputs.size } }, skippedLocked: 0 }),
    only: (now, own, probes) => {
      const params = { ...now.params };
      for (const key of Object.keys(own.params)) if (probes.some((probe) => probe.params[key] !== own.params[key])) params[key] = own.params[key];
      return { changes: { params }, left: false };
    },
    release() {},
    ...(work && {
      compute: async (_id, inputs, over) => ({ changes: { params: { ...over.docs.params, ...work(inputs) } }, skippedLocked: 0 }),
      only: async (now, own, probes) => {
        const changes = onlyReached(now, own, probes);
        return { changes, left: leavesOut(now, own, changes) };
      },
    }),
  };
  const format = {
    now: () => artifact,
    last: () => artifact,
    tidy: (one) => one,
    standing: () => undefined,
    overNow: (changes) => changes,
    show: (changes) => shown.push(changes.params),
    clear: () => shown.push(null),
    words: {},
    ...(follow ? { follow: (_proposal, now) => follow(now.docs.params) } : {}),
  };
  const store = panelStore((id) => states.get(id), (id, state) => states.set(id, state), () => true);
  const panel = new (class extends ProposalPanel {
    begin() {
      this.start();
    }
  })(proposal, { format, store, book: adoptionBook(format, store), host: () => host });
  panel.begin();
  return {
    panel,
    shown,
    inputs: () => panel.state.inputs,
    change(params) {
      artifact = { docs: (docs = { params }), boxes: {} };
      panel.changed();
    },
    move(control, value) {
      panel.touch([control]);
      panel.set({ ...panel.state.inputs, [control]: value });
    },
  };
}

test('格式认得的控件不写 start 也跟着内容走，拨过的停在人拨的地方；不认得的照 value', async () => {
  const page = setup({ follow: ({ gap, size }) => ({ gap, size }) });
  await waitFor(() => page.inputs().gap === 10, '停在现在');
  assert.deepEqual(page.inputs(), { gap: 10, size: 20, mood: 1 });
  assert.deepEqual(page.shown.filter(Boolean), [], '打开时什么都不画');
  page.move('gap', 30);
  await waitFor(() => page.shown.at(-1)?.gap === 30, '画出来');
  page.change({ gap: 11, size: 55 });
  await waitFor(() => page.shown.at(-1)?.size === 55 && page.inputs().size === 55, '没拨过的跟过去');
  assert.deepEqual([page.inputs().gap, page.shown.at(-1)], [30, { gap: 30, size: 55 }]);
});

test('带 start 的以 start 为准，格式认得的补它没答的', async () => {
  const page = setup({ follow: ({ gap, size }) => ({ gap, size }), start: { gap: 42 } });
  await waitFor(() => page.inputs().gap === 42, '停在现在');
  assert.deepEqual(page.inputs(), { gap: 42, size: 20, mood: 1 });
});

test('格式一个也不认得、又没带 start：照老样子，不跟', async () => {
  const page = setup({ follow: () => ({}) });
  await waitFor(() => page.shown.length > 0, '打开时试过');
  assert.equal(page.inputs().gap, 1);
  assert.equal(page.panel.state.measured, undefined);
});

test('随机：拨出来的变化一处不丢（几个控件合着管一处也一样），拨过的控件管不着的地方一处不动；没人选的取值算不出来、又落下了什么才说一句', async () => {
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed += 1) {
    const { int, pick } = random(seed);
    const controls = Array.from({ length: 3 + int(3) }, (_, n) => {
      const values = ['一', '二', '三'].slice(0, 2 + int(2));
      return { id: `c${n}`, kind: 'choice', label: `c${n}`, value: values[0], options: values.map((value) => ({ value, label: value })) };
    });
    const ids = controls.map(({ id }) => id);
    // 每一处归几个控件管，它们怎么取值就写成哪一种：写法只有两三种，几组取值常常撞成一样的。
    const places = Array.from({ length: 5 }, (_, n) => {
      const by = ids.filter(() => int(100) < 40);
      const forms = new Map();
      return { name: `p${n}`, by, write: (inputs) => {
        const at = by.map((id) => inputs[id]).join();
        if (!forms.has(at)) forms.set(at, `写法${int(3)}`);
        return forms.get(at);
      } };
    });
    const written = (inputs) => Object.fromEntries(places.map(({ name, write }) => [name, write(inputs)]));
    // 有的几组取值算不出来。人选的、停着的那两组除外（那两组算不出来就整个不画，另有用例）。
    const bad = new Map();
    let failed = []; // 这一轮里算不出来的
    const work = (at) => {
      const key = ids.map((id) => at[id]).join();
      if (key === ids.map((id) => inputs[id]).join()) failed = [];
      else if (key !== ids.map((id) => start[id]).join()) {
        if (!bad.has(key)) bad.set(key, int(100) < 30);
        if (bad.get(key)) {
          failed.push(key);
          throw new Error('这几样不能一起');
        }
      }
      return written(at);
    };
    const start = Object.fromEntries(controls.map(({ id, options }) => [id, pick(options).value]));
    // 有的地方人手改过，和控件停着的样子对不上。
    const now = Object.fromEntries(Object.entries(written(start)).map(([name, value]) => [name, int(100) < 30 ? '手改的' : value]));
    const inputs = { ...start };
    const page = setup({ controls, start, params: now, work });
    await waitFor(() => page.panel.state.measured, '停在现在');
    const moved = ids.slice(1).filter(() => int(100) < 60);
    for (const id of moved) {
      inputs[id] = pick(controls.find((one) => one.id === id).options.filter(({ value }) => value !== start[id])).value;
      page.move(id, inputs[id]);
    }
    await waitFor(() => !page.panel.running, '算完');
    const got = page.shown.at(-1) ?? now;
    const [own, still] = [written(inputs), written(start)];
    const left = moved.length > 0 && places.some(({ name }) => got[name] !== own[name]);
    assert.equal(page.panel.state.vague, failed.length > 0 && left, `种子 ${seed}：算不出来 ${failed.join('、') || '没有'}，落下 ${left}`);
    seen.add(`${failed.length > 0 ? '有算不出来的' : '都算得出来'}，${left ? '落下了' : '没落下'}`);
    for (const { name, by } of places) {
      const what = `种子 ${seed} ${name}（归 ${by.join('、') || '谁也不管'}；拨了 ${moved.join('、')}）`;
      if (own[name] !== still[name]) {
        assert.equal(got[name], own[name], `${what}：拨出来的变化`);
        if (by.filter((id) => moved.includes(id)).length > 1 && by.every((id) => !moved.includes(id) || written({ ...inputs, [id]: start[id] })[name] === own[name])) seen.add('单放回哪一个都看不出来');
      } else if (!by.some((id) => moved.includes(id))) {
        assert.equal(got[name], now[name], `${what}：不归拨过的控件`);
        if (own[name] !== now[name]) seen.add('没拨过的控件照算会盖掉手改的');
      } else assert.ok([own[name], now[name]].includes(got[name]), what);
    }
  }
  assert.deepEqual([...seen].sort(), [
    '单放回哪一个都看不出来', '有算不出来的，没落下', '有算不出来的，落下了', '没拨过的控件照算会盖掉手改的', '都算得出来，没落下', '都算得出来，落下了',
  ].sort());
});

test('跟着的参数没了：旋钮停在原处，不跳回采纳时的，也不跳回默认的', async () => {
  const page = setup({ follow: ({ gap, size }) => (gap === undefined ? {} : { gap, size }) });
  await waitFor(() => page.inputs().gap === 10, '停在现在');
  page.change({ gap: 30, size: 25 });
  await waitFor(() => page.inputs().gap === 30, '跟过去');
  page.change({ other: 1 });
  await new Promise((done) => setTimeout(done, 300));
  assert.deepEqual([page.inputs().gap, page.inputs().size], [30, 25]);
});
