// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 宿主给三维的那一样能力（`parts`）：零件表、原件的字节、three、认件和写角度时刻的那几个函数（模块和后台画图用的同一份，`plugin/lib/three-d/`）。
 * 都由宿主载好交进来，不打进这个包；这里不另写一份规则。
 */
import type { ModelCode, ModelData, ModelPlace, ModelTable, PartsCapability as Shared } from '@openartifactsai/runtime';
import type { Libs } from './three.ts';

export type { ModelCode, ModelData, PartData } from '@openartifactsai/runtime';
export type Table = ModelTable;
export type PartsCapability = Shared<Libs>;

export const MODEL = 'model';
export const modelOf = (table: Table): ModelData => table.get(MODEL) as ModelData;

/** 一处跟着换过的文件走一步：和模块跟批注的是同一个函数。说不准的带 `sure: 'guess'`，推的带 `'likely'`。 */
export function carried<P extends ModelPlace>(code: ModelCode, place: P, before: Table, after: Table): P {
  return code.places.follow(place, { path: MODEL, before: modelOf(before), after: modelOf(after), documents: { before, after } }).location;
}
/** 整个模型、又没带点：一句话里只能单独说。 */
export const bareWhole = (place: ModelPlace): boolean => place.part === MODEL && place.point === undefined;

/**
 * 写了一半的那句（一处或几处）换了文件跟一步，**跟完以后每一处都发得出去**。认得到、推得到的照跟。认不到的改说整个模型：
 * 带着点、`at` 又算得出它落在模型哪儿的带上模型上那一点；没带点的、算不出的没有点，这样的和别的处一起时去掉。两处跟到同一件的并成一处。
 * `at` 只问记着改之前那一版的点（要那一版的画面才算得出）。回答的 `places` 和给的一一对齐，`null` 是这一处去掉；
 * `dropped`：认不准、去掉了几处；`whole`：改说整个模型的有几处。
 */
export function followedPlaces<P extends ModelPlace>(code: ModelCode, places: readonly P[], before: Table, after: Table, at: (place: P) => readonly number[] | null): { places: (ModelPlace | null)[]; dropped: number; whole: number } {
  const src = modelOf(before).src;
  const went = places.map((place): { to: ModelPlace; lost: boolean } => {
    const to = carried<ModelPlace>(code, place, before, after);
    if (to.sure !== 'guess' && after.has(to.part)) return { to, lost: false };
    const point = place.point && (place.src === undefined || src.startsWith(place.src)) ? at(place) : null;
    // 时刻、藏着的照整个模型再跟这一步：动画的段换了文件要照两版认。
    const { normal: _normal, point: _point, sure: _sure, words: _words, ...rest } = place as ModelPlace & Record<string, unknown>;
    const { src: _src, ...said } = carried<ModelPlace>(code, { ...rest, part: MODEL }, before, after);
    return { to: point ? { ...said, point: [...point] } as ModelPlace : said, lost: true };
  });
  let kept = went.map((_, n) => n);
  let dropped = 0;
  if (kept.length > 1) {
    const others = kept.filter((n) => !bareWhole(went[n]!.to));
    // 一处指得出的都没有：留一处，说整个模型。
    dropped = others.length > 0 ? kept.length - others.length : 0;
    kept = others.length > 0 ? others : [0];
    // 两处跟到了同一件：一句里只说一次，带点的那个留下。
    const best = new Map<string, number>();
    for (const n of kept) {
      const { part, point } = went[n]!.to;
      const had = best.get(part);
      if (had === undefined || (point && !went[had]!.to.point)) best.set(part, n);
    }
    kept = kept.filter((n) => went[n]!.to.part === MODEL || best.get(went[n]!.to.part) === n);
  }
  return { places: went.map(({ to }, n) => (kept.includes(n) ? to : null)), dropped, whole: kept.filter((n) => went[n]!.lost).length };
}
/** 时间轴 `clip` 那一段上的点：批注记的那一刻在哪儿，问 `momentAt`（和画图、写地址的同一份）；没记时刻的不点。 */
export function dotsOn(code: ModelCode, model: ModelData | undefined, clip: string, threads: readonly { id: string; place: ModelPlace | null }[]): { id: string; time: number }[] {
  return threads.flatMap(({ id, place }) => {
    const at = !model || place?.time === undefined ? null : code.view.momentAt(model, place);
    return at?.clip === clip ? [{ id, time: at.time }] : [];
  });
}
/** 挑中的那一件换了文件以后是哪一件：认得准才算，推的、说不准的是 null。 */
export function stillPicked(code: ModelCode, part: string, before: Table, after: Table): string | null {
  if (!before.has(part)) return null;
  const went = carried<ModelPlace>(code, { part, src: modelOf(before).src.slice(0, 16) }, before, after);
  return went.sure === undefined && after.has(went.part) ? went.part : null;
}
