// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * `挪`、`转`、`大小`：按了才出手柄，一直亮到 `完成`；中间点哪一件手柄就到哪一件。按下去先把描线撑大到真会动的那些，再说一句。
 * 手上拖着的经 `dragged` 换成各件该记的数，只画；松手交一笔。
 */
import type { ModelEdits } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import { newGrips, type Grips, type Mode } from './grips.ts';
import { MODEL, type ModelCode, type PartData, type Table } from './host.ts';
import { centerOf, numbersOf, topmost } from './numbers.ts';
import type { At, Stage } from './stage.ts';
import type { Three } from './three.ts';

const HOW: Record<Mode, string> = { move: '拖箭头挪，拖别处是转着看', turn: '拖那一圈转，拖别处是转着看', size: '拖方块改大小，拖别处是转着看' };
const AGAIN = '拖那一圈转；再点一下「转」，换个方向';
/** 手指的设备上 `转` 再点一下，换成哪一个圈：先绕竖轴，再前后、再左右。 */
const RINGS = [1, 0, 2];

export interface MovingHost {
  three: Three;
  into: HTMLElement;
  touch: boolean;
  stage: Stage;
  code: ModelCode;
  desk: Desk;
  /** 原件的描述：动画动着谁从这里看。 */
  json(): unknown;
  /** 选着的几件；换成选着这几件。 */
  chosen(): readonly string[];
  choose(parts: readonly string[]): void;
  labelOf(part: string): string;
  /** 底下说一句；手指的设备上写在底边那一条的上面，`lasting` 的一直在。 */
  say(text: string, lasting?: boolean): void;
  changed(): void;
}
export interface Moving {
  mode(): Mode | null;
  start(mode: Mode): void;
  done(): void;
  /** 选着的换了：手柄跟过去。 */
  picked(): void;
  /** 现在这一种怎么用。 */
  how(): string;
  grips: Grips;
  grab(at: At): boolean;
  pull(at: At): void;
  /** 松手：`keep` 是交一笔，不然作废。 */
  release(keep: boolean): void;
  draw(dark: boolean): void;
  stop(): void;
}

/** 给人看的长短。模型照规定按米读。 */
export function length(metres: number): string {
  const a = Math.abs(metres);
  const neat = (v: number, places: number): number => Number(v.toFixed(places));
  return a >= 1 ? `${neat(a, 2)} 米` : a >= 0.0095 ? `${neat(a * 100, 1)} 厘米` : `${neat(a * 1000, 1)} 毫米`;
}
/** 手抖不出零头：拖出来的数归到比一个屏幕点大一点的整数上（1、5、10 这几档）。 */
export function stepped(by: number, point: number): number {
  const ten = 10 ** Math.floor(Math.log10(point));
  const step = [1, 5, 10].map((k) => k * ten).find((one) => one >= point)!;
  return Number((Math.round(by / step) * step).toPrecision(9));
}

/** 真会动的是谁，和要说的那一句。`null` 的是挪不了。 */
export function reallyMoved(table: Table, json: unknown, parts: readonly string[], labelOf: (part: string) => string): { parts: string[]; words: string } {
  const tops = topmost(table, parts);
  const stuck = tops.filter((part) => (table.get(part) as PartData).carrier !== undefined);
  if (stuck.length > 0) {
    const on = (part: string): string => {
      const { carrier } = table.get(part) as PartData;
      return carrier === undefined ? part : carrier === null ? MODEL : `parts/${carrier}`;
    };
    const wide = topmost(table, [...new Set(tops.map(on))]);
    const all = wide.includes(MODEL) ? [MODEL] : wide;
    return { parts: all, words: `它连着骨骼，只能${all[0] === MODEL ? '整个模型' : `和「${labelOf(on(stuck[0]!))}」`}一起挪` };
  }
  if (tops.length !== 1 || tops[0] === MODEL) return { parts: tops, words: '' };
  const data = table.get(tops[0]!) as PartData;
  const under = [...table.keys()].filter((part) => part !== tops[0] && topmost(table, [part, tops[0]!]).join() === tops[0]).length;
  const moves = ((json as { animations?: { channels: { target: { node?: number; path: string } }[] }[] }).animations ?? []).some(({ channels }) => channels.some(({ target }) => target.path === 'translation' && target.node !== undefined && data.nodes.includes(target.node)));
  return { parts: tops, words: data.count > 0 ? `这 ${data.count} 处是一份，只能一起挪` : (data.looks?.length ?? 0) > 0 && under > 0 ? `挪它，底下 ${under} 件跟着走` : moves ? '整段动画都跟着挪' : '' };
}

