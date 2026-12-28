// 旧界面里每一样能点的，现在在哪。测试照它逐条去找：够不着就红；对照表也从这里生成，路径是找出来的，不是写上去的。
// where：先选中什么、在哪点（见 SCENES）；want：点了要交出的那条命令。elsewhere：不归这三处管，说清楚在哪；gone：建议去掉，说清楚为什么、改用什么。
import { SAMPLES, hands, itemMenu, boardMenu, bottomTools, laidOut, penTools, pressAll, sample, selectionTools, snapshot } from './board-tools.mjs';

const typed = { bold: false, italic: false, list: false, link: false, canBold: true, canMark: true, canList: true };
const cell = { kind: 'cell', id: 'a', row: 'r2', col: 'c1' };
const WEB = [{ href: 'https://example.com/', label: 'example.com', inBoard: false }];
const only = (what, more) => [[sample(what, 'a'), sample('note', 'z', { x: 2000 })], ['a'], more];
const heated = sample('table', 'a', { heat: { cols: { c1: 'green' } } });
const flowing = [sample('arrow', 'a', { dash: true, flow: true }), sample('container', 's')];
const SCENES = {
  ...Object.fromEntries(Object.keys(SAMPLES).map((what) => [what, only(what, what === 'link' ? { links: WEB } : {})])),
  locked: [[sample('note', 'a', { locked: true })], ['a']],
  linked: only('note', { links: WEB }),
  many: [[sample('note', 'a'), sample('shape', 'b'), sample('note', 'c', { y: 200 })], ['a', 'b', 'c']],
  grouped: [[sample('note', 'a', { groups: ['g'] }), sample('shape', 'b', { groups: ['g'] })], ['a', 'b']],
  arrows: [[sample('arrow', 'a'), sample('arrow', 'b', { from: [0, 700], to: [90, 700] })], ['a', 'b']],
  typing: only('note', { editing: { kind: 'element', id: 'a' }, typed }),
  cell: [[heated], ['a'], { editing: cell, typed }],
  layered: only('image', { layered: true }),
  layer: only('image', { layered: true, layer: {} }),
};
const MENU_CELL = { table: 'a', row: 'r2', col: 'c1' };

/** 一个场面里所有点得到的：{ says: 经过哪几个名字, keys: 经过哪几颗的 id（最后一个是数组时：那颗里挑的值）, clicks: 点几下, what: 交出的命令 }。选中、右键（长按）本身也算一下。 */
export function paths(where, touch) {
  const [place, name] = where.includes(':') ? where.split(':') : ['bar', where];
  const hand = hands();
  const found = [];
  const walk = (rows, path, clicks, through = []) => {
    for (const item of rows.flat()) {
      const says = [...path, item.label ?? BLOCKS[item.mount?.block[0]]];
      for (const what of pressAll([[item]], hand)) {
        const choice = item.options?.find(({ value }) => value === what.color || value === what.size || value === what.align || value === what.style || value === what.head || (value === 'none' && (what.color === null || what.do === 'no-border')));
        found.push({ says: choice ? [...says, choice.label] : says, keys: [...through, choice ? [item.id, choice.value] : item.id], clicks, what });
      }
    }
  };
  const bar = (groups, first, base) => {
    const { face, layers } = laidOut(groups, !touch);
    for (const item of face) {
      if (item.kind !== 'open') walk([[item]], first, base + 1);
      else {
        if (item.press) found.push({ says: [...first, item.label], keys: [item.id], clicks: base + 1, what: (item.press(), hand.sent.at(-1)) });
        walk(layers.get(item.id), [...first, item.label], base + 2, [item.id]);
      }
    }
  };
  if (place === 'bottom') {
    const facts = snapshot([], [], { touch, inks: [{ color: '#112233', at: 1 }], tool: { tool: name === 'pen' ? 'pen' : 'select', ink: name === 'pen' ? '#112233' : 'ink' } });
    if (!touch) bar(bottomTools(facts, hand).groups, ['底边'], 0);
    else if (name === 'pen') bar(penTools(facts, hand).groups, ['拿着笔时底下'], 0);
    else
      for (const item of bottomTools(facts, hand).groups.flat()) {
        if (item.kind === 'open' && !item.unroll && item.press) found.push({ says: ['＋', item.label], keys: [item.id], clicks: 2, what: (item.press(), hand.sent.at(-1)) });
        else if (item.kind === 'open' && item.again) walk(item.rows(), ['＋', item.label], 3);
        else walk(item.kind === 'open' ? item.rows() : [[item]], ['＋'], 2);
      }
    return found;
  }
  if (where === 'menu:board') {
    walk(boardMenu(snapshot(flowing, [], { touch, sections: [{ id: 's', title: '分区' }] }), hand, { x: 1, y: 2 }), [touch ? '长按空白处' : '右键空白处'], 2);
    return found;
  }
  const [elements, ids, more = {}] = SCENES[name];
  const facts = snapshot(elements, ids, { touch, ...more });
  if (place === 'menu') walk(itemMenu(facts, hand, { x: 1, y: 2 }, name === 'table' ? MENU_CELL : null), [touch ? '长按' : '右键'], 2);
  else {
    const typing = facts.editing !== null;
    bar(selectionTools(facts, hand).tools, [typing ? '打字时的条' : '选中条'], typing ? 0 : 1);
  }
  return found;
}
const BLOCKS = { link: '贴链接', stickers: '贴纸', mix: '加一种颜色', layers: '图层列表', files: '文件清单' };

