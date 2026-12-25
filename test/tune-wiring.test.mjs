// 参数页接到外框和批注上的那几处（tune-editor 的 tune.ts、talk.ts，换锚那一层）：发给谁按发起时的算，写到一半的话留底，标记藏起来还算不算。
import assert from 'node:assert/strict';
import test from 'node:test';
import { anchoredComments } from '../plugin/view/host/capabilities/anchored-comments.mjs';
import { draftStorage } from '../plugin/view/host/shims.mjs';
import { editorSource } from './support/editor.mjs';
import { slot } from './support/kept.mjs';

const load = editorSource({ 'ui/src/index': 'export const toast = { add() {} };', 'runtime/src/index': `export * from '${new URL('../vendor/open-artifacts/packages/runtime/src/index.ts', import.meta.url)}'; export const useCapability = async (name) => globalThis.__capabilities?.[name] ?? null;` });
const { offerPanels, watchDesk } = await load('tune-editor/src/tune');
const { createTalk } = await load('tune-editor/src/talk');
const { nameOfPlace } = await load('tune-editor/src/anchors');

const thread = (id, anchor, more = {}) => ({ id, status: 'open', anchor, label: anchor, location: {}, messages: [{ id: `${id}-1`, text: '说一句', author: { kind: 'person' } }], ...more });

/** 批注能力的替身：`world.to` 是现在选着的会话，`sent` 记发到哪。 */
function capability(threads = [], world = { to: '甲' }) {
  const heard = new Set();
  return {
    world, sent: [], threads,
    list: async () => threads,
    onChange: () => () => {},
    async create({ anchor, text }) {
      await world.creating;
      threads.push(thread(`t${threads.length}`, anchor, { text }));
      return threads.at(-1);
    },
    sendToAgent(id, options) { return this.prepareSend().send(id, options); },
    prepareSend() {
      const { to } = world;
      return { to, send: async (id) => (this.sent.push([to, id]), threads.find((one) => one.id === id)) };
    },
    recipients: {
      get: () => ({ chosen: world.to, options: [], listed: true }),
      onChange: (listener) => (heard.add(listener), () => heard.delete(listener)),
      refresh: async () => {},
      choose(to) {
        world.to = to;
        for (const listener of [...heard]) listener();
        return true;
      },
    },
  };
}
async function open(t, { scope = '["s","f"]', comments = capability(), shelf = () => ({ panels: [], pending: 0 }), has = () => true, openLink = () => {} } = {}) {
  globalThis.__capabilities = { recipients: comments.recipients };
  const talk = createTalk({
    scope, comments, agent: { status: async () => ({ available: true, busy: false, name: '助手', wakesIdle: false }), onStatus: () => () => {} }, history: null,
    useHistoryAvailable: () => false, preview() {}, has, reveal() {}, shelf, openPanel() {}, openLink, changed() {},
  });
  let desk;
  const host = { onChange: () => () => {}, list: () => [], version: () => 1, see() {}, askRedo: async () => true, isEnabled: () => true };
  const offered = offerPanels({ scope, host, panels: { open: () => null, forget() {} }, capability: comments, comments: talk.comments, shelf, picked: () => [], content: () => ({}), watch: () => () => {}, leaveVersion() {}, rectOf: () => null, unsure: '', key() {} });
  watchDesk((now) => { desk = now; })();
  t.after(() => {
    offered.stop();
    talk.stop();
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  return { talk, comments, source: desk.source };
}

test('换锚那一层也认发起时的收件人，回来的批注换回编辑器的锚', async () => {
  const inner = capability([thread('t0', '')]);
  const outer = anchoredComments(inner, { shown: () => '换过的', stored: (anchor, location) => ({ anchor, location }) });
  const { to, send } = outer.prepareSend();
  inner.world.to = '乙';
  assert.equal(to, '甲');
  assert.equal((await send('t0')).anchor, '换过的');
  assert.deepEqual(inner.sent, [['甲', 't0']]);
  assert.equal(anchoredComments({ sendToAgent() {} }, {}).prepareSend, undefined, '里头没有就不给');
});

test('「想怎么调」：按下去以后换了收件人，还是发给原来那个；换收件人时面板那一块重看一遍', async (t) => {
  const { comments, source } = await open(t);
  let told = 0;
  const stop = source.subscribe(() => { told += 1; });
  const gate = Promise.withResolvers();
  comments.world.creating = gate.promise;
  const sending = source.wish('疏一点');
  assert.equal(source.recipient(), '甲');
  comments.recipients.choose('乙');
  assert.equal(source.recipient(), '乙');
  assert.ok(told > 0, '没有告诉那一块');
  gate.resolve();
  assert.equal(await sending, true);
  assert.deepEqual(comments.sent, [['甲', 't0']]);
  stop();
});

test('批注里的链接：点了交给这一页去开', async (t) => {
  const opened = [];
  const { talk } = await open(t, { openLink: (href) => opened.push(href) });
  talk.comments.adapter.openLink('#gravity');
  assert.deepEqual(opened, ['#gravity']);
  assert.deepEqual(['gravity', '%E9%87%8D%E5%8A%9B', '100%'].map(nameOfPlace), ['gravity', '重力', '100%'], '编了码的参数名也认，写坏的照原样');
});

test('写到一半的批注、「想怎么调」都留底：重新载入还在，别的文件看不到', async (t) => {
  const client = slot();
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => (real ? Object.defineProperty(globalThis, 'localStorage', real) : delete globalThis.localStorage));
  const enter = () => Object.defineProperty(globalThis, 'localStorage', { value: draftStorage(client.page().unsent.words), configurable: true });
  enter();
  const anchor = JSON.stringify({ keys: ['gravity'] });
  const first = await open(t);
  first.source.wishDraft.write('疏一点');
  first.talk.say(anchor);
  first.talk.comments.store.getState().writeDraft(anchor, '太重');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(client.kept.words.map(({ key }) => key).sort(), ['ca-drafts:["s","f"]', 'ca-drafts:tune:["s","f"]']);
  enter();
  const again = await open(t);
  assert.equal(again.source.wishDraft.read(), '疏一点');
  assert.deepEqual(again.talk.comments.store.getState().drafts.map((one) => [one.anchor, one.text]), [[anchor, '太重']]);
  assert.equal((await open(t, { scope: '["s","g"]' })).source.wishDraft.read(), null);
});

test('藏了标记：清单上不画，外框知道还有得藏；参数没了、都处理了就没有了', async (t) => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => (real ? Object.defineProperty(globalThis, 'localStorage', real) : delete globalThis.localStorage));
  Object.defineProperty(globalThis, 'localStorage', { value: draftStorage(slot().page().unsent.words), configurable: true });
  const names = new Set(['gravity']);
  const threads = [thread('a', JSON.stringify({ keys: ['gravity'] })), thread('b', '')];
  const { talk } = await open(t, { comments: capability(threads), has: (name) => names.has(name) });
  assert.deepEqual([[...talk.marks().keys()], talk.all().size], [['gravity'], 1], '说整份的没有标记');
  talk.hide(true);
  assert.deepEqual([talk.marks().size, talk.all().size], [0, 1]);
  names.clear();
  assert.equal(talk.all().size, 0);
});
