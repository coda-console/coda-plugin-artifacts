// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 界面外框的画法。规矩在 state.ts、swipe.ts、place.ts（不碰界面、单测得到），这里只照着画：
 * 收数据、摆节点、听手指和按键、让内容元素让位。接口见 index.ts，怎么往里放东西见 README.md。
 */
import type {
  Act, Assistant, BarItem, Block, BlockId, Bottom, Chrome, ChromeState, Groups, Layout, MountChrome, Near, Opener, Part, PhoneMode, Rect, Review, Rows, Selection, Tucked, Versions, Watched,
} from './index.ts';
import { attr, button, drawRows, dropItems, el, emptyDrawn, face, itemView, type Drawn, type ItemHost } from './items.ts';
import {
  BAR_HEIGHT_TOUCH, BAR_STRIP, blockCap, clampFloat, coveredOf, dockOf, EDGE, fitBar, isWide, placeAt, placeCard, placeClear, placeFloat, placeHandle, placeLayer, shorterLabels, stackedLabels, toastClear, toastOf, TOP_STRIP, TOP_STRIP_TOUCH, yieldOf,
  type Dock, type Lie,
} from './place.ts';
import { initialState, step, type RuleEvent, type RuleState } from './state.ts';
import { baseline, initialReveal, newsOf, PARTS, reveal, SETTLE_MS, tuck, tuckView, wakeAt, type Counts, type PartView, type RevealEvent } from './tuck.ts';
import { CHROME_CSS } from './styles.ts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { initialSwipe, MOVE, swipe, type SwipeEvent } from './swipe.ts';

/** 手指点得到一样小东西至少要的见方。 */
const HOT = 44;
/** 手指抬起以后点按最晚隔多久到。 */
const TAP_MS = 350;
/** 左下的撤销留多久。 */
const UNDO_MS = 4000;
const HINT_MS = 2000;
const BLOCK_TITLE: Record<BlockId, string> = { tune: '调整', comments: '全部批注' };
/** 收起那颗：和它那一块之间的空隙，看得见的宽高（手指点的另外往里伸到 `HOT`）。 */
const HANDLE = { gap: 4, width: 24, height: 28 };
const HANDLE_TOUCH = { gap: 2, width: 16, height: 32 };
/** 名字至少留这么宽；留不出，收起那颗就放到它下面。后一个是旁边还带着一句话的时候。 */
const NAME_MIN = 88;
const NAME_MIN_SAID = 176;
const PART_LABEL: Record<Part, string> = { file: '文件名', assistant: '批注和调整', bar: '工具' };
/** 双箭头：指着要去的那条边。 */
const CHEVRONS = {
  left: { svg: '<path d="M12 6l-6 6 6 6M19 6l-6 6 6 6"/>' },
  right: { svg: '<path d="M5 6l6 6-6 6M12 6l6 6-6 6"/>' },
  down: { svg: '<path d="M6 5l6 6 6-6M6 12l6 6 6-6"/>' },
  up: { svg: '<path d="M6 12l6-6 6 6M6 19l6-6 6 6"/>' },
};
/** 点在这些上面不算点空白。 */
const INTERACTIVE = 'a, button, input, textarea, select, summary, label, [role="button"], [role="checkbox"], [data-opens], [data-goto], [data-wb-chrome], [data-ca-keep], [data-ca-own]';

