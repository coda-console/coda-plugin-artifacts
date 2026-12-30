// 一句话只说一处：留在这台设备上的、交给模块的，和旧版一个字节都不差。
// 一句话能说几处以后，草稿改认自己的编号；没说几处的人和旧版的页面、旧版的模块都不该看出来。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const { createComments } = await editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' })('editor-kit/src/collab/comments');

/** 编号是随机的：照先后换成 #1、#2。 */
const numbered = () => {
  const seen = new Map();
  return (text) => text?.replace(/c-[a-z0-9]+-[a-z0-9]+/g, (one) => `#${seen.get(one) ?? (seen.set(one, seen.size + 1), seen.size)}`) ?? null;
};

async function page(t, adapter, kept = null) {
  const events = new EventTarget();
  Object.defineProperty(globalThis, 'document', { value: events, configurable: true });
  const world = { kept, sent: [], fail: false };
  const plain = numbered();
  const comments = createComments({ canComment: () => true, canSendToAgent: () => true, draftStore: () => ({ read: () => world.kept, write: (text) => { world.kept = text; } }), ...adapter });
  await comments.start({
    list: async () => [],
    onChange: () => () => {},
    create: async (input) => {
      world.sent.push(plain(JSON.stringify(input)));
      if (world.fail) throw new Error('断了');
      return { id: `t${world.sent.length}`, ...input, location: input.location ?? {}, status: 'open', messages: [{ id: 'm', author: { kind: 'person', name: '我' }, text: input.text, at: '' }] };
    },
    sendToAgent: async (id) => ({ id, anchor: '', label: '', location: {}, status: 'open', messages: [] }),
  });
  t.after(() => {
    comments.stop();
    Reflect.deleteProperty(globalThis, 'document');
  });
  const state = () => comments.store.getState();
  return { comments, state, world, kept: () => plain(world.kept), reply: (mark, spot) => events.dispatchEvent(new CustomEvent('ca-reply-mark', { detail: { mark, spot } })) };
}

/** 锚就是一个字符串的（网页、文档、图片、参数文件）。 */
const words = { parse: (anchor) => anchor, serialize: (anchor) => anchor, label: (anchor) => `「${anchor}」`, wholeArtifact: () => '' };
/** 锚是一个对象的（白板）：说明、细节、位置都在它身上。 */
const things = {
  parse: (anchor) => ({ anchor }), serialize: (anchor) => anchor.anchor, label: (anchor) => anchor.label ?? '白板',
  detail: (anchor) => anchor.detail, location: (anchor) => anchor.location ?? {},
  same: (a, b) => a.anchor === b.anchor || (a.location?.ids !== undefined && String(a.location.ids) === String(b.location?.ids)),
};

test('锚是字符串的：写、换一处、清空、回一句画面上的话、没交成再交，留底和交出去的都没变样', async (t) => {
  const one = await page(t, words);
  one.state().setDraft('甲');
  assert.equal(one.world.kept, null, '一个字没写，不留');
  one.state().writeDraft('甲', '第一句');
  assert.equal(one.kept(), '{"drafts":[{"anchor":"甲","text":"第一句"}],"replies":{},"edits":{}}');
  one.state().setDraft('乙');
  one.state().writeDraft('乙', '第二句');
  one.reply({ id: 'w-1', session: 's', say: '我在改这儿' }, { anchor: '甲', location: {} });
  one.state().writeDraft('甲', '回一句');
  one.comments.composeWhole();
  one.state().writeDraft('', '整份的');
  one.world.fail = true;
  one.state().setDraft('乙');
  assert.equal(await one.comments.create('乙', ' 第二句 ', { to: ['agent'] }), false);
  assert.equal(one.kept(), '{"drafts":[{"anchor":"乙","text":"第二句","operation":"#1"},{"anchor":"甲","text":"回一句","mark":{"id":"w-1","session":"s","say":"我在改这儿"}},{"anchor":"甲","text":"第一句"},{"anchor":"","text":"整份的"}],"replies":{},"edits":{}}');
  one.world.fail = false;
  assert.equal(await one.comments.create('乙', '第二句', { to: ['agent'] }), true);
  one.reply({ id: 'w-1', session: 's', say: '我在改这儿' }, { anchor: '甲', location: {} });
  assert.equal(await one.comments.create('甲', '回一句'), true);
  assert.equal(await one.comments.create('甲', '第一句'), true);
  const asks = { words: ['light.up'], on: 'plain' };
  assert.equal((await one.comments.hand('', '整份的', { asks, wants: 'panel' })).ok, true);
  assert.deepEqual(one.world.sent, [
    '{"anchor":"乙","label":"「乙」","location":{},"text":"第二句","operation":"#1","to":["agent"]}',
    '{"anchor":"乙","label":"「乙」","location":{},"text":"第二句","operation":"#1","to":["agent"]}',
    '{"anchor":"甲","label":"「甲」","location":{},"text":"回一句","operation":"#2","mark":{"id":"w-1","session":"s","say":"我在改这儿"}}',
    '{"anchor":"甲","label":"「甲」","location":{},"text":"第一句","operation":"#3"}',
    '{"anchor":"","label":"「」","location":{},"text":"整份的","operation":"#4","asks":{"words":["light.up"],"on":"plain"},"wants":"panel"}',
  ]);
  assert.equal(one.kept(), '{"drafts":[{"anchor":"","text":"整份的","operation":"#4"}],"replies":{},"edits":{}}');
});

test('锚是对象的：对象原样留、原样交，交的时候还是手上那一个（白板照它认「正写着的那句」）', async (t) => {
  const one = await page(t, things);
  const group = { anchor: '#wb-a > wg:a,b', label: '甲 等 2 个', detail: '两样', location: { x: 1, y: 2, ids: ['a', 'b'], picked: true }, at: { x: 1, y: 2, w: 3, h: 4 } };
  one.state().setDraft(group);
  one.state().writeDraft(group, '挪到一起');
  assert.equal(one.state().draft, group);
  assert.equal(one.kept(), `{"drafts":[{"anchor":${JSON.stringify(group)},"text":"挪到一起"}],"replies":{},"edits":{}}`);
  let location;
  const { create } = one.comments.capability();
  one.comments.capability().create = (input) => ((location = input.location), create(input));
  assert.equal(await one.comments.create(one.state().draft, '挪到一起'), true);
  assert.equal(location, group.location);
  assert.deepEqual(one.world.sent, ['{"anchor":"#wb-a > wg:a,b","label":"甲 等 2 个","detail":"两样","location":{"x":1,"y":2,"ids":["a","b"],"picked":true},"text":"挪到一起","operation":"#1"}']);
  assert.equal(one.world.kept, null);
});

test('旧版留下的读得回来：标签、位置都在它身上的，一样不改', async (t) => {
  const kept = '{"drafts":[{"anchor":{"anchor":"#wb-a","label":"甲","location":{"x":1,"y":2},"at":{"x":1,"y":2}},"text":"写了一半","operation":"c-1-2"},{"anchor":{"anchor":"没了的","label":"乙"},"text":"另一句","mark":{"id":7}}],"replies":{"t1":"回到一半"},"replyOperations":{"t1":"c-3-4"},"edits":{"m1":{"thread":"t1","text":"改"}}}';
  const one = await page(t, things, kept);
  one.state().setReply('t1', '回到一半 ');
  assert.equal(one.world.kept, kept.replace(',"mark":{"id":7}', '').replace('回到一半', '回到一半 '));
});
