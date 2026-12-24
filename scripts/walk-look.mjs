// 走查对着的第一种页面：设计样子（整屏的那一份 html，路径由命令行给，不在仓库里）。它和产品打同一套记号。
// 用来在外框接好以前把走法和查法调通。
import { pathToFileURL } from 'node:url';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const deviceOf = (touch, width) => (touch ? 'phone' : width >= 640 ? 'wide' : 'mac320');

export async function openLook({ browser, path, format, touch, size, sizes }) {
  // 样子页有两种：整屏的（视口就是页面）和 Mac、iPhone 并排的（Mac 那一份大小固定，视口给够就行）。
  const view = { width: 1000, height: 900 };
  const top = await browser.page({ ...(touch ? size : view), mobile: touch });
  await top.goto(pathToFileURL(path).href);
  const file = format === 'doc' ? 'note' : 'plan';
  const ev = (code) => top.evaluate(code);
  const which = !touch && (await ev('Boolean(window.play.mac)')) ? 'mac' : 'phone';
  const app = `window.play.${which}`;
  if (!touch && which === 'phone') await top.call('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });
  const reset = () => ev(`(() => { const a = ${app}; a.still = true; a.set({ file: '${file}', device: '${deviceOf(touch, size.width)}' }); a.count(2); })()`);
  // 两样不算产品的东西先去掉：样子页自带的切换条（会盖在页面上）；覆盖式滚动条滚过以后还亮着的那一会儿（会吃掉右缘一条）。
  await ev(`(() => { const s = document.createElement('style'); s.textContent = '*{scrollbar-width:none!important;caret-color:transparent!important}.pv{display:none!important}'; document.head.append(s); })()`);
  await reset();
  await sleep(700); // 样子页开头有一下定时的收起
  const config = {
    touch,
    root: `${app}.page`,
    places: { file: '[data-place=file]', help: '[data-place=help]', tools: '[data-place=tools].bar', plus: '[data-place=tools]:not(.bar)' },
    opensBlock: '^(block|tune|comments)',
    keeps: '[data-pin], [data-layer], [data-block], .bar:not([data-fade]), .kbd',
    scrolls: '.docbox',
    layers: '[data-layer]',
    floats: '[data-ui], [data-place]',
    blocks: '[data-block]',
    floating: '.win',
    host: '.ui',
    content: '.canvas, .docbox, .files',
    marked: '[data-ui], [data-pin], [data-layer], [data-block], [data-place], .files',
    frame: '.ui, .veil, .flash, .kbd',
    item: '[data-id], [data-item], h1, h2, h3, p, li, td',
    fades: '[data-fade]',
    gone: '.hide, .going, .veil',
    viewActs: '^(closepanel|shut|close|open:|panel:|thread:|block:|cur:|zoom:|fit|ver:|cmp|showpanel:|jump:|files)',
  };
  return {
    top,
    frame: top,
    config,
    size,
    sizes,
    mutate: `() => { ${app}.S.board.planted = (${app}.S.board.planted ?? 0) + 1; }`,
    // armed：手里有工具或正在就地改字，点空白、长按会动内容；inplace：就地改着一处字，点别处会把它落下。
    armed: () => ev(`Boolean(${app}.S.tool || ${app}.editing)`),
    inplace: () => ev(`Boolean(${app}.editing)`),
    tool: () => ev(`Boolean(${app}.S.tool)`),
    writing: () => ev(`Boolean(${app}.S.edit || ${app}.editing)`),
    // 自检要摆出的几种样子。
    poses: {
      editing: () => ev(`${app}.set({ file: 'note', edit: true })`),
      tool: () => ev(`${app}.set({ tool: 'pen' })`),
      away: () => ev(`(() => { ${app}.set({ file: 'note' }); ${app}.page.classList.add('away'); })()`),
      // 够长、滚得动的一篇：停在顶上，或滚到中间。
      long: () => ev(`(() => { const a = ${app}; a.set({ file: 'note', docs: { ...a.S.docs, note: a.S.docs.note + '\\n\\n又一段。'.repeat(60) } }); })()`),
      middle: () => ev(`(() => { const a = ${app}; a.set({ file: 'note', docs: { ...a.S.docs, note: a.S.docs.note + '\\n\\n又一段。'.repeat(60) } }); const box = a.page.querySelector('.docbox'); box.scrollTop = 300; })()`),
    },
    fingerprint: () => ev(`JSON.stringify([${app}.S.board, ${app}.S.docs])`),
    async resize(next) {
      size = next;
      this.size = next;
      if (which === 'phone') await top.call('Emulation.setDeviceMetricsOverride', { ...next, deviceScaleFactor: 1, mobile: touch });
      await ev(`${app}.set({ device: '${deviceOf(touch, next.width)}' })`);
    },
    events: {
      newPanel: () => ev(`(${app}.arrive(), true)`),
      agentEdit: () => ev(`(() => { const a = ${app}, S = a.S; if (S.file === 'note') return void a.set({ docs: { ...S.docs, note: S.docs.note + '\\n\\n助手补了一句。' } }); const moved = S.board.items.find((x) => x.k !== 'ink' && !x.lock); if (S.file !== 'plan' || !moved) return false; a.set({ board: { ...S.board, items: S.board.items.map((x) => (x === moved ? { ...x, x: x.x + 24 } : x)) } }); })()`),
      deleteThread: () => ev(`(() => { const a = ${app}, S = a.S, gone = S.threads[0]; if (!gone) return false; a.set({ threads: S.threads.filter((t) => t !== gone), blocks: S.blocks.filter((b) => b.id !== gone.block), layer: null }); })()`),
      resetFile: reset,
    },
    close: () => top.close(),
  };
}
