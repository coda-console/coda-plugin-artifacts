// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 打开着的一份参数文件：把参数、正试着的效果、画面的状态、批注、在看的旧版本合成清单要画的样子，把清单和外框上点的交给各自的能力。
 * 清单不经 React；批注的卡片和列表是 React 画的（TalkView.tsx），叠在清单上面。
 */
import { agentReplies, followHref, latestReplied, LINK_PLACE_MISSING_MESSAGE, showMarksForComments } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { isComposingKey } from '@openartifactsai/ui/keys';
import type { AgentCapability, CarriedPanel, CommentsCapability, FocusCapability, HistoryCapability, LinksCapability, LiveCapability, PanelShelf, ParamsCapability, ParamValue, ProposalsCapability } from '@openartifactsai/runtime';
import type { TalkDesk } from '@openartifactsai/editor-kit/react';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { anchorOf, nameOfPlace } from './anchors.ts';
import type { Desk, DeskEvent, Wish } from './chrome/editor.ts';
import { connectPageFocus, type PageFocus } from './focus.ts';
import { createList, type Row, type Sheet } from './list.ts';
import type { OldParams, TuneVersions } from './old-version.ts';
import { tunePanels } from './panels.ts';
import { canPick, chosenPart, picking, stillThere, type Found } from './pointing.ts';
import { statusOf } from './status.ts';
import { stepOf } from './steps.ts';
import { createTalk, type Talk } from './talk.ts';
import { TalkView } from './TalkView.tsx';
import { offerPanels, type OfferedPanels } from './tune.ts';

export interface PageCaps {
  params: ParamsCapability;
  live: LiveCapability | null;
  history: HistoryCapability | null;
  proposals: ProposalsCapability | null;
  comments: CommentsCapability | null;
  agent: AgentCapability | null;
  links: LinksCapability | null;
  focus: FocusCapability | null;
}

export interface OpenPage {
  desk: Omit<Desk, 'subscribe'>;
  /** 外框里全部批注、显示批注标记要的。变了会叫 `onTalk`。 */
  talk(): ReturnType<TalkDesk['state']>;
  toggleTalk(open?: boolean): void;
  showLatestReply(): boolean;
  hideMarks(hidden: boolean): void;
  close(): void;
}

