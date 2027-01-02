// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一份打开着的文档：正文、预览、批注、旧版本接在一起。各部分只经这里互相知道；正文不经 React，叠在上面的批注是 React 画的。
 * 底边和选中条在外框里，它们要读的、要做的从这里的 `desk` 走。
 */
import { ensureSyntaxTree } from '@codemirror/language';
import { Compartment } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { LINK_PLACE_MISSING_MESSAGE, agentReplies, followHref, latestReplied, linkFolder, showMarksForComments, writeClipboardText } from '@openartifactsai/editor-kit';
import { createShelf, createStrips, type Shelf, type Strips } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { selectedIn, watchWords, type Words } from '@openartifactsai/editor-kit/chrome/words';
import { hostPicking } from '@openartifactsai/editor-kit/react';
import type { FrameHost } from '@openartifactsai/editor-kit/frame';
import type { AgentCapability, CommentsCapability, CommentThread, FocusCapability, HistoryCapability, LinksCapability, ProposalsCapability, TextBinding, TextCapability, TextRange } from '@openartifactsai/runtime';
import { TooltipProvider, Toaster, isComposingKey, toast } from '@openartifactsai/ui';
import { StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createDocAsk, type DocAsk, type DocTools } from './ask.ts';
import { ASKING, GUTTER, OLD } from './choices.ts';
import { Remote, hunksOf, steps, stepsWatcher } from './changes.ts';
import type { Facts, Wish } from './chrome/bar.ts';
import type { Desk, DeskEvent } from './chrome/editor.ts';
import { formatAt, type Format } from './chrome/format.ts';
import { press as pressTool, spotIn } from './chrome/press.ts';
import { createEditor } from './editor.ts';
import { createFinder, type Finder } from './find.ts';
import { isolateHistory } from './history.ts';
import { dimFresh, marks, showConflicts } from './marks.ts';
import { createOldView } from './old-view.ts';
import type { DocVersions } from './old-version.ts';
import { putBack, type RestoreChoice } from './paragraphs.ts';
import { openingMode, rememberMode } from './opening.ts';
import { createPointing, noPointing, type Pointing } from './pointing.ts';
import { createPreview, lineOfPlace } from './preview.ts';
import { RemarksView } from './RemarksView.tsx';
import { createRemarks, type Remarks } from './remarks.ts';
import { createBorrow } from './borrow.ts';
import { quoted, selectedOnPage, sourceSheet, type Sheet } from './sheet.ts';
import { steady } from './steady.ts';
import { sameRange } from './tracker.ts';
import { createTunePanels } from './tune.tsx';
import { noPanels, type Panels } from './tuning.ts';
import { comeBack, stayOf, type Stay } from './whereabouts.ts';

export type Mode = 'edit' | 'preview';

export interface Capabilities {
  text: TextCapability;
  comments: CommentsCapability | null;
  history: HistoryCapability | null;
  links: LinksCapability | null;
  agent: AgentCapability | null;
  proposals: ProposalsCapability | null;
  focus: FocusCapability | null;
  /** 画图之前记一笔的那几句（{@link createPreview}）。 */
  starts(): Promise<FrameHost | null>;
}

export interface OpenDocument {
  /** 外框里全部批注、右上那颗眼睛要的（`marked`：正文边上画着标记）。变了会叫 `onChange`。 */
  remarks(): { available: boolean; ready: boolean; open: boolean; count: number; replies: number; hidden: boolean; marked: boolean };
  toggleRemarks(open?: boolean): void;
  /** 打开助手最后回的那一条批注；整份的没有气泡，回 `false`。 */
  showLatestReply(): boolean;
  hideMarks(hidden: boolean): void;
  /** 底边和选中条要的；有事经 `onDesk` 说。 */
  desk: Omit<Desk, 'subscribe'>;
  /** 一处一处加减时，底下换成的那一条。回答拆掉它的函数。 */
  picking(chrome: Chrome): () => void;
  close(): void;
}

/** 预览开着时内容变了，停这么久再重画（毫秒）。 */
const REDRAW_MS = 150;
/** 看旧版本之前，最多等没存的字存这么久；存不上也照样能看。 */
const LEAVE_MS = 800;
/** 找字那一层有多高，连同上下的空（像素）。 */
const FIND_ROOM = 56;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 正文边上画着标记没有（正在写的那一条不算）。 */
function hasMarks(remarks: Remarks, pins = remarks.layout.getState().pins): boolean {
  const { open } = remarks.comments.store.getState();
  return pins.some((pin) => pin.of !== `draft:${open?.id}`);
}

