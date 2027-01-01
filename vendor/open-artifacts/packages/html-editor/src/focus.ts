// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页的焦点，两半都在这里接：人看着源码的第几行、选着哪一处（助手来问时答），和助手指着的几处描在网页上（那句话、边上的指路、怎么收掉，
 * 是各编辑器共用的 `@openartifactsai/editor-kit/focus`）。
 *
 * 网页在隔离框里，眼前露着什么、选了哪几个字、点在哪，都由框里的手说（inside-talk.ts 的 `seen`、`words`、`pressed`）；圈也画在框里，跟着网页滚。
 * 没有框在跑的时候说不出看着哪，也指不出来。
 */
import { RING_GAP, around, cornersAway, createPointed, createWorking } from '@openartifactsai/editor-kit/focus';
import type { FocusCapability, JsonRecord, PageShown, PointedSpot, Sight, WorkMark } from '@openartifactsai/runtime';
import type { Old, Panels, Pointing } from './desk.ts';
import { wholeOf, type Page, type Placed, type Target } from './page.ts';

export interface FocusHost {
  focus: FocusCapability | null;
  page: Page;
  pointing: Pick<Pointing, 'get' | 'subscribe'>;
  /** 没说话时选着的几处。 */
  chosen: { get(): readonly string[]; subscribe(watcher: () => void): () => void };
  old: Pick<Old, 'get' | 'subscribe'>;
  panels: Pick<Panels, 'get' | 'subscribe'>;
  /** 盖着网页的一整块，那句话和边上那几条放在里面。 */
  layer: HTMLElement;
  covered(): { top: number; bottom: number };
  /** 停在哪、怎么看（`stay.ts`）。 */
  stay(): JsonRecord | null;
}
export interface Focus { dismiss(): boolean; stop(): void }

/** 紫的是助手的：在选中的蓝框外面。几个字的每行各一圈，贴着字。 */
const SKIN = `
.ring[data-tone=pointed]{outline:2px solid #9333ea;outline-offset:6px;border-radius:4px;box-shadow:0 0 0 12px rgba(147,51,234,.16)}
.ring.few[data-tone=pointed]{outline:none;box-shadow:none}
.ring.few[data-tone=pointed]>i{outline:2px solid #9333ea;outline-offset:2px;border-radius:3px;box-shadow:0 0 0 7px rgba(147,51,234,.16)}`;

