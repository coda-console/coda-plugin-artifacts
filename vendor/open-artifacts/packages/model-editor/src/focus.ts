// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 焦点，两半都在这里接：人从哪看、停在哪一刻、选着哪一件（助手来问时答）；助手指着的、正弄着的画在那一件现在的地方。
 *
 * 报的样子：`seeing` 是 `{ turn, clip?, time? }`，`selected` 和批注的 `location` 一个样子（不带角度、时刻），选着几件的另带 `places`；指着的一处也是批注的 `location`。
 * 停在哪（宿主替这一页记着，再打开时还给它）：`{ turn?, clip?, time?, old?, parts?, src?, hidden?, solo? }`，角度是整个看着的不写；
 * 藏着、只看着的三项只在藏了什么时写，`src` 是它们照的那一份原件。
 */
import { createPointed, createWorking } from '@openartifactsai/editor-kit/focus';
import type { Rect } from '@openartifactsai/editor-kit/chrome';
import type { FocusCapability, JsonRecord, PointedSpot } from '@openartifactsai/runtime';
import type { Turn } from './eye.ts';
import { unstow, type Own } from './look.ts';
import type { ModelCode } from './host.ts';
import type { Place } from './remarks.ts';
import type { Stage } from './stage.ts';
import type { Mesh } from './three.ts';
import type { Part, Recorded } from './world.ts';

export interface FocusHost {
  stage: Stage;
  code: ModelCode;
  focus: FocusCapability;
  content: HTMLElement;
  /** 那句话、边上的指路画在哪。 */
  layer: HTMLElement;
  picked(): JsonRecord | null;
  /** 正套着哪块面板的效果。 */
  trying(): string | null;
  /** 看着哪一个旧版本。 */
  old(): number | null;
  /** 零件清单和一打开时不一样的开关。 */
  parts(): boolean | null;
  /** 眼前藏着、只看着的，和它照的是哪一份。 */
  shown(): { src?: string; hidden?: string[]; solo?: string[] };
  /** 停在哪里头藏着、只看着的那几项。 */
  kept(): object;
  /** 指的那一件藏着：露出来。 */
  reveal(location: JsonRecord): void;
  /** 画着的是第几版；眼前还是旧的一份时说不出。 */
  version(): number | null;
  /** 这会儿画不出来的缘故。 */
  blank(): string | null;
  /** 画出来过没有。 */
  painted(): boolean;
  away(): boolean;
  goTo(place: Place, said?: object): void;
}
export interface PageFocus {
  moved(): void;
  /** 这一件在页面上占哪一块。 */
  rectOf(part: string): Rect | null;
  /** 助手指着的那几件：描紫线。 */
  lit(): readonly Mesh[];
  /** 指着的里头在背面的、藏着的；`go` 带人去看它。 */
  behind(): readonly { id: string; place: Place; go(): void }[];
  dismiss(): boolean;
  stop(): void;
}

const isTurn = (value: unknown): value is Turn => {
  const { yaw, pitch, dist, target } = (value ?? {}) as Partial<Turn>;
  return [yaw, pitch, dist].every(Number.isFinite) && dist! > 0 && Array.isArray(target) && target.length === 3 && target.every(Number.isFinite);
};
/** 宿主记着的里头，停在哪；认不出的当没有。 */
export interface Stayed {
  turn?: Turn; clip?: string; time?: number; old?: number; parts?: boolean;
  /** 藏着、只看着的，和它们、段名照哪一份原件说的；号对不对由 `readShown`、`momentAt` 认。 */
  look?: { src: string; hidden?: string[]; solo?: string[] };
  /** 看法是借来的时候放着的自己那一份（`look.ts`）。 */
  mine?: Omit<Own, 'src' | 'shown'> & { shown: { hidden: string[]; solo: string[] } };
}
export function stayIn(stayed: JsonRecord | undefined): Stayed {
  const { turn, clip, time, old, parts, src, hidden, solo, mine: kept } = stayed ?? {};
  const look = typeof src === 'string' ? { src, ...unstow({ hidden, solo }) } : undefined;
  const own = (kept ?? {}) as JsonRecord;
  const moment = typeof own['clip'] === 'string' && Number.isFinite(own['time']) ? { clip: own['clip'], time: own['time'] as number } : {};
  const mine = isTurn(own['turn']) ? { turn: own['turn'], turned: own['turned'] === true, ...moment, shown: unstow(own) } : undefined;
  return { ...(isTurn(turn) ? { turn } : {}), ...(typeof clip === 'string' && Number.isFinite(time) ? { clip, time: time as number } : {}), ...(Number.isInteger(old) ? { old: old as number } : {}), ...(typeof parts === 'boolean' ? { parts } : {}), ...(look ? { look } : {}), ...(mine ? { mine } : {}) };
}

