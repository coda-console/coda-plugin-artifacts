// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整：右上的数和点、面板那一块、能调的那一样角上的小滑杆标记。开哪一块、什么时候开关是 editor-kit 的 `tune/dock.ts`，
 * 面板的状态、试着看、采纳是 `panel.ts`；这里只把它们接到外框和网页上。
 */
import { localDrafts, WHOLE_ARTIFACT } from '@openartifactsai/editor-kit';
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import { connectTuneDock, type TuneDockSource } from '@openartifactsai/editor-kit/react';
import type { CommentThread, PageShown } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import { PAGE_WORDS, pagePanels, panelSource, panelsOn, slidersShown, tuneMarks, type Kept } from './panel.ts';
import type { Placed, Target } from './page.ts';

/** 每份文件记着各块面板停在哪：换了文件再回来接着调。 */
const KEPT = new Map<string, Map<string, Kept>>();

/** 小滑杆标记：白底圆上两道杆。同一样还有批注标记的话，框里自己上下叠开。 */
const SKIN = `.mark[data-tone="tune"] .dot{display:block;width:20px;height:20px;border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.35);
background:radial-gradient(circle at 8px 7px,#2563eb 2px,transparent 2.5px),radial-gradient(circle at 12px 13px,#2563eb 2px,transparent 2.5px),linear-gradient(#2563eb,#2563eb) 4px 6.5px/12px 1px no-repeat,linear-gradient(#2563eb,#2563eb) 4px 12.5px/12px 1px no-repeat,#fff}`;

export function connectTune(chrome: Chrome, desk: Desk): () => void {
  const host = desk.caps.proposals;
  if (!host?.text) return () => {};
  const { page, comments, old, pointing, eye } = desk;
  let kept = KEPT.get(desk.scope);
  if (!kept) KEPT.set(desk.scope, (kept = new Map()));
  const panels = pagePanels({ host: host as typeof host & { text: NonNullable<typeof host.text> }, page, old, kept });
  /** 宿主每问一次给一份新的：这里留着同一份到它变了为止。 */
  let shelf = host.shelf();
  const listed = () => shelf?.panels ?? [];
  const stops = [
    host.onChange(() => {
      shelf = host.shelf();
      marks.again();
      places.again();
      offer();
    }),
  ];

  /** 画不画见 `slidersShown`。 */
  const marks = page.marks('tune', {
    draw: (shown: PageShown) => (slidersShown({ old: old.get().n, hidden: eye.get().hidden, pointing: pointing.get().on })
      ? tuneMarks(listed(), page.tools, shown.text).map(({ id, at }) => ({ id, at, look: 'mark' as const, tone: 'tune' }))
      : []),
    press: (id: string) => dock.open(id),
  });
  page.skin('tune', SKIN);
  /** 各块指着的东西现在在哪：小窗别盖着它。 */
  let where: ReadonlyMap<string, Placed | null> = new Map();
  const targetOf = (shown: { text: string }, id: string) => {
    const panel = listed().find((one) => one.id === id);
    return panel?.anchor ? page.tools.target(shown.text, panel.anchor).at : null;
  };
  const places = page.places('tune', {
    places: (shown: PageShown) => listed().flatMap(({ id }) => {
      const at = targetOf(shown, id);
      return at ? [{ id, at: at as Target }] : [];
    }),
    moved: (next) => void (where = next),
  });

  const source: TuneDockSource = {
    subscribe(watcher) {
      const own = [
        host.onChange(watcher),
        panels.subscribe(watcher),
        page.on('file', watcher),
        pointing.subscribe(watcher),
        comments.store.subscribe((state, before) => {
          if (state.threads !== before.threads || state.available !== before.available || state.recipients?.chosen !== before.recipients?.chosen) watcher();
        }),
      ];
      return () => {
        for (const stop of own) stop();
      };
    },
    shelf: () => shelf,
    selected() {
      const picked = pointing.get().picked;
      return new Set(picked ? panelsOn(listed(), page.tools, page.file().text, picked.anchor).map((panel) => panel.thread) : []);
    },
    proposal: (id) => host.list().find((one) => one.id === id),
    threads: () => comments.store.getState().threads,
    canEdit: () => true,
    canComment: () => comments.canComment(),
    version: () => host.version(),
    content: () => page.file().text,
    open(id) {
      // 看着旧版本时效果画不出来：先回到现在。
      old.now();
      return panels.open(id);
    },
    see: (id) => void host.see(id),
    redo: (id) => host.askRedo(id),
    recipient: () => comments.store.getState().recipients?.chosen,
    forget: panels.forget,
    wishDraft: localDrafts(`tune:${desk.scope}`),
    wishNumber: localDrafts(`tune-number:${desk.scope}`),
    async wish(words, operation) {
      const send = comments.prepareSend();
      let thread: CommentThread;
      try {
        thread = await desk.caps.comments!.create({ anchor: WHOLE_ARTIFACT, label: comments.labelOf(WHOLE_ARTIFACT), location: {}, text: words, wants: 'panel', operation });
      } catch {
        return false;
      }
      // 没送到的批注上看得出来，那一行给「再发一次」。
      await send?.(thread.id, operation);
      return true;
    },
    resend: (thread) => void comments.sendToAgent(thread),
    goThread(id) {
      const thread = comments.store.getState().threads.find((one) => one.id === id);
      if (thread) comments.show(thread);
    },
    avoid(id): Rect | null {
      const at = where.get(id);
      return at && !at.out ? { x: at.x, y: at.y, w: at.width, h: at.height } : null;
    },
    unsure: PAGE_WORDS.unsure,
  };

  const dock = connectTuneDock(chrome, source);
  /** 贴着选中的那一条问哪一处归哪块面板管；批注里的小卡片也靠它打开。清单或文件变了换一个对象再交，那边照新的画。 */
  const offer = (): void => desk.panels.offer({
    ...panelSource(listed, page.tools, () => page.file().text, (id) => dock.open(id)),
    title: () => listed().find((one) => one.id === dock.current())?.title ?? null,
  });
  offer();
  /** 换到哪一块、摆法变了：它说的那样东西不在眼前就滚过去（露着的框里不动）。 */
  let shown = '';
  const place = (): void => {
    const id = dock.current();
    const next = id ? `${id} ${chrome.layout.get().dock}` : '';
    if (next === shown) return;
    shown = next;
    if (!id) return;
    // 外框让出地方、网页量过新的大小以后再滚。
    requestAnimationFrame(() => {
      const at = dock.current() === id ? targetOf(page.file(), id) : null;
      if (at) void page.reveal(at as Target, { bottom: chrome.layout.get().covered.bottom });
    });
  };
  const redraw = (): void => marks.again();
  stops.push(chrome.state.subscribe(place), chrome.layout.subscribe(place), dock.watch(place), pointing.subscribe(redraw), old.subscribe(redraw), eye.subscribe(redraw));

  return () => {
    for (const stop of stops) stop();
    dock.destroy();
    panels.close();
    marks.stop();
    places.stop();
    page.skin('tune', '');
    desk.panels.offer(null);
  };
}
