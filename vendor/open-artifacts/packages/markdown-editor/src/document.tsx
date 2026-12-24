// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一份打开着的文档：正文、预览、批注、版本接在一起。各部分只经这里互相知道；正文不经 React，叠在上面的批注和版本是 React 画的。
 */
import { EditorView, keymap } from '@codemirror/view';
import { createHistory, shareRightEdge, showMarksForComments } from '@openartifactsai/editor-kit';
import type { AgentCapability, CommentsCapability, HistoryCapability, LinksCapability, ProposalsCapability, TextBinding, TextCapability } from '@openartifactsai/runtime';
import { TooltipProvider, Toaster, isComposingKey, toast } from '@openartifactsai/ui';
import { StrictMode, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BESIDE, GUTTER, WORDS } from './choices.ts';
import { Adopted, Remote, hunksOf, steps, stepsWatcher } from './changes.ts';
import { createEditor } from './editor.ts';
import { marks, showConflicts } from './marks.ts';
import { createPreview } from './preview.ts';
import { RemarksView } from './RemarksView.tsx';
import { createRemarks, type Remarks } from './remarks.ts';
import { quoted, sourceSheet, type Sheet } from './sheet.ts';
import { createTunePanels } from './tune.tsx';
import { noPanels, type Panels } from './tuning.ts';
import { Versions } from './Versions.tsx';

export type Mode = 'edit' | 'preview';

export interface Capabilities {
  text: TextCapability;
  comments: CommentsCapability | null;
  history: HistoryCapability | null;
  links: LinksCapability | null;
  agent: AgentCapability | null;
  proposals: ProposalsCapability | null;
}

export interface OpenDocument {
  setMode(mode: Mode): void;
  /** 外壳标题菜单里的几项：版本历史、全部批注、隐藏标记。变了会叫 `onChange`。 */
  versions(): { available: boolean; open: boolean };
  toggleVersions(open?: boolean): void;
  remarks(): { available: boolean; open: boolean; count: number; hidden: boolean };
  toggleRemarks(open?: boolean): void;
  hideMarks(hidden: boolean): void;
  /** 手机顶栏上的撤销、重做：只退这一页自己做的。看旧版本时都不可用。 */
  steps(): { undo: boolean; redo: boolean };
  step(way: 'undo' | 'redo'): void;
  close(): void;
}

/** 预览开着时内容变了，停这么久再重画（毫秒）。 */
const REDRAW_MS = 150;

