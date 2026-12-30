// 白板的画面（harness.mjs 的一部分，两种跑法都做）：打开时从哪看起、多大，之后画面不自己动，助手在画面外加了东西有提示；看旧版本时画布换成那一版。
// 单独跑：HARNESS_ONLY=look node scripts/harness.mjs [--ios]。给了 HARNESS_SHOTS_DIR 才逐张截图。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { laterToday, reviewBar, reviewBarWrong, toolHands } from './board-hands.mjs';
import { encodeCommentAnchor } from '../plugin/lib/oa/board-core.mjs';

export const LOOK_CHECKS = ['look-open', 'look-still', 'look-remember', 'look-old', 'look-marks', 'look-bar', 'look-fit'];

/** 正文 16 号画成 11px 的缩放。 */
const READABLE = 11 / 16;
const SAMPLE = 'sample.board.json';
const box = (id, x, y, more = {}) => ({ type: 'shape', kind: 'rounded', id, x, y, w: 220, h: 110, color: 'blue', text: `正文 ${id}`, ...more });
const row = (count, dx, dy) => Array.from({ length: count }, (_, n) => box(`k${n + 1}`, 100 + n * dx, -400 + n * dy));

/** 各种样子的白板。fits：打开时整个装得下（没写的装不下，应从左上角摆起）；first：那时第一眼要看见的。 */
const BOARDS = {
  空白: { items: [], fits: true },
  一样: { items: [box('k1', 4000, 4000)], fits: true, whole: true, first: 'k1' },
  小: { items: [box('k1', 0, 0, { w: 120, h: 60 }), box('k2', 0, 90, { w: 120, h: 60 })], fits: true, first: 'k1' },
  极宽: { items: row(16, 300, 0), first: 'k1' },
  极高: { items: row(24, 0, 180), first: 'k1' },
  左上角是空的: { items: [box('k1', 3000, 0), box('k2', 0, 2000), box('k3', 3000, 4000)], first: 'k1', corner: 'k1' },
};

/** 页面里的一句：外框画出了底边或右下那颗、首屏的幕布拿开了，可以动手了。 */
export const READY = "(Boolean(document.querySelector('.ca-chrome :is(.cc-bar, .cc-plus):not([hidden]) button')) && !document.querySelector('#root [data-wb-veil]'))";

/** 截图、换大小、量画面、换白板。 */
export function boardPages(h) {
  const { evaluate, view, until, sleep, cdp, page } = h;

  const shot = async (name) => {
    const dir = process.env.HARNESS_SHOTS_DIR;
    if (!dir) return;
    await mkdir(dir, { recursive: true });
    await sleep(250);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, page);
    await writeFile(join(dir, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const size = async ([width, height]) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: h.IOS }, page);
    await until(`视图是 ${width}×${height}`, () => evaluate(view(), `innerWidth === ${width} && innerHeight === ${height}`));
  };
  const ownSize = async () => {
    if (h.IOS) return size([390, 844]);
    await cdp.send('Emulation.clearDeviceMetricsOverride', {}, page);
  };
  /** 视角：画白板那一层的位移和缩放。 */
  const camera = () => evaluate(view(), "[...document.querySelectorAll('#root .wb-surface *')].find((node) => node.style?.transform?.includes('scale'))?.style.transform ?? ''");
  const settled = async () => {
    for (let last = await camera(), same = 0; ;) {
      await sleep(60);
      const now = await camera();
      same = now === last ? same + 1 : 0;
      if (same >= 5) return now;
      last = now;
    }
  };
  /** 打开 `path`（同一页里换，或 `reload` 重新载入），等首屏的幕布拿开。 */
  const opened = async (path) => {
    await until(`打开 ${path}`, () => evaluate(view(), `document.querySelector('#ca-shell .ca-path')?.textContent === ${JSON.stringify(path)} && window.__codaArtifacts.boot?.done && ${READY}`), 15_000);
    return settled();
  };
  const go = async (path) => {
    h.hostArgs.set(h.SESSION, { path });
    const event = { codaView: 'event', name: 'context', value: { session: h.SESSION, args: { path } } };
    await cdp.send('Runtime.evaluate', { expression: `document.getElementById('view').contentWindow.postMessage(${JSON.stringify(event)}, '*')` }, page);
    return opened(path);
  };
  return { shot, size, ownSize, camera, settled, go };
}

