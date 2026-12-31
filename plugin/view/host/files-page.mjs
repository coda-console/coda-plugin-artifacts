// 「全部文件」这一页：按格式分段列文件、搜索、新建。样子见 docs/design.md 的「全部文件」，样式在 files-page.css，由放它的那一页挂好。
//
// 只管画和点。怎么进来、怎么打开、连不上怎么办都由调用方经 filesPage 的参数给；和模块来往的四条路由（docs/module-api.md 第 9 节）也由它代问。
// 不写死任何一种格式：叫什么、一段里怎么摆、小图怎么画都从格式说明的 home 问（formats/index.mjs）。
// 标题、路径是别人能写的：只经 textContent 放。
import { folded, planName, stemOf } from '../../lib/names.mjs';
import { FORMATS } from './formats/index.mjs';
import { strayText } from './strays.mjs';

const SEARCH_DELAY_MS = 150; // 停手这么久才搜
const PLAN_DELAY_MS = 120; // 停手这么久才问模块这个名字有没有
const THUMBS_AT_ONCE = 24; // 模块一次最多答这么多张
const WIDE = 640; // 和编辑器外框的 place.ts 同一条线
const TAP_MS = 350; // 手指抬起以后点按最晚隔多久到，和编辑器外框的 mount.ts 一样
const HELD_MS = 3000; // 按得比这还久就不等了：弹出系统菜单时收不到松手，不能一直不画

const pad = (n) => String(n).padStart(2, '0');

/** 时间写成人话：今天的写几点，昨天写「昨天」，今年的写几月几日，再早带上年。按看的人的时区。 */
export function whenOf(iso, now = Date.now()) {
  const at = new Date(iso);
  const today = new Date(now);
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - new Date(at.getFullYear(), at.getMonth(), at.getDate())) / 864e5);
  if (days === 0) return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  if (days === 1) return '昨天';
  return `${at.getFullYear() === today.getFullYear() ? '' : `${at.getFullYear()}年`}${at.getMonth() + 1}月${at.getDate()}日`;
}

/** 搜到的字在哪：[{ text, hit }]，连起来就是原文。 */
export function marksOf(text, query) {
  const words = query.trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length === 0) return [{ text, hit: false }];
  const parts = [];
  let from = 0;
  for (const found of text.matchAll(new RegExp(words.join('|'), 'gi'))) {
    if (found.index > from) parts.push({ text: text.slice(from, found.index), hit: false });
    parts.push({ text: found[0], hit: true });
    from = found.index + found[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), hit: false });
  return parts;
}

/** 这一种在这一页上叫什么。 */
const kindOf = ({ home, words }) => home.label ?? words.file;

const newest = (files) => files.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0));

/**
 * 不搜的时候怎么摆。`groups` 是 /files 的回答，`opened` 是开着的几份的路径（上面已经列着，「最近」里不重复），`shown` 是选着的格式（null 是全部），`wide`：地方宽。
 * 回答 { kinds（切换那一排，只有一种时为空）, shown, recent（三种以上时最上面的三个）, sections: [{ format, total, files, cut }], aside: { total, why, files } }。
 */
export function layoutOf(groups, { shown = null, wide = false, formats = FORMATS, opened = [] } = {}) {
  const known = formats.map((format) => ({ format, group: groups.find((one) => one.format === format.name) })).filter(({ format, group }) => format.home && group);
  const kinds = known.filter(({ group }) => group.total > 0).map(({ format }) => format);
  const only = kinds.find((format) => format.name === shown) ?? null;
  const mine = known.filter(({ format }) => !only || format === only);
  const many = kinds.length > 2;
  const roomOf = ({ home }) => (home.look === 'cards' ? (wide ? 4 : 2) * (many ? 1 : 2) : many ? 3 : wide ? 8 : 6);
  return {
    kinds: kinds.length > 1 ? kinds : [],
    shown: only,
    recent: many && !only ? newest(known.flatMap(({ group }) => group.files).filter((file) => !opened.includes(file.path))).slice(0, 3) : [],
    sections: mine.filter(({ group }) => group.total > 0).map(({ format, group: { total, files } }) => {
      const some = only ? files : files.slice(0, roomOf(format));
      return { format, total, files: some, cut: total > some.length };
    }),
    aside: {
      total: mine.reduce((sum, { group }) => sum + group.aside.total, 0),
      why: [...new Set(mine.flatMap(({ group }) => group.aside.why))],
      files: newest(mine.flatMap(({ group }) => group.aside.files)),
    },
  };
}

const SOON_DAYS = 3; // 剩这么几天就标出来

/**
 * 「找回」里的一行怎么写。`file` 是 /lost 回答的一行，`did` 是这一页上点过以后怎样：{ path }（放在哪了）、{ taken }、{ expired }、{ problem }，没点过不给。
 * 回答 { path?, when?（写日期）, left?, soon?, says?, bad?, over?, act?: { text, open?（打开哪个）, rename? } }。
 */
export function lostRow({ path, left, taken }, did = {}) {
  if (did.path) return { path: did.path, says: '放回来了', act: { text: '打开', open: did.path } };
  if (did.expired) return { says: '已经过期，找不回了', over: true };
  const days = { left: left === null ? '一直留着' : `还剩 ${left} 天`, ...(left !== null && left <= SOON_DAYS && { soon: true }) };
  const again = Boolean(did.taken ?? taken);
  if (did.problem) return { says: `没放成：${did.problem}`, bad: true, act: { text: '再试一次', rename: again } };
  if (again) return { says: '那里已经有同名文件', bad: true, ...days, act: { text: '换个名字放', rename: true } };
  return { path, when: true, ...days, act: { text: '放回来', rename: false } };
}

const PATHS = {
  search: 'M7 2.7a4.3 4.3 0 1 0 0 8.6 4.3 4.3 0 0 0 0-8.6zM10.3 10.3l3.2 3.2',
  plus: 'M8 2.8v10.4M2.8 8h10.4',
  open: 'M3 8h9.8M9 4.2L12.8 8 9 11.8',
  close: 'M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4',
  down: 'M5.6 7l2.4 2.4L10.400 7',
};
const drawing = (d, size) => {
  const root = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  root.setAttribute('viewBox', `0 0 ${size} ${size}`);
  root.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', d);
  root.append(line);
  return root;
};
const icon = (name) => drawing(PATHS[name], 16);

