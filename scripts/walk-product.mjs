// 走查对着的产品：真的插件模块和视图（walk-host.mjs）。这里只说页面长什么样、怎么读内容、怎么造点不出来的事；
// 走法和查法在 walk-core.mjs、walk-page.mjs。
import { readFile } from 'node:fs/promises';
import { makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { createHost } from './walk-host.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const FILES = { doc: 'note.md', board: 'plan.board.json' };
const LINES = Array.from({ length: 30 }, (_, at) => `第 ${at + 1} 段：按现有办法办理，遇到例外先问前台。`);
const DOC = `# 通知\n\n${LINES.slice(0, 3).join('\n\n')}\n\n- 带上证件\n- 在前台登记\n\n详见[办理须知](https://example.com/notice)。\n\n## 办理方式\n\n${LINES.slice(3).join('\n\n')}\n`;
const BOARD = new URL('../plugin/fixtures/proposals/launch-plan.board.json', import.meta.url);

const panel = (title, compute) => ({ title, controls: [{ id: 'level', kind: 'slider', label: '幅度', min: 0, max: 1, step: 0.1, value: 0 }], presets: [{ label: '照这样', inputs: { level: 1 } }], compute });
const docPanel = (n) => panel(`第 ${n} 段的说法`, `(inputs, artifact, kit) => inputs.level > 0.5 ? kit.replace('${LINES[n - 1]}', '第 ${n} 段：照办。') : []`);
const boardPanel = (title, ids) => panel(title, `(inputs, artifact, kit) => inputs.level > 0.5 ? kit.recolor(${JSON.stringify(ids)}, 'green') : []`);

/** `open()` 开一页干净的产品页；`close()` 收掉模块和服务。 */
export async function productHost({ browser, format, touch }) {
  const host = await createHost({ touch });
  const name = FILES[format];
  const original = format === 'doc' ? DOC : await readFile(BOARD, 'utf8');

  /** 开头那一份：两块面板、两条普通批注。 */
  async function seed() {
    await host.put(name, original);
    const file = await host.plugin.buffer.open({ session: host.session, path: name });
    const create = async (at, text) => {
      if (format === 'board') return host.plugin.comments.create(file.id, { anchor: `#wb-${at}`, label: at, location: { ids: [at] }, text, session: host.session });
      const from = original.indexOf(at);
      const anchor = makeAnchor(original, from, from + at.length);
      return host.plugin.comments.create(file.id, { anchor: JSON.stringify(anchor), label: anchor.quote, location: { text: anchor }, text, session: host.session });
    };
    const propose = (at, value) => host.artifact('propose', { file: name, at, say: '给你一块能调的面板', ...value });
    if (format === 'doc') {
      await propose('第 2 段', docPanel(2));
      await propose('第 7 段', docPanel(7));
      await create('带上证件', '这条要不要留');
      await create('第 4 段：按现有办法', '短一点');
    } else {
      await propose('c2', boardPanel('内测这张的颜色', ['c2']));
      await propose('n2', boardPanel('便签的颜色', ['n2']));
      await create('c4', '上线日期定了吗');
      await create('s1', '这一行太挤');
    }
    return file.id;
  }

  async function open({ size, sizes }) {
    await host.fresh(name);
    const fileId = await seed();
    const top = await browser.page({ ...size, mobile: touch, deviceScaleFactor: 1 });
    await top.goto(`${host.origin}/`);
    const until = async (what, probe) => {
      for (let n = 0; n < 200; n += 1) {
        const got = await probe().catch(() => null);
        if (got) return got;
        await sleep(50);
      }
      throw new Error(`10 秒内没有等到：${what}`);
    };
    const frame = await until('视图的框', async () => top.frame());
    const ev = (code) => frame.evaluate(code);
    // 标记、外框都在，说明批注清单到了。
    const ready = `(() => { const all = []; const walk = (root) => { all.push(...root.querySelectorAll('[data-mark], [data-comment-pin], [data-comment-edge-pile]')); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return document.querySelector('.ca-chrome .cc-tr [data-id="tune"]') !== null && all.length >= ${format === 'board' && size.width >= 400 ? 2 : 1}; })()`;
    await until('页面备好', () => ev(ready));
    await ev(`(() => { const s = document.createElement('style'); s.textContent = '*{scrollbar-width:none!important;caret-color:transparent!important}'; document.head.append(s); })()`);
    await sleep(600);

    const config = {
      touch,
      root: 'document.body',
      places: { file: '.ca-chrome .cc-tl', help: '.ca-chrome .cc-tr', tools: '.ca-chrome .cc-bar', plus: '.ca-chrome .cc-plus' },
      opensBlock: '^(tune|comments|block:)',
      // 「全部文件」去的是首页那一页，不归这一份文件的界面，不点。
      skip: '[data-id=browse]',
      pins: '[data-comment-pin], [data-mark], [data-pin], [data-comment-edge-pile]',
      keeps: '[data-comment-pin], [data-mark], [data-pin], [data-layer], [data-block], .cc-kbd',
      scrolls: '.md-preview:not(.md-effect), .md-source > .cm-editor .cm-scroller',
      layers: '[data-layer], .ca-chrome .cc-near',
      floats: '.ca-chrome .cc-pop, .ca-chrome .cc-undo, .ca-chrome .cc-hint, [data-toast], [data-ui], [data-place]',
      blocks: '[data-block]',
      floating: '.cc-dock-float',
      host: '.ca-chrome',
      content: '.wb-surface, .md-page',
      marked: '.ca-chrome .cc-float, .ca-chrome .cc-block, .ca-chrome .cc-side, .ca-chrome .cc-probe, [data-comment-layer], [data-md-cards], [data-md-marks], [data-comment-target], [data-near-spot], [data-toast], [data-base-ui-portal], [data-ui], [data-pin], [data-layer], [data-block], [data-place], .wb-handle, .wb-turn-zone',
      frame: '.ca-chrome, .wb-root, .md-page, #root',
      item: '[data-wb-id], h1, h2, h3, p, li, td, .cm-line',
      fades: '.cc-tl, .cc-tr, .cc-plus',
      gone: '[hidden]',
      viewIds: '^(close-block|pop|comments|tune|zoom-in|zoom-out|fit|marks|preview|edit)$',
      sliders: '.cds-tune-slider',
      // 点了本来就可以什么都不变：正文里的链接在页面外面打开；确认框开着时再点删除。
      // 底中那一句几秒就自己收，点下去时可能已经没了。
      idle: '.ca-chrome .cc-hint button, .md-preview a[href], [data-cds="CommentCard"]:has([data-cds-part="delete-confirm"]) [aria-label="删除整条批注"]',
      // 铺在 + 里的形状、贴纸点了就是往板上放一样，不是只看。
      acting: '[data-layer="add"] [data-goto]',
      lands: '.ca-chrome .cc-near',
      // 贴纸格子里的字是那张贴纸的图样，不是界面上的字。
      art: '[data-sticker-cell]',
      // 钉在内容上、彼此可能挨着的那几种：挨着时各让几像素（见 walk-page 量点按大小那一段）。
      neighbours: '[data-comment-pin], [data-comment-edge-pile], [data-mark]',
      toast: '[data-toast]',
      follows: '.ca-chrome .cc-pop',
      // 这几圈的空白处按下去光标就进字框。
      fields: '[data-cds-part="reply-field"], [data-cds-part="edit-field"], [data-cds="CommentComposer"]',
    };
    const deep = (selector) => `(() => { const all = []; const walk = (root) => { all.push(...root.querySelectorAll(${JSON.stringify(selector)})); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return all.filter((one) => one.getClientRects().length); })()`;
    const tool = () => (format === 'board' ? ev(`!['wb-tool-select', 'wb-tool-hand'].some((one) => document.querySelector('.wb-surface')?.classList.contains(one))`) : Promise.resolve(false));
    // 白板上就地改着字。文档的编辑模式不算（和预览一样藏、一样出）。
    const inplace = () => (format === 'board' ? ev(`(() => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return Boolean(el?.matches('textarea, [contenteditable=true]') && el.closest('.wb-surface')); })()`) : Promise.resolve(false));
    let planted = 0;

    const thread = async () => (await host.plugin.comments.list(fileId)).threads;
    const session = {
      format,
      top,
      frame,
      config,
      // 表情图是外链的，页面的安全规则不放行，贴纸那一栏退回系统表情字：浏览器照样记一条错。
      ignore: /fonts\.gstatic\.com\/s\/e\/notoemoji.*Content Security Policy/,
      size,
      sizes,
      mutate: `() => { window.__planted = (window.__planted ?? 0) + 1; }`,
      armed: async () => (await tool()) || (await inplace()),
      inplace,
      tool,
      writing: inplace,
      selected: () => (format === 'board' ? ev(`document.querySelectorAll('.wb-surface .wb-handle, .wb-surface .wb-turn-zone, .wb-surface [data-selected]').length`) : Promise.resolve(0)),
      // 自检要摆出的几种样子。白板摆不出文档那几种，查它们的几样在白板上跳过。
      poses: format === 'board' ? { tool: () => frame.key('p') } : {
        editing: () => ev(`document.querySelector('.ca-chrome :is([data-value="edit"], [data-id="edit"])').click()`),
        away: () => ev(`document.querySelector('.ca-chrome').classList.add('cc-away')`),
        long: () => ev(`(document.querySelector('.md-preview:not(.md-effect)').scrollTop = 0)`),
        middle: () => ev(`(document.querySelector('.md-preview:not(.md-effect)').scrollTop = 300)`),
      },
      hide: `document.querySelector('.ca-chrome').classList.add('cc-away')`,
      async fingerprint() {
        // 等交出去的写落到文件里。
        for (let n = 0; n < 60; n += 1) {
          const state = await ev(`document.querySelector('.ca-status')?.textContent ?? ''`);
          const pending = await ev('window.__openArtifactsSync?.pending ?? 0');
          if (pending === 0 && !state.includes('保存中') && !state.includes('未保存')) break;
          await sleep(50);
        }
        await host.plugin.buffer.flush(fileId);
        planted = await ev('window.__planted ?? 0');
        return `${planted}|${await host.bytes(name)}`;
      },
      async resize(next) {
        this.size = next;
        await top.call('Emulation.setDeviceMetricsOverride', { ...next, deviceScaleFactor: 1, mobile: touch });
      },
      events: {
        newPanel: async (random) => {
          const n = 10 + Math.floor(random() * 18);
          const at = format === 'doc' ? `第 ${n} 段` : ['c1', 'c3', 'n1', 'n3', 't1'][n % 5];
          await host.artifact('propose', { file: name, at, say: '又一块面板', ...(format === 'doc' ? docPanel(n) : boardPanel(`又一块 ${n}`, [at])) }).catch(() => false);
          await sleep(300);
          return true;
        },
        agentEdit: async () => {
          if (format === 'doc') {
            await host.text('read', { file: name });
            const done = await host.text('write', { file: name, edits: [{ old: '## 办理方式', new: '助手补了一句。\n\n## 办理方式' }] }).catch(() => null);
            if (!done?.written) return false;
          } else {
            const { documents } = await host.plugin.buffer.snapshot(fileId);
            const card = documents.find((doc) => doc.path === 'elements/c1');
            if (!card) return false;
            await host.plugin.buffer.write(fileId, [{ op: 'update', path: 'elements/c1', patch: { y: card.data.y + 24 } }], { actor: 'agent', session: host.session });
          }
          await sleep(300);
          return true;
        },
        deleteThread: async () => {
          const [first] = await thread();
          if (!first) return false;
          await host.plugin.comments.remove(fileId, first.id);
          await sleep(300);
          return true;
        },
        resetFile: async () => {
          await host.put(name, original);
          // 编辑器读完这一版还要些时候；读完之前下手，会把它到达算成这一下改的。
          await sleep(1500);
          return true;
        },
      },
      close: () => top.close(),
    };
    return session;
  }

  return { open, close: () => host.close() };
}