export async function lookChecks(h) {
  const { evaluate, view, until, sleep, cdp } = h;
  const sizes = h.IOS ? [[390, 760], [390, 380]] : [[320, 640], [1200, 760]];
  const { shot, size, ownSize, settled, go } = boardPages(h);
  const ui = toolHands(h);
  const zoomOf = (transform) => Number(/scale\(([\d.]+)\)/.exec(transform)?.[1]);
  const still = async (before, what) => {
    await sleep(400);
    const now = await settled();
    if (now !== before) throw new Error(`${what}，画面动了：${before} → ${now}`);
  };
  /** 画布露在外面的那一片（避开上下的工具），和元素 `id` 在哪、正文画出来多大。 */
  const seen = (id) => evaluate(view(), `(() => {
    const surface = document.querySelector('#root .wb-surface').getBoundingClientRect(), node = document.querySelector('#root .wb-surface [data-wb-id="${id}"]');
    if (!node) return null;
    const { left, top, right, bottom } = node.getBoundingClientRect();
    return { left: left - surface.left, top: top - surface.top, right: right - surface.left, bottom: bottom - surface.top, width: surface.width, height: surface.height };
  })()`);
  const inside = (at) => at && at.left >= 0 && at.top >= 40 && at.right <= at.width && at.bottom <= at.height - 60;
  const board = (name) => `look-${name}.board.json`;

  await h.step('look-open', '打开白板：装得下就居中，装不下正文也不小于 11px、从左上角看起', async () => {
    const said = [];
    for (const [name, { items }] of Object.entries(BOARDS)) await writeFile(join(h.WORKSPACE, board(name)), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: name, items }, null, 2));
    // 示例另抄一份：原来那块前面的检查缩放过，会照人离开时的样子恢复。
    await writeFile(join(h.WORKSPACE, board('示例')), await readFile(new URL('../plugin/fixtures/sample.board.json', import.meta.url)));
    try {
      for (const now of sizes) {
        await size(now);
        for (const [name, { items, fits, whole, first, corner }] of Object.entries(BOARDS)) {
          const zoom = zoomOf(await go(board(name)));
          const at = `${now.join('×')} ${name}`;
          if (!(zoom >= READABLE - 1e-6 && zoom <= 1)) throw new Error(`${at}：缩放 ${zoom}`);
          if (whole && zoom !== 1) throw new Error(`${at}：放得下 100%，却缩到 ${zoom}`);
          if (first && !inside(await seen(first))) throw new Error(`${at}：第一眼看不到 ${first}：${JSON.stringify(await seen(first))}`);
          if (fits) for (const { id } of items) if (!inside(await seen(id))) throw new Error(`${at}：装得下却没露全 ${id}：${JSON.stringify(await seen(id))}`);
          if (!fits) {
            if (Math.abs(zoom - READABLE) > 1e-6) throw new Error(`${at}：装不下时缩放应是 ${READABLE}，是 ${zoom}`);
            const from = await seen(corner ?? 'k1');
            if (Math.abs(from.left - 32) > 2 || Math.abs(from.top - 72) > 2) throw new Error(`${at}：没有从左上角摆起：${JSON.stringify(from)}`);
          }
          await shot(`打开-${now.join('x')}-${name}`);
          said.push(`${at} ${Math.round(zoom * 100)}%`);
        }
        const zoom = zoomOf(await go(board('示例')));
        if (zoom < READABLE - 1e-6) throw new Error(`${now.join('×')} 示例白板：缩放 ${zoom}`);
        await shot(`打开-${now.join('x')}-示例`);
        said.push(`${now.join('×')} 示例 ${Math.round(zoom * 100)}%`);
      }
    } finally {
      await ownSize();
      await go(SAMPLE);
    }
    return said.join('；');
  });

  await h.step('look-still', '打开以后画面不自己动；助手在画面外加了东西，出现提示，点了才过去', async () => {
    const path = board('极宽');
    await writeFile(join(h.WORKSPACE, path), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '极宽', items: BOARDS['极宽'].items }, null, 2));
    try {
      const before = await go(path);
      const { id } = await h.buffer.open({ session: h.SESSION, path });
      const add = (element) => h.buffer.write(id, [{ op: 'set', path: `elements/${element.id}`, data: (({ id: _, ...data }) => data)(element) }], { actor: 'agent', session: h.SESSION });
      /** 底中一闪的那句；没在说是 null。 */
      const said = ui.hint;
      const quiet = () => until('那句话自己没了', async () => (await said()) === null, 4000);
      await add(box('near', 100, -200));
      await until('画出 near', async () => (await h.shownIds()).includes('near'));
      await still(before, '助手在看得见的地方加了一个');
      if (await said()) throw new Error(`看得见的也提示了：${await said()}`);
      await add(box('far1', 100, 6000));
      await add(box('far2', 400, 6000));
      await until('提示「助手加了 2 样」', async () => (await said()) === '助手加了 2 样 · 去看');
      await still(before, '助手在画面外加了两个');
      await shot(`提示-${h.IOS ? '手机' : '电脑'}`);
      await quiet();
      // 人在画面外加的（别的设备上）不算助手的。
      await h.buffer.write(id, [{ op: 'set', path: 'elements/far3', data: { type: 'shape', kind: 'rounded', x: 900, y: 6000, w: 220, h: 110, color: 'pink', text: '人加的' } }], { actor: 'person', session: h.OTHER });
      await until('画出 far3', async () => (await h.shownIds()).includes('far3'));
      await still(before, '人在画面外加了一个');
      if (await said()) throw new Error(`人加的也提示了：${await said()}`);
      const wide = h.IOS ? [390, 500] : [760, 500];
      await size(wide);
      await still(before, '窗口变了');
      await ownSize();
      await still(before, '窗口变回来');
      // 那句话两秒就没了：助手又加一样，再说一次，这回点它。
      await add(box('far4', 100, 6200));
      await until('提示「助手加了 3 样」', async () => (await said()) === '助手加了 3 样 · 去看');
      await ui.click('.ca-chrome .cc-hint button');
      const there = await settled();
      if (there === before) throw new Error('点了提示没有过去');
      if (zoomOf(there) < READABLE - 1e-6) throw new Error(`过去以后看不清：${there}`);
      // 一屏放不下全部时去最新的那一样：手机上只有 far4，Mac 上都在。
      for (const one of h.IOS ? ['far4'] : ['far2', 'far4']) if (!inside(await seen(one))) throw new Error(`过去以后没看到 ${one}：${JSON.stringify(await seen(one))}`);
      if ((await said())?.includes('跟随')) throw new Error(`说成了在跟随：${await said()}`);
      return `${before}；加 2 个后仍在原处并提示「助手加了 2 样 · 去看」，两秒后没了；又加一样再提示，点了到 ${there}`;
    } finally {
      await ownSize();
      await go(SAMPLE);
    }
  });

  await h.step('look-remember', '同一页里换走再回来：人挪过、缩过的照样在，没动过的按现在的大小重新摆', async () => {
    const [wide, tall] = [board('极宽'), board('极高')];
    for (const name of ['极宽', '极高']) await writeFile(join(h.WORKSPACE, board(name)), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: name, items: BOARDS[name].items }, null, 2)).catch(() => {});
    try {
      const untouched = await go(tall);
      await go(wide);
      await h.key('0', 'Digit0', 48, process.platform === 'darwin' ? 4 : 2);
      const all = await settled();
      if (!(zoomOf(all) < READABLE)) throw new Error(`「适合窗口」没有缩到看得全：${all}`);
      await sleep(400);
      if ((await go(tall)) !== untouched) throw new Error('没动过的那块换回来不在开头');
      const back = await go(wide);
      if (back !== all) throw new Error(`人缩过的没恢复：${all} → ${back}`);
      return `适合窗口后 ${all}，换走再回来仍是它；没动过的仍从头 ${untouched}`;
    } finally {
      await go(SAMPLE);
    }
  });

  await h.step('look-old', '看旧版本：画布换成那一版，位置和缩放不变，不能改；助手在改也不动；恢复一样、回到那一版', async () => {
    const path = board('旧版本');
    const kind = h.IOS ? '手机' : '电脑';
    const [k1, k2, k3] = [box('k1', 0, 0, { text: '原来的话' }), box('k2', 0, 160, { text: '后来删掉的' }), box('k3', 0, 320, { text: '一直没变' })];
    await writeFile(join(h.WORKSPACE, path), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '旧版本', items: [k1, k2, k3] }, null, 2));
    const text = (id) => evaluate(view(), `document.querySelector('#root .wb-surface [data-wb-id="${id}"]')?.textContent ?? null`);
    const marks = (mark) => evaluate(view(), `[...document.querySelectorAll('.wb-old-marks [data-wb-old-mark="${mark}"]')].map((node) => node.dataset.id).sort().join()`);
    const same = (what, now, want) => {
      if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}：应是 ${JSON.stringify(want)}，是 ${JSON.stringify(now)}`);
    };
    try {
      await go(path);
      const { id } = await h.buffer.open({ session: h.SESSION, path });
      const docs = async () => Object.fromEntries((await h.buffer.snapshot(id)).documents.filter((one) => one.path.startsWith('elements/')).map((one) => [one.path.slice('elements/'.length), one.data]));
      const agent = (...writes) => h.buffer.write(id, writes, { actor: 'agent', session: h.SESSION });
      const first = await docs();
      const { version: from } = await h.buffer.snapshot(id);
      await agent({ op: 'update', path: 'elements/k1', patch: { text: '助手改过', x: 60 } }, { op: 'delete', path: 'elements/k2' }, { op: 'set', path: 'elements/k4', data: (({ id: _, ...data }) => data)(box('k4', 0, 480, { text: '后来加的' })) });
      await until('画出助手改的', async () => (await text('k1')) === '助手改过' && (await text('k4')) !== null);
      // 换一个自己挑的位置和大小：看旧版本、回来都该照着它。
      await h.key('-', 'Minus', 189, process.platform === 'darwin' ? 4 : 2);
      const at = await settled();
      const head = async () => (await h.buffer.snapshot(id)).version;
      const listed = async (n) => until(`名字那一层列到版本 ${n}`, async () => (await ui.versions())[0]?.n === n);
      await listed(await head());
      await until('先前的提示没了', async () => (await ui.hint()) === null, 4000);

      // 正在往 k3 里打字：点了看旧版本，打的字先存进文件，再换。
      const k3 = await h.center('#root [data-wb-id="k3"]');
      await h.mouseClick(k3);
      await h.key('Enter', 'Enter', 13);
      await until('k3 在打字', () => evaluate(view(), "Boolean(document.querySelector('#root .wb-edit'))"));
      await cdp.send('Input.insertText', { text: '刚打的' }, h.viewInput());
      await ui.look(from);
      await until('画布换成那一版', async () => (await text('k1')) === '原来的话');
      await until('打的字存进了文件', async () => (await docs()).k3.text.includes('刚打的'));
      await agent({ op: 'update', path: 'elements/k3', patch: { text: first.k3.text } });
      same('那一版的画面', [await text('k1'), await text('k2'), await text('k4')], ['原来的话', '后来删掉的', null]);
      await still(at, '换成旧版本');
      if ((await ui.has('.ca-chrome [data-id="note"]')) || (await ui.has('.ca-chrome .cc-plus button')) || (await ui.popIds()) !== null || (await evaluate(view(), "Boolean(document.querySelector('.wb-sel-frame'))"))) throw new Error('底边工具或选中的还在');
      await until('有得比了', () => evaluate(view(), `document.querySelector('.ca-chrome .cc-bar [data-id="compare"]')?.disabled === false`));
      await ui.review('compare');
      await until('描出不一样的', async () => (await marks('changed')) === 'k1,k2' && (await marks('added')) === 'k4');
      await h.mouseClick(await h.center('#root [data-wb-id="k2"]'));
      await until('点中 k2', async () => (await marks('picked')) === 'k2');
      await shot(`看旧版本-${kind}`);

      // 按删除、撤销、双击、拖：文件一个字不变。iPhone 上手指拖是挪画面；Mac 上左键拖是框选（harness-picks.mjs 的 picks-old 走细的），按住右键拖才挪。
      const before = await head();
      await h.key('Delete', 'Delete', 46);
      await h.key('z', 'KeyZ', 90, process.platform === 'darwin' ? 4 : 2, ['undo']);
      const middle = await h.center('#root [data-wb-id="k3"]');
      await h.mouseClick(middle);
      await h.mouseClick(middle);
      const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }, h.viewInput());
      const pan = async (from, dy) => {
        if (!h.IOS) return h.mouseDrag(from, 0, dy, 4, 'right');
        await finger('touchStart', from.x, from.y);
        for (let n = 1; n <= 4; n += 1) await finger('touchMove', from.x, from.y + (dy * n) / 4);
        await finger('touchEnd');
      };
      if (!h.IOS) {
        await h.mouseDrag(middle, 0, 40, 4);
        same('左键拖了一下，画面', await settled(), at);
      }
      await pan(middle, 40);
      const moved = await settled();
      if (moved === at) throw new Error('拖了一下，画面没有平移');
      await pan({ x: middle.x, y: middle.y + 40 }, -40);
      same('拖回来', await settled(), at);
      if (h.IOS) {
        // 手指一拖四角就让开：点一下空处叫回来。
        await until('四角让开了', () => evaluate(view(), "Boolean(document.querySelector('.cc-away'))"));
        const empty = await evaluate(view(), `(() => { const r = document.getElementById('root').getBoundingClientRect(); for (let y = r.bottom - 160; y > r.top + 100; y -= 24) for (let x = r.right - 24; x > r.left + 20; x -= 24) { const at = document.elementFromPoint(x, y); if (at?.closest('#root') && !at.closest('[data-wb-id]')) return { x, y }; } return null; })()`);
        await Promise.all([finger('touchStart', empty.x, empty.y), finger('touchEnd')]);
        await until('四角回来了', () => evaluate(view(), "!document.querySelector('.cc-away')"));
      }
      await sleep(500);
      same('看着旧版本时按了删除、撤销，拖了 k3，文件的版本', await head(), before);

      await agent({ op: 'update', path: 'elements/k1', patch: { text: '又改了一次' } }, { op: 'update', path: 'elements/k3', patch: { color: 'pink' } });
      await agent({ op: 'set', path: 'elements/far', data: (({ id: _, ...data }) => data)(box('far', 0, 6000)) });
      await until('不一样的多了 k3', async () => (await marks('changed')) === 'k1,k2,k3');
      same('助手在改时的画面', [await text('k1'), await text('k2'), await text('k4')], ['原来的话', '后来删掉的', null]);
      await still(at, '看着旧版本时助手在改');
      await shot(`看旧版本-助手在改-${kind}`);
      if (await ui.hint()) throw new Error(`看着旧版本时就提示了：${await ui.hint()}`);
      // Esc 先放开点中的，再回到现在的；助手在画面外加的，这时才提示。
      await h.mouseClick(await h.center('#root [data-wb-id="k2"]'));
      await until('点中 k2', async () => (await marks('picked')) === 'k2');
      await h.key('Escape', 'Escape', 27);
      await until('放开了', async () => (await marks('picked')) === '');
      await h.key('Escape', 'Escape', 27);
      await until('回到现在的', async () => !(await ui.reviewing()));
      const news = await until('提示助手新加的', async () => { const one = await ui.hint(); return one?.startsWith('助手加了') && one; });
      await still(at, 'Esc 回到现在的');
      await listed(await head());
      await ui.look(from);
      await ui.review('compare');
      await until('又看那一版', async () => (await marks('changed')) === 'k1,k2,k3');

      await listed(await head());
      await h.mouseClick(await h.center('#root [data-wb-id="k2"]'));
      await until('点中 k2', async () => (await marks('picked')) === 'k2');
      if ((await ui.popIds()) !== 'restore-part') throw new Error(`贴着点中的那一条应只有「恢复这一样」：${await ui.popIds()}`);
      await shot(`点中一样-${kind}`);
      await ui.pop('restore-part');
      await until('文件里有了 k2', async () => 'k2' in (await docs()));
      const now = await docs();
      same('只恢复了 k2', [now.k2, now.k1.text, now.k3.color, 'k4' in now], [first.k2, '又改了一次', 'pink', true]);
      await until('k2 不再标成不一样', async () => (await marks('changed')) === 'k1,k3');
      await shot(`恢复一样-${kind}`);

      await listed(await head());
      await ui.review('restore');
      await until('回到现在的', async () => !(await ui.reviewing()));
      same('整版恢复之后的文件', await docs(), first);
      await until('画布是现在的', async () => (await text('k1')) === '原来的话' && (await text('k4')) === null);
      await still(at, '回到现在的');
      return `版本 ${from}：k1、k2 是原来的，k4 不在；视角一直是 ${at}；画面外新加的回来才提示「${news}」；只恢复 k2 别处没动，整版恢复后文件和那一版一样`;
    } finally {
      await go(SAMPLE);
    }
  });

  const fresh = async (name, items) => {
    const path = board(name);
    await writeFile(join(h.WORKSPACE, path), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: name, items }, null, 2));
    return path;
  };
  const wheel = (x, y, deltaX, deltaY, modifiers = 0) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY, modifiers }, h.viewInput());

  await h.step('look-marks', '批注标记、面板标记先挑不压字的位置；挪、缩的时候位置不来回跳', async () => {
    // 两两挨着：a、c 右上角右下方就是旁边那张开头的字。e 四周没有别的。
    const note = (id, x, y) => ({ type: 'note', id, x, y, w: 260, h: 170, color: 'yellow', text: `旧版客户端不认新字段 ${id}，迁移脚本在大账号上超时，冲突提示还没做完` });
    const items = [{ type: 'text', id: 'head', x: 0, y: 0, size: 'heading', color: 'ink', text: '标记' }, note('a', 0, 170), note('b', 276, 170), note('c', 0, 430), note('d', 276, 430), note('e', 0, 690)];
    const kind = h.IOS ? '手机' : '电脑';
    const said = [];
    /** 每个标记：压着哪些字，在它说的那一样右上角的上面还是下面。 */
    const marks = (of) => evaluate(view(), `(() => {
      const words = [];
      for (const node of document.querySelectorAll('#root .wb-surface [data-wb-id]')) {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let text; (text = walker.nextNode());) {
          if (!text.data.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(text);
          for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) words.push({ r, id: node.dataset.wbId });
        }
      }
      return Object.entries(${JSON.stringify(of)}).map(([id, at]) => {
        const pin = ${h.DEEP}('[data-comment-pin="' + at + '"]')[0], on = document.querySelector('#root .wb-surface [data-wb-id="' + id + '"]').getBoundingClientRect();
        if (!pin) return { id };
        const p = pin.getBoundingClientRect();
        return { id, side: p.top + p.height / 2 < on.top ? '上' : '下', off: Math.round(Math.hypot(p.left < on.right - p.width / 2 ? p.right - on.right : p.left - on.right, p.top < on.top ? p.bottom - on.top : p.top - on.top)),
          hit: [...new Set(words.filter(({ r }) => r.left < p.right - 1 && r.right > p.left + 1 && r.top < p.bottom - 1 && r.bottom > p.top + 1).map((w) => w.id))].join(''), at: [Math.round(p.left), Math.round(p.top)] };
      });
    })()`);
    /** 一块新白板，连同 a、e 上的批注和 c 上的面板标记。 */
    const make = async (name) => {
      const path = await fresh(name, items);
      await go(path);
      const { id } = await h.buffer.open({ session: h.SESSION, path });
      const threads = {};
      const anchor = (on) => ({ anchor: encodeCommentAnchor({ kind: 'item', id: on, fx: 1, fy: 0 }), label: on, location: { ids: [on] } });
      for (const on of ['a', 'e']) threads[on] = (await h.comments.create(id, { ...anchor(on), text: `说说 ${on}`, session: h.SESSION })).id;
      const gap = { id: 'gap', kind: 'slider', label: '往下', min: 0, max: 40, step: 10, value: 0 };
      threads.c = (await h.tool('propose', { file: path, at: 'c', say: '往下挪一点。', title: '间距', controls: [gap], compute: '(inputs) => [{ op: "update", path: "elements/e", patch: { y: 690 + inputs.gap } }]' })).thread;
      await until('三个标记都画出来', () => evaluate(view(), `${h.DEEP}('[data-comment-pin]').length === 3`));
      return { id, threads };
    };
    try {
      // 每个尺寸一块新的：同一块会照上一个尺寸里缩放过的样子恢复。
      for (const now of h.IOS ? [[390, 844]] : [[760, 900], [760, 760]]) {
        await size(now);
        const { id, threads } = await make(`标记-${now.join('x')}`);
        const check = async (what) => {
          await settled();
          await sleep(150);
          const seen = await marks(threads);
          const of = Object.fromEntries(seen.map((one) => [one.id, one]));
          const bad = seen.filter((one) => one.side === undefined || one.hit !== '' || one.off > 8);
          if (bad.length || of.a.side !== '上' || of.c.side !== '上' || of.e.side !== '下') throw new Error(`${now.join('×')} ${what}：a、c 的标记该在右上角上面，e 的在下面，都不压字：${JSON.stringify(seen)}`);
          return seen.map((one) => `${one.id}${one.side}`).join(' ');
        };
        await settled();
        await sleep(150);
        await shot(`标记-${now.join('x')}-${kind}`);
        said.push(`${now.join('×')} 打开 ${await check('打开')}`);
        if (!(await evaluate(view(), `Boolean(${h.DEEP}('[data-comment-pin="${threads.c}"] [data-tune-fresh]').length)`))) throw new Error('c 上的不是面板标记');
        // 挪画面：来回几下，各在各的一边。
        const at = await h.center('#root [data-wb-id="b"]');
        for (const [dx, dy] of [[30, 0], [0, 40], [-30, 0], [0, -40]]) {
          await wheel(at.x, at.y, dx, dy);
          await check(`挪 ${dx},${dy}`);
        }
        // 放大到挨着的字让开了（右下方也空了）：标记仍在上面，不跳回去。
        const corner = () => evaluate(view(), `(() => { const r = document.querySelector('#root .wb-surface [data-wb-id="a"]').getBoundingClientRect(); return { x: r.right, y: r.top }; })()`);
        const before = zoomOf(await settled());
        for (let n = 0; n < 12 && zoomOf(await settled()) < 1.25; n += 1) {
          const { x, y } = await corner();
          await wheel(x, y, 0, -40, 2);
        }
        const near = zoomOf(await settled());
        if (near < 1.25) throw new Error(`没放大到 1.25：${before} → ${near}`);
        await sleep(150);
        const big = Object.fromEntries((await marks(threads)).map((one) => [one.id, one]));
        if (big.a.side !== '上' || big.a.hit !== '') throw new Error(`${now.join('×')} 放大到 ${near}：a 的标记该还在上面：${JSON.stringify(big.a)}`);
        said.push(`放大到 ${Math.round(near * 100)}% a 仍在上`);
      }
      // 拖面板的滑杆时标记让开；这时 b 的字挪到了 a 的标记那里，收掉面板后 a 的要换地方。
      const { id, threads } = await make('标记-让开');
      const one = async () => (await marks({ a: threads.a }))[0];
      const shown = (yes) => evaluate(view(), `(getComputedStyle(${h.DEEP}('[data-comment-pin="${threads.a}"]')[0]).visibility === 'visible') === ${yes}`);
      await settled();
      await sleep(150);
      const was = await one();
      await h.mouseClick(await h.deepCenter(`[data-comment-pin="${threads.c}"]`));
      await until('面板上有滑杆', () => evaluate(view(), `${h.DEEP}('[data-tune-panel] [role="slider"]').length === 1`));
      await evaluate(view(), `${h.DEEP}('[data-tune-panel] [role="slider"]')[0].focus()`);
      await h.key('ArrowRight', 'ArrowRight', 39);
      await until('标记让开', () => shown(false));
      await h.buffer.write(id, [{ op: 'update', path: 'elements/b', patch: { x: 262, y: 100 } }], { actor: 'person', session: h.SESSION });
      await until('画出挪过的 b', () => evaluate(view(), `document.querySelector('#root .wb-surface [data-wb-id="b"]').getBoundingClientRect().top < document.querySelector('#root .wb-surface [data-wb-id="a"]').getBoundingClientRect().top`));
      await h.clickDeep('[data-tune-panel] button', '还原');
      await until('标记回来', () => shown(true));
      await h.clickDeep('.ca-chrome [data-block="tune"] [data-id="close-block"]');
      await settled();
      await sleep(150);
      const moved = await one();
      if (was.side !== '上' || moved.side !== '下' || moved.hit !== '') throw new Error(`面板收掉后 a 的标记该从角的上面换到下面、不压字：之前 ${JSON.stringify(was)}，之后 ${JSON.stringify(moved)}`);
      said.push('面板让开时字挪过来，a 换到下');
      return said.join('；');
    } finally {
      await ownSize();
      await go(SAMPLE);
    }
  });

  await h.step('look-bar', '看旧版本那一条：隔天、跨年的时间叠两行，两颗按钮不用滑就露全', async () => {
    const path = await fresh('隔天', [box('k1', 0, 0, { text: '原来的话' })]);
    const said = [], bad = [];
    try {
      await go(path);
      const { id } = await h.buffer.open({ session: h.SESSION, path });
      const { version: from } = await h.buffer.snapshot(id);
      await h.buffer.write(id, [{ op: 'update', path: 'elements/k1', patch: { text: '助手改过' } }], { actor: 'agent', session: h.SESSION });
      await until('画出助手改的', () => evaluate(view(), `document.querySelector('#root .wb-surface [data-wb-id="k1"]')?.textContent === '助手改过'`));
      const { version: head } = await h.buffer.snapshot(id);
      await until(`名字那一层列到版本 ${head}`, async () => (await ui.versions())[0]?.n === head);
      for (const now of h.IOS ? [[390, 844]] : [[320, 640], [1200, 760]]) {
        await size(now);
        // 「读不出来」只在头一个尺寸、头一回看这一版时做得出来（读到过就记住了），放最前。
        const cases = [...(said.length ? [] : [['跨年读不出来', 400, true]]), ['当天', 0], ['隔天', 1], ['跨年', 400]];
        for (const [what, days, lost] of cases) {
          await evaluate(view(), laterToday(days));
          h.net.versionFail = Boolean(lost);
          await ui.look(from);
          await sleep(200);
          const seen = await evaluate(view(), reviewBar(h.IOS));
          const where = `${now.join('×')} ${what}`;
          // 宽的 Mac 上一行放得下，不用叠。
          if (reviewBarWrong(seen, days) || seen.when.includes('读不出来') !== Boolean(lost) || (now[0] === 1200 && seen.lines !== 1)) bad.push(`${where} ${JSON.stringify(seen)}`);
          said.push(`${where}「${seen.when.replace(/\n/g, ' / ')}」${seen.lines} 行`);
          await shot(`旧版本条-${now.join('x')}-${what}`);
          await ui.review('leave');
          await until('回到现在的', async () => !(await ui.reviewing()));
        }
      }
      if (bad.length) throw new Error(bad.join('；'));
      return said.join('；');
    } finally {
      h.net.versionFail = false;
      await evaluate(view(), laterToday(0));
      await ui.back().catch(() => {});
      await ownSize();
      await go(SAMPLE);
    }
  });

  await h.step('look-fit', '打开时只差一点就露得全：缩一点，不让底边那一条盖着；差得多的照旧保持看得清', async () => {
    const said = [];
    const kind = h.IOS ? '手机' : '电脑';
    /** 没被盖住的那一块：左上右上两块以下，底边那一条（手机是 ＋）以上。 */
    const clear = () => evaluate(view(), `(() => {
      const surface = document.querySelector('#root .wb-surface').getBoundingClientRect(), rect = (selector) => [...document.querySelectorAll(selector)].find((node) => node.getClientRects().length)?.getBoundingClientRect();
      return { top: Math.max(rect('.ca-chrome .cc-tl')?.bottom ?? 0, rect('.ca-chrome .cc-tr')?.bottom ?? 0) - surface.top, bottom: rect('.ca-chrome :is(.cc-bar, .cc-plus)').top - surface.top };
    })()`);
    try {
      for (const now of h.IOS ? [[390, 760]] : [[760, 640], [320, 640]]) {
        await size(now);
        await go(SAMPLE);
        const room = await clear(), tall = room.bottom - room.top;
        // 一列：按看得清的大小摆，最后一张正好伸到底边那一条底下。
        const column = (name, height) => fresh(name, [box('top', 0, 0, { w: 200, h: 100 }), box('end', 0, Math.round(height) - 100, { w: 200, h: 100 })]);
        const where = `${now.join('×')}`;
        const near = await column(`差一点-${now[0]}`, (tall + 10) / READABLE);
        const zoom = zoomOf(await go(near));
        const [top, bottom] = [await seen('top'), await seen('end')];
        await shot(`全露出来-${now.join('x')}-${kind}`);
        if (!(zoom < READABLE - 0.005 && zoom >= READABLE * 0.85 - 1e-6)) throw new Error(`${where} 差一点的：缩放应略小于 ${READABLE}，是 ${zoom}`);
        if (top.top < room.top - 0.5 || bottom.bottom > room.bottom + 0.5) throw new Error(`${where} 差一点的：没有全露在没盖住的地方 ${JSON.stringify(room)}：顶 ${Math.round(top.top)}，底 ${Math.round(bottom.bottom)}`);
        // 人缩过的不动。
        await h.key('-', 'Minus', 189, process.platform === 'darwin' ? 4 : 2);
        const mine = await settled();
        await sleep(400);
        await go(SAMPLE);
        if ((await go(near)) !== mine) throw new Error(`${where}：人缩过的视角换回来变了`);
        const far = await column(`差得多-${now[0]}`, (tall * 1.5) / READABLE);
        const kept = zoomOf(await go(far));
        if (Math.abs(kept - READABLE) > 1e-6) throw new Error(`${where} 差得多的：应保持 ${READABLE}，是 ${kept}`);
        said.push(`${where} 差一点的缩到 ${Math.round(zoom * 1000) / 10}%、全露出来，人缩过的照旧；差得多的仍是 ${Math.round(kept * 1000) / 10}%`);
      }
      return said.join('；');
    } finally {
      await ownSize();
      await go(SAMPLE);
    }
  });
}
