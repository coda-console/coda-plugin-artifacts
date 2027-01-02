// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 音乐（`.dawproject` 工程和单条录音）的入口：看得见轨和片段，听得见；工程剪得了、挪得了、调得了音量，单条录音只听只说。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。编排、位置怎么算、谁响、哪一步收不收都是宿主交来的（`tracks` 和它的 `code`），这里不另写一份。
 * 一条线：编排 → `score`（要画什么）→ `layout`（画在哪）→ 画。手走回来也只经版面。
 */
import { fileFacts, touchLayout, tuckedStore } from '@openartifactsai/editor-kit/chrome/facts';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { createStrips, makeRoom, type Room } from '@openartifactsai/editor-kit/ask/react';
import { connectTalk, hostPicking, pressPick } from '@openartifactsai/editor-kit/react';
import { connectHost } from '@openartifactsai/editor-kit/session';
import { toast } from '@openartifactsai/ui';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { AgentCapability, CommentsCapability, CommentThread, FocusCapability, HistoryCapability, LinksCapability, MusicAsk, MusicPlan, MusicSpan as Span, ProposalsCapability, TracksCapability } from '@openartifactsai/runtime';
import type { Place } from '@openartifactsai/editor-kit';
import { createElement } from 'react';
import { mountOver } from '@openartifactsai/editor-kit/react';
import { watched } from '@openartifactsai/editor-kit/watched';
import { createMusicAsk, newWords } from './ask.ts';
import { connectBars, type Bars, type Chosen } from './bars.ts';
import { connectEdits } from './edits.ts';
import { connectFocus, stayIn, type PageFocus } from './focus.ts';
import { connectHands } from './hands.ts';
import { newHeads } from './heads.ts';
import type { At, Grab, Screen } from './layout.ts';
import { newMarks, type Mark } from './marks.ts';
import { newNeedle } from './needle.ts';
import { connectVersions, type Versions } from './old-version.ts';
import { hollowOf, newCanvas } from './paint.ts';
import { newPicked } from './picked.ts';
import { anchorOf, carried, newPlaces, peek, type Where } from './places.ts';
import { createRemarks, type Remarks } from './remarks.ts';
import { RemarksView } from './RemarksView.tsx';
import { newScore, type Score } from './score.ts';
import { newSight } from './sight.ts';
import { connectTune, type Tune } from './tune.ts';
import { createTransport, type Options } from './transport.ts';
import { newWaves } from './waves.ts';
import './styles.css';

/** 轨和底下那张卡片之间留多少。 */
const CLEAR = 8;
/** 离播放头多近算按着它。 */
const NEAR = { touch: 22, mouse: 7 };

interface Trace { chrome?: unknown; music?: unknown }
const traceOf = (): Trace | undefined => (window as unknown as { __codaArtifacts?: Trace }).__codaArtifacts;

interface Caps { tracks: TracksCapability; comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null; history: HistoryCapability | null; proposals: ProposalsCapability | null; focus: FocusCapability | null }

