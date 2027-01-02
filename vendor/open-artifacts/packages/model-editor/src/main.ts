// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 三维（`.glb`）的入口：转着看、点一件、藏、换色和挪、撤销、看旧版本、播动画、停在某一刻说一句。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。对宿主的约定和别的编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。
 * three、零件表、认件的规则都是宿主交来的（host.ts）。
 */
import { createStrips, type Room } from '@openartifactsai/editor-kit/ask/react';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { fileFacts, touchLayout, tuckedStore } from '@openartifactsai/editor-kit/chrome/facts';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { connectTalk, hostPicking, pressPick } from '@openartifactsai/editor-kit/react';
import type { PickAct, Place as Spotted } from '@openartifactsai/editor-kit';
import { connectHost } from '@openartifactsai/editor-kit/session';
import { toast } from '@openartifactsai/ui';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { AgentCapability, CommentsCapability, CommentThread, FocusCapability, HistoryCapability, JsonRecord, LinksCapability, ModelPlace, ModelShown, ProposalsCapability } from '@openartifactsai/runtime';
import { createElement } from 'react';
import { createModelAsk, modelRoom } from './ask.ts';
import { colorIcon, colorRows, connectBars, OVER, type Bars, type Colored } from './bars.ts';
import { newBoxing, type Boxing } from './box.ts';
import { createDesk } from './desk.ts';
import { connectFocus, stayIn, type PageFocus } from './focus.ts';
import { newGhosts, type Ghost } from './ghosts.ts';
import { connectHands, type Hands } from './hands.ts';
import { dotsOn, MODEL, modelOf, type PartsCapability, type Table } from './host.ts';
import { latestOnly } from './latest.ts';
import { connectMoving, reallyMoved, type Moving } from './moving.ts';
import { dyed, dyesOf, lookOf, numbersOf, topmost, typed, type Seen, type Typed } from './numbers.ts';
import { connectVersions, type Versions } from './old-version.ts';
import { mountOver } from '@openartifactsai/editor-kit/react';
import { connectTune, type Tune } from './tune.ts';
import { connectParts, type PartsList } from './parts-list.ts';
import { carriedOwn, newBorrow, stow, type Own } from './look.ts';
import { newPicked, type Picked } from './picked.ts';
import { createRemarks, parsePlace, partsIn, peek, type Place, type Remarks } from './remarks.ts';
import { RemarksView } from './RemarksView.tsx';
import { newScreen, type Screen } from './screen.ts';
import { newStage, type Stage } from './stage.ts';
import type { Hit, Libs, Mesh } from './three.ts';
import { watched } from '@openartifactsai/editor-kit/watched';
import { newLoading, newWorld, type Loading, type Part, type Recorded, type World } from './world.ts';
import './styles.css';

const SAID = {
  /** 解开以后超了线的（lib/three-d/size.mjs 的 PAGE_MOST）。 */
  heavy: { phone: '这份模型解开以后太大，手机上先不开，到电脑上看', desktop: '这份模型解开以后太大，这里先不开' },
  lost: '画面被系统收走了，重新打开这份文件再看',
  none: '这里画不了三维画面',
  bad: '这份模型画不出来',
  swapped: '模型在外面换过，已经换成新的',
  swapping: '模型在外面换过，正在换成新的',
};

interface Caps { parts: PartsCapability; comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null; history: HistoryCapability | null; focus: FocusCapability | null; proposals: ProposalsCapability | null }

/** 给人看的一句；自己人扔出来的照说，别的不把英文错话摆给人看。 */
class Said extends Error {}
const wordsOf = (error: unknown, otherwise = SAID.bad): string => (error instanceof Said || /[\u4e00-\u9fff]/.test(String((error as Error)?.message)) ? (error as Error).message : otherwise);

