// 人自己放一份文件上白板（底边的「文件」那一层点一个）：照片直接是看得见画面的大卡，别的是小卡；放下就选中、能撤销；链接从白板所在的文件夹写起。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { followLink, relativeHref, toolsPage, undo, useSelection } from './support/tools-page.mjs';
import { formatFor } from '../plugin/view/host/formats/index.mjs';

/** 外壳给「文件」那一层的一行。 */
const row = (path, name = path.split('/').pop()) => ({ path, name, icon: formatFor(path).icon, ...(formatFor(path).pixels && { big: true }) });
const cardsOf = (w) => Object.values(w.here()).filter((one) => one.type === 'link');
const added = (w, known) => Object.values(w.here()).filter((one) => !known.has(one.id));
const ids = (w) => new Set(Object.keys(w.here()));

test('放照片是大卡，文档、白板、网页是小卡；放下就选中它，撤销一步就没了', async (t) => {
  const w = await toolsPage(t, {}, { board: '资料/板/量.board.json' });
  for (const [path, big, href] of [
    ['猫.jpg', true, '../../猫.jpg'],
    ['资料/板/近.png', true, '近.png'],
    ['资料/说明.md', false, '../说明.md'],
    ['另一块.board.json', false, '../../另一块.board.json'],
    ['资料/板/页.html', false, '页.html'],
  ]) {
    const known = ids(w);
    w.put(row(path));
    const [made, ...more] = added(w, known);
    assert.deepEqual(more, [], path);
    assert.deepEqual([made.w, made.h], big ? [480, 360] : [undefined, undefined], `${path} 的大小`);
    assert.equal(followLink(made.href, '资料/板').path, path, `${path} 指回去`);
    assert.equal(made.href, href, `${path} 的写法`);
    assert.equal(made.title, path.split('/').pop());
    assert.deepEqual(useSelection.getState().ids, [made.id], `${path} 放下就选中`);
    undo();
    assert.deepEqual(ids(w), known, `${path} 能撤销`);
  }
});

test('同一份放两次是两张卡，不叠在一起', async (t) => {
  const w = await toolsPage(t, {});
  w.put(row('猫.jpg'));
  w.put(row('猫.jpg'));
  const two = cardsOf(w);
  assert.equal(two.length, 2);
  assert.deepEqual(two.map((one) => one.href), ['猫.jpg', '猫.jpg']);
  const [a, b] = two;
  assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, JSON.stringify(two));
});

test('只能看的白板：放不上去', async (t) => {
  const w = await toolsPage(t, {}, { canEdit: false });
  w.put(row('猫.jpg'));
  assert.deepEqual(w.here(), {});
});

/** 能重放的随机数。 */
const rand = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const PARTS = ['a', 'B', '中', 'é', '0', ' ', '#', '?', '%', '(', ')', '[', ']', '*', '`', ':', '.', '-', '_', '&', '+', '=', ';', ',', '@', '!', '$', "'", '"', '<', '>', '|', '^', '{', '}', '~', '%41', '\u00a0'];
test('链接的写法：随便什么名字、随便在哪个文件夹，从白板指过去都指回同一份', () => {
  for (let seed = 1; seed <= 3000; seed += 1) {
    const random = rand(seed);
    const pick = (list) => list[Math.floor(random() * list.length)];
    const segment = () => {
      for (;;) {
        const made = Array.from({ length: 1 + Math.floor(random() * 6) }, () => pick(PARTS)).join('');
        if (made !== '.' && made !== '..' && made.trim() === made) return made;
      }
    };
    const folder = () => Array.from({ length: Math.floor(random() * 4) }, segment);
    const from = folder();
    // 有一半和白板在同一棵树上，走得到「往上几层」和「就在这里」。
    const to = [...(random() < 0.5 ? from.slice(0, Math.floor(random() * (from.length + 1))) : []), ...folder(), `${segment()}.md`];
    const dir = from.join('/');
    const path = to.join('/');
    const href = relativeHref(dir, path);
    const back = followLink(href, dir);
    assert.equal(back?.kind, 'file', `种子 ${seed}：${JSON.stringify({ dir, path, href, back })}`);
    assert.equal(back.path, path, `种子 ${seed}：${JSON.stringify({ dir, path, href })}`);
    assert.equal(back.fragment, undefined, `种子 ${seed}：${href}`);
  }
});
