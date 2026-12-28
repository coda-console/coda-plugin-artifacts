// 链接卡的几条路：单击、双击、回车、选中条、右键。白板的状态、动作、撤销都是真的（support/tools-page.mjs）；
// 卡片里画什么、网页怎么进去归别处，这里只看问没问它。
import assert from 'node:assert/strict';
import test from 'node:test';
import { installKeyboard, openContextMenu, selectPress, toolsPage, undo, useBoard, useCamera, useHistory, useSelection } from './support/tools-page.mjs';
import { waitFor } from './support/mock-coda.mjs';

// 单击开链接要认得出按的是不是链接：页面上的元素在这里用替身。
globalThis.Element ??= class Element {};
globalThis.cancelAnimationFrame ??= () => {};

const link = (href, more = {}) => ({ type: 'link', x: 0, y: 0, href, ...more });
const CARDS = {
  md: link('plan.md', { y: 0 }),
  html: link('small.html', { y: 100 }),
  board: link('other.board.json#element=e1', { y: 200 }),
  pdf: link('a.pdf', { y: 300 }),
  web: link('https://example.com/', { y: 400, kind: 'web' }),
  big: link('big.md', { x: 500, y: 0, w: 480, h: 360 }),
  bigpdf: link('odd.pdf', { x: 500, y: 500, w: 480, h: 360 }),
  held: link('held.md', { y: 600, locked: true }),
  n: { type: 'note', x: 0, y: 800, w: 100, h: 100, color: 'yellow', text: '字', tilt: 0 },
};

// 同一个地址刚开过的那一下不再开（防鬼点），那本账是整页一份的：每个用例的文件放在自己的文件夹里。
let round = 0;

/** 打开这几张卡；回答页面、记下交给宿主打开的（去掉那层文件夹）和问过 `enterCard` 的。 */
async function cards(t, options) {
  const dir = `r${(round += 1)}/`;
  const elements = Object.fromEntries(Object.entries(CARDS).map(([id, one]) => [id, one.href === undefined || one.href.startsWith('https:') ? one : { ...one, href: dir + one.href }]));
  const page = await toolsPage(t, elements, options);
  const opened = [];
  const asked = [];
  const session = globalThis.__toolsPage.session;
  session.links = { path: 'x.board.json', open: async (target) => (opened.push((typeof target === 'string' ? target : target.path).replace(dir, '')), {}) };
  globalThis.__toolsPage.enterCard = (id) => (asked.push(id), globalThis.__toolsPage.takes?.includes(id) ?? false);
  t.after(() => {
    delete globalThis.__toolsPage.enterCard;
    delete globalThis.__toolsPage.takes;
  });
  return { ...page, opened, asked };
}

/** 页面上按下又抬起的一下，落在 `id` 这张卡上。`linked`：它画出来带着链接标记（小卡带，大卡不带）。 */
function click(page, id, { linked = true, pointerType = 'mouse' } = {}) {
  const element = page.here()[id];
  const { camera } = useCamera.getState();
  const board = { x: element.x + 20, y: element.y + 20 };
  const screen = { x: (board.x - camera.x) * camera.zoom, y: (board.y - camera.y) * camera.zoom };
  const anchor = Object.assign(new globalThis.Element(), { dataset: { wbLink: element.href }, isConnected: true, closest: () => null, matches: () => false });
  const node = Object.assign(new globalThis.Element(), { closest: (selector) => (linked && selector === '[data-wb-link]' ? anchor : null) });
  const sample = (type) => ({
    event: Object.assign(new Event(type), { pointerType, pointerId: 1, isPrimary: true, button: 0, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, clientX: screen.x, clientY: screen.y }),
    screen, board, target: id, node,
  });
  selectPress(sample('pointerdown'))?.up?.(sample('pointerup'));
}
const selected = () => useSelection.getState().ids.join();
const later = (ms = 450) => new Promise((resolve) => setTimeout(resolve, ms));

test('单击：小卡照旧就开；大卡身上没有链接标记，只选中', async (t) => {
  const w = await cards(t);
  click(w, 'big', { linked: false });
  await later();
  assert.deepEqual([selected(), w.opened, w.asked], ['big', [], []]);
  click(w, 'md');
  await waitFor(() => w.opened.length === 1, '小卡开了');
  assert.deepEqual([selected(), w.opened, w.asked], ['md', ['plan.md'], []]);
});

test('双击：大卡先问 enterCard，它接了就不开，没接才开链接；小卡不问', async (t) => {
  const w = await cards(t);
  globalThis.__toolsPage.takes = ['big'];
  click(w, 'big', { linked: false });
  click(w, 'big', { linked: false });
  assert.deepEqual([w.asked, w.opened], [['big'], []]);
  click(w, 'bigpdf', { linked: false });
  click(w, 'bigpdf', { linked: false });
  assert.deepEqual([w.asked, w.opened], [['big', 'bigpdf'], ['odd.pdf']]);
  click(w, 'html');
  click(w, 'html');
  await later();
  assert.deepEqual([w.asked, w.opened], [['big', 'bigpdf'], ['odd.pdf', 'small.html']], '两下只开一次');
});