export function connectFocus({ stage, code, focus, content, layer, picked, trying, old, version, blank, painted, away, goTo, parts, shown, kept, reveal }: FocusHost): PageFocus {
  const partOf = (location: JsonRecord): Part | null => (typeof location.part === 'string' ? stage.world()?.part(location.part) ?? null : null);
  /** 只说了是哪一件的，指它的正中。 */
  const placeOf = (location: JsonRecord): Place | null => {
    const part = partOf(location);
    if (!part) return null;
    const given = location as unknown as Partial<Place>;
    if (Array.isArray(given.point)) return { turn: stage.eye.now(), ...given, part: part.id, point: given.point };
    const seen = stage.world()!.points(part);
    const points = seen.length > 0 ? seen : stage.world()!.points(part, true);
    const middle = points.reduce((sum, p) => sum.add(p), stage.eye.camera.position.clone().multiplyScalar(0)).multiplyScalar(1 / Math.max(1, points.length));
    return { turn: stage.eye.now(), part: part.id, point: part.obj.worldToLocal(middle).toArray() };
  };
  const pageBox = (part: Part | null): Rect | null => {
    const box = part && stage.frame(part);
    if (!box) return null;
    const { x, y } = content.getBoundingClientRect();
    return { x: x + box[0], y: y + box[1], w: box[2] - box[0], h: box[3] - box[1] };
  };
  const around = (boxes: readonly (Rect | null)[]): Rect | null => {
    const all = boxes.filter((one) => one !== null);
    if (all.length === 0) return null;
    const [x, y] = [Math.min(...all.map((one) => one.x)), Math.min(...all.map((one) => one.y))];
    return { x, y, w: Math.max(...all.map((one) => one.x + one.w)) - x, h: Math.max(...all.map((one) => one.y + one.h)) - y };
  };
  /** 带人去看：说了从哪看就照它，没说就转到那一处朝着人。 */
  function go(location: JsonRecord): void {
    if (!partOf(location)) return;
    // 带着看法的照它的；没带的以眼前的为底，只把这一件露出来。
    if (!isTurn(location.turn)) reveal(location);
    const part = partOf(location);
    const place = placeOf(location);
    if (!part || !place) return;
    if (isTurn(location.turn)) return goTo(place, location);
    const world = stage.world()!;
    const way = world.facing(place);
    const { yaw, pitch } = stage.eye.now();
    if (stage.sight(place, `go ${JSON.stringify(place.point)}`, location as unknown as Recorded) === 'back' && way) stage.lookFrom(Math.atan2(way.x, way.z), Math.max(-1.2, Math.min(1.2, Math.asin(Math.max(-1, Math.min(1, way.y))))));
    else stage.lookFrom(yaw, pitch);
  }
  const hidden = (): boolean => old() !== null || trying() !== null || away() || !painted();
  let spots: readonly PointedSpot[] = [];
  const time = (): { clip?: string; time?: number } => (stage.timed() ? code.view.thisMoment(stage.world()?.model.clips ?? [], stage.clip(), stage.time()) : {});

  const watching = focus.watch(() => {
    if (!painted()) return null;
    const place = picked();
    const was = old();
    const wrong = blank();
    const now = { seeing: { turn: stage.eye.now(), ...time(), ...shown() } as unknown as JsonRecord, selected: place, ...(wrong ? { blank: wrong } : {}) };
    const title = trying();
    if (was === null && title !== null) return { at: null, ...now, trying: title }; // 套着面板的效果：眼前的不是哪一版
    return was !== null ? { at: wrong ? null : was, ...now, old: true } : { at: version(), ...now };
  }, () => {
    if (!painted()) return null;
    const was = old();
    const open = parts();
    return { ...(stage.whole() ? {} : { turn: stage.eye.now() }), ...time(), ...(was === null ? {} : { old: was }), ...(open === null ? {} : { parts: open }), ...kept() } as unknown as JsonRecord;
  });
  const surface = { frame: () => content, layer: () => ({ near: layer, edge: layer }), hidden };
  const pointed = createPointed(focus, {
    ...surface,
    box: (spot) => pageBox(partOf(spot.location)),
    // 不画圈，直接给那几件描线。
    paint(next) {
      spots = next ?? [];
      stage.soon();
    },
    go: (spot) => go(spot.location),
    ready: painted,
  });
  const working = createWorking(focus, {
    ...surface,
    box: (work) => around(work.spots.map((spot) => pageBox(partOf(spot.location)))),
    go: (work) => {
      if (work.spots[0]) go(work.spots[0].location);
    },
  });
  const tap = (event: MouseEvent): void => pointed.tap(event.clientX, event.clientY);
  content.addEventListener('click', tap);
  return {
    moved() {
      watching.moved();
      pointed.moved();
      working.moved();
    },
    rectOf: (id) => pageBox(stage.world()?.part(id) ?? null),
    lit: () => (hidden() ? [] : spots.flatMap((spot) => partOf(spot.location)?.all ?? [])),
    behind: () => (hidden() ? [] : spots.flatMap((spot, n) => {
      const place = placeOf(spot.location);
      if (!place) return [];
      const sight = stage.sight(place, `pointed ${n}`, spot.location as unknown as Recorded);
      return sight === 'hidden' || (sight === 'back' && Array.isArray(spot.location.point)) ? [{ id: `pointed ${n}`, place, go: () => go(spot.location) }] : [];
    })),
    dismiss: pointed.dismiss,
    stop() {
      content.removeEventListener('click', tap);
      watching.stop();
      pointed.stop();
      working.stop();
    },
  };
}
