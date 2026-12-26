// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 画在正文上的标记：两边都改了的地方（两份各带一行「谁改的」和「只留这份」，中间多一个「都留」），助手刚改过的行。都只是装饰，不动文字、光标和滚动。 */
import { StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { TextConflict } from '@openartifactsai/runtime';
import { CONFLICT, FRESH_MS } from './choices.ts';
import { Remote } from './changes.ts';

type Side = 'mine' | 'theirs';
type Keep = Side | 'both';

class VersionBar extends WidgetType {
  constructor(
    readonly conflict: string,
    readonly side: Side,
    readonly label: string,
    readonly buttons: readonly { text: string; keep: Keep }[],
    readonly keep: (conflict: string, side: Keep) => void,
  ) {
    super();
  }
  override eq(other: VersionBar): boolean {
    return other.conflict === this.conflict && other.side === this.side && other.label === this.label && String(other.buttons.map((one) => one.text)) === String(this.buttons.map((one) => one.text));
  }
  override toDOM(): HTMLElement {
    const bar = document.createElement('div');
    bar.className = `md-version ${this.side}`;
    const label = document.createElement('span');
    label.textContent = this.label;
    bar.append(label);
    for (const { text, keep } of this.buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.setAttribute('aria-label', keep === 'both' ? '两份都留' : `${text}：${this.label}`);
      button.addEventListener('click', () => this.keep(this.conflict, keep));
      bar.append(button);
    }
    return bar;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

function drawConflicts(state: EditorState, conflicts: readonly TextConflict[], keep: (conflict: string, side: Keep) => void): DecorationSet {
  if (conflicts.length === 0) return Decoration.none;
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  const bar = (at: number, conflict: TextConflict, side: Side, label: string, order: number, buttons: readonly { text: string; keep: Keep }[]): void => {
    out.push(Decoration.widget({ widget: new VersionBar(conflict.id, side, label, buttons, keep), block: true, side: order }).range(doc.lineAt(at).from));
  };
  for (const conflict of conflicts) {
    const { parts } = conflict;
    if (parts.length === 1) {
      const gone: Side = parts[0]!.side === 'mine' ? 'theirs' : 'mine';
      bar(parts[0]!.from, conflict, gone, gone === 'mine' ? CONFLICT.mineGone : CONFLICT.theirsGone(conflict.by), -2, [{ text: CONFLICT.drop, keep: gone }]);
    }
    for (const part of parts) {
      const own = { text: parts.length === 1 ? CONFLICT.keep : CONFLICT.keepOne, keep: part.side };
      bar(part.from, conflict, part.side, part.side === 'mine' ? CONFLICT.mine : CONFLICT.theirs(conflict.by), -1, part === parts[1] ? [{ text: CONFLICT.keepBoth, keep: 'both' }, own] : [own]);
      for (let line = doc.lineAt(part.from); ; line = doc.line(line.number + 1)) {
        out.push(Decoration.line({ class: `md-conflict ${part.side}` }).range(line.from));
        if (line.to >= part.to || line.number === doc.lines) break;
      }
    }
  }
  return Decoration.set(out, true);
}

const setConflicts = StateEffect.define<readonly TextConflict[]>();
const addFresh = StateEffect.define<{ id: number; lines: number[] }>();
/** 灭掉一次亮的；null 是全灭。 */
const dropFresh = StateEffect.define<number | null>();

/** 助手改到的行。一次改动太多行（整份重写）时不画：满屏底色等于没有。 */
const FRESH_LINES = 60;

const fresh = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(addFresh)) next = next.update({ add: effect.value.lines.map((from) => Decoration.line({ class: 'md-fresh', fresh: effect.value.id }).range(from)), sort: true });
      else if (effect.is(dropFresh)) next = next.update({ filter: (_from, _to, one) => effect.value !== null && one.spec.fresh !== effect.value });
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

let flashes = 0;
const flashAgent = (away: () => boolean) => EditorView.updateListener.of((update) => {
  if (away()) return;
  const lines = new Set<number>();
  for (const tr of update.transactions) {
    // 只亮正在发生的：没连上时错过、现在补来的不亮。
    const from = tr.annotation(Remote);
    if (from?.actor !== 'agent' || from.missed) continue;
    const [before, after] = [tr.startState.doc, tr.newDoc];
    tr.changes.iterChanges((fromA, toA, from, to) => {
      // 整行插进来、整行删掉时，两头挨着的那一行没人改，不亮。
      const spared = { above: before.lineAt(fromA).to === fromA, below: before.lineAt(toA).from === toA };
      for (let line = after.lineAt(from); lines.size <= FRESH_LINES; line = after.line(line.number + 1)) {
        const untouched = (spared.above && line.to === from) || (spared.below && line.from === to);
        if (line.length > 0 && !untouched) lines.add(line.from);
        if (line.to >= to || line.number === after.lines) break;
      }
    });
  }
  if (lines.size === 0 || lines.size > FRESH_LINES) return;
  const id = ++flashes;
  const { view } = update;
  // 更新的过程中不能再发事务。
  queueMicrotask(() => {
    view.dispatch({ effects: addFresh.of({ id, lines: [...lines].filter((at) => at <= view.state.doc.length) }) });
    setTimeout(() => view.dispatch({ effects: dropFresh.of(id) }), FRESH_MS);
  });
});

/** 标记的扩展；`keep`：点了留哪一份，或者都留。`away`：正盖着旧版本，这时改到的行不亮，免得回来才看见它亮。 */
export function marks(keep: (conflict: string, side: Keep) => void, away: () => boolean): Extension {
  const conflicts = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(setConflicts)) return drawConflicts(tr.state, effect.value, keep);
      return value.map(tr.changes);
    },
    provide: (field) => EditorView.decorations.from(field),
  });
  return [conflicts, fresh, flashAgent(away)];
}

/** 亮着的行马上灭掉。 */
export const dimFresh = (view: EditorView): void => view.dispatch({ effects: dropFresh.of(null) });

/** 重画冲突。 */
export const showConflicts = (view: EditorView, conflicts: readonly TextConflict[]): void => view.dispatch({ effects: setConflicts.of(conflicts) });
