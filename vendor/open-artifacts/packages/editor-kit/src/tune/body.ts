// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整面板里头显示什么：控件停在哪、下面那一行怎么说、按钮能不能点、内容变没变、还没有面板时发出去的那句话到哪了。
 * 不碰页面，画法在 `collab/TuneBlock.tsx`。
 */
import type { CommentDelivery, CommentThread, PanelShelf, Proposal, ProposalControl, ProposalInputs } from '@openartifactsai/runtime';
import { adoptedWords } from '../collab/tune-words.ts';
import { defaultsOf, movedSince, restOf, sameJson, type Asides, type PanelState } from '../proposals.ts';

/** 「请助手照现在的重做」走到哪了。 */
export type Redo = 'idle' | 'sending' | 'sent' | 'unheard' | 'failed';

export interface PanelBody {
  kind: 'panel';
  id: string;
  thread: string;
  /** 「来自批注：」后面那句。 */
  from: string;
  controls: readonly ProposalControl[];
  inputs: ProposalInputs;
  presets: Proposal['presets'];
  /** 这组取值下这个控件有没有用。 */
  enabled(control: string): boolean;
  /** 拨了却不起作用的那个控件底下写什么；没有就是 `null`。 */
  idle(control: string): string | null;
  /** 合起来出的毛病：一句话，和有没有地方可看。`hidden`：正先看着别的一档，说的不是眼前这个，位置留着。 */
  trouble: { text: string; go: boolean; hidden: boolean } | null;
  /** 内容变过了（这块是照旧样子做的）：控件照样能用。 */
  /** `started`：请过重做、当场叫到了它（不然是它下一轮读到）。 */
  stale: { redo: Redo; started: boolean } | null;
  note: { text: string; tone?: 'problem' } | null;
  /** 停在已经采纳、也还立着的取值上：给「已采纳」，不给按钮。值是那一行取值的话（说不出来是空串）。 */
  adopted: string | null;
  canAdopt: boolean;
  canReset: boolean;
  busy: boolean;
  readOnly: boolean;
}

/** 还没有面板时，人发出去的那句话：发出去了、没送到、正在发、助手回了话（没给面板）。 */
export interface Wish {
  thread: string | null;
  state: 'sending' | 'sent' | 'unsent' | 'replied';
  /** 发出去的那句当场叫到了它（不然是它下一轮读到）。 */
  started?: boolean;
  /** `unsent` 时是哪一种：没听到回音，还是没送到、为什么（同批注底下那一行）。 */
  why?: string;
}

export type TuneBody = { kind: 'loading' } | { kind: 'empty'; wish: Wish | null; readOnly: boolean; text: string; failed: boolean } | PanelBody;

export interface PanelBodyInput {
  proposal: Proposal;
  thread: CommentThread | undefined;
  /** 停着的取值和它周边：面板没开过时是 `panelStore` 给的那一份。 */
  state: PanelState;
  /** 眼前这一会儿要说的几句：不存，画不了先看的格式没有。 */
  asides?: Asides;
  /** 上一次采纳改的地方现在还是那样。 */
  stands: boolean;
  /**
   * 用停着的取值（`restOf`：采纳过的或默认的，不是人拨到一半的）在现在的内容上算一次，有没有改动。`null`：还没算出来。
   * 跟着内容走的面板（带 `start` 的）总是没有。
   * 有改动还不够说「变过了」：默认取值本来就会改内容的面板刚给时也算得出改动。
   */
  restChanges: boolean | null;
  /** 内容现在是第几版。 */
  version: number | undefined;
  redo: Redo;
  canEdit: boolean;
  /** 这一块停了：为什么。 */
  ended?: string | null;
  /** 不知道采纳写进去没有时说什么（格式给的话）。 */
  unsure: string;
  enabled(control: string, inputs: ProposalInputs): boolean;
}

/** 批注开头那句话：人先说的那句；助手自己开的批注用助手那句。 */
export function fromWords(thread: CommentThread | undefined): string {
  const said = thread?.messages.find((message) => message.author.kind === 'person') ?? thread?.messages[0];
  return (said?.text ?? '').replace(/\s+/g, ' ').trim();
}

