// 已修改（Coda Artifacts）：新增文件。大链接卡：看得到它指着的那个文件的里面。见 vendor/open-artifacts/CHANGES.md。
/**
 * A link card made big: what is in the file it points at, under a line with its name and the button that opens it.
 *
 * What is in it is only looked at, never opened: documents and boards are drawn, a page is a still picture until its
 * turn to run comes (`services/live-slots.ts`). The size and place of the card are the board's; what is inside is
 * editor-kit's `face/` and, for a page, `PageFrame`. Nothing here knows a format.
 *
 * A press on the card is the board's, like on any item: it carries no `data-wb-link`, so a click only selects it.
 * `data-wb-card*` are what the test rigs go by.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { createLife, loadPicture, RUNS, stageIn, type Life, type Look } from '@openartifactsai/editor-kit/face';
import { PageFrame, WHY, type StopReason } from '@openartifactsai/editor-kit/frame';
import { pageClock } from '@openartifactsai/editor-kit/frame/start';
import { linkCardFace, linkSize, type BoardElement, type ElementId, type LinkElement } from '@openartifactsai/whiteboard-core';
import { announce } from '../services/announce.ts';
import { cardInside, fileCards, iconOf, placeOf, runCard, runsHere, type Inside } from '../services/file-card.ts';
import { openInBrowser, openLink } from '../services/link-card.ts';
import { useBoardRecovery } from '../services/load-recovery.ts';
import { useSlots } from '../services/live-slots.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';
import { shownVersion, useShownBoard } from '../state/shown-board.ts';
import { useColorScheme } from '../state/theme.ts';
import { embedKeyboardStopMessage, embedStopFor, runEmbedAgain, stopEmbed, useEmbedStops } from './embed-control.ts';
import { FormatIcon } from '../ui/FormatIcon.tsx';
import { BUTTON, keyboardOf, useIsLive } from './HtmlView.tsx';
import { useItemProps } from './item.tsx';
import type { ViewStyle } from './style.ts';

/** Narrower than this on screen, a card only says the file's name. */
const NARROW = 120;
/** Narrower than this, a selected card leaves 打开 to the selection bar: the corner handle would lie over the button. */
const CRAMPED = 200;
const SIDES = [256, 512, 1024, 2048] as const;
const NO_ELEMENTS: ReadonlyMap<ElementId, BoardElement> = new Map();

/** The longer side of a card on screen at this zoom, in screen pixels, rounded up to one of {@link SIDES}. */
function sideOf(w: number, h: number, zoom: number): number {
  const long = Math.max(w, h) * zoom * (globalThis.devicePixelRatio || 1);
  return SIDES.find((one) => one >= long) ?? SIDES.at(-1)!;
}
/** How many screen pixels a card takes, its longer side `side`. */
function pixelsOf(w: number, h: number, side: number): { width: number; height: number } {
  const part = (length: number): number => Math.max(1, Math.round((side * length) / Math.max(w, h)));
  return { width: part(w), height: part(h) };
}

