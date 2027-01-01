// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 零件清单：外框给的那一块（Mac 停右边，iPhone 从底下出来）。行来自零件表和 `labelsOf`，不另起名。
 * 平时是一棵树，默认收着，选着的那件自动展开到看得见；按名字找是平铺，写整条路。点一行和点画面上那一件是一回事。
 * 只画眼前的行（两千件的表也一样快），行头的小图闲时一帧画一张。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { ModelShown } from '@openartifactsai/runtime';
import { standing } from '@openartifactsai/editor-kit/chrome/standing';
import { MODEL, modelOf, type ModelCode, type PartData, type Table } from './host.ts';
import { mountOne, type OneHost } from './one.tsx';
import type { Part, World } from './world.ts';
import type { Edits } from './worn.ts';

/** 按名字找最多列这么多行。 */
const FOUND = 200;
/** 缩进封顶几格。 */
const DEEP = 6;
const ROW = { mouse: 34, touch: 50 };
const INDENT = { mouse: 14, touch: 16 };
/** 眼前之外上下多画几行：滚的时候不露白。 */
const SPARE = 4;
const FOLD = '<svg viewBox="0 0 16 16"><path d="M6 4.5L9.5 8 6 11.5"/></svg>';
const TICK = '<svg viewBox="0 0 18 18"><rect x="1.75" y="1.75" width="14.5" height="14.5" rx="4"/><path d="M5.4 9.3l2.5 2.5 4.8-5.3"/></svg>';
const LACKS = (lacks: readonly string[]): string => `${lacks.join('、')}画不准`;
const CHECKED = { on: 'true', off: 'false', some: 'mixed' } as const;

export interface PartsList {
  /** 模型、选着的、查的字有什么变了。每一帧叫一次也不费事：没变不动。 */
  draw(): void;
  toggle(): void;
  /** 和一打开时不一样的开关。 */
  turned(): boolean | null;
  stop(): void;
}

export interface PartsListHost {
  chrome: Chrome;
  touch: boolean;
  code: ModelCode;
  /** 摆着的那一份；还没画出来是 `null`。 */
  world(): World | null;
  /** 选着的几件。 */
  chosen(): readonly string[];
  /** 点了一行：和点画面上那一件一样。 */
  pick(part: string, shift: boolean): void;
  /** 手停在哪一行上：画面描那一件；离开给 `null`。 */
  hover(part: string | null): void;
  /** 眼前藏着、只看着的。 */
  shown(): ModelShown;
  /** 点了行尾的勾。 */
  tick(part: string): void;
  /** 看着旧版本：列那一版的零件，只能看，勾灰着、点行不做事（和图片的图层一样）。 */
  frozen(): boolean;
  /** `只看它`。 */
  only(part: string): void;
  /** 这一件的小图；画不出来是 `null`。 */
  thumb(part: Part): HTMLCanvasElement | null;
  /** 「这一件」那几样，摆在清单底下；iPhone 上是第二页。 */
  one: OneHost;
  /** iPhone 上「这一件」那一页底下的三颗。`before` 按住就看原来的。 */
  foot: { steps(): { undo: boolean; redo: boolean }; edited(): boolean; undo(): void; redo(): void; before(): void };
  /** 已经改了的：换了样子的那几件，小图重画。 */
  edits(): Edits;
  /** 上次停在这里时 `turned()` 回答的。 */
  was: boolean | null;
}

interface Row { id: string; data: PartData; depth: number; kids: boolean }
/** 一份表排成清单的底子：各件底下是谁、叫什么，只算一次。 */
interface Index { world: World; of: Table; kids: Map<string, string[]>; names: Map<string, { label: string; path: string }>; ups: Map<string, string | null>; count: number }

function indexOf(code: ModelCode, world: World): Index {
  const { table } = world;
  const kids = new Map<string, string[]>([[MODEL, []]]);
  const ups = new Map<string, string | null>();
  const ids = [...table.keys()].filter((id) => id !== MODEL);
  const at = (id: string): number => (table.get(id) as PartData).at;
  ids.sort((a, b) => at(a) - at(b));
  for (const id of ids) {
    const { up } = table.get(id) as PartData;
    const above = up === null ? MODEL : `parts/${up}`;
    ups.set(id, up === null ? null : above);
    if (!kids.has(above)) kids.set(above, []);
    kids.get(above)!.push(id);
  }
  return { world, of: table, kids, names: code.parts.labelsOf(table), ups, count: ids.length };
}