export const NO_TALK: ReturnType<TalkDesk['state']> = { available: false, ready: false, open: false, count: 0, replies: 0, hidden: false, marked: false };
const WAITING = '刚才采纳的还没弄清写进去没有，稍等再撤';
/** 点在没登记的地方，那句话留这么久（毫秒）。 */
const NOTHING_MS = 4000;
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function openPage(container: HTMLElement, caps: PageCaps, scope: string, versions: TuneVersions, touch: boolean, tell: (event: DeskEvent) => void, onTalk: () => void): OpenPage {
  const { params, live, history, proposals, links } = caps;
  const frame = document.createElement('div');
  frame.className = 'tn-frame';
  const over = document.createElement('div');
  over.className = 'tn-over';
  container.append(frame);
  const panels = proposals && tunePanels(proposals, params);
  /** 在看的那一版；`content` 为 `null` 是读不出来。 */
  let old: { content: OldParams | null } | null = null;
  /** 选中的几个；`from`：从画面里的哪样东西点过来的。 */
  let picked: readonly string[] = [];
  let from: string | undefined;
  /** 在画面里点到了什么。 */
  let found: Found | null = null;
  let forget: ReturnType<typeof setTimeout> | undefined;
  let talk: Talk | null = null;
  let offered: OfferedPanels | null = null;
  let focus: PageFocus | null = null;
  /** 面板清单：宿主每问一次给一份新的，这里留着同一份到它变了为止。 */
  let shelf: PanelShelf | null = proposals?.shelf() ?? null;
  /** 带到眼前过的那个改动：同一处只管一次，不和人抢着滚。 */
  let revealed = '';
  let editing = false;
  /** 边上有没有标记：行少了、面板采纳了都会变，外框的眼睛跟着。 */
  let marked = false;
  const say = (text: string): void => tell({ say: text });

  const set = (name: string, value: ParamValue): void => {
    try {
      params.set({ [name]: value });
    } catch (error) {
      say(`没有改成：${said(error)}`);
    }
  };
  const select = (names: readonly string[], origin?: string): void => {
    picked = names;
    from = origin;
    draw();
    tell('facts');
  };
  /** 链接指着这份文件里的一个参数（`#参数名`）：选中它、滚到看得见；没有这个参数就说一句。 */
  const goTo = (place: string): void => {
    const name = nameOfPlace(place);
    if (nowOf(name) === undefined) return void toast.add({ title: LINK_PLACE_MISSING_MESSAGE });
    if (old) versions.viewer.now();
    unfind();
    // 去内容上的一处：贴着的卡片让开。
    talk?.comments.store.getState().setActive(null);
    select([name]);
    list.reveal(name);
  };
  /** 点到的不算了；回答原来有没有。 */
  const unfind = (): boolean => {
    clearTimeout(forget);
    const had = found !== null;
    found = null;
    return had;
  };
  const choose = (at: number): void => {
    if (!found) return;
    found = { ...found, at };
    const part = chosenPart(found);
    const here = part ? part.keys.filter((name) => nowOf(name) !== undefined) : [];
    select(here, part?.name);
    if (here[0] !== undefined) list.reveal(here[0]);
  };
  const asking = (): boolean => live !== null && picking(live.state(), live.view);
  const askPicture = (on: boolean): void => {
    if (on) {
      unfind();
      select([]);
    }
    void (on ? live?.pick() : live?.unpick())?.catch((error: unknown) => say(said(error)));
  };
  const list = createList(frame, {
    touch,
    live: async (act) => {
      if (act.do === 'unpick') return askPicture(false);
      await (act.do === 'allow' ? live?.allow(act.port) : live?.deny(act.port))?.catch((error: unknown) => say(said(error)));
    },
    set,
    pick(name) {
      unfind();
      select(picked.length === 1 && picked[0] === name ? [] : [name]);
    },
    name: choose,
    press(mark) {
      unfind();
      select([]);
      talk?.press(mark);
    },
    blank() {
      if (unfind() || picked.length > 0) select([]);
    },
    say,
    editing(on) {
      editing = on;
      tell('facts');
    },
  });

  const nowOf = (name: string): ParamValue | undefined => (params.docs()[`keys/${name}`] as { value: ParamValue } | undefined)?.value;

  function rows(): Row[] {
    if (old) {
      const order = new Map(params.entries().map(([name], i) => [name, i]));
      const { comparing, differences } = versions.viewer.store.getState();
      const differs = new Set(comparing ? differences : []);
      const { content } = old;
      const then: Row[] = [...(content ?? [])].map(([name, value]) => (differs.has(name) ? { name, value, now: nowOf(name) ?? null } : { name, value }));
      const since: Row[] = content ? [...differs].filter((name) => !content.has(name)).map((name) => ({ name, value: '', none: true, now: nowOf(name)! })) : [];
      return [...then, ...since].sort((a, b) => (order.get(a.name) ?? Infinity) - (order.get(b.name) ?? Infinity) || 0);
    }
    const unread = new Set(live?.state()?.unread);
    const marks = talk?.marks();
    const more = (name: string): Partial<Row> => ({ ...(unread.has(name) ? { unread: true } : {}), ...(marks?.has(name) ? { mark: marks.get(name)! } : {}) });
    const effect = panels?.effect();
    if (!effect) return params.entries().map(([name, value]) => ({ name, value, ...more(name) }));
    const at = (name: string): ParamValue | null | undefined => {
      const doc = effect[`keys/${name}`];
      return doc === undefined ? undefined : doc === null ? null : (doc as { value: ParamValue }).value;
    };
    return params.entries().map(([name, value]) => {
      const to = at(name);
      return to === undefined ? { name, value, ...more(name) } : { name, value, to, ...more(name) };
    });
  }

  /** 从头一个起连着的几行合起来的那一块：贴着出的东西不压在它们身上。隔开的不算，不然会贴到不相干的行上。 */
  function around(names: readonly string[]): { x: number; y: number; w: number; h: number } | null {
    const boxes = names.flatMap((name) => list.rectOf(name) ?? []).sort((a, b) => a.top - b.top);
    const [first] = boxes;
    if (!first) return null;
    let { bottom } = first;
    for (const box of boxes) if (box.top <= bottom + 2) bottom = Math.max(bottom, box.bottom);
    return { x: first.x, y: first.y, w: first.width, h: bottom - first.top };
  }

  /** 贴着出的卡片跟着它说的那几行。 */
  const follow = (): void => {
    const box = old ? null : around(talk?.about() ?? []);
    const origin = frame.getBoundingClientRect();
    talk?.place(box && { left: box.x - origin.x, top: box.y - origin.y, width: box.w, height: box.h });
  };

  function draw(): void {
    const sheet: Sheet = {
      status: old || !live ? null : statusOf(live.state(), { view: live.view, picking: asking() ? { cancel: touch } : null, found }),
      rows: rows(),
      old: old !== null,
      picked: new Set(old ? picked : (talk?.about() ?? picked)),
      empty: old ? (old.content ? '这一版里没有参数' : versions.viewer.store.getState().error ?? '这一版读不出来') : params.ready() ? '这份文件里还没有参数' : '',
    };
    list.draw(sheet);
    const first = sheet.rows.find((one) => one.to !== undefined)?.name ?? '';
    if (first && first !== revealed) list.reveal(first);
    revealed = first;
    follow();
    focus?.moved();
    const has = (talk?.all().size ?? 0) > 0;
    if (has === marked) return;
    marked = has;
    onTalk();
  }

  let drawing = 0;
  const later = (): void => {
    drawing ||= requestAnimationFrame(() => {
      drawing = 0;
      draw();
    });
  };

  const stops = [
    params.onChange(({ mine, said: words }) => {
      later();
      tell('facts');
      if (mine) tell('changed');
      if (words) say(words);
    }),
    live?.onChange(() => {
      const was = found;
      if (found) found = stillThere(found, live.state());
      if (was && !found) unfind();
      if (was && !found && from !== undefined) select([]);
      later();
      tell('facts');
    }),
    live?.onPicked((parts) => {
      found = { parts, at: 0 };
      if (parts.length > 0) return choose(0);
      clearTimeout(forget);
      forget = setTimeout(() => {
        unfind();
        draw();
      }, NOTHING_MS);
      draw();
    }),
    panels?.onEffect(later),
    live?.onHome?.((message) => fromFloat(message)),
    proposals?.onChange(() => {
      shelf = proposals.shelf();
      later();
      tell('facts');
    }),
  ];

  const { comments } = caps;
  if (comments) {
    talk = createTalk({
      scope, comments, agent: caps.agent, history,
      useHistoryAvailable: () => versions.viewer.store((state) => state.available),
      preview: (n) => versions.viewer.show(n),
      has: (name) => nowOf(name) !== undefined,
      reveal: (name) => void list.reveal(name),
      shelf: () => shelf,
      openPanel: (id) => offered?.show(id),
      openLink: (href) => followHref(href, { links, dir: '', here: goTo, say: (message) => void toast.add(message) }),
      changed() {
        draw();
        tell('facts');
        onTalk();
      },
    });
    const { store } = talk.comments;
    stops.push(
      showMarksForComments(store, () => talk!.layout.getState().hidden, () => talk!.hide(false)),
      store.subscribe((state, before) => {
        if (state.listOpen !== before.listOpen || state.available !== before.available || state.listed !== before.listed) onTalk();
        const opened = (state.active !== null && state.active !== before.active) || (state.draft !== null && state.draft !== '' && state.draft !== before.draft);
        if (!opened) return;
        // 看着旧版本时在列表里点了一条：说的是现在的，回到现在的。
        if (old) versions.viewer.now();
        const row = talk!.about()?.find((name) => nowOf(name) !== undefined);
        if (row !== undefined) list.reveal(row);
        follow();
      }),
    );
  }
  // 面板挂在批注上：没有批注就没有面板。
  if (proposals && panels && comments && talk) {
    offered = offerPanels({
      scope, host: proposals, panels, capability: comments, comments: talk.comments,
      shelf: () => shelf,
      picked: () => (old ? [] : (talk!.about() ?? picked)),
      content: () => params.docs(),
      watch: (listener) => params.onChange(listener),
      leaveVersion: () => {
        if (old) versions.viewer.now();
      },
      rectOf: list.rectOf,
      unsure: params.words.unsure!,
      key: onKey,
    });
  }
  frame.append(over);
  const root = createRoot(over);
  const paint = (): void => {
    if (talk) root.render(createElement(TalkView, { talk, away: old !== null, scroll: (by: number) => page.scrollBy({ top: by, behavior: 'instant' }) }));
  };

  versions.open({
    now: nowOf,
    names: () => params.entries().map(([name]) => name),
    onNow: (listener) => params.onChange(listener),
    settle: () => params.settled(),
    set,
    show(content) {
      old = { content };
      unfind();
      if (asking()) askPicture(false);
      panels?.dismiss();
      talk?.comments.store.getState().setActive(null);
      paint();
      select([]);
    },
    hide() {
      old = null;
      paint();
      select([]);
    },
    say,
  }, history);

  /** 弹出去的浮窗收起了、停回来了：停着的取值接着用，那边做的也撤得了。 */
  function fromFloat({ act, ...carried }: CarriedPanel & { act: 'keep' | 'panel' | 'thread' }): void {
    if (carried.steps) params.merge(carried.steps);
    // 收起的时候这里正开着那一块：人正在这儿调，不动它。
    if (act !== 'keep' || panels?.carry().proposal !== carried.proposal) panels?.bring(carried);
    if (act === 'panel') offered?.show(carried.proposal ?? undefined);
    if (act !== 'thread') return;
    const about = proposals?.list().find((one) => one.id === carried.proposal)?.thread;
    const thread = talk?.comments.store.getState().threads.find((one) => one.id === about);
    if (thread) talk!.comments.show(thread);
  }

  const step = (which: 'undo' | 'redo'): void => {
    if (params[which]() === 'waiting') say(WAITING);
  };
  function send(wish: Wish): void {
    if (wish.do === 'done') return list.finish(true);
    // 改到一半的先写进去：撤销撤的就是它。
    list.finish(true);
    if (wish.do === 'pick') return askPicture(!asking());
    if (wish.do !== 'reload') return step(wish.do);
    void live?.reload().then((pages) => {
      if (pages === 0) say('没有画面接着');
    }, (error: unknown) => say(said(error)));
  }

  // 键盘顶上来时，清单底下多留出它盖住的那一截。
  const page = frame.querySelector<HTMLElement>('.tn-page')!;
  const view = window.visualViewport;
  const onKeyboard = (): void => {
    const up = touch && view !== null && view.scale < 1.02 && window.innerHeight - view.height - view.offsetTop > 80;
    // 底下停着面板时清单本来就短一截，只算盖住清单自己的。
    page.style.setProperty('--tn-keys', `${up ? Math.max(0, Math.round(page.getBoundingClientRect().bottom - view.height - view.offsetTop)) : 0}px`);
    const at = list.editing();
    if (at) list.reveal(at);
    focus?.moved();
  };
  view?.addEventListener('resize', onKeyboard);
  const onScroll = (): void => {
    follow();
    focus?.moved();
    if (picked.length > 0) tell('moved');
  };
  page.addEventListener('scroll', onScroll, { passive: true });
  function onKey(event: KeyboardEvent): void {
    // 看旧版本时：先放开选中的，再回到现在的。助手指着的排在最后。
    if (event.key === 'Escape' && !event.defaultPrevented && !isComposingKey(event)) {
      if (asking()) askPicture(false);
      else if (unfind() || picked.length > 0) select([]);
      else if (old) versions.viewer.now();
      else if (!focus?.dismiss()) return;
      event.preventDefault();
      return;
    }
    const which = old ? null : stepOf(event);
    if (!which) return;
    event.preventDefault();
    step(which);
  }
  window.addEventListener('keydown', onKey);
  stops.push(versions.viewer.store.subscribe((state, before) => {
    if (state.comparing !== before.comparing || state.differences !== before.differences) later();
  }));
  if (caps.focus) {
    focus = connectPageFocus({
      focus: caps.focus, frame, page, around,
      gapOf: list.gapOf,
      seen: list.seen,
      selected() {
        const about = old ? null : talk?.about();
        return about ? { keys: about } : { keys: picked, ...(from === undefined ? {} : { from }) };
      },
      version: () => (params.caughtUp() ? params.version() : null),
      old: () => versions.viewer.store.getState().viewing?.n ?? null,
      trying: () => panels?.trying() ?? null,
      typing: list.editing,
      go: (name) => void list.reveal(name),
    });
  }
  paint();
  draw();
  // 点链接换过来、带着位置的：到那个参数，只这一次。等提示层挂上再去：没有那个参数时说得出话。
  const wanted = links?.arrival();
  const arriving = wanted === undefined ? 0 : requestAnimationFrame(() => goTo(wanted));

  /** 选中的这几个上还没采纳的面板。 */
  const panelHere = (): string | null => {
    const marks = talk?.all();
    return picked.map((name) => marks?.get(name)).find((mark) => mark?.kind === 'tune')?.id ?? null;
  };
  return {
    talk() {
      if (!talk) return NO_TALK;
      const { available, listed, listOpen, threads } = talk.comments.store.getState();
      return { available, ready: listed, open: listOpen, count: threads.filter((one) => one.status === 'open').length, replies: agentReplies(threads), hidden: talk.layout.getState().hidden, marked: talk.all().size > 0 };
    },
    toggleTalk: (open) => talk?.comments.store.getState().setListOpen(open ?? !talk.comments.store.getState().listOpen),
    showLatestReply() {
      const thread = latestReplied(talk?.comments.store.getState().threads ?? []);
      if (!thread || talk!.comments.isWhole(thread)) return false;
      talk!.comments.show(thread);
      return true;
    },
    hideMarks: (hidden) => talk?.hide(hidden),
    desk: {
      facts() {
        if (!params.ready()) return null;
        const state = live?.state() ?? null;
        return { undo: params.canUndo() !== false, redo: params.canRedo() !== false, reload: (state?.pages ?? 0) > 0, editing, pick: asking() ? 'asking' : canPick(state) ? 'ready' : 'none' };
      },
      send,
      picked() {
        const [name] = picked;
        if (name === undefined) return null;
        if (old) return old.content ? { old: true, same: nowOf(name) === old.content.get(name) } : null;
        // 正在改值、开着卡片：它们占着这一行。
        return editing || talk?.about() || !talk ? null : { old: false, panel: panelHere() };
      },
      rect: () => around(picked),
      restore() {
        if (picked[0] !== undefined) void versions.viewer.restorePart(picked[0]);
      },
      say() {
        const anchor = anchorOf({ keys: picked, ...(from === undefined ? {} : { from }) });
        unfind();
        picked = [];
        from = undefined;
        talk?.say(anchor);
      },
      panel() {
        const id = panelHere();
        if (id !== null) offered?.show(id);
      },
      async popOut() {
        if (!live?.float) return false;
        const steps = await params.steps();
        return live.float({ ...(panels?.carry() ?? { proposal: null, inputs: null }), steps }).then(() => true, () => false);
      },
      settle() {
        const at = list.editing() ?? revealed;
        if (at) list.reveal(at);
      },
    },
    close() {
      cancelAnimationFrame(drawing);
      cancelAnimationFrame(arriving);
      clearTimeout(forget);
      if (asking()) void live?.unpick().catch(() => {});
      focus?.stop();
      list.destroy();
      view?.removeEventListener('resize', onKeyboard);
      window.removeEventListener('keydown', onKey);
      for (const stop of stops) stop?.();
      versions.close();
      offered?.stop();
      talk?.stop();
      panels?.close();
      // 当场卸：换到另一份时，外壳接着就清整页，提示层挂在 body 上的那一块也在里面。
      root.unmount();
      frame.remove();
    },
  };
}
