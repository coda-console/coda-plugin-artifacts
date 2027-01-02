// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 圈着的几处：一列锚（`places.ts`），记的是原件上的拍和轨。画面亮哪几块、选中条写什么、报给助手的，读的都是这一列；
 * 加减经共用的 `picks`（`createPicks`），它从 `hand` 读写这里。
 */
import type { Place } from '@openartifactsai/editor-kit';
import { peek } from './places.ts';

export interface Picked {
  /** 交给 `createRemarks` 的那一只手。 */
  readonly hand: { read(): readonly Place<string>[]; write(places: readonly Place<string>[]): void };
  anchors(): string[];
  /** 正好圈着一处时的那一处。 */
  one(): { place: Place<string>; kind: 'tracks' | 'clip' | 'span' } | null;
  /** 编排换了：`keeps` 说还在不在，回答放下了几处。 */
  carry(to: (anchor: string) => string, keeps: (anchor: string) => boolean): number;
  clear(): void;
}

export function newPicked(changed: () => void): Picked {
  let chosen: readonly Place<string>[] = [];
  const write = (places: readonly Place<string>[]): void => {
    chosen = places;
    changed();
  };
  return {
    hand: { read: () => chosen, write },
    anchors: () => chosen.map(({ anchor }) => anchor),
    one() {
      const [place] = chosen;
      const said = chosen.length === 1 ? peek(place!.anchor) : null;
      return said && { place: place!, kind: said.tracks ? 'tracks' : said.clip === undefined ? 'span' : 'clip' };
    },
    carry(to, keeps) {
      const next = chosen.map((one) => ({ ...one, anchor: to(one.anchor) }));
      const left = next.filter(({ anchor }) => keeps(anchor));
      if (left.length < chosen.length || next.some((one, n) => one.anchor !== chosen[n]!.anchor)) write(left);
      return next.length - left.length;
    },
    clear() {
      if (chosen.length > 0) write([]);
    },
  };
}