function open(content: HTMLElement, scope: string, chrome: Chrome, touch: boolean, file: () => string, caps: Caps): () => void {
  const { tracks } = caps;
  const { code } = tracks;
  const part = (name: string): HTMLElement => {
    const node = document.createElement('div');
    node.className = name;
    content.append(node);
    return node;
  };
  const stage = part('ms-stage');
  const canvas = newCanvas(stage, touch);
  const over = part('ms-over');
  const marks = newMarks(over);
  const heads = newHeads(over, {
    touch,
    pick: (n, shift) => void (resting() || pickTrack(n, shift)),
    solo: (key) => toggleSolo([key]),
    mute: (key) => edits.mute([key]),
  });
  const needle = newNeedle(over);
  const [pins, pointing] = [part('ms-over ms-pins'), part('ms-over')];
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const kind = touch ? 'touch' : 'mouse';
  const frames = watched({ n: 0 });
  const away = (): boolean => document.documentElement.hasAttribute('data-ca-away');
  const hint = (text: string): void => chrome.hint(text);
  let [stopped, frame, stale, painted, spent] = [false, 0, true, 0, 0];
  /** 标记要重摆：放着时每帧只动播放头，标记不跟着算。 */
  let touched = true;
  let versions: Versions | null = null;
  let focus: PageFocus | null = null;
  let tune: Tune | null = null;
  let bars: Bars | null = null;
  let room: Room | null = null;
  /** 圈着的换了要听一声的。 */
  const onPicked = new Set<(anchors: readonly string[]) => void>();
  let picking: ReturnType<typeof hostPicking> | null = null;

  /* ---- 眼前这一份 ---- */

  const screen = (): Screen => ({ w: Math.max(1, content.clientWidth), h: Math.max(1, content.clientHeight), touch, low: touch && chrome.layout.get().dock === 'bottom' && chrome.state.get().block === 'tune', lift: bars?.lifted() ?? 0, covered: room?.covers() ? room.covers() + CLEAR : 0 });
  /** 看着旧版本就是那一版的，不然是现在的，盖着方案的也算上。 */
  const wanted = (): { documents: ReadonlyMap<string, unknown>; plan: MusicPlan; solo: readonly string[] } | null => {
    const past = versions?.past();
    if (!past && !tracks.plan()) return null;
    const { documents, plan } = past ?? tracks.laid();
    return { documents, plan, solo: tracks.state().solo };
  };
  let made = wanted()!;
  let score: Score = newScore(code, made.documents, made.plan, made.solo);
  const sight = newSight(score, screen(), () => calm.matches);
  const places = newPlaces(code, () => ({ plan: made.plan, score }));
  /** 看着旧版本：能听，不能圈、不能说。 */
  const resting = (): boolean => versions?.viewing() ?? false;

  /** 轨要重画。只是播放头走的不叫它。 */
  function redraw(): void {
    stale = true;
    soon();
  }
  function soon(): void {
    if (!stopped && !away()) frame ||= requestAnimationFrame(draw);
  }
  /** 波形到过几回：哪几个词摆出来照它，卡片开着就跟着重画。 */
  let arrived = 0;
  const waves = newWaves(tracks, () => {
    arrived += 1;
    touched = true;
    redraw();
  }, () => versions?.past()?.n ?? null);
  const words = newWords({ code, waves, arrived: () => arrived, now: () => ({ documents: tracks.documents(), plan: tracks.plan() ?? made.plan }) });

  /* ---- 听 ---- */

  const play = (): void => {
    if (tracks.state().playing) return tracks.pause();
    sight.chase();
    tracks.play();
  };
  const seek = (at: number): void => {
    tracks.seek(at);
    soon();
  };
  /** 循环、独听换成这样。正放着、播放头在圈外，就从圈头上接着放。 */
  function listen({ loop, solo }: { loop?: Span | null; solo?: readonly string[] }): void {
    if (solo) tracks.solo(solo);
    if (loop === undefined) return;
    tracks.loop(loop);
    const { at, playing } = tracks.state();
    if (loop && playing && (at < loop[0] || at >= loop[1])) seek(loop[0]);
  }
  const showing = (targets: Where['targets']): void => {
    sight.show(targets);
    redraw();
  };
  /** 放不出来的说为什么：这条轨、这一段上头一句。话是宿主和原件里的，这里不另编。 */
  function silent(track: string, now?: Span): void {
    const gap = tracks.state().gaps.find((one) => one.track === track && (!now || (one.span[0] < now[1] && now[0] < one.span[1])));
    if (gap) hint(gap.say);
  }

  /* ---- 圈 ---- */

  const picked = newPicked(() => {
    edits.forget();
    touched = true;
    picking?.draw();
    for (const run of [...onPicked]) run(picked.anchors());
    soon();
  });
  const adding = (): boolean => remarks.comments.store.getState().adding;
  const hand = (): MusicPlan => made.plan;
  /** 这几处加进手上的，或者换成它们。 */
  function choose(anchor: string | null, more: boolean): void {
    if (anchor === null) {
      if (!more) picked.clear();
      return;
    }
    // 正写着话：说的换成它，字留着。别的开着的收掉；正给它加减的不收。
    if (!adding()) {
      if (!more && asking.turnTo(anchor)) return;
      remarks.dismiss();
    }
    if (more) remarks.comments.picks!.toggle(anchor);
    else remarks.comments.picks!.pick([anchor]);
  }
  const asked = (ask: MusicAsk): string[] => code.resolve(ask.view, ask.hit, hand()).map(anchorOf);
  /** 正圈着：从哪儿起，手现在在哪。 */
  let marking: { grab: Grab; at: At; before: readonly Place<string>[] } | null = null;
  const stretched = (): { ask: MusicAsk; now: Span; lanes: readonly number[] } | null => marking && sight.now().stretch(marking.grab, marking.at);
  /** 正好圈着一段、没有断开：它的两头能拖。 */
  function edged(at: At): Grab | null {
    const one = adding() || resting() ? null : picked.one();
    const found = one && one.kind !== 'tracks' ? places.where(one.place.anchor) : null;
    return found?.parts === 1 ? sight.now().edge(at, found.now, found.lanes) : null;
  }
  function pickTrack(n: number, shift: boolean): void {
    const one = picked.one();
    const layout = sight.now();
    const key = score.lanes[n]!.key;
    // 圈着一段时点轨名，是把那条轨加上或去掉。
    if (one && !adding() && (shift || one.kind !== 'tracks')) {
      const found = places.where(one.place.anchor);
      if (!found || found.parts > 1) return;
      const had = found.lanes.length > 0 ? found.lanes : score.lanes.map((_, i) => i);
      const lanes = had.includes(n) ? had.filter((i) => i !== n) : [...had, n].sort((a, b) => a - b);
      return choose(lanes.length === 0 ? null : asked(one.kind === 'tracks' ? layout.whole(lanes) : layout.range(found.now, lanes))[0] ?? null, false);
    }
    const [anchor] = asked(layout.whole([n]));
    const off = !adding() && one !== null && places.same(one.place.anchor, anchor!);
    choose(off ? null : anchor!, adding());
    if (!off && score.rows[n]!.blocks.every((one) => hollowOf(one, waves))) silent(key);
  }
  function tap(at: At, shift: boolean): void {
    edits.forget();
    const layout = sight.now();
    const { zone, lane, block } = layout.hit(at);
    if (resting() || (zone !== 'head' && !block)) {
      if (!resting() && !shift && !adding() && !remarks.dismiss()) picked.clear();
      if (!block) return;
    }
    const track = score.lanes[lane]!.key;
    if (zone !== 'head' && hollowOf(block!, waves)) silent(track, [block!.from, block!.to]);
    if (resting()) return;
    if (zone === 'head') return pickTrack(lane, shift);
    // 叠着的几段里要的是画在最上面、点到的那一段。
    choose(asked(layout.point(at)!.clips).find((one) => peek(one)?.clip === block!.clip) ?? null, shift || adding());
  }

  const toggleSolo = (keys: readonly string[]): void => {
    const { solo } = tracks.state();
    listen({ solo: keys.every((key) => solo.includes(key)) ? solo.filter((key) => !keys.includes(key)) : [...new Set([...solo, ...keys])] });
    touched = true;
    soon();
  };

  /* ---- 动手 ---- */

  const edits = connectEdits({
    code, tracks, places, picked, touch, hint, redraw: soon, adding: () => adding(), layout: sight.now, score: () => score, choose: (ask) => choose(asked(ask)[0] ?? null, false),
    moving: (on) => {
      content.toggleAttribute('data-moving', on);
      if (on && chrome.state.get().layer !== null) chrome.close();
    },
    reveal: showing, acted: () => strips.touched(),
  });

  /* ---- 说 ---- */

  const remarks: Remarks = createRemarks({
    scope, places, caps, alone: () => score.alone, hand: picked.hand, notify: hint,
    hearing: () => code.hearing(hand(), { loop: tracks.state().loop, solo: tracks.state().solo }),
    goTo, recall, openPanel: (id) => tune?.open(id), preview: (n) => versions?.open(n), useful: words.useful,
    opened() {
      if (picked.hand.read().length > 0) queueMicrotask(picked.clear);
      soon();
    },
  });
  /** 回到说这句话的地方：那一段露出来；没在放就停到它头上。 */
  function goTo(anchor: string): void {
    versions?.leave();
    const found = places.where(anchor);
    if (!found) {
      const why = places.lost(anchor);
      if (why) hint(why);
      return;
    }
    showing(found.targets);
    if (!tracks.state().playing) seek(found.now[0]);
  }
  /** 当时循环、独听着什么照着回来；没在放就停到那一处头上。 */
  function recall(anchor: string): void {
    const heard = places.hearing(anchor);
    if (heard) {
      listen(heard);
      if (heard.reason) hint(heard.reason);
    }
    const found = places.where(anchor);
    if (found && !tracks.state().playing) seek(found.now[0]);
  }
  const asking = createMusicAsk({
    comments: remarks.comments, words, picked, places, score: () => score, file, hint,
    // 单条录音改不了，问得了：它的词都只指不改。
    refusal: () => (resting() ? '正在看旧版本，回到现在再说' : score.alone ? null : tracks.readOnly()?.message ?? null),
    calm: () => !resting() && !adding() && marking === null && edits.says() === null && !hands.busy() && tune?.panels.trying() == null,
    opening: () => edits.stop(),
  });
  const strips = createStrips(asking, { panel: remarks.panelOf, taken: remarks.taken, openPanel: (id) => tune?.open(id), touch, back: remarks.back });
  const talking = (): boolean => {
    const { draft, active } = remarks.comments.store.getState();
    return draft !== null || active !== null || asking.store.getState().full !== null;
  };
  const pinRects = (): { x: number; y: number; w: number; h: number }[] => [...pins.querySelector('[data-comment-layer]')?.shadowRoot?.querySelectorAll('[data-comment-pin]') ?? []].map((pin) => {
    const { x, y, width: w, height: h } = pin.getBoundingClientRect();
    return { x, y, w, h };
  });

  /* ---- 接起来 ---- */

  if (caps.history) versions = connectVersions({
    chrome, tracks, history: caps.history, alone: score.alone, notify: hint,
    changed: () => take(),
    all() {
      sight.all();
      redraw();
    },
    entered() {
      remarks.putAway();
      picked.clear();
    },
  });
  const halves = assistantHalves(chrome);
  /** 露在外框底下的那一块，页面坐标。 */
  const rectOf = (anchor: string): { x: number; y: number; w: number; h: number } | null => {
    const layout = sight.now();
    const [box] = layout.boxes(places.where(anchor)?.targets ?? []).flatMap((one) => layout.clip(one) ?? []);
    const { x, y } = content.getBoundingClientRect();
    return box ? { ...box, x: x + box.x, y: y + box.y } : null;
  };
  /** 几处露着的围成一块，页面坐标。 */
  const around = (anchors: readonly string[]): { x: number; y: number; w: number; h: number } | null => {
    const layout = sight.now();
    const all = anchors.flatMap((one) => layout.boxes(places.where(one)?.targets ?? [])).flatMap((one) => layout.clip(one) ?? []);
    if (all.length === 0) return null;
    const { x, y } = content.getBoundingClientRect();
    const [left, top] = [Math.min(...all.map((one) => one.x)), Math.min(...all.map((one) => one.y))];
    return { x: x + left, y: y + top, w: Math.max(...all.map((one) => one.x + one.w)) - left, h: Math.max(...all.map((one) => one.y + one.h)) - top };
  };
  const floating = (): { x: number; y: number; w: number; h: number }[] => [...pinRects(), ...(bars?.strip() ?? [])];
  /** 底下那张卡片来了、走了、高矮变了：轨在它上面重新排。 */
  function relay(): void {
    sight.lay(score, screen());
    stale = true;
    touched = true;
    soon();
  }
  room = makeRoom({ ask: asking, chrome, content, touch, again: relay, who: ({ anchor, others = [] }) => [anchor, ...others].join(), expose({ anchor, others = [] }) {
    const targets = [anchor, ...others].flatMap((one) => places.where(one)?.targets ?? []);
    if (targets.length > 0) showing(targets);
  } });
  /** 卡片跟着手上的、眼前的走；画面让开它。 */
  function follow(): void {
    asking.tick();
    const { full } = asking.store.getState();
    remarks.hold(full && { anchor: full.anchor, others: full.others });
    room?.look();
  }
  // 单条录音没有方案。
  if (caps.proposals && caps.comments && !score.alone) tune = connectTune({
    scope, chrome: halves.tune, tracks, host: caps.proposals, capability: caps.comments, comments: remarks.comments, content, rectOf,
    same: places.same,
    onPicked: (run) => (onPicked.add(run), () => void onPicked.delete(run)),
    reveal(anchor) {
      const found = places.where(anchor);
      if (found) showing(found.targets);
    },
    start(anchor) {
      const found = places.where(anchor);
      const { grid } = score;
      const from = found && !peek(anchor)!.tracks ? grid.cell(found.now[0], 'bar')[0] : null;
      if (from === 0) return false;
      sight.chase();
      tracks.play(from === null ? undefined : grid.cell(from - code.TICK, 'bar')[0]);
      return true;
    },
    viewing: () => versions?.viewing() ?? false,
    leave: () => void versions?.leave(),
    undo: () => void (resting() || edits.undo()), redo: () => void (resting() || edits.redo()),
  });
  const looped = (): Where | null => {
    const one = picked.one();
    return one && one.kind !== 'tracks' ? places.where(one.place.anchor) : null;
  };
  const isLooped = (now: Span): boolean => {
    const { loop } = tracks.state();
    return loop !== null && loop[0] === now[0] && loop[1] === now[1];
  };
  const soloed = (): string[] => {
    const one = picked.one();
    return one?.kind === 'tracks' ? peek(one.place.anchor)!.tracks! : [];
  };
  const hung = connectBars({
    chrome, content, touch, tracks, play, seek, score: () => score, adding, talking, resting, pins: pinRects,
    ask: { on: () => asking.store.getState().full !== null, toggle: asking.toggle, refusal: asking.refusal },
    zoom(by) {
      const { body } = sight.now();
      sight.zoom(by, body.x + body.w / 2);
      redraw();
    },
    all() {
      sight.all();
      redraw();
    },
    chosen() {
      const all = picked.anchors();
      if (all.length === 0 || resting()) return null;
      if (all.length > 1) return { name: `已选 ${all.length} 处` };
      const found = looped();
      const { solo } = tracks.state();
      const listening: Chosen = { name: places.name(all[0]!), ...(found ? { loop: isLooped(found.now) } : { solo: soloed().every((key) => solo.includes(key)) }) };
      return { ...listening, ...edits.offers() };
    },
    box() {
      const layout = sight.now();
      const all = picked.anchors().flatMap((one) => layout.boxes(places.where(one)?.targets ?? [])).flatMap((one) => layout.clip(one) ?? []);
      if (all.length === 0) return null;
      const [x, y] = [Math.min(...all.map((one) => one.x)), Math.min(...all.map((one) => one.y))];
      return { x, y, w: Math.max(...all.map((one) => one.x + one.w)) - x, h: Math.max(...all.map((one) => one.y + one.h)) - y };
    },
    marking() {
      const made = stretched();
      return made && places.span(made.now);
    },
    heard: () => places.heard(tracks.state()),
    free: () => listen({ loop: null, solo: [] }),
    loop() {
      const found = looped();
      if (!found) return;
      const on = isLooped(found.now);
      listen({ loop: on ? null : found.now });
      if (!on && !tracks.state().playing) {
        sight.chase();
        tracks.play(found.now[0]);
      }
    },
    solo() {
      toggleSolo(soloed());
    },
    cut: edits.cut,
    move: edits.arm,
    mute: () => edits.mute(soloed()),
    fader: edits.fader,
    hint,
    mayEdit: () => tracks.readOnly() === null,
    undo: edits.undo,
    redo: edits.redo,
    moving: edits.says,
    stopMoving: edits.stop,
    comparing: () => versions?.comparing() ?? null,
    flip: () => versions?.flip(),
    stuck: edits.stuck,
    say() {
      pressPick(() => void remarks.comments.picks!.say());
      if (touch && chrome.state.get().block !== null) chrome.close();
    },
    many() {
      const { picks } = remarks.comments;
      pressPick(() => (adding() ? picks!.done() : void picks!.begin()));
    },
  });
  bars = hung;
  const hands = connectHands({
    content, stage, touch, play, tap,
    tall: () => sight.now().tall,
    over(at, shift) {
      const layout = sight.now();
      const { zone } = layout.hit(at);
      if (zone === 'ruler' && edits.says() === null) return Math.abs(layout.x(tracks.state().at) - at[0]) <= NEAR[kind] ? 'needle' : 'ruler';
      if (!resting() && edits.says() !== null && zone !== 'head') return 'lift';
      if (zone !== 'lanes') return 'rest';
      return edged(at) ? 'edge' : !shift && !resting() && edits.grabbed(at) ? 'inside' : 'lanes';
    },
    mark: {
      begin(at) {
        if (resting()) return;
        const grab = edged(at) ?? sight.now().grab(at);
        if (!adding() && !remarks.comments.store.getState().draft) remarks.dismiss(); // 正写着话的留着：圈好了说的换成它
        marking = { grab, at, before: picked.hand.read() };
        content.toggleAttribute('data-marking', true);
        soon();
      },
      to(at) {
        if (marking) marking.at = at;
        soon();
      },
      end(keep) {
        const made = stretched();
        const edge = marking?.grab.lanes !== undefined;
        marking = null;
        content.removeAttribute('data-marking');
        if (keep && made) choose(asked(made.ask)[0] ?? null, adding() && !edge);
        soon();
      },
    },
    move: edits.move,
    cut: edits.cut,
    undo: () => void (resting() || edits.undo()),
    redo: () => void (resting() || edits.redo()),
    hold: sight.hold,
    pan(dx, dy) {
      sight.pan(dx, dy);
      redraw();
    },
    zoom(by, x) {
      sight.zoom(by, x);
      redraw();
    },
    fling(speed) {
      sight.fling(speed);
      redraw();
    },
    seek: ([x]) => seek(Math.min(score.length, Math.max(0, sight.now().at(x)))),
    twice(at) {
      const { block, lane } = sight.now().hit(at);
      if (block) sight.close([{ track: score.lanes[lane]!.key, clip: block.clip, now: [block.from, block.to] }]);
      else sight.all();
      redraw();
    },
    escape() {
      if (chrome.state.get().layer !== null) return false;
      if (edits.says() !== null) {
        edits.stop();
        return true;
      }
      if (asking.store.getState().full) {
        asking.close();
        return true;
      }
      if (picked.hand.read().length > 0) {
        picked.clear();
        return true;
      }
      return remarks.dismiss() || (focus?.dismiss() ?? false) || (versions?.leave() ?? false);
    },
    tug: (on) => chrome.motion.grab(on),
  });

  /* ---- 每一帧 ---- */

  /** 现在亮着哪几处。 */
  function lit(): Mark[] {
    const out: Mark[] = [];
    const put = (look: Mark['look'], anchors: readonly string[], grips = false): void => {
      for (const one of anchors) {
        const found = places.where(one);
        if (found) out.push({ look, targets: found.targets, grips: grips && found.parts === 1 });
      }
    };
    for (const { targets } of focus?.lit() ?? []) out.push({ look: 'point', targets });
    if (resting()) return [...out, ...versions!.marks()];
    out.push(...edits.marks());
    const made = stretched();
    const mine = picked.anchors();
    // 正写着、正开着的那条，和正给它加减的几处。
    if (mine.length === 0 || adding()) put('talk', remarks.talking());
    if (!marking || adding()) put('sel', mine, touch && picked.one()?.kind !== 'tracks' && edits.says() === null);
    if (made) out.push({ look: 'drag', targets: made.lanes.length === 0 ? [{ now: made.now }] : made.lanes.map((n) => ({ track: score.lanes[n]!.key, now: made.now })) });
    return out;
  }
  function draw(time: number): void {
    frame = 0;
    if (stopped || away()) return;
    const { at, playing } = tracks.state();
    const was = sight.now();
    const moving = sight.tick(time);
    // 圈到边上：自己往那边走，起手那一刻不动。
    const hand = marking?.at ?? edits.at();
    const pull = hand && was.nudge(hand);
    if (pull) sight.pan(-pull, 0);
    if (playing && !hands.busy()) sight.follow(at);
    const layout = sight.now();
    if (stale || layout !== was) {
      stale = false;
      painted += 1;
      const began = performance.now();
      const { w, h } = screen();
      canvas.size(w, h);
      canvas.draw(layout, score, waves, dark.matches);
      spent = performance.now() - began;
      chrome.moved();
    }
    needle.draw(layout, at);
    heads.draw(layout, score, resting() ? [] : soloed(), tracks.state().solo, tracks.readOnly() !== null || resting());
    marks.draw(layout, lit());
    hung.draw();
    hung.tick();
    if (!playing || layout !== was || touched) {
      touched = false;
      follow();
      frames.set({ n: frames.get().n + 1 });
      focus?.moved();
    }
    if (moving || playing || pull) soon();
  }
  /* ---- 换了一份 ---- */

  /** 写着的、圈着的照新的一份跟过去；没了的放下，说一声。 */
  function carry(before: ReadonlyMap<string, unknown>): void {
    const to = (anchor: string): string => carried(anchor, (place) => code.follow(place, before, made.documents), code.most);
    const held = picked.anchors().map((anchor) => places.lost(to(anchor))).find((one) => one !== null);
    const dropped = picked.carry(to, (anchor) => places.lost(anchor) === null);
    remarks.carry(to);
    focus?.carry(to);
    if (dropped > 0) hint(dropped === 1 ? held! : `圈着的有 ${dropped} 处没了`);
  }
  /** 现在那一份最后是哪一份：看着旧版本时换了文件，回来照它跟。 */
  let current = tracks.documents();
  function take(): void {
    const next = wanted();
    if (resting()) edits.stop();
    if (next && (next.documents !== made.documents || next.plan !== made.plan || next.solo !== made.solo)) {
      made = next;
      score = newScore(code, made.documents, made.plan, made.solo);
      sight.lay(score, screen());
      stale = true;
      if (!versions?.past() && current !== made.documents) {
        const before = current;
        current = made.documents;
        carry(before);
        edits.check();
      }
    }
    touched = true;
    soon();
  }
  let low = '';
  const footing = ({ low, lift }: Screen): string => `${low} ${lift}`;
  const resize = (): void => {
    const size = screen();
    low = footing(size);
    sight.lay(score, size);
    stale = true;
    touched = true;
    // 当场画：等下一帧就会先露出一帧拉伸了的。
    cancelAnimationFrame(frame);
    draw(performance.now());
  };
  const sized = new ResizeObserver(resize);
  sized.observe(content);
  dark.addEventListener('change', redraw);
  tracks.player((options: never) => createTransport(options as Options));

  const stay = stayIn(caps.focus?.stayed?.());
  if (caps.focus) focus = connectFocus({
    places, content, focus: caps.focus, layer: pointing, away, notify: hint,
    layout: sight.now, at: () => tracks.state().at, picked: picked.anchors, version: () => tracks.version(), old: () => versions?.n() ?? null,
    blank: () => versions?.blank() ?? null, trying: () => tune?.panels.trying() ?? null,
    show: (found) => showing(found.targets),
    redraw: soon,
  });
  if (stay.scale !== undefined && stay.from !== undefined) sight.put({ scale: stay.scale, from: stay.from, down: 0 });
  if (stay.at) tracks.seek(Math.min(score.length, stay.at));
  if (stay.old !== undefined) void versions?.again(stay.old);

  const talked = (): void => {
    touched = true;
    soon();
  };
  const stops = [
    tracks.onChange(({ said }) => {
      if (said) hint(said);
      take();
    }),
    remarks.talk.subscribe(talked), remarks.state.subscribe(talked), remarks.comments.store.subscribe(talked),
    connectTalk(halves.talk, remarks.talk),
    chrome.state.subscribe(soon), chrome.layout.subscribe(talked),
    chrome.layout.subscribe(() => footing(screen()) !== low && resize()), // 抽屉换了一块、高矮没变：内容没改大小，也要重排
    strips.store.subscribe(talked), asking.store.subscribe(talked),
    mountOver(pins, createElement(RemarksView, {
      remarks, places, chrome, touch, frames, alone: score.alone, layout: sight.now, size: screen, away: resting,
      insets: () => {
        const { top, bottom } = chrome.layout.get().covered;
        return { top, bottom: Math.max(bottom, 104 + hung.lifted()) };
      },
      ask: asking, strips, floating, trying: () => tune?.panels.trying() != null,
      rectOf: (thread: CommentThread) => (resting() ? null : around(remarks.comments.placesOf(thread).map(({ anchor }) => anchor))),
      avoid() {
        const box = around(picked.anchors());
        return [...(box ? [box] : []), ...floating()];
      },
    })),
    () => tune?.stop(), () => versions?.stop(), () => focus?.stop(), edits.close, hands.stop, hung.stop, strips.stop, () => room?.stop(), asking.stop, remarks.stop, waves.stop,
  ];
  strips.start();
  picking = hostPicking(chrome, remarks.comments);
  stops.unshift(picking.stop);
  // 手机上手指全离开画面，四角就回来（和三维一样）：外框是照文档定的，划过以后要点一下空处才回来。
  const lifted = (event: TouchEvent): void => {
    if (event.touches.length === 0) setTimeout(() => {
      if (!stopped) chrome.motion.tapped();
    });
  };
  if (touch) for (const type of ['touchend', 'touchcancel'] as const) content.addEventListener(type, lifted);
  stops.push(() => {
    for (const type of ['touchend', 'touchcancel'] as const) content.removeEventListener(type, lifted);
  });
  const shown = (): void => {
    redraw();
    focus?.moved();
  };
  window.addEventListener('openartifacts:away', shown);
  // 放不准的先说一次。话是认文件时写好的。
  const said = [...made.documents.values()].flatMap((one) => (one as { lacks?: string[] }).lacks ?? []).find((one) => one.startsWith('插件'));
  if (said) hint(said);
  redraw();

  const trace = traceOf();
  if (trace) trace.music = { layout: sight.now, score: () => score, state: tracks.state, painted: () => painted, spent: () => spent, chosen: picked.anchors, lit, showing, places, remarks, asking, strips, versions, tracks, tune, edits };
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    if (trace) delete trace.music;
    sized.disconnect();
    dark.removeEventListener('change', redraw);
    window.removeEventListener('openartifacts:away', shown);
    for (const stop of stops) stop();
    tracks.pause();
    for (const node of [stage, over, pins, pointing]) node.remove();
  };
}

