// 会管标签的台子自己对不对（scripts/tabs-rig.mjs）：不开浏览器，页面是假的。产品照它走之前，先看它照自己开头写的办事。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSide, pageFile } from '../scripts/tabs-rig.mjs';

/** 假的多页台子：一页载入时拿走那一格，宿主说看不见了就把 `words` 存回去。 */
function fake(options) {
  const slots = new Map(), pages = [];
  const rig = {
    SESSION: 's1', slots, at: (name) => `/w/${name}`,
    async open(_, { args, session, opening, key, opens }) {
      const page = { args, session, opening, key, words: slots.get(key) ?? '', calls: [], told: [], opens };
      page.seen = async (yes) => { page.told.push(yes ? '露' : '藏'); };
      page.visible = async (yes) => { page.told.push(yes ? '说露着' : '说藏着'); if (!yes && page.words) { slots.set(key, page.words); page.calls.push(['state']); } };
      page.tell = async (next, number) => { Object.assign(page, { args: next, opening: number }); page.told.push(next?.file?.name ?? '空'); };
      page.close = async () => { page.gone = true; };
      pages.push(page);
      return page;
    },
  };
  return { rig, slots, pages, side: createSide(rig, options) };
}
const A = '/w/甲.md', B = '/w/乙.md';

test('认是哪一份只看绝对路径，多余的 / 和 . 不算', () => {
  assert.equal(pageFile({ file: { path: '/w//./甲.md', line: 3 } }), A);
  for (const args of [null, {}, { path: A }, { file: A }, { file: { path: '甲.md' } }]) assert.equal(pageFile(args), null);
});

test('没开过的多一个标签；开着的切过去、换参数、编号加一，不重新载入', async () => {
  const { side, pages } = fake();
  await side.chat('甲.md');
  await side.chat('乙.md');
  await side.chat('甲.md', { line: 9 });
  assert.deepEqual(side.tabs, [A, B]);
  assert.equal(pages.length, 2);
  assert.equal(side.page, pages[0]);
  assert.deepEqual([pages[0].args.file.line, pages[0].opening], [9, 3]);
  assert.deepEqual([pages[0].told, pages[1].told], [['藏', '甲.md', '露'], ['藏']]);
});

test('切走、切回：手机的什么都不说，别的只有网页自己知道；`tells` 另外各说一声；卸掉以前都说一声看不见了', async () => {
  for (const [options, went] of [[{}, ['藏', '露']], [{ phone: true }, []], [{ tells: true }, ['藏', '说藏着', '露', '说露着']], [{ phone: true, tells: true }, ['说藏着', '说露着']]]) {
    const { side, pages } = fake(options);
    await side.chat('甲.md');
    await side.chat('乙.md');
    await side.pick('甲.md');
    assert.deepEqual(pages[0].told, went);
    await side.close('甲.md');
    assert.deepEqual(pages[0].told, [...went, '说藏着']);
  }
});

test('空标签正选着才让位，它那一页卸掉、格子留着；没选着就不动它', async () => {
  const { side, pages, slots } = fake();
  await side.blank();
  pages[0].words = '没交上的';
  await side.chat('甲.md');
  assert.deepEqual([side.tabs, pages[0].gone, [...slots.values()]], [[A], true, ['没交上的']]);
  await side.blank();
  assert.equal(side.page.words, '没交上的');
  await side.pick('甲.md');
  await side.chat('乙.md');
  assert.deepEqual(side.tabs, [A, null, B]);
  // 切到已经开着的，也让位
  await side.pick(null);
  await side.chat('甲.md');
  assert.deepEqual(side.tabs, [A, B]);
});

test('格子：文件页按会话和文件，和行号无关；空标签各会话共用', async () => {
  const { side, pages } = fake();
  await side.chat('甲.md', { line: 1 });
  await side.close('甲.md');
  await side.chat('甲.md', { line: 2 });
  assert.equal(pages[0].key, pages[1].key);
  await side.blank();
  await side.go('s2');
  await side.chat('甲.md');
  await side.blank();
  assert.notEqual(pages[3].key, pages[0].key);
  assert.equal(pages[4].key, pages[2].key);
});

test('藏着的页留几页：各会话合起来 10 页，手机的每个会话 3 页；先卸最久没看的，标签都在', async () => {
  const mac = fake(), phone = fake({ phone: true });
  for (let i = 0; i < 12; i += 1) await mac.side.chat(`${i}.md`);
  await mac.side.go('s2');
  await mac.side.chat('甲.md');
  assert.deepEqual(mac.pages.filter((one) => one.gone).map((one) => one.args.file.name), ['0.md', '1.md']);
  for (let i = 0; i < 4; i += 1) await phone.side.chat(`${i}.md`);
  await phone.side.pick('0.md');
  await phone.side.chat('4.md');
  assert.deepEqual([phone.side.tabs.length, phone.side.mounted], [5, ['/w/0.md', '/w/2.md', '/w/3.md', '/w/4.md']]);
  await phone.side.pick('1.md');
  assert.equal(phone.pages.length, 6, '卸掉的切回来重新载入');
  await phone.side.pressure();
  assert.deepEqual(phone.side.mounted, ['/w/1.md']);
  await phone.side.go('s2');
  assert.deepEqual(phone.side.mounted, [], '换会话就都卸了');
  await phone.side.go('s1');
  assert.deepEqual([phone.side.tabs.length, phone.side.mounted], [5, ['/w/1.md']]);
});

test('整个重来：格子都空；标签和编号留着，手机的从头来', async () => {
  for (const phone of [false, true]) {
    const { side, pages, slots } = fake({ phone });
    await side.chat('甲.md');
    await side.chat('乙.md');
    slots.set(pages[1].key, '写过的');
    await side.restart();
    assert.deepEqual([side.tabs, slots.size], [phone ? [] : [A, B], 0]);
    await side.chat('甲.md');
    assert.equal(side.page.opening, phone ? 1 : 3);
  }
});

test('页面自己开：带文件的开在它那个会话旁边，不带的开在眼前这个旁边；被拒的给原话', async () => {
  const { side, pages } = fake();
  await side.chat('甲.md');
  await side.go('s2');
  await pages[0].opens({ view: 'board', args: { file: { path: B, name: '乙.md' } } });
  assert.deepEqual([side.session, side.tabs], ['s1', [A, B]]);
  await side.go('s2');
  await pages[0].opens({ view: 'board' });
  assert.deepEqual([side.session, side.tabs], ['s2', [null]]);
  side.refuse = '主窗口已关闭';
  assert.throws(() => pages[0].opens({ view: 'board' }), /主窗口已关闭/);
});

test('关一个：露出同一个位置上的，手机的露出最后打开的那份', async () => {
  for (const [phone, next] of [[false, '/w/3.md'], [true, '/w/1.md']]) {
    const { side } = fake({ phone });
    for (const name of ['1.md', '2.md', '3.md', '1.md', '2.md']) await side.chat(name);
    await side.close('2.md');
    assert.equal(pageFile(side.page.args), next);
  }
});

test('`old`：只有一个标签，换谁都是给它换参数；格子照载入时的参数，重来才换', async () => {
  const { side, pages } = fake({ old: true });
  await side.chat('甲.md');
  await side.chat('乙.md');
  assert.deepEqual([side.tabs.length, pages.length, pages[0].args.file.name], [1, 1, '乙.md']);
  pages[0].words = '断网写的';
  await side.crash();
  assert.notEqual(pages[1].key, pages[0].key);
  assert.equal(pages[1].args.file.name, '乙.md');
});
