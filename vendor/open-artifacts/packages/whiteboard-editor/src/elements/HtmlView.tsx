// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。看旧版本时嵌入的网页存不了状态。跑不起来时显示替身，跑之前先记一笔（embed-start.ts、embed-still.ts）。见 vendor/open-artifacts/CHANGES.md。
/**
 * The view of an HTML embed: a small tab with the page's title above a
 * card that runs the HTML in a sandboxed frame (see `embed.ts`).
 *
 * The frame takes pointer events only while the embed is "live": selected
 * alone with the select tool. Otherwise presses fall through to the board,
 * so an embed moves and selects like any element. While its source is
 * being edited, a monospace editor replaces the frame.
 *
 * 框跑起来之前、跑不起来的地方，画的是替身（`embed-still.ts`）：同一份网页净化后的静态样子，下面一行小字说为什么没在跑。
 * 什么时候跑、上次没跑完的先不跑，见 `embed-start.ts`。
 *
 * The frame and the board keep in touch over the bootstrap's private port
 *:
 * - the keyboard: the frame may hold it after a press inside it or Enter
 *   on it (`embed-control.ts`), and only then does its page get typing,
 *   paste and drops; Escape inside it comes back to the board
 *   (keeping it selected when Enter had entered it). Focus it takes
 *   otherwise is taken back, and the third time the embed is stopped, with
 *   a "Run it again" button;
 * - a heartbeat: a frame that stops answering is hidden, and stopped when
 *   it stays silent. Beats are not counted while the page is hidden (the
 *   browser may pause the frame then).
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { MAX_HTML_CHARS, htmlDocumentTitle, type HtmlElement } from '@openartifactsai/whiteboard-core';
import { announce, notify } from '../services/announce.ts';
import { canEditBoard } from '../services/actions.ts';
import { updateElements } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { useColorScheme } from '../state/theme.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { editTextActionLabel } from './describe.ts';
import {
  buildEmbedSrcdoc,
  canRunEmbedAgain,
  createFloodGuard,
  createHeartbeat,
  createKeyboardGuard,
  createStateSaver,
  type EmbedStateWrite,
  embedKeyboardStopMessage,
  embedStopHint,
  EMBED_FOCUS_SETTLE_MS,
  EMBED_HEARTBEAT_MS,
  EMBED_STOP_MESSAGES,
  isEmbedPortOffer,
  isEmbedSaveMessage,
  readEmbedPortMessage,
  type EmbedBoardMessage,
  type EmbedStateMessage,
  type EmbedStopReason,
} from './embed.ts';
import { embedStopFor, focusBoardHome, registerEmbedFrame, runEmbedAgain, stopEmbed, useEmbedStops } from './embed-control.ts';
import { askFrames, embedKey, FRAMES_MS, mayRunCode, starter, useFrames, useStarts } from './embed-start.ts';
import { drawStill, readEmbedPage, wireStill, type EmbedPage } from './embed-still.ts';
import { useItemProps } from './item.tsx';
import { rotationStyle, type ViewStyle } from './style.ts';
import { TextEditor, useEditing, writeElementText } from './TextEditor.tsx';

/** How often a frame looks whether it holds the keyboard, ms. */
const FOCUS_POLL_MS = 100;

/** Whether an embed takes pointer events: selected alone, with the select tool. */
function useIsLive(id: HtmlElement['id']): boolean {
  const alone = useSelection((state) => state.ids.length === 1 && state.ids[0] === id);
  const selecting = useTool((state) => effectiveTool(state) === 'select' && !state.commentMode);
  return alone && selecting;
}

/** Whether an embed is live right now (read outside React). */
function isLiveNow(id: HtmlElement['id']): boolean {
  const ids = useSelection.getState().ids;
  const tool = useTool.getState();
  return ids.length === 1 && ids[0] === id && effectiveTool(tool) === 'select' && !tool.commentMode;
}

/** Writes embeds' states for everyone, in one change (not an undo step). */
function writeEmbedStates(writes: readonly EmbedStateWrite[]): void {
  const states = new Map(writes);
  updateElements(states.keys(), (element) => {
    const state = states.get(element.id);
    return element.type === 'html' && state !== undefined && element.state !== state ? { ...element, state } : element;
  }, { history: false });
}

/** The board's one saver of embed states. */
const embedStates = createStateSaver(writeEmbedStates);

/** Writes the states embeds have saved and that still wait. */
export const flushEmbedStates = (): void => embedStates.flush();