export function openDocument(container: HTMLElement, { text, comments, history: versions, links, agent, proposals }: Capabilities, startIn: Mode, onChange: () => void): OpenDocument {
  const page = document.createElement('div');
  page.className = 'md-page';
  page.style.setProperty('--md-gutter-narrow', `${GUTTER.narrow}px`);
  page.style.setProperty('--md-gutter-wide', `${GUTTER.wide}px`);
  page.style.setProperty('--md-card-lane', `${BESIDE.lane}px`);
  const source = document.createElement('div');
  source.className = 'md-source';
  const over = document.createElement('div');
  over.className = 'md-over';
  page.append(source);
  container.append(page);
  const openLink = (url: string): void => {
    links?.open(url).catch((error: unknown) => toast.add({ title: '打不开这个链接', description: error instanceof Error ? error.message : String(error) }));
  };
  const preview = createPreview(page, text.tools, openLink);
  page.append(over);

  let mode: Mode = startIn;
  let redraw: ReturnType<typeof setTimeout> | undefined;
  let binding: TextBinding | null = null;
  let remarks: Remarks | null = null;
  let panels: Panels = noPanels;
  const textWatchers = new Set<() => void>();
  const stepsNow = (): { undo: boolean; redo: boolean } => (history.store.getState().previewing !== null ? { undo: false, redo: false } : steps.state(view));
  const stepped = stepsWatcher(stepsNow, () => onChange());
  const now = (): string => view.state.doc.toString();
  const draw = (): void => {
    clearTimeout(redraw);
    preview.draw(now());
    remarks?.measure();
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
  const { view, port } = createEditor({
    parent: source,
    doc: text.current(),
    onEdit: () => binding?.edited(),
    onComposed: () => {
      binding?.composed();
      mark();
      remarks?.selected(pressed);
    },
    extensions: [
      quoted,
      keymap.of([{ key: 'Mod-Alt-m', run: () => remarks?.begin() ?? false }]),
      marks((conflict, side) => {
        binding?.resolve(conflict, side);
        view.focus();
      }),
      EditorView.updateListener.of((update) => {
        stepped();
        if (update.docChanged) {
          if (marked) mark();
          // 只是挪撤销历史（退掉几步又原样放回）的那一批，字没变，批注不跟着挪。
          if (remarks && text.tools && !update.state.doc.eq(update.startState.doc)) {
            const mine = update.transactions.some((tr) => tr.docChanged && !tr.annotation(Remote));
            remarks.moved(hunksOf(update.changes, update.startState.doc, update.state.doc, text.tools), mine, () => update.startState.doc.toString());
            // 采纳套进来的改动文件里已经是这样了，不会再有「存完」：锚跟着挪到哪，这就核对一次存下。
            if (update.transactions.some((tr) => tr.annotation(Adopted))) queueMicrotask(() => binding?.caughtUp() && remarks?.saved());
          }
          if (mode === 'preview') {
            clearTimeout(redraw);
            redraw = setTimeout(draw, REDRAW_MS);
          }
          for (const watcher of textWatchers) watcher();
        } else if (update.geometryChanged || update.viewportChanged) remarks?.measure();
        if (update.selectionSet || update.docChanged || update.focusChanged) queueMicrotask(select);
      }),
    ],
  });
  const sheets: Record<Mode, Sheet> = { edit: sourceSheet(view), preview };
  const select = (): void => remarks?.selected(pressed || port.composing() || (mode === 'edit' && !view.hasFocus));

  let missing = false;
  binding = text.attach(port, ({ status }) => {
    missing = status === 'missing';
    mark();
    if (status === 'saved') remarks?.saved();
  });
  const settled = async (): Promise<boolean> => (binding ? binding.settled() : false);

  const history = createHistory<string>({
    notify: (message) => toast.add(message),
    noun: '文档',
    // 一份文档只有正文这一样东西。
    async loadPreview(capability, n) {
      const [path] = Object.keys(await capability.files(n));
      return path === undefined ? '' : capability.read(n, path);
    },
    // 文件没了的照样恢复：正是要把它找回来。
    async settle() {
      if (!(await settled()) && !missing) throw new Error(WORDS.unrestored);
    },
  });

  if (comments && text.tools) {
    remarks = createRemarks({
      page,
      tools: text.tools,
      text: now,
      settled,
      comments,
      agent,
      history: () => versions,
      useHistoryAvailable: () => history.store((state) => state.available),
      preview(n) {
        history.toggle(true);
        return history.preview(n);
      },
      panels: () => panels,
    });
  }
  const host = proposals?.text;
  // 面板挂在批注上：没有批注就没有面板。
  if (host && remarks && comments) {
    panels = createTunePanels({ ...proposals, text: host })({
      page, view, preview: preview.element, text: binding, tools: text.tools, comments: remarks.comments, setAside: remarks.setAside, capability: comments,
      sheet: () => sheets[mode],
      leaveVersion: () => {
        if (history.store.getState().previewing !== null) history.toggle(false);
      },
    });
  }
  const stops: (() => void)[] = [];
  history.start(versions);
  stops.push(() => history.stop());
  if (remarks) {
    const { comments: { store }, layout } = remarks;
    stops.push(shareRightEdge(store, history.store, () => history.toggle(false)));
    stops.push(showMarksForComments(store, () => layout.getState().hidden, () => remarks?.hide(false)));
    stops.push(store.subscribe((state, before) => {
      if (state.threads !== before.threads || state.listOpen !== before.listOpen || state.available !== before.available) onChange();
    }));
    stops.push(layout.subscribe((state, before) => {
      if (state.hidden !== before.hidden) onChange();
    }));
  }
  stops.push(history.store.subscribe((state, before) => {
    if (state.available !== before.available || state.open !== before.open) onChange();
    const [old, was] = [state.previewing !== null, before.previewing !== null];
    if (old === was) return;
    stepped();
    if (old) {
      panels.collapse();
      remarks?.comments.store.getState().setActive(null);
    }
    // 看旧版时打不了字，也选不到底下的。
    source.inert = old;
    preview.element.inert = old;
  }));

  const modeWatchers = new Set<() => void>();
  const showMode = (): void => {
    const reading = mode === 'preview';
    if (reading) draw();
    preview.element.hidden = !reading;
    source.hidden = reading;
    if (!reading) view.requestMeasure();
    remarks?.show(sheets[mode]);
  };
  showMode();

  // 选字：按着的时候先不露按钮。预览里的选区只能从页面上听。
  const down = (event: PointerEvent): void => {
    pressed = event.target instanceof Node && page.contains(event.target) && !over.contains(event.target);
  };
  const up = (): void => {
    if (!pressed) return;
    pressed = false;
    setTimeout(select, 0);
  };
  const selection = (): void => {
    if (mode === 'preview') select();
  };
  const press = (event: MouseEvent): void => {
    if (event.target instanceof Node && !over.contains(event.target)) remarks?.dismiss();
  };
  // 焦点在哪都管用：刚发出去的那一刻，写字的框没了，焦点哪儿也不在。
  const escape = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !event.defaultPrevented && !isComposingKey(event) && remarks?.dismiss()) event.preventDefault();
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
  window.addEventListener('pagehide', leave);

  function Over(): ReactNode {
    const shown = useSyncExternalStore((watcher) => (modeWatchers.add(watcher), () => modeWatchers.delete(watcher)), () => mode);
    const away = history.store((state) => state.previewing !== null);
    return (
      <TooltipProvider>
        {remarks ? <RemarksView remarks={remarks} panels={panels} away={away} /> : null}
        <Versions
          history={history}
          tools={text.tools}
          mode={shown}
          text={now}
          onText={onText}
          reading={reading}
          openLink={openLink}
        />
        <Toaster />
      </TooltipProvider>
    );
  }
  const onText = (watcher: () => void): (() => void) => {
    textWatchers.add(watcher);
    return () => textWatchers.delete(watcher);
  };
  const reading = (): number => sheets[mode].reading();
  const root = createRoot(over);
  root.render(<StrictMode><Over /></StrictMode>);

  return {
    setMode(next) {
      if (next === mode) return;
      const at = sheets[mode].reading();
      mode = next;
      showMode();
      sheets[mode].read(at);
      select();
      for (const watcher of modeWatchers) watcher();
    },
    versions() {
      const { available, open } = history.store.getState();
      return { available, open };
    },
    toggleVersions: (open) => history.toggle(open),
    remarks() {
      if (!remarks) return { available: false, open: false, count: 0, hidden: false };
      const { available, listOpen, threads } = remarks.comments.store.getState();
      return { available, open: listOpen, count: threads.filter((one) => one.status === 'open').length, hidden: remarks.layout.getState().hidden };
    },
    toggleRemarks(open) {
      const state = remarks?.comments.store.getState();
      state?.setListOpen(open ?? !state.listOpen);
    },
    hideMarks: (hidden) => remarks?.hide(hidden),
    steps: stepsNow,
    step(way) {
      if (!port.composing() && stepsNow()[way]) steps[way](view);
    },
    close() {
      window.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', down, true);
      for (const type of ['pointerup', 'pointercancel'] as const) document.removeEventListener(type, up, true);
      document.removeEventListener('selectionchange', selection);
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', leave);
      clearTimeout(redraw);
      panels.stop();
      panels = noPanels;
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