export function connectParts({ chrome, touch, code, world, chosen, pick, hover, shown, tick, only, frozen, thumb, one, foot: below, edits, was }: PartsListHost): PartsList {
  const height = touch ? ROW.touch : ROW.mouse;
  const open = new Set<string>();
  let word = '';
  let index: Index | null = null;
  let box: HTMLElement | null = null;
  let space: HTMLElement | null = null;
  let find: HTMLInputElement | null = null;
  let foot: HTMLElement | null = null;
  const rows = new Map<string, HTMLElement>();
  const pictures = new Map<string, HTMLCanvasElement | null>();
  let drawnFor: World | null = null;
  let seenChosen = '';
  let given = '';
  let list: Row[] = [];
  let listed = '';
  /** 清单版本号：展开、查的字、换了一份就加一。 */
  let stamp = 0;
  let idle = 0;
  /** 「这一件」那一块，和 iPhone 上现在看的是哪一页。 */
  let hand: HTMLElement | null = null;
  let acts: HTMLButtonElement[] = [];
  let page: 'parts' | 'one' = 'parts';
  let worn: Edits | null = null;
  const signs = new Map<string, string>();

  /** 改过的那几件和它们上面各层的小图不作数了。 */
  function repaint(have: Index): void {
    const now = edits();
    if (now === worn) return;
    worn = now;
    const next = new Map<string, string>();
    for (const [id, one] of now) for (let at: string | null = id; at; at = have.ups.get(at) ?? null) next.set(at, `${next.get(at) ?? ''}${id}${JSON.stringify(one)}`);
    for (const id of new Set([...signs.keys(), ...next.keys()])) if (signs.get(id) !== next.get(id)) pictures.delete(id);
    signs.clear();
    for (const [id, sign] of next) signs.set(id, sign);
    given = '';
  }

  const ready = (): Index | null => {
    const now = world();
    if (!now) return null;
    if (index?.world !== now) {
      index = indexOf(code, now);
      stamp += 1;
    }
    return index;
  };

  /** 眼前该列哪几行。 */
  function rowsNow(have: Index): { list: Row[]; more: number } {
    const table = have.of;
    const row = (id: string, depth: number): Row => ({ id, data: table.get(id) as PartData, depth, kids: (have.kids.get(id)?.length ?? 0) > 0 });
    if (word) {
      const wanted = word.toLowerCase();
      const found = [...have.names].filter(([id, one]) => id !== MODEL && one.label.toLowerCase().includes(wanted));
      return { list: found.slice(0, FOUND).map(([id]) => row(id, 0)), more: Math.max(0, found.length - FOUND) };
    }
    const out: Row[] = [];
    const walk = (above: string, depth: number): void => {
      for (const id of have.kids.get(above) ?? []) {
        out.push(row(id, depth));
        if (open.has(id)) walk(id, depth + 1);
      }
    };
    walk(MODEL, 0);
    return { list: out, more: 0 };
  }

  function note(text: string): HTMLElement {
    const p = document.createElement('p');
    p.className = 'td-none';
    p.textContent = text;
    return p;
  }

  function makeRow(id: string): HTMLElement {
    const node = document.createElement('div');
    node.className = 'td-row';
    node.dataset.part = id;
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    const fold = document.createElement('button');
    fold.type = 'button';
    fold.className = 'td-fold';
    fold.innerHTML = FOLD;
    const picture = document.createElement('span');
    picture.className = 'td-thumb';
    const name = document.createElement('span');
    name.className = 'td-name';
    name.append(document.createElement('b'), document.createElement('small'));
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'td-tick';
    eye.innerHTML = TICK;
    eye.setAttribute('role', 'checkbox');
    eye.addEventListener('click', (event) => {
      event.stopPropagation();
      tick(id);
    });
    node.append(fold, picture, name, eye);
    fold.addEventListener('click', (event) => {
      event.stopPropagation();
      if (open.has(id)) open.delete(id);
      else open.add(id);
      stamp += 1;
      draw();
    });
    const press = (shift: boolean): void => pick(id, shift);
    node.addEventListener('click', (event) => press(event.shiftKey));
    node.addEventListener('keydown', (event) => {
      if (event.target !== node || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      press(event.shiftKey);
    });
    // ⇧ 点时别把字选蓝了。
    node.addEventListener('mousedown', (event) => {
      if (event.shiftKey) event.preventDefault();
    });
    if (!touch) {
      node.addEventListener('pointerenter', () => hover(id));
      node.addEventListener('pointerleave', () => hover(null));
    }
    return node;
  }

  function fill(node: HTMLElement, row: Row, on: boolean): void {
    const names = index!.names.get(row.id)!;
    node.style.paddingLeft = `${Math.min(row.depth, DEEP) * (touch ? INDENT.touch : INDENT.mouse)}px`;
    node.toggleAttribute('data-on', on);
    node.setAttribute('aria-pressed', String(on));
    const fold = node.children[0] as HTMLButtonElement;
    const opened = open.has(row.id);
    fold.style.visibility = row.kids && !word ? '' : 'hidden';
    fold.toggleAttribute('data-open', opened);
    fold.setAttribute('aria-label', opened ? '收起底下的' : '展开底下的');
    const [title, small] = (node.children[2] as HTMLElement).children as unknown as HTMLElement[];
    const text = word ? names.path : names.label;
    if (title!.textContent !== text) title!.textContent = title!.title = text;
    const state = code.shown.stateOf(index!.of, shown(), row.id);
    const eye = node.children[3] as HTMLButtonElement;
    eye.setAttribute('aria-checked', CHECKED[state]);
    eye.disabled = frozen();
    node.toggleAttribute('data-frozen', eye.disabled);
    eye.setAttribute('aria-label', `${names.label}：${state === 'on' ? '露着，点一下藏起来' : '藏着，点一下露出来'}`);
    node.toggleAttribute('data-off', state === 'off');
    const lacks = row.data.lacks.length > 0 ? LACKS(row.data.lacks) : '';
    if (small!.textContent !== lacks) small!.textContent = lacks;
    small!.hidden = lacks === '';
  }

  function picture(node: HTMLElement, id: string): void {
    const at = node.children[1] as HTMLElement;
    const got = pictures.get(id);
    if (got && got.parentNode !== at) at.replaceChildren(got);
    else if (!got && at.childNodes.length) at.replaceChildren();
  }

  /** 闲时一帧画一张，只画露在眼前的行。 */
  function later(): void {
    if (idle || !box) return;
    idle = requestAnimationFrame(() => {
      idle = 0;
      const now = world();
      if (!box || !now || now !== drawnFor) return;
      for (const [id, node] of rows) {
        if (pictures.has(id)) continue;
        const part = now.part(id);
        pictures.set(id, part ? thumb(part) : null);
        picture(node, id);
        return later();
      }
    });
  }

  /** 哪一块露着：Mac 上清单和「这一件」一起摆，iPhone 上一次一页。 */
  function turnPage(have: Index): void {
    const single = touch && page === 'one';
    find!.hidden = single || Boolean(modelOf(have.of).over) || have.count === 0;
    box!.hidden = single;
    hand!.hidden = touch && page !== 'one';
    if (!touch) hand!.hidden = chosen().length === 0;
    else if (acts[0]) acts[0].parentElement!.hidden = !single;
    const { undo, redo } = below.steps();
    acts.forEach((button, n) => { button.disabled = ![undo, redo, below.edited()][n]; });
  }

  function draw(): void {
    stand.draw();
    if (!box || !space) return;
    const now = world();
    const have = ready();
    if (now !== drawnFor) {
      drawnFor = now;
      pictures.clear();
      rows.clear();
      space.replaceChildren();
      listed = given = '';
    }
    if (!have) return;
    repaint(have);
    turnPage(have);
    const over = Boolean(modelOf(have.of).over);
    const picked = chosen();
    const key = picked.join();
    const picking = key !== seenChosen;
    if (picking) {
      // 选着的那件自动展开到看得见。
      for (const id of picked) for (let up = have.ups.get(id) ?? null; up; up = have.ups.get(up) ?? null) {
        if (!open.has(up)) {
          open.add(up);
          stamp += 1;
        }
      }
    }
    if (listed !== `${stamp} ${word}`) {
      listed = `${stamp} ${word}`;
      const made = rowsNow(have);
      list = made.list;
      space.style.height = `${(list.length + (made.more ? 1 : 0)) * height}px`;
      space.dataset.more = String(made.more);
      given = '';
    }
    const empty = over ? '超过 2,000 件，只能说整个模型' : have.count === 0 ? '没有分开的零件' : list.length === 0 ? '没有叫这个的零件' : '';
    if (picking) {
      seenChosen = key;
      const at = list.findIndex((row) => row.id === picked.at(-1));
      if (at >= 0 && box.clientHeight > 0) {
        const top = at * height;
        if (top < box.scrollTop) box.scrollTop = top;
        else if (top + height > box.scrollTop + box.clientHeight) box.scrollTop = top + height - box.clientHeight;
      }
    }
    const from = Math.max(0, Math.floor(box.scrollTop / height) - SPARE);
    const to = Math.min(list.length, Math.ceil((box.scrollTop + (box.clientHeight || 600)) / height) + SPARE);
    const more = Number(space.dataset.more);
    const next = `${listed} ${from} ${to} ${key} ${more} ${empty} ${frozen()} ${JSON.stringify(shown())}`;
    if (next === given) return;
    given = next;
    // 正好选着一件：底下那一条写着它，带「只看它」。
    const single = picked.length === 1 ? picked[0]! : null;
    foot!.hidden = picked.length === 0 || frozen();
    if (picked.length > 0) {
      const title = foot!.children[1] as HTMLElement;
      title.textContent = title.title = single === null ? `已选 ${picked.length} 件` : have.names.get(single)?.path ?? '整个模型';
      const alone = foot!.children[2] as HTMLButtonElement;
      alone.hidden = single === null || single === MODEL;
      alone.dataset.part = single ?? '';
    }
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.td-row')?.dataset.part;
    const here = new Set(empty ? [] : list.slice(from, to).map((row) => row.id));
    for (const [id, node] of rows) if (!here.has(id)) {
      node.remove();
      rows.delete(id);
    }
    space.querySelector('.td-none')?.remove();
    if (empty) {
      space.style.height = 'auto';
      space.append(note(empty));
      return;
    }
    space.style.height = `${(list.length + (more ? 1 : 0)) * height}px`;
    for (let n = from; n < to; n += 1) {
      const row = list[n]!;
      let node = rows.get(row.id);
      if (!node) {
        node = makeRow(row.id);
        rows.set(row.id, node);
        space.append(node);
      }
      node.style.top = `${n * height}px`;
      fill(node, row, picked.includes(row.id));
      picture(node, row.id);
    }
    if (more && to === list.length) {
      const last = note(`还有 ${more} 件，多打几个字`);
      last.style.cssText = `position:absolute;top:${list.length * height}px`;
      space.append(last);
    }
    if (focused) rows.get(focused)?.focus({ preventScroll: true });
    later();
  }

  function content(host: HTMLElement): () => void {
    const col = document.createElement('div');
    col.className = 'td-col';
    find = document.createElement('input');
    find.type = 'search';
    find.className = 'td-find';
    find.placeholder = '按名字找';
    find.setAttribute('aria-label', '按名字找');
    find.value = word;
    find.addEventListener('input', () => {
      word = find!.value.trim();
      box!.scrollTop = 0;
      draw();
    });
    box = document.createElement('div');
    box.className = 'td-list';
    space = document.createElement('div');
    space.className = 'td-space';
    box.append(space);
    foot = document.createElement('div');
    foot.className = 'td-one';
    foot.hidden = true;
    const head = document.createElement('span');
    head.textContent = '这一件';
    const title = document.createElement('b');
    const alone = document.createElement('button');
    alone.type = 'button';
    alone.textContent = '只看它';
    alone.addEventListener('click', () => only(alone.dataset.part!));
    foot.append(head, title, alone);
    box.addEventListener('scroll', draw, { passive: true });
    const sized = new ResizeObserver(draw);
    sized.observe(box);
    hand = document.createElement('div');
    hand.className = 'td-hand';
    const away = mountOne(hand, one);
    const bar = document.createElement('div');
    bar.className = 'td-foot';
    acts = touch ? ([['撤销', 'undo', below.undo], ['重做', 'redo', below.redo], ['看原来的', 'before', below.before]] as const).map(([label, id, run]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.dataset.id = id;
      button.addEventListener('click', run);
      bar.append(button);
      return button;
    }) : [];
    col.append(find, box, foot, hand, ...(touch ? [bar] : []));
    host.append(col);
    drawnFor = null;
    draw();
    return () => {
      sized.disconnect();
      cancelAnimationFrame(idle);
      idle = 0;
      hover(null);
      away();
      col.remove();
      box = space = find = foot = hand = null;
      acts = [];
      rows.clear();
    };
  }

  function tabs(): void {
    chrome.block('layers', { tabs: [{ id: 'parts', label: '零件' }, ...(touch ? [{ id: 'one', label: '这一件' }] : [])], current: page, content, old: true, ...(touch ? { pick(id: string) {
      page = id as typeof page;
      tabs();
      given = '';
      draw();
    } } : {}) });
  }
  tabs();
  // 一打开该不该停着：多于一件。
  const stand = standing(chrome, { block: 'layers', touch, was, wants: () => (ready()?.count ?? 0) > 1, ready: () => world() !== null });
  return {
    draw,
    toggle() {
      // 按的是「零件」：先看清单那一页。
      if (page !== 'parts') {
        page = 'parts';
        tabs();
      }
      stand.toggle();
    },
    turned: () => stand.turned(),
    stop() {
      stand.stop();
      cancelAnimationFrame(idle);
      chrome.block('layers', null);
      pictures.clear();
    },
  };
}
