// 格式说「这几个控件我知道停在哪」（ProposalFormat.follow，参数文件的控件和参数同名时用）：不写 start 也跟着内容走。
// 用一个假格式单测共用的面板（editor-kit/src/proposals.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';

const { adoptionBook, panelStore, ProposalPanel } = await editorSource()('editor-kit/src/proposals');

const controls = ['gap', 'size', 'mood'].map((id) => ({ id, kind: 'slider', label: id, min: 0, max: 100, value: 1 }));

function setup({ follow, start } = {}) {
  let docs = { params: { gap: 10, size: 20 } };
  let artifact = { docs, boxes: {} };
  const shown = [];
  const states = new Map();
  const proposal = { id: 'p', thread: 't', at: '', title: '参数', controls, givenVersion: 1, adopted: [], ...(start ? { start: '有' } : {}) };
  const host = {
    version: () => 1,
    adoptionsOf: async () => [],
    measure: async () => ({ ...start }),
    others: (_id, control, inputs, rest) => [...new Set([rest[control], 99])].filter((value) => value !== inputs[control]),
    compute: async (_id, inputs, over) => ({ changes: { params: { ...over.docs.params, gap: inputs.gap, size: inputs.size } }, skippedLocked: 0 }),
    only: (now, own, probes) => {
      const params = { ...now.params };
      for (const key of Object.keys(own.params)) if (probes.some((probe) => probe.params[key] !== own.params[key])) params[key] = own.params[key];
      return { params };
    },
    release() {},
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