const has = (what, want) => Object.entries(want).every(([key, value]) => JSON.stringify(what[key]) === JSON.stringify(value));
/** 点得最少的那条路；够不着是 undefined。 */
export { SCENES };
export const pathTo = (where, touch, want) => paths(where, touch).filter(({ what }) => has(what, want)).sort((a, b) => a.clicks - b.clicks)[0];

const every = (kinds, was, want) => kinds.map((where) => ({ was, where, want }));
const RIGHT = ['note', 'shape', 'text', 'stroke', 'arrow', 'image', 'video', 'sticker', 'html', 'timer', 'link', 'table', 'container'];

export const MOVES = {
  '选中条': [
    ...every(['shape', 'text'], '类型', { do: 'kind', kind: 'diamond' }),
    ...every(['note', 'shape', 'text', 'table', 'many', 'typing', 'cell'], '字号', { do: 'size', size: 'large' }),
    ...every(['note', 'shape', 'text', 'table', 'many', 'typing', 'cell'], '自定义字号', { do: 'size', size: 31 }),
    ...every(['note', 'shape', 'text', 'table', 'many', 'typing', 'cell'], '文字对齐', { do: 'text-align', align: 'center' }),
    ...every(['note', 'shape', 'text', 'many', 'typing', 'cell'], '粗体', { do: 'mark', mark: 'bold' }),
    ...every(['note', 'shape', 'text', 'many', 'typing', 'cell'], '斜体', { do: 'mark', mark: 'italic' }),
    ...every(['note', 'shape', 'text', 'typing', 'cell'], '项目符号', { do: 'list' }),
    ...every(['note', 'shape', 'text'], '文字链接（加、改、移除、链接到分区）', { do: 'block', block: ['link', 'text'] }),
    ...every(['typing', 'cell'], '文字链接（加、改、移除、链接到分区）', { do: 'block', block: ['link', 'typed'] }),
    ...every(['text'], '文字颜色', { do: 'text-color', color: 'blue' }),
    ...every(['note', 'shape', 'container', 'many', 'typing'], '填充颜色', { do: 'fill', color: 'pink' }),
    ...every(['shape'], '填充颜色 · 无', { do: 'fill', color: null }),
    ...every(['table', 'cell'], '表头颜色', { do: 'fill', color: 'pink' }),
    ...every(['table', 'cell'], '表头颜色 · 无', { do: 'header', color: null }),
    ...every(['shape'], '边框颜色、实线', { do: 'line', of: 'border', color: 'ink' }),
    ...every(['shape'], '边框 · 无', { do: 'no-border' }),
    ...every(['stroke'], '笔迹颜色', { do: 'line', of: 'ink', color: 'blue' }),
    ...every(['arrow', 'arrows'], '线条颜色', { do: 'line', of: 'line', color: 'blue' }),
    ...every(['arrow', 'arrows'], '线条样式（实线、虚线、流动）', { do: 'arrow-line', style: 'dashed' }),
    ...every(['arrow', 'arrows'], '箭头起点', { do: 'arrow-end', end: 'start', head: 'circle' }),
    ...every(['arrow', 'arrows'], '箭头终点', { do: 'arrow-end', end: 'end', head: 'circle' }),
    ...every(['cell'], '单元格颜色', { do: 'cell-fill', color: 'pink' }),
    ...every(['cell'], '列热力图', { do: 'heat', axis: 'cols' }),
    ...every(['cell'], '行热力图', { do: 'heat', axis: 'rows' }),
    ...every(['cell'], '热力图颜色', { do: 'heat-color', color: 'pink' }),
    ...every(['image'], '裁剪', { do: 'crop' }),
    ...every(['image'], '图片链接', { do: 'block', block: ['link', 'image'] }),
    { was: '打字时条上的类型、打开链接、删除、更多', gone: '打字时只留打字用的几颗；按 Esc 或点一下旁边，换回选中条再点' },
    { was: '视频上的「链接」', gone: '视频存不下链接：填了当时看着有，存下去就丢了' },
    ...every(['layered'], '图层', { do: 'block', block: ['layers', null] }),
    ...every(['layer'], '上移一层', { do: 'layer', action: 'forward' }),
    ...every(['layer'], '下移一层', { do: 'layer', action: 'backward' }),
    ...every(['layer'], '隐藏这一层', { do: 'layer', action: 'hide' }),
    { was: '视频上的「播放、暂停」「进度、声音」', gone: '白板放不了视频（没有上传能力）：旧的视频元素只画封面和「视频放不了」，不给假的播放键' },
    ...every(['many'], '对齐元素（六种）', { do: 'edge', edge: 'hcenter' }),
    ...every(['note', 'image'], '锁定', { do: 'lock' }),
    ...every(['locked'], '解锁', { do: 'lock' }),
    ...every(['link', 'linked'], '打开链接', { do: 'open-link' }),
    ...every(['note', 'many'], '删除', { do: 'delete' }),
  ],
  '右键（更多操作）': [
    ...RIGHT.flatMap((name) => [
      ...every([`menu:${name}`], '剪切', { do: 'cut' }), ...every([`menu:${name}`], '复制', { do: 'copy' }), ...every([`menu:${name}`], '粘贴', { do: 'paste' }),
      ...every([name === 'arrow' ? 'menu:arrow' : name], '创建副本', { do: 'duplicate' }), ...every([name], '置于顶层', { do: 'arrange', to: 'front' }), ...every([name], '置于底层', { do: 'arrange', to: 'back' }),
      ...every([name], '复制元素链接', { do: 'copy-link' }), ...every([name], '删除', { do: 'delete' }), ...every([name], '锁定', { do: 'lock' }),
    ]),
    ...every(['container', 'menu:container'], '重命名、添加标题', { do: 'edit' }),
    ...['row-above', 'row-below', 'row-delete', 'col-left', 'col-right', 'col-delete'].flatMap((command) => every(['menu:table', 'cell'], '表格行列（六条）', { do: 'cells', command })),
    ...every(['menu:table'], '列、行热力图（开和移除）', { do: 'heat', axis: 'cols' }),
    ...every(['many'], '组合', { do: 'group' }),
    ...every(['grouped'], '取消组合', { do: 'ungroup' }),
    ...every(['many', 'menu:many'], '整理排列', { do: 'tidy' }),
    ...every(['menu:layered'], '选择图层（指着的、所有）', { do: 'block', block: ['layers', { x: 1, y: 2 }] }),
    ...every(['layer', 'menu:layer'], '这一层置顶、置底', { do: 'layer', action: 'front' }),
    { was: '双击或 F2 改嵌入网页的代码', where: 'html', want: { do: 'edit' } },
    { was: '键盘打开右键那一层（⇧F10，格子里也行）', elsewhere: '照旧，开在选中的东西旁边' },
    { was: '询问助手', elsewhere: '选中条最后的「说一句」' },
  ],
  '右键空白处': [
    ...every(['menu:board'], '粘贴', { do: 'paste' }),
    ...every(['menu:board'], '全选', { do: 'select-all' }),
    ...every(['bottom:'], '适合窗口', { do: 'fit' }),
    { was: '询问助手', where: 'menu:board', want: { do: 'say' } },
    { was: '在此添加便签', gone: '底边的「便签」就是，拿起来点哪放哪；这里换成「在这里说一句」' },
  ],
  '底栏': [
    ...[['文字', { tool: 'text' }], ['便签', { tool: 'note' }], ['箭头', { tool: 'arrow' }], ['表格', { tool: 'table' }], ['分区', { tool: 'container' }], ['画笔', { tool: 'pen' }]].map(([was, pick]) => ({ was, where: 'bottom:', want: { pick } })),
    ...['rounded', 'ellipse', 'pill', 'diamond', 'rect', 'hexagon', 'parallelogram', 'database', 'queue', 'document', 'cloud', 'person'].map((kind) => ({ was: '形状（12 种）', where: 'bottom:', want: { pick: { tool: 'shape', kind } } })),
    ...every(['bottom:pen'], '笔迹颜色', { do: 'ink', color: 'blue' }),
    ...every(['bottom:pen'], '新加：笔的粗细', { do: 'pen-width', width: 8 }),
    ...every(['bottom:pen'], '新加：橡皮（整笔擦）', { do: 'erase', on: true }),
    ...every(['bottom:pen'], '添加共享颜色', { do: 'block', block: ['mix'] }),
    ...every(['bottom:pen'], '移除共享颜色', { do: 'forget-ink' }),
    ...every(['bottom:'], '贴纸（搜索、两套、最近用过、头像投票）', { do: 'block', block: ['stickers'] }),
    ...every(['bottom:'], '上传图片、视频', { do: 'upload' }),
    { was: '选择', gone: '不拿工具就是选择；再点一下当前的工具或按 Esc 放下它，V 照旧' },
    { was: '抓手', gone: '拖空白处就是平移，空格、中键、两指、H 照旧' },
    { was: '拖空白处框选（Mac）', elsewhere: '按住 ⇧ 拖；iPhone 照旧按住再拖' },
    { was: '批注', elsewhere: '「说一句」（选中条、空白处右键）；看全部在右上「批注」' },
    { was: '批注选项（显示、隐藏标记）', elsewhere: '右上那颗眼睛' },
    { was: '提问', elsewhere: '「说一句」' },
    { was: '回到刚才的地方（跳转以后）', elsewhere: '底中一闪的一句，点了回去' },
  ],
  '缩放条': [
    ...every(['bottom:'], '适合窗口', { do: 'fit' }),
    { was: '放大', where: 'bottom:', want: { do: 'zoom-in' }, phone: '两根手指捏' },
    { was: '缩小', where: 'bottom:', want: { do: 'zoom-out' }, phone: '两根手指捏' },
    ...every(['bottom:'], '撤销', { do: 'undo' }),
    ...every(['bottom:'], '重做', { do: 'redo' }),
    ...every(['menu:note'], '缩放到选区', { do: 'zoom-selection' }),
    ...every(['menu:board'], '跳转到分区', { do: 'go' }),
    { was: '单键快捷键', where: 'menu:board', want: { do: 'set', what: 'letterKeys' }, phone: '没有键盘，不出' },
    { was: '滚动时缩放', where: 'menu:board', want: { do: 'set', what: 'wheelZooms' }, phone: '没有滚轮，不出' },
    ...every(['menu:board'], '线条动画（有流动的箭头时）', { do: 'set', what: 'animateLines' }),
    { was: '缩放百分比', elsewhere: '缩放以后底中一闪「45% · 看全部」' },
    { was: '缩放预设（50%、100%、200%）', gone: '放大、缩小逐档到得了，⇧0 回 100% 照旧' },
    { was: '只读徽标', gone: '只能看时底边只剩看全部和缩放，选中条不出，看得出来' },
  ],
  '贴着东西的': [
    { was: '表格边上加行列、拖列宽', elsewhere: '不动' },
    { was: '链接卡、提及列表、箭头标签', elsewhere: '不动，夹在内容元素里' },
    { was: '两指、三指轻点撤销重做的一句', elsewhere: '底中一闪的一句' },
    { was: '助手加了东西', elsewhere: '底中一闪的一句，点了过去' },
  ],
};
