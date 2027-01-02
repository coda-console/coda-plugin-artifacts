// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 人动手：剪、挪、静音、音量、撤销、重做。这里只管手上正做到哪、做完圈着的放哪、没成说什么。
 *
 * 收不收、盖住什么都问宿主（`tracks.can`、`tracks.act`），它和模块用的是同一份规矩；这里一条也不另写。
 * 挪着的那一段记的是圈着的那一处，不是几拍到几拍：拖到一半别人改了，它在哪现问，松手照那时的编排算。
 */
import type { Mount } from '@openartifactsai/editor-kit/chrome';
import type { MusicAsk, MusicCode, MusicSpan as Span, MusicStep, MusicTarget, MusicTurned, TracksCapability } from '@openartifactsai/runtime';
import type { Chosen } from './bars.ts';
import type { At, Layout } from './layout.ts';
import type { Mark } from './marks.ts';
import type { Picked } from './picked.ts';
import type { Places, Where } from './places.ts';
import type { Score } from './score.ts';

/** 刚挪好的那一段亮这么久。 */
const GLOW_MS = 1600;
/** 音量那一条最多拨到多少；100 是原来那么响。已经比它大的，到现在这么大。 */
const LOUD = 130;
const BROKEN = '这一处断成了几段，重新圈一段再动';

export interface EditsHost {
  code: MusicCode;
  tracks: TracksCapability;
  places: Places;
  picked: Picked;
  touch: boolean;
  hint(text: string): void;
  redraw(): void;
  adding(): boolean;
  layout(): Layout;
  score(): Score;
  /** 圈成这一处。 */
  choose(ask: MusicAsk): void;
  /** 开始挪、不挪了。 */
  moving(on: boolean): void;
  reveal(targets: readonly MusicTarget[]): void;
  /** 人做成了一步。 */
  acted?(): void;
}
export interface Edits {
  /** 圈着的能做什么，交给选中条。 */
  offers(): Pick<Chosen, 'cut' | 'mute' | 'volume'>;
  cut(): void;
  /** 按了「挪」：接着按在哪儿拖都是挪。 */
  arm(): void;
  /** 按在圈着的里头，能提起来。 */
  grabbed(at: At): boolean;
  move: { begin(at: At): void; to(at: At): void; end(keep: boolean): void };
  stop(): void;
  /** 正挪着写哪一句；没在挪是 `null`。 */
  says(): string | null;
  /** 挪着的手在哪：到了边上画面要跟着走。 */
  at(): At | null;
  marks(): Mark[];
  /** 换了一份编排：挪着的那一段还在不在。 */
  check(): void;
  mute(tracks: readonly string[]): void;
  fader: Mount;
  undo(): void;
  redo(): void;
  stuck(): { text: string; look?: () => void } | null;
  /** 没撤成的那一句收掉：人去做别的了。 */
  forget(): void;
  close(): void;
}