test('双击：看的人、锁着的大卡一样走这两步', async (t) => {
  const w = await cards(t, { canEdit: false });
  click(w, 'big', { linked: false });
  click(w, 'big', { linked: false });
  assert.deepEqual([w.asked, w.opened], [['big'], ['big.md']]);
});

test('手指（iPhone）：大卡轻点只选中，两下照双击；小卡轻点照旧开', async (t) => {
  const w = await cards(t);
  const tap = (id, linked) => click(w, id, { linked, pointerType: 'touch' });
  tap('big', false);
  await later(600); // 两下隔过 500 毫秒不算双击
  assert.deepEqual([selected(), w.opened, w.asked], ['big', [], []]);
  tap('big', false);
  await later(600);
  assert.deepEqual([w.opened, w.asked], [[], []], '隔久了的两下不算双击');
  tap('bigpdf', false);
  tap('bigpdf', false);
  assert.deepEqual([selected(), w.opened, w.asked], ['bigpdf', ['odd.pdf'], ['bigpdf']]);
  tap('md', true);
  await waitFor(() => w.opened.length === 2, '小卡开了');
  assert.deepEqual([selected(), w.opened], ['md', ['odd.pdf', 'plan.md']]);
});

test('回车、F2', async (t) => {
  const w = await cards(t);
  useBoard.setState({ revealed: true });
  // 键盘那一层装和卸的时候要有 document，别处照“没有 document”走。
  const withDocument = (run) => {
    globalThis.document = Object.assign(new EventTarget(), { activeElement: null });
    try {
      return run();
    } finally {
      delete globalThis.document;
    }
  };
  const uninstall = withDocument(installKeyboard);
  t.after(() => withDocument(uninstall));
  const press = (key) => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, code: key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, repeat: false }));
  globalThis.__toolsPage.takes = ['big'];
  w.select('big');
  press('Enter');
  press('F2');
  assert.deepEqual([w.asked, w.opened], [['big', 'big'], []]);
  w.select('bigpdf');
  press('Enter');
  w.select('md');
  press('Enter');
  assert.deepEqual([w.asked, w.opened], [['big', 'big', 'bigpdf'], ['odd.pdf', 'plan.md']]);
});

test('选中条：指着画得出里面的文件的小卡有「看里面」，大卡有「收成小卡」，别的都没有', async (t) => {
  const w = await cards(t);
  const has = async (id) => {
    w.select(id);
    await w.settle();
    return (w.popIds() ?? []).filter((one) => one === 'look-inside' || one === 'shrink-card').join();
  };
  const found = {};
  for (const id of Object.keys(CARDS)) found[id] = await has(id);
  assert.deepEqual(found, { md: 'look-inside', html: 'look-inside', board: 'look-inside', pdf: '', web: '', big: 'shrink-card', bigpdf: 'shrink-card', held: '', n: '' });
  w.select('md');
  await w.settle();
  assert.deepEqual(w.popIds().slice(0, 2), ['open', 'look-inside'], '跟在「打开」后面');
  w.select('md', 'html');
  await w.settle();
  assert.ok(!w.popIds().includes('look-inside'), '一次只管一张');
});

test('「看里面」「收成小卡」各是一步撤销，条跟着换', async (t) => {
  const w = await cards(t);
  w.select('md');
  await w.settle();
  w.pop('look-inside').run();
  await w.settle();
  assert.deepEqual([w.here().md.w, w.here().md.h], [480, 360]);
  w.pop('shrink-card').run();
  await w.settle();
  assert.equal(w.here().md.w, undefined);
  assert.ok(w.popIds().includes('look-inside'));
  undo();
  assert.equal(w.here().md.w, 480);
  undo();
  assert.equal(w.here().md.w, undefined);
  assert.equal(useHistory.getState().canUndo, false);
});

test('右键：和条上一样的两颗，紧跟在「打开」后面；只读、锁着时没有', async (t) => {
  const w = await cards(t);
  const menu = (id) => {
    w.select(id);
    openContextMenu({ at: { x: 5, y: 5 }, kind: 'items', board: null, cell: null });
    return w.chrome.now.menu().flat();
  };
  const rows = (id) => menu(id).map((one) => one.id);
  assert.deepEqual(rows('md').slice(0, 2), ['open-0', 'look-inside']);
  assert.deepEqual(rows('big').slice(0, 2), ['open-0', 'shrink-card']);
  assert.ok(!rows('held').some((id) => id === 'look-inside' || id === 'shrink-card'));
  assert.ok(!rows('pdf').includes('look-inside'));
  menu('md').find((one) => one.id === 'look-inside').run();
  assert.equal(w.here().md.w, 480);
  w.allow(false);
  assert.ok(!rows('big').includes('shrink-card'));
  assert.ok(!rows('html').includes('look-inside'));
  await w.settle();
  assert.equal(w.popIds(), null, '只读时没有条');
});