function el(tag, { class: names, text, data = {}, ...rest } = {}, ...children) {
  const node = document.createElement(tag);
  if (names) node.className = names;
  if (tag === 'button') node.type = 'button';
  Object.assign(node.dataset, data);
  for (const [name, value] of Object.entries(rest)) {
    if (value === true) node.setAttribute(name, '');
    else if (value !== false && value !== undefined) node.setAttribute(name, value);
  }
  if (text !== undefined) node.textContent = text;
  node.append(...children.filter(Boolean));
  return node;
}

const onPhone = () => (window.coda?.platform ? window.coda.platform === 'ios' : matchMedia('(hover: none) and (pointer: coarse)').matches);

/**
 * 在 `container` 里画这一页。调用方给：
 * - load({ query, format })、thumbs(paths, signal)（signal 中止就不要了）、plan({ name, format })、create({ name, format })、adopt({ path, dry })、sample()：问模块的 /files、/thumbs、/new（plan 带 dry）、/adopt、/sample，回答照它们的；
 * - lost()、putBack({ id, rename })：问 /lost、/back，没有就不给；
 * - pointed：助手指着的别的几份 { rows(), onChange(run), watch(signal) }，搜索框下一份一行；viewed：「上次看过的」{ watch(draw, signal) }，再下面一行。搜着的时候两样都收起来；
 * - opened：开着的几份 { rows(), taken()（下面不再列的路径）, off(id), onChange(run), watch(signal) }，列在搜索框下的头一段；不给就没有；
 * - strays：旧格子里还留着别的文件的字（strays.mjs）{ watch(draw, signal), drop(id), open(path, id)（就在这一页里开） }，一份一行列在搜索框下；
 * - back：{ path, name, run() }，从一份文件里来的，最上面给一行回去；
 * - open(path, id?, made?)：打开一个文件，打不开自己告诉人（可以用回答里的 complain）；`made`：刚在这里建好的；diagnose()：打开诊断；
 * - failed(error, retry)：列不出来时调，怎么说由调用方定（可以用回答里的 say）；pathOf(text)：粘贴来的字 → 路径（引号、file://）；
 * - `signal`：中止就不再画；`phone`、`now` 不给就自己看。
 * 回答 { refresh(), opening(path, name), say(text, action?), complain(text), close() }：opening 记下正在开这一份，写在它自己那几行上，回答收掉它的；say 在搜索框下面写现在怎样，action 是 { label, run }；complain 写刚才那一下为什么没成，再打字、再点就收起。text 为空收起。
 */
