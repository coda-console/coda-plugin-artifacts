// 白板上原来「看着能用、其实坏着」的几处（harness.mjs 的一部分，两种跑法都做）：网页链接经宿主打开、「复制链接」只拷
// #element=<编号>、视频收不进来、表情贴纸不取外网的图。
// 单独跑：HARNESS_ONLY=fix node scripts/harness.mjs [--ios]。给了 HARNESS_SHOTS_DIR 才逐张截图。
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';

export const FIXES_CHECKS = ['fix-link', 'fix-link-kinds', 'fix-card-pick', 'fix-copy', 'fix-video'];

const BOARD = 'fixes.board.json';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGNoOPD/PzJmIF0AANZ+M+E/zPHJAAAAAElFTkSuQmCC';
const URLS = { card: 'https://example.com/card', words: 'https://example.com/words', picture: 'https://example.com/picture' };
const note = (id, x, y, text) => ({ type: 'note', id, x, y, w: 180, h: 100, color: 'yellow', tilt: 0, text });
const ITEMS = [
  { type: 'link', id: 'L1', x: 0, y: 0, href: URLS.card, title: '网页卡', kind: 'web' },
  { type: 'link', id: 'L2', x: 0, y: 100, href: '#element=far', title: '去那张' },
  { type: 'image', id: 'I1', x: 0, y: 220, w: 200, h: 140, src: PNG, href: URLS.picture },
  note('N1', 360, 0, `看[这里](${URLS.words})`),
  { type: 'image', id: 'V1', x: 360, y: 130, w: 240, h: 136, src: PNG, video: `/_blob/${'a'.repeat(32)}` },
  { type: 'sticker', id: 'S1', x: 360, y: 300, w: 64, h: 64, glyph: '🎉' },
  note('far', 680, 420, '那张'),
  note('N2', 680, 0, '去那边'),
  { type: 'image', id: 'I2', x: 680, y: 140, w: 140, h: 100, src: PNG },
];
const MOD = process.platform === 'darwin' ? 4 : 2;

const must = (ok, what, seen) => {
  if (!ok) throw new Error(`${what}${seen === undefined ? '' : `：${JSON.stringify(seen)}`}`);
};

