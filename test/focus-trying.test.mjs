// 正试着一块面板时，画面上的不是任何一版：三种格式报的 `at` 都是 null。以效果有没有画在画面上为准，不以面板开没开为准；
// 助手问到的那一句也说明白。
import assert from 'node:assert/strict';
import test from 'node:test';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { adoptPage, boardVersion, sightNow, useBoard, useCamera } from './support/adopt-page.mjs';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { selectedOf } from '../plugin/lib/where.mjs';

const note = (x) => ({ type: 'note', x, y: 0, w: 160, h: 120, text: '便签', color: 'yellow' });

const { createPointing } = await editorSource({
  'editor-kit/src/focus/index': 'export const createPointed = () => ({ moved() {}, dismiss: () => false, stop() {} }); export const createWorking = () => ({ moved() {}, stop() {} }); export const around = () => null; export const RING_GAP = 6;',
  'markdown-editor/src/sheet': 'export const FOUND_AT = 0.3;',
})('markdown-editor/src/pointing');

test('白板：效果画着时说不出是第几版，眼前有哪些照旧说；只开着面板、收起效果以后照平常', async (t) => {
  const one = await adoptPage(t, { compute: "(inputs) => [{ op: 'update', path: 'elements/a', patch: { x: inputs.times * 100 } }]", elements: { 'elements/a': note(0), 'elements/b': note(400) } });
  const page = await one.open();
  useBoard.setState({ revealed: true });
  useCamera.setState({ width: 1000, height: 800 });
  await waitFor(() => boardVersion() !== null, '说得出是第几版');
  const plain = sightNow();
  assert.deepEqual([plain.at, 'trying' in plain], [boardVersion(), false], '面板开着，没拨');
  await page.turn(3);
  await waitFor(() => page.effect() !== null, '效果画上');
  const shown = sightNow();
  assert.notEqual(boardVersion(), null, '底下那一份还是说得出的');
  assert.equal(shown.at, null);
  assert.equal(typeof shown.trying, 'string');
  assert.deepEqual([...shown.seeing.ids].sort(), ['a', 'b']);
  page.reset();
  await waitFor(() => page.effect() === null, '效果收起');
  assert.deepEqual([sightNow().at, 'trying' in sightNow()], [boardVersion(), false]);
});

for (const look of ['编辑', '预览']) {
  test(`文档（${look}）：效果盖着时只报正在试哪块面板，不去量底下那一份；松开以后照平常`, () => {
    let sight;
    let trying = null;
    let old = null;
    let asked = 0;
    const sheet = { lines: () => ((asked += 1), { from: 3, to: 9 }), selected: () => ((asked += 1), { from: 0, to: 2 }) };
    createPointing({
      focus: { watch: (watcher) => ((sight = watcher), { moved() {}, pressed() {}, stop() {} }) },
      tools: { anchor: () => '{"quote":"先读"}' },
      page: {}, text: () => '先读这一段', version: () => 4, sheet: () => sheet, clear: () => ({ top: 0, bottom: 600 }), typing: () => null,
      composing: () => false, away: () => old !== null, old: () => old, several: () => [], trying: () => trying, leaving() {},
    });
    const plain = { at: 4, seeing: { from: 3, to: 9 }, selected: { text: { quote: '先读' } } };
    assert.deepEqual(sight(), plain, '面板开着，效果没盖上');
    asked = 0;
    trying = '长短';
    assert.deepEqual(sight(), { at: null, seeing: null, selected: null, trying: '长短' });
    assert.equal(asked, 0);
    trying = null;
    assert.deepEqual(sight(), plain, '松开以后');
    old = { version: 2, text: '先读', lines: { from: 1, to: 1 }, picked: null };
    assert.deepEqual(sight(), { at: 2, seeing: { from: 1, to: 1 }, selected: null, old: true });
  });
}

test('白板的编号：画面报来的已经被挤掉一些时，眼前的说还有几个，选着的说一共几个', () => {
  const area = { x: 0, y: 0, w: 800, h: 600, zoom: 1 };
  const many = (n) => Array.from({ length: n }, (_, i) => `n${i}`);
  const told = (ids, total) => {
    const { seeing } = boardFormat.focusForAgent({ seeing: { ...area, ids, total } });
    const { selected } = selectedOf(boardFormat, { ids: ['a', ...ids], ...(total === undefined ? {} : { total: total + 1 }) }, { file: 'a.board.json', v: null });
    return [seeing.ids.length, seeing.more, selected.places.length, selected.total];
  };
  assert.deepEqual(told([], 90), [0, 90, 1, 91], '全被挤掉');
  assert.deepEqual(told([], 7), [0, 7, 1, 8], '不多，也全被挤掉');
  assert.deepEqual(told(many(12), 90), [12, 78, 13, 91], '挤掉一部分');
  assert.deepEqual(told(many(60), 90), [40, 50, 40, 91], '报来的也列不完');
  assert.deepEqual(told(many(12)), [12, undefined, 13, undefined], '没挤掉');
  assert.deepEqual(told(many(40), 40), [40, undefined, 40, 41], '正好');
});
