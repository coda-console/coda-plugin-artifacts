// 界面外框走通的那条线，在真的页面上走一遍（白板由 harness.mjs 调，文档由 harness-markdown.mjs 调）。
// 尺寸由测试台的 --size=宽x高 给；iPhone 的摆法看 --ios，不看宽度。

/** 页面里：外框和内容现在各在哪。看不见的回答 null。 */
const BOXES = `(() => {
  const box = (s) => {
    const n = document.querySelector(s);
    if (!n || !n.getClientRects().length) return null;
    const r = n.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  };
  return {
    page: { w: innerWidth, h: innerHeight }, root: box('#root'), shell: box('#ca-shell'),
    tl: box('.ca-chrome .cc-tl'), tr: box('.ca-chrome .cc-tr'), bar: box('.ca-chrome .cc-bar'), plus: box('.ca-chrome .cc-plus'),
    block: box('.ca-chrome .cc-block'), layer: box('.ca-chrome .cc-layer'), undo: box('.ca-chrome .cc-undo'),
  };
})()`;

const overlap = (a, b) => a && b && Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;
const inside = (a, page) => a.x >= -0.5 && a.y >= -0.5 && a.x + a.w <= page.w + 0.5 && a.y + a.h <= page.h + 0.5;
const must = (ok, what, seen) => { if (!ok) throw new Error(`${what}：${JSON.stringify(seen)}`); };

