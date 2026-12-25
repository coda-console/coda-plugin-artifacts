// 对几个字说的那一句发出去之前（whiteboard-editor 的 collab/say-words.ts 的 postingWords）：
// 先等模块收下正文、锚跟一步；等的时候收起来了、或正文没收下，这一句不建。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { textTools } from '../plugin/view/host/capabilities/words.mjs';

const SHARED = 'globalThis.__posting';
const at = (file) => `whiteboard-editor/src/${file}`;
const load = editorSource({
  [at('services/session')]: `export const maybeSession = () => ${SHARED}.session;`,
  [at('services/sync')]: `export const syncForProposals = () => ${SHARED}.sync;`,
  [at('services/table-edits')]: `export const flushTableCell = () => { ${SHARED}.flushed += 1; };`,
  [at('services/text-format')]: 'export const typingRoot = () => null;',
  [at('tools/gesture')]: 'export const elementIdAt = () => null;',
  [at('elements/surface-words')]: 'export const surfaceWords = () => null;',
  [at('state/board')]: `export const useBoard = { getState: () => ({ byId: ${SHARED}.byId }) };`,
  [at('state/camera')]: 'export const useCamera = { getState: () => ({ camera: { zoom: 1 } }) };',
  [at('state/measures')]: 'export const shownMeasures = () => new Map();',
  [at('state/shown-board')]: 'export const seenBoard = () => ({ elements: [], byId: new Map() });',
});
const { postingWords } = await load(at('collab/say-words'));

const SEEN = '我们下周三发版';

/** 一句写好了、引着「下周三」的话。`now` 是发出时便签上的字，`during` 是等模块收下正文的那一会儿里发生的事。 */
function posting({ now = SEEN, taken = true, during = () => {} } = {}) {
  const location = { ids: ['n1'], part: 'text', text: JSON.parse(textTools.anchor(SEEN, { from: 2, to: 5 })), seen: SEEN };
  const world = {
    flushed: 0,
    session: { words: textTools },
    byId: new Map([['n1', { id: 'n1', type: 'note', text: now }]]),
    draft: location,
  };
  world.sync = { settle: async () => (during(world), taken) };
  globalThis.__posting = world;
  const made = [];
  const create = postingWords(async (input) => made.push(input), () => world.draft);
  return { world, made, send: () => create({ text: '改到周四', location }) };
}

test('发之前先收下格里的字、锚跟到新字上；记下的不带当时看见的整段', async () => {
  const { world, made, send } = posting({ now: '我们尽快发版' });
  await send();
  assert.equal(world.flushed, 1);
  const { location } = made[0];
  assert.equal(location.text.quote, '尽快');
  assert.equal(location.text.said, '下周三');
  assert.ok(!('seen' in location));
});

test('等的时候收起来了：不建', async () => {
  const { made, send } = posting({ during: (world) => { world.draft = undefined; } });
  await assert.rejects(send(), /收起来了/);
  assert.equal(made.length, 0);
});

test('正文没被收下：不建，话说清楚', async () => {
  const { made, send } = posting({ taken: false });
  await assert.rejects(send(), /字还没存上/);
  assert.equal(made.length, 0);
});

test('不是正在写的那一句（补发的）：收没收起都照建', async () => {
  const { world, made, send } = posting();
  world.draft = undefined;
  await send();
  assert.equal(made.length, 1);
});

test('整样上的话不等、原样交出去', async () => {
  const made = [];
  globalThis.__posting = { flushed: 0, sync: { settle: async () => assert.fail('不该等') } };
  await postingWords(async (input) => made.push(input), () => undefined)({ text: '看看', location: { ids: ['n1'] } });
  assert.deepEqual(made, [{ text: '看看', location: { ids: ['n1'] } }]);
});
