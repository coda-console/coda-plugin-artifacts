// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 图片上的可调面板：怎么开、怎么采纳、停在哪都在 editor-kit 的 dials/，这里是图片自己的那几样：哪一层、字和小图占哪、怎么盖上去、写不进时怎么说。 */
import type { PictureDocs, ProposalsCapability } from '@openartifactsai/runtime';
import { createPanels as panelsOf, docsOver, type PanelFormat, type Panels } from '@openartifactsai/editor-kit/dials';
import { itemCode } from './changes.ts';
import type { Desk } from './desk.ts';

const idOf = (path: string): string => path.slice('layers/'.length);

export function pictureFormat(desk: Desk): PanelFormat {
  const { doc, frame } = desk.layers.code;
  return {
    ...itemCode(desk.layers.code), idOf,
    /** 字、小图各占哪一块。字的像素还没到的先不给，到了再补；给过的不变，放大缩小时不来回差一两点。 */
    boxes(docs, had) {
      const from = docs as PictureDocs;
      const things = desk.sight.list(from).filter(({ kind }) => kind === 'text' || kind === 'picture');
      const boxes = Object.fromEntries(things.flatMap(({ id }) => {
        if (had[id]) return [[id, had[id]]];
        const box = desk.sight.boxOnPaper(from, id);
        return box ? [[id, { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] }]] : [];
      }));
      return { boxes, whole: Object.keys(boxes).length === things.length };
    },
    settle(docs, changes) {
      const before = docs as unknown as PictureDocs;
      const after = docsOver(before, Object.fromEntries(changes));
      const why = (path: string) => doc.problemOf(path, changes.get(path)) ?? (path === 'frame' ? frame.frameProblem(after, before) : undefined);
      return {
        changes,
        unreadable: [...changes].flatMap(([path, data]) => {
          const reason = data === null ? undefined : why(path);
          return reason === undefined ? [] : [{ path, what: path === 'frame' ? '裁剪' : desk.still(idOf(path))?.name ?? idOf(path), reason }];
        }),
      };
    },
    cover: (changes) => desk.cover(changes && ((docs) => docsOver(docs, changes))),
  };
}

export const createPanels = (host: ProposalsCapability, desk: Desk, redraw: () => void, learned: () => void): Panels => panelsOf(host, desk.layers, pictureFormat(desk), redraw, learned);