function watched<T>(read: () => T): Watched<T> & { emit(): void } {
  const watchers = new Set<(value: T) => void>();
  let last = JSON.stringify(read());
  return {
    get: read,
    subscribe(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    emit() {
      const value = read();
      const now = JSON.stringify(value);
      if (now === last) return;
      last = now;
      for (const watcher of [...watchers]) watcher(value);
    },
  };
}

const rectOf = (node: Element): Rect => {
  const r = node.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
};
const move = (node: HTMLElement, x: number, y: number): void => {
  node.style.left = `${Math.round(x)}px`;
  node.style.top = `${Math.round(y)}px`;
};

/** 窄的时候「和现在比」只画这个图标。 */
const COMPARE_ICON = { svg: '<rect x="3.75" y="4.5" width="16.5" height="15" rx="2.25"/><path d="M12 2.25v19.5M7.2 12h1.5M15.3 12h1.5"/>' };

export const mountChrome: MountChrome = (options) => {
  const { page, content, surface, file, touch } = options;
  const doc = page.ownerDocument;
  const win = doc.defaultView!;
  const now = (): number => win.performance.now();

  // ---- 节点 ----
  const root = el(doc, 'div', touch ? 'ca-chrome cc-touch' : 'ca-chrome');
  root.setAttribute('data-wb-chrome', '');
  const style = el(doc, 'style');
  style.textContent = CHROME_CSS;
  const probe = el(doc, 'div', 'cc-probe');
  const make = (className: string): HTMLDivElement => {
    const node = el(doc, 'div', className);
    node.hidden = true;
    return node;
  };
  const tl = make('cc-float cc-chip cc-tl');
  const tr = make('cc-float cc-chip cc-tr');
  const bar = make('cc-float cc-bar');
  const plus = make('cc-float cc-plus');
  const pop = make('cc-float cc-pop');
  const near = make('cc-float cc-near');
  const layer = make('cc-float cc-layer');
  const block = make('cc-block');
  const blockHead = el(doc, 'div', 'cc-block-head');
  const blockHost = el(doc, 'div', 'cc-block-host');
  block.append(blockHead, blockHost);
  const sideColumn = make('cc-side');
  const undo = make('cc-float cc-chip cc-undo');
  const hint = make('cc-float cc-chip cc-hint');
  const whole = make('cc-float cc-chip cc-whole');
  // 底边上方一直留着的那一句。
  const noticeBox = make('cc-float cc-chip cc-notice');
  const noticeText = el(doc, 'span', 'cc-text');
  noticeBox.append(noticeText);
  // 收起那颗和边上的小条：三块各一对。不算一层，不带 data-opens。
  const pair = (part: Part): { handle: HTMLButtonElement; strip: HTMLButtonElement; dot: HTMLElement } => {
    const handle = button(doc, 'cc-float cc-handle');
    const strip = button(doc, 'cc-strip');
    for (const [node, verb] of [[handle, '收起'], [strip, '显示']] as const) {
      node.hidden = true;
      node.setAttribute('data-tuck', part);
      node.setAttribute('aria-label', `${verb}${PART_LABEL[part]}`);
      node.setAttribute('title', `${verb}${PART_LABEL[part]}`);
    }
    handle.setAttribute('data-id', `tuck-${part}`);
    strip.setAttribute('data-id', `show-${part}`);
    const glyph = el(doc, 'span', 'cc-glyph');
    const dot = el(doc, 'i', 'cc-dot');
    dot.hidden = true;
    strip.append(glyph, dot);
    face(glyph, CHEVRONS[part === 'file' ? 'right' : part === 'assistant' || touch ? 'left' : 'up'], null);
    face(handle, CHEVRONS[part === 'file' ? 'left' : part === 'assistant' || touch ? 'right' : 'down'], null);
    // 手指点的热区从它往里（离开那一块的那边）伸。
    handle.setAttribute('data-side', part === 'file' || (part === 'bar' && !touch) ? 'right' : 'left');
    return { handle, strip, dot };
  };
  const pairs: Record<Part, ReturnType<typeof pair>> = { file: pair('file'), assistant: pair('assistant'), bar: pair('bar') };
  // 先后就是盖住谁：后面的在上。读屏和键盘也按这个次序走：每一块后面跟着它的「收起」。
  root.append(
    style, probe, sideColumn, block, tl, pairs.file.handle, tr, pairs.assistant.handle, bar, plus, pairs.bar.handle, undo,
    pairs.file.strip, pairs.assistant.strip, pairs.bar.strip, noticeBox, pop, near, hint, whole, layer,
  );
  page.append(root);

  // ---- 状态 ----
  let state: RuleState = initialState;
  let finger = initialSwipe;
  let bottom: Bottom | null = null;
  let phone: PhoneMode | null = null;
  let review: Review | null = null;
  let selection: Selection | null = null;
  /** 贴身条上次摆在选中那样的哪一边：躲着标记时不来回跳。 */
  let popLie: Lie | undefined;
  let counts: Assistant | null = null;
  let versions: Versions | null = null;
  let marks: { on: boolean; toggle(): void } | null = null;
  let notice: { text: string; act?: Act } | null = null;
  let tucked: Tucked = options.tucked?.get() ?? {};
  const reveals: Record<Part, typeof initialReveal> = { file: initialReveal, assistant: initialReveal, bar: initialReveal };
  /** 右上收起来以后和它比：数变了才点那个点。 */
  let seenCounts: Counts | null = null;
  /** 批注那一块第一回交来的时刻：在那之后再过一会儿，数才算到手了。 */
  let readyAt: number | null = null;
  let views: Record<Part, PartView> | null = null;
  const blocks = new Map<BlockId, Block>();
  let shown: { id: BlockId; content: Block['content']; body: HTMLElement; unmount: () => void } | null = null;
  let floating: { x: number; y: number } | null = null;
  let nearNow: Near | null = null;
  let nearShown: { body: HTMLElement; unmount: () => void } | null = null;
  let menu: { at: { x: number; y: number }; rows: () => Rows } | null = null;
  let side: { width: number; content: (host: HTMLElement) => () => void } | null = null;
  let sideShown: { content: (host: HTMLElement) => () => void; unmount: () => void } | null = null;
  /** 开着的那一层是从哪颗按钮出来的。 */
  let anchor: { button: HTMLElement; from: 'bar' | 'pop' } | null = null;
  let folded: Record<string, string[]> = {};
  let undoUntil = 0;
  let layout: Layout = { wide: isWide(page.clientWidth), dock: 'none', covered: { top: 0, right: 0, bottom: 0, left: 0 } };
  let destroyed = false;
  let rendering = false;
  let dirty = false;
  const timers: Partial<Record<'swipe' | 'undo' | 'hint' | 'frame' | 'escape' | 'press' | 'reveal', number>> = {};

  const chromeState = watched<ChromeState>(() => ({
    layer: state.layer, block: state.block, popped: state.popped, reviewing: state.reviewing, away: touch && finger.hidden,
  }));
  const layoutState = watched<Layout>(() => layout);

  // ---- 开合 ----
  function dropNear(): void {
    if (nearShown) {
      observer.unobserve(nearShown.body);
      nearShown.unmount();
    }
    nearShown = null;
    near.textContent = '';
  }
  /** `mine`：是编辑器自己撤的，不用回头告诉它。 */
  function apply(event: RuleEvent, mine = false): boolean {
    const before = state;
    state = step(state, event);
    if (state === before) return false;
    if (before.layer === 'near' && state.layer !== 'near') {
      const gone = nearNow;
      nearNow = null;
      dropNear();
      if (!mine) gone?.closed();
    }
    if (state.layer === null || state.layer === 'near') anchor = null;
    if (!state.popped) floating = null;
    render();
    return true;
  }

  const items: ItemHost = {
    doc,
    act(item: Act) {
      if (item.goto) apply({ type: 'went', wide: layout.wide });
      item.run();
    },
    open(item: Opener, from: HTMLElement) {
      // 层里的按钮不会再开一层（类型上就写不出），这里只会是底边和贴着选中的那一条。
      const open = items.isOpen(item, from);
      if (item.toggleOff || (open && !(item.press && item.on === false))) {
        apply({ type: 'drop-layer' });
        (item.toggleOff ?? item.dismiss)?.();
        return;
      }
      anchor = { button: from, from: pop.contains(from) ? 'pop' : 'bar' };
      apply({ type: 'layer', layer: { tool: item.id } });
      item.press?.();
      render();
    },
    isOpen: (item, from) => typeof state.layer === 'object' && state.layer?.tool === item.id && anchor?.button === from,
  };

  // ---- 左上、右上 ----
  const name = button(doc, 'cc-b cc-t cc-name');
  name.setAttribute('data-opens', 'name');
  // 名字太长时中间省略：开头和末尾几个字都留着，全名在点开的那层里。
  const nameText = el(doc, 'span', 'cc-text');
  const lead = el(doc, 'span', 'cc-lead');
  const tail = el(doc, 'span', 'cc-tail');
  nameText.append(lead, tail);
  const chevron = el(doc, 'span');
  face(chevron, 'chev', null);
  name.append(nameText, chevron.firstElementChild!);
  const problem = el(doc, 'span', 'cc-problem');
  // 出事的那句话放不下时只露一截，点它在下面写全。
  const problemText = button(doc, 'cc-b cc-t cc-what');
  const problemWords = el(doc, 'span', 'cc-text');
  problemText.append(problemWords);
  let spelled = false;
  /** 手指（或鼠标键）正按在层里：这时不换层里的节点。 */
  let pressing = false;
  problemText.addEventListener('click', () => {
    spelled = !spelled;
    drawName();
  });
  // 全文盖着正文，点它自己也收起（选着字复制时不收）。
  whole.addEventListener('click', () => {
    if (!(win.getSelection()?.isCollapsed ?? true)) return;
    spelled = false;
    drawName();
  });
  const retry = button(doc, 'cc-b cc-t');
  retry.textContent = '重试';
  problem.append(problemText, retry);
  // 点链接换过来的才有，在名字前面。
  const back = button(doc, 'cc-b cc-back');
  back.setAttribute('data-action', 'back');
  face(back, 'prev', null);
  back.addEventListener('click', () => file.get().back?.go());
  tl.append(back, name, problem);
  name.addEventListener('click', (event: MouseEvent) => {
    apply(state.layer === 'name' ? { type: 'drop-layer' } : { type: 'layer', layer: 'name' });
    // 键盘按开的（没有点击次数）：焦点进到层里第一样能用的，Esc 收起时再还回来。
    if (event.detail === 0 && state.layer === 'name') layer.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  });
  retry.addEventListener('click', () => file.get().problem?.retry?.());

  function drawName(): void {
    const facts = file.get();
    tl.hidden = facts.name === '';
    const letters = Array.from(facts.name);
    const keep = letters.length > 8 ? 4 : 0;
    lead.textContent = letters.slice(0, letters.length - keep).join('');
    tail.textContent = letters.slice(letters.length - keep).join('');
    attr(name, 'title', facts.path);
    back.hidden = !facts.back;
    attr(back, 'title', facts.back ? `回到 ${facts.back.name}` : null);
    attr(back, 'aria-label', facts.back ? `回到 ${facts.back.name}` : null);
    attr(name, 'aria-expanded', String(state.layer === 'name'));
    name.classList.toggle('cc-on', state.layer === 'name');
    problem.hidden = !facts.problem;
    problemWords.textContent = facts.problem?.text ?? '';
    attr(problemText, 'title', facts.problem?.text ?? null);
    if (!facts.problem) spelled = false;
    attr(problemText, 'aria-expanded', String(spelled));
    whole.hidden = !spelled;
    whole.textContent = spelled ? facts.problem!.text : '';
    retry.hidden = !facts.problem?.retry;
    // 要人办的（没存上、没送到）不跟着滑动藏。
    tl.classList.toggle('cc-stay', Boolean(facts.problem && !facts.problem.standing));
  }

  function openBlock(id: BlockId, toggle = false): void {
    if (!blocks.has(id)) return;
    if (review) review.leave();
    if (!review) apply({ type: toggle ? 'toggle' : 'open', block: id });
  }

  const corner = (id: BlockId): HTMLButtonElement => {
    const node = button(doc, 'cc-b cc-t');
    node.setAttribute('data-opens', id);
    node.setAttribute('data-id', id);
    node.addEventListener('click', () => openBlock(id, true));
    tr.append(node);
    return node;
  };
  // 批注标记的眼睛：放最左，出现、消失时另两颗不挪位置。点了当场生效，开着的层、卡片和正在打的字都不动（`data-ca-keep`）。
  const marksButton = button(doc, 'cc-b');
  marksButton.setAttribute('data-id', 'marks');
  marksButton.setAttribute('data-ca-keep', '');
  marksButton.addEventListener('click', () => marks?.toggle());
  tr.append(marksButton);
  const tuneButton = corner('tune');
  const commentsButton = corner('comments');

  function drawCorner(node: HTMLButtonElement, id: BlockId, count: number, fresh: boolean): void {
    const label = id === 'tune' ? '调整' : '批注';
    const signature = JSON.stringify([count, fresh, layout.wide]);
    if (node.dataset.face !== signature) {
      node.dataset.face = signature;
      node.textContent = '';
      const icon = el(doc, 'span');
      face(icon, id === 'tune' ? 'tune' : 'comment', null);
      node.append(icon.firstElementChild!);
      if (layout.wide) node.append(el(doc, 'span', 'cc-text', label));
      if (count > 0) node.append(el(doc, 'em', 'cc-count', String(count)));
      if (fresh) node.append(el(doc, 'i', 'cc-dot'));
    }
    node.classList.toggle('cc-on', state.block === id);
    attr(node, 'aria-label', label);
    attr(node, 'title', label);
    attr(node, 'aria-pressed', String(state.block === id));
  }
  function drawAssistant(): void {
    tr.hidden = counts === null;
    if (!counts) return;
    tuneButton.hidden = counts.tune === null;
    if (counts.tune) drawCorner(tuneButton, 'tune', counts.tune.count, counts.tune.fresh);
    drawCorner(commentsButton, 'comments', counts.comments.count, false);
    // 看旧版本时本来就不画标记。
    marksButton.hidden = marks === null || review !== null;
    if (marks) {
      const label = marks.on ? '隐藏批注标记' : '显示批注标记';
      face(marksButton, marks.on ? 'eye' : 'eye-off', null);
      attr(marksButton, 'aria-label', label);
      attr(marksButton, 'title', label);
    }
  }

  // ---- 底边 ----
  const barDrawn = emptyDrawn();
  const plusDrawn = emptyDrawn();
  const popDrawn = emptyDrawn();
  const layerDrawn = emptyDrawn();
  const undoDrawn = emptyDrawn();

  function clear(node: HTMLElement, drawn: Drawn): void {
    dropItems(drawn);
    node.textContent = '';
    delete node.dataset.mode;
  }
  const act = (id: string, label: string, run: () => void, extra: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...extra });

  /** 一组组摆进一条里，组间画分隔。键沿用原节点。 */
  function drawGroups(node: HTMLElement, drawn: Drawn, groups: Groups): HTMLElement[] {
    const list = groups.flatMap((group, i) => group.map((item) => ({ item, group: i })));
    const keys = list.map(({ item, group }) => `${group}:${item.kind}:${item.id}`);
    const keep = new Set(keys);
    dropItems(drawn, keep);
    if (drawn.signature !== keys.join(',')) {
      drawn.signature = keys.join(',');
      node.textContent = '';
      list.forEach(({ item, group }, i) => {
        if (i > 0 && list[i - 1]!.group !== group) {
          const sep = el(doc, 'span', 'cc-sep');
          sep.dataset.group = String(group);
          node.append(sep);
        }
        node.append(itemView(items, drawn, keys[i]!, item).el);
      });
    }
    return list.map(({ item }, i) => itemView(items, drawn, keys[i]!, item).el);
  }

  /** 放不下的收进层里。 */
  function fitInto(width: number, nodes: HTMLElement[], groups: Groups): void {
    const list = groups.flatMap((group, i) => group.map((item) => ({ item, group: i })));
    for (const node of nodes) node.hidden = false;
    const fit = fitBar(
      list.map(({ item, group }, i) => ({ id: item.id, width: nodes[i]!.offsetWidth, group, wide: (item as BarItem).wide, fold: (item as BarItem).fold })),
      width,
      layout.wide,
    );
    folded = fit.folded;
    const visible = new Set(fit.shown);
    const seen = new Set<number>();
    list.forEach(({ item, group }, i) => {
      nodes[i]!.hidden = !visible.has(item.id);
      if (visible.has(item.id)) seen.add(group);
    });
    for (const sep of bar.querySelectorAll<HTMLElement>('.cc-sep')) {
      const group = Number(sep.dataset.group);
      sep.hidden = !seen.has(group) || ![...seen].some((g) => g < group);
    }
  }

  const barMode = (): 'review' | 'phone' | 'bar' | 'plus' | 'none' => {
    if (review) return 'review';
    if (touch && phone) return 'phone';
    if (!bottom) return 'none';
    return touch ? 'plus' : 'bar';
  };

  function reviewGroups(r: Review, label: string, small: boolean): Groups {
    return [
      [
        act('prev', '上一版', () => review?.prev?.(), { icon: { svg: '<path d="M14.5 6L8.5 12l6 6"/>' }, disabled: !r.prev }),
        act('version', label, () => {}, { still: true }),
        act('next', '下一版', () => review?.next?.(), { icon: { svg: '<path d="M9.5 6l6 6-6 6"/>' }, disabled: !r.next }),
      ],
      [act('compare', '和现在比', () => review?.compare.toggle(), { on: r.compare.on, disabled: r.compare.disabled, ...(small ? { icon: COMPARE_ICON } : {}) })],
      // 先存完、再核对、再写，慢的时候要好几秒：这期间按钮得说自己在做，不然像点了没反应。
      [act('restore', r.restoring ? '正在恢复…' : '回到这一版', () => review?.restore(), { disabled: r.restoring }), act('leave', '看现在的', () => review?.leave())],
    ];
  }

  /**
   * 放不下时依次收：「和现在比」换成图标、去掉「改的」、只留时间、日期叠到几点上面、年份再单占一行。「回到这一版」「看现在的」要不用滑就看得到。
   * 窄的时候一开始就用图标。
   */
  function drawReview(available: number): void {
    const labels = shorterLabels(review!.label);
    labels.push(...stackedLabels(labels.at(-1)!));
    const steps: [number, boolean][] = [[0, false], ...labels.map((_, i): [number, boolean] => [i, true])];
    if (!layout.wide) steps.shift();
    for (const [i, small] of steps) {
      const groups = reviewGroups(review!, labels[i]!, small);
      const nodes = drawGroups(bar, barDrawn, groups);
      bar.classList.toggle('cc-tight', small);
      const lines = labels[i]!.split('\n').length;
      const when = bar.querySelector('[data-id="version"]')!;
      when.classList.toggle('cc-two', lines > 1);
      when.classList.toggle('cc-many', lines > 2);
      fitInto(available, nodes, groups);
      if (bar.scrollWidth <= bar.clientWidth) return;
    }
  }

  function drawBottom(): void {
    const mode = barMode();
    const barShown = mode === 'bar' || mode === 'review' || mode === 'phone';
    bar.hidden = !barShown;
    plus.hidden = mode !== 'plus';
    folded = {};
    if (barShown) {
      if (bar.dataset.mode !== mode) {
        clear(bar, barDrawn);
        bar.dataset.mode = mode;
      }
      const available = root.clientWidth - contentTaken().right - 16 - 14;
      if (mode === 'review') drawReview(available);
      else {
        bar.classList.remove('cc-tight');
        let groups: Groups = mode === 'phone' ? phone!.groups : bottom!.groups;
        if (mode === 'phone') groups = [...groups, [act('done', '完成', () => phone?.done())]];
        const nodes = drawGroups(bar, barDrawn, groups);
        fitInto(available, nodes, groups);
        if (mode === 'phone') nodes.at(-1)!.classList.add('cc-solid');
      }
    } else if (bar.dataset.mode) clear(bar, barDrawn);

    if (mode === 'plus') {
      const b = bottom!.phone;
      const item: Act = b === 'add'
        ? act('add', state.layer === 'add' ? '收起' : '加东西', () => {
          apply(state.layer === 'add' ? { type: 'drop-layer' } : { type: 'layer', layer: 'add' });
        }, { icon: state.layer === 'add' ? { svg: '<path d="M6 6l12 12M18 6L6 18"/>' } : { svg: '<path d="M12 4.5v15M4.5 12h15"/>' } })
        : b;
      drawRows(items, plus, plusDrawn, [[item]]);
      if (b === 'add') {
        const node = plus.querySelector('button')!;
        node.setAttribute('data-opens', 'add');
        node.setAttribute('aria-expanded', String(state.layer === 'add'));
      }
    } else if (plusDrawn.signature) clear(plus, plusDrawn);
  }

  // ---- 底边上方那一句 ----
  const noticeDrawn = emptyDrawn();
  function drawNotice(): void {
    noticeBox.hidden = notice === null;
    noticeText.textContent = notice?.text ?? '';
    // 同一颗按钮沿用原来的节点：同一句再交一次，焦点和点到一半的那一下都还在。
    const action = notice?.act;
    const key = action ? `act:${action.id}` : '';
    dropItems(noticeDrawn, new Set(action ? [key] : []));
    if (!action) return;
    const view = itemView(items, noticeDrawn, key, { ...action, text: true });
    if (!noticeBox.contains(view.el)) noticeBox.append(view.el);
  }

  // ---- 收起 ----
  const urgent = (): boolean => { const p = file.get().problem; return p !== undefined && !p.standing; };
  /** 底边那三种里能收的两种：Mac 那一条、iPhone 右下那一颗。看旧版本、打字、拿着笔的那一条用完自己走，不给收。 */
  const barTuckable = (): boolean => barMode() === 'bar' || barMode() === 'plus';
  /** Mac 那一条现在收着：停下面的一块落到最底下。 */
  const barGone = (): boolean => barMode() === 'bar' && tucked.bar === true;
  /** 只按「谁收着」给类名，不看别的：在量任何尺寸之前做完，打开时才不会先露一下再滑走。 */
  function drawTucked(): void {
    tl.classList.toggle('cc-tucked', tucked.file === true && !urgent());
    tr.classList.toggle('cc-tucked', tucked.assistant === true);
    bar.classList.toggle('cc-tucked', tucked.bar === true && barTuckable());
    plus.classList.toggle('cc-tucked', tucked.bar === true && barTuckable());
  }

  /** 底边里有正用着的工具：收着时小条亮强调色。iPhone 上单独一颗的只看它自己。 */
  function busy(): boolean {
    if (!bottom) return false;
    if (touch && bottom.phone !== 'add') return bottom.phone.on === true;
    return bottom.groups.flat().some((item) => item.kind !== 'choice' && item.on === true);
  }

  function news(): boolean {
    if (!counts) return false;
    if (readyAt === null && blocks.has('comments')) readyAt = now();
    const current = { comments: counts.comments.count, tune: counts.tune?.count ?? 0 };
    seenCounts = baseline(seenCounts, current, tucked.assistant === true, readyAt !== null && now() - readyAt >= SETTLE_MS);
    return newsOf(seenCounts, current, counts.tune?.fresh === true);
  }

  /** 有占位的滚动条时，它多宽：右边的小条让开它。只在 Mac。 */
  function gutter(): number {
    if (touch) return 0;
    let nodes: Element[] = [content];
    for (let depth = 0; depth < 4 && nodes.length > 0; depth += 1) {
      for (const node of nodes) {
        if (!(node instanceof win.HTMLElement) || node.offsetWidth - node.clientWidth < 4 || node.clientHeight < content.clientHeight * 0.6) continue;
        if (/auto|scroll/.test(win.getComputedStyle(node).overflowY)) return node.offsetWidth - node.clientWidth;
      }
      nodes = nodes.flatMap((node) => Array.from(node.children));
    }
    return 0;
  }

  /** 照规矩把小条和「收起」那颗画出来。要在几块都摆好、知道有没有以后。 */
  function drawTuck(): void {
    views = tuckView({
      present: { file: !tl.hidden, assistant: !tr.hidden, bar: barTuckable() && !(barMode() === 'bar' ? bar.hidden : plus.hidden) },
      tucked,
      urgent: urgent(),
      standing: file.get().problem?.standing === true,
      busy: busy(),
      news: news(),
    });
    for (const part of PARTS) {
      const { handle, strip, dot } = pairs[part];
      const view = views[part];
      strip.hidden = view.strip === 'none';
      strip.classList.toggle('cc-accent', view.strip === 'accent');
      strip.classList.toggle('cc-warn', view.strip === 'warn');
      dot.hidden = !view.dot;
      handle.hidden = !view.handle;
    }
    if (PARTS.some((part) => !pairs[part].strip.hidden)) root.style.setProperty('--cc-scrollbar', `${gutter()}px`);
    showHandles();
  }

  /** Mac 上「收起」那颗平时看不见，鼠标停到那一块上、键盘走到那一块才露；iPhone 一直在。 */
  function showHandles(): void {
    for (const part of PARTS) pairs[part].handle.classList.toggle('cc-show', touch || reveals[part].shown);
  }

  /** 「收起」那颗贴着那一块靠里的一头；那一头放不下，上面两块放到下面，底边那条放到上面靠右。 */
  function placeHandles(): void {
    if (!views) return;
    const size = touch ? HANDLE_TOUCH : HANDLE;
    // 按排版的位置算，不按画面上的：放出来的那一下它还在滑，跟着画面算会摆偏。
    const laid = (node: HTMLElement): Rect => ({ x: (node.offsetLeft || 0) - (node === bar ? node.offsetWidth / 2 : 0), y: node.offsetTop || 0, w: node.offsetWidth, h: node.offsetHeight });
    const end = view().width - contentTaken().right - EDGE;
    const put = (part: Part, host: HTMLElement, from: number, to: number): { x: number; at: string } | null => {
      const handle = pairs[part].handle;
      if (handle.hidden) return null;
      const side = handle.getAttribute('data-side') as 'left' | 'right';
      const box = laid(host);
      // 手指的热区比这一块高：挪到外面时让开伸出来的那一截，不抢它按钮的点按。
      const off = touch ? Math.max(size.gap, (HOT - box.h) / 2) : size.gap;
      const at = placeHandle({ host: box, size: { width: size.width, height: size.height }, side, from, to, gap: size.gap, off, reach: touch ? HOT : size.width, away: part === 'bar' ? 'above' : 'below' });
      // `at` 是看得见的那一截。iPhone 上按钮的框是 44 的点按区，从那一截往里（放到外面的往离开那一块的一边）长。
      if (!touch) move(handle, at.x, at.y);
      else {
        const x = side === 'right' ? at.x : at.x + size.width - HOT;
        const y = at.at === 'below' ? at.y : at.at === 'above' ? at.y + size.height - HOT : at.y + (size.height - HOT) / 2;
        move(handle, x, y);
      }
      attr(handle, 'data-at', at.at);
      return at;
    };
    const rightBlock = views.assistant.shown ? laid(tr).x - size.gap : end;
    const fileAt = put('file', tl, EDGE, views.assistant.handle && touch ? rightBlock - size.gap - HOT : rightBlock);
    const leftTaken = !views.file.shown ? EDGE : fileAt?.at === 'beside' ? fileAt.x + (touch ? HOT : size.width) : laid(tl).x + laid(tl).w;
    put('assistant', tr, leftTaken, end);
    put('bar', barMode() === 'plus' ? plus : bar, EDGE, end);
  }

  /** 左上给右边让位：名字中间省略，不叠上。iPhone 上连两颗「收起」的热区一起让；让不出就不让，那颗放到下面。 */
  function fitName(): void {
    const reserve = touch && views ? HANDLE_TOUCH.gap + HOT : 0;
    const rightShown = !tr.hidden && tucked.assistant !== true;
    if (tr.hidden && !reserve) {
      tl.style.maxWidth = '';
      return;
    }
    const end = rightShown ? tr.offsetLeft - EDGE : view().width - contentTaken().right - EDGE - (tr.hidden ? 0 : HOT);
    let room = end - (tl.offsetLeft || 0);
    const need = file.get().problem ? NAME_MIN_SAID : NAME_MIN;
    const kept = (!tl.hidden && !urgent() && tucked.file !== true ? reserve : 0) + (rightShown ? reserve : 0);
    if (room - kept >= need) room -= kept;
    tl.style.maxWidth = `${Math.max(0, room)}px`;
  }

  /** 收起、放出。`keys`：是键盘按的，焦点跟过去。 */
  function setTucked(part: Part, on: boolean, keys: boolean): void {
    const next = tuck(tucked, part, on);
    if (next === tucked) return;
    tucked = next;
    reveals[part] = initialReveal;
    options.tucked?.set(tucked);
    // 从这一块点开的层跟着收；调整、全部批注那两块不动。
    if (on && part === 'file') {
      spelled = false;
      if (state.layer === 'name') apply({ type: 'drop-layer' });
    }
    if (on && part === 'bar' && (state.layer === 'add' || (typeof state.layer === 'object' && state.layer !== null && anchor?.from === 'bar'))) apply({ type: 'drop-layer' });
    render();
    if (!keys) return;
    const host = part === 'file' ? tl : part === 'assistant' ? tr : barMode() === 'plus' ? plus : bar;
    const to = on ? pairs[part].strip : Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((one) => !one.hidden && !one.disabled);
    to?.focus();
  }

  function revealed(part: Part, event: RevealEvent): void {
    reveals[part] = reveal(reveals[part], event);
    showHandles();
    win.clearTimeout(timers.reveal);
    const due = PARTS.map((one) => wakeAt(reveals[one])).filter((at) => at !== null);
    if (due.length === 0) return;
    timers.reveal = win.setTimeout(() => {
      for (const one of PARTS) reveals[one] = reveal(reveals[one], { type: 'tick', t: now() });
      revealed(part, { type: 'tick', t: now() });
    }, Math.max(0, Math.min(...due) - now()) + 1);
  }

  // ---- 临时的一块、让位 ----
  const dockFor = (popped: boolean): Dock =>
    dockOf({ block: state.block, popped, wide: isWide(page.clientWidth), side: side !== null, width: page.clientWidth, keeps: options.tuneKeeps });
  function contentTaken(): { right: number; dock: Dock } {
    const dock = dockFor(state.popped);
    return { right: yieldOf({ dock, blockHeight: 0, bar: false, side: side?.width ?? 0 }).right, dock };
  }

  function drawSide(): void {
    if (sideShown && sideShown.content !== side?.content) {
      sideShown.unmount();
      sideShown = null;
      sideColumn.textContent = '';
    }
    sideColumn.hidden = side === null;
    if (!side) return;
    sideColumn.style.width = `${side.width}px`;
    if (!sideShown) {
      const body = el(doc, 'div', 'cc-block-body');
      sideColumn.append(body);
      sideShown = { content: side.content, unmount: side.content(body) };
    }
  }

  /** 横着放不下的一排，还有东西的那一边淡出多宽（和 `styles.ts` 一致）。 */
  const FADE = 28;
  /**
   * 名字那一排上一回对到哪一个、那个名字在哪、对完停在哪。换了一个、这一排变宽变窄就再对；只是那个名字挪了位置、变了宽窄
   * （小点消掉、添上「✓」）时，人没横着滑过才再对：滑过的不抢。
   */
  let aimed = '';
  let aimedSpot = '';
  let aimedAt = 0;
  function aimTab(current: string | undefined): void {
    const tab = blockHead.querySelector<HTMLElement>('.cc-tabs [aria-selected="true"]');
    const list = tab?.parentElement;
    if (!tab || !list) {
      aimed = '';
      return;
    }
    const key = `${current} ${list.clientWidth}`;
    const spot = `${tab.offsetLeft} ${tab.offsetWidth}`;
    if (key === aimed && (spot === aimedSpot || Math.abs(list.scrollLeft - aimedAt) > 1)) return;
    aimed = key;
    aimedSpot = spot;
    // 只横着挪这一排（`scrollIntoView` 会连外面能滚的一起挪）。前后还有名字的那一边要让出淡出的那一截；放不下时先顾名字开头。
    const outer = list.getBoundingClientRect();
    const past = tab.getBoundingClientRect().right - (outer.right - (tab.nextElementSibling ? FADE : 0));
    if (past > 0) list.scrollLeft += past;
    const short = outer.left + (tab.previousElementSibling ? FADE : 0) - tab.getBoundingClientRect().left;
    if (short > 0) list.scrollLeft -= short;
    aimedAt = list.scrollLeft;
  }

  function drawHead(id: BlockId, data: Block): void {
    const tabs = data.tabs ?? [];
    const canPop = id === 'tune' && layout.wide;
    // 停回去会停到哪：页面窄到内容留不出 `tuneKeeps` 时是下面。
    const home = canPop && state.popped && dockFor(false) === 'bottom' ? '停回下面' : '停回右边';
    const signature = JSON.stringify([id, tabs.map((t) => [t.id, t.label, t.done, t.fresh]), data.current, canPop, state.popped, home]);
    if (blockHead.dataset.face === signature) return;
    blockHead.dataset.face = signature;
    const scrolled = blockHead.querySelector('.cc-tabs')?.scrollLeft ?? 0;
    const active = doc.activeElement;
    const focused = active instanceof win.HTMLElement && blockHead.contains(active) ? active : null;
    blockHead.textContent = '';
    if (tabs.length > 1) {
      const list = el(doc, 'div', 'cc-tabs');
      list.setAttribute('role', 'tablist');
      list.addEventListener('scroll', () => fades(list), { passive: true });
      for (const tab of tabs) {
        const node = button(doc, 'cc-b cc-t');
        node.setAttribute('role', 'tab');
        node.setAttribute('data-id', tab.id);
        attr(node, 'aria-selected', String(tab.id === data.current));
        node.append(el(doc, 'span', 'cc-text', tab.done ? `${tab.label} ✓` : tab.label));
        if (tab.fresh) node.append(el(doc, 'i', 'cc-dot'));
        node.addEventListener('click', () => blocks.get(id)?.pick?.(tab.id));
        list.append(node);
      }
      blockHead.append(list);
    } else blockHead.append(el(doc, 'span', 'cc-title', tabs[0]?.label ?? BLOCK_TITLE[id]));
    if (canPop) {
      const node = button(doc, 'cc-b');
      const label = state.popped ? home : '弹成小窗';
      face(node, state.popped ? 'dock' : 'float', null);
      attr(node, 'aria-label', label);
      attr(node, 'title', label);
      attr(node, 'data-id', 'pop');
      node.addEventListener('click', () => apply({ type: 'pop', popped: !state.popped, wide: layout.wide }));
      blockHead.append(node);
    }
    const shut = button(doc, 'cc-b');
    face(shut, 'close', null);
    attr(shut, 'aria-label', '收起');
    attr(shut, 'data-id', 'close-block');
    shut.addEventListener('click', () => {
      // 只收这一块，开着的层不算它的事。
      apply({ type: 'toggle', block: id });
    });
    blockHead.append(shut);
    if (focused) {
      const replacement = Array.from(blockHead.querySelectorAll<HTMLButtonElement>('button')).find((node) => node.dataset.id === focused.dataset.id && node.getAttribute('role') === focused.getAttribute('role'));
      (replacement ?? shut).focus({ preventScroll: true });
    }
    // 右边的钮都装上了这一排才是它的宽：早放回去会被按更宽的那一下截短。
    const list = blockHead.querySelector('.cc-tabs');
    if (list) list.scrollLeft = scrolled;
  }

  function drawBlock(dock: Dock): void {
    const id = state.block;
    const data = id ? blocks.get(id) : undefined;
    if (shown && (!data || shown.id !== id || shown.content !== data.content)) {
      releaseHold();
      shown.unmount();
      shown.body.remove();
      shown = null;
    }
    block.hidden = !data;
    if (!id || !data) {
      delete block.dataset.block;
      // 收起来的时候这一排的滚动会丢：下回打开重新对。
      aimed = '';
      return;
    }
    block.dataset.block = id;
    // 只改类名和尺寸：节点从头到尾是这一个，里面拖着的滑杆、打着的字都不动。
    block.className = `cc-block cc-dock-${dock}`;
    if (dock !== 'float') {
      block.style.left = '';
      block.style.top = '';
    }
    block.style.right = '';
    const barBelow = !bar.hidden && !barGone();
    block.style.bottom = dock === 'bottom' ? `calc(${barBelow ? BAR_STRIP : 0}px + env(safe-area-inset-bottom, 0px))` : '';
    block.style.maxHeight = dock === 'bottom' ? `${blockCap(id, root.clientHeight)}px` : '';
    drawHead(id, data);
    aimTab(data.current);
    if (!shown) {
      const body = el(doc, 'div', 'cc-block-body');
      blockHost.append(body);
      shown = { id, content: data.content, body, unmount: data.content(body) };
    }
  }

  const safe = (): { top: number; right: number; bottom: number; left: number } => {
    const s = win.getComputedStyle(probe);
    return { top: parseFloat(s.paddingTop) || 0, right: parseFloat(s.paddingRight) || 0, bottom: parseFloat(s.paddingBottom) || 0, left: parseFloat(s.paddingLeft) || 0 };
  };

  /** 内容元素上的宽高里自己写过的那个值：没写过的不去动，别人定的宽高留着。 */
  const wrote = { width: '', height: '' };
  function yieldContent(dock: Dock): void {
    // 底边那条收着时只有停下面的一块跟着落下去；浮着的东西压住多少照旧，内容一个像素都不挪。
    const barBelow = !bar.hidden && !barGone();
    const taken = yieldOf({ dock, blockHeight: dock === 'bottom' ? block.offsetHeight : 0, bar: barBelow, side: side?.width ?? 0 });
    const inset = safe();
    const width = taken.right ? `calc(100% - ${taken.right}px)` : '';
    const height = taken.bottom ? `calc(100% - var(--ca-header-height, 0px) - ${taken.bottom + (dock === 'bottom' ? inset.bottom : 0)}px)` : '';
    for (const [axis, value] of [['width', width], ['height', height]] as const) {
      if (value !== wrote[axis]) content.style[axis] = wrote[axis] = value;
    }
    root.style.setProperty('--cc-right', `${taken.right}px`);
    root.style.setProperty('--cc-side', `${side?.width ?? 0}px`);
    // 底下停着块时，底中那一句让到块上面。
    root.style.setProperty('--cc-under', `${dock === 'bottom' ? taken.bottom : 0}px`);
    const base = coveredOf({ dock, bar: !bar.hidden, plus: !plus.hidden, touch });
    const covered = {
      top: base.top + inset.top,
      right: base.right,
      bottom: dock === 'bottom' ? 0 : base.bottom + inset.bottom,
      left: base.left,
    };
    layout = { wide: layout.wide, dock, covered };
    for (const [edge, value] of Object.entries(covered)) content.style.setProperty(`--ca-covered-${edge}`, `${value}px`);
  }

  /**
   * 提示条归页面上的提示组件画，固定在窗口上：让开多少由这里说一个数（`--ca-toast-right`、`--ca-toast-foot`），
   * 不管是哪一种格式、停着的是哪一块。
   */
  /** 这一句挪到 `over` 上面。 */
  const above = (node: HTMLElement, over: HTMLElement, gap: number): void => { node.style.bottom = `${Math.round(view().height - rectOf(over).y + gap)}px`; };
  /** 贴身条落到它那儿没有。 */
  function underPop(node: HTMLElement): boolean {
    if (pop.hidden) return false;
    const [a, b] = [rectOf(node), rectOf(pop)];
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }
  /** 常驻那一句和底中那一句：常驻的贴着底边，一闪的叠在它上面；贴身条落到谁那儿，谁挪到条上面。 */
  function placeHint(): void {
    noticeBox.style.bottom = '';
    hint.style.bottom = '';
    if (!noticeBox.hidden) {
      // 打字时底下那一排让到键盘上面，它跟着。
      const lift = barMode() === 'phone' ? keyboardHeight() : 0;
      if (lift) noticeBox.style.bottom = `${lift + BAR_HEIGHT_TOUCH + 14}px`;
      if (underPop(noticeBox)) above(noticeBox, pop, 8);
    }
    if (hint.hidden) return;
    if (!noticeBox.hidden) above(hint, noticeBox, 6);
    if (underPop(hint)) above(hint, pop, 8);
  }

  function placeToasts(): void {
    const barBelow = !bar.hidden && !barGone();
    const dock = layout.dock;
    const taken = yieldOf({ dock, blockHeight: dock === 'bottom' ? block.offsetHeight : 0, bar: barBelow, side: side?.width ?? 0 });
    const inset = safe();
    const at = toastOf({
      taken,
      covered: layout.covered.bottom,
      inset: inset.bottom,
      sheet: touch && !near.hidden ? near.offsetHeight : 0,
      lift: keyboardHeight(),
    });
    // 底中那一句、手上的贴身条落在提示条要出来的地方时，提示条让到它上面。
    const floating = [noticeBox, hint, pop].filter((one) => !one.hidden).map(rectOf);
    const foot = toastClear(at.foot, floating, view().height, topStrip());
    doc.documentElement.style.setProperty('--ca-toast-right', `${at.right}px`);
    doc.documentElement.style.setProperty('--ca-toast-foot', `${foot}px`);
  }

  // ---- 层 ----
  /** 收进一颗按钮的层里，或铺进 ＋ 里：摆不成按钮的开层按钮照它的 `press`、`unroll` 办。 */
  function unfold(item: BarItem): { acts: (Act | BarItem)[]; rows: Rows } {
    if (item.kind === 'act') return { acts: [item], rows: [] };
    if (item.kind === 'choice') return { acts: [], rows: [[item]] };
    if (item.unroll) return { acts: [], rows: item.rows() };
    if (!item.press) return { acts: [], rows: [] };
    const icon = typeof item.icon === 'object' && 'swatch' in item.icon ? undefined : item.icon;
    return { acts: [act(item.id, item.label, () => item.press?.(), { icon, on: item.on, goto: true })], rows: [] };
  }
  function flatten(list: readonly BarItem[]): Rows {
    const acts: Act[] = [];
    const rows: Rows = [];
    for (const item of list) {
      const out = unfold(item);
      acts.push(...(out.acts as Act[]));
      rows.push(...out.rows);
    }
    return acts.length ? [acts, ...rows] : rows;
  }

  function toolRows(id: string): Rows | null {
    const groups = anchor?.from === 'pop' ? selection?.tools : barMode() === 'phone' ? phone?.groups : bottom?.groups;
    const all = groups?.flat() ?? [];
    const opener = all.find((i): i is BarItem & Opener => i.kind === 'open' && i.id === id);
    if (!opener) return null;
    const extra = (anchor?.from === 'pop' ? [] : (folded[id] ?? [])).map((key) => all.find((i) => i.id === key)!);
    return [...opener.rows(), ...flatten(extra)];
  }

  function drawNameLayer(): void {
    const facts = file.get();
    const at = layer.querySelector('.cc-versions')?.scrollTop ?? 0;
    const head = el(doc, 'div', 'cc-head');
    head.append(el(doc, 'b', undefined, facts.name), el(doc, 'small', undefined, facts.path));
    const parts: HTMLElement[] = [head];
    if (versions && versions.rows.length) {
      parts.push(el(doc, 'h5', 'cc-section', '版本'));
      const list = el(doc, 'div', 'cc-versions');
      for (const row of versions.rows) {
        const node = button(doc, 'cc-b cc-t');
        node.setAttribute('data-goto', '');
        node.setAttribute('data-id', row.id);
        node.classList.toggle('cc-on', row.id === versions.current);
        node.append(el(doc, 'span', 'cc-text', row.time), el(doc, 'small', undefined, [row.who, row.what].filter(Boolean).join(' · ')));
        node.addEventListener('click', () => {
          const view = versions?.view;
          apply({ type: 'went', wide: layout.wide });
          view?.(row.id);
        });
        list.append(node);
      }
      parts.push(list);
    }
    if (facts.recent.length) {
      parts.push(el(doc, 'h5', 'cc-section', '最近改过的'));
      for (const one of facts.recent) {
        const node = button(doc, 'cc-b cc-t cc-recent');
        node.setAttribute('data-goto', '');
        node.setAttribute('data-path', one.path);
        attr(node, 'title', one.path);
        const folder = one.path.split('/').slice(0, -1).join('/');
        node.append(el(doc, 'span', 'cc-text', one.name), el(doc, 'small', undefined, folder));
        node.addEventListener('click', () => {
          apply({ type: 'went', wide: layout.wide });
          file.get().open(one.path);
        });
        parts.push(node);
      }
    }
    const rows = el(doc, 'div', 'cc-row cc-one');
    const all = button(doc, 'cc-b cc-t');
    face(all, 'folder', '全部文件');
    attr(all, 'data-id', 'browse');
    all.setAttribute('data-goto', '');
    all.addEventListener('click', () => {
      apply({ type: 'went', wide: layout.wide });
      file.get().browse();
    });
    rows.append(all);
    parts.push(rows);
    // 内容没变就不重画：重画会丢掉列表滚到的地方和键盘焦点。
    const signature = parts.map((p) => p.outerHTML).join('');
    if (layer.dataset.face === signature) return;
    // 手指正按在这一层里：现在换掉，这一下就点空了（或点到挪过来的别的行上）。松手以后再画。
    if (pressing && layer.dataset.face !== undefined) return;
    layer.dataset.face = signature;
    // 最近改过的是点开以后才到的：重画时键盘焦点留在原来那一样上。
    const held = layer.contains(doc.activeElement) ? (doc.activeElement as HTMLElement) : null;
    const index = held ? [...layer.querySelectorAll('button')].indexOf(held as HTMLButtonElement) : -1;
    layer.replaceChildren(...parts);
    const list = layer.querySelector('.cc-versions');
    if (list) list.scrollTop = at;
    if (!held) return;
    // 那一行没了（自动保存把最新一版换了编号）：焦点落在原来那个位置上，不掉出这一层。
    const buttons = [...layer.querySelectorAll<HTMLElement>('button')];
    (buttons.find((n) => n.dataset.id === held.dataset.id && n.dataset.path === held.dataset.path) ?? buttons[Math.min(Math.max(index, 0), buttons.length - 1)])?.focus();
  }

  function drawLayer(): void {
    const open = state.layer;
    if (open === null || open === 'near') {
      if (!layer.hidden) {
        clear(layer, layerDrawn);
        layer.hidden = true;
        delete layer.dataset.layer;
        delete layer.dataset.face;
      }
      return;
    }
    const key = typeof open === 'object' ? open.tool : open;
    if (layer.dataset.layer !== key) {
      clear(layer, layerDrawn);
      delete layer.dataset.face;
      layer.scrollTop = 0;
      layer.dataset.layer = key;
    }
    layer.hidden = false;
    if (open === 'name') {
      drawNameLayer();
      return;
    }
    let rows: Rows | null = null;
    let tile = false;
    if (typeof open === 'object') rows = toolRows(open.tool);
    else if (open === 'menu') rows = menu?.rows() ?? null;
    else if (bottom && barMode() === 'plus') {
      rows = bottom.groups.flatMap((group) => flatten(group));
      tile = true;
    }
    // 开它的那样东西没了（数据换了），层跟着收。
    if (!rows) {
      apply({ type: 'drop-layer' });
      return;
    }
    drawRows(items, layer, layerDrawn, rows, tile);
  }

  // ---- 贴着的、浮着的摆在哪 ----
  const view = (): { width: number; height: number } => ({ width: root.clientWidth, height: root.clientHeight });
  const topStrip = (): number => (touch ? TOP_STRIP_TOUCH : TOP_STRIP);
  /** 内容上没被别的东西压住的那一片。 */
  function open(): Rect {
    const r = rectOf(content);
    const c = layout.covered;
    return { x: r.x + EDGE, y: r.y + c.top, w: Math.max(0, r.w - c.right - 2 * EDGE), h: Math.max(0, r.h - c.top - c.bottom) };
  }

  /** 标记点得到的范围：手指下至少 44 见方。 */
  const hot = (mark: Rect): Rect => {
    const [w, h] = touch ? [Math.max(HOT, mark.w), Math.max(HOT, mark.h)] : [mark.w, mark.h];
    return { x: mark.x + (mark.w - w) / 2, y: mark.y + (mark.h - h) / 2, w, h };
  };

  function placeSelection(): void {
    const s = selection;
    const hide = !s || state.layer === 'near' || state.layer === 'menu' || state.layer === 'add';
    const rect = hide ? null : s.rect();
    if (!s || !rect) {
      pop.hidden = true;
      popLie = undefined;
      return;
    }
    const groups: Groups = [
      ...(s.panel ? [[act('panel', '调整', () => selection?.panel?.(), { icon: 'tune' })]] : []),
      ...s.tools,
      ...(s.say ? [[act('say', '说一句', () => selection?.say?.())]] : []),
    ];
    pop.hidden = false;
    const nodes = drawGroups(pop, popDrawn, groups);
    groups.flat().forEach((item, i) => { nodes[i]!.hidden = Boolean((item as BarItem).wide) && !layout.wide; });
    pop.classList.remove('cc-tight');
    if (pop.scrollWidth > pop.clientWidth) pop.classList.add('cc-tight');
    const keep = (s.marks?.() ?? []).map(hot);
    const at = placeClear(rect, { width: pop.offsetWidth, height: pop.offsetHeight }, open(), surface === 'scroll', surface === 'canvas' ? (touch ? 20 : 18) : 8, keep, popLie);
    popLie = keep.length > 0 ? at?.lie : undefined;
    if (!at) pop.hidden = true;
    else move(pop, at.x, at.y);
  }

  function placeFloating(): void {
    if (nearNow && state.layer === 'near') {
      near.hidden = false;
      if (!touch) {
        const target = nearNow.anchor();
        const size = { width: near.offsetWidth, height: near.offsetHeight };
        const area = open();
        const at = target ? placeCard(target, size, rectOf(content), area, 8) : { x: area.x + area.w - size.width, y: area.y };
        near.style.visibility = at ? '' : 'hidden';
        if (at) move(near, at.x, at.y);
      }
    } else near.hidden = true;

    if (!layer.hidden) {
      layer.style.maxHeight = '';
      const size = { width: layer.offsetWidth, height: layer.offsetHeight };
      let at: { x: number; y: number; maxHeight: number };
      if (state.layer === 'menu' && menu) at = placeAt(menu.at, size, view(), topStrip());
      else if (state.layer === 'name') {
        const host = rectOf(tl);
        at = { ...placeLayer({ from: host, host, size, view: view(), top: topStrip() }), x: host.x };
      } else if (state.layer === 'add') {
        const host = rectOf(plus.hidden ? bar : plus);
        at = placeLayer({ from: host, host, size, view: view(), top: topStrip() });
        at.x = Math.max(EDGE, host.x + host.w - size.width);
      } else {
        // 按钮被重画掉了就按它那一条摆。
        const hostNode = anchor?.from === 'pop' ? pop : bar;
        const from = anchor?.button.isConnected && !anchor.button.hidden ? anchor.button : hostNode;
        at = placeLayer({ from: rectOf(from), host: rectOf(hostNode), size, view: view(), top: topStrip() });
      }
      layer.style.maxHeight = `${Math.round(at.maxHeight)}px`;
      move(layer, at.x, at.y);
    }

    if (layout.dock === 'float' && !block.hidden) {
      const size = { width: block.offsetWidth, height: block.offsetHeight };
      floating ??= placeFloat(size, view(), blocks.get(state.block!)?.avoid?.() ?? null, topStrip(), BAR_STRIP);
      floating = clampFloat(floating, size, view());
      move(block, floating.x, floating.y);
    }
  }

  function drawUndo(): void {
    const all = bottom?.groups.flat() ?? [];
    const pair = ['undo', 'redo'].map((id) => all.find((i): i is BarItem & Act => i.kind === 'act' && i.id === id && !i.disabled)).filter((i) => i !== undefined);
    const visible = touch && now() < undoUntil && pair.length > 0 && !review && !phone && layout.dock !== 'bottom' && state.layer !== 'add';
    undo.hidden = !visible;
    if (!visible) return;
    drawRows(items, undo, undoDrawn, [pair.map((a) => ({ ...a, text: true }))]);
    undo.style.bottom = `calc(max(16px, env(safe-area-inset-bottom, 0px)) + 6px)`;
  }

  /** 键盘盖住了页面底下多高（没弹出是 0）。 */
  function keyboardHeight(): number {
    const vv = win.visualViewport;
    const covered = touch && vv ? Math.max(0, win.innerHeight - vv.height - vv.offsetTop) : 0;
    return covered > 80 ? Math.round(covered) : 0;
  }

  /** 弹出键盘时，贴着键盘的那一排和从底下升起的框让到键盘上面。 */
  function keyboard(): void {
    const covered = keyboardHeight();
    const lift = covered ? `${covered}px` : '';
    near.style.bottom = touch ? lift : '';
    bar.style.bottom = lift && barMode() === 'phone' ? `calc(${lift} + 6px)` : '';
  }

  /** 横着能滑的那一条：哪一头后面还有，哪一头渐隐。 */
  function fades(node: HTMLElement): void {
    node.classList.toggle('cc-more-l', node.scrollLeft > 1);
    node.classList.toggle('cc-more-r', node.scrollLeft + node.clientWidth < node.scrollWidth - 1);
  }

  function draw(): void {
    layout = { ...layout, wide: isWide(page.clientWidth) };
    root.classList.toggle('cc-away', touch && finger.hidden);
    drawTucked();
    drawName();
    drawAssistant();
    drawBottom();
    drawNotice();
    drawSide();
    const dock = contentTaken().dock;
    // 让位要先量块的高，所以先画块，再缩内容。
    layout = { ...layout, dock };
    drawBlock(dock);
    yieldContent(dock);
    if (!plus.hidden && (dock === 'bottom' || state.layer === 'near')) plus.hidden = true;
    drawTuck();
    fitName();
    placeHandles();
    drawLayer();
    placeSelection();
    placeFloating();
    drawUndo();
    keyboard();
    placeHint();
    placeToasts();
    fades(bar);
    fades(pop);
    const names = blockHead.querySelector<HTMLElement>('.cc-tabs');
    if (names) fades(names);
  }

  function render(): void {
    if (destroyed) return;
    if (rendering) {
      dirty = true;
      return;
    }
    rendering = true;
    try {
      let turns = 0;
      do {
        dirty = false;
        draw();
        turns += 1;
      } while (dirty && turns < 4);
    } finally {
      rendering = false;
    }
    chromeState.emit();
    layoutState.emit();
  }

  /** 尺寸变了：下一帧再画，免得和量尺寸的互相催。 */
  function later(): void {
    if (timers.frame !== undefined || destroyed) return;
    timers.frame = win.requestAnimationFrame(() => {
      timers.frame = undefined;
      render();
    });
  }

  // ---- 手指、滚动 ----
  function swiped(event: SwipeEvent): void {
    if (!touch) return;
    const before = finger.hidden;
    finger = swipe(surface, finger, event);
    win.clearTimeout(timers.swipe);
    if (finger.back !== null) timers.swipe = win.setTimeout(() => swiped({ type: 'tick', t: now() }), Math.max(0, finger.back - now()) + 1);
    if (before === finger.hidden) return;
    root.classList.toggle('cc-away', finger.hidden);
    watchRoom();
    chromeState.emit();
  }

  function releaseHold(): void {
    if (finger.held) swiped({ type: 'hold', held: false, t: now() });
  }

  const off: (() => void)[] = [];
  const listen = (target: EventTarget, type: string, listener: (event: never) => void, opts?: AddEventListenerOptions | boolean): void => {
    target.addEventListener(type, listener as EventListener, opts);
    off.push(() => target.removeEventListener(type, listener as EventListener, opts));
  };

  /** 刚才那一下是用来收层的，不再算点空白。 */
  let swallow = false;
  /** 刚才按下时批注气泡开着：这一下只用来收它。按下时就看，抬手时它多半已经收掉了。 */
  let bubbled = false;
  // 气泡画在批注层的影子树里：白板是 data-comment(s)-layer，文档是 data-md-cards。
  const bubbleOpen = (): boolean => Array.from(page.querySelectorAll('[data-comment-layer], [data-comments-layer], [data-md-cards]'))
    .some((host) => host.shadowRoot?.querySelector('[data-comment-card]'));
  let tap: { id: number; x: number; y: number; t: number; ok: boolean } | null = null;
  let scrolledAt = -Infinity;
  /** 正文那一个滚动框。藏着的时候看着它和它里面的高：变短了、框变高了，滚不出来时四角自己回来（swipe.ts 的 `room`）。 */
  let scroller: HTMLElement | null = null;
  const roomLeft = (): void => { if (scroller) swiped({ type: 'room', max: scroller.isConnected && scroller.clientHeight > 0 ? scroller.scrollHeight - scroller.clientHeight : 0, t: now() }); };
  const roomObserver = new win.ResizeObserver(() => {
    watchRoom();
    roomLeft();
  });
  const roomWatched = new Set<Element>();
  /** 看着的换成现在里面的这几样：拿掉的不再看，新来的也看上；没藏着就都不看。 */
  function watchRoom(): void {
    const nodes = new Set<Element>(scroller && finger.hidden ? [scroller, ...Array.from(scroller.children)] : []);
    for (const node of roomWatched) if (!nodes.has(node)) { roomWatched.delete(node); roomObserver.unobserve(node); }
    for (const node of nodes) if (!roomWatched.has(node)) { roomWatched.add(node); roomObserver.observe(node); }
  }
  /** 只看正文那一个，里面横着滚的代码块之类不算。 */
  const mainScroller = (target: EventTarget | null): target is HTMLElement => target instanceof win.HTMLElement && target.clientHeight >= content.clientHeight * 0.6;
  if (touch) {
    const passive = { capture: true, passive: true };
    const each = (event: TouchEvent, fn: (t: Touch) => void): void => { for (const t of Array.from(event.changedTouches)) fn(t); };
    listen(content, 'touchstart', (event: TouchEvent) => {
      each(event, (t) => swiped({ type: 'down', id: String(t.identifier), x: t.clientX, y: t.clientY, t: now() }));
      const t = event.changedTouches[0]!;
      const target = event.composedPath()[0];
      // 能编辑的字上点一下是放光标；按钮、链接和标了 data-ca-own 的东西有自己的用处。这些都不算点空白。
      const interactive = target instanceof win.Element && ((target instanceof win.HTMLElement && target.isContentEditable) || (target.closest(INTERACTIVE) !== null && target.closest(INTERACTIVE) !== content));
      // 没滚过就点一下藏起来的，也要知道看着哪个滚动框。
      if (surface === 'scroll') scroller = event.composedPath().find((node): node is HTMLElement => mainScroller(node) && ['auto', 'scroll'].includes(win.getComputedStyle(node).overflowY)) ?? scroller;
      // 惯性滚着的时候按一下是刹车，不算点。
      tap = event.touches.length === 1 ? { id: t.identifier, x: t.clientX, y: t.clientY, t: now(), ok: !swallow && !bubbled && !interactive && now() - scrolledAt > 150 } : null;
    }, passive);
    listen(content, 'touchmove', (event: TouchEvent) => {
      each(event, (t) => {
        swiped({ type: 'move', id: String(t.identifier), x: t.clientX, y: t.clientY, t: now() });
        if (tap?.id === t.identifier && Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > MOVE) tap.ok = false;
      });
    }, passive);
    const lift = (cancelled: boolean) => (event: TouchEvent): void => {
      each(event, (t) => {
        swiped({ type: 'up', id: String(t.identifier), x: t.clientX, y: t.clientY, taken: cancelled, t: now() });
        if (!cancelled && tap?.id === t.identifier && tap.ok && now() - tap.t < 500 && (win.getSelection()?.isCollapsed ?? true)) swiped({ type: 'tap', t: now() });
      });
      tap = null;
    };
    listen(content, 'touchend', lift(false), passive);
    listen(content, 'touchcancel', lift(true), passive);
    if (surface === 'scroll') {
      listen(content, 'scroll', (event: Event) => {
        const target = event.target;
        if (!mainScroller(target)) return;
        scrolledAt = now();
        scroller = target;
        swiped({ type: 'scroll', top: target.scrollTop, max: target.scrollHeight - target.clientHeight, t: now() });
      }, passive);
    }
    // 拖滑杆时左上、右上也让开。
    const slider = (event: Event): boolean => event.composedPath()[0] instanceof win.Element && (event.composedPath()[0] as Element).closest('input[type="range"], [role="slider"]') !== null;
    listen(block, 'touchstart', (event: TouchEvent) => {
      if (!slider(event)) return;
      swiped({ type: 'hold', held: true, t: now() });
      // 按着的控件被换掉以后，松手的事件只发给它自己，不再往上传。
      const on = event.composedPath()[0]!;
      const lifted = (): void => {
        for (const type of ['touchend', 'touchcancel']) on.removeEventListener(type, lifted);
        releaseHold();
      };
      for (const type of ['touchend', 'touchcancel']) on.addEventListener(type, lifted, { passive: true });
    }, passive);
    for (const type of ['touchend', 'touchcancel']) listen(win, type, (event: TouchEvent) => {
      if (event.type === 'touchcancel' || event.touches.length === 0) releaseHold();
    }, passive);
  }

  for (const part of PARTS) {
    const { handle, strip } = pairs[part];
    // 键盘按的没有点击次数。
    listen(handle, 'click', (event: MouseEvent) => setTucked(part, true, event.detail === 0));
    listen(strip, 'click', (event: MouseEvent) => setTucked(part, false, event.detail === 0));
  }
  if (!touch) {
    const zones: [Part, 'block' | 'handle', HTMLElement][] = [
      ['file', 'block', tl], ['assistant', 'block', tr], ['bar', 'block', bar], ['bar', 'block', plus],
      ...PARTS.map((part): [Part, 'handle', HTMLElement] => [part, 'handle', pairs[part].handle]),
    ];
    for (const [part, zone, node] of zones) {
      for (const [type, on] of [['pointerenter', true], ['pointerleave', false]] as const) {
        listen(node, type, (event: PointerEvent) => { if (event.pointerType !== 'touch') revealed(part, { type: 'over', zone, on, t: now() }); });
      }
      listen(node, 'focusin', () => revealed(part, { type: 'focus', on: true, t: now() }));
      // 从那一块走到它的「收起」上：focusout 紧跟着就是 focusin，中间不画，不会闪。
      listen(node, 'focusout', () => revealed(part, { type: 'focus', on: false, t: now() }));
    }
  }

  for (const node of [bar, pop]) listen(node, 'scroll', () => fades(node), { passive: true });

  // ---- 点旁边、Esc、不抢焦点 ----
  /** 刚才那一下按在哪。 */
  let pressedOn: EventTarget[] = [];
  const pressed = (path: EventTarget[]): void => {
    pressedOn = path;
    win.clearTimeout(timers.press);
    pressing = path.includes(layer);
    swallow = false;
    bubbled = bubbleOpen();
    if (spelled && !path.includes(problemText) && !path.includes(whole)) {
      spelled = false;
      drawName();
    }
    if (state.layer === null) return;
    const inside = path.includes(layer) || path.includes(near) || (anchor !== null && path.includes(anchor.button))
      || (state.layer === 'name' && path.includes(name)) || (state.layer === 'add' && path.includes(plus))
      || path.some((n) => n instanceof win.Element && n.hasAttribute('data-ca-keep'));
    if (inside) return;
    swallow = true;
    apply({ type: 'outside' });
  };
  listen(doc, 'pointerdown', (event: PointerEvent) => pressed(event.composedPath()), true);
  // 松手以后点按才到（手指点的那一下隔一拍），等它办完再把欠着的画上。
  const lifted = (wait: number): void => {
    if (!pressing) return;
    win.clearTimeout(timers.press);
    timers.press = win.setTimeout(() => { pressing = false; if (state.layer === 'name') render(); }, wait);
  };
  for (const type of ['pointerup', 'pointercancel']) listen(doc, type, () => lifted(TAP_MS), true);
  listen(doc, 'click', () => lifted(0), true);
  // 批注卡片的事件盾拦下的按下和 Esc 到不了页面，由它转告（collab/cds/layer.tsx）。
  listen(win, 'ca-press', (event: CustomEvent<EventTarget[]>) => pressed(event.detail));
  listen(win, 'ca-escape', (event: Event) => {
    if (state.layer === null) return;
    event.preventDefault();
    apply({ type: 'drop-layer' });
  });
  // 层盖在内容上，先收它；块排在最后：卡片、菜单、输入框、选中的东西自己用得上 Esc 时归它们。
  const escape = (event: KeyboardEvent): boolean => !isComposingKey(event) && event.key === 'Escape';
  listen(win, 'keydown', (event: KeyboardEvent) => {
    if (!escape(event) || state.layer === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const back = state.layer === 'name' && layer.contains(doc.activeElement);
    apply({ type: 'close' });
    if (back) name.focus();
  }, true);
  // 有的监听挂得比外框晚（气泡开着、焦点不在里面时收气泡的那个），所以等这一下传完、确实没人用掉，才收块。
  const shutBlock = (event: KeyboardEvent): void => {
    const block = state.block;
    if (!escape(event) || block === null) return;
    timers.escape = win.setTimeout(() => { if (!event.defaultPrevented && state.block === block) apply({ type: 'close' }); });
  };
  listen(win, 'keydown', shutBlock);
  // 焦点在批注层里（比如停在图钉上）而层里没人用这一下：页面收不到，由它转告。
  listen(win, 'ca-escape-left', (event: CustomEvent<KeyboardEvent>) => shutBlock(event.detail));
  listen(root, 'mousedown', (event: MouseEvent) => {
    if (event.target instanceof win.Element && event.target.closest('button')) event.preventDefault();
  });
  // 手指按在内容上、选中以后贴身条或那一块才弹到指尖下面：抬手那一下的点按会落在上面的钮上（点一下分区就删了它）。
  // 按下不在这一块浮层里的不算数；键盘、程序触发的（detail 是 0）照旧。
  listen(root, 'click', (event: MouseEvent) => {
    if (!event.detail) return;
    const float = event.composedPath().find((node) => node instanceof win.Node && node.parentNode === root);
    if (!float || !pressedOn.length || pressedOn.includes(float)) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  // 外框上的按下、右键不往下传：编辑器听整页的那些（点旁边取消选中之类）不该当它是点在内容上。
  for (const type of ['pointerdown', 'dblclick', 'contextmenu']) {
    listen(root, type, (event: Event) => {
      event.stopPropagation();
      if (type === 'contextmenu' && !(event.target instanceof win.HTMLInputElement)) event.preventDefault();
    });
  }

  // 拖着弹出的面板走。
  listen(blockHead, 'pointerdown', (event: PointerEvent) => {
    if (layout.dock !== 'float' || (event.target as Element).closest('button')) return;
    const from = rectOf(block);
    const start = { x: event.clientX, y: event.clientY };
    blockHead.setPointerCapture(event.pointerId);
    const drag = (e: PointerEvent): void => {
      floating = clampFloat({ x: from.x + e.clientX - start.x, y: from.y + e.clientY - start.y }, { width: from.w, height: from.h }, view());
      move(block, floating.x, floating.y);
    };
    const stop = (): void => {
      blockHead.removeEventListener('pointermove', drag);
      blockHead.removeEventListener('pointerup', stop);
      blockHead.removeEventListener('pointercancel', stop);
    };
    blockHead.addEventListener('pointermove', drag);
    blockHead.addEventListener('pointerup', stop);
    blockHead.addEventListener('pointercancel', stop);
  });

  // ---- 尺寸 ----
  const observer = new win.ResizeObserver(later);
  observer.observe(page);
  observer.observe(content);
  observer.observe(block);
  observer.observe(blockHost);
  listen(win, 'resize', later);
  if (win.visualViewport) {
    listen(win.visualViewport, 'resize', later);
    listen(win.visualViewport, 'scroll', later);
  }
  off.push(file.subscribe(() => render()));
  // 层里办完一件事还开着的：再问一次 `rows()` 照新的画（选中的颜色不停在旧的）。那颗按钮自己的处理先跑。
  listen(layer, 'click', () => render());
  listen(layer, 'change', () => render());
  listen(layer, 'keydown', (event: KeyboardEvent) => { if (!isComposingKey(event) && event.key === 'Enter') render(); });

  const chrome: Chrome = {
    bottom(next) { bottom = next; render(); },
    phoneMode(next) { phone = next; render(); },
    review(next) {
      review = next;
      if (!apply({ type: 'review', on: next !== null })) render();
    },
    selection(next) {
      selection = next;
      popLie = undefined;
      if (!next && anchor?.from === 'pop') apply({ type: 'drop-layer' });
      render();
    },
    moved() {
      if (destroyed || rendering) return;
      placeSelection();
      placeFloating();
      placeHint();
      placeToasts();
    },
    near(next) {
      const previous = nearNow;
      if (previous !== next) {
        dropNear();
        nearNow = next;
        // 先叫前一个收尾（清高亮、还焦点），再放这一个：焦点最后在新的里。
        previous?.closed();
        if (nearNow !== next) return () => {};
        const body = el(doc, 'div', 'cc-block-body');
        near.append(body);
        nearShown = { body, unmount: next.content(body) };
        observer.observe(body);
        if (state.layer !== 'near') apply({ type: 'layer', layer: 'near' });
        else render();
      }
      return () => {
        if (nearNow !== next) return;
        apply({ type: 'drop-layer' }, true);
      };
    },
    menu(at, rows) {
      menu = { at, rows };
      if (state.layer !== 'menu') apply({ type: 'layer', layer: 'menu' });
      else render();
    },
    assistant(next) { counts = next; render(); },
    notice(next) { notice = next; render(); },
    block(id, next) {
      if (next) blocks.set(id, next);
      else blocks.delete(id);
      if (!apply({ type: next ? 'offer' : 'withdraw', block: id })) render();
    },
    side(next) { side = next; render(); },
    versions(next) { versions = next; render(); },
    marks(next) { marks = next; render(); },
    open(id, tab) {
      openBlock(id);
      if (tab !== undefined && state.block === id) blocks.get(id)?.pick?.(tab);
    },
    close: () => apply({ type: 'close' }),
    went() { apply({ type: 'went', wide: layout.wide }); },
    changed() {
      if (!touch) return;
      undoUntil = now() + UNDO_MS;
      win.clearTimeout(timers.undo);
      timers.undo = win.setTimeout(render, UNDO_MS + 20);
      render();
    },
    hint(text, run) {
      const node = button(doc, 'cc-b cc-t');
      node.textContent = text;
      const show = (on: boolean): void => { hint.hidden = !on; placeHint(); placeToasts(); };
      if (run) node.addEventListener('click', () => { show(false); run(); });
      hint.replaceChildren(node);
      show(true);
      win.clearTimeout(timers.hint);
      timers.hint = win.setTimeout(() => { show(false); }, HINT_MS);
    },
    motion: {
      finger(phase, x, y) {
        const t = now();
        swiped({ type: phase, id: 'manual', x, y, t });
      },
      scrolled(top, max) { swiped({ type: 'scroll', top, max, t: now() }); },
      hold(held) { swiped({ type: 'hold', held, t: now() }); },
    },
    state: chromeState,
    layout: layoutState,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const undoListen of off) undoListen();
      observer.disconnect();
      roomObserver.disconnect();
      win.clearTimeout(timers.swipe);
      win.clearTimeout(timers.undo);
      win.clearTimeout(timers.hint);
      win.clearTimeout(timers.escape);
      win.clearTimeout(timers.press);
      win.clearTimeout(timers.reveal);
      if (timers.frame !== undefined) win.cancelAnimationFrame(timers.frame);
      nearNow = null;
      dropNear();
      shown?.unmount();
      sideShown?.unmount();
      for (const drawn of [barDrawn, plusDrawn, popDrawn, layerDrawn, undoDrawn, noticeDrawn]) dropItems(drawn);
      if (wrote.width) content.style.width = '';
      if (wrote.height) content.style.height = '';
      for (const edge of ['top', 'right', 'bottom', 'left']) content.style.removeProperty(`--ca-covered-${edge}`);
      for (const name of ['--ca-toast-right', '--ca-toast-foot']) doc.documentElement.style.removeProperty(name);
      root.remove();
    },
  };
  render();
  return chrome;
};