function open(content: HTMLElement, scope: string, chrome: Chrome, touch: boolean, caps: Caps, libs: Libs, blank: { say(text: string | null): void; now(): string | null }): () => void {
  const { parts } = caps;
  const { code } = parts;
  // 手机上内存紧，超了整页会被系统收掉：各有各的线。
  const device = touch ? 'phone' : 'desktop';
  const phone = code.size.PAGE_MOST.phone;
  const tooBig = `这份模型超过 ${phone.bytes / 1e6} MB，手机上先不开，到电脑上看`;
  const layer = (name: string): HTMLElement => {
    const node = document.createElement('div');
    node.className = `td-over ${name}`;
    content.append(node);
    return node;
  };
  const frames = watched({ n: 0 });
  const away = (): boolean => document.documentElement.hasAttribute('data-ca-away');
  let stopped = false;
  let bars: Bars | null = null;
  let partsList: PartsList | null = null;
  let boxing: Boxing | null = null;
  /** 手停在清单的哪一行上：画面描那一件。 */
  let hovered: string | null = null;
  let picking: ReturnType<typeof hostPicking> | null = null;
  let hands: Hands | null = null;
  let focus: PageFocus | null = null;
  let moving: Moving | null = null;
  let versions: Versions | null = null;
  let room: Room | null = null;
  const halves = assistantHalves(chrome);
  let tune: Tune | null = null;
  const heard = { picked: new Set<(parts: readonly string[]) => void>(), drawn: new Set<() => void>() };
  const hear = <T>(all: Set<T>) => (one: T): (() => void) => {
    all.add(one);
    return () => void all.delete(one);
  };

  /* ---- 藏着、只看着 ---- */

  /** 现在这一份藏着、只看着什么。旧版本从全露着开始，回到现在原来的还在。 */
  let shown: ModelShown = code.shown.ALL;
  /** 照一条批注看的时候，自己那一份放在这里（`look.ts`）。 */
  const borrow = newBorrow();
  const showing = (): ModelShown => (screen.past() ? code.shown.ALL : shown);
  const shows = (said: Recorded): boolean => {
    const world = stage.world();
    return !world || code.shown.showsIn(world.table, showing())(said, world.landing(said) ?? undefined);
  };
  /** 照 `as` 摆：藏起来的几片一层都不挂，画面、点选、挡没挡、「看全部」就一起对了。 */
  function lay(as: ModelShown = showing()): void {
    const world = stage.world();
    if (!world) return;
    const seen = code.shown.seenIn(world.table, as);
    for (const mesh of world.top.all) mesh.layers.mask = seen(world.partOf(mesh).id) ? 1 : 0;
    stage.changed();
  }
  /** 人动手藏、露。`null` 是记不下了。 */
  function setShown(next: ModelShown | null, full = ''): void {
    if (!next) return chrome.hint(full);
    shown = next;
    borrow.settle();
    lay();
    draw();
  }
  /** 照一处看：换成它当时藏着的，说着的那一件露出来。回答换之前的；没换是 `null`。 */
  function lookAt(said: object): ModelShown | null {
    const world = stage.world();
    if (!world) return null;
    const had = shown;
    const next = code.shown.shownAt(world.table, said as ModelPlace & { turn?: unknown }, had, world.landing(said as Recorded) ?? undefined);
    if (JSON.stringify(next) === JSON.stringify(had)) return null;
    shown = next;
    lay();
    return had;
  }
  /** 眼前的看法整份记一下。什么也没摆出来的没有。 */
  function here(): Omit<Own, 'turned'> | null {
    const world = stage.world();
    if (!world) return null;
    const moment = stage.timed() ? code.view.thisMoment(world.model.clips, stage.clip(), stage.time()) : {};
    return { turn: stage.eye.now(), shown, src: world.model.src.slice(0, 16), ...moment };
  }
  /** 照别处看了一下，`before` 是动手之前的：角度、时刻、藏着的动过一样就是借了。`turned`：镜头要转。 */
  function lent(before: Omit<Own, 'turned'> | null, turned: boolean): void {
    const after = here();
    if (!before || !after) return;
    const hid = JSON.stringify(after.shown) !== JSON.stringify(before.shown);
    if (turned || hid || after.clip !== before.clip || after.time !== before.time) borrow.lend(before, turned || hid);
    draw();
  }
  /** 停到那一刻；换过文件以后那一刻只照 `momentAt` 找。 */
  function seekTo(said: { clip?: string; time?: number; src?: string }): void {
    const world = stage.world();
    const moment = world && said.time !== undefined ? code.view.momentAt(world.model, said as ModelPlace) : null;
    if (!moment) return;
    stage.play(false);
    if (moment.index >= 0 && moment.index !== stage.clip()) stage.choose(moment.index);
    if (moment.index >= 0) stage.seek(moment.time);
    if (moment.changed) chrome.hint(code.view.momentNote(moment.changed));
  }
  /** 「回刚才的视角」：自己那一份整个拿回来。 */
  function goBack(): void {
    const own = borrow.back();
    if (!own) return;
    shown = own.shown;
    lay();
    seekTo(own);
    stage.hold();
    stage.go(own.turn);
    draw();
  }
  const FULL = { hide: `一次最多藏 ${code.shown.MOST} 处，挑要看的点「只看它」`, only: `一次最多挑 ${code.shown.MOST} 件` };
  /** 清单里的勾：全露着的藏起来，藏着、露着一半的整个露出来。 */
  function tickRow(id: string): void {
    const world = stage.world();
    if (!world || resting()) return;
    if (code.shown.stateOf(world.table, shown, id) === 'on') setShown(code.shown.hide(world.table, shown, [id]), FULL.hide);
    else setShown(code.shown.show(world.table, shown, [id]));
  }

  /** 换过文件以后认不准、放回来了几件，还没告诉人。 */
  let missing = 0;
  /** 写了一半的话里，认不准去掉了几件、改说整个模型的几处，还没告诉人。 */
  let words = { dropped: 0, whole: 0 };
  const missed = (): string => {
    const [hidden, { dropped, whole }] = [missing, words];
    [missing, words] = [0, { dropped: 0, whole: 0 }];
    return [
      dropped > 0 ? `没写完的话里有 ${dropped} 件认不准，去掉了` : '',
      whole > 0 ? '说不准是哪件了：先算说整个模型的' : '',
      hidden > 0 ? `藏着的有 ${hidden} 件认不准，露出来了` : '',
    ].filter(Boolean).join('。');
  };
  /** 写了一半的跟过去（remarks.ts）。 */
  function carryWords(before: Table, after: World, seen: World | null): void {
    const { dropped, whole } = remarks.follow(before, after, seen);
    words.dropped += dropped;
    words.whole += whole;
  }
  /**
   * 换了文件：藏着、只看着的跟过去，认件和批注记的是同一份。认得到就换号、推的也算；认不到的露出来。
   * 借看法时放着的自己那一份一起换。没有从前那张表可对的（头一回打开）就是全露着。
   */
  function carryLook(before: Table | null, after: Table): void {
    if (!before) {
      shown = code.shown.ALL;
      return;
    }
    const found = code.parts.matchParts(before, after);
    const went = code.shown.carryShown(shown, found, after);
    shown = went.shown;
    missing += went.lost;
    borrow.carry((own) => carriedOwn(code, own, before, after, found));
  }

  /* ---- 画面 ---- */

  const stage: Stage = newStage(libs, {
    content, code, touch,
    insets() {
      const { top, bottom } = chrome.layout.get().covered;
      const covers = room?.covers() ?? 0;
      // 手机上「请助手做」的卡片盖着底下：在它上面摆，时间条这时候也让开了。
      return { top: Math.max(top, 44) + 6, bottom: covers > 0 ? covers + 6 : Math.max(bottom, 56) + (bars?.timed() ? 50 + bars.lifted() : 6), left: code.view.MARGIN, right: code.view.MARGIN };
    },
    marks: (world) => marked(world),
    shows,
    drew: () => tick(),
    turned() {
      if (stage.playing()) moving?.done();
      draw();
    },
    lost: () => screen.lost(SAID.lost),
  });
  /** 正框着时，选着的照「接不接在后面」加上框到的；没在框就是选着的。 */
  function chosenNow(): Part[] {
    const boxed = boxing?.got();
    return boxed ? [...new Set([...(boxed.add ? chosenParts() : []), ...boxed.parts])] : chosenParts();
  }
  /** 画面上描哪几片：选着的、没选时正说着的（蓝）和清单里手停着的那件；助手指着的（紫）。 */
  function marked(world: World): { sel: readonly Mesh[]; tag: readonly Mesh[] } {
    const meshes = (part: Part | null): readonly Mesh[] => part?.all ?? [];
    // 看着旧版本：只描「和现在比」比出来的那几件。
    if (screen.past()) return { sel: (versions?.differs() ?? []).flatMap((id) => meshes(world.part(id))), tag: [] };
    const mine = chosenNow();
    const lit = tune?.panels.lit() ?? [];
    const said = boxing?.got() || mine.length > 0 || behind() ? [] : remarks.talkingAll().filter((place) => !remarks.lost(JSON.stringify(place)));
    const sel = mine.length > 0 ? mine.flatMap(meshes) : said.flatMap((place) => meshes(world.part(place.part)));
    // 藏着的不描（手停着的那一件除外：清单里指它，描出它在哪）。
    const out = (list: readonly Mesh[]): Mesh[] => list.filter((mesh) => mesh.layers.mask !== 0);
    return { sel: resting() ? [] : [...new Set([...out(sel), ...meshes(hovered === null ? null : world.part(hovered)), ...lit.flatMap((id) => meshes(world.part(id)))])], tag: out(focus?.lit() ?? []) };
  }
  const over = { grips: layer('td-hold'), pins: layer('td-pins'), ghosts: layer('td-ghosts'), point: layer('td-point'), box: layer('td-boxes') };
  let chosenLast = '';
  const picked: Picked = newPicked({ code, world: () => stage.world(), picks: () => remarks.comments.picks!, hand: () => handActs(), changed() {
    const now = picked.parts().join();
    if (now !== chosenLast) {
      chosenLast = now;
      kind = 0;
      moving?.picked();
      for (const told of [...heard.picked]) told(picked.parts());
    }
    draw();
    picking?.draw();
  } });
  const chosenParts = (): Part[] => picked.parts().flatMap((id) => stage.world()?.part(id) ?? []);
  const adding = (): boolean => remarks.comments.store.getState().adding;
  /** 眼前没有东西可点、可说：看着旧版本，或还没画出来。 */
  const resting = (): boolean => screen.past() || stage.world() === null;
  /** 文件换过了、眼前还是旧的那一份：批注说的已经是新的，先不画标记。 */
  const behind = (): boolean => stage.world() === null || (!screen.past() && modelOf(parts.table()).src !== stage.world()!.model.src);

  /* ---- 动手：挪、转、改大小、换颜色 ---- */

  /** 「这一件」、选中条跟着变的：选着的换了、手上拖着、表换了。 */
  const pulse = watched({ n: 0 });
  /** 有几种料的那一件，正看着第几种。 */
  let kind = 0;
  /** 手指的设备上底边那一条上面写的那一句。 */
  let [told, tellingUntil] = ['', 0];
  /** 换文件时那一步没做的话：新的摆上来以后说这一句，不说笼统的那句。 */
  let undone = '';
  /** 这一页自己要换过去的原件（回到旧版本、撤销、重做）：摆上来时不说「在外面换过」。 */
  let ours = '';
  const nameOf = (part: string): string => stage.world()?.part(part)?.label ?? '整个模型';
  /** 这份文件现在为什么不能改；能改是 `null`。 */
  const refusal = (): string | null => (versions?.viewing() ? '正在看旧版本，回到现在再改' : parts.readOnly()?.message ?? null);
  const desk = createDesk({
    parts, edit: code.edit, nameOf, say: (text) => chrome.hint(text), sent() {
      chrome.changed();
      strips.touched();
    }, turned: () => { ours = modelOf(parts.table()).src; },
    facts() {
      const world = stage.world();
      return !world || screen.past() || world !== screen.current() || modelOf(parts.table()).src !== world.model.src || !world.facts.get(MODEL)!.looks ? null : world.facts;
    },
    refusal,
    wear,
    changed() {
      draw();
      tune?.shaded();
    },
  });
  function wear(table: Table, edits: Parameters<World['wear']>[1]): void {
    if (!stage.world()) return; // 旧版本读不出来、画面被系统收走：没有可穿的
    stage.world()!.wear(table, edits);
    stage.changed();
  }
  /**
   * 换了画面、表换了都叫它：照 `desk.dress` 把该穿的穿上（看着旧版本是那一版记下的，否则是手上的）。
   * 手上拖着的还在就盖上去；拖着时别人改得放不回去了，手上的不要了。
   */
  function rewear(): void {
    const record = screen.record();
    try {
      desk.dress(record);
      const now = screen.current();
      if (now && parts.ready() && modelOf(parts.table()).src === now.model.src) last = parts.table();
    } catch (error) {
      moving?.release(false);
      desk.drop();
      // 旧版本穿不上：画面是那份原件本来的样子，别让人当成那一版。
      chrome.hint(record ? `这一版的改动画不出来，眼前是没改过的样子：${wordsOf(error)}` : wordsOf(error));
    }
  }
  const dyes = () => dyesOf(stage.world()!.facts, desk.now(), picked.parts(), kind);
  /** 只画不交；不收的说一句。 */
  function attempt(changes: Parameters<typeof desk.attempt>[0]): void {
    const why = desk.attempt(changes);
    if (why) chrome.hint(why);
    draw();
  }
  /** 手里正拖着时按了撤销：放下这一下，不算数，也不去撤别的。 */
  const undo = (): void => (moving?.grips.held() ? hands?.drop() : desk.undo());
  const paint = (one: Parameters<typeof dyed>[2]): void => attempt(dyed(code.edit, dyes().on, one));
  /** 「这一件」要从画面上量的。 */
  function seen(parts: readonly string[]): Seen {
    const world = stage.world()!;
    const above = Object.fromEntries(parts.flatMap((part) => {
      try {
        return [[part, world.above(part)]];
      } catch {
        return []; // 单挪不了的：没有可换算的，也挪不了
      }
    }));
    return { low: world.lowest, center: (part) => world.center([part]), above };
  }
  /** 填了一个数。单挪不了的说为什么，不悄悄换成别的那一件。 */
  function type(to: Typed): void {
    // 面板试着的摆放先收：填的数照真的样子算。
    desk.take('box', done);
    // 量的是画面：还停在「看原来的」上就先回来。
    if (desk.peeking()) desk.peek(false);
    const world = stage.world()!;
    const parts = picked.parts();
    const really = reallyMoved(desk.raw(), world.json, parts, nameOf);
    if (really.parts.join() !== topmost(desk.raw(), parts).join()) return chrome.hint(really.words);
    const changes = typed(code.edit, desk.raw(), parts, to, seen(parts));
    if (Object.keys(changes).length === 0) return chrome.hint('它的上一层缩成了零，挪不了');
    attempt(changes);
  }
  /** 手上拨着的交了，摆放也放手。 */
  const done = (): void => {
    clearTimeout(soon);
    desk.settle();
    desk.give('box');
  };
  let pressing = false;
  let soon = 0;
  /** 拨着的松手才算一步；键盘拨的、点的，停一下就算。 */
  function settleSoon(now = false): void {
    clearTimeout(soon);
    if (pressing) return;
    if (now) done();
    else soon = window.setTimeout(done, 500);
  }

  /* ---- 选 ---- */

  /** `shift`：按着 ⇧ 点的，加上、再点去掉；「多选」开着时也是。 */
  function tap(hit: Hit | null, time: number | null, shift = false): void {
    if (resting()) return;
    const more = shift || adding();
    if (!more && !hit) remarks.dismiss();
    if (hit && time !== null) {
      // 播着时点零件：停在按下去的那一刻，选中它。
      stage.play(false);
      stage.seek(time);
    }
    if (!hit) {
      chrome.motion.tapped();
      if (!more) picked.clear();
      return;
    }
    const world = stage.world()!;
    world.pose(stage.time());
    const part = world.partOf(hit.object);
    take1(picked.anchor(world, part, hit), more);
  }
  /** 清单里点一行：和点画面上那一件是一回事，只是没有点到哪一处。 */
  function pickRow(id: string, shift: boolean): void {
    const world = stage.world();
    const part = world?.part(id);
    if (!world || !part || resting()) return;
    const more = shift || adding();
    stage.play(false);
    const one = picked.one();
    // 已经单选着它：点过的那一处留着。
    if (!more && one && peek(one.anchor)!.part === id) return;
    take1(picked.anchor(world, part, null), more);
  }
  function take1(anchor: string, more: boolean): void {
    if (more) {
      // 卡片开着时 ⇧ 点：先收起来（字留着），再照选着的算。
      if (!adding()) remarks.dismiss();
      if (remarks.comments.picks!.toggle(anchor) === 'refused') chrome.hint('整个模型要单独说');
      return;
    }
    // 正写着话：说的换成它，字留着。别的开着的收掉。
    if (asking.turnTo(anchor)) return;
    remarks.dismiss();
    const one = picked.one();
    // 同一件上换个地方点：还是那一处，点换成新的。
    if (one && peek(one.anchor)!.part === peek(anchor)!.part) picked.hand.write([{ id: one.id, anchor }]);
    else remarks.comments.picks!.pick([anchor]);
  }

  /** 框完松手：加进选着的；手指框的进「多选」，看得见、也知道怎么退出。 */
  function boxed(got: readonly Part[], add: boolean, near: boolean): void {
    const world = stage.world();
    if (!world || resting()) return;
    if (!adding()) remarks.dismiss();
    if (!add) picked.clear();
    if (got.length === 0) return chrome.hint(near ? '没框住：要整件都在框里才算' : '这一框里没有零件');
    const { picks } = remarks.comments;
    picks!.add(got.map((part) => picked.anchor(world, part, null)));
    if (touch && !adding()) pressPick(() => void picks!.begin());
  }

  /* ---- 批注 ---- */

  const remarks: Remarks = createRemarks({
    scope, stage, code, caps: { ...caps, docs: parts.docs as () => Table }, openPanel: (id) => tune?.open(id), preview: (n) => versions?.open(n), table: parts.table, notify: ({ title, description }) => chrome.hint(description ? `${title}：${description}` : title),
    goTo, shown: showing, shows, hand: { read: () => picked.hand.read(), write: (places: readonly Spotted<string>[]) => picked.hand.write(places) }, acts: (places) => picked.acts(places),
    opened() {
      moving?.done();
      stage.play(false);
      if (picked.hand.read().length > 0) queueMicrotask(() => picked.clear());
      later();
    },
    closed() {
      stage.lift(0);
      later();
    },
  });
  const asking = createModelAsk({
    comments: remarks.comments, code, picked, docs: parts.docs as () => Table, nameOf: remarks.nameOf, hint: (text) => chrome.hint(text),
    refusal: () => (stage.world()?.model.over ? OVER : refusal() ?? (desk.here() ? null : SAID.swapping)),
    calm: () => !resting() && !adding() && moving?.mode() == null && !desk.trying() && !hands?.tugging(),
    opening() {
      moving?.done();
      stage.play(false);
    },
  });
  const strips = createStrips(asking, { panel: remarks.panelOf, taken: remarks.taken, openPanel: (id) => tune?.open(id), touch, back: remarks.back });
  room = modelRoom({ ask: asking, chrome, content, stage, touch });
  const onPage = (boxes: readonly (readonly number[] | null)[]): { x: number; y: number; w: number; h: number } | null => {
    const all = boxes.flatMap((one) => (one ? [one] : []));
    if (all.length === 0) return null;
    const { x, y } = content.getBoundingClientRect();
    const [left, top] = [Math.max(0, Math.min(...all.map((b) => b[0]!))), Math.max(0, Math.min(...all.map((b) => b[1]!)))];
    const [right, end] = [Math.min(stage.eye.w, Math.max(...all.map((b) => b[2]!))), Math.min(stage.eye.h, Math.max(...all.map((b) => b[3]!)))];
    return right <= left || end <= top ? null : { x: x + left, y: y + top, w: right - left, h: end - top };
  };
  /** 一条批注说着的那几件在页面的哪儿。 */
  const rectOf = (thread: CommentThread): ReturnType<typeof onPage> => {
    const world = stage.world();
    return world && !resting() && !behind() ? onPage(remarks.comments.placesOf(thread).filter(({ anchor }) => !remarks.lost(anchor)).flatMap(({ anchor }) => partsIn({ anchor })).map((id) => {
      const part = world.part(id);
      return part && shows({ part: id }) ? stage.frame(part) : null;
    })) : null;
  };
  /** 卡片要让开的：说的那几件（没选就是整个模型）、看得见的标记、时间条。 */
  const avoid = (): { x: number; y: number; w: number; h: number }[] => {
    const world = stage.world();
    const own = chosenParts();
    const box = world && onPage((own.length > 0 ? own : [world.top]).map((part) => stage.frame(part)));
    return [...(box ? [box] : []), ...floating()];
  };
  /** 浮在画面上、哪张卡片都要让开的：看得见的标记、露着的时间条。 */
  const floating = (): { x: number; y: number; w: number; h: number }[] => [...pins(), ...(bars?.strip() ?? [])];
  /** 回到说这句话的地方：正看得见的不转；段、时刻、角度一起回去。 */
  function goTo(place: Place, said: object = place): void {
    versions?.leave();
    const world = stage.world();
    if (!world) return;
    const before = here();
    seekTo(place);
    world.pose(stage.time());
    const at = world.at(place);
    if (!at) return;
    const [x, y] = stage.onScreen(at);
    const inside = x > 10 && y > 40 && x < stage.eye.w - 10 && y < stage.eye.h - 60;
    // 正看得见：角度、藏着的都不动。看不见：整个换成它当时的看法，「回刚才的视角」一起换回。
    if (inside && stage.sight(place, 'go', said as Recorded) === 'front') {
      lent(before, false);
      return stage.soon();
    }
    lookAt(said);
    stage.hold();
    stage.go(place.turn);
    lent(before, true);
  }
  const threads = (): CommentThread[] => remarks.comments.store.getState().threads.filter((one) => one.status === 'open' && one.messages.length > 0 && one.anchor !== '');
  const show = (id: string): void => {
    const thread = remarks.comments.store.getState().threads.find((one) => one.id === id);
    if (thread) remarks.comments.show(thread);
  };
  const pins = (): { x: number; y: number; w: number; h: number }[] => [...over.pins.querySelector('[data-comment-layer]')?.shadowRoot?.querySelectorAll('[data-comment-pin]') ?? []].map((pin) => {
    const { x, y, width: w, height: h } = pin.getBoundingClientRect();
    return { x, y, w, h };
  });

  /* ---- 每一帧、要紧的变了 ---- */

  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const ghosts = newGhosts(over.ghosts);
  /** 「这一件」的数是照哪一段哪一刻的画面写的。 */
  let stood = '';
  function tick(): void {
    const moment = `${stage.clip()} ${stage.time()}`;
    // 拖着时间条：这一刻摆好了，「位置」跟着重写。播着的等停下。
    if (!stage.playing() && moment !== stood) {
      stood = moment;
      pulse.set({ n: pulse.get().n + 1 });
    }
    bars?.tick();
    moving?.draw(dark.matches);
    partsList?.draw();
    chrome.moved();
    const world = stage.world();
    const { active } = remarks.comments.store.getState();
    const list: Ghost[] = [];
    const put = (id: string, place: Place, run: () => void, pointed?: true): void => {
      const at = world!.at(place);
      if (at) list.push({ id, at: stage.onScreen(at), open: run, ...(pointed ? { pointed } : {}) });
    };
    // 一条里没有一处朝着人，才出一颗淡点，在头一处没藏着的上。
    if (world && !resting() && !behind() && !remarks.state.get().hidden) for (const thread of threads()) {
      if (thread.id === active || strips.bare(thread)) continue;
      const places = remarks.comments.placesOf(thread).flatMap(({ anchor }) => {
        const place = remarks.lost(anchor) ? null : remarks.placeOf(anchor);
        return place ? [{ place, sight: stage.sight(place, `spot ${anchor}`) }] : [];
      });
      // 一处朝着人的都没有：淡点在头一处背面的上；全藏着就不出。
      const back = places.find((one) => one.sight === 'back');
      if (back && !places.some((one) => one.sight === 'front')) put(thread.id, back.place, () => show(thread.id));
    }
    if (world) for (const { id, place, go } of focus?.behind() ?? []) put(id, place, go, true);
    ghosts.draw(list, stage.eye);
    frames.set({ n: frames.get().n + 1 });
    focus?.moved();
    for (const told of [...heard.drawn]) told();
  }
  /** 卡片跟着手上的、眼前的走；画面让开它。 */
  function follow(): void {
    asking.tick();
    const { full } = asking.store.getState();
    remarks.hold(full && { anchor: full.anchor, others: full.others });
    room?.look();
  }
  let asked = 0;
  function draw(): void {
    if (asked || stopped || away()) return; // 藏着的时候不画，露回来再说
    asked = requestAnimationFrame(() => {
      asked = 0;
      if (stopped) return;
      pulse.set({ n: pulse.get().n + 1 });
      follow();
      bars?.draw();
      picking?.draw();
      partsList?.draw();
      stage.soon();
    });
  }
  const later = draw;

  /* ---- 从原件到画面 ---- */

  let loading: Loading | null = null;
  async function read(src: string, signal: AbortSignal, progress: (got: number, total: number) => void, recorded?: Table): Promise<World> {
    const stop = new AbortController();
    const off = (): void => stop.abort();
    signal.addEventListener('abort', off);
    let refused = false;
    try {
      const bytes = await parts.matter(src, { signal: stop.signal, progress(got, total) {
        if (touch && Math.max(got, total) > phone.bytes) {
          refused = true;
          return off();
        }
        progress(got, total);
      } }).catch((error: unknown) => Promise.reject(refused ? new Said(tooBig) : error));
      signal.throwIfAborted();
      // 字节已经到齐的请求，中止了也可能照样读完（系统 WebKit）：超没超再认一次。
      if (refused) throw new Said(tooBig);
      const read = code.glb.readGlb(new Uint8Array(bytes));
      if ('problem' in read) throw new Said(read.problem);
      // 交给载入器之前照描述算：超了线的不解开。
      if (code.size.overPage(code.size.unpackedSize(read.json, read.bin), device)) throw new Said(SAID.heavy[device]);
      loading ??= newLoading(libs, stage.paint.gl, { most: touch ? phone.side : null });
      let table = parts.table();
      if (src !== modelOf(table).src) {
        table = code.parts.tableOf(read.json, { src, bin: read.bin });
        // 历史记录带着每段动了什么、几何和层级的指纹，现场重算的表没有。
        if (recorded) table = new Map(table).set(MODEL, { ...modelOf(table), form: modelOf(recorded).form, clips: modelOf(recorded).clips });
      }
      const world = newWorld(libs.three, code, table, await loading.parse(bytes), read);
      if (signal.aborted) world.stop();
      signal.throwIfAborted();
      return world;
    } finally {
      signal.removeEventListener('abort', off);
    }
  }
  /** 眼前画哪一份只在 screen.ts 定；画面换成哪一份、正中那句话写什么，只有下面这两样动手。 */
  let onStage: World | null = null;
  const screen: Screen<World, Table> = newScreen<World, Table>({
    put(world, old) {
      // 换了一份画面：手上这一下作废。
      if (world !== onStage) hands?.drop();
      onStage = world;
      const record = screen.record();
      stage.show(world, record ? code.edit.nowOf(record) : undefined);
      rewear();
      // 照眼前的那一份摆：旧版本从全露着开始。
      lay(old ? code.shown.ALL : shown);
    },
    say: (words) => blank.say(words),
    unreadable: () => versions?.blank() ?? null,
  }, blank.now());
  /** 最后认得的那张表：现在那一份画不出来时画面收掉了，藏着的、写了一半的号还是照它记的，下一份载好照它跟过去。 */
  let last: Table | null = null;
  const latest = latestOnly<World>({
    wanted: () => (parts.ready() ? modelOf(parts.table()).src : null),
    shown: () => screen.current()?.model.src ?? null,
    load(src, signal) {
      // 头一份、打不开以后再取：进度写在画面正中。
      const first = screen.current() === null;
      if (first) screen.opening('正在打开…');
      return read(src, signal, (got, total) => {
        if (first && !signal.aborted) screen.opening(total > 0 ? `正在打开… ${Math.min(99, Math.floor((got / total) * 100))}%` : '正在打开…');
      });
    },
    show(next) {
      tuning(next);
      const had = screen.current();
      const before = last;
      last = next.table;
      // 看着旧版本时 `had` 身上可能穿的是那一版的：选着的照现在那张表跟。
      const carried = had ? picked.carry(before ?? had.table, next) : [];
      // 眼前看着旧的一版时现在那一份照样换了：藏着的、写了一半的都跟过去，回来时号是对的。
      // 头一份画出来之前没有从前的表（读回来的草稿可能记着别的版本）：拿它自己过一遍，记的不是这一份的处就都认不到。
      carryWords(before ?? next.table, next, had);
      carryLook(before, next.table);
      screen.arrived(next);
      picked.hand.write(carried);
      if (screen.past()) return;
      const said = missed();
      const first = undone || (next.model.src === ours ? '' : SAID.swapped);
      undone = ours = '';
      if (had) {
        const words = [first, said].filter(Boolean).join('。');
        if (words) chrome.hint(words);
      }
      else {
        began();
        if (said) chrome.hint(said);
      }
    },
    fail(error) {
      // 新的画不出来：旧的留着也不对，那已经不是文件里的了。
      picked.clear();
      screen.failed(wordsOf(error));
    },
    discard: (world) => world.stop(),
  });
  const take = (): Promise<void> => latest.take();
  /** 上次停在哪：宿主只给一次，清单开没开、藏着什么、角度都从这一份里取，用过就没了。 */
  let resume = stayIn(caps.focus?.stayed?.());
  /** 头一份画出来了：回到上次停着的地方。 */
  function began(): void {
    const { turn, clip, time, old: was, look, mine } = resume;
    resume = {};
    // 号只在记它的那一份原件里作数：对不上的（关着时文件换了）一个都不认，角度照旧。
    const now = screen.current()!;
    if (look) {
      shown = code.shown.readShown(look, now.table);
      lay();
    }
    if (clip !== undefined) {
      const moment = code.view.momentAt(now.model, { clip, time, src: look?.src });
      if (moment && moment.changed !== 'gone') {
        stage.choose(moment.index);
        stage.seek(moment.time);
      }
    }
    if (turn) stage.put(turn);
    // 放着的自己那一份从此照手上这一版说（停在哪只记一个 `src`）：原件对不上的，角度、时刻照旧认，藏着的、「第N段」不认。
    if (mine) {
      const clip = mine.clip === undefined || code.view.sameSource({ src: look?.src }, now.model) ? mine.clip : code.view.clipNow(undefined, now.table, mine.clip);
      borrow.put({ ...mine, ...(clip === undefined ? {} : { clip }), src: now.model.src.slice(0, 16), shown: code.shown.readShown({ ...mine.shown, src: look?.src }, now.table) });
    }
    if (was !== undefined) void versions?.again(was);
  }

  /* ---- 旧版本 ---- */

  let turning: AbortController | null = null;
  if (caps.history) versions = connectVersions({
    chrome, history: caps.history, code, table: parts.table, onTable: (listener) => parts.onChange(listener), notify: (text) => chrome.hint(text),
    redraw() {
      // 旧的还没到就回来了，那一头不叫 `hide`：照它在不在看旧版本收。读不出来的那一句也是这时才有。
      if (versions?.viewing()) screen.paint();
      else screen.showCurrent();
      later();
    },
    async open(src, recorded) {
      turning?.abort();
      const mine = turning = new AbortController();
      const [now, past] = [screen.current(), screen.old()];
      const world = now?.model.src === src ? now : past?.model.src === src ? past
        : await read(src, mine.signal, () => {}, recorded).catch((error: unknown) => Promise.reject(new Said(wordsOf(error))));
      // 取的当中人已经不看旧版本了：没人要它。
      if (!versions!.viewing()) {
        screen.discard(world);
        throw new Said(SAID.bad);
      }
      screen.lend(world);
      return world;
    },
    show(world, record) {
      remarks.putAway();
      moving?.done();
      stage.play(false);
      picked.clear();
      screen.showOld(world, record);
    },
    restoring(src) {
      ours = src;
      return parts.settled();
    },
    hide() {
      turning?.abort();
      screen.showCurrent();
      const said = missed();
      if (said) chrome.hint(said);
      later();
      void take();
    },
  });

  /* ---- 调整 ---- */

  /** 件数太多、改不了的那种没有面板；换成改得了的再接上。 */
  function tuning({ model }: World): void {
    if (model.over || !caps.proposals || !caps.comments) {
      tune?.stop();
      tune = null;
      return;
    }
    tune ??= connectTune({
      scope, chrome: halves.tune, parts, desk, host: caps.proposals, capability: caps.comments, comments: remarks.comments, code, nameOf,
      json: () => stage.world()!.json, outlines: () => stage.world()?.outlines() ?? {},
      viewing: () => screen.past(), onDrawn: hear(heard.drawn), onPicked: hear(heard.picked),
      partsOf: (thread) => remarks.comments.placesOf(thread).flatMap(({ anchor }) => remarks.placeOf(anchor)?.part ?? []),
      rectOf: (id) => focus?.rectOf(id) ?? null, content,
      reveal(ids) {
        const world = stage.world();
        const own = ids.flatMap((id) => world?.part(id) ?? []);
        const { w, h } = stage.eye;
        const out = own.find((part) => {
          const box = stage.frame(part);
          return !box || box[2] < 0 || box[0] > w || box[3] < 0 || box[1] > h;
        });
        if (out) stage.closeTo(out);
      },
      redraw: () => stage.soon(), leave: () => void versions?.leave(),
    });
  }

  /* ---- 接起来 ---- */

  moving = connectMoving({
    three: libs.three, into: over.grips, touch, stage, code, desk, json: () => stage.world()!.json,
    chosen: () => picked.parts(), choose: picked.choose, labelOf: nameOf,
    say(text, lasting = false) {
      [told, tellingUntil] = [text, lasting ? Infinity : performance.now() + 6000];
      if (!touch && text !== '') chrome.hint(text);
      draw();
    },
    changed: draw,
  });
  const colored = (): Colored | undefined => {
    const look = desk.here() ? lookOf(code.edit, dyes().on) : null;
    return look ? { now: look.color, why: look.fixed } : undefined;
  };
  /** 挑了一个色：算一步。 */
  function recolor(color: string): void {
    paint({ color });
    desk.settle();
  }
  /**
   * 「多选」那一条上的 `挪` `颜色`：两件起才出，一件的点「完成」就是它自己的选中条（320 宽放不下，「完成」会被挤出去）。
   * 说着话时加减的是那句话说哪几处，不是手上选着的，不出。
   */
  function handActs(): PickAct[] {
    if (picked.parts().length < 2 || !desk.mayEdit() || remarks.comments.store.getState().draft !== null) return [];
    const color = colored();
    return [
      { id: 'move', label: '挪', run() {
        remarks.comments.picks!.done();
        moving!.start('move');
      } },
      ...(color ? [{ id: 'color', label: '颜色', ...(color.why === null
        ? { run() {}, opens: { icon: colorIcon(color.now), rows: () => colorRows(colored, recolor) } }
        : { run: () => chrome.hint(color.why!) }) }] : []),
    ];
  }
  bars = connectBars({
    chrome, content, stage, code, touch, resting, pins, chosen: chosenParts, below: picked.steps, adding,
    boxed: () => (boxing?.got() ? chosenNow().length : null),
    parts: () => partsList?.toggle(), borrowed: () => borrow.own(), goBack, shown: showing, setShown, showAll: () => setShown(code.shown.ALL),
    many() {
      const { picks } = remarks.comments;
      pressPick(() => (adding() ? picks!.done() : void picks!.begin()));
    },
    talking: () => {
      const { draft, active } = remarks.comments.store.getState();
      return draft !== null || active !== null || asking.store.getState().full !== null;
    },
    ask: { on: () => asking.store.getState().full !== null, toggle: asking.toggle, refusal: asking.refusal },
    bigger: picked.bigger,
    smaller: picked.smaller,
    mayEdit: desk.mayEdit,
    hand: {
      steps: desk.steps, undo, redo: desk.redo, edited: desk.edited, peeking: desk.peeking, peek: desk.peek,
      mode: () => moving!.mode(), start: (mode) => moving!.start(mode), done: () => moving!.done(),
      said: () => (performance.now() < tellingUntil ? told : moving!.how()),
      color: colored,
      paint: recolor,
    },
    say() {
      stage.play(false);
      pressPick(() => void remarks.comments.picks!.say());
      if (touch && chrome.state.get().block !== null) chrome.close();
    },
    dots: (clip) => dotsOn(code, stage.world()?.model, clip, threads().map(({ id, anchor }) => ({ id, place: remarks.placeOf(anchor) }))),
    open: show,
  });
  partsList = connectParts({
    chrome, touch, code, world: () => stage.world(), chosen: () => picked.parts(), pick: pickRow,
    shown: showing, tick: tickRow, frozen: screen.past,
    only: (id) => { if (!resting()) setShown(code.shown.only([id]), FULL.only); },
    hover(part) {
      hovered = part;
      stage.soon();
    },
    thumb(part) {
      const world = stage.world()!;
      world.pose(stage.time());
      const points = world.points(part, true);
      if (points.length === 0) return null;
      const middle = points.reduce((sum, p) => sum.add(p), stage.eye.camera.position.clone().multiplyScalar(0)).multiplyScalar(1 / points.length);
      const radius = points.reduce((most, p) => Math.max(most, p.distanceTo(middle)), 0);
      return stage.paint.thumb(part.all, middle, radius, Math.PI / 6, Math.PI / 10);
    },
    was: resume.parts ?? null,
    edits: parts.edits,
    foot: { steps: desk.steps, edited: desk.edited, undo, redo: desk.redo, before: () => bars!.glance() },
    one: {
      touch, changes: pulse, paint(one) {
        paint(one);
        settleSoon('color' in one || 'plain' in one);
      },
      type(to) {
        type(to);
        settleSoon(!('size' in to));
      },
      hold(on) {
        pressing = on;
        chrome.motion.hold(on);
        if (!on) settleSoon(true);
      },
      pickKind(k) {
        desk.settle();
        kind = k;
        draw();
      },
      escape: () => false,
      now() {
        const chosen = picked.parts();
        const world = stage.world();
        if (chosen.length === 0 || !world || !desk.here()) return null;
        const { all, on } = dyes();
        const alone = new Set(all.map(({ part }) => part)).size === 1;
        return {
          ...numbersOf(code.edit, desk.peeking() ? world.facts : desk.shown(), chosen, seen(chosen)), key: chosen.join(), many: chosen.length > 1, metres: stage.eye.big > 20,
          kinds: alone ? all.map(({ look }) => look.color) : [], kind: Math.min(kind, Math.max(0, all.length - 1)),
          look: lookOf(code.edit, on), shared: world.sharers(all.map(({ part }) => part)),
        };
      },
    },
  });
  boxing = newBoxing({ stage, layer: over.box, may: () => !resting(), changed: draw, done: boxed });
  hands = connectHands({
    content, stage, touch, tap, picking: adding, box: boxing, undo, redo: desk.redo,
    grips: { grab: (at) => moving!.grab(at), pull: (at) => moving!.pull(at), release: (keep) => moving!.release(keep), near: (at) => moving!.grips.near(at) },
    tug(on) {
      chrome.motion.grab(on);
      if (!on) draw();
    },
    twice(hit) {
      if (stage.world() === null) return;
      if (hit) stage.closeTo(stage.world()!.partOf(hit.object));
      else stage.fit();
    },
    play() {
      if (!resting()) stage.play(!stage.playing());
    },
    escape() {
      if (moving!.mode() !== null) {
        moving!.done();
        return true;
      }
      if (picked.hand.read().length > 0) {
        picked.clear();
        return true;
      }
      return remarks.dismiss() || (focus?.dismiss() ?? false) || (versions?.leave() ?? false);
    },
  });
  if (caps.focus) focus = connectFocus({
    stage, code, focus: caps.focus, content, layer: over.point, goTo, away,
    parts: () => partsList?.turned() ?? null, trying: () => tune?.panels.trying() ?? null,
    shown: () => { const world = stage.world(); return world ? { src: world.model.src.slice(0, 16), ...code.shown.writeShown(showing()) } : {}; },
    kept() {
      // 停在哪记的是现在那一版的，看着旧版本时也一样：眼前的段名是旧版的，换成现在的叫法。
      const now = screen.current(), on = stage.world();
      const past = now && on && on !== now && stage.timed() ? code.view.thisMoment(on.model.clips, stage.clip(), stage.time()).clip : undefined;
      const renamed = past === undefined ? {} : { clip: code.view.clipNow(on!.table, now!.table, past) };
      const written = stow(shown);
      const own = borrow.own();
      const mine = own && { turn: own.turn, turned: own.turned, ...(own.time === undefined ? {} : { clip: own.clip, time: own.time }), ...stow(own.shown) };
      // 段名和藏着的号一样，只在记它的那一版里作数：记了时刻也写 `src`。
      return now && (mine || stage.timed() || Object.keys(written).length > 0) ? { src: now.model.src.slice(0, 16), ...renamed, ...written, ...(mine ? { mine } : {}) } : {};
    },
    reveal(said) {
      const before = here();
      if (lookAt(said)) lent(before, true);
    },
    picked() {
      // 只说是谁：角度、时刻是「从哪看」那一项的。选得太多时只交前面这些，另说一共几件。
      const places = picked.hand.read().flatMap((one) => {
        const said = peek(one.anchor);
        if (!said) return [];
        const words = remarks.nameOf(said.part);
        return [{ part: said.part, src: said.src, ...(words ? { words } : {}), ...(said.point ? { point: said.point } : {}) }];
      });
      const [head, ...more] = places.slice(0, 40);
      return head ? ({ ...head, ...(more.length > 0 ? { places: more.map(({ point: _, ...rest }) => rest) } : {}), ...(places.length > 40 ? { total: places.length } : {}) } as unknown as JsonRecord) : null;
    },
    old: () => (screen.past() ? versions?.painted() ?? null : null),
    version: () => (behind() ? null : parts.version()),
    blank: () => versions?.blank() ?? blank.now(),
    painted: () => stage.world() !== null,
  });
  // 手机上手指全离开画面，上下几条就回来：外框是照文档定的，划过以后要点一下空处才回来。
  const lifted = (event: TouchEvent): void => {
    if (event.touches.length === 0) setTimeout(() => {
      if (!stopped) chrome.motion.tapped();
    });
  };
  if (touch) for (const name of ['touchend', 'touchcancel'] as const) content.addEventListener(name, lifted, { passive: true });
  let covered = '';
  let blockLast = chrome.state.get().block;
  const stops = [
    parts.onChange(({ said }) => {
      if (behind() && moving?.grips.held()) {
        moving.release(false);
        undone = '模型在外面换过，这一步没做';
      }
      follow(); // 眼前的一下子旧了：卡片先收，字留着
      if (said) chrome.hint(said);
      // 手上那一步没做的那句要紧，不让「之前的步撤不了了」盖掉。
      if (said && /在外面换过/.test(said)) undone ||= said;
      rewear();
      void take();
      later();
    }),
    remarks.talk.subscribe(later), remarks.state.subscribe(later), remarks.comments.store.subscribe(later),
    strips.store.subscribe(later), asking.store.subscribe(later),
    connectTalk(halves.talk, remarks.talk),
    chrome.state.subscribe(({ block }) => {
      // 打开批注、面板才放下工具；面板本来就开着时拿起来的留着。
      if (block !== blockLast && (block === 'comments' || block === 'tune')) moving?.done();
      blockLast = block;
      later();
    }),
    chrome.layout.subscribe(({ covered: now, dock }) => {
      const next = JSON.stringify([now, dock]);
      if (next !== covered) stage.again();
      covered = next;
      later();
    }),
    mountOver(over.pins, createElement(RemarksView, { remarks, stage, chrome, touch, frames, away: () => resting() || behind(), insets: () => {
      const { top, bottom } = chrome.layout.get().covered;
      return { top, bottom: Math.max(bottom, bars?.timed() ? 104 + bars.lifted() : 0) };
    }, ask: asking, strips, rectOf, avoid, floating, trying: () => tune?.panels.trying() != null })),
    versions ? () => versions!.stop() : () => {}, () => moving?.stop(), () => clearTimeout(soon), () => tune?.stop(), () => desk.drop(), () => focus?.stop(), () => partsList?.stop(), hands.stop, bars.stop, strips.stop, room.stop, asking.stop, remarks.stop,
  ];
  strips.start();
  picking = hostPicking(chrome, remarks.comments);
  stops.unshift(picking.stop);
  const turned = (): void => {
    if (away()) hands?.drop();
    stage.rest(away());
    draw();
    focus?.moved();
  };
  window.addEventListener('openartifacts:away', turned);
  turned();
  void take();
  const trace = (window as unknown as { __codaArtifacts?: { model?: unknown } }).__codaArtifacts;
  const uuid = (mesh: Mesh): string => (mesh as unknown as { uuid: string }).uuid;
  if (trace) trace.model = { stage, remarks, asking, strips, picked: () => picked.parts().at(-1) ?? null, chosen: () => picked.parts(), below: () => picked.steps(), shown: showing, desk, moving: () => moving,
    marked: () => (stage.world() ? marked(stage.world()!).sel.map(uuid).sort() : []), meshes: (id: string) => stage.world()?.part(id)?.all.map(uuid) ?? [], versions, tune: () => tune, focus: () => focus, now: () => screen.current(), old: () => screen.old(), parse: parsePlace, tugging: () => hands!.tugging() }; // 测试台用
  return () => {
    stopped = true;
    cancelAnimationFrame(asked);
    latest.stop();
    turning?.abort();
    window.removeEventListener('openartifacts:away', turned);
    for (const name of ['touchend', 'touchcancel'] as const) content.removeEventListener(name, lifted);
    for (const stop of stops) stop();
    screen.stop();
    loading?.stop();
    stage.stop();
    for (const node of Object.values(over)) node.remove();
    if (trace) delete trace.model;
  };
}

