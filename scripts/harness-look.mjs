// 白板的画面（harness.mjs 的一部分，两种跑法都做）：打开时从哪看起、多大，之后画面不自己动，助手在画面外加了东西有提示。
// 单独跑：HARNESS_ONLY=look node scripts/harness.mjs [--ios]。给了 HARNESS_SHOTS_DIR 才逐张截图。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const LOOK_CHECKS = ['look-open', 'look-still', 'look-remember'];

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

export async function lookChecks(h) {
  const { evaluate, view, until, sleep, cdp, page } = h;
  const sizes = h.IOS ? [[390, 760], [390, 380]] : [[320, 640], [1200, 760]];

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
  const zoomOf = (transform) => Number(/scale\(([\d.]+)\)/.exec(transform)?.[1]);
  const settled = async () => {
    for (let last = await camera(), same = 0; ;) {
      await sleep(60);
      const now = await camera();
      same = now === last ? same + 1 : 0;
      if (same >= 5) return now;
      last = now;
    }
  };
  const still = async (before, what) => {
    await sleep(400);
    const now = await settled();
    if (now !== before) throw new Error(`${what}，画面动了：${before} → ${now}`);
  };
  /** 打开 `path`（同一页里换，或 `reload` 重新载入），等首屏的幕布拿开。 */
  const opened = async (path) => {
    await until(`打开 ${path}`, () => evaluate(view(), `document.querySelector('#ca-shell .ca-path')?.textContent === ${JSON.stringify(path)} && window.__codaArtifacts.boot?.done && Boolean(document.querySelector('.wb-fbar')) && !document.querySelector('#root [data-wb-veil]')`), 15_000);
    return settled();
  };
  const go = async (path) => {
    const event = { codaView: 'event', name: 'context', value: { session: h.SESSION, args: { path } } };
    await cdp.send('Runtime.evaluate', { expression: `document.getElementById('view').contentWindow.postMessage(${JSON.stringify(event)}, '*')` }, page);
    return opened(path);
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
      const pill = () => evaluate(view(), "document.querySelector('[data-wb-follow-agent][data-heading]')?.innerText.trim() ?? null");
      const banner = () => evaluate(view(), "document.querySelector('[data-wb-follow-agent-banner]')?.innerText ?? ''");
      await add(box('near', 100, -200));
      await until('画出 near', async () => (await h.shownIds()).includes('near'));
      await still(before, '助手在看得见的地方加了一个');
      if (await pill()) throw new Error(`看得见的也提示了：${await pill()}`);
      await add(box('far1', 100, 6000));
      await add(box('far2', 400, 6000));
      await until('提示「新增 2 项」', async () => (await pill()) === '新增 2 项');
      await still(before, '助手在画面外加了两个');
      await shot(`提示-${h.IOS ? '手机' : '电脑'}`);
      // 人在画面外加的（别的设备上）不算助手的。
      await h.buffer.write(id, [{ op: 'set', path: 'elements/far3', data: { type: 'shape', kind: 'rounded', x: 900, y: 6000, w: 220, h: 110, color: 'pink', text: '人加的' } }], { actor: 'person', session: h.OTHER });
      await until('画出 far3', async () => (await h.shownIds()).includes('far3'));
      await still(before, '人在画面外加了一个');
      if ((await pill()) !== '新增 2 项') throw new Error(`人加的也算进去了：${await pill()}`);
      const wide = h.IOS ? [390, 500] : [760, 500];
      await size(wide);
      await still(before, '窗口变了');
      await ownSize();
      await still(before, '窗口变回来');
      await h.mouseClick(await h.center('[data-wb-follow-agent][data-heading] button'));
      const there = await settled();
      if (there === before) throw new Error('点了提示没有过去');
      if (zoomOf(there) < READABLE - 1e-6) throw new Error(`过去以后看不清：${there}`);
      if (!inside(await seen('far2'))) throw new Error(`过去以后没看到 far2：${JSON.stringify(await seen('far2'))}`);
      if ((await banner()).includes('跟随')) throw new Error(`说成了在跟随：${await banner()}`);
      // 窄的一次放不下两个：再点一下去看另一个。
      await sleep(2200);
      if (await pill()) {
        await h.mouseClick(await h.center('[data-wb-follow-agent][data-heading] button'));
        await settled();
      }
      await until('看过的不再提示', async () => (await pill()) === null);
      return `${before}；加 2 个后仍在原处并提示「新增 2 项」；点了到 ${there}`;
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
}
