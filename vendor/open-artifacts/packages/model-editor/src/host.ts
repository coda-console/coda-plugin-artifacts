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
