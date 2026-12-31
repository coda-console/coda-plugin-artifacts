// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 宿主给三维的那一样能力（`parts`）：零件表、原件的字节、three、认件和写角度时刻的那几个函数（模块和后台画图用的同一份，`plugin/lib/three-d/`）。
 * 都由宿主载好交进来，不打进这个包；这里不另写一份规则。
 */
import type { ModelData, ModelTable, PartsCapability as Shared } from '@openartifactsai/runtime';
import type { Libs } from './three.ts';

export type { ModelCode, ModelData, PartData } from '@openartifactsai/runtime';
export type Table = ModelTable;
export type PartsCapability = Shared<Libs>;

export const MODEL = 'model';
export const modelOf = (table: Table): ModelData => table.get(MODEL) as ModelData;
