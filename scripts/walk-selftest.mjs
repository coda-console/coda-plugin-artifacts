// 走查自己查得出东西吗：往页面里种一个毛病，看对应那一条红不红。种在外框那一层（`config.host`）里，和接的是哪种页面无关。

/** 页面里：造一个元素放进外框那一层。`where` 是定位用的样式。 */
// `apart`：种在根上、不在外框那一层里（样子页一重画就把那一层里的清掉）。
const make = (config, { attrs = {}, style = '', html = '', apart = false }) => `(() => {
  const host = ${apart ? config.root : `${config.root}.querySelector(${JSON.stringify(config.host)})`};
  const n = document.createElement('div');
  for (const [k, v] of Object.entries(${JSON.stringify(attrs)})) n.setAttribute(k, v);
  n.style.cssText = ${JSON.stringify(`position:absolute;z-index:99;background:#fff;pointer-events:auto;font-size:13px;`)} + ${JSON.stringify(style)};
  n.innerHTML = ${JSON.stringify(html)};
  host.append(n);
  return true;
})()`;
const layer = (html, style = 'left:40px;top:120px;width:220px;height:160px', key = 'planted') => ({ attrs: { 'data-ui': '', 'data-layer': key }, style, html });
const button = (name, extra = '', style = 'width:80px;height:48px') => `<button aria-label="${name}" ${extra} style="${style};font-size:13px">${name}</button>`;

export const PLANTS = [
  { rule: '层数', put: [layer('一'), layer('二', 'left:40px;top:300px;width:220px;height:80px', 'other')] },
  { rule: '再开一层', put: [layer(button('种子', 'data-opens="open:x"'))] },
  { rule: '没打标记的浮层', put: [{ style: 'left:10%;top:30%;width:60%;height:30%', html: '浮着' }] },
  { rule: '横向溢出', put: [layer('<div style="width:400px;height:20px">很宽</div>', 'left:40px;top:120px;width:120px;height:60px')] },
  { rule: '互相压住', put: [layer(button('甲', '', 'position:absolute;left:0;top:0;width:80px;height:48px') + button('乙', '', 'position:absolute;left:30px;top:10px;width:80px;height:48px'))] },
  { rule: '点按太小', put: [layer(button('小', '', 'width:14px;height:14px;padding:0'))] },
  // 反过来：看得见的小、热区靠子元素偏着撑够了的，不许红。
  { rule: '点按太小', as: '（偏着的热区不算）', not: true, about: /偏/, put: [layer(button('偏', '', 'position:absolute;left:30px;top:60px;width:22px;height:22px;padding:0').replace('>偏</button>', '>偏<b style="position:absolute;left:-11px;top:-28px;width:44px;height:44px"></b></button>'))] },
  // 热区够大、只是被开着的块盖掉一部分的，也不许红。
  { rule: '点按太小', as: '（被盖住一部分不算）', not: true, about: /半盖/, put: [
    { attrs: { 'data-pin': 'half', 'aria-label': '半盖' }, style: 'left:60px;top:300px;width:22px;height:22px', html: '钉<b style="position:absolute;left:-11px;top:-11px;width:44px;height:44px"></b>', apart: true },
    { attrs: { 'data-ui': '', 'data-block': 'tune' }, style: 'left:0;top:316px;width:100%;height:60px', html: '块', apart: true },
  ] },
  // 白板上有一半划到画面外的标记，也不许红。
  { rule: '点按太小', as: '（划出画面一半不算）', board: true, not: true, about: /出屏/, put: [{ attrs: { 'data-pin': 'off', 'aria-label': '出屏' }, style: 'right:4px;top:300px;width:22px;height:22px', html: '钉<b style="position:absolute;left:-14px;top:-11px;width:44px;height:44px"></b>', apart: true }] },
  // 内容上的标记有一截在左上、右上那种固定块下面，也不许红。
  { rule: '点按太小', as: '（在固定块下面不算）', not: true, about: /块下/, run: (config) => `(() => {
    const at = ${config.root}.querySelector(${JSON.stringify(config.places.help)}).getBoundingClientRect(), page = ${config.root}.getBoundingClientRect();
    const pin = document.createElement('div');
    pin.setAttribute('data-pin', 'under'); pin.setAttribute('aria-label', '块下'); pin.textContent = '钉';
    pin.style.cssText = 'position:absolute;width:22px;height:22px;font-size:13px;z-index:1;left:' + (at.x - page.x + at.width / 2 - 11) + 'px;top:' + (at.bottom - page.y - 4) + 'px';
    pin.innerHTML += '<b style="position:absolute;left:-11px;top:-11px;width:44px;height:44px"></b>';
    ${config.root}.append(pin);
  })()` },
  // 正文滚出去一截的标记，也不许红。
  { rule: '点按太小', as: '（滚出去一截不算）', not: true, about: /滚出/, pose: 'long', run: (config) => `(() => {
    const box = [...${config.root}.querySelectorAll(${JSON.stringify(config.scrolls)})].find((one) => one.scrollHeight > one.clientHeight + 40);
    const pin = document.createElement('div');
    pin.setAttribute('data-pin', 'edge'); pin.setAttribute('aria-label', '滚出'); pin.textContent = '钉';
    pin.style.cssText = 'position:absolute;width:22px;height:22px;font-size:13px;z-index:9;left:60px;top:' + (box.scrollTop + box.clientHeight - 24) + 'px';
    pin.innerHTML += '<b style="position:absolute;left:-11px;top:-11px;width:44px;height:44px"></b>';
    box.firstElementChild.style.position = 'relative';
    box.firstElementChild.append(pin);
    // 热区只露出去 1 点。
    pin.style.top = (pin.offsetTop - (pin.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom) - 10) + 'px';
  })()` },
  { rule: '点了没反应', as: '（编辑模式里）', pose: 'editing', put: [{ attrs: { 'data-ui': '' }, style: 'left:40px;top:200px', html: button('种子') }], click: '种子' },
  // 文档那一支的滑动检查。
  { rule: '手指按着没藏', as: '（文档）', touch: true, swipe: true, pose: 'long', run: (config) => `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify('X{opacity:1!important;visibility:visible!important}')}.replace('X', () => ${JSON.stringify(config.fades)}); document.head.append(s); })()` },
  { rule: '往回滑了没回来', touch: true, swipe: true, dy: 80, pose: 'middle', run: (config) => `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify('X{opacity:0!important}')}.replace('X', () => ${JSON.stringify(config.fades)}); document.head.append(s); })()` },
  { rule: '抬手没回来', as: '（文档到顶）', touch: true, pose: 'away' },
  { rule: '抬手没回来', as: '（文档滚到中间不算）', touch: true, not: true, pose: 'middle', run: (config) => config.hide ?? `${config.root}.classList.add('away')` },
  // 浮着的条（贴身条、撤销条那种）：里面的按钮太小、整条压住名字，都要红。
  { rule: '点按太小', as: '（浮着的条里）', about: /浮里/, put: [{ attrs: { 'data-ui': '', 'data-place': 'near' }, style: 'left:40px;top:200px;width:120px;height:60px', html: button('浮里', '', 'width:14px;height:14px;padding:0') }] },
  { rule: '互相压住', as: '（浮着的条压住名字）', about: /float/, put: [{ attrs: { 'data-ui': '', 'data-place': 'undo' }, style: 'left:0;top:0;width:200px;height:60px', html: '撤销条' }] },
  { rule: '字太小', put: [layer('<span style="font-size:9px">看不清</span>')] },
  { rule: '层压住名字或助手', put: [layer('盖住左上', 'left:0;top:0;width:200px;height:100px')] },
  { rule: '页面报错', run: () => `setTimeout(() => { throw new Error('种下的错') }, 0)` },
  { rule: '位置动了', run: (config) => `(() => { ${config.root}.querySelector(${JSON.stringify(config.places.help)}).style.transform = 'translate(-6px, 3px)'; })()` },
  { rule: '点了没反应', put: [{ attrs: { 'data-ui': '' }, style: 'left:40px;top:200px', html: button('种子') }], click: '种子' },
  { rule: '去内容上没收层', put: [layer(button('种子', 'data-goto=""'))], click: '种子' },
  { rule: '只是看却改了内容', put: [{ attrs: { 'data-ui': '' }, style: 'left:40px;top:200px', html: button('关闭') }], click: '关闭', run: (config) => `(() => { ${config.root}.querySelector(${JSON.stringify(config.host)}).lastElementChild.addEventListener('click', ${config.mutate}); })()` },
  { rule: 'Esc 没收掉最上面的', put: [layer('不理 Esc')], esc: true },
  { rule: '点旁边没收层', put: [{ ...layer('不理旁边', 'left:40px;top:120px;width:120px;height:60px'), apart: true }], blank: true },
  { rule: '手指按着没藏', touch: true, swipe: true, run: (config) => `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify('X{opacity:1!important;visibility:visible!important}')}.replace('X', () => ${JSON.stringify(config.fades)}); document.head.append(s); })()` },
  // 种一枚「批注标记」，一让开就跟着藏。
  { rule: '不该藏的藏了', touch: true, swipe: true, put: [{ attrs: { 'data-pin': '' }, style: 'left:20px;top:200px;width:44px;height:44px', html: '钉', apart: true }], then: (config) => `(() => { const pin = ${config.root}.querySelector(':scope > [data-pin]'); const tick = () => { pin.style.opacity = window.__walk.fading().hidden > 0 ? '0' : '1'; requestAnimationFrame(tick); }; tick(); })()` },
  // 种一条「去内容上」的按钮，点完把左上那一块藏掉。
  { rule: '程序动了就让开', touch: true, put: [{ attrs: { 'data-ui': '' }, style: 'left:40px;top:200px', html: button('种子', 'data-goto=""'), apart: true }], click: '种子', run: (config) => `(() => { ${config.root}.lastElementChild.addEventListener('click', () => { ${config.root}.querySelector(${JSON.stringify(config.fades)}).style.opacity = '0'; }); })()` },
  { rule: '点标记没打开', put: [{ attrs: { 'data-pin': 'planted', 'aria-label': '钉' }, style: 'left:40px;top:200px;width:48px;height:48px', html: '钉', apart: true }], click: '钉' },
  // 文档编辑模式里点「关闭」改了内容，照样要红。
  { rule: '只是看却改了内容', about: /关闭/, as: '（编辑模式里）', pose: 'editing', put: [{ attrs: { 'data-ui': '' }, style: 'left:40px;top:200px', html: button('关闭') }], click: '关闭', run: (config) => `(() => { ${config.root}.querySelector(${JSON.stringify(config.host)}).lastElementChild.addEventListener('click', ${config.mutate}); })()` },
  // 手里拿着工具，Esc 既没放下工具也没收块。
  { rule: 'Esc 没收掉最上面的', as: '（拿着工具）', pose: 'tool', put: [{ attrs: { 'data-ui': '', 'data-block': 'tune' }, style: 'left:0;bottom:0;width:100%;height:20%', html: '不理 Esc', apart: true }], esc: true, run: () => `window.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopImmediatePropagation(); }, true)` },
  { rule: '点正文没叫出来', touch: true, blank: true, pose: 'away', run: () => `window.addEventListener('click', (e) => e.stopImmediatePropagation(), true)` },
  { rule: '块超高', put: [{ attrs: { 'data-ui': '', 'data-block': 'tune' }, style: 'left:0;bottom:0;width:100%;height:60%', html: '很高' }] },
  // 影子根里面的东西也要摸得到。
  { rule: '点按太小', as: '（影子根里）', about: /影子/, put: [layer('<div class="holder"></div>')], run: (config) => `(() => { const root = ${config.root}.querySelector('.holder').attachShadow({ mode: 'open' }); root.innerHTML = '<button aria-label="影子" style="width:14px;height:14px;padding:0">影</button>'; })()` },
  { rule: '抬手没回来', touch: true, run: (config) => `(() => { const hide = () => { const n = ${config.root}.querySelector(${JSON.stringify(config.fades)}); if (n && n.style.opacity !== '0') n.style.opacity = '0'; }; hide(); new MutationObserver(hide).observe(${config.root}, { subtree: true, attributes: true, childList: true }); })()` },
];

/**
 * 每一样开一页新的。`open()` 回一页（`session`），`start(session)` 回走查的人（walker）和它的账。回每一样认出来没有。
 */
export async function selftest({ open, start, touch }) {
  const results = [];
  for (const plant of PLANTS) {
    if (plant.touch && !touch) continue;
    const session = await open();
    // 这种格式摆不出这个样子；划出画面一半的豁免只给拖得动的白板。
    if ((plant.pose && !session.poses[plant.pose]) || (plant.board && session.format === 'doc')) {
      await session.close();
      continue;
    }
    const { walker, report } = await start(session);
    const { frame, config } = session;
    if (plant.pose) {
      await session.poses[plant.pose]();
      await frame.evaluate('window.__walk.quiet()');
    }
    report.reds.clear(); // 页面本来就有的不算
    for (const one of plant.put ?? []) await frame.evaluate(make(config, one));
    if (plant.run) await frame.evaluate(plant.run(config));
    if (plant.then) await frame.evaluate(plant.then(config));
    await frame.evaluate('window.__walk.quiet()');
    const state = await walker.scan();
    if (plant.click || plant.esc || plant.blank || plant.swipe) {
      const points = await frame.evaluate(`window.__walk.content(${JSON.stringify(Array.from({ length: 80 }, (_, i) => ((i * 37) % 80) / 80))})`);
      const at = points.find((one) => !one.item);
      const target = plant.click && state.cands.find((one) => one.name === plant.click);
      if (plant.click && !target) report.reds.set('?', { rule: '自检：种下的按钮没枚举到', what: plant.click });
      else await walker.act(target ? { kind: 'click', target, focus: '' } : plant.esc ? { kind: 'esc', focus: '' } : plant.blank ? { kind: 'blank', at, focus: '' } : { kind: 'swipe', at, dy: plant.dy ?? -80, focus: '' }, state);
    } else await walker.look(state);
    const reds = [...report.reds.values()];
    // `not`：这一样本来没毛病，认出来反而是查法错了。
    const caught = reds.some((one) => one.rule === plant.rule && (!plant.about || plant.about.test(one.what))) !== Boolean(plant.not);
    results.push({ rule: `${plant.rule}${plant.as ?? ''}`, caught, seen: [...new Set(reds.map((one) => one.rule))] });
    await session.close();
  }
  return results;
}
