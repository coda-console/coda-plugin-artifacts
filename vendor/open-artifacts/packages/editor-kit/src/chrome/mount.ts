// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 界面外框的画法。规矩在 state.ts、swipe.ts、place.ts（不碰界面、单测得到），这里只照着画：
 * 收数据、摆节点、听手指和按键、让内容元素让位。接口见 index.ts，怎么往里放东西见 README.md。
 */
import type {
  Act, Assistant, BarItem, Block, BlockId, Bottom, Chrome, ChromeState, Groups, Layout, MountChrome, Near, Opener, PhoneMode, Picking, PickingAct, Rect, Review, Rows, Selection, Versions, Watched,
} from './index.ts';
import { attr, button, drawRows, dropItems, el, emptyDrawn, face, itemView, type Drawable, type Drawn, type ItemHost } from './items.ts';
import {
  BAR_HEIGHT_TOUCH, BAR_STRIP, besideAsk, blockCap, clampFloat, coveredOf, dockOf, EDGE, endsOf, fitBar, isWide, placeAt, placeCard, placeClear, placeFloat, placeLayer, placeStay, reviewLabels, stayCap, toastClear, toastOf, TOP_STRIP, TOP_STRIP_TOUCH, yieldOf,
  type Dock, type Lie,
} from './place.ts';
import { sameAgain } from './again.ts';
import { PRESSABLE } from './facts.ts';
import { initialState, onAdd, step, type RuleEvent, type RuleState } from './state.ts';
import { baseline, topTucked, newsOf, newsWords, SAY_MS, tuckState, tuckStep, tuckView, type Counts, type News, type TuckEvent, type TuckView } from './tuck.ts';
import { CHROME_CSS } from './styles.ts';
import { HELPER, iconElement } from './icons.ts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { initialSwipe, swipe, type SwipeEvent } from './swipe.ts';

