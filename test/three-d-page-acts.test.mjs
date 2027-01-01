// 页面那一头（view/host/capabilities/parts.mjs）接上「人做一步、模块照做」，对着真的模块：先画再交，收不得的弹回去说清楚。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threeDFormatOn } from '../plugin/lib/formats/three-d.mjs';
import { put } from '../plugin/lib/three-d/edit.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { connectParts } from '../plugin/view/host/capabilities/parts.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { ServiceError } from '../plugin/view/host/service.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { env } from './support/three-d-env.mjs';

const turns = async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (let i = 0; i < 5; i += 1) await new Promise(setImmediate);
};

function room(names = ['left', 'right']) {
  const b = builder();
  const seat = b.mesh([b.shape([0.6, 1, 0.6], 12)], 'seat');
  const parts = names.map((name, n) => b.node({ name, mesh: seat, translation: [n * 5, 0, 0] }));
  b.roots(b.node({ name: 'room' }, parts));
  const made = b.finish();
  return { bytes: glb(made.json, made.bin), left: `parts/${parts[0]}`, right: `parts/${parts[1]}` };
}

/** 开一页。`cut` 有次数时那几回当连不上。 */
async function open(t, e, { cut = { left: 0 } } = {}) {
  const id = e.id('a.glb');
  const unsent = createUnsent({ coda: () => null });
  unsent.opened(id, 's1');
  const sent = [], said = [];
  const parts = connectParts({
    id, session: 's1', link: createLink(), code: {}, unsent, timing: { retryMs: [1], conflictMs: 1 },
    async call(path, body) {
      if (cut.left > 0 && path.endsWith('/act')) {
        cut.left -= 1;
        sent.push(structuredClone(body));
        throw Object.assign(new ServiceError('unavailable', '连不上'), { unknown: true });
      }
      const answer = await (await e.ask(body === undefined ? 'GET' : 'POST', `/${path.replace(/^files\//, '')}`, body)).json();
      if (answer.error) throw Object.assign(new ServiceError(answer.error.code, answer.error.message), { said: true });
      if (path.endsWith('/act')) sent.push(structuredClone(body));
      return answer;
    },
  });
  t.after(() => parts.close());
  parts.capability.onChange((event) => event?.said && said.push(event.said));
  parts.take({ type: 'connection', connected: true });
  const snapshot = async () => parts.take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
  await snapshot();
  return { ...parts.capability, sent, said, snapshot };
}
const move = (path, y) => ({ do: 'put', set: { [path]: { 'move.1': y } } });
const heightIn = (bytes, name) => readGlb(bytes).json.nodes.find((node) => node.name === name).translation?.[1] ?? 0;
async function begin(t, options) {
  const made = room();
  const e = await env(t, { 'a.glb': made.bytes }, options);
  await e.open('a.glb');
  return { made, e };
}

test('交一笔：画面当场就是挪过的样子，模块收下、写进文件', async (t) => {
  const { made, e } = await begin(t);
  const page = await open(t, e);
  const was = page.table().get(made.left).box.center[1];
  const going = page.act(move(made.left, 0.5));
  assert.equal(page.table().get(made.left).box.center[1], was + 0.5, '还没等回音');
  assert.deepEqual([...page.edits()], [[made.left, { move: [0, 0.5, 0] }]]);
  const { done, why } = await going;
  assert.deepEqual([why, done.version], [undefined, 2]);
  await page.snapshot();
  assert.equal(page.version(), 2);
  await e.buffer.flush(e.id('a.glb'));
  assert.equal(heightIn(await e.disk('a.glb'), 'left'), 0.5);
});

test('放不回文件的：画面弹回去，说哪一句', async (t) => {
  const placing = (json, table) => {
    const out = put(json, table);
    if (JSON.stringify(out) !== JSON.stringify(json)) out.nodes.find((node) => node.name === 'right').translation = [5, 1, 0];
    return out;
  };
  const { made, e } = await begin(t, { format: threeDFormatOn(undefined, { placing }) });
  const page = await open(t, e);
  const before = page.table().get(made.left).box.center;
  const { done, why } = await page.act(move(made.left, 0.5));
  await turns();
  assert.equal(done, null);
  assert.match(why, /放不回文件/);
  assert.deepEqual(page.table().get(made.left).box.center, before);
  assert.deepEqual(page.said.filter((one) => /放不回文件/.test(one)).length, 1);
});

test('手上那份在外面换过了：这一笔不做，照模型说，画面换成新的', async (t) => {
  const { made, e } = await begin(t);
  const page = await open(t, e);
  const next = room(['one', 'two']);
  await e.replace('a.glb', next.bytes);
  const { done, why } = await page.act(move(made.left, 0.5));
  await turns();
  assert.deepEqual([done, why], [null, '模型在外面换过，这一步没做']);
  assert.equal(page.table().get(next.left).name, 'one');
  assert.ok((await e.disk('a.glb')).equals(next.bytes));
});

test('连不上：画面留着，接上了照原编号再送，只做一次', async (t) => {
  const { made, e } = await begin(t);
  const cut = { left: 2 };
  const page = await open(t, e, { cut });
  const { done } = await page.act(move(made.left, 0.5));
  assert.equal(done.version, 2);
  assert.equal(new Set(page.sent.map((body) => body.writeId)).size, 1);
  assert.equal(page.sent.length, 3);
});

test('超过上限的只能看：页面说得出为什么，不往外交', async (t) => {
  const b = builder();
  const mesh = b.mesh([b.shape([1, 1, 1], 2)]);
  b.roots(b.node({ name: 'room' }, Array.from({ length: 2001 }, (_, n) => b.node({ name: `p${n}`, mesh, translation: [n, 0, 0] }))));
  const made = b.finish();
  const e = await env(t, { 'a.glb': glb(made.json, made.bin) });
  await e.open('a.glb');
  const page = await open(t, e);
  assert.deepEqual(page.readOnly(), { message: '超过 2,000 件，只能看和说' });
  assert.deepEqual(await page.act({ do: 'put', set: { model: { scale: 2 } } }), { done: null, why: '超过 2,000 件，只能看和说' });
  assert.deepEqual(page.sent, []);
});

test('撤销按钮上有话，撤得回去；外面换了文件说一句撤不了了，文件不动', async (t) => {
  const { made, e } = await begin(t);
  const page = await open(t, e);
  await page.act(move(made.left, 0.5));
  assert.equal(page.steps().undo.say, 'left 往上 50 厘米');
  const back = await page.undo();
  assert.equal(back.done.undone.done, true);
  assert.deepEqual([page.edits().size, page.steps().undo, page.steps().redo.say], [0, null, 'left 往上 50 厘米']);
  await page.redo();
  await e.buffer.flush(e.id('a.glb'));
  const next = room(['one', 'two']);
  await e.replace('a.glb', next.bytes);
  await page.snapshot();
  await turns();
  assert.deepEqual([page.steps(), page.said.at(-1)], [{ undo: null, redo: null }, '模型在外面换过，之前的步撤不了了']);
  assert.ok((await e.disk('a.glb')).equals(next.bytes));
});
