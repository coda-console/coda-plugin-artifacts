// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 弹出去的那块「调整」：Coda 的浮窗，在它自己的一页里，浮在画面上面。人看着画面拖，参数页关了它照样在。
 *
 * - 一张卡片：头上是画面的灯、面板的名字（几块就是一排）、「在画面里选」、停回去（Mac）、关；画面有话要说时多一行；底下是那一块面板。
 * - 在画面里选：按了以后卡片缩成一条「在画面里点一下」，让开画面；点到了再展开，写着点到的是什么，管它的控件描出来，
 *   这一块没有控件的参数列成「名字 值」。这一块一个都不管、别的一块管，就换到那一块。
 * - iPhone 的浮窗没有键盘：要打字的控件只写着值。
 * - 点了关、停回去、去看批注，那一刻起就不动了：带走的是那时候的数，交接完才收；那一页没开着（或没说成）才接着能用。
 * - 刚采纳的能就地退掉：没有要还原的时候，「还原」那颗的位置是「撤销」，和 ⌘Z 同一条路。这里没有底边那一条。
 *
 * 窗口放哪、哪里接点按、怎么跟着手挪归宿主（plugin/view/host/float-window.mjs），它认卡片上的 data-float-card 和 data-float-grip。
 * 同一份面板、同一套规矩：开哪一块在 editor-kit 的 tune/dock.ts，取值和采纳在 panels.ts，画面那一行在 status.ts。
 */