/** 手指点得到一样小东西至少要的见方。 */
const HOT = 44;
/** 从底下升起的那张最高也给顶上留这么多。 */
const TOP_CLEAR = 60;
/** 卡片里的东西晚一拍才画出来：高过这个数才算画好了，记它摆在哪一边。 */
const DRAWN = 60;
/** 手指抬起以后点按最晚隔多久到。 */
const TAP_MS = 350;
/** iPhone 上和撤销、重做同一排、靠右的一条，离底下那条多远。 */
const BESIDE_GAP = 28;
/** 左下的撤销留多久。 */
const UNDO_MS = 4000;
const HINT_MS = 2000;
/** 加减那一条换上来这么久以后才接点按：`多选` 连点两下的第二下不算。 */
const SETTLE_MS = 400;
const BLOCK_TITLE: Record<BlockId, string> = { tune: '调整', comments: '全部批注', layers: '图层' };
const TUCK_KEYS = '⌘\\';
/** 点在这些上面不算点空白。 */
const INTERACTIVE = `${PRESSABLE}, [data-opens], [data-goto], [data-wb-chrome], [data-ca-keep], [data-ca-own]`;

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
  const { page, content, surface, file, touch, popOut } = options;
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
  const helper = make('cc-float cc-ask');
  const pop = make('cc-float cc-pop');
  const near = make('cc-float cc-near');
  const layer = make('cc-float cc-layer');
  const block = make('cc-block');
  const blockHead = el(doc, 'div', 'cc-block-head');
  const blockHost = el(doc, 'div', 'cc-block-host');
  block.append(blockHead, blockHost);
  const sideColumn = make('cc-side');
  const undo = make('cc-float cc-chip cc-undo');
  const beside = make('cc-float cc-beside');
  const hint = make('cc-float cc-chip cc-hint');
  const whole = make('cc-float cc-chip cc-whole');
  // 底边上方一直留着的那一句。
  const noticeBox = make('cc-float cc-chip cc-notice');
  const noticeText = el(doc, 'span', 'cc-text');
  noticeBox.append(noticeText);
  // 收起：底边末尾写着字的一颗（iPhone 上接在右下那一颗后面）；Mac 收着时底边正中那条细条，和来了新东西说的那一句。都不算一层，不带 data-opens。
  const tuckButton = button(doc, 'cc-b cc-t cc-tuck');
  tuckButton.setAttribute('data-id', 'tuck');
  const tuckEnd = el(doc, 'span', 'cc-end');
  tuckEnd.append(el(doc, 'span', 'cc-end-sep'), tuckButton);
  const strip = button(doc, 'cc-strip');
  strip.setAttribute('data-id', 'show');
  strip.setAttribute('aria-label', '展开');
  const stripDot = el(doc, 'i', 'cc-strip-dot');
  const stripSays = el(doc, 'span', 'cc-strip-pill');
  const stripWords = el(doc, 'span');
  stripWords.textContent = '展开';
  const stripKey = el(doc, 'kbd');
  stripKey.textContent = TUCK_KEYS;
  stripSays.append(stripWords, stripKey);
  strip.append(el(doc, 'i', 'cc-strip-line'), stripDot, stripSays);
  const newsButton = button(doc, 'cc-news');
  newsButton.setAttribute('data-id', 'news');
  const newsText = el(doc, 'span', 'cc-news-text');
  const newsGo = el(doc, 'span', 'cc-news-go');
  newsGo.textContent = '看看';
  newsButton.append(el(doc, 'i', 'cc-strip-dot'), newsText, newsGo);
  strip.hidden = true;
  stripDot.hidden = true;
  newsButton.hidden = true;
  root.append(style, probe, sideColumn, block, tl, tr, bar, plus, helper, undo, beside, ...(touch ? [] : [strip, newsButton]), noticeBox, pop, near, hint, whole, layer);
  page.append(root);

  // ---- 状态 ----
  let state: RuleState = initialState;
  let finger = initialSwipe;
  let bottom: Bottom | null = null;
  let phone: PhoneMode | null = null;
  let picking: Picking | null = null;
  /** 加减那一条是什么时候换上来的。 */
  let pickingFrom = -Infinity;
  let review: Review | null = null;
  let selection: Selection | null = null;
  /** 贴身条上次摆在选中那样的哪一边：躲着标记时不来回跳。 */
  let popLie: Lie | undefined;
  let counts: Assistant | null = null;
  let versions: Versions | null = null;
  let marks: { on: boolean; toggle(): void } | null = null;
  let notice: { text: string; act?: Act } | null = null;
  // iPhone 上不收起，记着的既不读也不写。
  let tucking = tuckState(!touch && options.tucked?.get() === true);
  /** iPhone：这回藏着是按了「收起」。网页正在指的看 `state.tucked` 把指放下。 */
  let pressedAway = false;
  let toldHow = false;
  /** 鼠标停在外框的东西上：网页这时不自己让开。 */
  /** 收起来以后和它比：多出来的才是新的。 */
  let seenCounts: Counts | null = null;
  /** 上一回数到几件新的：多了才说一句。 */
  let heard = 0;
  let saying = false;
  let news: News = { replies: 0, tune: 0 };
  /** 批注、调整的清单在这份文件上各自到手过没有：第一次到手的数是起点，之后有增加才算新事。 */
  let arrived = { replies: false, tune: false };
  /** 上一回记下的数。到手过的那一样一时又没了（断线重连），照它算。 */
  let known: Counts = { replies: 0, tune: 0, fresh: false };
  let countsPath = file.get().path;
  /** 换文件那一刻手上的数还是上一份的，不拿来当这一份的起点。 */
  let staleCounts: Assistant | null = null;
  const blocks = new Map<BlockId, Block>();
  let shown: { id: BlockId; content: Block['content']; body: HTMLElement; unmount: () => void } | null = null;
  let floating: { x: number; y: number } | null = null;
  let nearNow: Near | null = null;
  let nearShown: { body: HTMLElement; unmount: () => void } | null = null;
  /** 一直开着的那张上次摆在哪一边。 */
  let nearSpot: string | undefined;
  let menu: { at: { x: number; y: number }; rows: () => Rows } | null = null;
  let side: { width: number; content: (host: HTMLElement) => () => void } | null = null;
  let sideShown: { content: (host: HTMLElement) => () => void; unmount: () => void } | null = null;
  /** 开着的那一层是从哪颗按钮出来的。 */
  let anchor: { button: HTMLElement; from: 'bar' | 'pop'; away?: boolean } | null = null;
  let folded: Record<string, string[]> = {};
  let undoUntil = 0;
  let layout: Layout = { wide: isWide(page.clientWidth), dock: 'none', covered: { top: 0, right: 0, bottom: 0, left: 0 } };
  let destroyed = false;
  let rendering = false;
  let dirty = false;
  const timers: Partial<Record<'swipe' | 'undo' | 'hint' | 'frame' | 'escape' | 'press' | 'news' | 'fold', number>> = {};

  const chromeState = watched<ChromeState>(() => ({
    layer: state.layer, block: state.block, popped: state.popped, reviewing: state.reviewing, away: touch && finger.hidden, tucked: touch ? pressedAway && finger.hidden : tucking.chosen,
  }));
  const layoutState = watched<Layout>(() => layout);

  // ---- 开合 ----
  function dropNear(): void {
    if (nearShown) {
      observer.unobserve(nearShown.body);
      nearShown.unmount();
    }
    nearShown = null;
    nearSpot = undefined;
    nearLast = null;
    near.textContent = '';
    near.classList.remove('cc-tall');
    near.style.maxHeight = '';
    near.style.removeProperty('--ca-near-room');
  }
  function dropHint(): void {
    win.clearTimeout(timers.hint);
    if (hint.hidden) return;
    hint.hidden = true;
    placeToasts();
  }
  /** `mine`：是编辑器自己撤的，不用回头告诉它。 */
  function apply(event: RuleEvent, mine = false): boolean {
    const before = state;
    state = step(state, event);
    if (state === before) return false;
    // 展开 ＋ 时底中那一句收掉，不浮在面板上；在 ＋ 里按了一样回的那句是后来的，照旧。
    if (onAdd(state.layer) && !onAdd(before.layer)) dropHint();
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
      if (item.goto && !(item.card && state.layer === 'near')) apply({ type: 'went', wide: layout.wide });
      item.run();
    },
    open(item: Opener, from: HTMLElement) {
      // 层里点出来的（`again`）：换成它那一层，还摆在原来那颗按钮上。
      const inside = layer.contains(from);
      const add = inside && state.layer === 'add';
      const open = items.isOpen(item, from);
      if (item.toggleOff || (open && !(item.press && item.on === false))) {
        apply({ type: 'drop-layer' });
        (item.toggleOff ?? item.dismiss)?.();
        return;
      }
      if (add) anchor = { button: plus, from: 'bar' };
      else if (!inside || !anchor) anchor = { button: from, from: pop.contains(from) ? 'pop' : 'bar', away: item.away };
      apply({ type: 'layer', layer: add ? { tool: item.id, add } : { tool: item.id } });
      item.press?.();
      render();
    },
    isOpen: (item, from) => typeof state.layer === 'object' && state.layer?.tool === item.id && anchor?.button === from,
  };

  // ---- 左上、右上 ----
  /** 小点：没在眼前的那一份里有要看的。 */
  function dot(): HTMLElement {
    const node = el(doc, 'i', 'cc-dot');
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', '有更新');
    return node;
  }
  const name = button(doc, 'cc-b cc-t cc-name');
  name.setAttribute('data-opens', 'name');
  // 名字太长时中间省略：开头和末尾几个字都留着，全名在点开的那层里。
  const nameText = el(doc, 'span', 'cc-text');
  const lead = el(doc, 'span', 'cc-lead');
  const tail = el(doc, 'span', 'cc-tail');
  nameText.append(lead, tail);
  const chevron = el(doc, 'span');
  face(chevron, 'chev', null);
  const nameDot = dot();
  name.append(nameText, nameDot, chevron.firstElementChild!);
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
  retry.textContent = '再试一次';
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
    nameDot.hidden = !facts.news;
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
    const old = blocks.get(id)!.old === true;
    if (review && !old) review.leave();
    if (!review || old) apply({ type: toggle ? 'toggle' : 'open', block: id });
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
  const helperDrawn = emptyDrawn();
  const popDrawn = emptyDrawn();
  const layerDrawn = emptyDrawn();
  const undoDrawn = emptyDrawn();
  const besideDrawn = emptyDrawn();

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

  /** 放不下的收进层里。回答收完还放不放得下。 */
  function fitInto(width: number, nodes: HTMLElement[], groups: Groups): boolean {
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
    return !fit.scroll;
  }

  /** 「请助手做」那颗：灰着的也点得着，点了说为什么。 */
  const askAct = (text: boolean): Act => act('ask', '请助手做', () => {
    const now = bottom?.ask;
    if (now?.why) chrome.hint(now.why);
    else now?.toggle();
  }, { icon: HELPER, text, on: bottom!.ask!.on });
  function greyAsk(node: HTMLElement): void {
    const why = bottom!.ask!.why || null;
    attr(node, 'aria-disabled', why && 'true');
    attr(node, 'aria-description', why);
    if (why) attr(node, 'title', why);
  }

  /** 没有选着字时底下是什么。 */
  const footMode = (): 'review' | 'pick' | 'phone' | 'bar' | 'plus' | 'none' => {
    if (review) return 'review';
    if (picking) return 'pick';
    if (phone && (touch || phone.both)) return 'phone';
    if (!bottom) return 'none';
    return touch ? 'plus' : 'bar';
  };
  /** 选中的那一条现在不出来：在加减，或有东西盖着。 */
  const covers = (): boolean => picking !== null || state.layer === 'near' || state.layer === 'menu' || onAdd(state.layer);
  /** 手指的设备上，系统正选着字：这一条放底下，不贴着字。 */
  const wordsNow = (): Selection | null => (touch && selection?.words && !covers() ? selection : null);
  const barMode = (): ReturnType<typeof footMode> | 'words' => {
    const foot = footMode();
    return wordsNow() && foot !== 'pick' && foot !== 'phone' ? 'words' : foot;
  };
  /** 底下给一条留着地方没有。选着字临时换上的那一条不另外要地方：正文一挪，手指下的字就跑了。 */
  const strips = (): boolean => { const foot = footMode(); return foot !== 'plus' && foot !== 'none'; };

  const sayActs = (s: Selection): Act[] => (s.say ? [act('say', '说一句', () => selection?.say?.()), ...(s.again ? [act('again', '再指一处', () => selection?.again?.())] : [])] : []);
  const panelActs = (s: Selection): Act[] => (s.panel ? [act('panel', '调整', () => selection?.panel?.(), { icon: 'tune' })] : []);
  /** 选中的那一条上有什么：贴着的、放在底下的是同一份。 */
  const selectionGroups = (s: Selection): Groups => [panelActs(s), ...s.tools, sayActs(s)].filter((group) => group.length > 0);
  /** 收尾的几颗，照 {@link endsOf} 分在哪一条。 */
  const endsNow = (): ReturnType<typeof endsOf> => endsOf({ done: phone?.done !== undefined, cancel: phone?.cancel !== undefined, beside: phone?.beside === 'ends' ? 'ends' : phone?.beside ? 'acts' : null, touch });
  const endActs = (ends: readonly ('cancel' | 'done')[]): Act[] => ends.map((one) => (one === 'done' ? act('done', '完成', () => phone?.done?.()) : act('cancel', '取消', () => phone?.cancel?.())));
  /** 底下那一条上现在有什么（看旧版本、加减的不在这里）。 */
  function barGroups(mode: ReturnType<typeof barMode>, named = true): Groups {
    if (mode === 'words') return selectionGroups(selection!);
    if (mode !== 'phone') return bottom!.ask ? [[askAct(named)], ...bottom!.groups] : bottom!.groups;
    const words = wordsNow();
    const lead = words && [...sayActs(words), ...panelActs(words)];
    return [...(lead?.length ? [lead] : []), ...(words?.tools ?? []), ...phone!.groups, endActs(endsNow().bar)].filter((group, i, all) => group.length > 0 || i < all.length - 1);
  }

  function reviewGroups(r: Review, label: string, small: boolean): Groups {
    return [
      [
        act('prev', '上一版', () => review?.prev?.(), { icon: { svg: '<path d="M14.5 6L8.5 12l6 6"/>' }, disabled: !r.prev }),
        act('version', label, () => {}, { still: true }),
        act('next', '下一版', () => review?.next?.(), { icon: { svg: '<path d="M9.5 6l6 6-6 6"/>' }, disabled: !r.next }),
      ],
      ...(r.compare ? [[act('compare', '和现在比', () => review?.compare?.toggle(), { on: r.compare.on, disabled: r.compare.disabled, ...(small ? { icon: COMPARE_ICON } : {}) })]] : []),
      // 先存完、再核对、再写，慢的时候要好几秒：这期间按钮得说自己在做，不然像点了没反应。
      [...(r.restore ? [act('restore', r.restoring ? '正在恢复…' : '回到这一版', () => review?.restore?.(), { disabled: r.restoring })] : []), act('leave', '看现在的', () => review?.leave())],
    ];
  }

  /**
   * 放不下时依次收：「和现在比」换成图标、去掉「改的」、只留时间、日期叠到几点上面、年份再单占一行，都不够才把字也收小。「回到这一版」「看现在的」要不用滑就看得到。
   * 窄的时候一开始就用图标。
   */
  function drawReview(available: number): void {
    const labels = reviewLabels(review!.label, review!.note);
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
    bar.classList.add('cc-tightest');
  }

  /** 点的时候再看一眼现在交来的是什么：数在变，那几颗跟着换。 */
  function pickGroups({ acts, go }: Picking, said: string): Groups {
    const live = (id: string): PickingAct | undefined => (picking ? [...picking.acts, picking.go].find((each) => each.id === id) : undefined);
    const one = ({ id, label, disabled, opens }: PickingAct): BarItem => (opens ? { kind: 'open', id, label, text: true, icon: opens.icon, rows: () => live(id)?.opens?.rows() ?? [] } : act(id, label, () => {
      const now = live(id);
      if (now && !now.disabled) now.run();
    }, { disabled }));
    return [[act('picked', said, () => {}, { still: true })], ...(acts.length ? [acts.map(one)] : []), [one(go)]];
  }

  /** 点起来的几颗要不用滑就看得到：放不下时先换短句，再收紧间距，还不下就把那句叠成两行。每次都从长句试起，地方够了就换回来。 */
  function drawPicking(available: number): void {
    const { said, short } = picking!;
    const steps: [string, boolean][] = [...(said === short ? [] : [[said, false] as [string, boolean]]), [short, false], [short, true], [short.replace('，', '，\n'), true]];
    for (const [words, tight] of steps) {
      const groups = pickGroups(picking!, words);
      const nodes = drawGroups(bar, barDrawn, groups);
      bar.classList.toggle('cc-tight', tight);
      nodes[0]!.classList.toggle('cc-two', words.includes('\n'));
      nodes.forEach((node, n) => node.classList.toggle('cc-solid', n === nodes.length - 1));
      fitInto(available, nodes, groups);
      if (bar.scrollWidth <= bar.clientWidth) return;
    }
  }

  function drawBottom(): void {
    const mode = barMode();
    const barShown = mode !== 'plus' && mode !== 'none';
    bar.hidden = !barShown;
    bar.classList.remove('cc-snug', 'cc-pin', 'cc-tightest');
    plus.hidden = mode !== 'plus';
    folded = {};
    if (barShown) {
      if (bar.dataset.mode !== mode) {
        clear(bar, barDrawn);
        bar.dataset.mode = mode;
      }
      // 末尾「收起」那一段的地方先留好：放不下时多收一样工具。
      const ends = !touch && mode === 'bar';
      if (ends && !bar.contains(tuckEnd)) bar.append(tuckEnd);
      const available = root.clientWidth - contentTaken().right - 16 - 14 - (ends ? tuckEnd.offsetWidth : 0);
      if (mode === 'review') drawReview(available);
      else if (mode === 'pick') drawPicking(available);
      else {
        bar.classList.remove('cc-tight');
        let groups: Groups = [];
        let nodes: HTMLElement[] = [];
        // 「请助手做」的字最后收：别的都收了还放不下，才只留图标。
        for (const named of mode === 'bar' && bottom!.ask ? [true, false] : [true]) {
          groups = barGroups(mode, named);
          if (!layout.wide) groups = groups.map((group) => group.map((item) => (item.kind === 'act' && item.short ? { ...item, text: false } : item)));
          nodes = drawGroups(bar, barDrawn, groups);
          if (mode === 'bar' && bottom!.ask) greyAsk(nodes[0]!);
          if (fitInto(available, nodes, groups)) break;
        }
        if (mode === 'words' || (mode === 'phone' && wordsNow())) bar.classList.toggle('cc-tight', bar.scrollWidth > bar.clientWidth);
        // 键盘上那一排多出几颗，最窄的手机放不下：撤销、重做先让开，字放下就回来，`完成` 一直看得到。
        if (mode === 'phone' && wordsNow() && bar.scrollWidth > bar.clientWidth) {
          groups.flat().forEach((item, n) => { if (item.id === 'undo' || item.id === 'redo') nodes[n]!.hidden = true; });
          for (const sep of bar.querySelectorAll<HTMLElement>('.cc-sep')) sep.hidden ||= groups[Number(sep.dataset.group)]!.every(({ id }) => id === 'undo' || id === 'redo');
        }
        // 蓝的那颗永远在最右：点好了，往下走。
        const done = mode === 'phone' && endsNow().bar.at(-1) === 'done';
        nodes.forEach((node, n) => node.classList.toggle('cc-solid', done && n === nodes.length - 1));
        // 退出的那颗要不用滑就看得到。
        if (mode === 'phone' && phone!.cancel && bar.scrollWidth > bar.clientWidth) {
          bar.classList.add('cc-snug');
          // 收窄了还放不下：照样横着滑，退出的那颗钉在右头。
          if (bar.scrollWidth > bar.clientWidth) bar.classList.add('cc-pin');
        }
      }
    } else if (bar.dataset.mode) clear(bar, barDrawn);
    // 重画一条会连末尾那一段一起清掉，放回最后；看旧版本、拿着笔那两条没有它。
    if (!touch && mode === 'bar') {
      if (bar.lastElementChild !== tuckEnd) bar.append(tuckEnd);
    } else if (mode !== 'plus') tuckEnd.remove();

    if (mode === 'plus') {
      const b = bottom!.phone;
      const opens = b === 'add' || b === 'more';
      const added = onAdd(state.layer);
      const item: Act = opens
        ? act('add', added ? '关闭' : b === 'add' ? '加东西' : '更多', () => {
          apply(onAdd(state.layer) ? { type: 'drop-layer' } : { type: 'layer', layer: 'add' });
        }, { icon: added ? { svg: '<path d="M6 6l12 12M18 6L6 18"/>' } : b === 'add' ? { svg: '<path d="M12 4.5v15M4.5 12h15"/>' } : 'more' })
        : b;
      drawRows(items, plus, plusDrawn, [[item]]);
      if (opens) {
        const node = plus.querySelector('button')!;
        node.setAttribute('data-opens', 'add');
        node.setAttribute('aria-expanded', String(added));
      }
      // ＋ 那一层开着时那颗自己就是收层的叉，不再并排摆一个「收起」。
      if (added) tuckEnd.remove();
      else if (plus.lastElementChild !== tuckEnd) plus.append(tuckEnd);
    } else if (plusDrawn.signature) clear(plus, plusDrawn);
  }

  /** iPhone 左下那颗：右下那颗在它就在。 */
  function drawHelper(): void {
    const there = touch && bottom?.ask !== undefined;
    helper.hidden = !there || plus.hidden;
    // 编辑器自己摆在内容左下的那一条（时间条）照它让开。
    attr(content, 'data-ca-ask', there ? '' : null);
    if (!there) return clear(helper, helperDrawn);
    drawRows(items, helper, helperDrawn, [[askAct(true)]]);
    greyAsk(helper.querySelector('button')!);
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
  /** 底边里有正拿着的工具（`tool` 的亮着）：收着时这一条也不走。iPhone 上单独一颗的只看它自己。 */
  const busy = (): boolean => {
    if (!bottom) return false;
    const items = touch && typeof bottom.phone === 'object' ? [bottom.phone] : bottom.groups.flat();
    return items.some((item) => item.kind !== 'choice' && item.tool === true && item.on === true);
  };
  const tuckNow = (): TuckView => tuckView(tucking, { urgent: urgent(), plain: barMode() === 'bar', busy: busy() });
  /** Mac 底边那一条现在让开了：停下面的一块落到最底下。 */
  const barGone = (): boolean => !touch && tuckNow().bar;
  /** 只给类名：在量任何尺寸之前做完，打开时才不会先露一下再滑走。 */
  function drawTucked(): void {
    if (touch) return;
    const view = tuckNow();
    tl.classList.toggle('cc-tucked', view.file);
    tr.classList.toggle('cc-tucked', view.assistant);
    bar.classList.toggle('cc-tucked', view.bar);
  }

  /** 末尾那一颗的字，Mac 的细条和收着时那一句。要在几块都画好以后。 */
  function drawTuck(): void {
    // 底下那一条收着时还在（拿着笔）：末尾那一颗反过来，给鼠标一条回来的路。
    const word = !touch && tucking.chosen ? '展开' : '收起';
    if (tuckButton.textContent !== word) tuckButton.textContent = word;
    if (touch) return;
    tuckButton.setAttribute('title', `${word} ${TUCK_KEYS}`);
    drawTucked();
    const view = tuckNow();
    const off = topTucked(tucking);
    const { path } = file.get();
    if (path !== countsPath) {
      countsPath = path;
      staleCounts = counts;
      arrived = { replies: false, tune: false };
      seenCounts = null;
      news = { replies: 0, tune: 0 };
    }
    if (counts && counts !== staleCounts) {
      const ready = { replies: counts.comments.ready !== false && blocks.has('comments'), tune: counts.tune !== null && counts.tune.ready !== false };
      // 没到手时交来的数不是真的：到手过就照上回的算，没到手过的随它去（起点在到手那一次定）。
      const gone = { replies: arrived.replies && !ready.replies, tune: arrived.tune && !ready.tune };
      const current: Counts = {
        replies: gone.replies ? known.replies : counts.comments.replies ?? counts.comments.count,
        tune: gone.tune ? known.tune : counts.tune?.count ?? 0,
        fresh: gone.tune ? known.fresh : counts.tune?.fresh === true,
      };
      seenCounts = baseline(seenCounts, current, off, arrived);
      arrived = { replies: arrived.replies || ready.replies, tune: arrived.tune || ready.tune };
      known = current;
      news = off ? newsOf(seenCounts, current) : { replies: 0, tune: 0 };
    }
    const total = news.replies + news.tune;
    if (total > heard) {
      saying = true;
      win.clearTimeout(timers.news);
      timers.news = win.setTimeout(() => { saying = false; render(); }, SAY_MS);
    }
    heard = total;
    if (!total) saying = false;
    const words = saying ? newsWords(news) : null;
    newsButton.hidden = words === null;
    newsText.textContent = words ?? '';
    // 底下那一条还在时，那一句摆在它上面。
    newsButton.classList.toggle('cc-over', !view.bar);
    strip.hidden = !view.strip || words !== null;
    stripDot.hidden = total === 0 && !file.get().news;
  }

  /** 左上给右边让位：名字中间省略，不叠上。右上让开了的时候，出来的那一句用得上整个宽。 */
  function fitName(): void {
    if (tr.hidden) {
      tl.style.maxWidth = '';
      return;
    }
    const end = !touch && tuckNow().assistant ? view().width - contentTaken().right : tr.offsetLeft;
    tl.style.maxWidth = `${Math.max(0, end - tl.offsetLeft - EDGE)}px`;
  }

  /** 收起、放出、让开。`keys`：是在那颗按钮上用键盘按的，焦点跟过去。 */
  function fold(event: TuckEvent, keys = false): void {
    if (touch) return;
    const next = tuckStep(tucking, event);
    if (next === tucking) return;
    const [chosen, was] = [tucking.chosen, topTucked(tucking)];
    tucking = next;
    if (next.chosen !== chosen) options.tucked?.set(next.chosen);
    // 从左上、底边点开的层跟着收；调整、全部批注那两块不动。
    if (topTucked(next) && !was) {
      spelled = false;
      if (state.layer === 'name' || anchor?.from === 'bar') apply({ type: 'drop-layer' });
    }
    render();
    if (keys) (strip.hidden ? tuckButton : strip).focus();
  }

  /** iPhone 按「收起」：和划一下是同一个藏着的状态，点空处一起出来。这台设备头一次按，说一句怎么回来。 */
  function hide(): void {
    pressedAway = true;
    if (state.layer !== null) apply({ type: 'drop-layer' });
    feed({ type: 'swiped', t: now() });
    render();
    if (options.tucked?.hint?.() ?? !toldHow) chrome.hint('点空白处就回来');
    toldHow = true;
  }

  /** 收着时那一句、带蓝点的细条点下去：整套回来，到新来的那一样跟前；说的是总数时开整列。 */
  function seeNews(keys: boolean): void {
    const id: BlockId = news.replies ? 'comments' : 'tune';
    // 只回了一句：打开那一条，和点它的标记一样。
    const latest = news.replies === 1 && !news.tune ? counts?.comments.latest : undefined;
    fold({ type: 'restore' }, keys);
    if (latest) {
      // 旧版本上不画标记：和开一块一样，先回到现在。
      review?.leave();
      if (latest()) return;
    }
    openBlock(id);
    const fresh = blocks.get(id)?.tabs?.find((tab) => tab.fresh);
    if (fresh) blocks.get(id)?.pick?.(fresh.id);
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

  let leaving = false;
  /** 「调整」弹到页面外面去；还没有回音的时候再点不算。 */
  async function leave(out: () => Promise<boolean>): Promise<void> {
    if (leaving) return;
    leaving = true;
    const went = await out().catch(() => false);
    leaving = false;
    if (destroyed || state.block !== 'tune') return;
    if (went) apply({ type: 'toggle', block: 'tune' });
    else if (layout.wide) apply({ type: 'pop', popped: true, wide: true });
    else chrome.hint('没弹出去，再试一次');
  }

  function drawHead(id: BlockId, data: Block): void {
    const tabs = data.tabs ?? [];
    const canPop = id === 'tune' && (layout.wide || popOut !== undefined);
    // 停回去会停到哪：页面窄到内容留不出 `tuneKeeps` 时是下面。
    const home = canPop && state.popped && dockFor(false) === 'bottom' ? '停回下面' : '停回右边';
    const signature = JSON.stringify([id, tabs.map((t) => [t.id, t.label, t.done, t.fresh]), data.current, canPop, state.popped, layout.wide, home]);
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
      const label = state.popped ? home : touch && popOut ? '浮在画面上' : '弹成小窗';
      face(node, state.popped ? 'dock' : 'float', null);
      attr(node, 'aria-label', label);
      attr(node, 'title', label);
      attr(node, 'data-id', 'pop');
      node.addEventListener('click', () => (popOut && !state.popped ? void leave(popOut) : apply({ type: 'pop', popped: !state.popped, wide: layout.wide })));
      blockHead.append(node);
    }
    const shut = button(doc, 'cc-b');
    face(shut, 'close', null);
    attr(shut, 'aria-label', '关闭');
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
    const barBelow = strips() && !barGone();
    block.style.bottom = dock === 'bottom' ? `calc(${barBelow ? BAR_STRIP : 0}px + env(safe-area-inset-bottom, 0px))` : '';
    block.style.maxHeight = dock === 'bottom' ? `${blockCap(id, root.clientHeight, options.share)}px` : '';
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
    // 内容一个像素都不挪：给底边那条留的高不看它收没收；收着时只有停下面的一块和细条那些跟着落下去。
    const taken = yieldOf({ dock, blockHeight: dock === 'bottom' ? block.offsetHeight : 0, bar: strips(), side: side?.width ?? 0 });
    const inset = safe();
    const width = taken.right ? `calc(100% - ${taken.right}px)` : '';
    const height = taken.bottom ? `calc(100% - var(--ca-header-height, 0px) - ${taken.bottom + (dock === 'bottom' ? inset.bottom : 0)}px)` : '';
    for (const [axis, value] of [['width', width], ['height', height]] as const) {
      if (value !== wrote[axis]) content.style[axis] = wrote[axis] = value;
    }
    root.style.setProperty('--cc-right', `${taken.right}px`);
    root.style.setProperty('--cc-side', `${side?.width ?? 0}px`);
    // 底下停着块时，底中那一句让到块上面：照块现在停的高算。
    root.style.setProperty('--cc-under', `${dock === 'bottom' ? block.offsetHeight + (!strips() || barGone() ? 0 : BAR_STRIP) : 0}px`);
    const base = coveredOf({ dock, bar: strips(), plus: barMode() === 'plus' || barMode() === 'words', touch });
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
  /** 一直开着的那张卡片摆着：闪一下的几句都让着它。 */
  const stays = (): boolean => !near.hidden && nearNow?.stays === true;
  /** 这一句挪到 `over` 上面。 */
  const above = (node: HTMLElement, over: HTMLElement, gap: number): void => { node.style.bottom = `${Math.round(view().height - rectOf(over).y + gap)}px`; };
  /** 浮着的 `over`（贴身条、展开的 ＋）落到它那儿没有。 */
  function under(node: HTMLElement, over: HTMLElement): boolean {
    if (over.hidden) return false;
    const [a, b] = [rectOf(node), rectOf(over)];
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }
  /** Coda Artifacts: 编辑器在底边条上面自己摆着的那一条，上沿离窗口底边多少（{@link Chrome.raise}）。 */
  let raised = 0;
  /** `node` 的下沿低过那一条的上沿，就让到它上面。 */
  const clearRaised = (node: HTMLElement): void => {
    const box = rectOf(node);
    if (raised && view().height - (box.y + box.h) < raised + 8) node.style.bottom = `${Math.round(raised + 8)}px`;
  };
  /** 常驻那一句和底中那一句：常驻的贴着底边，一闪的叠在它上面；贴身条落到谁那儿，谁挪到条上面。在展开的 ＋、底边开出来的一层里按了一样，回的那句也不被它盖着。 */
  function placeHint(): void {
    noticeBox.style.bottom = '';
    hint.style.bottom = '';
    if (!noticeBox.hidden) {
      // 打字时底下那一排让到键盘上面，它跟着。
      const lift = overKeys() ? keyboardHeight() : 0;
      if (lift) noticeBox.style.bottom = `${lift + BAR_HEIGHT_TOUCH + 14}px`;
      clearRaised(noticeBox);
      if (under(noticeBox, pop)) above(noticeBox, pop, 8);
      if (under(noticeBox, beside)) above(noticeBox, beside, 8);
      if (stays() && under(noticeBox, near)) above(noticeBox, near, 8);
      if (barMode() === 'words' && under(noticeBox, bar)) above(noticeBox, bar, 8);
    }
    if (hint.hidden) return;
    clearRaised(hint);
    if (!noticeBox.hidden) above(hint, noticeBox, 6);
    if (barMode() === 'words' && under(hint, bar)) above(hint, bar, 8);
    if (under(hint, pop)) above(hint, pop, 8);
    if (under(hint, beside)) above(hint, beside, 8);
    if (stays() && under(hint, near)) above(hint, near, 8);
    if ((onAdd(state.layer) || (typeof state.layer === 'object' && anchor?.from === 'bar')) && under(hint, layer)) above(hint, layer, 8);
  }

  function placeToasts(): void {
    const barBelow = strips() && !barGone();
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
    const floating = [noticeBox, hint, pop, beside, ...(barMode() === 'words' ? [bar] : []), ...(stays() && !touch ? [near] : [])].filter((one) => !one.hidden).map(rectOf);
    const foot = toastClear(at.foot, floating, view().height, topStrip());
    doc.documentElement.style.setProperty('--ca-toast-right', `${at.right}px`);
    doc.documentElement.style.setProperty('--ca-toast-foot', `${foot}px`);
  }

  // ---- 层 ----
  /** 收进一颗按钮的层里，或铺进 ＋ 里：摆不成按钮的开层按钮照它的 `press`、`unroll` 办。 */
  function unfold(item: BarItem): { acts: (Act | Opener)[]; rows: Rows } {
    if (item.kind === 'act') return { acts: [item], rows: [] };
    if (item.kind === 'choice') return { acts: [], rows: [[item]] };
    if (item.unroll) return { acts: [], rows: item.rows() };
    if (item.again) return { acts: [item], rows: [] };
    if (!item.press) return { acts: [], rows: [] };
    const icon = typeof item.icon === 'object' && 'swatch' in item.icon ? undefined : item.icon;
    return { acts: [act(item.id, item.label, () => item.press?.(), { icon, on: item.on, goto: true })], rows: [] };
  }
  function flatten(list: readonly BarItem[]): Drawable[][] {
    const acts: Drawable[] = [];
    const rows: Drawable[][] = [];
    for (const item of list) {
      const out = unfold(item);
      acts.push(...out.acts);
      rows.push(...out.rows);
    }
    return acts.length ? [acts, ...rows] : rows;
  }

  function toolRows(id: string): Drawable[][] | null {
    const mode = barMode();
    const groups = anchor?.from === 'pop' ? selection?.tools : mode === 'pick' ? pickGroups(picking!, picking!.said) : mode === 'words' || mode === 'phone' ? barGroups(mode) : bottom?.groups;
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
    const parts: HTMLElement[] = [];
    for (const one of facts.pointed ?? []) {
      const go = button(doc, 'cc-b cc-t cc-lead');
      go.setAttribute('data-goto', '');
      go.setAttribute('data-id', 'pointed');
      go.setAttribute('data-path', one.path);
      attr(go, 'title', one.path);
      go.append(dot(), el(doc, 'span', 'cc-text', `助手在「${one.name}」指着：${one.say}`));
      go.addEventListener('click', () => {
        apply({ type: 'went', wide: layout.wide });
        file.get().open(one.path, one.id);
      });
      parts.push(go);
    }
    if (facts.opened?.length) {
      parts.push(el(doc, 'h5', 'cc-section', '开着的几份'));
      for (const one of facts.opened) {
        const row = el(doc, 'div', 'cc-opened');
        const go = button(doc, 'cc-b cc-t cc-recent');
        go.setAttribute('data-goto', '');
        go.setAttribute('data-id', 'opened');
        go.setAttribute('data-path', one.path);
        attr(go, 'title', one.path);
        attr(go, 'aria-current', one.here ? 'true' : null);
        go.append(iconElement(doc, { svg: `<path d="${one.icon}"/>` }), el(doc, 'span', 'cc-text', one.name));
        if (one.dot) go.append(dot());
        if (one.here) go.append(iconElement(doc, 'check'));
        go.addEventListener('click', () => {
          apply({ type: 'went', wide: layout.wide });
          if (!one.here) file.get().open(one.path, one.id);
        });
        const off = button(doc, 'cc-b cc-off');
        off.setAttribute('data-id', 'off');
        off.setAttribute('data-path', one.path);
        attr(off, 'title', '从名单里去掉');
        attr(off, 'aria-label', `从名单里去掉「${one.name}」`);
        face(off, 'close', null);
        off.addEventListener('click', () => file.get().off?.(one.id));
        row.append(go, off);
        parts.push(row);
      }
    }
    parts.push(head);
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
    if (facts.carry) {
      const row = el(doc, 'div', 'cc-row cc-carry');
      row.append(el(doc, 'span', 'cc-say', facts.carry.text));
      if (facts.carry.go) {
        const node = button(doc, 'cc-b cc-t');
        node.textContent = '接过来';
        node.setAttribute('data-id', 'carry');
        node.disabled = facts.carry.busy === true;
        node.addEventListener('click', () => file.get().carry?.go?.());
        row.append(node);
      }
      parts.push(row);
    }
    if (facts.kept) {
      const row = el(doc, 'div', 'cc-row cc-one cc-forget');
      const node = button(doc, 'cc-b cc-t');
      node.textContent = '清掉网页记住的东西';
      node.setAttribute('data-id', 'forget');
      node.disabled = facts.kept.busy === true;
      node.addEventListener('click', () => {
        apply({ type: 'went', wide: layout.wide }); // 看网页重来的样子，和顶上那句带「撤销」的
        file.get().kept?.go();
      });
      row.append(node);
      parts.push(row);
    }
    if (facts.recent.length) {
      parts.push(el(doc, 'h5', 'cc-section', '最近改过的'));
      for (const one of facts.recent.slice(0, 3)) {
        const node = button(doc, 'cc-b cc-t cc-recent');
        node.setAttribute('data-goto', '');
        node.setAttribute('data-path', one.path);
        attr(node, 'title', one.path);
        const folder = one.path.split('/').slice(0, -1).join('/');
        const kind = iconElement(doc, one.icon === undefined ? 'file' : { svg: '<path/>' });
        if (one.icon !== undefined) kind.firstElementChild!.setAttribute('d', one.icon);
        node.append(kind, el(doc, 'span', 'cc-text', one.name), el(doc, 'small', undefined, folder));
        node.addEventListener('click', () => {
          apply({ type: 'went', wide: layout.wide });
          file.get().open(one.path, one.id);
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
    let rows: Drawable[][] | null = null;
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
    const rect = !s || covers() || wordsNow() ? null : s.rect();
    if (!s || !rect) {
      pop.hidden = true;
      popLie = undefined;
      return;
    }
    const groups = selectionGroups(s);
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

  /** 自己定高度的那张：最多能多高，告诉里面。 */
  function nearRoom(most: number): void {
    if (nearNow?.tall === undefined) return;
    near.classList.add('cc-tall');
    near.style.maxHeight = `${Math.floor(most)}px`;
    near.style.setProperty('--ca-near-room', `${Math.floor(most - (touch ? safe().bottom : 0))}px`);
  }

  /** 贴着的那张上次摆在哪，那时它说的东西在哪。 */
  let nearLast: { at: { x: number; y: number }; target: Rect } | null = null;

  function placeFloating(): void {
    if (nearNow && state.layer === 'near') {
      near.hidden = false;
      if (!touch) {
        const target = nearNow.anchor();
        const area = open();
        nearRoom(Math.min(nearNow.tall ?? Infinity, area.h));
        const size = { width: near.offsetWidth, height: near.offsetHeight };
        if (nearNow.stays) {
          const at = placeStay(target, size, area, nearNow.avoid?.() ?? [], 8, nearSpot);
          if (size.height > DRAWN) nearSpot = at.spot;
          near.style.visibility = '';
          move(near, at.x, at.y);
        } else {
          const held = nearNow.holds?.() ? nearLast : null;
          const at = target && held
            ? { x: held.at.x + target.x - held.target.x, y: Math.max(area.y, Math.min(held.at.y + target.y - held.target.y, area.y + area.h - size.height)) }
            : target ? placeCard(target, size, rectOf(content), area, 8) : { x: area.x + area.w - size.width, y: area.y };
          nearLast = target && at ? { at: { x: at.x, y: at.y }, target } : null;
          near.style.visibility = at ? '' : 'hidden';
          if (at) move(near, at.x, at.y);
        }
      } else nearRoom(Math.min(nearNow.stays ? stayCap(view().height) : view().height * 0.6, view().height - keyboardHeight() - TOP_CLEAR));
    } else near.hidden = true;

    if (!layer.hidden) {
      // 放开了量高矮，滚到的地方会归零：量完放回去。
      const scrolled = layer.scrollTop;
      layer.style.maxHeight = '';
      const size = { width: layer.offsetWidth, height: layer.offsetHeight };
      let at: { x: number; y: number; maxHeight: number };
      if (state.layer === 'menu' && menu) at = placeAt(menu.at, size, view(), topStrip());
      else if (state.layer === 'name') {
        const host = rectOf(tl);
        at = { ...placeLayer({ from: host, host, size, view: view(), top: topStrip() }), x: host.x };
      } else if (onAdd(state.layer)) {
        const host = rectOf(plus.hidden ? bar : plus);
        at = placeLayer({ from: host, host, size, view: view(), top: topStrip() });
        at.x = Math.max(EDGE, host.x + host.w - size.width);
      } else {
        // 按钮被重画掉了就按它那一条摆。
        const hostNode = anchor?.from === 'pop' ? pop : bar;
        const from = anchor?.button.isConnected && !anchor.button.hidden ? anchor.button : hostNode;
        const away = anchor?.from === 'pop' && anchor.away ? selection?.rect() ?? undefined : undefined;
        at = placeLayer({ from: rectOf(from), host: rectOf(hostNode), size, view: view(), top: topStrip(), away, area: away && open() });
      }
      // 打字时：整层留在键盘上面。
      const covered = keyboardHeight();
      if (covered) {
        const floor = view().height - covered - 6;
        const height = Math.min(size.height, at.maxHeight);
        if (at.y + height > floor) {
          const y = Math.max(topStrip(), floor - height);
          at = { x: at.x, y, maxHeight: floor - y };
        }
      }
      layer.style.maxHeight = `${Math.round(at.maxHeight)}px`;
      if (layer.scrollTop !== scrolled) layer.scrollTop = scrolled;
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
    const stays = phone?.back;
    const pair = stays ?? ['undo', 'redo'].map((id) => all.find((i): i is BarItem & Act => i.kind === 'act' && i.id === id && !i.disabled)).filter((i) => i !== undefined);
    const wanted = stays ? state.layer === null : now() < undoUntil && pair.length > 0 && !phone && !wordsNow() && !onAdd(state.layer);
    // 左下有「请助手做」的：排在它右边，它让开时一起让开。
    const next = !stays && bottom?.ask !== undefined;
    const visible = touch && wanted && !review && !picking && layout.dock !== 'bottom' && !(next && helper.hidden);
    undo.hidden = !visible;
    if (!visible) return;
    undo.classList.toggle('cc-next', next);
    undo.style.left = '';
    if (next) {
      undo.style.bottom = '';
      const at = besideAsk({ from: helper.offsetLeft + helper.offsetWidth, to: plus.offsetLeft, each: HOT, count: pair.length, gap: EDGE });
      drawRows(items, undo, undoDrawn, [pair.slice(0, at.count).map((a) => ({ ...a, text: false }))]);
      undo.style.left = `${Math.round(at.left)}px`;
      return;
    }
    const alone = phone?.beside === undefined;
    drawRows(items, undo, undoDrawn, [pair.map((a) => ({ ...a, text: alone }))]);
    // 有那一排的时候和右边那条中线对齐：一条 32 高，一条 44 高。
    undo.style.bottom = `calc(max(16px, env(safe-area-inset-bottom, 0px)) + ${stays ? bar.offsetHeight + (alone ? 8 : BESIDE_GAP + (HOT - undo.offsetHeight) / 2) : 6}px)`;
  }
  /** iPhone：上面那一排靠右的一条。先画它，撤销那两颗再照它对齐；现在一颗都没有的不画，那两颗照旧待在那一排。 */
  function drawBeside(): void {
    const ends = endsNow().beside;
    const groups: Groups = ends === null ? [] : ends === 'acts' ? (phone!.beside as readonly (readonly Act[])[]).filter((group) => group.length > 0).map((group) => [...group]) : [endActs(ends)];
    const visible = groups.length > 0 && barMode() === 'phone' && state.layer === null && layout.dock !== 'bottom';
    beside.hidden = !visible;
    if (!visible) return;
    const nodes = drawGroups(beside, besideDrawn, groups);
    nodes.forEach((node, n) => node.classList.toggle('cc-solid', ends !== 'acts' && ends!.at(-1) === 'done' && n === nodes.length - 1));
    beside.style.bottom = `calc(max(16px, env(safe-area-inset-bottom, 0px)) + ${bar.offsetHeight + BESIDE_GAP}px)`;
    beside.classList.remove('cc-snug');
    if (beside.offsetLeft < (phone!.back ? 16 + 2 * HOT : 0) + EDGE) beside.classList.add('cc-snug');
  }

  /** 键盘盖住了页面底下多高（没弹出是 0）。 */
  function keyboardHeight(): number {
    const vv = win.visualViewport;
    const covered = touch && vv ? Math.max(0, win.innerHeight - vv.height - vv.offsetTop) : 0;
    return covered > 80 ? Math.round(covered) : 0;
  }

  /** 底下现在这一条，键盘弹出来时让到它上面。 */
  const overKeys = (): boolean => ['phone', 'pick', 'words'].includes(barMode());

  /** 弹出键盘时，贴着键盘的那一排和从底下升起的框让到键盘上面。 */
  function keyboard(): void {
    const covered = keyboardHeight();
    const lift = covered ? `${covered}px` : '';
    near.style.bottom = touch ? lift : '';
    // 从底下升起的那一块里正打着字：整块让到键盘上面，矮的屏幕上收矮，头还在屏幕里。键盘下去那一下，画块的时候放回原处。
    if (lift && layout.dock === 'bottom' && block.matches(':focus-within')) {
      block.style.bottom = lift;
      block.style.maxHeight = `${Math.min(parseFloat(block.style.maxHeight), view().height - covered - safe().top - 8)}px`;
      let typing = doc.activeElement;
      while (typing?.shadowRoot?.activeElement) typing = typing.shadowRoot.activeElement;
      typing?.scrollIntoView({ block: 'nearest' });
    }
    // 停在底下的那一块没给它留地方：摆在那一块上面。
    const over = barMode() === 'words' && layout.dock === 'bottom' && !strips();
    bar.style.bottom = lift && overKeys() ? `calc(${lift} + 6px)` : over ? `${block.offsetHeight + safe().bottom + 8}px` : '';
  }

  /** 横着能滑的那一条：哪一头后面还有，哪一头渐隐。 */
  function fades(node: HTMLElement): void {
    node.classList.toggle('cc-more-l', node.scrollLeft > 1);
    node.classList.toggle('cc-more-r', node.scrollLeft + node.clientWidth < node.scrollWidth - 1);
  }

  /** 上次画的时候：打开的是哪个文件、底下有没有正用着的工具。 */
  let [drawnPath, drawnUsing] = [file.get().path, false];
  function draw(): void {
    layout = { ...layout, wide: isWide(page.clientWidth) };
    // 换了文件、放下了工具（点了「完成」）：四个角一起回来。
    const using = phone !== null || picking !== null || busy();
    const path = file.get().path;
    // 按「收起」引起的放下不算：人要的就是藏着。
    if (touch && ((drawnUsing && !using && !pressedAway) || path !== drawnPath)) {
      finger = swipe(finger, { type: 'tapped', t: now() });
      pressedAway = false;
    }
    [drawnPath, drawnUsing] = [path, using];
    // 正用着工具的那一颗是出口，不跟着藏。
    for (const one of [plus, helper]) one.classList.toggle('cc-stay', busy());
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
    drawHelper();
    drawTuck();
    fitName();
    drawLayer();
    placeSelection();
    placeFloating();
    drawBeside();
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
  function feed(event: SwipeEvent): void {
    if (!touch) return;
    const before = finger.hidden;
    finger = swipe(finger, event);
    win.clearTimeout(timers.swipe);
    if (finger.back !== null) timers.swipe = win.setTimeout(() => feed({ type: 'tick', t: now() }), Math.max(0, finger.back - now()) + 1);
    if (before === finger.hidden) return;
    if (!finger.hidden) pressedAway = false;
    root.classList.toggle('cc-away', finger.hidden);
    chromeState.emit();
  }

  function releaseHold(): void {
    if (finger.held) feed({ type: 'hold', held: false, t: now() });
  }

  const off: (() => void)[] = [];
  const listen = (target: EventTarget, type: string, listener: (event: never) => void, opts?: AddEventListenerOptions | boolean): void => {
    target.addEventListener(type, listener as EventListener, opts);
    off.push(() => target.removeEventListener(type, listener as EventListener, opts));
  };

  let tap: { id: number; t: number; ok: boolean } | null = null;
  let scrolledAt = -Infinity;
  /** 正文那一个滚动框，里面横着滚的代码块之类不算。 */
  const mainScroller = (target: EventTarget | null): target is HTMLElement => target instanceof win.HTMLElement && target.clientHeight >= content.clientHeight * 0.6;
  if (touch) {
    const passive = { capture: true, passive: true };
    const each = (event: TouchEvent, fn: (t: Touch) => void): void => { for (const t of Array.from(event.changedTouches)) fn(t); };
    listen(content, 'touchstart', (event: TouchEvent) => {
      each(event, (t) => feed({ type: 'down', id: String(t.identifier), x: t.clientX, y: t.clientY, t: now() }));
      // 画布上点到的是不是空处只有编辑器知道（它叫 `motion.tapped()`）；这里只认滚动的文档。
      if (surface !== 'scroll') return;
      const t = event.changedTouches[0]!;
      const target = event.composedPath()[0];
      // 能编辑的字上点一下是放光标；按钮、链接和标了 data-ca-own 的东西有自己的用处。这些都不是空处。
      const interactive = target instanceof win.Element && ((target instanceof win.HTMLElement && target.isContentEditable) || (target.closest(INTERACTIVE) !== null && target.closest(INTERACTIVE) !== content));
      // 惯性滚着的时候按一下是刹车，不算点。
      tap = event.touches.length === 1 ? { id: t.identifier, t: now(), ok: !interactive && now() - scrolledAt > 150 } : null;
    }, passive);
    listen(content, 'touchmove', (event: TouchEvent) => {
      each(event, (t) => feed({ type: 'move', id: String(t.identifier), x: t.clientX, y: t.clientY, t: now() }));
    }, passive);
    const lift = (cancelled: boolean) => (event: TouchEvent): void => {
      // 是划还是点由滑动隐藏那一处定：这里只说除了位移以外够不够得上点。
      each(event, (t) => feed({
        type: 'up', id: String(t.identifier), x: t.clientX, y: t.clientY, t: now(),
        tap: !cancelled && tap?.id === t.identifier && tap.ok && now() - tap.t < 500 && (win.getSelection()?.isCollapsed ?? true),
      }));
      tap = null;
    };
    listen(content, 'touchend', lift(false), passive);
    listen(content, 'touchcancel', lift(true), passive);
    if (surface === 'scroll') listen(content, 'scroll', (event: Event) => { if (mainScroller(event.target)) scrolledAt = now(); }, passive);
    // 拖滑杆时左上、右上也让开。
    const slider = (event: Event): boolean => event.composedPath()[0] instanceof win.Element && (event.composedPath()[0] as Element).closest('input[type="range"], [role="slider"]') !== null;
    listen(block, 'touchstart', (event: TouchEvent) => {
      if (!slider(event)) return;
      feed({ type: 'hold', held: true, t: now() });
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

  if (touch) listen(tuckButton, 'click', () => hide());
  else {
    // 键盘按的没有点击次数。
    listen(tuckButton, 'click', (event: MouseEvent) => fold({ type: tucking.chosen ? 'restore' : 'collapse' }, event.detail === 0));
    // 带着蓝点（还有没看的新东西）的细条和那一句是一回事；没有点的只展开。
    listen(strip, 'click', (event: MouseEvent) => {
      if (news.replies || news.tune) seeNews(event.detail === 0);
      else fold({ type: 'restore' }, event.detail === 0);
    });
    listen(newsButton, 'click', (event: MouseEvent) => seeNews(event.detail === 0));
    // 在捕获时听：批注卡片的事件盾拦着按键往上传。等这一下传完，没人用掉才收、放。
    listen(win, 'keydown', (event: KeyboardEvent) => {
      if (event.repeat || isComposingKey(event) || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key !== '\\') return;
      timers.fold = win.setTimeout(() => { if (!event.defaultPrevented) fold({ type: 'toggle' }); });
    }, true);
  }

  for (const node of [bar, pop]) listen(node, 'scroll', () => fades(node), { passive: true });

  // ---- 点旁边、Esc、不抢焦点 ----
  /** 刚才那一下按在哪。 */
  let pressedOn: EventTarget[] = [];
  const pressed = (path: EventTarget[]): void => {
    pressedOn = path;
    win.clearTimeout(timers.press);
    pressing = path.includes(layer);
    if (spelled && !path.includes(problemText) && !path.includes(whole)) {
      spelled = false;
      drawName();
    }
    if (state.layer === null) return;
    const inside = path.includes(layer) || path.includes(near) || (anchor !== null && path.includes(anchor.button))
      || (state.layer === 'name' && path.includes(name)) || (state.layer === 'add' && path.includes(plus))
      || path.some((n) => n instanceof win.Element && (n.hasAttribute('data-ca-keep') || (state.layer === 'near' && n.hasAttribute('data-ca-card'))));
    if (inside || (state.layer === 'near' && nearNow?.stays)) return;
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
  listen(root, 'click', sameAgain(root), true);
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
  // 字体到了、字数变了，条的宽不经过重画也会变：只重新居中。
  listen(win, 'resize', later);
  if (win.visualViewport) {
    listen(win.visualViewport, 'resize', later);
    listen(win.visualViewport, 'scroll', later);
  }
  off.push(file.subscribe(() => render()));
  // 加减那一条刚换上来：连点两下的第二下正好落在它的钮上，不算。键盘按的照算。
  listen(bar, 'click', (event: MouseEvent) => {
    if (!picking || event.detail === 0 || now() - pickingFrom > SETTLE_MS) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  // 层里办完一件事还开着的：再问一次 `rows()` 照新的画（选中的颜色不停在旧的）。那颗按钮自己的处理先跑。
  listen(layer, 'click', () => render());
  listen(layer, 'change', () => render());
  listen(layer, 'keydown', (event: KeyboardEvent) => { if (!isComposingKey(event) && event.key === 'Enter') render(); });

  const chrome: Chrome = {
    bottom(next) { bottom = next; render(); },
    phoneMode(next) { phone = next; render(); },
    picking(next) {
      if (next && !picking) {
        pickingFrom = now();
        // 前一句还挂着的、盖着内容的那一层，当场让开。
        dropHint();
        if (state.layer !== null && state.layer !== 'near') apply({ type: 'drop-layer' });
      }
      picking = next;
      render();
    },
    review(next) {
      review = next;
      tucking = tuckStep(tucking, { type: 'old', on: next !== null });
      const keep = state.block !== null && blocks.get(state.block)?.old ? state.block : undefined;
      if (!apply({ type: 'review', on: next !== null, ...(keep ? { keep } : {}) })) render();
    },
    selection(next) {
      selection = next;
      popLie = undefined;
      if (!next && anchor?.from === 'pop') apply({ type: 'drop-layer' });
      render();
    },
    selectionAside(on) { pop.classList.toggle('cc-aside', on); },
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
    raise(top) {
      const next = Math.max(0, Math.round(top));
      if (next === raised) return;
      raised = next;
      placeHint();
    },
    hint(text, run) {
      const node = button(doc, 'cc-b cc-t');
      node.textContent = text;
      const show = (on: boolean): void => { hint.hidden = !on; placeHint(); placeToasts(); };
      if (run) node.addEventListener('click', () => { show(false); run(); });
      hint.replaceChildren(node);
      hint.style.pointerEvents = run ? '' : 'none'; // 没带动作的只是一句话：手穿过去，底下照样点得着、拖得动
      show(text !== '');
      win.clearTimeout(timers.hint);
      timers.hint = win.setTimeout(() => { show(false); }, HINT_MS);
    },
    toggleTucked() { fold({ type: 'toggle' }); },
    motion: {
      swiped() { feed({ type: 'swiped', t: now() }); },
      aside(on) { fold({ type: 'aside', on }); },
      tapped() { feed({ type: 'tapped', t: now() }); },
      hold(held) { feed({ type: 'hold', held, t: now() }); },
      grab(on) { root.classList.toggle('cc-grab', on); },
    },
    state: chromeState,
    layout: layoutState,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const undoListen of off) undoListen();
      observer.disconnect();
      win.clearTimeout(timers.swipe);
      win.clearTimeout(timers.undo);
      win.clearTimeout(timers.hint);
      win.clearTimeout(timers.escape);
      win.clearTimeout(timers.press);
      win.clearTimeout(timers.fold);
      win.clearTimeout(timers.news);
      if (timers.frame !== undefined) win.cancelAnimationFrame(timers.frame);
      nearNow = null;
      dropNear();
      shown?.unmount();
      sideShown?.unmount();
      for (const drawn of [barDrawn, plusDrawn, helperDrawn, popDrawn, layerDrawn, undoDrawn, besideDrawn, noticeDrawn]) dropItems(drawn);
      if (wrote.width) content.style.width = '';
      if (wrote.height) content.style.height = '';
      for (const edge of ['top', 'right', 'bottom', 'left']) content.style.removeProperty(`--ca-covered-${edge}`);
      content.removeAttribute('data-ca-ask');
      for (const name of ['--ca-toast-right', '--ca-toast-foot']) doc.documentElement.style.removeProperty(name);
      root.remove();
    },
  };
  render();
  return chrome;
};