export function openDocument(container: HTMLElement, { text, comments, history, links, agent, proposals, focus, starts }: Capabilities, scope: string, versions: DocVersions, onChange: () => void, onDesk: (event: DeskEvent) => void): OpenDocument {
  const touch = touchLayout();
  const page = document.createElement('div');
  page.className = 'md-page';
  page.style.setProperty('--md-gutter-narrow', `${GUTTER.narrow}px`);
  page.style.setProperty('--md-gutter-wide', `${GUTTER.wide}px`);
  const source = document.createElement('div');
  source.className = 'md-source';
  const over = document.createElement('div');
  over.className = 'md-over';
  page.append(source);
  container.append(page);
  const dir = linkFolder(links);
  /** 滚到 `#…` 指的那一处；正文里没有了说一句。 */
  const goTo = (place: string, sheet: Pick<Sheet, 'read'>, words: string): void => {
    const line = lineOfPlace(words, place);
    if (line === undefined) toast.add({ title: LINK_PLACE_MISSING_MESSAGE });
    else sheet.read(line);
  };
  const say = (message: { title: string; description?: string }): void => void toast.add(message);
  /** 点了链接。`shown`：点的那一份不是眼前的正文时（旧版本），它画在哪、写着什么。 */
  const openLink = (href: string, shown?: { sheet: Pick<Sheet, 'read'>; text: string }): void =>
    followHref(href, { links, dir, say, here: (place) => goTo(place, shown?.sheet ?? sheets[mode], shown?.text ?? now()) });
  const preview = createPreview(page, text.tools, {
    open: openLink,
    dir,
    starts,
    reflow(change) {
      borrow.reflow(change);
      remarks?.measure();
      pointing.moved();
    },
    onPick: () => select(),
    adding: () => remarks?.adding() === true,
  });
  page.append(over);

  /** 这个画面里上次停在哪、怎么看：{@link Stay} 加上预览还是编辑、看着第几版。头一次开、点着某一处进来的没有。 */
  const stayed = focus?.stayed?.() as (Stay & { way?: unknown; old?: unknown }) | undefined;
  /** 打开默认看排好的，要改再点「编辑」；还没写的、人切过的见 opening.ts。 */
  let mode: Mode = stayed?.way === 'edit' || stayed?.way === 'preview' ? stayed.way : openingMode(scope, text.current());
  let redraw: ReturnType<typeof setTimeout> | undefined;
  /** 字改了，预览还没重画。 */
  let stale = false;
  let binding: TextBinding | null = null;
  let remarks: Remarks | null = null;
  /** 「请助手做」：那张卡片、交出去以后留的小条、挂在批注上的面板。没有助手可请的没有。 */
  let asking: DocAsk | null = null;
  let strips: Strips | null = null;
  let shelf: Shelf | null = null;
  let panels: Panels = noPanels;
  let pointing: Pointing = noPointing;
  /** 效果正盖在正文上的那块面板。 */
  let trying: string | null = null;
  const textWatchers = new Set<() => void>();
  const onText = (watcher: () => void): (() => void) => {
    textWatchers.add(watcher);
    return () => textWatchers.delete(watcher);
  };
  const stepsNow = (): { undo: boolean; redo: boolean } => (away() ? { undo: false, redo: false } : steps.state(view));
  /** 正在看旧版本（点了就算，可能还在读）。 */
  const away = (): boolean => versions.viewer.store.getState().viewing !== null;
  /** 底边、选中条跟着现状：一帧里变几次只说一次。 */
  let telling = 0;
  const tellDesk = (): void => {
    telling ||= requestAnimationFrame(() => {
      telling = 0;
      onDesk('facts');
    });
  };
  const stepped = stepsWatcher(stepsNow, tellDesk);
  const now = (): string => view.state.doc.toString();
  /** 正文没改就是同一个字符串：卡片每画一回都问，不每回拼整篇。 */
  let spelled: { doc: unknown; text: string } | null = null;
  const nowKept = (): string => {
    const { doc } = view.state;
    if (spelled?.doc !== doc) spelled = { doc, text: doc.toString() };
    return spelled.text;
  };
  /** 程序把正文带到眼前、收起时回去的那笔账：批注气泡和「调整」共用。 */
  const borrow = createBorrow({
    sheet: () => sheets[mode],
    later: function frames(n, run) {
      requestAnimationFrame(() => (n > 1 ? frames(n - 1, run) : run()));
    },
  });
  const draw = (): void => {
    clearTimeout(redraw);
    // 重画换掉了记着的那几块，眼前的字可能跟着挪了：不是人动的。
    borrow.reflow(() => preview.draw(now()));
    stale = false;
    remarks?.redrawn();
    pointing.redraw();
    finder.again();
  };

  // 冲突的标记：攒到这一轮更新做完再画（更新的过程中不能再发事务）；组字时不动正文，等上屏。
  let marked = false;
  let marking = false;
  const mark = (): void => {
    if (marking) return;
    marking = true;
    queueMicrotask(() => {
      marking = false;
      if (!binding || port.composing()) return;
      const conflicts = binding.conflicts();
      if (conflicts.length === 0 && !marked) return;
      marked = conflicts.length > 0;
      showConflicts(view, conflicts);
    });
  };
  let pressed = false;
  /** 正文没被外框、键盘盖住的那一截（屏幕坐标）。 */
  const clear = (scroller: HTMLElement = view.scrollDOM): { top: number; bottom: number } => {
    const box = scroller.getBoundingClientRect();
    const covered = getComputedStyle(page);
    const by = (edge: string): number => parseFloat(covered.getPropertyValue(`--ca-covered-${edge}`)) || 0;
    const seen = window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : window.innerHeight;
    return { top: box.top + by('top'), bottom: Math.min(box.bottom, seen) - by('bottom') };
  };
  /** 光标要露出来时，露在没被盖住的那一截里。指明了滚到哪的（来回切换、带到引文）照原来的办：编辑器滚之前先问前一个，再要留白。 */
  let nearest = true;
  const reveal = [
    EditorView.scrollHandler.of((_view, _range, { y }) => {
      nearest = y === 'nearest';
      return false;
    }),
    EditorView.scrollMargins.of((editor) => {
      if (!nearest) return null;
      const box = editor.scrollDOM.getBoundingClientRect();
      const { top, bottom } = clear(editor.scrollDOM);
      return { top: top - box.top, bottom: box.bottom - bottom };
    }),
  ];
  /** 手机上一处一处加减时，点正文不叫出键盘。 */
  const typable = new Compartment();
  const { view, port } = createEditor({
    parent: source,
    doc: text.current(),
    onEdit: (spans, before) => binding?.edited(spans, before),
    onComposed: () => {
      binding?.composed();
      mark();
      select();
      pointing.redraw();
    },
    extensions: [
      typable.of([]),
      quoted,
      keymap.of([{ key: 'Mod-Alt-m', run: () => remarks?.begin() ?? false }]),
      reveal,
      marks((conflict, side) => {
        binding?.resolve(conflict, side);
        view.focus();
      }, () => away()),
      EditorView.updateListener.of((update) => {
        stepped();
        if (update.docChanged) {
          if (marked) mark();
          borrow.map(update.changes);
          stale ||= mode === 'preview';
          // 只是挪撤销历史（退掉几步又原样放回）的那一批，字没变，批注不跟着挪。
          if (text.tools && !update.state.doc.eq(update.startState.doc)) {
            const mine = update.transactions.some((tr) => tr.docChanged && !tr.annotation(Remote));
            const [hunks, before] = [hunksOf(update.changes, update.startState.doc, update.state.doc, text.tools), () => update.startState.doc.toString()];
            words?.follow((kept) => text.tools!.follow(kept, hunks));
            remarks?.moved(hunks, mine, before);
            pointing.edited(hunks, mine, before);
            swept &&= text.tools.follow(swept, hunks);
            asking?.tick();
            if (mine) strips?.touched();
          }
          if ((mode === 'preview' || away()) && update.transactions.some((tr) => tr.docChanged && !tr.annotation(Remote))) onDesk('changed');
          if (mode === 'preview') {
            clearTimeout(redraw);
            redraw = setTimeout(draw, REDRAW_MS);
          } else if (finder.now().total > 0) {
            clearTimeout(redraw);
            redraw = setTimeout(finder.again, REDRAW_MS);
          }
          for (const watcher of textWatchers) watcher();
        } else if (update.geometryChanged || update.viewportChanged) {
          remarks?.measure();
          pointing.moved();
          if (chosen) onDesk('moved');
        }
        // 光标是人停在这儿的，还是程序放的：开「请助手做」时只认前一种。
        for (const tr of update.transactions) if (tr.selection || tr.isUserEvent('input') || tr.isUserEvent('delete')) parked = tr.isUserEvent('select') || tr.isUserEvent('input') || tr.isUserEvent('delete');
        if (update.selectionSet || update.docChanged || update.focusChanged) queueMicrotask(select);
      }),
    ],
  });
  const sheets: Record<Mode, Sheet> = { edit: sourceSheet(view), preview };
  const rests = { edit: steady(sheets.edit), preview: steady(sheets.preview) };
  for (const sheet of Object.values(sheets)) sheet.scroller.addEventListener('scroll', () => {
    if (chosen) onDesk('moved');
    pointing.moved();
  }, { passive: true });

  /* ---- 找字 ---- */

  /** 找字那一层停在右上角（手机上从底下升起）：露着的一截里让开它。 */
  const finder: Finder = createFinder(() => sheets[mode], () => {
    const { top, bottom } = clear(sheets[mode].scroller);
    return matchMedia('(pointer: coarse)').matches ? { top, bottom: top + (bottom - top) / 2 } : { top: top + FIND_ROOM, bottom };
  }, () => onDesk('found'));
  const unfind = (): void => {
    const at = finder.close();
    if (matchMedia('(pointer: coarse)').matches) return;
    if (mode === 'preview') return preview.element.focus({ preventScroll: true });
    if (at !== null) view.dispatch({ selection: { anchor: at } });
    view.focus();
  };

  /* ---- 选中的字、底边和选中条 ---- */

  /** 选中了字、现在可以对它做点什么：源码里的哪一段。 */
  let chosen: TextRange | null = null;
  /** `chosen` 是系统选的字，不是点中的一样东西。 */
  let byWords = false;
  /** 手指的设备上，系统选着的那一段：不看按着没有、焦点在哪，只看页面此刻的选区。 */
  const words: Words<TextRange> | null = !touch ? null : watchWords<TextRange>({
    doc: document,
    read() {
      if (away() || port.composing()) return null;
      if (mode === 'preview' && stale) return undefined; // 正文改了，画面还是旧的，量出来的是别处
      if (mode === 'edit') return selectedOnPage(view);
      return selectedIn(preview.element) ? preview.selected() : null;
    },
    changed: () => select(),
  });
  /** 光标是人停在那儿的。 */
  let parked = false;
  /** 「请助手做」开着时，上一次照着换的那段选着的字：还是它就不再换。 */
  let swept: TextRange | null = null;
  const inChrome = (): boolean => Boolean(document.activeElement?.closest('.ca-chrome'));
  /** 刚松开的是鼠标：选好了。手指拖把手、键盘选字没有这一下。 */
  let byMouse = false;
  /** 选蓝的放掉：进了选着的那一列，颜色由那一列画。 */
  function letGo(): void {
    words?.drop();
    if (mode === 'preview') preview.unpick();
    else if (!view.state.selection.main.empty) view.dispatch({ selection: { anchor: view.state.selection.main.head } });
    document.getSelection()?.removeAllRanges();
  }
  function select(): void {
    const adding = remarks?.adding() === true;
    // 按着、组着字先不露；焦点在外框里（填链接的网址）时选中的还算着。
    const busy = pressed || port.composing() || (mode === 'edit' && (touch || (!adding && !view.hasFocus && !inChrome())));
    const held = words?.now() ?? null;
    const range = away() ? null : held ?? (busy ? null : sheets[mode].selected());
    if (adding) {
      chosen = null;
      if (byMouse && range) {
        remarks!.pickMore(range);
        letGo();
      } else if (!byMouse) remarks!.offer(range);
      pointing.moved();
      return tellDesk();
    }
    remarks?.selected(range);
    if (remarks?.busy()) preview.unpick();
    const open = asking?.store.getState().full != null;
    if (open && range && !(swept && sameRange(range, swept))) {
      swept = range;
      asking!.point(range);
      // 手指、键盘还在接着选，不收走。图上点中的一格不是选着的字，等 `press` 认过这一下再放：先放了它就认成整张图。
      if (byMouse && (mode === 'edit' || !(document.getSelection()?.isCollapsed ?? true))) letGo();
    } else if (!range) swept = null;
    const was = chosen;
    chosen = open || remarks?.busy() ? null : range;
    byWords = held !== null;
    if (touch && chosen && was && !sameRange(chosen, was)) onDesk('moved');
    pointing.moved();
    tellDesk();
  }
  let format: Format | null = null;
  /** 光标那里的字现在是什么样；语法树一时算不到那里就先照上一次的。 */
  const formatNow = (): Format | null => {
    const { state } = view;
    const tree = ensureSyntaxTree(state, state.doc.lineAt(state.selection.main.to).to, 50);
    if (tree) format = formatAt(spotIn(state, tree));
    return format;
  };
  /** 写完了才说：一次只说一句。 */
  const copy = async (): Promise<string> => {
    const selection = document.getSelection();
    // 点中的是图上的一格：没有选中的字，抄它在源码里的那几个字。
    const cell = mode === 'preview' && chosen && (selection?.isCollapsed ?? true);
    // 选着的字按下去时被系统放掉了，也选不回来：抄放掉以前的。
    const held = byWords && (selection?.isCollapsed ?? true) ? words!.text() : undefined;
    // 浏览器自己的复制要趁人点的这一下，前面不能等别的。
    if (!cell && document.execCommand('copy')) return '已复制';
    try {
      await writeClipboardText(held !== undefined ? held : cell ? view.state.sliceDoc(chosen!.from, chosen!.to) : String(selection ?? ''));
      return '已复制';
    } catch {
      return '没能复制，请用系统的复制';
    }
  };
  const send = (wish: Wish): string | null | Promise<string> => {
    if (away()) return null;
    switch (wish.do) {
      case 'view':
        rememberMode(scope, wish.mode);
        setMode(wish.mode);
        return null;
      case 'say': remarks?.begin(); return null;
      case 'ask': asking?.toggle(); return null;
      case 'gather':
        if (!chosen) return null;
        remarks?.gather(chosen);
        return null;
      case 'panel': if (chosen) panels.panelAt?.(chosen)?.(); return null;
      case 'open': openLink(wish.url); return null;
      case 'copy': return copy();
      case 'find': return null;
      case 'undo': case 'redo':
        if (!port.composing() && stepsNow()[wish.do]) steps[wish.do](view);
        return null;
      default: {
        // 组字时不动正文：等上屏了再点。
        if (port.composing()) return null;
        const range = words?.now();
        const { main } = view.state.selection;
        if (range && (main.from !== range.from || main.to !== range.to)) view.dispatch({ selection: { anchor: range.from, head: range.to } });
        const done = pressTool(view.state, wish, (state) => ensureSyntaxTree(state, state.doc.length, 200));
        if (typeof done !== 'string') {
          if (done) view.dispatch(done);
          view.focus();
        }
        return typeof done === 'string' ? done : null;
      }
    }
  };
  const settleCaret = (): void => {
    if (mode === 'edit' && view.hasFocus && !away() && !port.composing()) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main) });
  };
  /** 切到编辑：光标不在眼前就放到眼前头一行，直接能打。 */
  const takeCaret = (): void => {
    const { top, bottom } = clear();
    const at = view.coordsAtPos(view.state.selection.main.head);
    if (!at || at.top < top || at.bottom > bottom) {
      const first = view.lineBlockAtHeight(top - view.documentTop);
      const line = first.top + view.documentTop < top - 1 && first.to < view.state.doc.length ? view.state.doc.lineAt(first.to + 1) : first;
      view.dispatch({ selection: { anchor: line.from } });
    }
    view.focus();
  };

  let restoreConfirm: { text: string; current: string } | null = null;
  const cancelRestore = (): boolean => {
    if (!restoreConfirm) return false;
    restoreConfirm = null;
    tellDesk();
    return true;
  };

  let missing = false;
  binding = text.attach(port, ({ status, gone }) => {
    if (missing !== (gone || status === 'missing')) {
      missing = !missing;
      cancelRestore();
      tellDesk();
    }
    mark();
    remarks?.saved();
  });
  const settled = async (): Promise<boolean> => (binding ? binding.settled() : false);
  /** 正文是第几版；有没存的、没合进来的是 `null`。 */
  const version = (): number | null => (binding?.caughtUp() ? binding.version() ?? null : null);

  const stopRestore = onText(cancelRestore);
  const stops: (() => void)[] = [];

  const old = createOldView({
    page,
    tools: text.tools,
    openLink: (href, sheet, words) => openLink(href, { sheet, text: words }),
    dir,
    starts,
    now: () => ({ reading: mode === 'preview', sheet: sheets[mode], text: now() }),
    onPick(moved) {
      pointing.moved();
      if (moved) onDesk('moved');
      else { cancelRestore(); tellDesk(); }
    },
  });

  const tools: DocTools | null = text.tools;
  const refusal = (): string | null => (away() ? ASKING.old : trying !== null ? ASKING.trying : remarks?.adding() ? ASKING.adding : null);
  if (comments && text.tools) {
    shelf = createShelf(proposals, (id) => panels.openPanel?.(id));
    remarks = createRemarks({
      ...(tools?.ask ? { asks: (words, on, said) => asking!.asksIn(words, on, said) } : {}),
      scope,
      page,
      tools: text.tools,
      text: now,
      slice: (from, to) => view.state.sliceDoc(from, to),
      behind: () => stale && mode === 'preview',
      settled,
      version,
      comments,
      agent,
      history: () => history,
      useHistoryAvailable: () => versions.viewer.store((state) => state.available),
      preview: (n) => versions.viewer.show(n),
      panels: () => panels,
      borrow,
      letGo,
      // 批注里的相对路径从工作目录根算起。
      openLink: (href) => followHref(href, { links, dir: '', say, here: (place) => goTo(place, sheets[mode], now()) }),
    });
  }
  if (remarks && tools?.ask) {
    const { comments: talk, rangeOf, hold } = remarks;
    asking = createDocAsk({
      comments: talk, code: tools.ask, text: nowKept, rangeOf, refusal, held: hold,
      anchorOf: (range) => tools.anchor(now(), range),
      hand() {
        if (chosen) return chosen;
        const { empty, head } = view.state.selection.main;
        return mode === 'edit' && parked && empty && (view.hasFocus || inChrome()) ? tools.ask!.titleAt(head, nowKept()) : null;
      },
      calm: () => refusal() === null && !pressed && !port.composing(),
      opening() {
        chosen = swept = null;
        letGo();
      },
      finished() {
        letGo();
        select();
      },
    });
    strips = createStrips(asking, { panel: shelf!.panelOf, taken: shelf!.taken, openPanel: (id) => panels.openPanel?.(id), touch, back: (n) => void versions.viewer.show(n) });
    const { store } = asking;
    stops.push(store.subscribe((state, before) => {
      if ((state.full === null) !== (before.full === null)) select();
    }));
  }
  /** 一条批注说着的几处在页面的哪儿；整份的、滚出去了的是 `null`。 */
  const rectOf = (thread: CommentThread): Rect | null => (remarks && !away() && !(stale && mode === 'preview') ? onPage(remarks.comments.placesOf(thread).map(({ anchor }) => anchor)) : null);
  const onPage = (anchors: readonly string[]): Rect | null => {
    const boxes = anchors.flatMap((anchor) => {
      const range = anchor === '' ? null : remarks!.rangeOf(anchor);
      return (range && sheets[mode].box(range)) ?? [];
    });
    if (boxes.length === 0) return null;
    const { top, bottom } = clear(sheets[mode].scroller);
    const [y, end] = [Math.max(top, Math.min(...boxes.map((one) => one.top))), Math.min(bottom, Math.max(...boxes.map((one) => one.bottom)))];
    const x = Math.min(...boxes.map((one) => one.left));
    return end <= y ? null : { x, y, w: Math.max(...boxes.map((one) => one.right)) - x, h: end - y };
  };
  const host = proposals?.text;
  // 面板挂在批注上：没有批注就没有面板。
  if (host && remarks && comments) {
    panels = createTunePanels({ ...proposals, text: host }, scope)({
      page, view, starts, preview: preview.element, text: binding, tools: text.tools, comments: remarks.comments, capability: comments,
      setAside(on, title) {
        remarks?.setAside(on);
        trying = on ? title ?? '' : null;
        asking?.tick();
        tellDesk();
        pointing.moved();
      },
      sheet: () => sheets[mode],
      resting: () => rests[mode].resting(),
      borrow,
      leaveVersion: () => {
        if (away()) versions.viewer.now();
      },
      looking: away,
      listed: tellDesk,
    });
  }
  if (focus && text.tools) {
    pointing = createPointing({
      focus,
      tools: text.tools,
      page,
      text: now,
      version,
      sheet: () => sheets[mode],
      several() {
        const picks = remarks?.adding() ? remarks.comments.picks! : null;
        return picks?.places().map((one) => picks.many.now!(one.anchor)) ?? [];
      },
      clear: () => clear(sheets[mode].scroller),
      typing() {
        const at = mode === 'edit' && view.hasFocus ? view.coordsAtPos(view.state.selection.main.head) : null;
        const { left, right } = view.contentDOM.getBoundingClientRect();
        return at && { left, right, top: at.top, bottom: at.bottom };
      },
      composing: () => port.composing(),
      away,
      old() {
        const { viewing, content } = versions.viewer.store.getState();
        return viewing === null ? null : { version: viewing.n, text: content ?? '', lines: old.lines(), picked: old.picked() };
      },
      trying: () => trying,
      stay() {
        const { viewing } = versions.viewer.store.getState();
        const was = old.drawn();
        // 旧版本还在读、换着看，效果盖着：眼前的不是正文，留着上次说的。
        if (viewing ? !was : trying !== null) return null;
        const at = viewing ? stayOf(was!.text, was!.sheet, null) : stayOf(now(), sheets[mode], borrow.home());
        return at && { way: mode, ...(viewing ? { old: viewing.n } : {}), ...at };
      },
      leaving: () => borrow.drop(),
    });
  }
  if (remarks) {
    const { comments: { store }, layout } = remarks;
    stops.push(showMarksForComments(store, () => layout.getState().hidden, () => remarks?.hide(false)));
    stops.push(store.subscribe((state, before) => {
      if (state.threads !== before.threads || state.listOpen !== before.listOpen || state.available !== before.available || state.listed !== before.listed || state.draft !== before.draft) onChange();
      if (state.adding !== before.adding) gathering(state.adding);
      if (state.adding !== before.adding || state.available !== before.available) asking?.tick(), tellDesk();
      if (state.active !== before.active || state.draft !== before.draft || state.available !== before.available || state.adding !== before.adding) select();
      // 看着旧版本时在列表里点了一条：说的是现在的字，回到现在的。
      if (state.active !== null && state.active !== before.active && away()) versions.viewer.now();
    }));
    stops.push(layout.subscribe((state, before) => {
      if (state.hidden !== before.hidden || (state.pins !== before.pins && hasMarks(remarks!, state.pins) !== hasMarks(remarks!, before.pins))) onChange();
    }));
  }
  /** 开始、结束一处一处加减：手上选着的已经在那一列里了，放下；手机上键盘也收掉。 */
  function gathering(on: boolean): void {
    delete page.dataset.sign;
    const touch = matchMedia('(pointer: coarse)').matches;
    if (on) {
      letGo();
      if (touch) view.contentDOM.blur();
    }
    view.dispatch({ effects: typable.reconfigure(on && touch ? EditorView.editable.of(false) : []) });
  }
  let focused = false;
  stops.push(versions.viewer.store.subscribe((state, before) => {
    if (state.error !== before.error || state.content !== before.content) old.note(state.error ?? (state.content === '' ? OLD.empty : null));
    old.compare(state.comparing ? state.differences : null);
    const [is, was] = [state.viewing !== null, before.viewing !== null];
    if (is === was) return tellDesk();
    stepped();
    if (is) {
      focused = view.hasFocus;
      dimFresh(view);
      panels.collapse();
      if (remarks?.adding()) remarks.comments.picks!.cancel();
      remarks?.comments.store.getState().setActive(null);
    }
    // 看旧版时打不了字，也选不到底下的。
    source.inert = is;
    preview.element.inert = is;
    asking?.tick();
    select();
    // 手机上不替人把键盘叫出来。
    if (!is && focused && mode === 'edit' && !matchMedia('(pointer: coarse)').matches) view.focus();
    pointing.moved();
  }));
  versions.open({
    text: now,
    onText,
    async leave() {
      for (const until = Date.now() + LEAVE_MS; port.composing() && Date.now() < until;) await sleep(20);
      binding?.flush();
      await Promise.race([settled(), sleep(LEAVE_MS)]);
    },
    settle: async () => (await settled()) || missing,
    missing: () => missing,
    write: (changes) => view.dispatch({ changes: [...changes], annotations: isolateHistory.of('full'), userEvent: 'input.restore' }),
    show: old.show,
    hide() {
      if (mode === 'preview') draw();
      old.hide();
    },
    notify: (message) => toast.add(message),
  }, history);
  stops.push(() => versions.close());

  const showMode = (): void => {
    const reading = mode === 'preview';
    if (reading) draw();
    preview.element.hidden = !reading;
    source.hidden = reading;
    if (!reading) view.requestMeasure();
    remarks?.show(sheets[mode]);
    pointing.redraw();
  };
  showMode();
  if (stayed && stayed.old === undefined) comeBack(stayed, now(), sheets[mode]);
  if (typeof stayed?.old === 'number') void lookAgain(stayed.old, stayed);
  // 点链接换过来、带着位置的：滚到那里（盖过上面记下的那一处），只这一次。没有那一处的话等提示层挂上再说。
  const wanted = links?.arrival();
  const found = wanted === undefined ? undefined : lineOfPlace(now(), wanted);
  if (found !== undefined) sheets[mode].read(found);
  let missed = wanted !== undefined && found === undefined;
  // 开着时又被点到某一处：同页内链接。行号说的是现在这一份，正看着旧版本的先回来。
  const offArrival = links?.onArrival?.((place) => {
    if (away()) versions.viewer.now();
    goTo(place, sheets[mode], now());
  });
  if (offArrival) stops.push(offArrival);
  /** 上次看着旧版本：还看那一版、停在那里。那一版已经没有了、读不出来，就是现在的。 */
  async function lookAgain(n: number, place: Stay): Promise<void> {
    await versions.viewer.show(n);
    const { viewing, error } = versions.viewer.store.getState();
    if (viewing?.n !== n) return;
    const was = old.drawn();
    if (error !== null || !was) versions.viewer.now();
    else comeBack(place, was.text, was.sheet);
  }
  function setMode(next: Mode): void {
    if (next === mode) return;
    const at = sheets[mode].reading();
    mode = next;
    showMode();
    sheets[mode].read(at);
    if (next === 'edit') takeCaret();
    finder.again();
    select();
    pointing.moved();
    // 底边当场跟着换，不等下一帧：手机上换的是整条。
    onDesk('facts');
  }
  stops.push(...Object.values(rests));

  // 选字：按着的时候先不露按钮。预览里的选区只能从页面上听。
  /** 按下去时选着字：点一下只是放下它，不算又指了一段。 */
  let hadWords = false;
  let finger = false;
  const down = (event: PointerEvent): void => {
    const on = event.target instanceof Element ? event.target : null;
    if (!on?.closest('.cc-pop, .cc-bar[data-mode="words"]')) cancelRestore();
    const inside = event.target instanceof Node && page.contains(event.target) && !over.contains(event.target);
    // 手指的松手不一定收得到：系统接过去选字以后，这一下就没有下文了。
    pressed = inside && event.pointerType === 'mouse';
    finger = inside && event.pointerType === 'touch';
    hadWords = !on?.closest('.ca-chrome') && remarks?.putDown() === true;
  };
  const up = (event: PointerEvent): void => {
    if (!pressed) return;
    pressed = false;
    byMouse = event.pointerType === 'mouse';
    setTimeout(() => {
      select();
      byMouse = false;
    }, 0);
  };
  const selection = (): void => {
    if (!touch && mode === 'preview') select();
  };
  const press = (event: MouseEvent): void => {
    const { target, clientX, clientY } = event;
    if (!(target instanceof Node) || over.contains(target)) return;
    if (asking?.store.getState().full) {
      // 边上的标记、链接各有各的事；拖着选好的，松手那一下（`select`）也会换，换成的是同一处。
      if (sheets[mode].rail.contains(target) || (target instanceof Element && target.closest('a[href]'))) return;
      const range = sheets[mode].selected() ?? sheets[mode].piece(clientX, clientY);
      if (range || !sheets[mode].under(clientX, clientY)) asking.point(range);
      if (!words?.now()) letGo(); // 手指选着的字还在接着拖，不收走
      return;
    }
    if (!remarks?.adding()) return void remarks?.dismiss();
    // 边上的标记不算。同一处快点两下是加上又去掉，每一下都算。
    if (hadWords || sheets[mode].rail.contains(target) || sheets[mode].selected() !== null) return;
    remarks.pointAt(clientX, clientY, finger);
    if (page.dataset.sign) signAt(clientX, clientY); // 手没动，加了、去掉了一样，减号当场跟着换
  };
  /** 连着点两下别选中一个词。 */
  const twice = (event: MouseEvent): void => {
    if (event.detail > 1 && remarks?.adding()) event.preventDefault(), event.stopPropagation();
  };
  const signAt = (x: number, y: number): void => {
    const next = remarks?.sign(x, y);
    if (next) page.dataset.sign = next;
    else delete page.dataset.sign;
  };
  /** 一处一处加减时指针旁边：停在没选的上面是加号，停在选了的上面是减号。 */
  const sign = (event: PointerEvent): void => {
    const on = event.pointerType === 'mouse' && remarks?.adding() === true && event.target instanceof Node && !over.contains(event.target) && !sheets[mode].rail.contains(event.target);
    if (on) signAt(event.clientX, event.clientY);
    else delete page.dataset.sign;
  };
  page.addEventListener('pointermove', sign, { passive: true });
  page.addEventListener('mousedown', twice, true);
  // 焦点在哪都管用：刚发出去的那一刻，写字的框没了，焦点哪儿也不在。
  const escape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event)) return;
    if (away()) {
      if (!cancelRestore() && !old.drop()) versions.viewer.now();
    } else if (!remarks?.dismiss() && !pointing.dismiss()) return;
    event.preventDefault();
  };
  window.addEventListener('keydown', escape);
  document.addEventListener('pointerdown', down, true);
  for (const type of ['pointerup', 'pointercancel'] as const) document.addEventListener(type, up, true);
  document.addEventListener('selectionchange', selection);
  for (const sheet of Object.values(sheets)) sheet.scroller.addEventListener('click', press);

  const flush = (): void => {
    if (document.visibilityState === 'hidden') binding?.flush();
  };
  const leave = (): void => binding?.flush();
  document.addEventListener('visibilitychange', flush);
  // 键盘盖住多少：正文底下多留这么多，最后一行滚得上来；光标跟着露出来。
  const keyboard = (): void => {
    const seen = window.visualViewport;
    const hidden = seen ? Math.max(0, Math.round(window.innerHeight - seen.height - seen.offsetTop)) : 0;
    page.style.setProperty('--md-keys', `${hidden > 80 ? hidden : 0}px`);
    settleCaret();
  };
  window.visualViewport?.addEventListener('resize', keyboard);
  window.addEventListener('pagehide', leave);

  function Over(): ReactNode {
    const looking = versions.viewer.store((state) => state.viewing !== null);
    useEffect(() => {
      if (missed) toast.add({ title: LINK_PLACE_MISSING_MESSAGE });
      missed = false;
    }, []);
    return (
      <TooltipProvider>
        {remarks ? <RemarksView remarks={remarks} away={looking} touch={touch} page={page} asking={asking && strips ? { ask: asking, strips, rectOf, trying: () => trying !== null, avoid: () => [onPage(asking!.places()) ?? []].flat() } : null} /> : null}
        <Toaster />
      </TooltipProvider>
    );
  }
  const root = createRoot(over);
  root.render(<StrictMode><Over /></StrictMode>);
  strips?.start();

  return {
    remarks() {
      if (!remarks) return { available: false, ready: false, open: false, count: 0, replies: 0, hidden: false, marked: false };
      const { available, listed, listOpen, threads } = remarks.comments.store.getState();
      return { available, ready: listed, open: listOpen, count: threads.filter((one) => one.status === 'open').length, replies: agentReplies(threads), hidden: remarks.layout.getState().hidden, marked: hasMarks(remarks) };
    },
    showLatestReply() {
      const talk = remarks?.comments;
      if (!talk) return false;
      const thread = latestReplied(talk.store.getState().threads);
      if (!thread || talk.isWhole(thread)) return false;
      talk.show(thread);
      return true;
    },
    toggleRemarks(open) {
      const state = remarks?.comments.store.getState();
      state?.setListOpen(open ?? !state.listOpen);
    },
    hideMarks: (hidden) => remarks?.hide(hidden),
    desk: {
      facts: (): Omit<Facts, 'touch' | 'apple'> => ({
        editing: mode === 'edit',
        format: mode === 'edit' ? formatNow() : null,
        ...stepsNow(),
        picked: chosen !== null,
        words: chosen !== null && byWords,
        talking: remarks?.busy() ?? false,
        say: remarks?.comments.store.getState().available ?? false,
        panel: chosen !== null && panels.panelAt?.(chosen) != null,
        ask: asking && remarks?.comments.store.getState().available ? { on: asking.store.getState().full !== null, why: refusal() } : null,
      }),
      rect() {
        const box = away() ? old.box() : chosen && sheets[mode].box(chosen);
        return box && { x: box.left, y: box.top, w: box.right - box.left, h: box.bottom - box.top };
      },
      send,
      picked() {
        const { viewing, content } = versions.viewer.store.getState();
        const range = old.picked();
        if (!viewing || content === null || !range) return null;
        return { same: putBack(content, now(), range).how === 'same', missing, confirm: restoreConfirm?.current, words: old.words() };
      },
      restore(choice?: RestoreChoice) {
        const range = old.picked();
        const { content, canRestore } = versions.viewer.store.getState();
        if (!range || content === null || !canRestore) return;
        if (missing) {
          cancelRestore();
          void versions.viewer.restorePart(range);
          return;
        }
        const current = now();
        if (choice && restoreConfirm?.text !== current) return;
        const found = putBack(content, current, range, choice);
        if (found.how === 'choose') {
          restoreConfirm = { text: current, current: found.current };
          tellDesk();
          return;
        }
        cancelRestore();
        void versions.viewer.restorePart({ ...range, choice });
      },
      find: { look: finder.look, step: finder.step, now: finder.now, close: unfind },
      settle: settleCaret,
    },
    picking(chrome) {
      if (!remarks) return () => {};
      const { draw, stop } = hostPicking(chrome, remarks.comments);
      const unhear = remarks.onActs(draw);
      return () => {
        unhear();
        stop();
      };
    },
    close() {
      stopRestore();
      preview.stop();
      window.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', down, true);
      for (const type of ['pointerup', 'pointercancel'] as const) document.removeEventListener(type, up, true);
      document.removeEventListener('selectionchange', selection);
      words?.stop();
      document.removeEventListener('visibilitychange', flush);
      window.visualViewport?.removeEventListener('resize', keyboard);
      cancelAnimationFrame(telling);
      window.removeEventListener('pagehide', leave);
      clearTimeout(redraw);
      pointing.stop();
      pointing = noPointing;
      panels.stop();
      panels = noPanels;
      asking?.stop();
      strips?.stop();
      shelf?.stop();
      for (const stop of stops.reverse()) stop();
      root.unmount();
      remarks?.stop();
      remarks = null;
      binding?.detach();
      binding = null;
      view.destroy();
      page.remove();
    },
  };
}