function mount(container: HTMLElement, scope: string): () => void {
  let close = (): void => {};
  let mounted = true;
  container.tabIndex = -1;
  const file = fileFacts();
  const touch = touchLayout();
  container.toggleAttribute('data-touch', touch);
  const chrome = mountChrome({ page: container.ownerDocument.body, content: container, surface: 'canvas', file, touch, tucked: tuckedStore() });
  const trace = traceOf();
  if (trace) trace.chrome = chrome;
  const words = document.createElement('p');
  words.className = 'ms-blank';
  words.textContent = '正在打开…';
  container.append(words);
  void connectHost(['tracks', 'comments', 'links', 'agent', 'history', 'proposals', 'focus'], null).then(({ caps }) => {
    const { tracks } = caps;
    if (!mounted) return;
    if (!tracks) throw new Error('宿主没有给这份音乐。');
    let off = (): void => {};
    const start = (): void => {
      if (!mounted || !tracks.ready() || !tracks.plan()) return;
      off();
      words.hidden = true;
      close = open(container, scope, chrome, touch, () => file.get().name, { ...caps, tracks });
    };
    off = tracks.onChange(start);
    close = off;
    start();
  }).catch((error: unknown) => void toast.add({ title: error instanceof Error ? error.message : String(error) }));
  return () => {
    mounted = false;
    close();
    chrome.destroy();
    file.stop();
    words.remove();
    container.removeAttribute('data-touch');
    if (trace) delete trace.chrome;
  };
}

declare global {
  interface Window {
    codaMusic: { mount: typeof mount };
  }
}

window.codaMusic = { mount };