function mount(container: HTMLElement, scope: string): () => void {
  let close = (): void => {};
  let mounted = true;
  container.tabIndex = -1;
  const file = fileFacts();
  const touch = touchLayout();
  const chrome = mountChrome({ page: container.ownerDocument.body, content: container, surface: 'canvas', file, touch, tucked: tuckedStore() });
  const trace = (window as unknown as { __codaArtifacts?: { chrome?: unknown } }).__codaArtifacts;
  if (trace) trace.chrome = chrome;
  const words = document.createElement('p');
  words.className = 'td-blank';
  words.hidden = true;
  container.append(words);
  const blank = {
    now: () => (words.hidden ? null : words.textContent),
    say(text: string | null) {
      words.hidden = text === null;
      if (text !== null && words.textContent !== text) words.textContent = text;
    },
  };
  void connectHost(['parts', 'comments', 'links', 'agent', 'history', 'focus', 'proposals'], null).then(async ({ caps }) => {
    if (!mounted) return;
    const parts = caps.parts as PartsCapability | null; // 能力表里不认得 three 的样子，这里认
    if (!parts) throw new Error('宿主没有给这份模型。');
    blank.say('正在打开…');
    try {
      const libs = await parts.libs();
      if (!mounted) return;
      close = open(container, scope, chrome, touch, { ...caps, parts }, libs, blank);
    } catch (error) {
      console.error(error);
      if (mounted) blank.say(wordsOf(error, SAID.none));
    }
  }).catch((error: unknown) => void toast.add({ title: error instanceof Error ? error.message : String(error) }));
  return () => {
    mounted = false;
    close();
    chrome.destroy();
    file.stop();
    words.remove();
    if (trace) delete trace.chrome;
  };
}

declare global {
  interface Window {
    codaModel: { mount: typeof mount };
  }
}

window.codaModel = { mount };