import type { Block, ChromeState } from '@openartifactsai/editor-kit/chrome';
import { TuneBlock } from '@openartifactsai/editor-kit/react';
import { connectHost } from '@openartifactsai/editor-kit/session';
import { tuneDock, type TuneBody, type TuneDock } from '@openartifactsai/editor-kit/tune';
import type { CarriedPanel, CommentThread, CommentsCapability, LiveCapability, ParamsCapability, ParamValue, ProposalsCapability } from '@openartifactsai/runtime';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { useReducer, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { keysOf } from './anchors.ts';
import { tunePanels, type TunePanels } from './panels.ts';
import { canPick, chosenPart, panelFor, picking, stillThere, type Found } from './pointing.ts';
import { statusOf, type Status, type StatusAct } from './status.ts';
import { stepOf } from './steps.ts';
import { dockPanel } from './tune.ts';

/** 宿主给的：带来的面板和取值，和怎么走。 */
export interface FloatHost extends CarriedPanel {
  phone: boolean;
  /** 画出来了；开不成。 */
  shown(): void;
  failed(error: unknown): void;
  /** 回参数页（停回去、去看那条批注）；那一页没开着回 `false`，浮窗留着。 */
  back(act: 'panel' | 'thread', carried: CarriedPanel): Promise<boolean>;
  close(carried: CarriedPanel): void;
}

interface Caps {
  params: ParamsCapability;
  proposals: ProposalsCapability;
  live: LiveCapability | null;
  comments: CommentsCapability | null;
}

const SAID_MS = 4000;
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

interface Model {
  ready(): boolean;
  body(): TuneBody;
  dock: TuneDock;
  /** 人在面板上能做的几样；正在走的时候都不算。 */
  hands: Pick<TuneDock, 'input' | 'preset' | 'adopt' | 'reset' | 'redo' | 'resend'>;
  /** 点了要走，还在交接。 */
  leaving(): boolean;
  face(): { tabs: NonNullable<Block['tabs']>; current: string | undefined };
  status(): Status & { quiet: boolean };
  act(act: StatusAct): void;
  asking(): boolean;
  /** 在画面里选：能不能选、按了。 */
  pickable(): boolean;
  pick(on: boolean): void;
  parts(): { names: readonly string[]; at: number } | null;
  choose(at: number): void;
  lit(): ReadonlySet<string>;
  /** 点到的里面，这一块没有控件的参数。 */
  others(): { name: string; value: ParamValue }[];
  said(): string | null;
  tab(id: string): void;
  back(act: 'panel' | 'thread'): void;
  close(): void;
  /** Esc：先收在选的、点到的。 */
  escape(): boolean;
  /** 下一次撤销退的就是这一块的采纳，控件也都停着没动：给「撤销」。 */
  undoable(): boolean;
  undo(): void;
  /** 撤销、重做的键。 */
  key(event: KeyboardEvent): void;
  watch(changed: () => void): () => void;
  stop(): void;
}

function model({ params, proposals, live, comments }: Caps, host: FloatHost): Model {
  const panels: TunePanels = tunePanels(proposals, params);
  panels.bring(host);
  if (host.steps) params.merge(host.steps);
  /** 带回去的：停着的取值，和撤销的步子。 */
  const carried = async (): Promise<CarriedPanel> => {
    const steps = await params.steps();
    return { ...panels.carry(), steps };
  };
  const watchers = new Set<() => void>();
  const panelChanged = new Set<() => void>();
  let queued = 0;
  const changed = (): void => {
    queued ||= requestAnimationFrame(() => {
      queued = 0;
      for (const watcher of [...watchers]) watcher();
    });
  };

  // 外框在这里只剩「调整」这一块，一直开着。
  let block: Block | null = null;
  const state: ChromeState = { layer: null, block: 'tune', popped: true, reviewing: false, away: false, tucked: false };
  const never = (): (() => void) => () => {};
  let threads: readonly CommentThread[] = [];
  const dock = tuneDock({
    assistant() {},
    block(_id, next) {
      block = next;
      changed();
    },
    open: (_id, tab) => void (tab !== undefined && block?.pick?.(tab)),
    went() {},
    motion: { swiped() {}, tapped() {}, hold() {}, aside() {} },
    state: { get: () => state, subscribe: never },
  }, {
    subscribe(listener) {
      panelChanged.add(listener);
      const stops = [proposals.onChange(listener), params.onChange(listener)];
      return () => {
        panelChanged.delete(listener);
        for (const stop of stops) stop();
      };
    },
    shelf: () => proposals.shelf(),
    selected: () => new Set(proposals.list().filter((one) => one.id === host.proposal).map((one) => one.thread)),
    proposal: (id) => proposals.list().find((one) => one.id === id),
    threads: () => threads,
    canEdit: () => true,
    canComment: () => false,
    version: () => proposals.version(),
    content: () => params.docs(),
    open: (id) => dockPanel(proposals, panels, id, () => {
      for (const listener of [...panelChanged]) listener();
    }),
    see: (id) => void proposals.see(id),
    redo: (id) => proposals.askRedo(id),
    forget: panels.forget,
    wish: async () => false,
    resend() {},
    goThread() {},
    unsure: params.words.unsure!,
  }, never);

  let found: Found | null = null;
  let lit: ReadonlySet<string> = new Set();
  let note: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 说一句、点在没登记的地方：过一会儿自己收。 */
  const later = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      note = null;
      if (found?.parts.length === 0) found = null;
      changed();
    }, SAID_MS);
  };
  const say = (text: string): void => {
    note = text;
    later();
    changed();
  };
  const failed = (error: unknown): void => say(words(error));
  const nowOf = (name: string): ParamValue | undefined => {
    const changes = panels.effect();
    const doc = changes && Object.hasOwn(changes, `keys/${name}`) ? changes[`keys/${name}`] : params.docs()[`keys/${name}`];
    return (doc as { value: ParamValue } | null | undefined)?.value;
  };
  const unfind = (): boolean => {
    const had = found !== null;
    found = null;
    lit = new Set();
    return had;
  };
  const choose = (at: number): void => {
    if (!found) return;
    found = { ...found, at };
    const keys = chosenPart(found)?.keys ?? [];
    lit = new Set(keys);
    const listed = proposals.list();
    const all = (proposals.shelf()?.panels ?? []).map(({ id, thread }) => ({
      id, controls: listed.find((one) => one.id === id)?.controls.map((one) => one.id) ?? [], about: keysOf(threads.find((one) => one.id === thread)?.anchor ?? ''),
    }));
    const to = panelFor(keys, all, dock.current());
    if (to !== null && to !== dock.current()) dock.open(to);
    changed();
  };
  const asking = (): boolean => live !== null && picking(live.state(), live.view);
  const pick = (on: boolean): void => {
    if (on) unfind();
    note = null;
    changed();
    void (on ? live?.pick() : live?.unpick())?.catch(failed);
  };

  let leaving = false;
  /** 正在走的时候不算。 */
  const free = <A extends unknown[]>(run: (...args: A) => void) => (...args: A): void => {
    if (!leaving) run(...args);
  };
  /** 走：先停手，再看带走什么。`hand` 回答 false 是没走成。 */
  const go = (hand: (all: CarriedPanel) => unknown): void => {
    const stay = (): void => {
      leaving = false;
      changed();
    };
    leaving = true;
    changed();
    void carried().then(hand).then((gone) => {
      if (gone !== false) return;
      stay();
      say('参数页没开着，先在会话里打开它');
    }, (error: unknown) => {
      stay();
      failed(error);
    });
  };

  const step = (which: 'undo' | 'redo'): void => {
    if (params[which]() === 'waiting') say('刚才采纳的还没弄清写进去没有，稍等再撤');
  };
  const undoable = (): boolean => {
    const body = dock.body();
    return body.kind === 'panel' && !body.busy && !body.canReset && params.undoes() === body.id;
  };

  const readThreads = (next: readonly CommentThread[]): void => {
    threads = next;
    changed();
  };
  void comments?.list().then(readThreads, () => {});
  const stops = [
    dock.watch(changed),
    params.onChange(({ said }) => said && say(said)),
    panels.onEffect(changed),
    comments?.onChange(readThreads),
    live?.onChange(() => {
      if (found) found = stillThere(found, live.state());
      if (!found) unfind();
      changed();
    }),
    live?.onPicked((parts) => {
      if (leaving) return;
      found = { parts, at: 0 };
      if (parts.length > 0) return choose(0);
      later();
      changed();
    }),
  ];

  return {
    ready: () => params.ready() && proposals.shelf() !== null,
    dock,
    hands: {
      input: free(dock.input), preset: free(dock.preset), adopt: free(dock.adopt), reset: free(dock.reset), redo: free(dock.redo), resend: free(dock.resend),
    },
    leaving: () => leaving,
    body() {
      const body = dock.body();
      return body.kind === 'empty' ? { ...body, wish: null, readOnly: true } : body;
    },
    face: () => ({ tabs: block?.tabs ?? [], current: block?.current }),
    status() {
      const now = live?.state() ?? null;
      const status = statusOf(now, { ...(live ? { view: live.view } : {}), found: found?.parts.length === 0 ? found : null });
      return { ...status, quiet: status.kind === 'wait' || (status.kind === 'on' && found?.parts.length !== 0 && !(now?.trying && now.tryingBy !== live?.view)) };
    },
    act: free((act) => {
      if (act.do === 'unpick') return pick(false);
      void (act.do === 'allow' ? live?.allow(act.port) : live?.deny(act.port))?.catch(failed);
    }),
    asking,
    pickable: () => canPick(live?.state() ?? null),
    pick: free(pick),
    parts: () => (found && found.parts.length > 0 ? { names: found.parts.map((one) => one.name), at: found.at } : null),
    choose: free((at) => {
      // 再点一次亮着的那个：不看了。
      if (found?.at === at) unfind();
      else choose(at);
      changed();
    }),
    lit: () => lit,
    others() {
      const controls = new Set(proposals.list().find((one) => one.id === dock.current())?.controls.map((one) => one.id));
      return [...lit].filter((name) => !controls.has(name)).flatMap((name) => {
        const value = nowOf(name);
        return value === undefined ? [] : [{ name, value }];
      });
    },
    said: () => note,
    tab: free((id) => {
      unfind();
      dock.open(id);
      changed();
    }),
    back: free((act) => go((all) => host.back(act, all))),
    close: free(() => go(host.close)),
    escape() {
      if (leaving) return false;
      if (asking()) pick(false);
      else if (unfind()) changed();
      else return false;
      return true;
    },
    undoable,
    undo: free(() => step('undo')),
    key: free((event) => {
      const which = stepOf(event);
      if (!which) return;
      event.preventDefault();
      step(which);
    }),
    watch(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    stop() {
      cancelAnimationFrame(queued);
      clearTimeout(timer);
      watchers.clear();
      for (const stop of stops) stop?.();
      if (asking()) void live?.unpick().catch(() => {});
      dock.destroy();
      panels.close();
    },
  };
}