export function panelBody({ proposal, thread, state, asides, stands, restChanges, version, redo, canEdit: may, ended = null, unsure, enabled }: PanelBodyInput): PanelBody {
  const canEdit = may && ended === null;
  const rest = restOf(proposal, state.adopted, state.measured);
  const atRest = proposal.controls.every((control) => sameJson(state.inputs[control.id], rest[control.id]));
  const words = (): string => {
    const inputs = state.last?.inputs ?? {};
    // 一项都没有：采纳过，但采纳的是什么值已经读不到了。
    if (Object.keys(inputs).length === 0) return '';
    return adoptedWords(proposal.controls.filter((control) => enabled(control.id, { ...defaultsOf(proposal), ...inputs })), inputs);
  };
  /** 一个控件停着的那一档叫什么：挑一个的是那一项的名字，别的是控件的名字。 */
  const named = (id: string): string => {
    const control = proposal.controls.find((one) => one.id === id)!;
    const now = state.inputs[id];
    if (control.kind === 'choice') return control.options.find((one) => one.value === now)?.label ?? control.label;
    if (control.kind === 'color') return control.swatches.find((one) => one.value === now)?.label ?? control.label;
    return control.label;
  };
  const idle = (id: string): string | null => {
    const by = asides?.idle[id];
    if (by === undefined || !enabled(id, state.inputs)) return null;
    return by === null ? '这会儿不起作用' : `这会儿不起作用，被「${named(by)}」挡着`;
  };
  const wrong = asides?.trouble;
  const trouble = wrong ? { text: `这样拨，${wrong.words}${wrong.more > 0 ? `，还有 ${wrong.more} 处` : ''}`, go: wrong.at.length > 0, hidden: asides!.looking } : null;
  const locked = state.skipped > 0 ? `有 ${state.skipped} 个锁着的没动` : '';
  const vague = state.vague ? '有几处说不准该不该跟着变，先没动' : '';
  const short = proposal.controls.filter((control) => state.missed?.includes(control.id)).map((control) => control.label);
  const missed = short.length > 0 ? `有 ${short.length} 样写不进去：${short.join('、')}` : '';
  // Undone: as if it never were.
  const last = state.revoked ? null : state.last;
  const settled = last !== null && !state.dirty && !state.busy && atRest;
  const adopted = settled && stands && !state.problem && state.unsure === 0 ? words() : null;
  const note = ((): PanelBody['note'] => {
    if (ended !== null) return { text: ended, tone: 'problem' };
    // 「刚才那次怎样了」和读不到、算不出来同时有时，两句都说，它在前。
    if (state.problem) return { text: [state.news, state.problem].filter(Boolean).join('；'), tone: 'problem' };
    if (state.unsure > 0) return { text: unsure };
    // 停着看的时候替一会儿这一行，移开就还回来。
    if (asides?.many) return { text: `动了 ${asides.many} 处` };
    const said = [state.news, locked, vague, missed].filter(Boolean).join('；');
    if (said) return { text: said };
    if (adopted !== null || !last || state.dirty) return null;
    return { text: ['上次采纳', words()].filter(Boolean).join(' · ') };
  })();
  return {
    kind: 'panel',
    id: proposal.id,
    thread: proposal.thread,
    from: fromWords(thread),
    controls: proposal.controls,
    inputs: state.inputs,
    presets: proposal.presets,
    enabled: (control) => enabled(control, state.inputs),
    idle,
    trouble: ended === null ? trouble : null,
    stale: ended === null && restChanges && movedSince(proposal, version) ? { redo, started: thread?.agent?.how === 'start' } : null,
    note,
    adopted,
    canAdopt: canEdit && state.ready && !state.busy,
    canReset: canEdit && !state.busy && (state.dirty || !atRest),
    busy: state.busy,
    readOnly: !canEdit,
  };
}

/**
 * 还没有面板时那句话到哪了，从批注本身看（换一页、换设备也看得出）：开着的、带 `wants: 'panel'`、清单里还没有它的面板的
 * 最后一条。没有这样的批注回 `null`。
 */
export function wishOf(threads: readonly CommentThread[], shelf: PanelShelf | null, delivery: Readonly<Record<string, CommentDelivery>> = {}): Wish | null {
  const made = new Set(shelf?.panels.map((panel) => panel.thread));
  const asked = threads.findLast((thread) => thread.status === 'open' && thread.wants === 'panel' && !made.has(thread.id));
  if (!asked) return null;
  const status = asked.agent?.status;
  const last = delivery[asked.id];
  // 别的页面、换走以前的这一页正在交。
  if (last?.handing) return { thread: asked.id, state: 'sending' };
  // 最近一次没交成的，账上是已交出也照它说、能再发：前一次交到了，后来又交、改交的那次没有。
  if (status !== 'replied' && last?.ok === false) return { thread: asked.id, state: 'unsent', why: last.text };
  return { thread: asked.id, state: status === 'replied' ? 'replied' : status ? 'sent' : 'unsent', ...(asked.agent?.how === 'start' ? { started: true } : {}) };
}
