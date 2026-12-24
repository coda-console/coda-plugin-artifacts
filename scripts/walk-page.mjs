// 走查脚本装进页面里的那一份：数得清看得见、点得到的东西（连影子根里的），并查这一刻的样子。只读页面，不改。
// 页面长什么样由 `config` 说（见各个接法）：根节点、四个地方、层、块、内容的选择器。

/* eslint-disable */
function install(config, rootOf) {
  const ids = new WeakMap();
  let next = 1;
  const id = (el) => (ids.has(el) ? ids.get(el) : (ids.set(el, next), next++));
  const up = (node) => node.parentElement ?? node.getRootNode?.().host ?? null;
  const every = (base, out = []) => {
    if (base.shadowRoot) every(base.shadowRoot, out);
    for (const el of base.querySelectorAll('*')) {
      out.push(el);
      if (el.shadowRoot) every(el.shadowRoot, out);
    }
    return out;
  };
  const closest = (el, selector) => {
    for (let node = el; node; node = up(node)) if (node.matches?.(selector)) return node;
    return null;
  };
  const contains = (outer, inner) => {
    for (let node = inner; node; node = up(node)) if (node === outer) return true;
    return false;
  };
  const inShadow = (el) => el.getRootNode() !== document;
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let node = el; node; node = up(node)) {
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05) return false;
    }
    return true;
  };
  const deepHit = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  const scroller = (el) => {
    for (let node = up(el); node; node = up(node)) {
      const style = getComputedStyle(node);
      if (/auto|scroll/.test(style.overflowX + style.overflowY) && (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1)) return node;
    }
    return null;
  };
  /** 实际露出来的那一块：裁过视口和每一层裁切的祖先。 */
  const clip = (el) => {
    const r = el.getBoundingClientRect();
    let x0 = Math.max(r.left, 0), y0 = Math.max(r.top, 0), x1 = Math.min(r.right, innerWidth), y1 = Math.min(r.bottom, innerHeight);
    for (let node = up(el); node; node = up(node)) {
      const style = getComputedStyle(node);
      if (!/auto|scroll|hidden|clip/.test(style.overflowX + style.overflowY) || style.display === 'contents') continue;
      const b = node.getBoundingClientRect();
      x0 = Math.max(x0, b.left), y0 = Math.max(y0, b.top), x1 = Math.min(x1, b.right), y1 = Math.min(y1, b.bottom);
    }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  };
  const mine = (el, hit) => Boolean(hit) && (contains(el, hit) || contains(el, closest(hit, 'label')?.control ?? null));
  /** 点得到它的一个点；被别的东西盖着回 null。 */
  const point = (el) => {
    const c = clip(el);
    if (c.w < 1 || c.h < 1) return null;
    for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]]) {
      const x = c.x0 + c.w * fx, y = c.y0 + c.h * fy;
      if (mine(el, deepHit(x, y))) return { x, y };
    }
    return null;
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  };
  const overlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;
  const words = (el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const label = (el) => el.getAttribute('data-act') || el.getAttribute('data-id') || el.getAttribute('aria-label') || el.getAttribute('placeholder') || words(el).slice(0, 16) || el.getAttribute('title') || el.tagName.toLowerCase();
  /** 去掉编号的名字：数情形、按名字分散着点用。 */
  const plain = (el) => label(el).replace(/:.*$/, '').replace(/\d+/g, 'N');

  const PINS = config.pins ?? '[data-pin]';
  const CONTROLS = 'button, [role=button], [role=tab], [role=radio], [role=menuitem], [role=menuitemradio], [role=slider], [role=switch], [role=checkbox], [role=option], input, textarea, select, summary, a[href], [data-act], [data-opens], [data-goto], [data-pin], [contenteditable=true]';

  const outermost = (selector) => every(rootOf()).filter((el) => el.matches(selector) && shown(el) && !closest(up(el), selector));
  const places = () => Object.fromEntries(Object.entries(config.places).map(([name, selector]) => {
    const el = every(rootOf()).find((one) => one.matches(selector) && shown(one));
    return [name, el ? box(el) : null];
  }));

  function kindOf(el) {
    if (el.matches(PINS)) return 'pin';
    if (el.hasAttribute('data-goto')) return 'goto';
    if (el.hasAttribute('data-opens')) return 'opens';
    if (el.getAttribute('role') === 'tab') return 'tab';
    if (el.matches('input[type=range], [role=slider]')) return 'slider';
    if (el.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable=true]')) return 'field';
    return 'button';
  }

  /** 只是点开、收起、去看的：点了内容不许变。 */
  function viewOnly(el, kind) {
    if (config.acting && el.matches(config.acting)) return false;
    if (kind === 'opens' || kind === 'goto' || kind === 'tab' || kind === 'pin') return true;
    const act = el.getAttribute('data-act') ?? '';
    const id = el.getAttribute('data-id') ?? el.getAttribute('data-value') ?? '';
    if (config.viewIds && new RegExp(config.viewIds).test(id)) return true;
    const said = el.getAttribute('aria-label') || el.getAttribute('title') || words(el);
    return (config.viewActs ? new RegExp(config.viewActs).test(act) : false) || /^(关闭|收起|看全部|放大|缩小|停回右边|弹成小窗)$/.test(said);
  }

  /** 开着的块里选中着的那几样指的是谁（记号里冒号后面那一段）。 */
  const picked = (blocks) => new Set(blocks.flatMap((one) => every(one.el))
    .filter((el) => el.getAttribute('aria-selected') === 'true' || el.classList.contains('cur'))
    .map((el) => el.getAttribute('data-act')?.split(':')[1]).filter(Boolean));

  /** 浮着的别的东西：贴身条、撤销条这类。不是层、块，也不在四个地方里，跟着内容走，但尺寸、压住照查。 */
  const floats = () => outermost(config.floats)
    .filter((el) => !el.matches(config.layers) && !el.matches(config.blocks) && !Object.values(config.places).some((s) => el.matches(s)) && !closest(el, PINS))
    .map((el) => ({ el, key: `float:${el.getAttribute('data-place') || plain(el)}` }));

  function candidates(layers, blocks) {
    const out = [];
    const held = picked(blocks);
    const loose = floats();
    for (const el of every(rootOf())) {
      if (!el.matches(CONTROLS) || !shown(el) || (config.skip && el.matches(config.skip))) continue;
      // 按钮里的图标、字也带着同样的记号时只算外面那一个。
      if (closest(up(el), 'button, [data-act]')) continue;
      const at = point(el);
      if (!at) continue;
      const kind = kindOf(el);
      const layer = layers.find((one) => contains(one.el, el));
      const block = blocks.find((one) => contains(one.el, el));
      const place = Object.entries(config.places).find(([, selector]) => closest(el, selector))?.[0];
      out.push({
        id: id(el), key: `${layer ? 'layer' : block ? `block:${block.key}` : place ?? 'content'}|${plain(el)}`, name: label(el), kind,
        zone: layer ? 'layer' : block ? 'block' : place ? 'place' : 'content',
        x: at.x, y: at.y, rect: box(el), shadow: inShadow(el), view: viewOnly(el, kind),
        disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true' || Boolean(closest(el, '[inert]')),
        selected: ['aria-selected', 'aria-checked', 'aria-pressed'].some((name) => el.getAttribute(name) === 'true') || el.classList.contains('on') || el.classList.contains('cur') || el.classList.contains('cc-on') || Boolean(config.idle && el.matches(config.idle)),
        opens: el.getAttribute('data-opens'),
        pin: el.getAttribute('data-pin') ?? el.getAttribute('data-comment-pin') ?? el.getAttribute('data-mark'),
        float: loose.some((one) => contains(one.el, el)),
        // 标记指的那一样，已经是开着的那一块里选中的。
        // 标记指的那一样已经开着：按记号认；产品上的调整图钉没有记号，按它说的面板名字和选中的那个名字认。
        shown: el.matches(PINS) && (held.has(el.getAttribute('data-act')?.split(':')[1]) || (el.getAttribute('data-opens') === 'tune'
          && blocks.flatMap((one) => every(one.el)).some((tab) => tab.matches('[role="tab"][aria-selected="true"]') && el.getAttribute('aria-label') === `调整 · ${tab.textContent.replace(/✓$/, '').trim()}`))),
      });
    }
    return out;
  }

  function problems(layers, blocks, cands, hidden) {
    const found = [];
    const say = (rule, what, more) => found.push({ rule, what: String(what).slice(0, 120), ...(more && { more }) });
    const min = config.touch ? 44 : 24;
    // 停在下面的那一块：调整最多占四成高，别的最多六成；整页让给它（画面不在这一页）的不算。
    const page = rootOf().getBoundingClientRect();
    for (const one of blocks) {
      const b = one.el.getBoundingClientRect();
      const most = page.height * (one.key === 'tune' ? 0.4 : 0.6);
      if (!one.floating && b.width >= page.width * 0.9 && b.height > most + 1 && b.height < page.height * 0.95) say('块超高', `${one.key} 高 ${Math.round(b.height)}，页面高 ${Math.round(page.height)}`);
    }
    if (layers.length > 1) say('层数', `盖着内容的层同时有 ${layers.length} 个：${layers.map((one) => one.key).join(' + ')}`);
    if (blocks.length > 1) say('层数', `临时的块同时有 ${blocks.length} 个：${blocks.map((one) => one.key).join(' + ')}`);
    for (const holder of [...layers, ...blocks]) {
      for (const el of every(holder.el)) {
        if (!shown(el)) continue;
        const opens = el.getAttribute('data-opens');
        const icon = el.getAttribute('data-ic');
        const button = el.matches('button, [role=button], [role=menuitem]');
        const said = button ? `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''} ${words(el)}`.trim() : '';
        const why = opens !== null && !new RegExp(config.opensBlock).test(opens) ? `data-opens=${opens}`
          : el.matches('select, [aria-haspopup]:not([aria-haspopup=false])') ? '带弹出菜单'
          : icon && /^(chev|prev|next|more)$/.test(icon) ? `图标 ${icon}`
          : button && (/^(更多|返回)/.test(said) || /^[⌄‹⋯…]+$/.test(said)) ? said : null;
        if (why) say('再开一层', `${holder.key} 里的 ${plain(el)}：${why}`);
      }
    }
    // 没打标记的浮层：在页面上撒一排点，摸到的既不是内容、也不是记过号的东西。
    const root = rootOf();
    const r = root.getBoundingClientRect();
    for (let i = 0; i < 8; i += 1) {
      for (let j = 0; j < 14; j += 1) {
        const hit = deepHit(r.left + (r.width * (i + 0.5)) / 8, r.top + (r.height * (j + 0.5)) / 14);
        if (!hit || hit === root || !contains(root, hit)) continue;
        if (closest(hit, config.marked) || closest(hit, config.content) || (config.frame && hit.matches(config.frame))) continue;
        say('没打标记的浮层', `${hit.tagName.toLowerCase()}.${String(hit.className?.baseVal ?? hit.className).split(' ')[0]}`);
      }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) say('横向溢出', `整页 ${document.documentElement.scrollWidth} > ${innerWidth}`);
    const loose = floats();
    const held = [...layers, ...blocks, ...loose, ...every(root).filter((el) => Object.values(config.places).some((s) => el.matches(s)) && shown(el)).map((el) => ({ el, key: plain(el) }))];
    for (const { el, key } of held) {
      if (el.scrollWidth > el.clientWidth + 1 && !/auto|scroll/.test(getComputedStyle(el).overflowX)) say('横向溢出', `${key} ${el.scrollWidth} > ${el.clientWidth}`);
      const b = el.getBoundingClientRect();
      if (b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1) say('横向溢出', `${key} 出了页面`);
    }
    const passing = (a, b) => [[a, b], [b, a]].some(([x, y]) => config.toast && x.el?.matches(config.toast) && y.el && config.follows && y.el.matches(config.follows));
    const solid = [...Object.entries(places()).filter(([, at]) => at).map(([name, at]) => ({ name, at })), ...blocks.filter((one) => !one.floating).map((one) => ({ name: `block:${one.key}`, at: box(one.el) })), ...loose.map((one) => ({ name: one.key, at: box(one.el), el: one.el }))];
    for (let i = 0; i < solid.length; i += 1) {
      for (let j = 0; j < i; j += 1) if (overlap(solid[i].at, solid[j].at) && !passing(solid[i], solid[j])) say('互相压住', `${solid[j].name} 和 ${solid[i].name}`);
    }
    for (const layer of layers) {
      for (const [name, at] of Object.entries(places())) if ((name === 'file' || name === 'help') && at && overlap(box(layer.el), at)) say('层压住名字或助手', `${layer.key} 压住 ${name}`);
    }
    const byId = new Map(every(root).filter((el) => ids.has(el)).map((el) => [ids.get(el), el]));
    for (const one of cands) {
      if (one.disabled || one.zone === 'content' && one.kind !== 'pin' && !one.float) continue;
      const el = byId.get(one.id);
      // 点哪儿都算数的整个量：滑杆量整根，单选、复选量连字带框的标签，字框量点空白处也进字的那一圈。
      const whole = one.kind === 'slider' && config.sliders ? closest(el, config.sliders)
        : el.matches('input[type=radio], input[type=checkbox]') ? closest(el, 'label')
        // 回复框外面还套着一圈，点它的空白也进字框：从外往里认。
        : el.matches('textarea') && config.fields ? config.fields.split(', ').map((one) => closest(el, one)).find(Boolean) ?? null : null;
      const { x, y, w, h } = whole ? box(whole) : one.rect;
      // 热区可以比看得见的大，也可以偏在一边（靠子元素撑出去的）：绕自己的中心、绕连子元素一起的中心，有一处够就算够。
      const around = [el, ...every(el)].map((one) => one.getBoundingClientRect()).filter((r) => r.width && r.height);
      const centres = [
        [x + w / 2, y + h / 2],
        [(Math.min(...around.map((r) => r.left)) + Math.max(...around.map((r) => r.right))) / 2, (Math.min(...around.map((r) => r.top)) + Math.max(...around.map((r) => r.bottom))) / 2],
      ];
      const reaches = (dx, dy) => centres.some(([cx, cy]) => mine(whole ?? el, deepHit(cx - dx, cy - dy)) && mine(whole ?? el, deepHit(cx + dx, cy + dy)));
      // 贴着页面左右缘的（页边的提示钮）那一侧在页外，绕中心对称地量永远不够：量从边往里够不够。
      const fromEdge = () => [[1, x, x - page.left], [-1, x + w, page.right - x - w]].some(([inward, outer, gap]) => gap < (min - w) / 2 && [1, min - 2 - gap].every((d) => mine(whole ?? el, deepHit(outer + inward * d, y + h / 2))));
      const tall = h >= min - 0.5 || reaches(0, min / 2 - 1);
      const wide = w >= min - 0.5 || reaches(min / 2 - 1, 0) || fromEdge();
      // 被别的层、块盖掉一部分的不量（内容本来就在它们下面；层压住该露着的另有一条）。内容上的标记滚到四个地方下面也一样。
      const fixed = one.zone === 'content' ? every(root).filter((node) => Object.values(config.places).some((s) => node.matches(s)) && shown(node)).map((node) => ({ el: node })) : [];
      const toasts = one.zone === 'content' && config.toast ? every(root).filter((node) => node.matches(config.toast) && shown(node)).map((node) => ({ el: node })) : [];
      // 贴身条这类浮着的东西临时盖住内容上的标记，同层和块一样算。
      const floating = one.zone === 'content' ? loose : [];
      const above = [...layers, ...blocks, ...fixed, ...toasts, ...floating].filter((holder) => holder.el && !contains(holder.el, el));
      const covered = !(tall && wide) && centres.some(([cx, cy]) => [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([sx, sy]) => {
        const hit = deepHit(cx + sx * (min / 2 - 1), cy + sy * (min / 2 - 1));
        return above.some((holder) => contains(holder.el, hit));
      }));
      // 白板上连热区划出画面一截的标记也不量（板能拖过来）。文档拖不了左右，照量。
      const off = one.kind === 'pin' && scrolled() === null && around.some((r) => r.left < page.left || r.top < page.top || r.right > page.right || r.bottom > page.bottom);
      // 在能滚的地方滚出去一半的不量；热区跟着滚出去一截的也一样。
      const roll = scroller(el);
      const view = roll && roll.scrollHeight > roll.clientHeight + 1 ? clip(roll) : null;
      const own = one.rect;
      const cut = roll && (clip(el).h < own.h - 1 || clip(el).w < own.w - 1 || (view !== null && around.some((r) => r.top < view.y0 - 0.5 || r.bottom > view.y1 + 0.5)));
      // 报红时说清哪一边不够、那里实际点到的是什么：查的人不用重放就能分清是页边、被别的盖着，还是热区本来就小。
      const short = () => [['左', -1, 0], ['右', 1, 0], ['上', 0, -1], ['下', 0, 1]].flatMap(([side, sx, sy]) => {
        const [cx, cy] = centres[0];
        const hit = deepHit(cx + sx * (min / 2 - 1), cy + sy * (min / 2 - 1));
        if (mine(whole ?? el, hit)) return [];
        return [`${side}=${hit ? `${hit.tagName.toLowerCase()}.${String(hit.className?.baseVal ?? hit.className).split(' ')[0]}` : '页外'}`];
      }).join(' ');
      // 内容上的标记钉在各自指的地方，两个挨得比热区近时中间那一条只能归一个：让出几像素的不算本身太小。
      // 只放过这一种——少的那一侧点到的就是另一个标记，而自己露着的那部分仍够大半。
      // 页边「更多批注」自己只有 24 厚，靠撑大的热区够数；图钉叠在它上面，挨着时同样让给图钉。
      const marker = config.neighbours && closest(el, config.neighbours);
      const shared = Boolean(marker) && (marker.matches('[data-comment-edge-pile]') || w >= min * 0.75 && h >= min * 0.75) && centres.some(([cx, cy]) => [[0, -1], [0, 1], [-1, 0], [1, 0]].every(([sx, sy]) => {
        const hit = deepHit(cx + sx * (min / 2 - 1), cy + sy * (min / 2 - 1));
        const other = hit && closest(hit, config.neighbours);
        return !hit || mine(el, hit) || Boolean(other) && !contains(el, other);
      }));
      if ((!tall || !wide) && !cut && !covered && !off && !shared) say('点按太小', `${one.key} ${Math.round(w)}×${Math.round(h)}`, short());
      // 内容上的标记跟着内容走，划出画面一半不算。
      if ((one.zone !== 'content' || one.float) && !scroller(el) && (clip(el).w < own.w - 1 || clip(el).h < own.h - 1)) say('按钮被切', one.key);
    }
    for (let i = 0; i < cands.length; i += 1) {
      for (let j = 0; j < i; j += 1) {
        const a = byId.get(cands[i].id), b = byId.get(cands[j].id);
        const group = (one) => (one.float ? 'float' : one.zone === 'content' ? null : one.zone);
        if (group(cands[i]) === null || group(cands[i]) !== group(cands[j]) || contains(a, b) || contains(b, a)) continue;
        // 有一样按不着（指针事件关了）：叠着的那一截归另一样，不算抢。
        if (getComputedStyle(a).pointerEvents === 'none' || getComputedStyle(b).pointerEvents === 'none') continue;
        const ca = clip(a), cb = clip(b);
        if (ca.w > 1 && cb.w > 1 && overlap({ x: ca.x0, y: ca.y0, w: ca.w, h: ca.h }, { x: cb.x0, y: cb.y0, w: cb.w, h: cb.h })) say('互相压住', `${cands[j].key} 和 ${cands[i].key}`);
      }
    }
    for (const el of every(root)) {
      if (!closest(el, config.marked) || (config.art && closest(el, config.art)) || ![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || !shown(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 10.99) say('字太小', `${words(el).slice(0, 20)} ${size}px`);
    }
    return found;
  }

  const holders = () => ({
    layers: outermost(config.layers).map((el) => ({ el, key: el.getAttribute('data-layer') || el.getAttribute('role') || 'layer' })),
    blocks: outermost(config.blocks).map((el) => ({ el, key: el.getAttribute('data-block') || 'block', floating: el.matches(config.floating) })),
  });
  /** 一层、一块拿出去的样子。页面可能整个重画，认是不是「还是那一个」靠 `sig`（名字加开头的字），不靠节点。 */
  const out = (list) => list.map((one) => ({ key: one.key, floating: one.floating, sig: `${one.key}|${words(one.el).slice(0, 60)}`, lands: Boolean(config.lands && one.el.matches(config.lands)), box: box(one.el) }));
  /** 停在右边的那一块占了多宽（底边那条在剩下的地方里居中）。 */
  const rightDock = (blocks) => {
    const page = rootOf().getBoundingClientRect();
    return Math.max(0, ...blocks.filter((one) => !one.floating).map((one) => one.el.getBoundingClientRect()).filter((b) => b.left > page.left + page.width * 0.3 && b.height > page.height * 0.6).map((b) => b.width));
  };
  /** 让开时不该跟着藏的那些，现在哪些看得见、哪些被藏了。 */
  const keeps = () => {
    const seen = [], gone = [];
    for (const el of every(rootOf()).filter((one) => one.matches(config.keeps) && one.getBoundingClientRect().width > 0)) {
      const sig = ['data-pin', 'data-act', 'data-layer', 'data-block', 'class'].map((name) => el.getAttribute(name) ?? '').join('|').replace(/\b(cur|on|hide|going)\b/g, '').replace(/\s+/g, ' ');
      (shown(el) ? seen : gone).push(sig);
    }
    return { seen, gone };
  };
  /** 文档正文滚到哪了（放得下、滚不动的也算文档）；没有正文（白板）回 `null`。 */
  const scrolled = () => {
    const el = every(rootOf()).find((one) => one.matches(config.scrolls) && shown(one));
    return el ? { y: el.scrollTop, max: el.scrollHeight - el.clientHeight } : null;
  };
  /** 随滑动藏起来的那些，现在藏着几个、一共几个。 */
  const fading = () => {
    // 因为别的缘故藏着的（划出画面的贴身条、到点消失的提示）不算。
    const all = every(rootOf()).filter((el) => el.matches(config.fades) && !el.matches(config.gone) && el.getBoundingClientRect().width > 0);
    const off = all.filter((el) => Number(getComputedStyle(el).opacity) < 0.05);
    return { all: all.length, hidden: off.length, what: off.map((el) => `${el.getAttribute('data-place') ?? ''}.${String(el.className).replace(/\s+/g, '.')}「${words(el).slice(0, 12)}」`).join(' ') };
  };

  const W = {
    scan() {
      const { layers, blocks } = holders();
      const hidden = fading();
      const cands = candidates(layers, blocks);
      return {
        cands,
        layers: out(layers),
        blocks: out(blocks),
        places: places(), hidden, page: box(rootOf()), width: rootOf().getBoundingClientRect().width, dock: rightDock(blocks),
        problems: problems(layers, blocks, cands, hidden),
      };
    },
    fading,
    keeps,
    scrolled,
    /** 内容上撒点：`item` 是落在一样东西上的，`blank` 是空白处。`random` 是给好的一串 0～1。 */
    content(random) {
      const r = rootOf().getBoundingClientRect();
      const out = [];
      for (let i = 0; i + 1 < random.length; i += 2) {
        const x = r.left + r.width * random[i], y = r.top + r.height * random[i + 1];
        const hit = deepHit(x, y);
        if (!hit || !closest(hit, config.content) || closest(hit, config.marked) || closest(hit, CONTROLS)) continue;
        // 压在滚动条上的点，浏览器不发 click。Mac 的覆盖式滚动条不占宽度，靠右那一条同样如此。
        let bar = false;
        for (let node = hit; !config.touch && node && !bar; node = up(node)) {
          bar = node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY) && x > node.getBoundingClientRect().right - 18;
        }
        if (bar) continue;
        if (hit.clientWidth) {
          const b = hit.getBoundingClientRect();
          if (x - b.left - hit.clientLeft >= hit.clientWidth || y - b.top - hit.clientTop >= hit.clientHeight) continue;
        }
        // 手指点下去会被吸到旁边能点的东西上：周围一圈都没有才算点在这里。
        const beside = config.touch && [[-22, 0], [22, 0], [0, -22], [0, 22], [-16, -16], [16, -16], [-16, 16], [16, 16]].some(([dx, dy]) => {
          const near = deepHit(x + dx, y + dy);
          return near && (closest(near, config.marked) || closest(near, CONTROLS));
        });
        if (beside) continue;
        out.push({ x, y, item: Boolean(closest(hit, config.item)) });
      }
      return out;
    },
    /** 现在焦点所在（穿过影子根）。 */
    focus() {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      return el && el !== document.body ? `${id(el)}:${el.tagName}` : '';
    },
    /** 画面静下来才兑现：一段时间没有改动、没有跑着的动画。最多等 `limit` 毫秒。 */
    quiet(still = 150, limit = 2500) {
      return new Promise((resolve) => {
        const from = performance.now();
        let last = from;
        const watch = new MutationObserver(() => (last = performance.now()));
        for (const node of [document, ...every(document).filter((el) => el.shadowRoot).map((el) => el.shadowRoot)]) watch.observe(node, { subtree: true, childList: true, attributes: true, characterData: true });
        const tick = () => {
          const now = performance.now();
          const moving = document.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
          if ((now - last >= still && !moving) || now - from >= limit) {
            watch.disconnect();
            resolve(true);
          } else setTimeout(tick, 30);
        };
        setTimeout(tick, 30);
      });
    },
  };
  window.__walk = W;
}

/** 装进页面要跑的代码。`config.root` 是一段回答根节点的表达式。 */
export const installer = (config) => `(${install})(${JSON.stringify(config)}, () => ${config.root})`;