export function filesPage({ container, load, thumbs, plan, create, adopt, sample, lost, putBack, opened, pointed, viewed, strays, back, open, diagnose, failed = () => {}, pathOf = (text) => text.trim(), signal, phone = onPhone(), now = () => Date.now(), formats = FORMATS }) {
  const known = formats.filter((format) => format.home);
  const creatable = known.filter((format) => format.home.create);
  const formatOf = (name) => known.find((format) => format.name === name);
  const stop = new AbortController();
  const ended = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const composingKey = (event) => event.isComposing || event.keyCode === 229;
  const on = (target, type, run, options = {}) => target.addEventListener(type, run, { signal: ended, ...options });

  const state = { shown: null, more: false, groups: null, notes: {}, busy: false, lost: { files: [], total: 0 }, unfolded: false };
  const did = new Map(); // 找回里点过的：记录编号 → { file, was（点过以后怎样，见 lostRow） }
  const going = new Map(); // 正在开的：路径 → { name, times（连点两下是两次） }，只记在这里
  const pictures = new Map(); // 路径和时间 → 缩略图的回答；null 是没有，还没轮到的不记
  let layer = null;

  // —— 不变的那几样 ——
  const input = el('input', { type: 'text', placeholder: '搜索', 'aria-label': '搜索文件，或粘贴路径', enterkeyhint: 'go', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  const clear = el('button', { class: 'ca-files-clear', 'aria-label': '清掉', hidden: true }, icon('close'));
  const add = el('button', { class: 'ca-files-b ca-files-new', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, icon('plus'), el('span', { text: '新建' }));
  const tabs = el('div', { class: 'ca-files-seg ca-files-kinds', role: 'group', 'aria-label': '看哪一种', hidden: true });
  const fault = el('p', { class: 'ca-files-note ca-files-fault', role: 'alert', hidden: true });
  const note = el('p', { class: 'ca-files-note', role: 'status', hidden: true });
  const bar = el('div', { class: 'ca-files-bar' }, el('div', { class: 'ca-files-line' }, el('label', { class: 'ca-files-find' }, icon('search'), input, clear), add), tabs);
  const kept = el('div', { class: 'ca-files-strays', hidden: true });
  const body = el('div', { class: 'ca-files-body' });
  const leads = el('div', { class: 'ca-files-leads', hidden: true });
  const earlier = el('section', { class: 'ca-files-seen', 'aria-label': '上次看过的', hidden: true });
  const opens = el('section', { class: 'ca-files-opens', 'aria-label': '开着的几份', hidden: true });
  const home = back && el('button', { class: 'ca-files-back' }, el('span', { text: `‹ 回到「${back.name}」` }));
  if (home) {
    goes(home, back.path, home.firstElementChild);
    on(home, 'click', () => back.run());
  }
  const scroller = el('div', { class: 'ca-files-scroll' }, home, bar, fault, note, kept, leads, earlier, opens, body);
  const heard = el('p', { class: 'ca-files-heard', role: 'status' }); // 写在行里的，读屏从这里听到：按钮里面的字变了它不报
  const root = el('div', { class: `ca-files${phone ? ' ca-files-phone' : ''}` }, scroller, heard);

  // 手指（或鼠标键）按着时，晚到的回答先不画：按着的那一行换掉或挪开了，这一下就点空，或者点到别的行上。松手、点按办完再补，先后照旧。
  let pressing = null; // 等这一下办完的计时；没按着是 null
  const owed = [];
  const still = (run) => (pressing === null ? run() : void owed.push(run));
  const settled = () => new Promise(still);
  const press = (wait) => {
    clearTimeout(pressing);
    pressing = setTimeout(() => {
      pressing = null;
      for (const run of owed.splice(0)) run();
    }, wait);
  };
  on(root, 'pointerdown', () => press(HELD_MS), { capture: true });
  for (const [type, wait] of [['pointerup', TAP_MS], ['pointercancel', 0], ['contextmenu', 0], ['click', 0]]) on(document, type, () => pressing !== null && press(wait), { capture: true });

  const doer = ({ label, run }) => {
    const button = el('button', { class: 'ca-files-b ca-files-soft', text: label });
    button.addEventListener('click', run);
    return button;
  };
  const complain = (text) => still(() => {
    fault.hidden = !text;
    fault.textContent = text ?? '';
  });
  // 话每秒会换一次（等了几秒）：按钮留着不重画，免得正点着的那一下落空。
  const said = el('span');
  const again = el('button', { class: 'ca-files-b ca-files-soft', hidden: true });
  let acting = null;
  on(again, 'click', () => acting?.());
  note.append(said, again);
  let told = {}; // say 说的
  let apart = ''; // 正在开、页面上没有它那一行的
  const drawNote = () => {
    const { text = apart, action } = told;
    note.hidden = !text;
    said.textContent = text;
    again.hidden = !action;
    acting = action?.run ?? null;
    if (action) again.textContent = action.label;
  };
  const say = (text, action) => still(() => {
    told = text ? { text, action } : {};
    drawNote();
  });

  // —— 正在开的：写在它自己那几行上，别的行一动不动 ——
  /** 点了 `node` 会打开 `path`；正开着时 `spot`（时间、路径、那句说明）换成「正在打开…」，`node` 的高和宽不变。 */
  function goes(node, path, spot) {
    node.dataset.goes = path;
    node.spot = spot;
    spot.classList.add('ca-files-spot');
    return node;
  }
  /** 照 going 画一遍：哪几行重画过，画完都叫一次。 */
  function drawGoing() {
    const listed = new Set();
    for (const node of root.querySelectorAll('[data-goes]')) {
      const busy = going.has(node.dataset.goes);
      listed.add(node.dataset.goes);
      if (busy === Boolean(node.word)) continue;
      if (busy) {
        node.setAttribute('aria-busy', 'true');
        node.spot.after(node.word = el('span', { class: 'ca-files-going', text: '正在打开…' }));
      } else {
        node.removeAttribute('aria-busy');
        node.word.remove();
        node.word = null;
      }
    }
    const line = (here) => {
      const names = [...going].filter(([path]) => listed.has(path) === here).map(([, one]) => one.name);
      return names.length > 0 ? `正在打开 ${names.join('、')}…` : '';
    };
    if (heard.textContent !== line(true)) heard.textContent = line(true);
    apart = line(false);
    drawNote();
  }
  function opening(path, name = path) {
    const one = going.get(path) ?? { name, times: 0 };
    one.times += 1;
    going.set(path, one);
    still(drawGoing);
    return () => {
      one.times -= 1;
      if (one.times === 0) going.delete(path);
      still(drawGoing);
    };
  }

  /** 一次只做一件：打开、新建。 */
  async function attempt(run) {
    if (state.busy || ended.aborted) return;
    state.busy = true;
    complain('');
    try {
      await run();
    } catch (error) {
      if (!ended.aborted) complain(error?.message ?? String(error));
    } finally {
      state.busy = false;
    }
  }
  const openFile = (path, id) => attempt(() => open(path, id));
  strays?.watch((rows) => still(() => {
    kept.hidden = rows.length === 0;
    kept.replaceChildren(...rows.map((one) => {
      const words = el('span', { text: strayText(one) });
      const line = el('p', { class: 'ca-files-note', data: { stray: one.id } }, words);
      if (one.path) goes(line, one.path, words).append(doer({ label: '打开', run: () => attempt(() => strays.open(one.path, one.id)) }));
      if (one.gone) line.append(doer({ label: '不要了', run: () => strays.drop(one.id) }));
      return line;
    }));
    drawGoing();
  }), ended);

  // —— 一个文件 ——
  const keyOf = ({ path, modifiedAt }) => `${modifiedAt} ${path}`;
  const marked = (tag, names, text, query) => el(tag, { class: names }, ...marksOf(text, query).map((part) => (part.hit ? el('mark', { text: part.text }) : document.createTextNode(part.text))));

  function paint(box, file, format) {
    const small = !box.classList.contains('ca-files-pic-big');
    const got = pictures.get(keyOf(file));
    box.classList.toggle('ca-files-wait', !got);
    box.classList.toggle('ca-files-blank', Boolean(got?.blank));
    if (got?.blank) box.replaceChildren(el('span', { text: '空白' }));
    else if (got) box.replaceChildren(format.home.thumb(got, { small }));
    else box.replaceChildren(...(got === null ? [drawing(format.icon, 24)] : []));
  }
  function picture(file, format, big) {
    if (format.home.thumb) {
      const box = el('span', { class: big ? 'ca-files-pic ca-files-pic-big' : 'ca-files-small ca-files-pic' });
      box.paint = () => paint(box, file, format);
      box.file = file;
      box.paint();
      return box;
    }
    const art = format.home.art?.() ?? drawing(format.icon, 24);
    return el('span', { class: big ? 'ca-files-pic ca-files-pic-big ca-files-art' : `ca-files-small ${format.home.art ? 'ca-files-art' : 'ca-files-icon'}` }, art);
  }

  const spoken = (file, format) => `${kindOf(format)}，${file.title}，${whenOf(file.modifiedAt, now())}`;
  const time = (file) => el('time', { datetime: file.modifiedAt, text: whenOf(file.modifiedAt, now()) });
  function opener(names, file, format, when, ...children) {
    const button = el('button', { class: names, title: file.path, 'aria-label': spoken(file, format), data: { path: file.path, format: format.name } }, ...children);
    button.addEventListener('click', () => openFile(file.path));
    return goes(button, file.path, when);
  }
  function row(file, query = '') {
    const format = formatOf(file.format);
    const cut = file.path.lastIndexOf('/') + 1;
    const path = el('span', { class: 'ca-files-path' }, cut > 0 && marked('span', 'ca-files-dir', file.path.slice(0, cut), query), marked('span', '', file.path.slice(cut), query));
    const when = time(file);
    return opener('ca-files-row', file, format, when, picture(file, format, false), el('span', { class: 'ca-files-two' }, marked('span', 'ca-files-name', file.title, query), el('span', { class: 'ca-files-sub' }, path, when)));
  }
  function card(file) {
    const format = formatOf(file.format);
    const cut = file.path.lastIndexOf('/');
    const stem = stemOf(format, file.path.slice(cut + 1));
    // 有标题的，文件名和标题不一样时写文件名；没有标题的名字就是文件名，写它在哪个文件夹。
    const under = format.home.untitled ? file.path.slice(0, Math.max(0, cut)) : folded(stem) !== folded(file.title) ? stem : '';
    const when = time(file);
    return opener('ca-files-card', file, format, when, picture(file, format, true), el('span', { class: 'ca-files-name', text: file.title }),
      el('span', { class: 'ca-files-sub' }, under && el('span', { class: 'ca-files-path' }, el('span', { text: under })), when));
  }
  const many = (files) => files.filter((file) => formatOf(file.format));

  // —— 助手指着的别的几份、上次看过的：不等列表，搜着的时候不挡着 ——
  let last = []; // 上次看过的
  const drawLeads = () => {
    const quiet = Boolean(input.value.trim());
    const rows = quiet ? [] : pointed?.rows() ?? [];
    leads.hidden = rows.length === 0;
    leads.replaceChildren(...rows.map(({ id, path, name, say: words }) => {
      const text = el('span', { text: `助手在「${name}」指着：${words}` });
      const line = el('button', { class: 'ca-files-lead', title: path, data: { pointed: id } }, el('i', { class: 'ca-files-dot' }), text);
      line.addEventListener('click', () => openFile(path, id));
      return goes(line, path, text);
    }));
    const lately = quiet ? [] : last;
    earlier.hidden = lately.length === 0;
    earlier.replaceChildren(el('h2', { text: '上次看过的' }), ...lately.map(({ id, path, name, icon: art }) => {
      const text = el('span', { text: name });
      const one = el('button', { class: 'ca-files-b', title: path, data: { viewed: id } }, drawing(art, 24), text);
      one.addEventListener('click', () => openFile(path, id));
      return goes(one, path, text);
    }));
    drawGoing();
  };

  // —— 开着的几份：不等列表，先画出来 ——
  /** 名单里对得上正在搜的字的。 */
  const openedNow = () => {
    const words = folded(input.value.trim()).split(/\s+/).filter(Boolean);
    return (opened?.rows() ?? []).filter(({ name, path }) => words.every((word) => folded(name).includes(word) || folded(path).includes(word)));
  };
  function openedLine({ id, name, path, icon: art, dot }) {
    const query = input.value;
    const where = marked('span', 'ca-files-where', path, query);
    const go = el('button', { class: 'ca-files-row', title: path, data: { path, opened: id } }, el('span', { class: 'ca-files-small ca-files-icon' }, drawing(art, 24)),
      el('span', { class: 'ca-files-two' }, el('span', { class: 'ca-files-called' }, marked('span', 'ca-files-name', name, query), dot && el('i', { class: 'ca-files-dot', role: 'img', 'aria-label': '有更新' })), el('span', { class: 'ca-files-sub' }, where)));
    goes(go, path, where).addEventListener('click', () => openFile(path, id));
    const off = el('button', { class: 'ca-files-off', title: '从名单里去掉', 'aria-label': `从名单里去掉「${name}」`, data: { off: id } }, icon('close'));
    off.addEventListener('click', () => opened.off(id));
    return el('div', { class: 'ca-files-open' }, go, off);
  }
  function drawOpened() {
    const rows = openedNow();
    // 去掉一份以后，键盘焦点留在原来那个位置上。
    const all = () => [...opens.querySelectorAll('button')];
    const held = all().indexOf(document.activeElement);
    opens.hidden = rows.length === 0;
    opens.replaceChildren(...(rows.length === 0 ? [] : [el('h2', {}, document.createTextNode('开着的几份'), el('em', { text: String(rows.length) })), ...rows.map(openedLine)]));
    drawGoing();
    if (held >= 0) (all()[Math.min(held, all().length - 1)] ?? input).focus({ preventScroll: true });
  }

  /** 列表画好以后再要缩略图：一批一批，从上往下。模块说还没轮到的接着要；没要到的（整批没答、这会儿没做成的那几张）留着占位、不记成「没有」，下回画列表再要。 */
  let asking = null; // 正在要的这一串的中止
  let round = 0; // 列表画到第几回
  const missed = new Map(); // 没做成的 → 第几回画列表时问的：那一回里不再问
  function dropPictures() {
    asking?.abort();
    asking = null;
  }
  async function fetchPictures() {
    round += 1;
    if (asking) return; // 正在要的那一串会看到新画的
    const mine = (asking = new AbortController());
    const unwanted = AbortSignal.any([mine.signal, ended]);
    try {
      for (;;) {
        const turn = round;
        const boxes = [...body.querySelectorAll('.ca-files-pic')].filter((box) => box.file && !pictures.has(keyOf(box.file)) && missed.get(keyOf(box.file)) !== turn);
        const files = [...new Map(boxes.map((box) => [keyOf(box.file), box.file])).values()].slice(0, THUMBS_AT_ONCE);
        if (files.length === 0 || unwanted.aborted) return;
        const answer = await thumbs(files.map((file) => file.path), unwanted).catch(() => null);
        if (unwanted.aborted) return;
        const [later, undone] = [new Set(answer?.later), new Set(answer?.failed)];
        if (answer) files.forEach((file, at) => {
          if (undone.has(at)) missed.set(keyOf(file), turn);
          else if (!later.has(at)) pictures.set(keyOf(file), answer.thumbs?.[at] ?? null);
        });
        for (const box of body.querySelectorAll('.ca-files-pic')) if (box.file && files.some((file) => keyOf(file) === keyOf(box.file))) box.paint();
        if ((!answer || later.size >= files.length) && turn === round) return; // 一张都没答上就不接着问，下回画列表再要
      }
    } finally {
      if (asking === mine) asking = null;
    }
  }

  // —— 找回：没提交就归档的，最下面一段，默认收着 ——
  const losts = el('div', { class: 'ca-files-losts', hidden: true });
  function lostLine(file) {
    const format = formatOf(file.format);
    const { path, when, left, soon, says, bad, over, act } = lostRow(file, did.get(file.id)?.was);
    const button = act && el('button', { class: 'ca-files-b ca-files-soft', text: act.text, 'aria-label': `${act.text}：${file.title}`, data: { lost: file.id }, disabled: putting.has(file.id) });
    button?.addEventListener('click', () => (act.open ? openFile(act.open) : bringBack(file, act.rename)));
    const art = el('span', { class: `ca-files-small ${format.home.art ? 'ca-files-art' : 'ca-files-icon'}` }, format.home.art?.() ?? drawing(format.icon, 24));
    const words = says && el('span', { class: `${path ? 'ca-files-left' : 'ca-files-says'}${bad ? ' ca-files-bad' : ''}`, text: says });
    const line = el('div', { class: `ca-files-lost${over ? ' ca-files-over' : ''}`, title: path ?? file.path }, art, el('span', { class: 'ca-files-two' }, el('span', { class: 'ca-files-name', text: file.title }), el('span', { class: 'ca-files-sub' },
      path && el('span', { class: 'ca-files-where', text: path }), words,
      when && el('time', { datetime: file.at, text: whenOf(file.at, now()) }), left && el('span', { class: `ca-files-left${soon ? ' ca-files-bad' : ''}`, text: left }))), button);
    return act?.open ? goes(line, act.open, words) : line;
  }
  function drawLost() {
    drawLosts();
    drawGoing();
  }
  function drawLosts() {
    // 点过的留在原处，写着结果；模块那边已经不列它了。
    const files = [...new Map([...state.lost.files, ...[...did.values()].filter(({ was }) => was.path || was.expired).map(({ file }) => file)].map((file) => [file.id, file])).values()]
      .filter((file) => formatOf(file.format) && (!state.shown || file.format === state.shown)).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1));
    losts.hidden = files.length === 0;
    root.classList.toggle('ca-files-refind', !losts.hidden); // 一个文件都没有的那种摆法要给它让地方
    if (losts.hidden) return losts.replaceChildren();
    const over = files.filter(({ id }) => did.get(id)?.was.path || did.get(id)?.was.expired).length;
    const total = files.length - over + (state.shown ? 0 : state.lost.total - state.lost.files.length);
    const toggle = el('button', { class: 'ca-files-more', 'aria-expanded': String(state.unfolded) }, el('b', { text: '找回' }), el('span', { text: String(total) }), el('small', { text: '没提交就归档的' }), icon('down'));
    toggle.addEventListener('click', () => {
      state.unfolded = !state.unfolded;
      body.style.paddingBottom = '';
      drawLost();
      losts.querySelector('.ca-files-more').focus({ preventScroll: true });
    });
    losts.replaceChildren(toggle, ...(state.unfolded ? [...files.map(lostLine), state.lost.total > state.lost.files.length && hint(`先列最近的 ${state.lost.files.length} 份。`), hint('放回来的是在 Artifacts 里最后看到的样子，批注和版本都在。')].filter(Boolean) : []));
  }
  /** 重画以后点开的「找回」还在眼前原来的地方：放回来一份，上面就多出一行，手指底下的不能换成别的一份。 */
  function steady(run) {
    const top = () => losts.getBoundingClientRect().top;
    const before = losts.isConnected && state.unfolded ? top() : null;
    run();
    if (before === null || losts.hidden) return;
    const moved = top() - before;
    // 还能往下滚多少，按内容真正的底算：页面短的时候 scrollHeight 把底下的空白也算进去了。
    const room = body.getBoundingClientRect().bottom + parseFloat(getComputedStyle(scroller).paddingBottom) - scroller.getBoundingClientRect().bottom;
    if (moved > room) body.style.paddingBottom = `${(parseFloat(body.style.paddingBottom) || 0) + moved - room}px`;
    scroller.scrollTop += moved;
  }
  /** 列表画好以后再问，问不到就照上一次的。 */
  let findingLost = Promise.resolve(); // 一次一次问：后问的看得到刚放回来的
  function fetchLost() {
    if (!lost) return findingLost;
    findingLost = findingLost.then(lost).then(async (answer) => {
      await settled();
      if (ended.aborted || !Array.isArray(answer?.files)) return;
      state.lost = answer;
      for (const [id, { was }] of did) if (!was.path && !was.expired && !was.problem) did.delete(id); // 有没有同名的，照刚问来的
      drawLost();
    }).catch(() => {});
    return findingLost;
  }
  const putting = new Set(); // 正在放的几份；各放各的，不用一个等一个
  async function bringBack(file, rename) {
    if (putting.has(file.id) || ended.aborted) return;
    putting.add(file.id);
    complain('');
    drawLost();
    const was = await putBack({ id: file.id, rename }).catch((error) => ({ problem: error?.message ?? String(error), taken: rename }));
    putting.delete(file.id);
    await settled();
    if (ended.aborted) return;
    did.set(file.id, { file, was });
    const free = [null, document.body].includes(document.activeElement); // 点过的按钮停用时焦点就掉了，还给它
    drawLost();
    if (free) losts.querySelector(`[data-lost="${CSS.escape(file.id)}"]`)?.focus({ preventScroll: true });
    stale = true;
    if (!input.value.trim()) void look(); // 上面的列表里多了一个；别的几行有没有同名的也重新看。没等到回答、其实放成了的，这一问也就清楚了
  }

  // —— 两种样子：分段列、搜到的 ——
  const diagnoseButton = () => {
    const button = el('button', { class: 'ca-files-quiet', text: '连接和诊断' });
    button.addEventListener('click', () => diagnose());
    return button;
  };
  const hint = (text) => el('p', { class: 'ca-files-hint', text });
  const incomplete = ({ truncated, skipped }) => [truncated && '工作目录太大，没有列全，可以粘贴路径打开。', skipped && `有 ${skipped} 个文件夹读不了，里面的没有列。`].filter(Boolean).map(hint);
  const wide = () => (root.clientWidth || container.clientWidth) >= WIDE;

  let inputRevision = 0;
  function choose(name) {
    if (name !== state.shown) inputRevision += 1;
    Object.assign(state, { shown: name, more: false });
    body.style.paddingBottom = '';
    if (input.value.trim()) look();
    else draw();
    scroller.scrollTop = 0;
  }
  function drawTabs(kinds, shown) {
    tabs.hidden = kinds.length < 2;
    tabs.classList.toggle('ca-files-many', kinds.length > 4);
    tabs.replaceChildren(...[null, ...kinds].map((format) => {
      const mine = (format?.name ?? null) === (shown?.name ?? null);
      const button = el('button', { class: `ca-files-b${mine ? ' ca-files-on' : ''}`, 'aria-pressed': String(mine), data: { kind: format?.name ?? '' }, text: format ? kindOf(format) : '全部' });
      button.addEventListener('click', () => choose(format?.name ?? null));
      return button;
    }));
  }

  function drawEmpty() {
    state.shown = null;
    const start = el('div', { class: 'ca-files-acts' }, ...creatable.map((format) => {
      const button = el('button', { class: 'ca-files-b ca-files-soft', text: `新建${format.words.file}`, data: { create: format.name } });
      button.addEventListener('click', () => openLayer(format.name));
      return button;
    }));
    const samples = known.filter((format) => format.home.sample).map((format) => {
      const button = el('button', { class: 'ca-files-b ca-files-plain', text: format.home.sample, data: { sample: format.name } });
      button.addEventListener('click', () => attempt(async () => open((await sample()).path, undefined, true)));
      return button;
    });
    body.replaceChildren(el('div', { class: 'ca-files-zero' }, el('p', { text: `这里还没有${known.map((format) => format.words.file).join('、').replace(/、([^、]*)$/, '和$1')}` }), start, ...samples, losts, diagnoseButton()));
    drawLost();
  }

  function draw() {
    if (!state.groups) return;
    const empty = state.groups.length === 0 && !state.notes.truncated && !state.notes.skipped && !opened?.rows().length;
    root.classList.toggle('ca-files-empty', empty);
    if (empty) return drawEmpty();
    const { kinds, shown, recent, sections, aside } = layoutOf(state.groups, { shown: state.shown, wide: wide(), formats, opened: opened?.taken() ?? last.map((one) => one.path) });
    state.shown = shown?.name ?? null;
    drawTabs(kinds, shown);
    const listOf = (format, files) => (format.home.look === 'cards' ? [el('div', { class: 'ca-files-grid' }, ...files.map(card))] : files.map((file) => row(file)));
    const parts = [];
    if (recent.length > 0) parts.push(el('section', {}, el('h2', { text: '最近' }), ...recent.map((file) => row(file))));
    for (const { format, total, files, cut } of sections) {
      const section = el('section', { class: `ca-files-${format.home.look}`, 'aria-label': kindOf(format), data: { section: format.name } });
      if (!shown) {
        const all = cut && el('button', { text: '看全部', 'aria-label': `看全部${kindOf(format)}`, data: { all: format.name } });
        if (all) all.addEventListener('click', () => choose(format.name));
        section.append(el('h2', {}, document.createTextNode(kindOf(format)), el('em', { text: String(total) }), all));
      }
      section.append(...listOf(format, files));
      if (shown && cut) section.append(hint(`先列最近的 ${files.length} 个，共 ${total} 个；别的搜一下就有。`));
      parts.push(section);
    }
    if (aside.total > 0) {
      const toggle = el('button', { class: 'ca-files-more', 'aria-expanded': String(state.more) }, el('b', { text: '其他' }), el('span', { text: String(aside.total) }), el('small', { text: aside.why.join('、') }), icon('down'));
      toggle.addEventListener('click', () => {
        state.more = !state.more;
        draw();
        body.querySelector('.ca-files-more').focus({ preventScroll: true });
      });
      parts.push(toggle);
      if (state.more) {
        parts.push(...aside.files.map((file) => row(file)));
        if (aside.total > aside.files.length) parts.push(hint(`先列 ${aside.files.length} 个，别的搜一下就有。`));
      }
    }
    body.replaceChildren(...parts, losts, ...incomplete(state.notes), diagnoseButton());
    fetchPictures();
    drawLost();
  }

  /** 一行可以按的话：打开（带 path 的，画箭头）、新建和另存（画加号）。 */
  function doing(text, about, run, data) {
    const button = el('button', { class: 'ca-files-do', data }, icon(data.path ? 'open' : 'plus'), el('span', { class: 'ca-files-two' }, el('span', { class: 'ca-files-name', text }), about && el('span', { class: 'ca-files-sub', text: about })));
    button.addEventListener('click', () => attempt(run));
    return button;
  }

  const openable = (path) => formats.some((format) => format.extensions.some((end) => path.toLowerCase().endsWith(end))); // 不列的格式写明了路径也打得开
  const offer = (path) => doing(`打开 ${path}`, '', () => open(path), { path });

  /** 没搜到时能做什么：指着的文件存在就打开它；新建成这个名字；不能建的路径照样让人打开试试。 */
  async function offers(query) {
    const wanted = creatable.filter((format) => !state.shown || format.name === state.shown);
    const seen = new Set();
    const asked = wanted.map((format) => planName(query, format.name, formats)).filter(({ path, format }) => path && formatOf(format)?.home.create && !seen.has(path) && seen.add(path));
    const plans = await Promise.all(asked.map((one) => plan({ name: query, format: one.format }).then((answer) => ({ ...one, ...answer }), () => null)));
    const parts = plans.filter((one) => one?.path && !one.reason).map((one) => {
      const { words } = formatOf(one.format);
      if (one.exists) return doing(`打开 ${one.path}`, '', () => open(one.path), { path: one.path });
      return doing(`新建${words.file}「${one.stem}」`, `存成 ${one.path}`, () => make(query, one.format), { make: one.path });
    });
    const path = pathOf(query);
    if (parts.length === 0 && openable(path)) parts.push(offer(path));
    return parts;
  }

  /** 指着一个别的扩展名的文件，里面可能是我们认得的内容：问一问。回答 { parts, settled（不用再给别的） }。 */
  async function strange(query) {
    const path = pathOf(query);
    const listed = known.some((format) => format.extensions.some((end) => path.toLowerCase().endsWith(end)));
    if (listed || !known.some((format) => format.home.adopts?.some((end) => path.toLowerCase().endsWith(end)))) return { parts: [], settled: false };
    const found = await adopt({ path, dry: true }).catch(() => ({ state: 'missing' }));
    if (found.state === 'refused') return { parts: [el('p', { class: 'ca-files-no', text: found.reason })], settled: true };
    if (found.state !== 'ready' || !formatOf(found.format)) return { parts: [], settled: false };
    const { words } = formatOf(found.format);
    const act = found.exists
      ? doing('打开它', `已经有 ${found.path}`, () => open(found.path), { path: found.path })
      : doing(`存成${words.file}并打开`, `另存成 ${found.path}，原来的文件不动`, async () => open((await adopt({ path })).path, undefined, true), { adopt: found.path });
    return { parts: [el('p', { class: 'ca-files-no', text: `${path.split('/').pop()} 里是${words.file}「${found.title}」` }), act], settled: true };
  }

  async function drawFound(query, answer, asked) {
    const special = await strange(query);
    const listed = openedNow();
    const shown = opened ? opened.taken().filter((path) => listed.some((one) => one.path === path)) : [];
    const files = many(answer.files).filter((file) => !shown.includes(file.path)); // 开着的几份在上面列着
    const exact = answer.exact ? [offer(answer.exact)] : []; // 打的正好是一个在的、没搜到的文件：模块说的，这里不猜
    const rest = files.length > 0 || listed.length > 0 || exact.length > 0 || special.settled ? [] : [el('p', { class: 'ca-files-no', text: `没有找到「${query}」` }), ...await offers(query)];
    await settled();
    if (ended.aborted || wants() !== asked) return;
    root.classList.remove('ca-files-empty');
    if (state.groups) drawTabs(layoutOf(state.groups, { formats }).kinds, formatOf(state.shown));
    body.replaceChildren(...special.parts, ...exact, ...files.map((file) => row(file, query)), ...rest,
      ...(answer.total > answer.files.length ? [hint(`找到 ${answer.total} 个，先列 ${answer.files.length} 个，再多打几个字。`)] : []), ...incomplete(answer));
    drawGoing();
    fetchPictures();
  }

  // 同时只有一次在问；问的时候字又变了，回来后按最新的再问一次，中间的不问。
  let looking = null;
  let drawn = null; // 现在画的是哪一次问的
  let stale = false; // 正问着的时候又放回来一份：那次的回答里没有它，再问一次
  let broken = false; // 调用方写着列不出来的原因，下次列出来就收掉
  const wants = () => JSON.stringify([input.value.trim(), input.value.trim() ? state.shown : null]);
  function look() {
    looking ??= (async () => {
      let asked;
      do {
        asked = wants();
        stale = false;
        const [query] = JSON.parse(asked);
        try {
          const answer = await load(query ? { query: pathOf(query), ...(state.shown && { format: state.shown }) } : { query: '' });
          await settled();
          if (ended.aborted) return;
          if (broken) say('');
          broken = false;
          if (query) await drawFound(query, answer, asked);
          else if (!input.value.trim()) {
            const { groups, ...notes } = answer;
            for (const [key, got] of pictures) if (got === null) pictures.delete(key); // 上次没要到的再要一次
            Object.assign(state, { groups, notes });
            steady(draw);
            void fetchLost();
          }
          if (asked === wants()) drawn = asked;
        } catch (error) {
          await settled();
          if (ended.aborted) return;
          if (asked !== wants()) continue;
          broken = true;
          failed(error, look);
          // 列不出来，写明了路径的照样能打开。
          if (query) {
            body.replaceChildren(...(openable(pathOf(query)) ? [offer(pathOf(query))] : []));
            drawGoing();
          }
          return;
        }
      } while (stale || wants() !== asked);
    })().finally(() => { looking = null; });
    return looking;
  }

  // —— 新建 ——
  async function make(name, format) {
    const made = await create({ name, format });
    if (!ended.aborted) await open(made.path, undefined, true);
  }

  function closeLayer(refocus = false) {
    if (!layer) return;
    layer.gone.abort();
    layer.node.remove();
    layer = null;
    add.classList.remove('ca-files-on');
    add.setAttribute('aria-expanded', 'false');
    if (refocus) (add.offsetParent ? add : body.querySelector('button'))?.focus({ preventScroll: true });
  }

  function openLayer(format) {
    closeLayer();
    const mine = { format, plan: null, gone: new AbortController() };
    const name = el('input', { type: 'text', 'aria-label': '名字', placeholder: '名字', enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
    const kinds = creatable.map((one) => el('button', { class: 'ca-files-b', text: one.words.file, data: { kind: one.name } }));
    const says = el('small', { role: 'status' });
    const go = el('button', { class: 'ca-files-b ca-files-solid' });
    mine.node = el('div', { class: 'ca-files-layer', role: 'dialog', 'aria-label': '新建' }, el('div', { class: 'ca-files-namebox' }, name), kinds.length > 1 && el('div', { class: 'ca-files-seg', role: 'group', 'aria-label': '建成哪一种' }, ...kinds), el('div', { class: 'ca-files-foot' }, says, go));
    layer = mine;
    root.append(mine.node);
    add.classList.add('ca-files-on');
    add.setAttribute('aria-expanded', 'true');

    const show = (planned) => {
      mine.plan = planned;
      for (const button of kinds) {
        const chosen = button.dataset.kind === planned.format;
        button.classList.toggle('ca-files-on', chosen);
        button.setAttribute('aria-pressed', String(chosen));
      }
      says.classList.toggle('ca-files-bad', Boolean(planned.reason));
      says.textContent = planned.reason ?? (!planned.path ? '' : planned.exists ? `已经有 ${planned.path}` : `存成 ${planned.path}`);
      go.textContent = planned.exists ? '打开它' : '新建';
      go.disabled = !planned.path || Boolean(planned.reason);
    };
    // 字面上看得出来的当场写；文件夹在不在、有没有同名的停手再问，问不到就等按下去时由模块核对。
    let timer = null;
    let revision = 0;
    const update = () => {
      const version = ++revision;
      const text = name.value;
      const literal = planName(text, mine.format, formats);
      show(literal);
      clearTimeout(timer);
      if (!literal.path) return;
      timer = setTimeout(async () => {
        const answer = await plan({ name: text, format: mine.format }).catch(() => null);
        if (answer && layer === mine && revision === version && mine.plan.format === answer.format) show({ ...literal, ...answer });
      }, PLAN_DELAY_MS);
    };
    const submit = () => attempt(async () => {
      const planned = mine.plan;
      if (!planned.path || planned.reason) return;
      if (planned.exists) {
        closeLayer();
        return open(planned.path);
      }
      go.disabled = true;
      const version = revision;
      let made;
      try {
        made = await create({ name: name.value, format: mine.format });
      } catch (error) {
        if (layer === mine && revision === version) show({ ...planned, reason: error?.message ?? String(error) });
        return;
      }
      if (ended.aborted) return;
      if (layer !== mine || revision !== version) {
        await looking;
        if (!ended.aborted) await look();
        return;
      }
      // 刚好被别处建出来了：没有覆盖，改成打开它。
      if (made.exists) return show({ ...planned, ...made });
      closeLayer();
      await open(made.path, undefined, true);
    });
    const local = { signal: mine.gone.signal };
    name.addEventListener('input', update, local);
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !composingKey(event)) submit();
    }, local);
    go.addEventListener('click', submit, local);
    for (const button of kinds) {
      button.addEventListener('click', () => {
        // 扩展名写明了是别的一种：换过去时一起去掉。
        if (mine.plan.forced) name.value = stemOf(formats.find((one) => one.name === mine.plan.format), name.value.trim());
        mine.format = button.dataset.kind;
        update();
        name.focus({ preventScroll: true });
      }, local);
    }
    mine.gone.signal.addEventListener('abort', () => clearTimeout(timer));
    update();
    name.focus({ preventScroll: true });
  }

  // —— 输入和手势 ——
  let timer = null;
  const typing = () => {
    dropPictures(); // 换了字：上一批没画完的不接着画
    clear.hidden = !input.value;
    complain('');
    say('');
    drawLeads();
    drawOpened();
    clearTimeout(timer);
    if (input.value.trim()) return void (timer = setTimeout(look, SEARCH_DELAY_MS));
    drawn = null;
    draw(); // 清空了立刻回到分段的样子
    look();
  };
  let before = '';
  on(input, 'input', (event) => {
    inputRevision += 1;
    if (!before && input.value.trim()) state.shown = null; // 开始搜就搜全部，再按种类收窄
    before = input.value.trim();
    if (event.isComposing) clearTimeout(timer);
    else typing();
  });
  on(input, 'compositionstart', () => { inputRevision += 1; });
  on(input, 'compositionend', typing);
  // 回车打开第一个文件；字还没搜完先等它。新建、另存要人看见了再按，刚搜出来的那一下不算。
  on(input, 'keydown', async (event) => {
    if (event.defaultPrevented || composingKey(event)) return;
    if (event.key === 'Escape' && input.value) {
      event.stopPropagation();
      inputRevision += 1;
      input.value = before = '';
      typing();
    }
    if (event.key !== 'Enter' || !input.value.trim()) return;
    clearTimeout(timer);
    const asked = wants();
    const revision = inputRevision;
    const seen = drawn === asked;
    if (!seen) await look();
    if (ended.aborted || inputRevision !== revision || wants() !== asked || drawn !== asked) return;
    // 名字、路径和打的一模一样的排最前，不然名单里沾边的会抢在前面。
    const typed = folded(pathOf(input.value));
    const rows = [...opens.querySelectorAll('[data-path]'), ...body.querySelectorAll('[data-path]')];
    const exact = (names) => rows.find((node) => names(node).some((name) => folded(name ?? '') === typed));
    (exact((node) => [node.dataset.path]) ?? exact((node) => [node.dataset.path.split('/').pop(), node.querySelector('.ca-files-name')?.textContent])
      ?? opens.querySelector('[data-path]') ?? body.querySelector(seen ? '[data-path], [data-make], [data-adopt]' : '[data-path]'))?.click();
  });
  on(clear, 'click', () => {
    inputRevision += 1;
    input.value = before = '';
    typing();
    input.focus();
  });
  on(add, 'click', () => (layer ? closeLayer() : openLayer(creatable.find((format) => format.name === state.shown)?.name ?? creatable[0].name)));
  add.hidden = creatable.length === 0;
  on(root, 'keydown', (event) => {
    if (event.key !== 'Escape' || composingKey(event) || !layer) return;
    event.stopPropagation();
    closeLayer(true);
  });
  // 点旁边收掉新建那一层，这一下不再点到下面的东西；切换、＋ 照常。
  on(root, 'click', (event) => {
    if (!layer || layer.node.contains(event.target) || add.contains(event.target)) return;
    closeLayer();
    if (body.contains(event.target)) event.stopPropagation();
  }, { capture: true });
  // 手机上键盘挡着下半截列表：手指一拖就收起键盘。
  on(scroller, 'touchmove', () => document.activeElement === input && input.blur(), { passive: true });
  // 变宽变窄时一段列几个也跟着变。
  let was = null;
  const sizes = new ResizeObserver(() => {
    const is = wide();
    root.classList.toggle('ca-files-wide', is);
    if (was !== null && was !== is && !input.value.trim()) draw();
    was = is;
  });
  sizes.observe(root);
  const close = () => {
    clearTimeout(timer);
    closeLayer();
    sizes.disconnect();
    root.remove();
  };
  ended.addEventListener('abort', close, { once: true });

  container.append(root);
  if (pointed) {
    ended.addEventListener('abort', pointed.onChange(() => still(drawLeads)), { once: true });
    drawLeads();
    pointed.watch(ended);
  }
  viewed?.watch((rows) => still(() => {
    if (ended.aborted || JSON.stringify(rows) === JSON.stringify(last)) return;
    last = rows;
    drawLeads();
    if (!input.value.trim()) draw(); // 「最近」里不重复列
  }), ended);
  if (opened) {
    let ids = null; // 名单换了，「最近」里跟着增减；只是亮点、标题来了不重画下面
    const changed = () => {
      const now = JSON.stringify([opened.rows().map((one) => one.id), opened.taken()]);
      drawOpened();
      if (ids !== null && now !== ids && !input.value.trim()) draw();
      ids = now;
    };
    ended.addEventListener('abort', opened.onChange(() => still(changed)), { once: true });
    changed();
    opened.watch(ended);
  }
  return { refresh: look, opening, say, complain, close: () => stop.abort() };
}