/** 两个格式共用的工具。`h`：{ ev, until, sleep, click(selector), press(x, y), escape(), touch(type, points), IOS }。 */
export function chromeTools(h) {
  const { ev, until, click, IOS } = h;
  const boxes = () => ev(BOXES);
  const has = (selector) => ev(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
  const wait = (what, selector, want = true) => until(what, async () => (await has(selector)) === want);
  /** 现在盖着内容的层、让开内容的块。 */
  const open = () => ev(`(() => {
    const seen = (s) => [...document.querySelectorAll(s)].filter((n) => n.getClientRects().length);
    return { layers: seen('.ca-chrome [data-layer]').map((n) => n.dataset.layer), blocks: seen('.ca-chrome [data-block]').map((n) => n.dataset.block),
      deeper: seen('.ca-chrome [data-layer] [data-opens]').length };
  })()`);
  /**
   * 按 Esc 直到层和块都收了，最多三下。块要等这一下传完才收：按一下，等到少了一样再按下一下，不然几下在它收之前就按完了。
   * 有时头一下归别的用（先放开选中的那一行、先收批注卡片），层和块不变：等满一秒再按。
   */
  const closeAll = async () => {
    let now = await open();
    for (let i = 0; i < 3 && (now.layers.length || now.blocks.length); i += 1) {
      const was = JSON.stringify(now);
      await h.escape();
      await until('少了一样', async () => JSON.stringify(now = await open()) !== was, 1000).catch(() => {});
    }
    if (now.layers.length || now.blocks.length) throw new Error(`Esc 收不掉：${JSON.stringify(now)}`);
  };

  /** 只有图标的那几颗，图标在正中；右下那一颗连画出来的笔画也量。 */
  async function centred() {
    const off = await ev(`[...document.querySelectorAll('.ca-chrome .cc-float button')].filter((n) => n.getClientRects().length && n.children.length === 1 && n.firstElementChild.matches('svg')).flatMap((n) => {
      const mid = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
      const drawn = [...n.querySelectorAll('svg *')].map((one) => one.getBoundingClientRect());
      const ink = { left: Math.min(...drawn.map((r) => r.left)), right: Math.max(...drawn.map((r) => r.right)), top: Math.min(...drawn.map((r) => r.top)), bottom: Math.max(...drawn.map((r) => r.bottom)) };
      // 右下那一条后面还接着「收起」时，整条的中间不是这一颗的中间。
      const plus = n.closest('.cc-plus');
      const [x, y] = mid(n.getBoundingClientRect()), seen = [n.firstElementChild.getBoundingClientRect(), ...(plus ? [ink] : []), ...(plus && plus.querySelectorAll('button').length === 1 ? [plus.getBoundingClientRect()] : [])].map(mid);
      return seen.every(([a, b]) => Math.abs(a - x) <= 0.5 && Math.abs(b - y) <= 0.5) ? [] : [[n.getAttribute('aria-label'), [x, y], ...seen]];
    })`);
    must(off.length === 0, '图标不在按钮正中', off);
  }

  /** 四个地方：都在页面里、互不压住、够大；旧的顶栏不见了。 */
  async function corners() {
    const b = await boxes();
    must(!b.shell, '顶上那一行还在', b.shell);
    must(b.tl && b.tr, '左上、右上没画出来', b);
    for (const name of ['tl', 'tr', 'bar', 'plus']) if (b[name]) must(inside(b[name], b.page), `${name} 出了页面`, b);
    for (const [one, other] of [['tl', 'tr'], ['tl', 'bar'], ['tr', 'bar'], ['tl', 'plus'], ['tr', 'plus']]) must(!overlap(b[one], b[other]), `${one} 和 ${other} 压在一起`, b);
    must(IOS ? b.plus && !b.bar : b.bar && !b.plus, IOS ? 'iPhone 应该只有右下一颗' : 'Mac 应该有底边那一条', b);
    const small = await ev(`(() => {
      const min = ${IOS ? 44 : 24};
      return [...document.querySelectorAll('.ca-chrome button')].filter((n) => n.getClientRects().length && !n.disabled && getComputedStyle(n).pointerEvents !== 'none').flatMap((n) => {
        const r = n.getBoundingClientRect();
        // 看着小、点得到大：上下各往外探一点还是它。
        const reach = (dy) => document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2 + dy);
        const tall = r.height >= min || [reach(-min / 2 + 1), reach(min / 2 - 1)].every((hit) => hit && (hit === n || n.contains(hit)));
        return r.width >= min && tall ? [] : [[n.getAttribute('aria-label') ?? n.textContent, Math.round(r.width), Math.round(r.height)]];
      });
    })()`);
    must(small.length === 0, '能点的地方太小', small);
    await centred();
    return b;
  }

  /** 右上「批注」开的那一块：内容给它让位，里面点得动，Esc 先收层再收块，收了内容回原样。 */
  async function comments(narrow) {
    await closeAll();
    const before = await boxes();
    await click('.ca-chrome .cc-tr [data-id="comments"]');
    await wait('全部批注那一块开了', '.ca-chrome [data-block="comments"]');
    await until('列表画进了那一块', () => ev(`Boolean(document.querySelector('.ca-chrome .cc-block [data-comments-panel-layer]')?.shadowRoot?.querySelector('[data-comments-panel]'))`));
    const opened = await until('内容让开了', async () => {
      const b = await boxes();
      const clear = narrow ? b.root.y + b.root.h <= b.block.y + 0.5 && b.root.w === before.root.w : b.root.x + b.root.w <= b.block.x + 0.5 && b.root.h === before.root.h;
      return clear && b;
    });
    must(inside(opened.block, opened.page), '那一块出了页面', opened);
    // 最上面那个输入框往外画细线和影子（贴身那层往上伸 4px）：它和裁得着它的每一层之间得留出这么多（半像素以内不算），才露得全。
    const composer = await until('对整份说一句的框画出来了', () => ev(`(() => {
      const card = document.querySelector('.ca-chrome .cc-block [data-comments-panel-layer]')?.shadowRoot?.querySelector('[data-comments-composer] [data-cds="CommentComposer"]');
      if (!card?.getClientRects().length) return null;
      const top = card.getBoundingClientRect().top, clips = [];
      for (let node = card.parentNode; node; node = node.parentNode ?? node.host) {
        if (!(node instanceof Element)) continue;
        if (getComputedStyle(node).overflowY !== 'visible') clips.push([node.className.toString().split(' ')[0], top - node.getBoundingClientRect().top]);
        if (node.matches('.cc-block')) break;
      }
      return { top, clips, row: card.parentNode.parentNode.querySelector('[data-comment-row], [data-comments-empty]')?.getBoundingClientRect().top };
    })()`));
    must(composer.clips.length > 0 && composer.clips.every(([, gap]) => gap >= 3.5), '对整份说一句那个框上边的细线被裁了', composer);
    if (narrow) {
      must(opened.block.h <= Math.round(opened.page.h * 0.6) + 1, '全部批注超过六成高', opened);
      if (opened.bar) must(!overlap(opened.bar, opened.block) && opened.bar.y >= opened.block.y + opened.block.h - 0.5, '块应该停在底边那条上面', opened);
      must(!opened.plus, '块停下面时右下那颗应该收起', opened);
    } else {
      must(opened.block.w === 280 && opened.block.x + opened.block.w === opened.page.w, '应该停右边 280', opened);
      must(!overlap(opened.tr, opened.block), '右上那块压在面板上', opened);
      if (opened.bar) must(!overlap(opened.bar, opened.block), '底边那条压在面板上', opened);
    }
    // 名字那一层和这一块同时开：一层一块。点块里面收层、不收块。
    await click('.ca-chrome .cc-tl [data-opens="name"]');
    await wait('名字那一层开了', '.ca-chrome [data-layer="name"]');
    const both = await open();
    must(both.layers.length === 1 && both.blocks.length === 1 && both.deeper === 0, '应该是一层一块，层里没有再开一层的', both);
    const inBlock = await boxes();
    await h.press(inBlock.block.x + inBlock.block.w / 2, inBlock.block.y + inBlock.block.h - 6);
    await wait('点块里面收掉了层', '.ca-chrome [data-layer]', false);
    must((await open()).blocks.length === 1, '点块里面把块也收了', await open());
    await click('.ca-chrome .cc-tl [data-opens="name"]');
    await wait('名字那一层又开了', '.ca-chrome [data-layer="name"]');
    await h.escape();
    await wait('Esc 先收层', '.ca-chrome [data-layer]', false);
    must((await open()).blocks.length === 1, 'Esc 一下收了两样', await open());
    await h.shot(`chrome-comments.png`);
    await h.escape();
    await wait('Esc 再收块', '.ca-chrome [data-block]', false);
    await until('内容回到原样', async () => JSON.stringify((await boxes()).root) === JSON.stringify(before.root));
    // 再开一次，用那一块自己的关闭。
    await click('.ca-chrome .cc-tr [data-id="comments"]');
    await wait('又开了', '.ca-chrome [data-block="comments"]');
    await click('.ca-chrome [data-id="close-block"]');
    await wait('关掉了', '.ca-chrome [data-block]', false);
    return `停${narrow ? `下面，高 ${opened.block.h}` : '右边 280'}，内容 ${opened.root.w}×${opened.root.h}；一层一块，Esc 先层后块，收了内容回原样`;
  }

  /** 名字那一层：文件名、位置、全部文件，没有批注标记的开关（在右上的眼睛上）；点旁边收掉。 */
  async function nameLayer(path) {
    await closeAll();
    // 名字左边的留白：没有返回箭头时和右边一样（8px），有箭头时贴着它。箭头收着时还在节点里，这里两种都摆一下再量。
    const gap = await ev(`(() => { const tl = document.querySelector('.ca-chrome .cc-tl'), name = tl.querySelector('.cc-name'), back = tl.querySelector('.cc-back'), was = back.hidden;
      const left = (hidden) => { back.hidden = hidden; return getComputedStyle(name).paddingLeft; };
      const seen = { alone: left(true), after: left(false), right: getComputedStyle(name).paddingRight }; back.hidden = was; return seen; })()`);
    must(gap.alone === '8px' && gap.right === '8px' && gap.after === '2px', '名字左边的留白不对', gap);
    await click('.ca-chrome .cc-tl [data-opens="name"]');
    await wait('名字那一层开了', '.ca-chrome [data-layer="name"]');
    const seen = await ev(`(() => {
      const layer = document.querySelector('.ca-chrome [data-layer="name"]');
      return { text: layer.innerText, path: layer.querySelector('.cc-head small').textContent, browse: Boolean(layer.querySelector('[data-id="browse"][data-goto]')),
        marks: Boolean(layer.querySelector('[data-id="marks"]')) };
    })()`);
    must(seen.path === path && seen.browse && !seen.marks, '名字那一层里的东西不对', seen);
    const b = await boxes();
    must(inside(b.layer, b.page) && !overlap(b.layer, b.tl) && !overlap(b.layer, b.tr), '层出了页面或压住左上右上', b);
    await h.shot(`chrome-name.png`);
    // 点在层外面的画布空处：靠右（层在左上），不碰底下的旧底栏和右下那颗。
    await h.press(b.page.w - 30, Math.round(b.page.h * 0.5));
    await wait('点旁边收掉了', '.ca-chrome [data-layer]', false);
    return `「${path}」、全部文件，里面没有批注标记的开关，点旁边收掉`;
  }

  return { boxes, has, wait, open, closeAll, centred, corners, comments, nameLayer };
}

/**
 * 收起的几步，两个格式共用。Mac：左上、右上、底边整套一起收成底边正中一条细条；iPhone：右下那一颗后面的「收起」。
 * `h` 另要：hover(x, y) 鼠标挪过去；offline(真假) 让视图连不上模块。`anchor()` 回答内容里一样东西现在在哪；
 * `picture(第几个)` 截一张收着的；`reload()` 重新打开当前文件；`older()` 改一处，好让版本列表里有旧版本，回一个改回去的；`views` 是要各走一遍的几种场面：[叫什么, 摆好它]。
 * 每步做完放回来：记着的是按格式存的，会带到后面的步骤。
 */
function tuckChecks(h, tools, { anchor, reload, views, picture, older, answered }) {
  const { ev, until, sleep, IOS } = h;
  const node = (selector) => `document.querySelector('.ca-chrome ${selector}')`;
  if (IOS) {
    const away = () => ev(`${`document.querySelector('.ca-chrome')`}.classList.contains('cc-away')`);
    /** 画面上点了不会点着东西的一处。 */
    const blank = () => until('一处空处', () => ev(`(() => { for (const fy of [0.75, 0.82, 0.66, 0.55, 0.45]) for (const fx of [0.03, 0.97, 0.5, 0.2, 0.8]) {
      const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy), at = document.elementFromPoint(x, y);
      if (at && !at.closest('.ca-chrome, a, button, input, textarea, [contenteditable="true"], [data-wb-id], [data-wb-chrome], [data-md-marks], [data-md-cards]')) return { x, y }; } return null; })()`));
    return [
      ['chrome-tuck', '右下那一颗后面接着「收起」：点它四角一起藏，点空处一起出来；没有细条', async () => {
        for (const [name, set] of views) {
          await tools.closeAll();
          await set();
          await tools.corners();
          const size = await ev(`(() => { const r = ${node('.cc-plus [data-id="tuck"]')}?.getBoundingClientRect(); return r && [r.width, r.height, innerWidth - r.right, innerHeight - r.bottom]; })()`);
          must(size && size[0] >= 44 && size[1] >= 44, `${name}：「收起」不够大`, size);
          must(!(await tools.has('.ca-chrome .cc-strip')) && !(await tools.has('.ca-chrome .cc-news')), 'iPhone 上出了细条', null);
          await h.click('.ca-chrome [data-id="tuck"]');
          await until(`${name}：藏起来了`, away, 3000);
          await sleep(400);
          await picture(0);
          const at = await blank();
          await fingerTap(h, at.x, at.y);
          await until(`${name}：点空处出来了`, async () => !(await away()), 3000);
          await sleep(300);
        }
        return `${views.map(([name]) => name).join('、')}：收起后藏着，点空处回来`;
      }],
    ];
  }
  const PARTS = ['.cc-tl', '.cc-tr', '.cc-bar'];
  const gone = (selector) => ev(`getComputedStyle(${node(selector)}).visibility === 'hidden'`);
  const tucked = async () => {
    for (const selector of PARTS) if (!(await gone(selector))) return false;
    return tools.has('.ca-chrome [data-id="show"]');
  };
  const out = async () => {
    for (const selector of PARTS) if (await gone(selector)) return false;
    return !(await tools.has('.ca-chrome [data-id="show"]'));
  };
  const hit = () => ev(`(() => { const n = ${node('[data-id="show"]')}, r = n.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height - 6);
    return n === at || n.contains(at) ? '点得到' : String(at?.className); })()`);
  /** 三块上看得见的按钮各在哪。 */
  const places = () => ev(`[...document.querySelectorAll('.ca-chrome .cc-tl button, .ca-chrome .cc-tr button, .ca-chrome .cc-bar button')].filter((n) => n.getClientRects().length)
    .map((n) => { const r = n.getBoundingClientRect(); return [n.dataset.id ?? n.dataset.opens ?? '', Math.round(r.x * 2) / 2, Math.round(r.y * 2) / 2, Math.round(r.width * 2) / 2]; })`);
  async function tuck() {
    // 刚重新打开时载入的幕布还盖着。
    await until('收起钮点得到', () => ev(`(() => { const n = ${node('[data-id="tuck"]')}; if (!n) return false; const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`));
    await h.click('.ca-chrome [data-id="tuck"]');
    await until('收起了', tucked);
    // 滑出去的那一下走完。
    await sleep(300);
  }
  async function untuck() {
    // 刚重新打开时载入的幕布还盖着。
    await until('细条点得到', async () => (await hit()) === '点得到');
    await h.click('.ca-chrome [data-id="show"]');
    await until('回来了', out, 6000);
    await sleep(300);
  }
  const restore = async () => { if (await tools.has('.ca-chrome [data-id="show"]')) await untuck(); };
  const still = async () => JSON.stringify([await anchor(), (await tools.boxes()).root]);
  const shortcut = () => ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', metaKey: true, cancelable: true, bubbles: true }))`);

  return [
    ['chrome-tuck', '整套一起收成一条细条再回来：内容一动不动，按钮回到原位，原来按钮的地方点下去是内容', async () => {
      const said = [];
      try {
        for (const [name, set] of views) {
          await tools.closeAll();
          await set();
          await until('收起钮出来了', () => ev(`Boolean(${node('[data-id="tuck"]')})`));
          await h.hover(400, 300);
          await sleep(300);
          const [before, at] = [await still(), await places()];
          await tuck();
          const left = await ev(`${JSON.stringify(at)}.filter(([, x, y, w]) => document.elementFromPoint(x + w / 2, y + 8)?.closest('.cc-tl, .cc-tr, .cc-bar'))`);
          must(left.length === 0, `${name}：收着时原来的按钮还点得着`, left);
          const line = await ev(`(() => { const r = ${node('.cc-strip-line')}.getBoundingClientRect(), s = ${node('[data-id="show"]')}.getBoundingClientRect(); return { w: r.width, h: r.height, under: innerHeight - r.bottom, hit: [s.width, s.height] }; })()`);
          must(line.w === 36 && line.h === 4 && Math.abs(line.under - 5) <= 0.5 && line.hit[0] >= 72 && line.hit[1] >= 24, '细条的大小、位置不对', line);
          must((await still()) === before, `${name}：收起时内容挪了`, [before, await still()]);
          await picture(said.length);
          await untuck();
          await h.hover(400, 300);
          await sleep(300);
          must((await still()) === before, `${name}：放回时内容挪了`, [before, await still()]);
          must(JSON.stringify(await places()) === JSON.stringify(at), `${name}：按钮没回到原位`, [at, await places()]);
          said.push(name);
        }
      } finally {
        await restore();
      }
      await tools.corners();
      return `${said.join('、')}：收起、放回，内容和按钮都没动`;
    }],
    ['chrome-tuck-key', '⌘\\ 收、放', async () => {
      await tools.closeAll();
      try {
        await shortcut();
        await until('⌘\\ 收起了', tucked);
        await shortcut();
        await until('⌘\\ 放回来了', out);
      } finally {
        await restore();
      }
      return '按一下整套收起，再按整套回来';
    }],
    ['chrome-tuck-reopen', '收着的，重新打开还收着', async () => {
      await tools.closeAll();
      try {
        await tuck();
        // 记到模块里是发出去就不等的。
        await sleep(800);
        await reload();
        await until('还收着', tucked);
      } finally {
        await restore();
      }
      await sleep(800);
      await reload();
      await until('放回来以后重新打开是放着的', async () => (await tools.has('.ca-chrome .cc-tr [data-id="comments"]')) && (await out()));
      return '收着重开还收着；放回来再开是放着的';
    }],
    ['chrome-tuck-old', '收着时看旧版本：左上、右上自己出来，⌘\\ 能收能放，看现在的以后照旧收着', async () => {
      await tools.closeAll();
      const press = (selector) => ev(`${node(selector)}.click()`);
      const top = async () => [!(await gone('.cc-tl')), !(await gone('.cc-tr'))].join();
      let undo;
      try {
        undo = await older();
        await tuck();
        // 收着时左上点不到：直接派一下点击开名字那一层。
        await press('[data-opens="name"]');
        await until('旧版本那几行出来了', () => ev(`Boolean(${node('.cc-versions > :nth-child(2)')})`), 8000);
        // 第一行是现在这一版，点它不算看旧版本。
        await press('.cc-versions > :nth-child(2)');
        await until('看旧版本那一条出来了', () => tools.has('.ca-chrome .cc-bar [data-id="leave"]'), 8000);
        await until('左上、右上自己出来', async () => (await top()) === 'true,true', 3000);
        must(!(await tools.has('.ca-chrome [data-id="show"]')), '看旧版本时还有细条', null);
        await shortcut();
        await until('⌘\\ 收起两角', async () => (await top()) === 'false,false', 3000);
        await shortcut();
        await until('⌘\\ 放回两角', async () => (await top()) === 'true,true', 3000);
        await h.click('.ca-chrome [data-id="leave"]');
        await until('看现在的以后照旧收着', tucked, 8000);
      } finally {
        if (await tools.has('.ca-chrome .cc-bar [data-id="leave"]')) await h.click('.ca-chrome [data-id="leave"]');
        await restore();
        // 后面的步骤用同一份文件。
        await undo?.();
      }
      return '进旧版本两角出来、⌘\\ 收放两角、回到现在又收着';
    }],
    ['chrome-tuck-said', '收着时出了要人知道的事：只有左上自己出来，说完收回去', async () => {
      await tools.closeAll();
      let words;
      try {
        await tuck();
        h.offline(true);
        words = await until('左上自己出来、写着话', async () => !(await gone('.cc-tl'))
          && ev(`(() => { const box = ${node('.cc-problem')}; return box && !box.hidden ? box.querySelector('.cc-what').textContent : ''; })()`), 15_000);
        must((await gone('.cc-tr')) && (await gone('.cc-bar')), '别的两块也出来了', words);
        h.offline(false);
        await until('说完收回去', tucked, 30_000);
      } finally {
        h.offline(false);
        await until('连上了', () => ev(`(() => { const box = ${node('.cc-problem')}; return !box || box.hidden; })()`), 30_000);
        await restore();
      }
      return `「${words}」时左上自己出来，连上后收回去`;
    }],
    ['chrome-tuck-late', '收着重新打开、批注来得慢：早就答过的不说成「助手回了一句」，之后真回了一句才说', async () => {
      await tools.closeAll();
      const news = () => tools.has('.ca-chrome .cc-news');
      const { reply, slow, undo } = await answered();
      let opened;
      try {
        await sleep(1800); // 刚答的那一句不算新来的
        await tuck();
        await sleep(800); // 收着没有是发出去就不等的
        slow(true);
        opened = reload();
        opened.catch(() => {});
        await until('先画出来了，还收着', () => tucked().catch(() => false), 15_000);
        await sleep(2500); // 清单取得慢，这中间什么都不说
        must(!(await news()), '批注还没到手就说有新的', null);
        slow(false);
        await opened;
        const count = () => ev(`Number(${node('[data-id="comments"]')}?.textContent.replace(/\\D/g, '') || 0)`);
        await until('批注到手了', async () => (await count()) > 0);
        const began = Date.now();
        while (Date.now() - began < 2000) {
          must(!(await news()), '把早就答过的说成新来的', await ev(`${node('.cc-news')}.textContent`));
          await sleep(100);
        }
        await reply();
        await until('这回是真的新来的', news, 6000);
      } finally {
        slow(false);
        await opened?.catch(() => {});
        // 那一句亮着时没有细条可点。
        await ev(`(() => { const { chrome } = window.__codaArtifacts; if (chrome.state.get().tucked) chrome.toggleTucked(); })()`);
        await until('回来了', out, 6000);
        await sleep(800); // 记下「没收着」也是发出去就不等的
        await undo?.();
      }
      return '清单晚到两秒半，不说；之后回了一句，说了';
    }],
  ];
}

/**
 * 顶上要一直挂着的那一条（连不上、没存上）只占内容那一半：右边停着面板时到面板的左沿为止，面板不动、最上面一行点得到；
 * 面板停在下面或收了，它占满整条。字放不下就折行，内容照新的高让开。`open()`、`shut()` 开、收右上的那一块。
 */
export async function barsBeside({ ev, until, sleep, shot }, { open, shut, block = 'tune' }) {
  const read = () => ev(`(() => {
    const of = (node) => { const { left, top, right, bottom, width } = node.getBoundingClientRect(); return { left, top, right, bottom, width }; };
    const hit = (x, y) => document.elementFromPoint(x, y);
    const bar = document.querySelector('#ca-gone'), panel = document.querySelector('.ca-chrome [data-block="${block}"]'), at = of(bar);
    const box = panel?.getClientRects().length ? of(panel) : null;
    return { page: innerWidth, bar: at, content: of(document.getElementById('root')).top, panel: box, dock: window.__codaArtifacts.chrome.layout.get().dock,
      free: box && [at.top + 4, (at.top + at.bottom) / 2, at.bottom - 4].every((y) => y < box.top || panel.contains(hit(box.left + 6, y)) && panel.contains(hit(box.right - 6, y))),
      buttons: [...bar.querySelectorAll('button')].every((one) => { const r = one.getBoundingClientRect(); return r.right <= at.right && one.contains(hit(r.x + r.width / 2, r.y + r.height / 2)); }),
      errors: window.__barErrors };
  })()`);
  /** 画过几帧：高变了，要到后一帧内容才跟着让；只等毫秒，机器忙时一帧都没画，两回读到的都是旧的。 */
  const frames = (n) => ev(`new Promise((done) => { const next = (left) => left ? requestAnimationFrame(() => next(left - 1)) : done(true); next(${n}); })`);
  /** 停稳了再量：隔几帧，两回读着一样。 */
  const steady = () => until('停稳了', async () => {
    await frames(4);
    const was = JSON.stringify(await read());
    await sleep(200);
    await frames(2);
    const now = await read();
    return JSON.stringify(now) === was && now;
  });
  const whole = (now) => now.bar.left === 0 && now.bar.right === now.page;
  // 摆的是「连不上」那一条：字写长一点，窄了要折行。
  const had = await ev(`(() => {
    const bar = document.querySelector('#ca-gone'), text = bar.querySelector('.ca-gone-text'), had = [bar.hidden, text.textContent];
    window.__barErrors = [];
    window.addEventListener('error', window.__barError = (event) => window.__barErrors.push(event.message));
    text.textContent = '这份文件已停止同步：模块不认它了。改的东西先留在这一页里，重新打开会从头载入，要的话先把字拷出来。'.repeat(2);
    bar.hidden = false;
    return had;
  })()`);
  try {
    const before = await steady();
    must(whole(before) && Math.abs(before.content - before.bar.bottom) <= 1, '没开面板时那一条应该占满，内容在它下面', before);
    await open();
    await until('面板停好了', async () => (await read()).panel);
    const beside = await steady();
    await shot('bars-beside');
    must(beside.buttons && beside.free, '那一条或面板上有点不到的', beside);
    must(Math.abs(beside.content - beside.bar.bottom) <= 1, '内容没有跟着让到它下面', beside);
    if (beside.dock === 'right') {
      must(beside.bar.left === 0 && Math.abs(beside.bar.right - beside.panel.left) <= 1, '那一条应该到面板的左沿为止', beside);
      must(beside.panel.top === 0, '面板应该不动', beside);
    } else must(whole(beside), '面板不在右边时那一条应该占满', beside);
    await shut();
    await until('面板收了', async () => !(await read()).panel);
    const after = await steady();
    must(whole(after) && after.bar.bottom === before.bar.bottom && after.content === before.content, '收了面板没有回到原样', [before, after]);
    must(after.errors.length === 0, '页面报了错', after.errors);
    return `没开时 ${before.bar.width} 宽；开着停在${beside.dock === 'right' ? '右边' : '下面'}，${beside.bar.width} 宽、${Math.round(beside.bar.bottom - beside.bar.top)} 高`;
  } finally {
    await ev(`(() => { const bar = document.querySelector('#ca-gone'); [bar.hidden, bar.querySelector('.ca-gone-text').textContent] = ${JSON.stringify(had)}; window.removeEventListener('error', window.__barError); })()`);
  }
}

const BARS = '顶上要一直挂着的那一条只占内容那一半：右边开着调整面板时到它的左沿为止，两边都点得到';
async function barsOver(h, tools, name) {
  await tools.closeAll();
  return barsBeside({ ...h, shot: () => h.shot(name) }, { open: () => h.click('.ca-chrome .cc-tr [data-id="tune"]'), shut: tools.closeAll });
}

/** 用真实的 DOM 验证输入法的按键和调整草稿的来回开合。 */
async function wishDraft(h, reload) {
  const tools = chromeTools(h);
  await tools.closeAll();
  await h.click('.ca-chrome .cc-tr [data-id="tune"]');
  const field = "document.querySelector('[data-tune-layer]')?.shadowRoot?.querySelector('.cds-tune-wish')";
  await h.until('调整草稿框', () => h.ev(`Boolean(${field})`));
  const put = (text) => `(() => {
    const field = ${field};
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(text)});
    field.dispatchEvent(new InputEvent('input', {bubbles:true, composed:true}));
    return field;
  })()`;
  await h.ev(`(() => {
    const field = ${put('留着的调整草稿')};
    field.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', keyCode:229, bubbles:true, composed:true, cancelable:true}));
    field.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', isComposing:true, bubbles:true, composed:true, cancelable:true}));
  })()`);
  must(await h.ev(`(${field})?.value === '留着的调整草稿'`), '组字按键收了输入框或提交了草稿', null);
  await h.click('.ca-chrome .cc-tr [data-id="comments"]');
  await tools.wait('收到批注列表', '.ca-chrome [data-block="comments"]');
  await h.click('.ca-chrome .cc-tr [data-id="tune"]');
  await h.until('重新打开留着草稿', () => h.ev(`(${field})?.value === '留着的调整草稿'`));
  await h.click('.ca-chrome [data-id="close-block"]');
  await reload();
  // 载入的幕布撤了才点得到。
  await h.until('重载后的调整按钮点得到', () => h.ev(`(() => { const n = document.querySelector('.ca-chrome .cc-tr [data-id="tune"]'), r = n?.getBoundingClientRect(); return Boolean(r?.width) && n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`));
  await h.click('.ca-chrome .cc-tr [data-id="tune"]');
  await h.until('重载后仍有调整草稿', () => h.ev(`(${field})?.value === '留着的调整草稿'`), 3500);
  // 清掉：留着的话，后面的步骤换到别的文件时顶上一直挂着「有没交上的字」那一条，占一截高度。
  await h.ev(`void ${put('')}`);
  await h.until('清掉了', () => h.ev(`(${field})?.value === ''`));
  await h.click('.ca-chrome [data-id="close-block"]');
  return '组字键留给输入法，切去批注和重载后草稿都还在';
}

/**
 * 打开一条批注的调整面板（三个测试台的检查都叫它）。有没采纳的面板时标记点一下直接开；采纳过的标记是批注的样子，
 * 从右上「调整」进，几块时再按名字（`proposal`：这一块的编号）。`press(选择器)`、`has(选择器)` 要能穿进批注层的 shadow root。
 */
export async function openTunePanel({ press, has, until }, format, thread, proposal = null) {
  const pin = `${format === 'board' ? `[data-comment-pin="${thread}"]` : `[data-mark="${thread}"]`}[data-opens="tune"]`;
  let tries = 0;
  // 清单刚到、标记还没换样子：等一会儿。
  await until('能开面板', async () => (await has(pin)) || (tries += 1) > 20);
  if (await has(pin)) await press(pin);
  else {
    if (!(await has('[data-tune-panel]'))) await press('.ca-chrome .cc-tr [data-id="tune"]');
    const tab = `.ca-chrome [data-block="tune"] [data-id="${proposal}"]`;
    if (proposal && (await has(tab))) await press(tab);
  }
  await until('面板开了', () => has('[data-tune-panel]'));
}

/** 手指从 (x, y) 拖过 (dx, dy)；`lift` 为假时按着不放。 */
export async function drag(h, x, y, dx, dy, lift = true) {
  await h.touch('touchStart', [{ x, y }]);
  for (let n = 1; n <= 6; n += 1) await h.touch('touchMove', [{ x: x + (dx * n) / 6, y: y + (dy * n) / 6 }]);
  if (lift) await h.touch('touchEnd', []);
}

/** 手指点一下（鼠标的点不产生触摸事件，「点空白」只认触摸）。按下、抬起连着发：等按下的回执再抬，机器忙时就成了按住不放。 */
export async function fingerTap(h, x, y) {
  await Promise.all([h.touch('touchStart', [{ x, y }]), h.touch('touchEnd', [])]);
}

export const away = (h) => h.ev(`Boolean(document.querySelector('.ca-chrome.cc-away'))`);

/**
 * 文档。`harness-markdown.mjs` 给的那套工具：`mode(看法)` 经底边切，`open(正文)` 换一份新文件并回答文件名，
 * `text()` 是编辑区里的字，`type`、`caret` 同白板测试台的意思，`onDisk(文件名)` 读盘。回答 [名字, 标题, 做什么] 的清单。
 */
export function docChromeChecks(h) {
  const { ev, until, sleep, IOS, open, mode, caret, type, text, shot, remark, agent } = h;
  const tools = chromeTools(h);
  const narrow = () => ev('innerWidth < 640');
  const DOC = '# 发布计划\n\n第一段。\n\n第二段。\n';
  const enabled = () => ev(`['undo', 'redo'].map((id) => document.querySelector('.ca-chrome .cc-bar [data-id="' + id + '"]')?.disabled ?? null).join()`);

  return [
    ['chrome-corners', '外框四个地方：顶上那一行没了，左上右上和底边不打架，点得到', async () => {
      await open(DOC);
      await mode('预览');
      const b = await tools.corners();
      await shot('chrome-corners');
      await mode('编辑');
      return `页面 ${b.page.w}×${b.page.h}，内容 ${b.root.w}×${b.root.h}，${IOS ? '右下「编辑」' : `底边 ${b.bar.w}×${b.bar.h}`}`;
    }],
    ['chrome-bar', `预览｜编辑和撤销、重做在${IOS ? '右下和贴着键盘那一排' : '底边'}`, async () => {
      await tools.closeAll();
      await open(DOC);
      await mode('预览');
      if (IOS) {
        must(await tools.has('.ca-chrome .cc-plus [data-id="edit"]') && !(await tools.has('.ca-chrome .cc-bar')), '预览时应该只有右下「编辑」', null);
      }
      await mode('编辑');
      await until('撤销、重做都灰着', async () => (await enabled()) === 'true,true');
      await caret('第一段');
      await type('先打的');
      await until('能撤了', async () => (await enabled()) === 'false,true');
      await h.click('.ca-chrome .cc-bar [data-id="undo"]');
      await until('撤掉了', async () => !(await text()).includes('先打的'));
      must(await ev(`document.activeElement?.classList.contains('cm-content')`), '按底边的键，正文丢了焦点', null);
      await h.click('.ca-chrome .cc-bar [data-id="redo"]');
      await until('做回来了', async () => (await text()).includes('第一段先打的'));
      await shot('chrome-bar');
      return '打字后撤销、重做生效，正文没丢焦点';
    }],
    ['chrome-name', '左上名字：点开是文件名、位置、全部文件', async () => {
      await tools.closeAll();
      const name = await open(DOC);
      return tools.nameLayer(name);
    }],
    ['chrome-comments', '右上批注：列表停进临时的一块，内容让位', async () => {
      await tools.closeAll();
      await open(DOC);
      const seen = await tools.comments(await narrow());
      await shot('chrome-comments-after');
      return seen;
    }],
    ['chrome-bars', BARS, async () => {
      await tools.closeAll();
      await open(DOC);
      return barsOver(h, tools, 'chrome-bars');
    }],
    ['chrome-fix-wish', '调整草稿留在当前文件，组字时按键不收面板', async () => {
      const name = await open(DOC);
      return wishDraft(h, () => h.reload(name));
    }],
    // 手指下卡片停在底下，不贴着那段字。
    ...(IOS ? [] : [['chrome-card-foot', '批注的那段字压在底边条下面时，点图钉照样看得见气泡', async () => {
      await tools.closeAll();
      await open(`# 长文\n\n${Array.from({ length: 80 }, (_, n) => `第 ${n + 1} 段。`).join('\n\n')}\n`, { shown: null });
      // 编辑器只画看得见的那几行：先滚到那一段。
      await until('第 40 段画出来了', () => ev(`(() => { const lines = () => [...document.querySelectorAll('.cm-line')];
        const line = lines().find((one) => one.textContent === '第 40 段。');
        if (!line) { document.querySelector('.cm-scroller').scrollTop += 300; return false; }
        line.scrollIntoView({ block: 'center' }); return true; })()`));
      await sleep(200);
      await remark('第 40 段', '压在底边下面');
      await mode('预览');
      await tools.closeAll();
      const spot = () => ev(`(() => { const box = document.querySelector('[data-md-marks]')?.shadowRoot?.querySelector('[data-mark]')?.getBoundingClientRect();
        return box?.width ? { x: box.x + box.width / 2, y: box.y + box.height / 2, height: innerHeight } : null; })()`);
      const before = await until('批注标记出来了', spot);
      await ev(`document.querySelector('.md-preview').scrollTop += ${before.y - (before.height - 30)}`);
      await sleep(400);
      const mark = await until('批注标记挪到底边', spot);
      must(mark.y > mark.height - 56, '标记没挪进底边那一条', mark);
      await h.press(mark.x, mark.y);
      const card = () => ev(`(() => { const node = document.querySelector('[data-comment-near-layer]')?.shadowRoot?.querySelector('[data-comment-card]');
        if (!node) return null; const box = node.getBoundingClientRect(); return { shown: getComputedStyle(node).visibility, top: box.top, bottom: box.bottom, height: innerHeight }; })()`);
      await until('气泡开了', async () => Boolean(await card()), 3000);
      // 卡片先画出来、后摆位置。
      await sleep(400);
      const seen = await card();
      must(seen.shown === 'visible', '气泡开了却看不见', seen);
      must(seen.top >= 0 && seen.bottom <= seen.height - 56, '气泡没摆在底边条上面', seen);
      await h.escape();
      return `标记在 y=${Math.round(mark.y)}（页高 ${mark.height}），气泡到 ${Math.round(seen.bottom)}`;
    }]]),
    ['chrome-fix-find', '查找开着时，点批注标记换到该条批注', async () => {
      await open(DOC);
      await remark('第一段', '打开这条批注');
      await mode('预览');
      await tools.closeAll();
      const command = `dispatchEvent(new KeyboardEvent('keydown', { key:'f', ctrlKey:true, bubbles:true, cancelable:true }))`;
      await ev(command);
      await tools.wait('查找框开了', '.md-find input');
      const mark = await until('批注标记的位置', () => ev(`(() => {
        const rail = document.querySelector('[data-md-marks]');
        const box = rail?.shadowRoot?.querySelector('[data-mark]')?.getBoundingClientRect();
        return box?.width ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
      })()`));
      await h.press(mark.x, mark.y);
      await tools.wait('查找框已收起', '.md-find input', false);
      await until('批注卡已打开', () => ev(`Boolean(document.querySelector('[data-comment-near-layer]')?.shadowRoot?.querySelector('[data-comment-card]'))`));
      await h.escape();
      return '查找框关闭，贴边位置换成指定的批注卡';
    }],
    ...(IOS ? [['chrome-swipe', '划一下左上、右上、右下让开，停下、往回滚、滚到顶都不自己回来；点空处出来，再点不收', async () => {
      await tools.closeAll();
      await open(`# 长文\n\n${Array.from({ length: 80 }, (_, n) => `第 ${n + 1} 段。`).join('\n\n')}\n`, { shown: null });
      await mode('预览');
      const { w, h: height } = (await tools.boxes()).page;
      const x = w / 2;
      const y = Math.round(height / 2);
      must(!(await tools.has('.ca-chrome .cc-strip')), 'iPhone 上出了细条', null);
      const top = () => ev(`document.querySelector('.md-preview').scrollTop`);
      // 手指甩出去的惯性还在滚时按一下是刹车不算点：等正文停稳了再点。
      const rested = () => until('正文滚停了', async () => { const was = await top(); await sleep(400); return (await top()) === was; });
      await drag(h, x, y, 0, -200);
      await until('划一下藏起来了', () => away(h), 3000);
      await rested();
      await sleep(2000);
      must(await away(h), '停下来自己回来了', null);
      await drag(h, x, y, 0, 120);
      await rested();
      must(await away(h), '往回滚自己回来了', null);
      await ev(`document.querySelector('.md-preview').scrollTop = 0`);
      await sleep(600);
      must(await away(h), '滚到顶自己回来了', null);
      await shot('chrome-swipe-away');
      await fingerTap(h, x, y);
      await until('点空处出来了', async () => !(await away(h)), 2000);
      await sleep(300);
      await fingerTap(h, x, y);
      await sleep(600);
      must(!(await away(h)), '再点一下把四角收起来了', null);
      await mode('编辑');
      return '划了藏；等 2 秒、往回滚、滚到顶都还藏着；点空处出来，再点不收';
    }], ['chrome-tap-edit', '编辑时点正文只放光标：露着的还露着，藏着的还藏着；点「完成」四角回来', async () => {
      await tools.closeAll();
      await open(`# 长文\n\n${Array.from({ length: 80 }, (_, n) => `第 ${n + 1} 段。`).join('\n\n')}\n`, { shown: null });
      await mode('编辑');
      const { w, h: height } = (await tools.boxes()).page;
      const x = w / 2;
      const y = Math.round(height / 2);
      const caretLine = () => ev(`(() => { const node = getSelection().anchorNode; return (node?.nodeType === 3 ? node.parentElement : node)?.closest('.cm-line')?.textContent ?? ''; })()`);
      /** 点中间往下的第一行字，等光标落到那一行。 */
      const tapLine = async () => {
        const spot = await ev(`(() => { const line = [...document.querySelectorAll('.cm-line')].find((one) => one.textContent && one.getBoundingClientRect().top >= innerHeight / 2);
          const box = line.getBoundingClientRect(); return { x: Math.round(box.x + 30), y: Math.round(box.y + box.height / 2), text: line.textContent }; })()`);
        await fingerTap(h, spot.x, spot.y);
        await until('光标放到点的那一行', async () => (await caretLine()) === spot.text, 3000);
        await sleep(300);
      };
      must(!(await away(h)), '一进编辑四角就藏着', null);
      await tapLine();
      must(!(await away(h)), '编辑时点正文把四角收起来了', null);
      await drag(h, x, y, 0, -200);
      await until('划一下藏起来了', () => away(h), 3000);
      must(await tools.has('.ca-chrome .cc-bar [data-id="done"]'), '编辑时划走以后没有「完成」可点', null);
      const top = () => ev(`document.querySelector('.cm-scroller').scrollTop`);
      await until('正文滚停了', async () => { const was = await top(); await sleep(400); return (await top()) === was; });
      await tapLine();
      must(await away(h), '编辑时点正文把四角叫出来了', null);
      await h.click('.ca-chrome .cc-bar [data-id="done"]');
      await until('点「完成」四角回来', async () => !(await away(h)), 3000);
      return '露着点一下还露着，藏着点一下还藏着，光标跟着走；点「完成」四角回来';
    }], ['chrome-tap-own', '藏着时点勾选框、链接、批注标记不出来，点正文出来；气泡开着时点正文，收气泡的同一下就出来', async () => {
      await tools.closeAll();
      await open(`# 清单\n\n引子在这里。\n\n- [ ] 买纸\n\n[跳到清单](#list)\n\n收尾一段。\n`, { shown: null });
      await remark('引子在这里', '能不能短一点');
      await mode('预览');
      /** 画面上第一个 `selector`（影子树里的也找）的中心。 */
      const spot = (selector) => until(`画面上有 ${selector}`, () => ev(`(() => {
        const find = (root) => [...root.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.getClientRects().length)
          ?? [...root.querySelectorAll('*')].reduce((found, one) => found ?? (one.shadowRoot ? find(one.shadowRoot) : null), null);
        const box = find(document)?.getBoundingClientRect();
        return box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : null;
      })()`), 3000);
      const { w, h: height } = (await tools.boxes()).page;
      const hide = async () => {
        await drag(h, w / 2, Math.round(height / 2), -80, 0);
        await until('划一下藏起来了', () => away(h), 2000);
        await sleep(400);
      };
      const cardGone = () => until('批注气泡收起', () => ev(`(() => { const has = (root) => Boolean(root.querySelector('[data-comment-card]')) || [...root.querySelectorAll('*')].some((one) => one.shadowRoot && has(one.shadowRoot)); return !has(document); })()`), 3000);
      const tap = async (selector) => {
        const at = await spot(selector);
        await fingerTap(h, at.x, at.y);
        await sleep(600);
        return !(await away(h));
      };
      for (const [what, selector] of [['勾选框', '.md-preview .md-check'], ['链接', '.md-preview a'], ['批注标记', '[data-mark]']]) {
        await hide();
        must(!(await tap(selector)), `点${what}把四角叫出来了`, null);
      }
      await spot('[data-comment-card]');
      must(await tap('.md-preview h1'), '收气泡的那一下没把四角叫出来', null);
      await cardGone();
      await hide();
      must(await tap('.md-preview h1'), '点正文没叫出来', null);
      must(await tap('.md-preview h1'), '再点正文又藏起来了', null);
      return '勾选框、链接、批注标记点了不出来；气泡开着时点正文一下收气泡、四角出来；正文点一下出来、再点不收';
    }], ['chrome-swipe-said', '藏着时出了「没存上」这类要人知道的话：名字照样出来', async () => {
      await tools.closeAll();
      await open(DOC);
      await mode('预览');
      const { w, h: height } = (await tools.boxes()).page;
      await drag(h, w / 2, Math.round(height / 2), -80, 0);
      await until('划一下藏起来了', () => away(h), 2000);
      try {
        h.offline(true);
        const words = await until('左上自己出来、写着话', () => ev(`(() => { const box = document.querySelector('.ca-chrome .cc-problem');
          return box && !box.hidden && getComputedStyle(box).visibility !== 'hidden' && Number(getComputedStyle(box.closest('.cc-tl')).opacity) > 0.5 ? box.querySelector('.cc-what').textContent : ''; })()`), 15_000);
        return `藏着时出了「${words}」，名字那一块照样看得见`;
      } finally {
        h.offline(false);
        await until('连上了', () => ev(`(() => { const box = document.querySelector('.ca-chrome .cc-problem'); return !box || box.hidden; })()`), 30_000);
        const { w: wide, h: tall } = (await tools.boxes()).page;
        await fingerTap(h, wide / 2, Math.round(tall / 2));
      }
    }]] : []),
    ...(IOS ? [] : [['chrome-tuck-caret', '收着写东西：光标走到标题、粗体、列表、链接里，底边都不出来', async () => {
      await tools.closeAll();
      await open('普通一段。\n\n# 标题行\n\n这里有**粗体字**在。\n\n- 列表项\n\n[链接字](https://a.example/)\n', { shown: null });
      await mode('编辑');
      const look = () => ev(`(() => { const q = (one) => document.querySelector('.ca-chrome ' + one); return { bar: getComputedStyle(q('.cc-bar')).visibility !== 'hidden', strip: q('[data-id="show"]').getClientRects().length > 0,
        lit: ['heading', 'bold', 'list', 'link'].filter((id) => q('.cc-bar :is([data-id="' + id + '"], [data-opens="' + id + '"])')?.classList.contains('cc-on')).join() }; })()`);
      const lit = [];
      try {
        await caret('普通一段');
        await h.click('.ca-chrome [data-id="tuck"]');
        await until('收起了', async () => { const now = await look(); return !now.bar && now.strip; });
        for (const [word, id] of [['标题行', 'heading'], ['粗体字', 'bold'], ['列表项', 'list'], ['链接字', 'link'], ['普通一段', '']]) {
          await caret(word);
          await until(`光标到了「${word}」`, async () => (await look()).lit === id, 3000);
          await sleep(500); // 滑出来、滑回去的那一下走完
          const now = await look();
          must(!now.bar && now.strip, `光标在「${word}」里，底边出来了`, now);
          if (id) lit.push(id);
        }
      } finally {
        await ev(`(() => { const { chrome } = window.__codaArtifacts; if (chrome.state.get().tucked) chrome.toggleTucked(); })()`);
      }
      return `${lit.join('、')} 依次亮过，底边一直收着`;
    }]]),
    ...(() => {
      const LONG = `# 长文\n\n${Array.from({ length: 80 }, (_, n) => `第 ${n + 1} 段。`).join('\n\n')}\n`;
      let name;
      // 正文里一样东西现在在哪：看得见的那一块滚动框里中间那一行。
      const anchor = () => ev(`(() => { const box = document.querySelector('.md-preview:not([hidden])'); const r = box.getBoundingClientRect();
        const line = [...box.querySelectorAll('p, h1')].find((one) => one.getBoundingClientRect().top > r.top + r.height / 3);
        const at = line.getBoundingClientRect(); return [line.textContent, Math.round(at.x), Math.round(at.y), Math.round(box.scrollTop)]; })()`);
      const at = (scroll) => async () => {
        name = await open(LONG, { shown: null });
        await mode('预览');
        await ev(`document.querySelector('.md-preview').scrollTop = ${scroll}`);
        await sleep(300);
      };
      const answered = async () => {
        name = await open('# 一\n\n第一段。\n\n第二段。\n', { shown: null });
        const thread = await remark('第一段', '问一句');
        await h.reply(name, thread, '早就答过了');
        return { reply: () => h.reply(name, thread, '又回了一句'), slow: h.slowComments };
      };
      return tuckChecks(h, tools, { answered, anchor, reload: () => h.reload(name), views: [['开头', at(0)], ['读到中间', at(900)]], picture: (n) => shot(`chrome-tucked-${n}`), older: async () => {
        await agent(name, '第 70 段。', '第 70 段，改过。');
        return () => agent(name, '第 70 段，改过。', '第 70 段。');
      } });
    })(),
    ...(IOS ? [['chrome-swipe-flick', '快划的最后一段只在抬手时报到：露着的划得掉，藏着的划不出来', async () => {
      await tools.closeAll();
      await open(DOC);
      await mode('预览');
      // 调试协议的抬手只能停在最后一次移动的地方，摆不出这个先后：在页面里自己派触摸事件。
      const flick = () => ev(`(() => {
        const target = [...document.querySelectorAll('.md-preview:not([hidden]) p')].find((one) => one.getClientRects().length);
        const x = target.getBoundingClientRect().x + 20;
        const send = (type, y) => {
          const touch = new Touch({ identifier: 91, target, clientX: x, clientY: y });
          const held = type === 'touchend' ? [] : [touch];
          target.dispatchEvent(new TouchEvent(type, { bubbles: true, composed: true, cancelable: true, touches: held, targetTouches: held, changedTouches: [touch] }));
        };
        send('touchstart', 400);
        send('touchmove', 396);
        send('touchend', 382);
      })()`);
      must(!(await away(h)), '开头就藏着', null);
      await flick();
      await until('露着的划掉了', () => away(h), 2000);
      await sleep(400);
      await flick();
      await sleep(600);
      must(await away(h), '藏着的又被划出来了', null);
      const at = await ev(`(() => { const r = document.querySelector('.md-preview:not([hidden]) h1').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
      await fingerTap(h, at.x, at.y);
      await until('短短一点照样叫出来', async () => !(await away(h)), 2000);
      return '最后一段 14px 只在抬手时报到：划得掉、划不出来；点一下照样出来';
    }]] : [['chrome-tuck-strip', '收着时助手回一句，那一句缩回细条以后点它：开的是那一条批注', async () => {
      await tools.closeAll();
      const name = await open(DOC);
      await remark('第一段', '问第一处');
      const second = await remark('第二段', '问第二处');
      await mode('预览');
      /** 气泡里的字（影子树里的也找）。 */
      const card = () => ev(`(() => { const find = (root) => root.querySelector('[data-comment-card]') ?? [...root.querySelectorAll('*')].reduce((found, one) => found ?? (one.shadowRoot ? find(one.shadowRoot) : null), null); return find(document)?.textContent ?? ''; })()`);
      const sentence = () => tools.has('.ca-chrome .cc-news');
      try {
        await tools.closeAll();
        await h.click('.ca-chrome [data-id="tuck"]');
        await until('收起了', () => tools.has('.ca-chrome [data-id="show"]'));
        await h.reply(name, second, '第二处答好了');
        await until('那一句出来了', sentence, 8000);
        await until('缩回细条', async () => !(await sentence()) && (await tools.has('.ca-chrome .cc-strip > .cc-strip-dot')), 9000);
        await sleep(300);
        await shot('chrome-tuck-strip-dot');
        await h.click('.ca-chrome [data-id="show"]');
        await until('开的是第二条', async () => (await card()).includes('第二处答好了'), 6000);
        must(!(await card()).includes('问第一处'), '开错了一条', await card());
        must(!(await tools.has('.ca-chrome [data-block="comments"]')), '开了整列', null);
      } finally {
        if (await tools.has('.ca-chrome [data-id="show"]')) await ev('window.__codaArtifacts.chrome.toggleTucked()');
        await tools.closeAll();
        await sleep(800); // 记下「没收着」是发出去就不等的
      }
      return '缩回以后点带蓝点的细条：整套回来，开着第二处那一条';
    }], ['chrome-tuck-narrow', 'Mac 窗口缩到 560：全部批注、调整停在底部时收起、再展开，内容高度不变，细条点得到', async () => {
      await tools.closeAll();
      const name = await open(DOC);
      const thread = await remark('第一段', '能不能短一点');
      await h.propose(name, thread);
      await mode('预览');
      const height = async () => (await tools.boxes()).root.h;
      // 调整那一块画得晚：隔一会儿两回读着一样才算停稳。
      const steady = () => until('内容高度停稳', async () => {
        const was = await height();
        await sleep(300);
        return (await height()) === was && was;
      });
      const strip = () => ev(`(() => { const n = document.querySelector('.ca-chrome [data-id="show"]'), r = n?.getBoundingClientRect();
        return Boolean(r?.width) && n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height - 6)); })()`);
      const seen = [];
      try {
        await h.resize(560);
        await sleep(500);
        for (const block of ['comments', 'tune']) {
          await tools.closeAll();
          await h.click(`.ca-chrome .cc-tr [data-id="${block}"]`);
          await until(`${block} 停在底下`, () => ev(`Boolean(document.querySelector('.ca-chrome [data-block="${block}"].cc-dock-bottom'))`));
          const open560 = await steady();
          await shot(`chrome-tuck-narrow-${block}-open`);
          // 窄窗里末尾那一颗可能要横着滑过去才看得见。
          await ev(`document.querySelector('.ca-chrome [data-id="tuck"]').scrollIntoView({ inline: 'end', block: 'nearest' })`);
          await h.click('.ca-chrome [data-id="tuck"]');
          await until('细条点得到', strip, 4000);
          const shut = await steady();
          must(shut === open560, `${block}：收起以后内容高度变了`, [open560, shut]);
          must(await tools.has(`.ca-chrome [data-block="${block}"]`), `${block}：收起把面板关了`, null);
          await shot(`chrome-tuck-narrow-${block}-shut`);
          await h.click('.ca-chrome [data-id="show"]');
          await until('回来了', async () => !(await tools.has('.ca-chrome [data-id="show"]')), 6000);
          const back = await steady();
          must(back === open560, `${block}：展开以后内容高度变了`, [open560, back]);
          seen.push(`${block} ${open560}`);
        }
      } finally {
        if (await tools.has('.ca-chrome [data-id="show"]')) await ev('window.__codaArtifacts.chrome.toggleTucked()');
        await tools.closeAll();
        await h.resize();
        await sleep(800); // 记下「没收着」是发出去就不等的
      }
      return `内容高度收起、展开前后一样（${seen.join('、')}）`;
    }]]),
  ];
}

/** 白板。`harness.mjs` 给的那套工具。 */
export async function boardChromeSteps(harness) {
  const { evaluate, view, step, until, sleep, mouseClick, mouseDrag, center, exposed, shot, cdp, viewInput, IOS, moduleDoc, shownIds, reloadView, offline, write } = harness;
  const ev = (code) => evaluate(view(), code);
  const h = {
    ev, until, sleep, IOS, shot, offline,
    hover: (x, y) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, viewInput()),
    click: async (selector) => mouseClick(await center(selector)),
    press: (x, y) => mouseClick({ x, y }),
    escape: async () => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, viewInput());
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, viewInput());
    },
    touch: (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints }, viewInput()),
    /** 往有焦点的框里打字；`key` 是按一下键（退格）。 */
    type: (text) => cdp.send('Input.insertText', { text }, viewInput()),
    key: async (key, code, keyCode) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode }, viewInput());
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode }, viewInput());
    },
  };
  const tools = chromeTools(h);
  const narrow = await ev('innerWidth < 640');

  await step('chrome-corners', '外框四个地方：顶上那一行没了，左上右上和底边不打架，点得到', async () => {
    await until('外框画出来了', () => tools.has('.ca-chrome .cc-tr [data-id="comments"]'));
    const b = await tools.corners();
    await shot('chrome-corners.png');
    return `页面 ${b.page.w}×${b.page.h}，内容 ${b.root.w}×${b.root.h}，${IOS ? '右下 ＋' : `底边 ${b.bar.w}×${b.bar.h}`}`;
  });

  await step('chrome-bar', `撤销、重做、看全部${IOS ? '在右下 ＋ 里' : '在底边'}`, async () => {
    await tools.closeAll();
    const reach = async (id) => {
      if (IOS && !(await tools.has('.ca-chrome [data-layer="add"]'))) {
        await h.click('.ca-chrome .cc-plus [data-opens="add"]');
        await tools.wait('＋ 那一层开了', '.ca-chrome [data-layer="add"]');
        await tools.centred(); // 这时右下那一颗是 ×
      }
      await h.click(`.ca-chrome ${IOS ? '[data-layer="add"]' : '.cc-bar'} [data-id="${id}"]`);
    };
    const ids = await shownIds();
    const id = ids.includes('e4') ? 'e4' : ids[0];
    const path = `elements/${id}`;
    const before = JSON.stringify(await moduleDoc(path));
    const at = await center(`#root [data-wb-id="${id}"]`);
    await mouseDrag(at, 0, -24);
    await until('拖动写进了模块', async () => JSON.stringify(await moduleDoc(path)) !== before);
    if (IOS) {
      await tools.wait('刚改过，出撤销那一条', '.ca-chrome .cc-undo:not([hidden])');
      const strip = await ev(`(() => { const r = document.querySelector('.ca-chrome .cc-undo').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight }; })()`);
      must(strip.top > strip.h / 2 && strip.bottom <= strip.h && strip.left < strip.w / 2, '撤销那一条应在左下', strip);
    }
    await sleep(300);
    await reach('undo');
    await until('撤销写进了模块', async () => JSON.stringify(await moduleDoc(path)) === before);
    await reach('redo');
    await until('重做写进了模块', async () => JSON.stringify(await moduleDoc(path)) !== before);
    await reach('undo');
    await until('再撤销', async () => JSON.stringify(await moduleDoc(path)) === before);
    const zoom = () => ev(`document.querySelector('#root [data-wb-id="${id}"]').getBoundingClientRect().width`);
    const fitted = await zoom();
    await ev(`dispatchEvent(new Event('resize'))`);
    await reach('fit');
    await tools.closeAll();
    return `拖动后撤销、重做、撤销都写进了模块；看全部后元素宽 ${Math.round(await zoom())}（之前 ${Math.round(fitted)}）`;
  });

  if (!IOS) {
    await step('chrome-fade', '底边那一条放不下、能横着滑时，还能滑的那一头渐隐', async () => {
      await tools.closeAll();
      const read = () => ev(`(() => { const bar = document.querySelector('.ca-chrome .cc-bar'); return { left: bar.classList.contains('cc-more-l'), right: bar.classList.contains('cc-more-r'),
        fade: [getComputedStyle(bar, '::before').opacity, getComputedStyle(bar, '::after').opacity].join(), over: bar.scrollWidth - bar.clientWidth }; })()`);
      const set = (width, at) => ev(`(() => { const bar = document.querySelector('.ca-chrome .cc-bar'); bar.style.maxWidth = ${JSON.stringify(width)}; bar.scrollLeft = ${at}; bar.dispatchEvent(new Event('scroll')); })()`);
      const settle = async (what, want) => until(what, async () => {
        const now = await read();
        return now.fade === want && now;
      }, 3000);
      try {
        must((await read()).fade === '0,0', '放得下时不该有渐隐', await read());
        await set('60px', 0);
        const start = await settle('在开头：只有右边渐隐', '0,1');
        must(start.over > 0 && !start.left && start.right, '开头的样子不对', start);
        await set('60px', 10000);
        await settle('滑到头：只有左边渐隐', '1,0');
      } finally {
        await set('', 0);
      }
      await settle('放得下了就没有', '0,0');
      return '放得下时没有；放不下时开头只有右边、滑到头只有左边';
    });
  }
  await step('chrome-layer', '层开着时办完一件事照新的画；变灰的写明原因', async () => {
    await tools.closeAll();
    const low = await ev(`(() => { window.__codaArtifacts.chrome.hint('试一句'); const r = document.querySelector('.ca-chrome .cc-hint').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; })()`);
    must(low.bottom > low.h / 2 && low.bottom <= low.h, '提示应在下方', low);
    await ev(`(() => {
      let count = 0, ink = 'a';
      window.__codaArtifacts.chrome.menu({ x: 40, y: 120 }, () => [[
        { kind: 'swatches', id: 'probe-ink', label: '颜色', value: ink, options: [{ value: 'a', label: '甲', css: '#e5484d' }, { value: 'b', label: '乙', css: '#3e63dd' }], pick: (next) => { ink = next; } },
        { kind: 'act', id: 'probe-count', label: '加一 ' + count, run: () => { count += 1; } },
        { kind: 'act', id: 'probe-off', label: '整理', disabled: '先选中两样', run: () => {} },
      ]]);
    })()`);
    await tools.wait('那一层开了', '.ca-chrome [data-layer="menu"]');
    const off = await ev(`(() => { const n = document.querySelector('.ca-chrome [data-layer] [data-id="probe-off"]'); return [n.disabled, n.title, n.getAttribute('aria-description'), n.getAttribute('aria-label')]; })()`);
    must(off.join() === 'true,先选中两样,先选中两样,整理', '变灰的那一颗没写原因', off);
    await h.click('.ca-chrome [data-layer] [data-value="b"]');
    await until('选中的颜色跟着换了', () => ev(`document.querySelector('.ca-chrome [data-layer] [data-value="b"]')?.getAttribute('aria-pressed') === 'true'`), 3000);
    await h.click('.ca-chrome [data-layer] [data-id="probe-count"]');
    await until('字照新的画了', () => ev(`document.querySelector('.ca-chrome [data-layer] [data-id="probe-count"]')?.textContent === '加一 1'`), 3000);
    await h.escape();
    await tools.wait('收掉了', '.ca-chrome [data-layer]', false);
    return '色点换了选中、按钮换了字；灰的那颗悬停和读屏都说得出原因';
  });

  await step('chrome-name', '左上名字：点开是文件名、位置、全部文件', () => tools.nameLayer('sample.board.json'));
  await step('chrome-comments', '右上批注：列表停进临时的一块，内容让位', () => tools.comments(narrow));

  await step('chrome-count', '按着右上「批注」时条数正好变了：松手照样打开', async () => {
    await tools.closeAll();
    const made = [await harness.remarked('先有一条')];
    const COUNT = '.ca-chrome .cc-tr [data-id="comments"] .cc-count';
    const count = () => ev(`document.querySelector(${JSON.stringify(COUNT)})?.textContent ?? null`);
    const mouse = (type, at) => cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }, viewInput());
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints }, viewInput());
    const down = (at) => (IOS ? touch('touchStart', [at]) : mouse('mousePressed', at));
    const up = (at) => (IOS ? touch('touchEnd', []) : mouse('mouseReleased', at));
    let held = null;
    try {
      const before = await until('写着条数', count);
      const at = await center(COUNT); // 按在那几个字上：换字换掉的正是它
      held = at;
      const since = Date.now();
      await down(at);
      made.push(await harness.remarked('按着的时候又来一条'));
      const after = await until('条数变了', async () => { const now = await count(); return now !== before && now; });
      await up(at);
      held = null;
      const ms = Date.now() - since;
      await until(`按了 ${ms} 毫秒，松手以后开了`, () => tools.has('.ca-chrome [data-block="comments"]'));
      await h.escape();
      await tools.wait('Esc 收块', '.ca-chrome [data-block]', false);
      return `按着时从 ${before} 变成 ${after}，按了 ${ms} 毫秒，松手后列表开着，Esc 收得掉`;
    } finally {
      if (held) await up(held);
      if (await tools.has('.ca-chrome [data-block]')) await h.click('.ca-chrome [data-id="close-block"]');
      await tools.wait('收掉了', '.ca-chrome [data-block]', false);
      for (const undo of made) await undo();
    }
  });

  await step('chrome-fix-wish', '调整草稿留在当前文件，组字时按键不收面板', () => wishDraft(h, reloadView));
  await step('chrome-bars', BARS, () => barsOver(h, tools, 'chrome-bars.png'));

  if (!IOS) await step('chrome-fix-area', '圈一片写批注：拖角上那一颗改大小，写着的字还在；重新载入以后也还在', async () => {
    await tools.closeAll();
    const near = "document.querySelector('.ca-chrome [data-comment-near-layer]')?.shadowRoot";
    const words = () => ev(`${near}?.querySelector('textarea')?.value ?? null`);
    const area = () => ev(`(() => { const grip = document.querySelector('.wb-area-grip')?.getBoundingClientRect(), dot = document.querySelector('.wb-area-origin')?.getBoundingClientRect(); return grip && dot && { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2, w: Math.round(grip.x - dot.x), h: Math.round(grip.y - dot.y) }; })()`);
    const page = (await tools.boxes()).page;
    const from = await until('空着的一块地方', () => ev(`(() => { for (let y = 90; y < ${page.h} - 260; y += 20) for (let x = 40; x < ${page.w} - 520; x += 20) {
      const free = [[0, 0], [90, 60], [90, 0], [0, 60], [45, 30]].every(([dx, dy]) => { const node = document.elementFromPoint(x + dx, y + dy); return node?.closest('#root') && !node.closest('[data-wb-id], .ca-chrome'); });
      if (free) return { x, y }; } return null; })()`));
    // 单键快捷键平时关着：照人的走法，右键空白处打开。
    const right = (type, buttons) => cdp.send('Input.dispatchMouseEvent', { type, ...from, button: 'right', buttons, clickCount: 1 }, viewInput());
    await right('mousePressed', 2);
    await right('mouseReleased', 0);
    const letters = '.ca-chrome [data-layer] [data-id="letterKeys"]';
    await tools.wait('右键空白处那一层', letters);
    await h.click(letters);
    await until('单键快捷键开了', () => ev(`document.querySelector('${letters}')?.getAttribute('aria-checked') === 'true'`));
    await h.escape();
    await tools.wait('那一层收了', letters, false);
    await h.key('c', 'KeyC', 67);
    await mouseDrag(from, 90, 60);
    const before = await until('圈出来了', area);
    await until('写字的框', async () => (await words()) !== null);
    await h.type('圈着这一片写的');
    await until('写上了', async () => (await words()) === '圈着这一片写的');
    // 写字的框开了以后画布可能挪过：照现在的位置去抓角。
    const corner = await area();
    const hit = await ev(`document.elementFromPoint(${corner.x}, ${corner.y})?.className`);
    must(hit === 'wb-area-grip', '那一颗被盖住了', [before, corner, hit]);
    await mouseDrag(corner, 70, 40);
    const after = await until('圈大了', async () => { const now = await area(); return now && now.w > before.w + 40 && now; });
    must((await words()) === '圈着这一片写的', '拉大以后字没了', await words());
    await reloadView();
    await tools.wait('载入的幕布撤了', '.wb-veil', false);
    const PARKED = "document.querySelector('[data-comments-layer], [data-comment-layer]')?.shadowRoot?.querySelector('[data-comment-parked]')";
    const pin = await until('没发的那条的标记', () => ev(`(() => { const r = ${PARKED}?.getBoundingClientRect(); return r?.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`), 5000);
    await mouseClick(pin);
    await until('重新载入以后字还在', async () => (await words()) === '圈着这一片写的');
    await ev(`(() => { const field = ${near}.querySelector('textarea'); field.focus(); field.select(); })()`);
    await h.key('Backspace', 'Backspace', 8);
    await until('清空了', async () => (await words()) === '');
    await h.escape();
    await tools.wait('收起来了', '.ca-chrome [data-layer]', false);
    return `从 ${before.w}×${before.h} 拉到 ${after.w}×${after.h}，字没丢`;
  });

  if (!IOS) await step('chrome-fix-pen', '点画笔开层，Esc 收层，再点仍持笔，开着再点放下', async () => {
    const pen = '.ca-chrome .cc-bar [data-opens="pen"]';
    const drawn = '.ca-chrome [data-layer="pen"]';
    await tools.closeAll();
    await h.click(pen);
    await tools.wait('画笔层出现', drawn);
    await h.escape();
    await tools.wait('只收层', drawn, false);
    const active = () => ev(`document.querySelector('${pen}')?.classList.contains('cc-on')`);
    must(await active(), 'Esc 连笔也放下了', null);
    await h.click(pen);
    await tools.wait('换色层出现', drawn);
    await h.click(pen);
    await tools.wait('画笔层收起', drawn, false);
    await until('画笔放下了', async () => !(await active()));
    return 'Esc 只收层；收着再点可换色；开着再点放下画笔';
  });

  await step('chrome-escape', '列表开着又选着东西：Esc 一下只做一件事', async () => {
    await tools.closeAll();
    await h.click('.ca-chrome .cc-tr [data-id="comments"]');
    await tools.wait('列表开了', '.ca-chrome [data-block="comments"]');
    await sleep(300);
    const ids = await shownIds();
    const id = ids.includes('e4') ? 'e4' : ids[0];
    await mouseClick(await center(`#root [data-wb-id="${id}"]`));
    const selected = () => tools.has('.ca-chrome .cc-pop button');
    await until('选中了', selected);
    await h.escape();
    await until('先取消选中', async () => !(await selected()));
    await sleep(200);
    must(await tools.has('.ca-chrome [data-block="comments"]'), 'Esc 一下做了两件事', null);
    await h.escape();
    await tools.wait('再一下收列表', '.ca-chrome [data-block]', false);
    return '第一下取消选中、列表还在，第二下收列表';
  });

  if (IOS) {
    await step('chrome-swipe', '手指一划左上、右上、右下让开，抬手以后不自己回来；点空处出来，点元素不出来；拿着笔时底下那一条不藏', async () => {
      await tools.closeAll();
      const b = await tools.boxes();
      const x = b.page.w / 2;
      const y = Math.round(b.page.h / 2);
      must(!(await tools.has('.ca-chrome .cc-strip')), 'iPhone 上出了细条', null);
      /** 画布上一处没有元素的地方。 */
      const blank = () => until('画布上一处空处', () => ev(`(() => { for (const fy of [0.45, 0.3, 0.6, 0.2, 0.7, 0.14, 0.8]) for (const fx of [0.5, 0.1, 0.9, 0.25, 0.75, 0.03, 0.97]) {
        const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy), node = document.elementFromPoint(x, y);
        if (node?.closest('#root') && !node.closest('[data-wb-id], [data-wb-chrome], .ca-chrome')) return { x, y }; } return null; })()`));
      const tapBlank = async () => { const at = await blank(); await fingerTap(h, at.x, at.y); };
      await drag(h, x, y, -60, 0, false);
      await until('藏起来了', () => away(h), 2000);
      await h.touch('touchEnd', []);
      await sleep(2000);
      must(await away(h), '抬手以后自己回来了', null);
      await shot('chrome-swipe-away.png');
      await tapBlank();
      await until('点空处出来了', async () => !(await away(h)), 2000);
      await sleep(400);
      await tapBlank();
      await sleep(600);
      must(!(await away(h)), '再点一下把四角收起来了', null);
      await drag(h, x, y, 60, 0);
      await until('又藏起来了', () => away(h), 2000);
      await sleep(400);
      const thing = await until('画面上一样东西', () => ev(`(() => { for (const n of document.querySelectorAll('#root [data-wb-id]')) { const r = n.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (x > 0 && y > 60 && x < innerWidth && y < innerHeight - 90 && n.contains(document.elementFromPoint(x, y))) return { x, y }; } return null; })()`));
      await fingerTap(h, thing.x, thing.y);
      await sleep(600);
      must(await away(h), '点元素把四角叫出来了', thing);
      await h.escape();
      await tapBlank();
      await until('点空处又出来了', async () => !(await away(h)), 2000);
      // 拿着笔：那一条是出口，不藏；点「完成」四角回来。
      await h.click('.ca-chrome .cc-plus [data-opens="add"]');
      await tools.wait('＋ 那一层开了', '.ca-chrome [data-layer="add"]');
      await h.click('.ca-chrome [data-layer="add"] [data-id="pen"]');
      await tools.wait('拿着笔的那一条', '.ca-chrome .cc-bar [data-id="done"]');
      if (await tools.has('.ca-chrome [data-layer]')) await h.escape();
      await sleep(400);
      await drag(h, x, y, -40, 40);
      await sleep(600);
      const kept = await ev(`(() => { const n = document.querySelector('.ca-chrome .cc-bar [data-id="done"]'), r = n?.getBoundingClientRect(); return Boolean(r?.width) && Number(getComputedStyle(n.closest('.cc-bar')).opacity) > 0.5 && getComputedStyle(n).visibility !== 'hidden'; })()`);
      must(kept, '拿着笔时底下那一条藏起来了', null);
      await h.click('.ca-chrome .cc-bar [data-id="done"]');
      await until('点「完成」四角回来', async () => !(await away(h)), 3000);
      return '划了藏；抬手 2 秒还藏着；点空处出来、再点不收；点元素不出来；拿着笔时那一条留着，点「完成」四角回来';
    });

    await step('chrome-ghost', '点铺满画面的元素：贴身条弹到指尖下面，抬手那一下不算点上面的「删除」', async () => {
      await tools.closeAll();
      const count = () => ev(`document.querySelectorAll('#root [data-wb-id]').length`);
      const note = () => ev(`(() => { const node = document.querySelector('#root .wb-el.wb-shape') ?? [...document.querySelectorAll('#root .wb-el')].find((one) => !/wb-(container|frame|connector|arrow|text)/.test(one.className)); const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, W: innerWidth, H: innerHeight }; })()`);
      // 绕着它的中心放大到四边都出画面。
      for (let n = 0; n < 40; n += 1) {
        const r = await note();
        if (r.x < -20 && r.y < 20 && r.x + r.w > r.W + 20 && r.y + r.h > r.H - 20) break;
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.min(Math.max(r.x + r.w / 2, 1), r.W - 1), y: Math.min(Math.max(r.y + r.h / 2, 1), r.H - 1), deltaX: 0, deltaY: -60, modifiers: 2 }, viewInput());
        await sleep(60);
      }
      // 放到最大它也可能偏在一边：平移到正中。
      const off = await note();
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: off.W / 2, y: off.H / 2, deltaX: off.x + off.w / 2 - off.W / 2, deltaY: off.y + off.h / 2 - off.H / 2 }, viewInput());
      await sleep(400);
      const full = await note();
      must(full.x < 0 && full.y < 0 && full.x + full.w > full.W && full.y + full.h > full.H, '元素没铺满画面，这一步没摆成', full);
      // 放大后底中那一句「看全部」占着下面那一点，等它自己收掉。
      await until('底中那一句收了', () => ev(`!document.querySelector('.ca-chrome .cc-hint:not([hidden])')`), 10000);
      const before = await count();
      const r = await note();
      await fingerTap(h, r.W / 2, Math.round(r.H / 3));
      await until('贴身条出来了', () => tools.has('.ca-chrome .cc-pop [data-id="delete"]'));
      await sleep(300);
      const spot = await ev(`(() => { const r = document.querySelector('.ca-chrome .cc-pop [data-id="delete"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await h.escape();
      await until('不选了', async () => !(await tools.has('.ca-chrome .cc-pop button')));
      await sleep(400);
      await until('底中那一句又收了', () => ev(`!document.querySelector('.ca-chrome .cc-hint:not([hidden])')`), 10000);
      must(await ev(`Boolean(document.elementFromPoint(${spot.x}, ${spot.y})?.closest('.wb-el'))`), '「删除」那个点不在那个元素上，这一步没摆成', spot);
      await fingerTap(h, spot.x, spot.y);
      await sleep(800);
      must((await count()) === before, `点一下就少了东西（原来 ${before} 样）`, await count());
      await until('又选中了', () => tools.has('.ca-chrome .cc-pop [data-id="delete"]'));
      await h.escape();
      // 镜头还回打开时的样子。照放大的格数缩回去会缩过头：放到最大以后那几格没放大，却照样数了。
      await reloadView({ fresh: true });
      return `「删除」弹在指尖下面（${Math.round(spot.x)}, ${Math.round(spot.y)}），东西还是 ${before} 样`;
    });
  }

  await step('chrome-toast-bar', '贴身条落在提示条要出来的地方时，提示条让到它上面', async () => {
    await tools.closeAll();
    // 手机上缩得小，连线的点按区能把一个元素整个盖住：挑一个点得到的便签或形状。
    let id = null, spot = null;
    for (const one of ['e4', ...await ev("[...document.querySelectorAll('#root .wb-el:is(.wb-note, .wb-shape)')].map((node) => node.dataset.wbId)")]) {
      spot = await exposed(`#root [data-wb-id="${one}"]`).catch(() => null);
      if (spot) { id = one; break; }
    }
    must(id !== null, '没有一个点得到的便签或形状');
    const seen = () => ev(`(() => { const node = document.querySelector('.ca-chrome .cc-pop'); const r = node.getBoundingClientRect(); return { y: r.y, h: r.height, H: innerHeight, foot: parseFloat(document.documentElement.style.getPropertyValue('--ca-toast-foot')) }; })()`);
    await mouseClick(spot);
    await until('选中了', () => tools.has('.ca-chrome .cc-pop button'));
    await sleep(400);
    const first = await seen();
    // 画布往下挪，让那样东西的上沿停在提示条那一截里：贴身条在它上面，正好落进去。按东西挪，不按贴身条现在的高低推（它可能在下面）。
    const thing = await ev(`document.querySelector('#root [data-wb-id="${id}"]').getBoundingClientRect().top`);
    const move = Math.round(first.H - first.foot - 8 - thing);
    const wheel = (by) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 60, y: Math.round(first.H / 3), deltaX: 0, deltaY: by }, viewInput());
    await wheel(-move);
    await sleep(600);
    try {
      const now = await seen();
      must(now.y < now.H - first.foot && now.y + now.h > now.H - first.foot - 56, '贴身条没挪进提示条那一截，这一步没摆成', { first, now, move });
      must(now.H - now.foot <= now.y + 0.5, '提示条压着贴身条', now);
      return `贴身条顶在 ${Math.round(now.y)}，提示条底边抬到 ${Math.round(now.H - now.foot)}（原来 ${Math.round(first.H - first.foot)}）`;
    } finally {
      await wheel(move);
      await sleep(300);
      await h.escape();
    }
  });

  const anchor = () => ev(`(() => { const r = document.querySelector('#root [data-wb-id]').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width)]; })()`);
  const older = async () => {
    const id = (await shownIds())[0];
    const { x } = await moduleDoc(`elements/${id}`);
    const move = (to) => write([{ op: 'update', path: `elements/${id}`, patch: { x: to } }]);
    await move((x ?? 0) + 1);
    return () => move(x ?? 0);
  };
  for (const one of tuckChecks(h, tools, { anchor, reload: reloadView, views: [['画布', async () => {}]], picture: (n) => shot(`chrome-tucked-${n}.png`), older, answered: harness.answered })) await step(...one);

  if (!IOS) await step('chrome-tuck-tool', '拿着工具时收起：底边那一条留着，放下就收；没拿着时只剩细条', async () => {
    await tools.closeAll();
    const gone = (selector) => ev(`getComputedStyle(document.querySelector('.ca-chrome ${selector}')).visibility === 'hidden'`);
    const fold = () => ev('window.__codaArtifacts.chrome.toggleTucked()');
    const held = [];
    try {
      for (const id of ['pen', 'note', 'text']) {
        await h.click(`.ca-chrome .cc-bar :is([data-opens="${id}"], [data-id="${id}"])`);
        await until(`拿起了 ${id}`, () => ev(`document.querySelector('.ca-chrome .cc-bar :is([data-opens="${id}"], [data-id="${id}"])').getAttribute('aria-pressed') === 'true' || document.querySelector('.ca-chrome .cc-bar :is([data-opens="${id}"], [data-id="${id}"])').classList.contains('cc-on')`));
        await fold();
        await until('左上、右上收起了', async () => (await gone('.cc-tl')) && (await gone('.cc-tr')));
        await sleep(400);
        must(!(await gone('.cc-bar')) && !(await tools.has('.ca-chrome [data-id="show"]')), `拿着 ${id} 时底边收走了`, null);
        for (let i = 0; i < 3 && !(await gone('.cc-bar')); i += 1) { await h.escape(); await sleep(400); }
        must((await gone('.cc-bar')) && (await tools.has('.ca-chrome [data-id="show"]')), `放下 ${id} 以后底边没收起`, null);
        await fold();
        await until('整套回来了', async () => !(await gone('.cc-bar')) && !(await gone('.cc-tl')));
        held.push(id);
      }
    } finally {
      if (await ev('window.__codaArtifacts.chrome.state.get().tucked')) await fold();
    }
    return `拿着 ${held.join('、')} 时都留着，Esc 放下就收`;
  });

  if (IOS) await step('chrome-swipe-flick', '空处快划、最后一段只在抬手时报到：画布把它当点了一下，四角最后还是藏着', async () => {
    await tools.closeAll();
    const isAway = () => ev(`document.querySelector('.ca-chrome').classList.contains('cc-away')`);
    const picked = () => tools.has('.ca-chrome .cc-pop:not([hidden])');
    const blank = () => until('一处空处', () => ev(`(() => { for (const fy of [0.55, 0.65, 0.45, 0.75]) for (const fx of [0.5, 0.3, 0.7]) {
      const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy), at = document.elementFromPoint(x, y);
      if (at && !at.closest('.ca-chrome, [data-wb-id], [data-wb-chrome]')) return { x, y }; } return null; })()`));
    // 先量真手指的次序，下面照它派：同一步里指针事件在触摸事件前面。
    await ev(`(() => { const log = window.__flickOrder = []; for (const type of ['pointerdown', 'touchstart', 'pointerup', 'touchend']) addEventListener(type, () => log.push(type), { capture: true, once: true }); })()`);
    const first = await blank();
    await fingerTap(h, first.x, first.y);
    await sleep(600);
    const order = await ev(`window.__flickOrder.join()`);
    must(order === 'pointerdown,touchstart,pointerup,touchend', '浏览器派事件的次序变了', order);
    // 调试协议的抬手只能停在最后一次移动的地方：在页面里自己派。挪 4px，抬手时已经挪了 18px。
    const flick = (at) => ev(`(() => {
      const [x, y] = [${at.x}, ${at.y}];
      const target = document.elementFromPoint(x, y);
      const send = (pointer, type, to) => {
        target.dispatchEvent(new PointerEvent(pointer, { pointerId: 91, pointerType: 'touch', isPrimary: true, button: pointer === 'pointermove' ? -1 : 0, buttons: pointer === 'pointerup' ? 0 : 1, clientX: x, clientY: to, bubbles: true, composed: true, cancelable: true }));
        const touch = new Touch({ identifier: 91, target, clientX: x, clientY: to });
        const held = type === 'touchend' ? [] : [touch];
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, composed: true, cancelable: true, touches: held, targetTouches: held, changedTouches: [touch] }));
      };
      send('pointerdown', 'touchstart', y);
      send('pointermove', 'touchmove', y - 4);
      send('pointerup', 'touchend', y - 18);
    })()`);
    let spot = null;
    for (const one of await ev("[...document.querySelectorAll('#root .wb-el:is(.wb-note, .wb-shape)')].map((node) => node.dataset.wbId)")) {
      spot = await exposed(`#root [data-wb-id="${one}"]`).catch(() => null);
      if (spot) break;
    }
    must(spot, '没有一个点得到的便签或形状', null);
    const seen = [];
    for (const from of ['原来露着', '原来藏着']) {
      await h.escape();
      await sleep(300);
      // 选着一样东西：划完它放下了，才算画布真把这一下当点了空处。
      await fingerTap(h, spot.x, spot.y);
      await until(`${from}：选中了`, picked, 4000);
      must((await isAway()) === (from === '原来藏着'), `${from}：这一步没摆成`, await isAway());
      await sleep(700);
      const at = await blank();
      await flick(at);
      await until(`${from}：画布当成点了空处`, async () => !(await picked()), 3000);
      await sleep(600);
      must(await isAway(), `${from}：快划以后四角露着`, null);
      seen.push(from);
    }
    await shot('chrome-swipe-flick.png');
    await fingerTap(h, first.x, first.y);
    await until('点空处叫回来了', async () => !(await isAway()), 3000);
    return `${seen.join('、')}：画布当点了空处放下选中，四角最后都藏着`;
  });

  if (IOS) await step('chrome-tuck-section', '四角藏着时点分区里面的空白：只叫回四角不选中，再点才选中', async () => {
    await tools.closeAll();
    await tools.corners();
    const away = () => ev(`document.querySelector('.ca-chrome').classList.contains('cc-away')`);
    const picked = () => tools.has('.ca-chrome .cc-pop:not([hidden])');
    // 画面上一处空着、四周留得下一个分区的地方，照已经画着的一样东西换算成白板上的位置。
    let id;
    let element;
    for (const one of await shownIds()) {
      const doc = await moduleDoc(`elements/${one}`);
      // 整个在画面里、点得到它中间的一个形状。
      const seen = () => ev(`(() => { const n = document.querySelector('#root [data-wb-id="${one}"]'), r = n?.getBoundingClientRect(); return Boolean(r) && n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`);
      if (doc?.type === 'shape' && doc.w > 0 && !doc.rotation && (await seen())) { [id, element] = [one, doc]; break; }
    }
    must(element, '白板上没有拿来换算位置的形状', await shownIds());
    const rectOf = () => ev(`(() => { const r = document.querySelector('#root [data-wb-id="${id}"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const rect = await rectOf();
    const zoom = rect.w / element.w;
    const p = await until('一处空处', () => ev(`(() => { for (const fy of [0.55, 0.65, 0.45, 0.75]) for (const fx of [0.5, 0.3, 0.7]) {
      const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy), at = document.elementFromPoint(x, y);
      if (at && !at.closest('.ca-chrome, [data-wb-id], [data-wb-chrome]')) return { x, y }; } return null; })()`));
    const board = { x: element.x + (p.x - rect.x) / zoom, y: element.y + (p.y - rect.y) / zoom };
    const size = { w: Math.round(200 / zoom), h: Math.round(200 / zoom) };
    const tap = async (at = p) => {
      await fingerTap(h, at.x, at.y);
      await sleep(600);
    };
    await write([{ op: 'set', path: 'elements/tucksection', data: { type: 'container', x: Math.round(board.x - size.w / 2), y: Math.round(board.y - size.h / 2), ...size, color: 'blue', text: '分区' } }]);
    try {
      await until('分区画出来了', () => ev(`Boolean(document.querySelector('#root [data-wb-id="tucksection"]'))`), 8000);
      await h.click('.ca-chrome [data-id="tuck"]');
      await until('藏起来了', away, 3000);
      await sleep(400);
      await tap();
      must(!(await away()), '点分区空白没叫回四角', p);
      must(!(await picked()), '这一下把分区选中了', p);
      await tap();
      must(await picked(), '再点一次没选中', p);
      // 东西本身不算空处：藏着时点一个形状，照旧选中，四角不出来。
      await h.escape();
      await until('放下了', async () => !(await picked()), 3000);
      await h.click('.ca-chrome [data-id="tuck"]');
      await until('又藏起来了', away, 3000);
      await sleep(400);
      const shape = await rectOf();
      await tap({ x: Math.round(shape.x + shape.w / 2), y: Math.round(shape.y + shape.h / 2) });
      must(await away(), '点形状把四角叫回来了', shape);
      must(await picked(), '点形状没选中', shape);
    } finally {
      await write([{ op: 'delete', path: 'elements/tucksection' }]);
      await until('分区删掉了', () => ev(`!document.querySelector('#root [data-wb-id="tucksection"]')`), 8000);
      await tools.closeAll();
    }
    return '分区空白第一下只出四角、第二下选中分区；藏着时点形状照旧选中、四角不出来';
  });
}