export function connectMoving({ three: T, into, touch, stage, code, desk, json, chosen, choose, labelOf, say, changed }: MovingHost): Moving {
  const { edit } = code;
  const grips = newGrips(T, { into, touch, eye: stage.eye });
  let mode: Mode | null = null;
  let ring = RINGS[0]!;
  let words = '';
  let choosing = false;
  let held: { base: Table; parts: string[]; above: Record<string, number[]>; per: number } | null = null;
  const how = (kind: Mode): string => (kind === 'turn' && touch ? AGAIN : HOW[kind]);

  /** 描线撑大到真会动的那些；挪不了的说一句、手柄不出。 */
  function widen(kind: Mode): void {
    const now = reallyMoved(desk.raw(), json(), chosen(), labelOf);
    if (now.parts.join() !== [...chosen()].join()) {
      choosing = true;
      choose(now.parts);
      choosing = false;
    }
    say(now.words || how(kind), now.words === '');
  }
  /** 手柄摆在哪：单件是它转着缩着的那个中心，几件是它们共同的中心（和 `dragged` 绕着的是同一个）。 */
  function center(): { parts: string[]; at: [number, number, number]; above: Record<string, number[]> } | null {
    if (!desk.mayEdit()) return null;
    const raw = desk.raw();
    const parts = topmost(raw, chosen());
    if (parts.length === 0) return null;
    try {
      const above = Object.fromEntries(parts.map((part) => [part, stage.world()!.above(part)]));
      if (parts.length === 1) return { parts, above, at: centerOf(edit, raw, parts[0]!, above[parts[0]!]) };
      const now = desk.now();
      const all = parts.map((part) => (now.get(part) as PartData).box.center);
      return { parts, above, at: [0, 1, 2].map((k) => (Math.min(...all.map((c) => c[k]!)) + Math.max(...all.map((c) => c[k]!))) / 2) as [number, number, number] };
    } catch {
      return null; // 上一层缩成了零，或单挪不了：没有手柄，那句话按下去时说过
    }
  }
  function start(kind: Mode): void {
    if (!desk.mayEdit() || chosen().length === 0) return;
    desk.settle();
    stage.play(false);
    const was = mode;
    if (kind === 'turn' && was === 'turn' && touch) ring = RINGS[(RINGS.indexOf(ring) + 1) % RINGS.length]!;
    mode = kind;
    if (was === null) widen(kind);
    else say(how(kind), true);
    if (center() === null) say(stuckOn(), true);
    changed();
  }
  /** 出不来手柄的那一件为什么挪不了。 */
  function stuckOn(): string {
    for (const part of chosen()) try {
      stage.world()!.above(part);
    } catch (error) {
      return (error as Error).message;
    }
    return '';
  }
  function done(): void {
    if (mode === null) return;
    release(false);
    desk.settle();
    mode = null;
    say('');
    changed();
  }
  function release(keep: boolean): void {
    if (!held) return;
    held = null;
    words = '';
    grips.release();
    if (keep) desk.settle();
    else desk.drop();
    changed();
  }
  const WAYS: readonly [string, string][] = [['往左', '往右'], ['往下', '往上'], ['往后', '往前']];
  /** 沿这根轴走，在眼前是往哪。 */
  function wayOf(axis: number, by: number): string {
    if (axis === 1) return WAYS[1]![by > 0 ? 1 : 0];
    const way = new T.Vector3(axis === 0 ? by : 0, 0, axis === 2 ? by : 0);
    const [right, out] = [0, 2].map((n) => way.dot(new T.Vector3().setFromMatrixColumn(stage.eye.camera.matrixWorld, n))) as [number, number];
    return Math.abs(right) >= Math.abs(out) ? (right > 0 ? '往右' : '往左') : out > 0 ? '往外' : '往里';
  }
  return {
    grips, start, done, release, how: () => (mode === null ? '' : how(mode)),
    mode: () => mode,
    picked() {
      if (mode === null || choosing) return;
      desk.settle();
      if (chosen().length > 0) {
        widen(mode);
        if (center() === null) say(stuckOn(), true);
      } else say('点一件要挪的', true);
    },
    grab(at) {
      if (mode === null || held) return false;
      const on = center();
      if (!on || !grips.grab(at)) return false;
      const [a, b] = [stage.onScreen(new T.Vector3(...on.at)), stage.onScreen(new T.Vector3(...on.at).add(new T.Vector3().setFromMatrixColumn(stage.eye.camera.matrixWorld, 0)))];
      held = { base: desk.raw(), parts: on.parts, above: on.above, per: 1 / Math.max(1e-9, Math.hypot(b[0] - a[0], b[1] - a[1])) };
      return true;
    },
    pull(at) {
      const pulled = held && grips.pull(at);
      if (!held || !pulled) return;
      const along = (v: number): number[] => [0, 1, 2].map((k) => (k === pulled.axis ? v : 0));
      let [drag, read]: [{ move?: number[]; rotate?: number[]; scale?: number }, string] = [{}, ''];
      if (pulled.mode === 'move') {
        const by = stepped(pulled.by, held.per);
        [drag, read] = [{ move: along(by) }, by === 0 ? '没动' : `${wayOf(pulled.axis, by)} ${length(by)}`];
      } else if (pulled.mode === 'turn') {
        const by = Math.round((pulled.by * 180) / Math.PI);
        [drag, read] = [{ rotate: along(by) }, `${by < 0 ? '−' : ''}${Math.abs(by)}°`];
      } else [drag, read] = [{ scale: Math.round(pulled.by * 100) / 100 }, `${Math.round(pulled.by * 100)}%`];
      const why = desk.attempt(edit.dragged(held.base, held.parts, { ...drag, above: held.above }) as Record<string, ModelEdits>, held.base);
      if (why) say(why, true);
      else if (pulled.mode !== 'size') words = read;
      else {
        // 大小写的是一共多大，和「这一件」里的是同一个数。
        const { size } = numbersOf(edit, desk.raw(), held.parts);
        words = size === null ? read : `${Math.round(size * 100)}%`;
      }
      changed();
    },
    draw(dark) {
      const on = mode === null || desk.peeking() ? null : center();
      grips.draw(on && { mode: mode!, center: new T.Vector3(...on.at), ring }, words, dark);
    },
    stop() {
      grips.stop();
    },
  };
}