export const FileCard = memo(function FileCard({ element }: { element: LinkElement }) {
  const { id, href } = element;
  const { w, h } = linkSize(element);
  const item = useItemProps(element);
  const scheme = useColorScheme();
  const dark = scheme === 'dark';
  const picked = useSelection((state) => state.ids.includes(id));
  const live = useIsLive(id);
  const narrow = useCamera((state) => w * state.camera.zoom < NARROW);
  const cramped = useCamera((state) => w * state.camera.zoom < CRAMPED);
  // The size a picture is asked at: a card renders again only when it crosses into another one, not at every zoom step.
  const side = useCamera((state) => sideOf(w, h, state.camera.zoom));
  const old = useShownBoard(() => shownVersion() !== undefined);
  const paused = useBoardRecovery((state) => state.paused);
  const root = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  const life = useRef<Life | null>(null);
  const [near, setNear] = useState(false);
  const [look, setLook] = useState<Look>({ state: 'wait' });
  const [how, setHow] = useState<Inside['how']>();
  const place = useMemo(() => placeOf(href), [href]);
  const name = linkCardFace(element, NO_ELEMENTS).title;
  const plain = narrow || old || paused;

  useEffect(() => {
    const cards = fileCards();
    if (!cards) return setLook({ state: 'name' });
    const mine = createLife({ desk: cards.desk, stage: stageIn(inside.current!), draws: cards.draws, picture: loadPicture, runs: RUNS, pace: cards.pace, clock: pageClock, tell: setLook });
    life.current = mine;
    const leave = cards.near.watch(root.current!, setNear);
    return () => {
      life.current = null;
      leave();
      mine.close();
    };
  }, []);
  useEffect(() => life.current?.set({ place, near, plain, dark, ...pixelsOf(w, h, side) }));

  const { page } = look;
  // The slot is the card's, not the picture's: a new version of the page keeps it.
  const run = page?.run?.key;
  const runs = run !== undefined;
  useEffect(() => (runs ? () => fileCards()?.slots.withdraw(id) : undefined), [id, runs]);
  useEffect(() => {
    if (run !== undefined) fileCards()?.slots.offer(id, run, embedStopFor(useEmbedStops.getState().stops, id, run) !== undefined);
  }, [id, run]);
  useEffect(() => {
    if (live && runs) fileCards()?.slots.touch(id);
  }, [id, live, runs]);
  // Told after the offer above: going into the card asks for its slot. A page whose look is on its way can be asked for too.
  const coming = near && !plain && look.state === 'wait' && place !== undefined && runsHere(place);
  useEffect(() => cardInside(id, run !== undefined ? { key: run, how } : coming ? {} : null), [id, run, how, coming]);
  useEffect(() => () => cardInside(id, null), [id]);
  const state = page && how === 'up' ? 'live' : look.state;
  const style: ViewStyle = { left: element.x, top: element.y, width: w, height: h };
  return (
    <div
      {...item}
      ref={root}
      className="wb-el wb-file"
      style={style}
      data-wb-card={href}
      data-wb-card-state={state}
      data-wb-card-rev={look.rev}
      {...(picked ? { 'data-wb-picked': '' } : {})}
      {...(live ? { 'data-wb-live': '' } : {})}
    >
      <div className="wb-file-bar">
        <FormatIcon d={iconOf(href)} size={14} />
        <span className="wb-file-name" title={place?.path ?? href}>
          {name}
        </span>
        {picked && cramped ? null : (
          <button type="button" {...BUTTON} className="wb-file-button wb-file-open" data-wb-card-open="" onClick={() => openLink(href)}>
            <ExternalLink size={13} aria-hidden="true" />
            打开
          </button>
        )}
      </div>
      <div ref={inside} className="wb-file-in" data-wb-card-in="">
        {page ? <PageInside key={page.run?.ticket ?? page.rev} card={element} page={page} name={name} scheme={scheme} size={{ width: w, height: h }} onHow={setHow} /> : null}
      </div>
      {look.state === 'none' ? (
        <div className="wb-file-why" data-wb-card-why="">
          {look.why}
        </div>
      ) : look.slow ? (
        <div className="wb-file-why">正在载入……</div>
      ) : null}
    </div>
  );
});

/** A page in its card: a still picture, running when it has a slot. A new ticket makes a new one of these. */
function PageInside({ card, page, name, scheme, size, onHow }: {
  card: LinkElement;
  page: NonNullable<Look['page']>;
  name: string;
  scheme: unknown;
  size: { width: number; height: number };
  /** How running it goes; `undefined` when it is taken away. */
  onHow: (how: Inside['how']) => void;
}) {
  const { id } = card;
  const { html } = page.data as { html: string | null };
  const { key, ticket } = page.run ?? { key: page.rev, ticket: '' };
  const mine = useSlots((state) => state.slots.has(id));
  const stopped = useEmbedStops((state) => embedStopFor(state.stops, id, key));
  const keyboard = useMemo(() => keyboardOf(id), [id]);
  const [how, setHow] = useState<Inside['how']>();
  const slots = fileCards()?.slots;
  const [held, setHeld] = useState(() => slots?.refused(id, key) ?? false);

  useEffect(() => {
    onHow(how);
    if (how === 'held') {
      setHeld(true);
      slots?.refuse(id, key);
    } else if (how === 'update' || how === 'no') slots?.unlimited();
    return () => onHow(undefined);
  }, [how]);
  useEffect(() => {
    if (mine) setHeld(false);
  }, [mine]);

  const stop = (reason: StopReason): void => {
    stopEmbed(id, key, reason);
    slots?.refuse(id, key);
    if (reason === 'keyboard') announce(embedKeyboardStopMessage(name));
  };
  const again = (): void => {
    runEmbedAgain(id);
    runCard(id);
  };
  const waits = !mine && stopped === undefined && ticket !== '';
  // Stopped says so itself, and why.
  const words = held && stopped === undefined ? WHY.held : html === null && how !== 'up' ? '这份网页比较长，跑起来才看得到' : undefined;
  return (
    <>
      <PageFrame
        text={html ?? ''}
        pageKey={key}
        wait={!mine}
        forced={() => slots?.spend(id, key) ?? false}
        onHow={setHow}
        title={name}
        size={size}
        at={() => ({ face: ticket })}
        scheme={scheme}
        keyboard={keyboard}
        onOpen={openInBrowser}
        stopped={stopped}
        onStop={stop}
        onAgain={again}
        button={BUTTON}
      />
      {waits || words !== undefined ? (
        <div className="wb-file-foot">
          {words !== undefined ? <span>{words}</span> : null}
          {waits ? (
            <button type="button" {...BUTTON} className="wb-file-button" data-wb-card-run="" onClick={() => runCard(id)}>
              {held ? '仍要运行' : '换它跑'}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