const icon = (inner: ReactNode): ReactNode => <svg viewBox="0 0 24 24" aria-hidden="true">{inner}</svg>;
const PICK = icon(<><circle cx="12" cy="12" r="5.5" /><path d="M12 3v5M12 16v5M3 12h5M16 12h5" /></>);
const DOCK = icon(<><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M14.5 4.5v15" /></>);
const CLOSE = icon(<path d="M6 6l12 12M18 6L6 18" />);

const shownAs = (value: ParamValue): string => (value === true ? '开' : value === false ? '关' : value === '' ? '空着' : String(value));

function Card({ of, phone }: { of: Model; phone: boolean }): ReactNode {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => of.watch(redraw), [of]);
  const status = of.status();
  const asking = of.asking();
  const { tabs, current } = of.face();
  const parts = of.parts();
  const others = of.others();
  const line = of.said() ?? (status.quiet ? null : status.text);
  const { dock, hands } = of;
  const body = of.body();
  const panel = body.kind === 'panel' ? body.id : null;
  // 按着的时候换成了别的一块：手上那一下还是原来那块的，不写到新的上面。
  const input = (id: string, value: unknown): void => { if (panel !== null && dock.current() === panel) hands.input(id, value); };
  return (
    <section className="tf-card" data-float-card="" data-kind={status.kind} data-asking={asking || undefined} aria-label="调整" inert={of.leaving()}>
      {asking ? (
        <div className="tf-ask" data-float-grip="" role="status">
          <i className="tf-lamp" />
          <span className="tf-text">在画面里点一下</span>
          <button type="button" className="tf-act tf-soft" data-id="unpick" onClick={() => of.pick(false)}>取消</button>
        </div>
      ) : null}
      {/* 在选的时候只是藏着：滚到哪、正拖到哪都还在。 */}
      <div className="tf-all" hidden={asking}>
        <header className="tf-head" data-float-grip="">
          <i className="tf-lamp" role="img" aria-label={status.kind === 'on' ? '画面接上了' : status.text || '画面还没接上'} />
          {tabs.length > 1 ? (
            <div className="tf-tabs" role="tablist">
              {tabs.map((tab) => (
                <button key={tab.id} type="button" role="tab" data-id={tab.id} aria-selected={tab.id === current} onClick={() => of.tab(tab.id)}>{tab.done ? `${tab.label} ✓` : tab.label}</button>
              ))}
            </div>
          ) : <span className="tf-title">{tabs[0]?.label ?? '调整'}</span>}
          {of.pickable() ? <button type="button" className="tf-icon" data-id="pick" aria-label="在画面里选" title="在画面里选" onClick={() => of.pick(true)}>{PICK}</button> : null}
          {phone ? null : <button type="button" className="tf-icon" data-id="back" aria-label="停回右边" title="停回右边" onClick={() => of.back('panel')}>{DOCK}</button>}
          <button type="button" className="tf-icon" data-id="close" aria-label="关掉" title="关掉" onClick={of.close}>{CLOSE}</button>
        </header>
        <div className="tf-line" role="status" hidden={!line}>
          <span className="tf-text">{line}</span>
          {of.said() ? null : status.acts.map((act) => (
            <button key={act.do} type="button" className={`tf-act tf-${act.look}`} data-live={act.do} onClick={() => of.act(act)}>{act.label}</button>
          ))}
        </div>
        {parts ? (
          <div className="tf-found">
            <div className="tf-parts" role="group" aria-label="在画面里点到的">
              {parts.names.map((name, at) => <button key={name} type="button" className="tf-part" aria-pressed={at === parts.at} onClick={() => of.choose(at)}>{name}</button>)}
            </div>
            {others.length > 0 ? (
              <dl className="tf-others">{others.map(({ name, value }) => <div key={name}><dt>{name}</dt><dd>{shownAs(value)}</dd></div>)}</dl>
            ) : null}
          </div>
        ) : null}
        <TuneBlock
          body={body}
          lit={of.lit()}
          typing={!phone}
          onInput={input}
          onPreset={hands.preset}
          onAdopt={hands.adopt}
          onReset={hands.reset}
          {...(of.undoable() ? { onUndo: of.undo } : {})}
          onRedo={hands.redo}
          onWish={dock.wish}
          onWishText={dock.writeWish}
          onResend={hands.resend}
          {...(phone ? {} : { onThread: () => of.back('thread') })}
          onKeyDown={(event) => of.key(event.nativeEvent)}
          onEscape={of.escape}
        />
      </div>
    </section>
  );
}

export function mountFloat(container: HTMLElement, host: FloatHost): () => void {
  let mounted = true;
  let stop = (): void => {};
  void connectHost(['params', 'live', 'proposals', 'comments'], null).then(({ caps: { params, live, proposals, comments } }) => {
    if (!mounted) return;
    if (!params || !proposals) throw new Error('宿主没有给这份参数文件。');
    const of = model({ params, live, proposals, comments }, host);
    const root = createRoot(container);
    const draw = (): void => {
      if (!of.ready()) return;
      waiting();
      root.render(<Card of={of} phone={host.phone} />);
      host.shown();
    };
    const waiting = of.watch(draw);
    draw();
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isComposingKey(event)) return;
      if (event.key !== 'Escape') of.key(event);
      else if (of.escape()) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    stop = () => {
      window.removeEventListener('keydown', onKey);
      of.stop();
      queueMicrotask(() => root.unmount());
    };
  }).catch(host.failed);
  return () => {
    mounted = false;
    stop();
  };
}