export function connectEdits({ code, tracks, places, picked, touch, hint, redraw, adding, layout, score, choose, moving: tell, reveal, acted }: EditsHost): Edits {
  /** `hand`：手在哪，离这一段的头多远；按了「挪」还没按下去的是 `null`。 */
  let moving: { anchor: string; hand: { at: At; off: number } | null } | null = null;
  let fader: { tracks: readonly string[]; to: number } | null = null;
  let stuck: { text: string; targets: readonly MusicTarget[] } | null = null;
  let glow: { targets: readonly MusicTarget[]; timer: number } | null = null;
  let closed = false;

  const act = async (step: MusicStep): ReturnType<TracksCapability['act']> => {
    const answer = await tracks.act(step);
    if (answer?.done) acted?.();
    return answer;
  };
  const whole = (lanes: readonly number[]): boolean => lanes.length === 0 || lanes.length === score().lanes.length;
  const keysOf = (lanes: readonly number[]): { tracks?: string[] } => (whole(lanes) ? {} : { tracks: lanes.map((n) => score().lanes[n]!.key) });
  /** 圈着一段、没有断开：动得了的那一处。整条轨的不算。 */
  function span(): { anchor: string; found: Where } | null {
    const one = adding() ? null : picked.one();
    const found = one && one.kind !== 'tracks' ? places.where(one.place.anchor) : null;
    return found && { anchor: one!.place.anchor, found };
  }
  const targetsOf = (now: Span, lanes: readonly number[]): MusicTarget[] => (whole(lanes) ? [{ now }] : lanes.map((n) => ({ track: score().lanes[n]!.key, now })));
  const clearStuck = (): void => {
    if (!stuck) return;
    stuck = null;
    redraw();
  };
  /** 做完要说的：为什么没成，或者该当场知道的几句。 */
  const said = ({ why, also = [] }: { why?: string; also?: readonly string[] }, first = ''): void => {
    const words = why ?? [first, ...also].filter(Boolean).join('。');
    if (words !== '' && !closed) hint(words);
  };
  /** 圈着的先放下再做：剪没的就是它，不用再说它没了。没做成、手上还空着，圈回来。 */
  async function aside<T>(run: () => Promise<T>, did: (answer: T) => boolean): Promise<T> {
    const had = picked.hand.read();
    picked.clear();
    const answer = await run();
    if (!closed && !did(answer) && had.length > 0 && picked.hand.read().length === 0 && !adding()) picked.hand.write(had);
    return answer;
  }

  /* ---- 剪 ---- */

  function cut(): void {
    const one = span();
    if (!one || moving) return;
    if (one.found.parts > 1) return hint(BROKEN);
    clearStuck();
    void aside(() => act({ do: 'cut', time: one.found.now, ...keysOf(one.found.lanes) }), (answer) => Boolean(answer?.done)).then((answer) => answer && said(answer));
  }

  /* ---- 挪 ---- */

  const held = (): Where | null => {
    const found = moving && places.where(moving.anchor);
    return found && found.parts === 1 ? found : null;
  };
  /** 现在松手会落在哪、交出去的是哪一步。 */
  function landing(): { found: Where; start: number; step: MusicStep } | null {
    const found = held();
    if (!found || !moving?.hand) return null;
    const { q } = code;
    const view = layout();
    const start = q(view.land(found.now, view.at(moving.hand.at[0]) - moving.hand.off));
    const all = whole(found.lanes);
    // 抽出来插到别处：往后放的，插在它原来那一截后面算。
    const to = all && start > found.now[0] ? q(start + found.now[1] - found.now[0]) : start;
    return { found, start, step: { do: 'move', time: found.now, ...keysOf(found.lanes), to } };
  }
  let asked: { key: string; plan: unknown; answer: ReturnType<TracksCapability['can']> } | null = null;
  /** 落在这儿会怎样。同一份编排、同一处只问一回。 */
  function weighed(step: MusicStep): ReturnType<TracksCapability['can']> {
    const [key, plan] = [JSON.stringify(step), tracks.laid().plan];
    if (asked?.key !== key || asked.plan !== plan) asked = { key, plan, answer: tracks.can(step) };
    return asked.answer;
  }
  function says(): string | null {
    if (!moving) return null;
    const land = landing();
    if (!land || land.start === land.found.now[0]) return `拖着挪：${places.name(moving.anchor)}`;
    const answer = weighed(land.step);
    if (answer?.why) return answer.why;
    const to = `放到${places.spot((land.step as { to: number }).to)}`;
    if (whole(land.found.lanes)) return `${to}，后面往后让`;
    const names = [...new Set((answer?.covers ?? []).map(({ track, clip }) => score().rows[score().lanes.findIndex(({ key }) => key === track)]?.blocks.find((one) => one.clip === clip)?.name ?? clip))];
    return names.length === 0 ? to : `${to}，盖住${names.length > 1 ? ` ${names.length} 段` : `「${names[0]}」的一截`}`;
  }
  function stop(): void {
    if (!moving) return;
    moving = null;
    tell(false);
    redraw();
  }
  function lift(anchor: string): void {
    clearStuck();
    moving = { anchor, hand: null };
    tell(true);
    redraw();
  }
  function shine(targets: readonly MusicTarget[]): void {
    if (glow) clearTimeout(glow.timer);
    glow = { targets, timer: window.setTimeout(() => {
      glow = null;
      redraw();
    }, GLOW_MS) };
    redraw();
  }
  function drop(): void {
    const land = landing();
    const { anchor } = moving!;
    stop();
    if (!land || land.start === land.found.now[0]) return;
    const { found: { now: [from, end], lanes }, start, step } = land;
    const answer = weighed(step);
    if (!answer || answer.why) return said(answer ?? {});
    const had = picked.hand.read();
    const going = act(step); // 画面当场就是挪过的了
    const there: Span = [start, code.q(start + end - from)];
    const moved = places.where(anchor);
    // 手机上做完就放下；Mac 上接着圈着它，说的还是同一处就不换。
    if (touch) picked.clear();
    else if (moved?.parts !== 1 || moved.now[0] !== there[0] || moved.now[1] !== there[1]) choose(layout().range(there, whole(lanes) ? [] : lanes));
    shine(targetsOf(there, lanes));
    const mine = picked.hand.read();
    void going.then((answer) => {
      if (!answer) return;
      if (!closed && !answer.done && picked.hand.read() === mine) picked.hand.write(had);
      said(answer);
    });
  }
  const move: Edits['move'] = {
    begin(at) {
      const one = moving ? { anchor: moving.anchor, found: held() } : span();
      if (!one?.found) return;
      if (!moving) lift(one.anchor);
      moving!.hand = { at, off: layout().at(at[0]) - one.found.now[0] };
    },
    to(at) {
      if (moving?.hand) moving.hand.at = at;
      redraw();
    },
    end: (keep) => (moving && keep ? drop() : stop()),
  };

  /* ---- 音量、静音 ---- */

  let levels: { docs: unknown; known: Map<string, string | undefined> } = { docs: null, known: new Map() };
  /** 一条轨的音量、静音动不动得了。每帧都问，编排没换就用上回的。 */
  function refused(keys: readonly string[], set: { times?: number; mute?: boolean }): string | undefined {
    const docs = tracks.documents();
    if (levels.docs !== docs) levels = { docs, known: new Map() };
    const key = JSON.stringify([keys, set]);
    if (!levels.known.has(key)) levels.known.set(key, tracks.can({ do: 'level', tracks: keys, set })?.why);
    return levels.known.get(key);
  }
  const laneOf = (key: string): Score['lanes'][number] | undefined => score().lanes.find((one) => one.key === key);
  /** 拨到哪：100 是原来那么响。几条轨一起拨，各照各的原样。 */
  const percent = (key: string | undefined): number => Math.round((laneOf(key ?? '')?.times ?? 1) * 100);
  function mute(keys: readonly string[]): void {
    clearStuck();
    const on = !keys.every((key) => laneOf(key)?.muted);
    void act({ do: 'level', tracks: keys, set: { mute: on } }).then((answer) => answer && said(answer));
  }
  /** 松手了：拨到哪就是哪，算一步。 */
  function settle(): void {
    if (!fader) return;
    const { tracks: keys, to } = fader;
    fader = null;
    const still = keys.every((key) => percent(key) === to);
    // 先交再放下：中间不会有一下回到原来那么响。
    const going = still ? null : act({ do: 'level', tracks: keys, set: { times: to / 100 } });
    tracks.trying(null);
    void going?.then((answer) => answer && said(answer));
  }
  const mount: Mount = (host) => {
    const keys = picked.one()?.kind === 'tracks' ? places.where(picked.one()!.place.anchor)!.lanes.map((n) => score().lanes[n]!.key) : [];
    const was = percent(keys[0]);
    const box = document.createElement('div');
    box.className = 'ms-vol';
    const input = Object.assign(document.createElement('input'), { type: 'range', min: '0', max: String(Math.max(LOUD, was)), step: '1' });
    input.value = String(was);
    input.setAttribute('aria-label', '音量');
    const words = document.createElement('span');
    words.textContent = String(was);
    box.append(input, words);
    host.append(box);
    input.addEventListener('input', () => {
      clearStuck();
      fader = { tracks: keys, to: Number(input.value) };
      words.textContent = input.value;
      tracks.trying({ tracks: keys, times: fader.to / 100 });
    });
    input.addEventListener('change', settle);
    return () => {
      box.remove();
      queueMicrotask(() => void (closed || settle()));
    };
  };

  /* ---- 撤销、重做 ---- */

  function turn(run: () => Promise<MusicTurned>, word: string): void {
    if (moving) return stop();
    settle();
    clearStuck();
    void aside(run, ({ turned }) => turned).then((answer) => {
      if (closed) return;
      if (answer.turned) return said({ also: answer.also }, answer.say ? `${word}了：${answer.say}` : `${word}了`);
      if (answer.at && answer.why) {
        stuck = { text: answer.why, targets: answer.at };
        redraw();
      } else said(answer);
    });
  }

  return {
    offers() {
      if (tracks.readOnly() !== null || moving) return {};
      const one = picked.one();
      const found = one && places.where(one.place.anchor);
      if (!found) return {};
      if (one.kind !== 'tracks') return { cut: { leaves: whole(found.lanes) ? 'closed' : found.lanes.length > 1 ? 'lanes' : 'gap', ...(found.parts > 1 ? { why: BROKEN } : {}) } };
      const keys = found.lanes.map((n) => score().lanes[n]!.key);
      const on = keys.every((key) => laneOf(key)!.muted);
      // 有自动化管着的事先就问得出：问的就是拨一下、按一下会怎样。
      const why = (set: { times?: number; mute?: boolean }): { why?: string } => {
        const text = refused(keys, set);
        return text === undefined ? {} : { why: text };
      };
      return { mute: { on, ...why({ mute: !on }) }, volume: why({ times: percent(keys[0]) === 50 ? 0.51 : 0.5 }) };
    },
    cut, move, stop, says, mute, fader: mount,
    arm() {
      const one = span();
      if (!one) return;
      if (one.found.parts > 1) return hint(BROKEN);
      lift(one.anchor);
    },
    grabbed(at) {
      const one = tracks.readOnly() === null ? span() : null;
      return one !== null && one.found.parts === 1 && layout().inside(at, one.found.now, one.found.lanes);
    },
    at: () => moving?.hand?.at ?? null,
    marks() {
      const out: Mark[] = glow ? [{ look: 'glow', targets: glow.targets }] : [];
      const land = landing();
      if (!land || land.start === land.found.now[0]) return out;
      const { found: { now: [from, end], lanes }, start, step } = land;
      out.push({ look: 'drag', targets: targetsOf([start, start + end - from], lanes) });
      if (whole(lanes)) {
        const { to } = step as { to: number };
        const spot = Math.min(to, score().length - code.TICK);
        out.push({ look: 'into', targets: [{ now: [spot, spot + code.TICK] }] });
      }
      return out;
    },
    check() {
      if (!moving || held()) return;
      stop();
      hint('正挪着的那一段被动过了，重新圈一段');
    },
    undo: () => turn(tracks.undo, '撤销'),
    redo: () => turn(tracks.redo, '重做'),
    stuck() {
      if (!stuck) return null;
      const { text, targets } = stuck;
      return { text, ...(targets.length > 0 ? { look: () => {
        clearStuck();
        reveal(targets);
        shine(targets);
      } } : {}) };
    },
    forget: clearStuck,
    close() {
      closed = true;
      if (glow) clearTimeout(glow.timer);
      if (fader) tracks.trying(null);
    },
  };
}
