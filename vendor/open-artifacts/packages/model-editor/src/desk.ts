// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 人手上的改动。拖着、拨着的只画在画面上（`attempt`），松手才交一笔（`settle`），只带真变了的那几项：别人同时改了另一项，谁也不丢。
 * 画面该穿什么只从这里问：平时是表上的改动，手上有的盖在上面；按着「看原来的」什么都不穿。撤销、重做和要说的话也在这里。不碰画面，单测直接跑。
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
  /** 认的加上改的，手上的算在里头：`placeIn`、`dragged`、「这一件」的数都照它。 */
  raw(): Table;
  /** 现在什么样，手上的算在里头。 */
  now(): Table;
  /** 手上正拿着没交的。 */
  trying(): boolean;
  /** 只画不交：照 `base`（动手那一刻的 `raw()`，不给就是表上现在的）变成这样。放不回文件的停在上一次的样子，回答为什么。 */
  attempt(changes: Readonly<Record<string, ModelEdits>>, base?: Table): string | null;
  /** 松手：交一笔。一样都没变的不交。 */
  settle(): void;
  /** 手上的不要了。 */
  drop(): void;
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
const AGAIN = '后来又改过';
/** 模块说「说不准是哪一件」的那句（`lib/steps.mjs`）里都有的字。 */
const LOST = '说不准是哪';

/** 一张带着改动的整表里改了什么：画面穿的就是它。手上的这一版和版本记录里的某一版都照它取。 */
export const editsIn = (table: Table): Edits => new Map([...table].flatMap(([part, { move, rotate, scale, paint }]) => (move || rotate || scale !== undefined || paint ? [[part, { ...(move ? { move } : {}), ...(rotate ? { rotate } : {}), ...(scale === undefined ? {} : { scale }), ...(paint ? { paint } : {}) }] as const] : [])));

export function createDesk({ parts, edit, facts, refusal, wear, nameOf, say, sent, turned, changed }: DeskHost): Desk {
  let trial: Items | null = null;
  let peeking = false;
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
  function refresh(): void {
    if (facts() === null) {
      [trial, peeking] = [null, false];
      return;
    }
    if (peeking) return wear(parts.table(), EMPTY);
    if (!trial) return wear(parts.table(), parts.edits());
    const table = over(base(), trial);
    wear(edit.nowOf(table), editsIn(table));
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
    const items = trial;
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
  }
  function drop(): void {
    if (!trial) return;
    trial = null;
    refresh();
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
    raw: () => over(base(), trial),
    now: () => (trial ? edit.nowOf(over(base(), trial)) : parts.table()),
    trying: () => trial !== null,
    attempt(changes, from) {
      if (facts() === null) return null;
      const no = refusal();
      if (no !== null) return no;
      peeking = false;
      const was = trial;
      trial = itemsOf(from ?? base(), changes);
      try {
        refresh();
        return null;
      } catch (error) {
        trial = was;
        return (error as Error).message;
      }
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