export async function fixesChecks(h) {
  const { until, sleep, cdp, IOS, bridgeOpens, bridgeCopies } = h;
  const { shot, size, ownSize, camera, settled, go } = boardPages(h);
  const ui = toolHands(h);
  const { ev } = ui;
  const own = IOS ? [390, 760] : [1200, 760];
  const kind = IOS ? '手机' : '电脑';
  const node = (id) => `#root .wb-surface [data-wb-id="${id}"]`;
  const input = () => h.viewInput();
  const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }, input());
  const mouse = (type, x, y, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, ...more }, input());
  const move = (x, y) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, input());
  /** 点一下（手机：手指点）。`modifiers`：带着键点。按下、抬起连着发：等按下的回执再抬，机器忙时过了 450 毫秒就成了长按。 */
  const tap = async ({ x, y }, modifiers = 0) => {
    if (IOS) return void (await Promise.all([finger('touchStart', x, y), finger('touchEnd')]));
    await move(x, y);
    await mouse('mousePressed', x, y, { modifiers });
    await mouse('mouseReleased', x, y, { modifiers });
  };
  /** 右键（手机上长按）。 */
  const right = async ({ x, y }) => {
    if (IOS) {
      await finger('touchStart', x, y);
      await sleep(700);
      await finger('touchEnd');
    } else {
      await mouse('mousePressed', x, y, { button: 'right', buttons: 2 });
      await mouse('mouseReleased', x, y, { button: 'right' });
    }
    await until('右键菜单开了', () => ui.has(ui.layer('menu')));
  };
  const file = async () => (await h.buffer.open({ session: h.SESSION, path: BOARD })).id;
  const docs = async () => Object.fromEntries((await h.buffer.snapshot(await file())).documents.filter((one) => one.path.startsWith('elements/')).map((one) => [one.path.slice('elements/'.length), one.data]));
  let written = false;
  const fresh = async () => {
    await size(own);
    if (!written) {
      await writeFile(join(h.WORKSPACE, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '修好的几处', items: ITEMS }, null, 2));
      written = true;
    }
    await go(BOARD);
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await ev(`document.querySelector('#ca-notice [data-action="dismiss"]')?.click()`);
    await h.key('0', 'Digit0', 48, MOD);
    await settled();
  };
  const step = (id, label, run) => h.step(id, label, async () => {
    try {
      await fresh();
      return await run();
    } catch (error) {
      await shot(`没过-${id}-${kind}`);
      throw error;
    } finally {
      if (IOS) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 }, input()).catch(() => {});
      await ev('window.__open && (window.coda = window.__open)');
      await ui.noLayer().catch(() => {});
      for (let i = 0; i < 3; i += 1) await ui.escape().catch(() => {});
      await ownSize();
    }
  });
  /** `selector` 里离左上角 (fx, fy) 那么远（按它的宽高比）的一点（整页坐标，停稳了的）。 */
  const spot = async (selector, fx = 0.5, fy = 0.5) => {
    const [x, y, width, height] = await h.settledRect(`document.querySelector(${JSON.stringify(selector)})`);
    return { x: x + width * fx, y: y + height * fy };
  };
  /** 做 `act`，之后宿主恰好多收到一次打开 `url`。同一个地址 0.7 秒内只开一次，先等过去。 */
  const opens = async (what, url, act) => {
    await sleep(800);
    const before = bridgeOpens.length;
    await act();
    await until(`${what}：宿主收到打开`, async () => bridgeOpens.length > before, 4000);
    await sleep(500);
    must(bridgeOpens.length === before + 1 && bridgeOpens.at(-1) === url, `${what}：打开的不对`, bridgeOpens.slice(before));
    await ui.noLayer();
    await ui.escape();
  };
  const titleSays = (text) => ev(`document.body.innerText.includes(${JSON.stringify(text)})`);

  await step('fix-link', '网页链接：链接卡、字里的链接、图片上的链接、条上和右键里的打开，都交给宿主；指到本板元素的在板内跳；打不开时说明', async () => {
    const said = [];
    const card = `${node('L1')} .al-face`;
    const words = `${node('N1')} a.wb-text-link`;
    const corner = `${node('I1')} .wb-image-go`;
    await shot(`链接-平时-${kind}`);
    await opens('点链接卡右边的箭头', URLS.card, async () => tap(await spot(`${node('L1')} .al-go`)));
    await opens('点字里的链接', URLS.words, async () => tap(await spot(words)));
    await opens('点图片角上的链接', URLS.picture, async () => tap(await spot(corner)));
    said.push('点（链接卡点的是箭头）');
    if (!IOS) {
      await opens('⌘ 点字里的链接', URLS.words, async () => tap(await spot(words), MOD));
      await opens('⌘ 点链接卡', URLS.card, async () => tap(await spot(card, 0.4), MOD));
      await opens('停在链接上出来的卡里点「打开链接」', URLS.words, async () => {
        const at = await spot(words);
        await move(at.x, at.y);
        await until('链接卡片出来了', () => ui.has('[data-wb-link-card] [aria-label="打开链接"]'));
        await shot(`链接-停上去-${kind}`);
        await ui.click('[data-wb-link-card] [aria-label="打开链接"]');
      });
      said.push('⌘ 点、停上去的卡片');
    }
    await opens('右键里的打开（链接卡）', URLS.card, async () => {
      await right(await spot(card, 0.4));
      await shot(`链接-右键-${kind}`);
      await ui.menu('open-0');
    });
    await opens('右键里的打开（字里的链接）', URLS.words, async () => {
      await right(await spot(node('N1'), 0.85, 0.85));
      await ui.menu('open-0');
    });
    await opens('贴着选中那一条上的打开', URLS.picture, async () => {
      await tap(await spot(node('I1'), 0.3, 0.3));
      await until('条出来了', async () => (await ui.popIds()) !== null);
      await ui.open('more', '.cc-pop');
      await ui.click(`${ui.layer('more')} [data-id="open-0"]`);
    });
    said.push('右键、更多');
    // 指到本板元素：视角过去，不交给宿主。
    await h.key('0', 'Digit0', 48, MOD);
    const from = await settled();
    const count = bridgeOpens.length;
    await sleep(800);
    await tap(await spot(`${node('L2')} .al-go`));
    await until('视角到那张上了', async () => (await camera()) !== from, 4000);
    must(bridgeOpens.length === count, '板内链接不该交给宿主', bridgeOpens.slice(count));
    // 打不开：宿主拒绝时说它给的原因。
    await h.key('0', 'Digit0', 48, MOD);
    await settled();
    await sleep(800);
    await ev(`(() => { window.__open ??= window.coda; window.coda = { ...window.__open, open: () => Promise.reject(new Error('系统没有接这个地址')) }; })()`);
    await tap(await spot(`${node('L1')} .al-go`));
    await until('说打不开', async () => (await titleSays('打不开这个链接')) && titleSays('系统没有接这个地址'), 4000);
    await shot(`链接-打不开-${kind}`);
    return `${said.join('、')}都交给了宿主；板内链接跳过去；打不开时有提示`;
  });

  const KINDS = 'kinds.board.json';
  const THREAD = 'coda://threads/00000000-0000-4000-8000-000000000001';
  await step('fix-link-kinds', '各类链接：Coda 地址交给客户端、邮箱复制、文件在本页换过去或交给打开方式，能退回；走出工作目录的说打不开', async () => {
    const link = (id, y, href, title) => ({ type: 'link', id, x: 0, y, href, title });
    const board = (items) => JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '各类链接', items });
    await writeFile(join(h.WORKSPACE, KINDS), board([
      link('K1', 0, THREAD, '那个会话'), link('K2', 100, 'mailto:someone@example.com', '邮箱'), link('K3', 200, 'docs/plan.md#结论', '计划'),
      link('K4', 300, 'docs/x.pdf#L3', '别的文件'), note('N1', 360, 0, '[看计划](docs/plan.md)'), note('N2', 360, 140, '[外面](../x.md)'),
      link('K5', 400, 'other.board.json#element=far', '另一块板'),
    ]));
    await mkdir(join(h.WORKSPACE, 'docs'), { recursive: true });
    await writeFile(join(h.WORKSPACE, 'docs', 'plan.md'), `# 计划\n\n${'铺开的一段。\n\n'.repeat(30)}## 结论\n\n甲\n\n${'铺开的一段。\n\n'.repeat(30)}`);
    await writeFile(join(h.WORKSPACE, 'docs', 'x.pdf'), 'x');
    await writeFile(join(h.WORKSPACE, 'other.board.json'), board([note('near', 0, 0, '这张'), note('far', 2400, 1600, '远处那张')]));
    const nowAt = (path) => until(`换到 ${path}`, async () => (await ev(`document.querySelector('.ca-path').textContent`)) === path, 20_000);
    const boardUp = () => until('白板画出来', () => ev(`document.querySelectorAll('#root [data-wb-id]').length > 0 && !document.querySelector('#root [data-wb-veil]')`), 20_000);
    const home = async () => { await go(KINDS); await nowAt(KINDS); await boardUp(); await h.key('0', 'Digit0', 48, MOD); await settled(); };
    await home();
    const card = (id) => `${node(id)} .al-face`;
    const arrow = (id) => spot(`${node(id)} .al-go`);
    await opens('点会话卡的箭头', THREAD, async () => tap(await arrow('K1')));
    const pdf = `${pathToFileURL(await realpath(join(h.WORKSPACE, 'docs', 'x.pdf'))).href}#L3`;
    await opens('点别的文件卡的箭头', pdf, async () => tap(await arrow('K4')));
    const copies = bridgeCopies.length;
    const count = bridgeOpens.length;
    await sleep(800);
    await tap(await arrow('K2'));
    await until('复制了邮箱', async () => bridgeCopies.length > copies && titleSays('已复制邮箱'), 4000);
    must(bridgeCopies.at(-1) === 'someone@example.com' && bridgeOpens.length === count, '邮箱只复制', [bridgeCopies.at(-1), bridgeOpens.slice(count)]);
    // 走出工作目录的：不交给宿主，出来的卡写着打不开。
    await sleep(800);
    await tap(await spot(`${node('N2')} a`));
    await sleep(900);
    must(bridgeOpens.length === count && (await ev(`document.querySelector('.ca-path').textContent`)) === KINDS, '走出工作目录的不该打开', bridgeOpens.slice(count));
    for (let i = 0; i < 2; i += 1) await ui.escape();
    if (!IOS) {
      for (const [id, words, name] of [['K3', 'docs/plan.md#结论', '链接-停上去-文件'], ['K1', 'Coda 会话', '链接-停上去-会话']]) {
        await move(5, 400);
        await sleep(600);
        const at = await spot(card(id), 0.4);
        await move(at.x, at.y);
        await until(`停上去写着 ${words}`, () => ev(`(document.querySelector('.wb-surface') && ${h.DEEP}('[data-wb-link-card]').some((one) => one.textContent.includes(${JSON.stringify(words)})))`), 4000);
        await sleep(300);
        await shot(name);
      }
      await move(5, 400);
      await sleep(600);
    }
    // 换过去、退回来。
    const goBack = async () => {
      if (IOS) await cdp.send('Runtime.evaluate', { expression: `document.getElementById('view').contentWindow.postMessage({ codaView: 'event', name: 'back', value: { steps: 1 } }, '*')` }, h.page);
      else await ui.click('.ca-chrome [data-action="back"]');
    };
    const camera0 = await camera();
    await sleep(800);
    await tap(await arrow('K3'));
    await nowAt('docs/plan.md');
    await until('滚到结论', () => ev(`(() => { const box = document.querySelector('.md-preview:not([hidden])'); const one = box && [...box.querySelectorAll('h2')][0]; if (!one) return false; const y = one.getBoundingClientRect().top - box.getBoundingClientRect().top; return y > -4 && y < 140; })()`), 10_000);
    await shot('链接-换过去');
    await goBack();
    await nowAt(KINDS);
    await boardUp();
    await settled();
    must((await camera()) === camera0, '退回来停在离开时那一处', [camera0, await camera()]);
    await sleep(800);
    await tap(await spot(`${node('N1')} a.wb-text-link`));
    await nowAt('docs/plan.md');
    await goBack();
    await nowAt(KINDS);
    await boardUp();
    await h.key('0', 'Digit0', 48, MOD);
    await settled();
    // 别的板上的一个元素：换过去以后视角到它上面。
    await sleep(800);
    await tap(await arrow('K5'));
    await nowAt('other.board.json');
    await boardUp();
    await until('远处那张在画面中间', () => ev(`(() => { const one = document.querySelector('#root [data-wb-id="far"]'); if (!one) return false; const box = one.getBoundingClientRect(); const x = box.left + box.width / 2, y = box.top + box.height / 2; return x > 0 && x < innerWidth && y > 0 && y < innerHeight; })()`), 6000);
    await goBack();
    await nowAt(KINDS);
    return '会话地址、pdf 交给宿主，邮箱只复制，走出工作目录的打不开；计划、另一块板换过去再退回，停在原处';
  });

  const PICKS = 'picks.board.json';
  await step('fix-card-pick', '点一下链接卡只是选中它（网页、本板一处、文件），等过了双击也不打开；箭头、双击、选中条、回车打开；手指形状只在箭头上', async () => {
    const link = (id, y, href, title) => ({ type: 'link', id, x: 0, y, href, title });
    const kinds = { P1: '网页卡', P2: '指着本板一处的卡', P3: '文件卡', P4: '交给别处开的文件卡' };
    await mkdir(join(h.WORKSPACE, 'docs'), { recursive: true });
    await writeFile(join(h.WORKSPACE, 'docs', 'pick.md'), '# 点开的\n\n一段。\n');
    await writeFile(join(h.WORKSPACE, 'docs', 'pick.pdf'), 'x');
    await writeFile(join(h.WORKSPACE, PICKS), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '点一下链接卡', items: [
      link('P1', 0, 'https://example.com/pick', kinds.P1), link('P2', 100, '#element=there', kinds.P2), link('P3', 200, 'docs/pick.md', kinds.P3), link('P4', 300, 'docs/pick.pdf', kinds.P4),
      note('there', 80, 420, '那张'),
    ] }));
    const path = () => ev(`document.querySelector('.ca-path').textContent`);
    const up = async (name) => {
      await until(`换到 ${name}`, async () => (await path()) === name, 20_000);
      await until('白板画出来', () => ev(`document.querySelectorAll('#root [data-wb-id]').length > 0 && !document.querySelector('#root [data-wb-veil]')`), 20_000);
      await h.key('0', 'Digit0', 48, MOD);
      return settled();
    };
    await go(PICKS);
    const from = await up(PICKS);
    const face = (id) => spot(`${node(id)} .al-face`, 0.4);
    /** 选中框正好圈着这张卡。 */
    const picked = (id) => ev(`(() => {
      const frames = ${h.DEEP}('.wb-sel-frame'), card = document.querySelector('${node(id)}').getBoundingClientRect();
      if (frames.length !== 1) return false;
      const box = frames[0].getBoundingClientRect();
      return ['left', 'top', 'right', 'bottom'].every((side) => Math.abs(box[side] - card[side]) < 8);
    })()`);
    for (const [id, name] of Object.entries(kinds)) {
      const count = bridgeOpens.length;
      await tap(await face(id));
      await sleep(900); // 等双击是 250 毫秒，留够
      must(bridgeOpens.length === count, `点一下${name}不该打开`, bridgeOpens.slice(count));
      must((await path()) === PICKS && (await camera()) === from, `点一下${name}，画面不该动`, [await path(), from, await camera()]);
      must(await picked(id), `点一下${name}，它该选着`);
      const row = (await ui.popIds()) ?? '';
      must(row.split(' ').includes('open'), `选中${name}，条上该有「打开」`, row);
      if (id === 'P1') await shot(`点一下链接卡-${kind}`);
    }
    // 手指形状、点得到的范围：照屏幕上那一点落在谁身上量。这个台子的手机模式只改视口，按手指的尺寸量时另开触屏，量完关掉。
    const fingers = async (on) => {
      if (!IOS) return;
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: on, maxTouchPoints: on ? 5 : 1 }, input());
      await until('指针换了', async () => (await ev(`matchMedia('(pointer: coarse)').matches`)) === on);
    };
    await fingers(true);
    const seen = await ev(`(() => {
      const card = document.querySelector('${node('P1')}').getBoundingClientRect(), go = document.querySelector('${node('P1')} .al-go').getBoundingClientRect();
      const at = (x, y) => document.elementFromPoint(x, y);
      const look = (x, y) => getComputedStyle(at(x, y)).cursor;
      const hits = [];
      for (let y = card.top + 0.5; y < card.bottom; y += 1) for (let x = card.left + 0.5; x < card.right; x += 1) if (at(x, y)?.closest('[data-wb-opens]')) hits.push([x, y]);
      const span = (axis) => Math.round(Math.max(...hits.map((one) => one[axis])) - Math.min(...hits.map((one) => one[axis])) + 1);
      return { face: look(card.left + card.width * 0.4, card.top + card.height / 2), icon: look(card.left + card.height / 2, card.top + card.height / 2), arrow: look(go.left + go.width / 2, go.top + go.height / 2),
        size: [Math.round(go.width), Math.round(go.height)], reach: [span(0), span(1)], card: [Math.round(card.width), Math.round(card.height)], left: Math.min(...hits.map((one) => one[0])), right: card.right, middle: card.top + card.height / 2, top: card.top };
    })()`);
    must(seen.face !== 'pointer' && seen.icon !== 'pointer' && seen.arrow === 'pointer', '只有箭头该是手指形状', seen);
    if (IOS) must(seen.reach[0] >= 40 && seen.reach[1] >= Math.min(40, seen.card[1]), '手机上箭头点得到的范围不够 40×40', seen);
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await opens('点箭头', 'https://example.com/pick', async () => tap(await spot(`${node('P1')} .al-go`)));
    if (IOS) await opens('点箭头那一块的角上', 'https://example.com/pick', async () => {
      const [x, y] = await h.settledRect(`document.querySelector('${node('P1')}')`);
      const box = await ev(`(() => { const box = document.querySelector('${node('P1')}').getBoundingClientRect(); return [box.width, box.height]; })()`);
      await tap({ x: x + box[0] - 38, y: y + box[1] / 2 - Math.min(18, box[1] / 2 - 2) });
    });
    await fingers(false);
    await opens('双击', 'https://example.com/pick', async () => {
      const at = await face('P1');
      await tap(at);
      await tap(at);
    });
    await opens('选中条上的「打开」', 'https://example.com/pick', async () => {
      await tap(await face('P1'));
      await until('条出来了', async () => (await ui.popIds()) !== null);
      await ui.pop('open');
    });
    await opens('回车', 'https://example.com/pick', async () => {
      await tap(await face('P1'));
      await until('它选着', () => picked('P1'));
      await h.key('Enter', 'Enter', 13);
    });
    return `四种卡点一下都只选中；箭头、双击、条上、回车都打开；箭头看着 ${seen.size.join('×')}、点得到 ${seen.reach.join('×')}（卡 ${seen.card.join('×')}），卡脸的指针是 ${seen.face}`;
  });

  /** 点 `selector` 上的板内链接：视角过去，不交给宿主。 */
  const jumps = async (what, selector, fx = 0.5) => {
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await h.key('0', 'Digit0', 48, MOD);
    const from = await settled();
    await sleep(800);
    const opened = bridgeOpens.length;
    await tap(await spot(selector, fx));
    await until(`${what}：视角跳过去了`, async () => (await camera()) !== from, 4000);
    must(bridgeOpens.length === opened, `${what}：不该交给宿主`, bridgeOpens.slice(opened));
  };
  /** 链接框开着：填进 `text`、回车。图片的那个打开时不带光标，先点进去。 */
  const fill = async (text) => {
    const box = '.ca-chrome [data-layer] .wb-tools-link input';
    await until('链接框开了', () => ui.has(box));
    const focused = () => ev(`document.activeElement === document.querySelector('${box}')`);
    if (!(await focused())) await ui.click(box);
    await until('地址那一格拿着焦点', focused);
    await cdp.send('Input.insertText', { text }, input());
    await h.key('Enter', 'Enter', 13);
  };

  await step('fix-copy', '「复制链接」只拷 #element=<编号>；贴回画布上是一张能跳过去的链接卡，填进字和图片的链接框也连得上、跳得过去', async () => {
    const before = await docs();
    await tap(await spot(node('far')));
    await until('条出来了', async () => (await ui.popIds()) !== null);
    const count = bridgeCopies.length;
    await ui.open('more', '.cc-pop');
    await ui.click(`${ui.layer('more')} [data-id="copy-link"]`);
    const copied = await until('宿主收到 copy', async () => bridgeCopies.length > count && bridgeCopies.at(-1));
    must(copied === '#element=far', '拷出来的不对', copied);
    await ui.noLayer();
    await ui.escape();
    await ev(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify(copied)}); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`);
    const id = await until('贴出来一张链接卡', async () => Object.entries(await docs()).find(([one, { type, href }]) => !(one in before) && type === 'link' && href === '#element=far')?.[0]);
    await shot(`复制链接-贴回-${kind}`);
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await h.key('0', 'Digit0', 48, MOD);
    const from = await settled();
    await sleep(800);
    const opened = bridgeOpens.length;
    await tap(await spot(`${node(id)} .al-go`));
    await until('视角跳过去了', async () => (await camera()) !== from, 4000);
    must(bridgeOpens.length === opened, '不该交给宿主', bridgeOpens.slice(opened));
    await h.buffer.write(await file(), [{ op: 'delete', path: `elements/${id}` }], { actor: 'agent', session: h.SESSION });
    // 字的链接框。
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await h.key('0', 'Digit0', 48, MOD);
    await settled();
    await tap(await spot(node('N2'), 0.8, 0.8));
    await until('条出来了', async () => (await ui.popIds()) !== null);
    await h.key('Enter', 'Enter', 13);
    await until('在打字', () => ev(`Boolean(document.querySelector('#root .wb-edit'))`));
    await h.key('a', 'KeyA', 65, MOD, ['selectAll']);
    await ui.open('link', '.cc-pop');
    await fill(copied);
    await ui.escape();
    await until('字连上了', async () => (await docs()).N2.text.includes(`](${copied})`));
    await jumps('字里的链接', `${node('N2')} a.wb-text-link`);
    // 图片的链接框。
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await h.key('0', 'Digit0', 48, MOD);
    await settled();
    await tap(await spot(node('I2'), 0.4, 0.4));
    await until('条出来了', async () => (await ui.popIds()) !== null);
    await ui.pop('link');
    await fill(copied);
    await until('图片连上了', async () => (await docs()).I2.href === copied);
    await jumps('图片上的链接', `${node('I2')} .wb-image-go`);
    return `拷到 ${copied}，贴回成 ${id}；填进字和图片的链接框都连上、点了跳过去`;
  });

  await step('fix-video', '旧文件里的视频只说放不了、没有播放键；拖进来、贴进来、选文件都不收；表情贴纸是字不是图', async () => {
    const seen = await ev(`(() => {
      const video = document.querySelector('${node('V1')}'), sticker = document.querySelector('${node('S1')}');
      return { said: video?.innerText.trim(), buttons: video?.querySelectorAll('button, video').length, glyph: sticker?.innerText.trim(), pictures: sticker?.querySelectorAll('img').length };
    })()`);
    must(seen.said === '视频放不了' && seen.buttons === 0, '视频元素的样子不对', seen);
    must(seen.glyph === '🎉' && seen.pictures === 0, '贴纸不是直接画的表情', seen);
    await tap(await spot(node('V1')));
    await until('条出来了', async () => (await ui.popIds()) !== null);
    const ids = await ui.popIds();
    must(!/play|scrub/.test(ids), '条上还有播放', ids);
    await shot(`视频-选中-${kind}`);
    await ui.escape();
    const before = Object.keys(await docs()).sort().join();
    const give = (how) => ev(`(() => {
      const data = new DataTransfer();
      data.items.add(new File(['v'], 'a.mp4', { type: 'video/mp4' }));
      const surface = document.querySelector('#root .wb-surface'), box = surface.getBoundingClientRect(), at = { dataTransfer: data, bubbles: true, cancelable: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
      if (${JSON.stringify(how)} === 'paste') document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      else for (const type of ['dragenter', 'dragover', 'drop']) surface.dispatchEvent(new DragEvent(type, at));
    })()`);
    for (const how of ['drop', 'paste']) {
      await give(how);
      await until(`${how}：说放不了视频`, () => titleSays('白板放不了视频'), 4000);
      if (how === 'drop') await shot(`视频-拖进来-${kind}`);
      await ev(`document.querySelectorAll('[data-toast] button, [aria-label="关闭"]').forEach((one) => one.click())`);
      await until('提示收了', async () => !(await titleSays('白板放不了视频')), 8000);
    }
    await sleep(500);
    must(Object.keys(await docs()).sort().join() === before, '视频进了文件', Object.keys(await docs()));
    // 选文件框：不收视频。
    await ev(`(() => { window.__click ??= HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file') window.__accept = this.accept; else window.__click.call(this); }; })()`);
    try {
      // Mac：底边的图片那颗，点开里有「上传」就点它；手机：＋ 里的那颗。
      await ui.bar(IOS ? 'upload' : 'image');
      if (!IOS && await ui.has('.ca-chrome [data-layer] [data-id="upload"]')) await ui.click('.ca-chrome [data-layer] [data-id="upload"]');
      const accept = await until('打开了选文件框', () => ev('window.__accept ?? null'), 4000);
      must(accept.includes('image/png') && !accept.includes('video'), '选文件框还收视频', accept);
      return `拖、贴都说放不了，文件没动；选文件框只收 ${accept}`;
    } finally {
      await ev('HTMLInputElement.prototype.click = window.__click');
    }
  });
  // 和别的几组一样，收场回到示例白板，整轮后面的步骤接着用它。
  await go('sample.board.json');
}