export function createFocus({ focus, page, pointing, chosen, old, panels, layer, covered, stay }: FocusHost): Focus {
  if (!focus) return { dismiss: () => false, stop: () => {} };
  const { tools } = page;

  /* ---- 看着哪、选着什么 ---- */

  /** 眼前露着的几样，和那是照哪一份文字数的。 */
  let seen: { text: string; at: number[] } | null = null;
  /** 没在指的时候选着的几个字：锚。 */
  let words: string | null = null;
  /** 画面上这份文字是文件第几版：是在看的旧版本，或正是文件现在的，才说得出；试着面板的、还没换到新的都说不准。 */
  const versionOf = (text: string): number | null => {
    const [was, now] = [page.old(), page.file()];
    return (text === was?.text ? was.version : text === now.text ? now.version : null) ?? null;
  };
  const watching = focus.watch((): Sight | null => {
    const { how, running } = page.state();
    const shown = page.shown();
    const { n } = old.get();
    if (how === 'starting' || (running && (!shown || seen?.text !== shown.text))) return null; // 换了一份，还没说过露着什么
    const at = versionOf(running ? shown!.text : (page.old() ?? page.file()).text);
    // 以画面上的为准：拨了、画面还没换上时照平常说；换上以后不是任何一版。
    const title = running && shown!.trial && at === null ? panels.get().source?.title?.() ?? null : null;
    const [picked, ...others] = n !== null ? [] : chosen.get().length > 0 ? chosen.get() : [pointing.get().picked?.anchor ?? words ?? ''].filter(Boolean);
    const placed = (anchor: string): JsonRecord => JSON.parse(anchor) as JsonRecord;
    return {
      at,
      seeing: running && seen ? tools.lines(seen.text, seen.at) : null,
      selected: picked ? { ...placed(picked), ...(others.length > 0 ? { places: others.map(placed) } : {}) } : null,
      ...(n === null ? {} : { old: true as const }),
      ...(title === null ? {} : { trying: title }),
      ...(running ? {} : { blank: '网页没在跑' }),
    };
  }, stay);

  /* ---- 助手指着的 ---- */

  let spots: readonly PointedSpot[] = [];
  /** 哪几处的锚，和它们跟着文件走到现在的样子。 */
  let anchors: { key: string; first: string[]; now: string[] } = { key: '', first: [], now: [] };
  let places: ReadonlyMap<string, Placed | null> = new Map();
  /** 第几回问位置：换一处指，框里还没听到新的，这时说来的是上一回那几处的。 */
  let turn = 0;
  const idOf = (n: number): string => `${turn}:${n}`;
  /** 照这一份文字，第 `n` 处在哪；画面还停在上一份时，照原来的锚认。认不准的不圈。 */
  const targetOf = ({ text }: { text: string }, n: number): Target | null => {
    for (const anchor of [anchors.now[n], anchors.first[n]]) {
      const { sure, at } = anchor === undefined ? { sure: 'gone', at: null } : tools.target(text, anchor);
      if (at && (sure === 'exact' || sure === 'likely')) return wholeOf(at);
    }
    return null;
  };
  const targets = (shown: PageShown): { id: string; at: Target }[] => spots.flatMap((_, n) => {
    const at = targetOf(shown, n);
    return at ? [{ id: idOf(n), at }] : [];
  });
  const rings = page.marks('pointed', { draw: (shown) => targets(shown).map((one) => ({ ...one, look: 'ring' as const, tone: 'pointed' })) });
  const placing = page.places('pointed', {
    places: targets,
    moved(next) {
      places = next;
      pointed.moved();
    },
  });
  page.skin('pointed', SKIN);
  const pointed = createPointed(focus, {
    frame: () => page.place,
    layer: () => ({ near: layer, edge: layer }),
    box(_spot, n) {
      const at = places.get(idOf(n));
      return at ? { x: at.x, y: at.y, w: at.width, h: at.height, out: at.out, bare: true } : null;
    },
    paint(next) {
      spots = next ?? [];
      const key = JSON.stringify(next);
      if (next && key !== anchors.key) {
        const first = next.map(({ location }) => JSON.stringify(location));
        anchors = { key, first, now: first };
      }
      if (next) turn += 1;
      else places = new Map();
      rings.again();
      placing.again();
    },
    go(_spot, n) {
      const shown = page.shown();
      const at = shown && targetOf(shown, n);
      if (at) void page.reveal(at, covered());
    },
    hidden: () => !page.state().running || page.state().trial === 'on' || old.get().n !== null,
    ready() {
      const shown = page.shown();
      // 收起了效果、画面还没换回来的，也还没有。
      return typeof shown?.text === 'string' && !shown.trial && targets(shown).every(({ id }) => places.has(id));
    },
  });

  /* ---- 助手正弄着的几处 ---- */

  /** 框里报回来的位置：`片:第几处`。 */
  let worked: ReadonlyMap<string, Placed | null> = new Map();
  const keys = (work: WorkMark): string[] => work.spots.map((_, n) => `${work.id}:${n}`);
  const ats = (shown: PageShown): { id: string; at: Target }[] => (focus.work?.() ?? []).flatMap((work) => work.spots.flatMap((spot, n) => {
    const { sure, at } = tools.target(shown.text, JSON.stringify(spot.location));
    const whole = at && (sure === 'exact' || sure === 'likely') ? wholeOf(at) : null;
    return whole ? [{ id: `${work.id}:${n}`, at: whole }] : [];
  }));
  const tracking = page.places('working', {
    places: ats,
    moved(next) {
      worked = next;
      working.moved();
    },
  });
  const working = createWorking(focus, {
    frame: () => page.place,
    layer: () => ({ near: layer, edge: layer }),
    box: (work) => around(keys(work).flatMap((id) => {
      const at = worked.get(id);
      return at ? [{ x: at.x, y: at.y, w: at.width, h: at.height, out: at.out }] : [];
    }), RING_GAP),
    go(work) {
      const shown = page.shown();
      const first = shown && ats(shown).find(({ id }) => keys(work).includes(id));
      if (first) void page.reveal(first.at, covered());
    },
    hidden: () => !page.state().running || page.state().trial === 'on' || old.get().n !== null,
  });
  const offWork = focus.onChange(() => tracking.again());

  /* ---- 动静 ---- */

  const both = (): void => {
    watching.moved();
    pointed.moved();
    working.moved();
  };
  let away = false; // 手指按下时四角藏着
  /**
   * 手指按下时指着的是哪一处；一处都没有位置的算没有（null）：这一下点开了页签、折着的，才露出来的，不能又被这一下收掉。
   * 鼠标是按下就报，排在露出来前面。
   */
  let onto: string | null | undefined;
  const stops = [
    page.on('heard', ({ message, shown }) => {
      if (/^(?:down|pressed|pointed)$/.test(message.kind)) watching.pressed(); // 按在框里，宿主听不见
      if (message.kind === 'ready') [seen, words] = [null, null];
      else if (message.kind === 'seen') seen = { text: shown.text, at: message.at };
      else if (message.kind === 'words') words = message.at && tools.words(shown.text, message.at, message);
      else if (message.kind === 'down') [away, onto] = [cornersAway(), [...places.values()].some(Boolean) ? focus.point()?.id ?? null : null];
      else if (message.kind === 'pressed') {
        // 画布上说不准是不是在用的一下，过一秒外框才放四角出来：藏着的时候不算。
        if (message.at && !(away && message.on === 'unsure')) {
          const { x, y } = page.onPage({ x: message.at[0], y: message.at[1], width: 0, height: 0 });
          pointed.tap(x, y, away, onto);
        }
        [away, onto] = [false, undefined];
      } else if (message.kind === 'pointed') {
        const at = tools.anchor(shown.text, message.at);
        if (at && !anchors.now.some((one) => /^(?:same|inside)$/.test(tools.relation(shown.text, at, one) ?? ''))) pointed.dismiss();
      } else return;
      watching.moved();
    }),
    page.on('file', ({ text, before }) => {
      const follow = (one: string): string => tools.follow(one, before, text);
      anchors = { ...anchors, now: anchors.now.map(follow) };
      words &&= follow(words);
      if (words && tools.target(text, words).sure === 'gone') words = null;
      if (spots.length > 0) {
        rings.again();
        placing.again();
      }
    }),
    // 当场换了几处的，框没说新的：编号照旧那份数，照新的这份再问一遍。
    page.on('shown', () => {
      page.attend();
      pointed.moved();
    }),
    page.on('state', () => {
      if (!page.state().running) words = null; // 画面换成了静态的，选着的字没了
      both();
    }),
    pointing.subscribe(() => watching.moved()),
    chosen.subscribe(() => watching.moved()),
    old.subscribe(both),
    panels.subscribe(both),
  ];
  page.attend();

  return {
    dismiss: pointed.dismiss,
    stop() {
      for (const stop of stops) stop();
      pointed.stop();
      offWork();
      working.stop();
      tracking.stop();
      watching.stop();
      rings.stop();
      placing.stop();
      page.skin('pointed', '');
    },
  };
}