/** An HTML embed (see the module comment). */
export const HtmlView = memo(function HtmlView({ element }: { element: HtmlElement }) {
  const item = useItemProps(element);
  const editing = useEditing(element.id, 'element');
  const live = useIsLive(element.id);
  const title = htmlDocumentTitle(element.html) ?? '嵌入内容';
  const style: ViewStyle = { left: element.x, top: element.y, width: element.w, height: element.h, ...rotationStyle(element) };
  return (
    <div {...item} className="wb-el wb-html" style={style} {...(live ? { 'data-wb-live': '' } : {})}>
      <div className="wb-html-tab" title={title}>
        {title}
      </div>
      <div className="wb-html-card">
        {editing ? (
          <TextEditor
            target={editing}
            value={element.html}
            onChange={(text) => writeElementText(element.id, text)}
            cap={MAX_HTML_CHARS}
            label={editTextActionLabel(element)}
            hint="<!doctype html>…"
            className="wb-edit-mono"
          />
        ) : (
          <EmbedCard element={element} title={title} />
        )}
      </div>
    </div>
  );
});

/** 框的底下、替身里点到的网页链接：交给系统的浏览器。 */
async function openOutside(url: string): Promise<void> {
  const runtime = (globalThis as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts;
  const links = (await runtime?.use('links').catch(() => null)) as { open(url: string): Promise<void> } | null | undefined;
  await links?.open(url).catch((error: unknown) => notify('打不开这个链接', error instanceof Error ? error.message : String(error)));
}

/** 替身（见 `embed-still.ts`）。`onDrawn(empty)`：画完了，是不是一个字、一张图都没有。 */
function StillEmbed({ page, element, onDrawn }: { page: EmbedPage; element: HtmlElement; onDrawn: (empty: boolean) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const scheme = useColorScheme();
  useLayoutEffect(() => {
    if (host.current) onDrawn(drawStill(host.current, page, { width: element.w, height: element.h }).empty);
  }, [page, scheme, element.w, element.h, onDrawn]);
  useEffect(() => wireStill(host.current!, (url) => void openOutside(url)), []);
  return <div ref={host} className="wb-html-still" />;
}

/** 一张网页卡片：能跑就跑，跑起来之前和跑不起来时是替身；下面一行小字只在有话说时出。 */
function EmbedCard({ element, title }: { element: HtmlElement; title: string }) {
  const { id, html } = element;
  const page = useMemo(() => readEmbedPage(html), [html]);
  const key = useMemo(() => embedKey(html), [html]);
  const code = useMemo(() => mayRunCode(html), [html]);
  const frames = useFrames((state) => state.frames);
  const start = useStarts((state) => state.starts.get(key));
  const stopped = useEmbedStops((state) => embedStopFor(state.stops, id, html));
  // 跑起来的、或者等了一阵没动静的是哪一份内容。
  const [seen, setSeen] = useState<{ key: string; alive: boolean } | null>(null);
  const [empty, setEmpty] = useState(false);
  useEffect(askFrames, []);
  useEffect(() => {
    if (code && frames === 'yes') starter().want(key);
  }, [code, frames, key]);

  if (stopped !== undefined) return <StoppedEmbed id={id} reason={stopped} />;
  const run = frames === 'yes' && (!code || start === 'go');
  const alive = run && seen?.key === key && seen.alive;
  const held = start === 'held' && !run;
  const why = alive ? undefined
    : held ? '上次打开时卡住过，这次先没跑'
      : start === 'offline' ? '后台没回应，先没跑'
        : page.scripted && (frames === 'no' || (seen?.key === key && !seen.alive)) ? '这里还跑不了脚本' : undefined;
  const missing = page.outside > 0 ? `有 ${page.outside} 个外部文件没加载` : undefined;
  const words = [why, alive || why !== undefined || frames === 'no' ? missing : undefined].filter(Boolean).join('，') || undefined;
  return (
    <>
      <div className="wb-html-body">
        {run ? <EmbedFrame element={element} title={title} shown={alive} onStart={(up) => setSeen({ key, alive: up })} startKey={key} /> : null}
        {alive ? null : <StillEmbed page={page} element={element} onDrawn={setEmpty} />}
      </div>
      {words !== undefined ? (
        <div className="wb-html-note" role="note" {...(empty && !alive ? { 'data-wb-only': '' } : {})}>
          <span>{words}</span>
          {held ? (
            <button
              type="button"
              className="wb-html-again"
              data-no-pan=""
              onPointerDown={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              onClick={() => starter().force(key)}
            >
              仍要运行
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** What a stopped embed shows instead of its frame. */
function StoppedEmbed({ id, reason }: { id: HtmlElement['id']; reason: EmbedStopReason }) {
  const hint = embedStopHint(reason);
  const again = canRunEmbedAgain(reason);
  return (
    <div className="wb-html-stopped" role="note">
      <div>
        <strong>嵌入内容已停止运行。</strong> {EMBED_STOP_MESSAGES[reason]}
        {hint !== undefined ? ` ${hint}` : null}
      </div>
      {again ? (
        <button
          type="button"
          className="wb-html-again"
          data-no-pan=""
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={() => runEmbedAgain(id)}
        >
          <RotateCw size={14} aria-hidden="true" />
          重新运行
        </button>
      ) : null}
    </div>
  );
}

/** The sandboxed frame of an embed, bridged to the board's copy of its state and guarded (see the module comment). */
function EmbedFrame({ element, title, shown, onStart, startKey }: {
  element: HtmlElement;
  title: string;
  /** 跑起来了，看得见。 */
  shown: boolean;
  /** 跑起来了（true），或者等了一阵没动静（false）。 */
  onStart: (up: boolean) => void;
  startKey: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { id, html } = element;
  const [silent, setSilent] = useState(false);
  const started = useRef(onStart);
  started.current = onStart;
  // The state at the time the HTML (re)loads; later changes are posted to the frame.
  const stateRef = useRef(element.state);
  const srcdoc = useMemo(() => buildEmbedSrcdoc(html, stateRef.current), [html]);

  // A layout effect, so the listeners are in place before the frame's bootstrap can post its port.
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return undefined;
    setSilent(false);
    const flood = createFloodGuard();
    const guard = createKeyboardGuard();
    const heartbeat = createHeartbeat();
    let port: MessagePort | null = null;
    let loads = 0;
    let ended = false;
    // 口子没来：当它起不来，替身留着；晚来了照样算。口子来了、载入完了才换上，免得闪一下白。
    let waiting = setTimeout(() => started.current(false), FRAMES_MS);
    const up = (): void => {
      clearTimeout(waiting);
      if (!ended && port !== null) started.current(true);
    };
    /** Whether Enter (not a press) handed the frame the keyboard. */
    let enteredByKey = false;
    let looking: ReturnType<typeof setTimeout> | undefined;
    /** Whether this page had focus the last time the frame did not hold it. */
    let inPage = document.hasFocus();
    /** What last lost focus on this page (not a frame), since the last look. */
    let lastFocusOut: HTMLElement | SVGElement | null = null;

    const holds = (): boolean => document.activeElement === node;

    /** Tells the frame it was entered or left: typing, paste and drops reach its page only while entered. */
    const tellEntered = (enter: boolean): void => {
      if (ended || port === null) return;
      const message: EmbedBoardMessage = { enter };
      port.postMessage(message);
    };

    /** Takes the keyboard back: to what had it, else the board, or the host page when this page did not have it. */
    const takeBack = (previous: HTMLElement | SVGElement | null, wasInPage: boolean): void => {
      if (!holds()) return;
      if (!wasInPage && window.top !== window) {
        try {
          window.top?.focus();
        } catch {
          /* The host page may refuse. */
        }
        if (holds()) node.blur();
        return;
      }
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      if (holds()) focusBoardHome();
      if (holds()) node.blur();
    };

    const stop = (reason: EmbedStopReason): void => {
      if (ended) return;
      ended = true;
      const hadKeyboard = holds();
      stopEmbed(id, html, reason);
      if (hadKeyboard) focusBoardHome();
      if (reason === 'keyboard') announce(embedKeyboardStopMessage(htmlDocumentTitle(html)));
    };

    /** The frame took the keyboard without leave: judge it in a moment (a press may still be on its way). */
    const look = (): void => {
      if (looking !== undefined) return;
      const previous = lastFocusOut;
      const wasInPage = inPage;
      looking = setTimeout(() => {
        looking = undefined;
        if (ended) return;
        const verdict = guard.settle(performance.now());
        if (verdict === 'keep') return;
        takeBack(previous, wasInPage);
        if (verdict === 'stop') stop('keyboard');
      }, EMBED_FOCUS_SETTLE_MS);
    };

    const check = (): void => {
      if (ended) return;
      if (holds()) {
        if (!guard.owner) look();
      } else {
        if (document.hasFocus()) guard.left(performance.now());
        inPage = document.hasFocus();
      }
      lastFocusOut = null;
    };

    /** Escape inside the frame: back to the board (still selected when Enter had entered it). */
    const leave = (): void => {
      guard.release();
      tellEntered(false);
      const selection = useSelection.getState();
      if (!enteredByKey && selection.ids.length === 1 && selection.ids[0] === id) selection.clear();
      enteredByKey = false;
      focusBoardHome();
    };

    const onPortMessage = (event: MessageEvent): void => {
      if (ended) return;
      if (flood.hit()) {
        stop('flooded');
        return;
      }
      const message = readEmbedPortMessage(event.data);
      if (message === undefined) return;
      if (message.kind === 'press') {
        if (guard.pressed(message.age, isLiveNow(id), performance.now())) enteredByKey = false;
      } else if (message.kind === 'key') leave();
      else if (heartbeat.echo(message.n)) setSilent(false);
    };

    const onMessage = (event: MessageEvent): void => {
      if (ended || event.source !== node.contentWindow) return;
      if (flood.hit()) {
        stop('flooded');
        return;
      }
      if (isEmbedPortOffer(event.data)) {
        // Only the first offer of a load is the bootstrap's (it runs before the embed's code).
        const offered = event.ports[0];
        if (port === null && offered !== undefined) {
          port = offered;
          port.onmessage = onPortMessage;
          clearTimeout(waiting);
          if (loads > 0) up();
          else waiting = setTimeout(up, FRAMES_MS);
        }
        return;
      }
      if (!isEmbedSaveMessage(event.data) || !canEditBoard()) return;
      stateRef.current = event.data.state;
      embedStates.save(id, event.data.state);
    };

    const onLoad = (): void => {
      loads += 1;
      if (loads > 1) return stop('navigated');
      starter().loaded(startKey);
      up();
    };
    const onWindowBlur = (): void => {
      setTimeout(check, 0);
    };
    // A press on the board ends the frame's hold on the keyboard.
    const onPressBoard = (): void => {
      guard.release();
      tellEntered(false);
      enteredByKey = false;
      if (holds()) focusBoardHome();
    };
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      if ((target instanceof HTMLElement || target instanceof SVGElement) && target.tagName !== 'IFRAME') {
        guard.release();
        tellEntered(false);
        enteredByKey = false;
      }
    };
    const onFocusOut = (event: FocusEvent): void => {
      const target = event.target;
      lastFocusOut = (target instanceof HTMLElement || target instanceof SVGElement) && target.tagName !== 'IFRAME' ? target : null;
    };

    const poll = setInterval(check, FOCUS_POLL_MS);
    const beats = setInterval(() => {
      if (ended || port === null) return;
      if (document.visibilityState === 'hidden') {
        heartbeat.rest();
        return;
      }
      const { verdict, ping } = heartbeat.beat();
      if (verdict === 'stop') {
        stop('silent');
        return;
      }
      if (verdict === 'silent') {
        setSilent(true);
        guard.release();
        tellEntered(false);
        if (holds()) focusBoardHome();
      }
      const message: EmbedBoardMessage = { ping };
      port.postMessage(message);
    }, EMBED_HEARTBEAT_MS);

    const unregister = registerEmbedFrame(id, {
      use() {
        if (ended) return;
        guard.allow(performance.now());
        tellEntered(true);
        enteredByKey = true;
        const active = document.activeElement;
        if ((active instanceof HTMLElement || active instanceof SVGElement) && active.tagName !== 'IFRAME') active.blur();
        node.contentWindow?.focus();
        if (!holds()) node.focus();
      },
    });

    node.addEventListener('load', onLoad);
    window.addEventListener('message', onMessage);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('pointerdown', onPressBoard, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    return () => {
      ended = true;
      clearTimeout(waiting);
      starter().loaded(startKey);
      unregister();
      clearInterval(poll);
      clearInterval(beats);
      if (looking !== undefined) clearTimeout(looking);
      if (port !== null) {
        port.onmessage = null;
        port.close();
      }
      node.removeEventListener('load', onLoad);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('pointerdown', onPressBoard, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      embedStates.flush(id);
    };
  }, [srcdoc, startKey, id, html]);

  useEffect(() => {
    const flushAll = (): void => embedStates.flush();
    window.addEventListener('pagehide', flushAll);
    return () => window.removeEventListener('pagehide', flushAll);
  }, []);

  useEffect(() => {
    if (element.state === stateRef.current || embedStates.isOwnWrite(id, element.state)) return;
    stateRef.current = element.state;
    const message: EmbedStateMessage = { boardEmbed: 'state', state: element.state ?? null };
    frame.current?.contentWindow?.postMessage(message, '*');
  }, [element.state, id]);

  return (
    <iframe
      ref={frame}
      className="wb-html-frame"
      title={title}
      sandbox="allow-scripts"
      srcDoc={srcdoc}
      referrerPolicy="no-referrer"
      inert={silent || !shown}
      {...(shown ? {} : { 'data-wb-starting': '' })}
      {...(silent ? { 'data-wb-silent': '' } : {})}
    />
  );
}
