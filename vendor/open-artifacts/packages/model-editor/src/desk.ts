// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 人手上的改动。拖着、拨着的只画在画面上（`attempt`），松手才交一笔（`settle`），只带真变了的那几项：别人同时改了另一项，谁也不丢。
 * 画面该穿什么只从这里问：平时是表上的改动，面板试着的（`cover`）盖在上面，手上的再盖一层；按着「看原来的」什么都不穿。撤销、重做和要说的话也在这里。不碰画面，单测直接跑。
 *
 * 面板的效果另占一格，手上的账（`raw`、`attempt`、`settle`、`drop`）里从来没有它：没采纳的数不会当成人拖的写进文件。
 * 摆放（位置、转动、大小）同一时刻只有一只手：人拿着工具、填着数字时（`take`），面板试着的摆放先不画，颜色、质感照画。此刻画面板的哪几项，只有 `covering` 一处答。
 */
import type { ModelEdits, ModelReceipt } from '@openartifactsai/runtime';
import { MODEL, type ModelCode, type Table } from './host.ts';
import type { Edits } from './worn.ts';

type Items = Record<string, Record<string, unknown>>;
type Steps = { undo: { say: string } | null; redo: { say: string } | null };
export interface DeskParts {
  table(): Table;
  edits(): Edits;
  act(action: { do: 'put'; set: Items }): Promise<{ done: ModelReceipt | null; why?: string }>;
  undo(): Promise<{ done: ModelReceipt | null; why?: string }>;
  redo(): Promise<{ done: ModelReceipt | null; why?: string }>;
  steps(): Steps;
}
export interface DeskHost {
  parts: DeskParts;
  edit: ModelCode['edit'];
  /** 眼前这份原件自己认的，没有改动；眼前摆着的不是现在这一份（旧版本、还没画出来）是 `null`。 */
  facts(): Table | null;
  /** 现在为什么不能改；能改是 `null`。 */
  refusal(): string | null;
  /** 照这些摆画面；放不回文件的抛，画面不动。 */
  wear(table: Table, edits: Edits): void;
  nameOf(part: string): string;
  say(text: string): void;
  /** 交出去了一笔。 */
  sent(): void;
  /** 撤销、重做做成了：原件跟着换了的话，是自己换的。 */
  turned?(): void;
  /** 撤得了、重做得了、按没按着「看原来的」变了。 */
  changed(): void;
}
export interface Desk {
  /** 眼前摆着的是现在这一份，认得出件来。 */
  here(): boolean;
  mayEdit(): boolean;
  /** 认的加上改的，手上的算在里头，面板试着的不算：`placeIn`、`dragged`、「这一件」的数都照它。 */
  raw(): Table;
  /** 现在什么样，手上的、面板试着的都算在里头。 */
  now(): Table;
  /** 手上正拿着没交的。 */
  trying(): boolean;
  /** 只画不交：照 `base`（动手那一刻的 `raw()`，不给就是表上现在的）变成这样。放不回文件的停在上一次的样子，回答为什么。 */
  attempt(changes: Readonly<Record<string, ModelEdits>>, base?: Table): string | null;
  /** 松手：交一笔。一样都没变的不交。 */
  settle(): void;
  /** 手上的不要了。 */
  drop(): void;
  /**
   * 面板试着的样子（路径 → 写后的那一份，和现在一样的不用给），`null` 收起来。只画不交。
   * 人刚拨过旋钮（`turn`）、摆放又真跟着变了的：手上的工具先收（没交的照交），再画面板的。
   */
  cover(docs: Readonly<Record<string, unknown>> | null): void;
  /** 人拨了面板的旋钮：下一次 `cover` 是照它算的。 */
  turn(): void;
  /** 人动手摆了：`who` 是哪一样东西拿着，`away` 收起它（没交的照交，交完 `give`）。 */
  take(who: string, away: () => void): void;
  give(who: string): void;
  /** 面板试着的有没画出来的：人拿着摆放，手上没交的正盖着同一项，或者按着「看原来的」。这时候采纳的不是眼前看着的。 */
  withheld(): boolean;
  /** 收起工具、交掉手上的、放开「看原来的」，把面板试着的都画出来。 */
  uncover(): void;
  /** 画面上的样子，改动还分开记着：面板的、手上的都算在里头。「这一件」看着什么写什么，照它。 */
  shown(): Table;
  /** 表换了：照现在的重摆。 */
  refresh(): void;
  /** 画面穿哪一版的改动，只有这一处定。`record`：眼前这一版旧版本记下的表；不在看旧版本是 `null`，穿手上的。 */
  dress(record: Table | null): void;
  /** 改过没有：有得看原来的。 */
  edited(): boolean;
  peek(on: boolean): void;
  peeking(): boolean;
  steps(): { undo: boolean; redo: boolean };
  undo(): void;
  redo(): void;
}

