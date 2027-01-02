// 可调面板只有一份：图片、三维、音乐接的都是 editor-kit/src/dials，接外框、开面板各走它一回。各自的打开、拨、采纳、还原在各自的面板测试里。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countedDials, dialsSeen } from './support/dials-counted.mjs';
import { editorSource } from './support/editor.mjs';

const load = editorSource(countedDials({ connect: true }));
const host = { list: () => [], shelf: () => null, version: () => 1, onChange: () => () => {} };
const quiet = () => () => {};
const store = { getState: () => ({ threads: [] }), subscribe: quiet };
const source = { ready: () => true, readOnly: () => null, docs: () => docs, documents: () => docs, version: () => 1, settled: async () => true, caughtUp: () => true, onChange: quiet, words: {} };
const docs = new Map();
const common = { scope: 's', chrome: {}, host, capability: {}, comments: { store }, content: {}, rectOf: () => null, reveal() {}, redraw() {}, leave() {} };
const HOOKS = {
  image: { desk: { sight: { list: () => [] }, layers: { ...source, code: { doc: {}, items: {}, frame: {} } } }, layerOf: () => null },
  model: { parts: source, desk: { here: () => true }, viewing: () => false, onDrawn: quiet, onPicked: quiet, partsOf: () => [], code: { edit: { dialItems: {} } }, json: () => null, outlines: () => ({}), nameOf: String },
  music: { tracks: { ...source, code: { asked: {}, dialItems: { itemsOf: () => new Map(), putItem: (_, data) => data } } }, undo() {}, redo() {}, same: () => false, start: () => false, viewing: () => false, onPicked: quiet },
};

for (const [name, more] of Object.entries(HOOKS)) test(`${name}：接外框、开面板走的是公用那一份`, async () => {
  const { connectTune } = await load(`${name}-editor/src/tune`);
  dialsSeen.length = 0;
  connectTune({ ...common, ...more }).stop();
  assert.deepEqual(dialsSeen, ['接外框', '接上']);
});
