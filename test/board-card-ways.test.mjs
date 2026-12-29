// 链接卡的几条路：单击只选中，点箭头、双击、回车、选中条、右键打开。白板的状态、动作、撤销都是真的（support/tools-page.mjs）；
// 卡片里画什么、网页怎么进去归别处，这里只看问没问它。
import assert from 'node:assert/strict';
import test from 'node:test';
import { installKeyboard, isApplePlatform, openContextMenu, selectPress, toolsPage, undo, useBoard, useCamera, useHistory, useLinkCard, useSelection } from './support/tools-page.mjs';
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
  here: link('#element=n', { y: 500 }),
  odd: link('../../out.md', { y: 700 }),
  held: link('held.md', { y: 600, locked: true }),
  n: { type: 'note', x: 0, y: 800, w: 100, h: 100, color: 'yellow', text: '字', tilt: 0 },
};

// 同一个地址刚开过的那一下不再开（防鬼点），那本账是整页一份的：每个用例的文件放在自己的文件夹里。
let round = 0;

/** 打开这几张卡；回答页面、记下交给宿主打开的（去掉那层文件夹）和问过 `enterCard` 的。 */
async function cards(t, options) {
  const dir = `r${(round += 1)}/`;
  const elements = Object.fromEntries(Object.entries(CARDS).map(([id, one]) => [id, one.href === undefined || /^(?:https:|\.\.|#)/.test(one.href) ? one : { ...one, href: dir + one.href }]));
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

/**
 * 页面上按下又抬起的一下，落在 `id` 上。`on`：点着它的哪儿：'face' 是小卡的脸，'arrow' 是卡上（图片角上）的箭头，'words' 是字里的链接，
 * 'plain' 是没有链接标记的地方（大卡）。`href`：点着的不是卡时，那个链接的地址。`mod`：按着 ⌘。
 */
function click(page, id, { on = 'face', pointerType = 'mouse', mod = false, href } = {}) {
  const element = page.here()[id];
  const { camera } = useCamera.getState();
  const board = { x: element.x + 20, y: element.y + 20 };
  const screen = { x: (board.x - camera.x) * camera.zoom, y: (board.y - camera.y) * camera.zoom };
  const box = { left: 0, top: 0, width: 10, height: 10 };
  const mark = element.type === 'link' ? '.al-face' : on === 'words' ? '.wb-text-link' : '.wb-image-link';
  const anchor = Object.assign(new globalThis.Element(), { dataset: { wbLink: href ?? element.href }, isConnected: true, closest: () => null, matches: (selector) => selector === mark, getBoundingClientRect: () => box });
  const node = Object.assign(new globalThis.Element(), {
    closest: (selector) => (on === 'plain' ? null : selector === '[data-wb-link]' ? anchor : on === 'arrow' && selector === '[data-wb-opens]' ? node : null),
  });
  const keys = { shiftKey: false, altKey: false, metaKey: mod && isApplePlatform(), ctrlKey: mod && !isApplePlatform() };
  const sample = (type) => ({
    event: Object.assign(new Event(type), { pointerType, pointerId: 1, isPrimary: true, button: 0, ...keys, clientX: screen.x, clientY: screen.y }),
    screen, board, target: id, node,
  });
  selectPress(sample('pointerdown'))?.up?.(sample('pointerup'));
}
const selected = () => useSelection.getState().ids.join();
const later = (ms = 450) => new Promise((resolve) => setTimeout(resolve, ms));

test('点一下只是选中：小卡、大卡、指着本板一处的、网页的都一样；手指点、只读的板也一样', async (t) => {
  const w = await cards(t);
  for (const pointerType of ['mouse', 'touch']) {
    for (const [id, on] of [['big', 'plain'], ['md', 'face'], ['web', 'face'], ['here', 'face'], ['held', 'face']]) {
      const before = useCamera.getState().camera;
      click(w, id, { on, pointerType });
      await later();
      assert.deepEqual([selected(), w.opened, w.asked], [id, [], []], `${pointerType} ${id}`);
      assert.deepEqual(useCamera.getState().camera, before, `${pointerType} ${id}：画面没动`);
    }
  }
  w.allow(false);
  click(w, 'md');
  await later();
  assert.deepEqual([selected(), w.opened], ['md', []], '只读');
  assert.equal(w.popIds(), null, '只读的板没有选中条，走箭头、双击、回车、右键');
  click(w, 'pdf', { on: 'arrow' }); // 换一张：同一张上接着点会算成双击
  assert.deepEqual(w.opened, ['a.pdf'], '只读的板点箭头照样打开');
});

test('打开：点箭头、⌘ 点当场就开，手指点箭头也是；字里的链接照旧点一下就开，图片角上的箭头也是', async (t) => {
  const w = await cards(t);
  click(w, 'md', { on: 'arrow' });
  assert.deepEqual([selected(), w.opened], ['md', ['plan.md']], '点箭头');
  click(w, 'pdf', { on: 'arrow', pointerType: 'touch' });
  assert.deepEqual(w.opened, ['plan.md', 'a.pdf'], '手指点箭头');
  click(w, 'html', { mod: true });
  assert.deepEqual(w.opened, ['plan.md', 'a.pdf', 'small.html'], '⌘ 点');
  click(w, 'n', { on: 'words', href: 'words.md' });
  assert.equal(w.opened.length, 3, '字里的链接等一等，看是不是双击');
  await waitFor(() => w.opened.length === 4, '字里的链接开了');
  await later(600); // 两下隔过 500 毫秒不算双击
  click(w, 'n', { on: 'arrow', href: 'corner.md' });
  assert.deepEqual(w.opened.slice(3), ['words.md', 'corner.md']);
});

test('打不开的地址：点一下选中它，照旧弹出说明', async (t) => {
  const w = await cards(t);
  t.after(() => useLinkCard.setState({ card: null }));
  click(w, 'md');
  assert.equal(useLinkCard.getState().card, null, '打得开的不弹');
  click(w, 'odd');
  assert.deepEqual([selected(), useLinkCard.getState().card?.blocked], ['odd', 'unsupported']);
  await later();
  assert.deepEqual(w.opened, []);
});

test('双击：大卡先问 enterCard，它接了就不开，没接才开链接；小卡不问', async (t) => {
  const w = await cards(t);
  globalThis.__toolsPage.takes = ['big'];
  click(w, 'big', { on: 'plain' });
  click(w, 'big', { on: 'plain' });
  assert.deepEqual([w.asked, w.opened], [['big'], []]);
  click(w, 'bigpdf', { on: 'plain' });
  click(w, 'bigpdf', { on: 'plain' });
  assert.deepEqual([w.asked, w.opened], [['big', 'bigpdf'], ['odd.pdf']]);
  click(w, 'html');
  click(w, 'html');
  await later();
  assert.deepEqual([w.asked, w.opened], [['big', 'bigpdf'], ['odd.pdf', 'small.html']], '两下只开一次');
});

test('双击：看的人、锁着的大卡一样走这两步', async (t) => {
  const w = await cards(t, { canEdit: false });
  click(w, 'big', { on: 'plain' });
  click(w, 'big', { on: 'plain' });
  assert.deepEqual([w.asked, w.opened], [['big'], ['big.md']]);
});

test('手指（iPhone）：大卡轻点只选中，两下照双击；小卡一样', async (t) => {
  const w = await cards(t);
  const tap = (id, on = 'plain') => click(w, id, { on, pointerType: 'touch' });
  tap('big');
  await later(600); // 两下隔过 500 毫秒不算双击
  assert.deepEqual([selected(), w.opened, w.asked], ['big', [], []]);
  tap('big');
  await later(600);
  assert.deepEqual([w.opened, w.asked], [[], []], '隔久了的两下不算双击');
  tap('bigpdf');
  tap('bigpdf');
  assert.deepEqual([selected(), w.opened, w.asked], ['bigpdf', ['odd.pdf'], ['bigpdf']]);
  tap('md', 'face');
  await later(600);
  assert.deepEqual([selected(), w.opened], ['md', ['odd.pdf']], '小卡轻点也只选中');
  tap('md', 'face');
  tap('md', 'face');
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
  assert.deepEqual(found, { md: 'look-inside', html: 'look-inside', board: 'look-inside', pdf: '', web: '', big: 'shrink-card', bigpdf: 'shrink-card', here: '', odd: '', held: '', n: '' });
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