const EMPTY: Edits = new Map();
/** 摆在哪、朝哪、多大。 */
const PLACING = /^(move\.\d|rotate|scale)$/;
const AGAIN = '后来又改过';
/** 模块说「说不准是哪一件」的那句（`lib/steps.mjs`）里都有的字。 */
const LOST = '说不准是哪';

/** 一张带着改动的整表里改了什么：画面穿的就是它。手上的这一版和版本记录里的某一版都照它取。 */
export const editsIn = (table: Table): Edits => new Map([...table].flatMap(([part, { move, rotate, scale, paint }]) => (move || rotate || scale !== undefined || paint ? [[part, { ...(move ? { move } : {}), ...(rotate ? { rotate } : {}), ...(scale === undefined ? {} : { scale }), ...(paint ? { paint } : {}) }] as const] : [])));

export function createDesk({ parts, edit, facts, refusal, wear, nameOf, say, sent, turned, changed }: DeskHost): Desk {
  let trial: Items | null = null;
  let peeking = false;
  /** 面板试着的：只在这一格，画的时候垫在 `trial` 下面。`unfit`：和现在的表合在一起放不回文件，先没画。 */
  let cover: Items | null = null;
  let [unfit, byKnob] = [false, false];
  /** 正拿着摆放的几样东西。 */
  const hands = new Map<string, () => void>();
  /** 此刻画 `cover` 的哪几项，只有这里答：人拿着摆放时，位置、转动、大小先不画。 */
  function covering(): Items | null {
    if (!cover || unfit) return null;
    return hands.size === 0 ? cover : only(cover, (item) => !PLACING.test(item));
  }
  /** 手上没交的正盖着面板的同一项，而且不一样：眼前看着的是手上的。 */
  const overlaid = (): boolean => trial !== null && cover !== null && Object.entries(trial).some(([part, set]) => Object.entries(set).some(([item, value]) => cover![part]?.[item] !== undefined && JSON.stringify(cover![part]![item]) !== JSON.stringify(value)));
  const withheld = (): boolean => cover !== null && (peeking || unfit || overlaid() || (hands.size > 0 && placing(cover) !== null));
  /** 在路上的几步，和它们做成以后撤得了、重做得了没有：回音还没到就又按了，不能说「没得撤」。 */
  let [going, ahead] = [0, { undo: false, redo: false }];
  /** 合着改动的整张表，照眼前这份原件和表上的改动记着一份。 */
  let held: { facts: Table; edits: Edits; table: Table } | null = null;
  function base(): Table {
    const [from, edits] = [facts()!, parts.edits()];
    if (held?.facts !== from || held.edits !== edits) held = { facts: from, edits, table: new Map([...from].map(([part, data]) => [part, edits.has(part) ? { ...data, ...edits.get(part) } : data])) };
    return held.table;
  }
  const size = (): number => edit.sizeOf(facts()!.get(MODEL) as never);
  const over = (table: Table, items: Items | null): Table => {
    if (!items) return table;
    const out = new Map(table);
    for (const [part, set] of Object.entries(items)) {
      const data = out.get(part);
      if (data) out.set(part, edit.tidy(Object.entries(set).reduce((sum, [item, value]) => edit.setItem(sum, item, value), data), size()));
    }
    return out;
  };
  const shown = (): Table => over(over(base(), covering()), trial);
  /** 从 `table` 变成 `changes` 说的样子，哪几项真变了。 */
  function itemsOf(table: Table, changes: Readonly<Record<string, ModelEdits>>): Items {
    const out: Items = {};
    for (const [part, { paint, ...rest }] of Object.entries(changes)) {
      const data = table.get(part);
      if (!data) continue;
      const dyes = { ...data.paint };
      for (const [slot, one] of Object.entries(paint ?? {})) dyes[slot] = { ...dyes[slot], ...one };
      const [was, next] = [edit.itemsOf(data), edit.itemsOf(edit.tidy({ ...data, ...rest, ...(paint ? { paint: dyes } : {}) }, size()))];
      for (const [item, value] of next) if (item !== '' && JSON.stringify(value) !== JSON.stringify(was.get(item))) (out[part] ??= {})[item] = value;
    }
    return out;
  }
  const raw = (): Table => over(base(), trial);
  const only = (items: Items, want: (item: string) => boolean): Items | null => {
    const kept = Object.entries(items).flatMap(([part, set]) => {
      const own = Object.entries(set).filter(([item]) => want(item));
      return own.length > 0 ? [[part, Object.fromEntries(own)] as const] : [];
    });
    return kept.length > 0 ? Object.fromEntries(kept) : null;
  };
  const placing = (items: Items | null): Items | null => items && only(items, (item) => PLACING.test(item));
  /** 写后的几份和现在比，真变了的那几项。记成一项一项的：别人后来改的别的项，面板重算以前也不会被盖住。 */
  function changesIn(docs: Readonly<Record<string, unknown>>): Items {
    const out: Items = {};
    for (const [part, data] of Object.entries(docs)) {
      const had = base().get(part);
      if (!had || !data) continue;
      const was = edit.itemsOf(had);
      for (const [item, value] of edit.itemsOf(data as never)) if (item !== '' && JSON.stringify(value) !== JSON.stringify(was.get(item))) (out[part] ??= {})[item] = value;
    }
    return out;
  }
  /** 让拿着摆放的都收起来。 */
  function putAway(): void {
    for (const [who, away] of [...hands]) {
      away();
      hands.delete(who);
    }
  }
  function refresh(): void {
    if (facts() === null) {
      [trial, peeking] = [null, false];
      return; // 面板试着的留着：看完旧版本回来照画。换了原件的由面板自己收
    }
    if (peeking) return wear(parts.table(), EMPTY);
    unfit = false;
    const mine = covering();
    if (!trial && !mine) return wear(parts.table(), parts.edits());
    const draw = (table: Table): void => wear(edit.nowOf(table), editsIn(table));
    try {
      draw(shown());
    } catch (error) {
      if (!mine) throw error;
      unfit = true; // 表换过以后放不回去的是面板的：先画手上的，等它照新的重算
      draw(raw());
    }
  }
  function dress(record: Table | null): void {
    refresh(); // 看着旧版本时 `facts()` 是 null：这一下只把手上的放掉
    if (record) wear(edit.nowOf(record), editsIn(record));
  }
  function send(kind: 'put' | 'undo' | 'redo', run: () => ReturnType<DeskParts['undo']>): void {
    going += 1;
    ahead = kind === 'undo' ? { ...ahead, redo: true } : kind === 'redo' ? { ...ahead, undo: true } : { undo: true, redo: false };
    changed();
    void run().then(({ done }) => {
      going -= 1;
      if (going === 0) ahead = { undo: false, redo: false };
      if (done?.undone?.done) turned?.();
      if (done?.undone) say(told(done.undone, kind === 'redo'));
      changed();
    });
  }
  /** 退了什么，或者为什么没退。没听到准话、没收的，由宿主那一头说。 */
  function told({ done, say: what, skipped }: NonNullable<ModelReceipt['undone']>, redo: boolean): string {
    // 换过文件以后说不准的那一件，回执带着它原来的名字，号却是旧的：先叫带名字的那一项。
    const first = skipped.find((one) => one.name !== undefined) ?? skipped[0];
    const why = first && `${first.by === 'agent' && first.why === AGAIN ? '助手' : ''}${first.why}`;
    if (!done) {
      if (!first) return redo ? '没有可重做的了' : '没有可撤的了';
      // 旧号在新表里是别的件，或者没有：说不准又没有名字的，谁也不叫。
      const name = first.name ?? (first.why.includes(LOST) ? null : nameOf(/^\d+$/.test(first.layer) ? `parts/${first.layer}` : first.layer));
      return `${redo ? '重做' : '撤'}不了：${name === null ? '' : `「${name}」`}${why}`;
    }
    return `${redo ? '重做了' : '撤销了'}${what ? `：${what}` : ''}${why ? `。有 ${skipped.length} 处${why}，留着没动` : ''}`;
  }
  /** 眼前摆着的不是现在这一份（旧版本、换了还没载好）：撤了人也看不见，不做。 */
  function away(): boolean {
    if (facts() !== null) return false;
    const no = refusal();
    if (no !== null) say(no);
    return true;
  }
  const steps = (): { undo: boolean; redo: boolean } => {
    if (facts() === null) return { undo: false, redo: false };
    const now = parts.steps();
    return { undo: now.undo !== null || ahead.undo, redo: now.redo !== null || ahead.redo };
  };
  function settle(): void {
    if (!trial) return;
    const [items, kept] = [trial, withheld()];
    trial = null;
    const table = facts() === null ? null : base();
    const set: Items = {};
    for (const [part, one] of Object.entries(items)) {
      const was = table?.get(part) && edit.itemsOf(table.get(part)!);
      for (const [item, value] of Object.entries(one)) if (was && JSON.stringify(was.get(item)) !== JSON.stringify(value)) (set[part] ??= {})[item] = value;
    }
    if (Object.keys(set).length > 0) {
      send('put', () => parts.act({ do: 'put', set }));
      sent();
    }
    refresh();
    if (withheld() !== kept) changed();
  }
  function drop(): void {
    if (!trial) return;
    const kept = withheld();
    trial = null;
    refresh();
    if (withheld() !== kept) changed();
  }
  function peek(on: boolean): void {
    if (on === peeking || (on && facts() === null)) return;
    if (on) settle();
    peeking = on;
    refresh();
    changed();
  }
  return {
    here: () => facts() !== null,
    mayEdit: () => facts() !== null && refusal() === null,
    raw, shown,
    now: () => (trial || covering() ? edit.nowOf(shown()) : parts.table()),
    trying: () => trial !== null,
    attempt(changes, from) {
      if (facts() === null) return null;
      const no = refusal();
      if (no !== null) return no;
      peeking = false;
      const [was, kept] = [trial, withheld()];
      trial = itemsOf(from ?? base(), changes);
      try {
        refresh();
        if (withheld() !== kept) changed(); // 面板底下那一行跟着变
        return null;
      } catch (error) {
        trial = was;
        return (error as Error).message;
      }
    },
    cover(docs) {
      const next = docs && facts() !== null ? changesIn(docs) : null;
      const moved = JSON.stringify(placing(next)) !== JSON.stringify(placing(cover));
      const mine = byKnob;
      byKnob = false;
      cover = next && Object.keys(next).length > 0 ? next : null;
      if (mine && moved) putAway();
      if (mine) peeking = false;
      refresh();
      changed();
    },
    turn() {
      byKnob = true;
    },
    take(who, away) {
      byKnob = false; // 从这一下起是人在摆：在路上的那次重算不算拨旋钮
      if (hands.has(who)) return;
      hands.set(who, away);
      if (cover) refresh();
      changed();
    },
    give(who) {
      if (!hands.delete(who)) return;
      if (cover) refresh();
      changed();
    },
    withheld,
    uncover() {
      putAway();
      settle();
      peeking = false;
      refresh();
      changed();
    },
    settle, drop, refresh, dress, peek,
    edited: () => parts.edits().size > 0,
    peeking: () => peeking,
    steps,
    undo() {
      if (away()) return;
      settle();
      if (!steps().undo) return say('撤销只管改动；换着看，点「视角」');
      send('undo', parts.undo);
    },
    redo() {
      if (away()) return;
      settle();
      if (!steps().redo) return say('没有可重做的了');
      send('redo', parts.redo);
    },
  };
}
