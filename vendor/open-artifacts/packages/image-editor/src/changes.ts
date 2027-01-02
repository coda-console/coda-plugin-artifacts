// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 图片的文档怎么切成一项一项（`text.size`、`adjust.light`、`adjust.greens`、`at`……），交给 editor-kit 的 dials/changes.ts 算采纳改了哪几处。
 * 哪些算一项，照模块按步撤销的那份分法（plugin/lib/image/items.mjs）：一种颜色的三个数是一项，圈是一项。没有的裁剪当空的那份，调色里没写的当 0。
 */
import type { LayersCode } from '@openartifactsai/runtime';
import { changesOf as changesIn, type Changes, type ItemCode } from '@openartifactsai/editor-kit/dials';

type Spot = [number, number];
/** 一层挪过的，接着挪同样的差；别的接不上。 */
const moved = (path: string, item: string, { from, to, now }: { from: unknown; to: unknown; now: unknown }): unknown => {
  if (item !== 'at' || !from || !to || !now) return undefined;
  const [a, b, c] = [from as Spot, to as Spot, now as Spot];
  return [0, 1].map((k) => c[k]! + b[k]! - a[k]!);
};
const toned = (data: unknown, item: string): boolean => item.startsWith('adjust.') && (data as { adjust?: { type?: string } } | undefined)?.adjust?.type === 'tone';

export const itemCode = ({ doc, items }: Pick<LayersCode, 'doc' | 'items'>): ItemCode => ({ itemsOf: items.itemsOf, putItem: items.putItem, blankOf: doc.blankOf, zero: toned, onto: moved });
export const changesOf = (code: Pick<LayersCode, 'doc' | 'items'>): Changes => changesIn(itemCode(code));
