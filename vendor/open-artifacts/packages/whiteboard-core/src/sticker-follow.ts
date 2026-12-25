// 已修改（Coda Artifacts）：新增文件。写进白板时贴纸跟着宿主走的那一步：模块的规整（plugin/lib/formats/board.mjs）和视图的规整（settle.ts）用同一份。见 vendor/open-artifacts/CHANGES.md。

import { findStickerHost } from './attachments.ts';
import { composeBoard, elementIdOfPath, elementPath, type DocumentMap, type DocumentValue } from './codec.ts';
import { canonicalValuesEqual } from './json.ts';
import { parseBoardContent } from './normalize.ts';
import { followStickerHosts } from './sticker-hosts.ts';

export interface FollowOptions {
  /** A sticker the write makes without `on` records the host it is put on (what an agent adds). */
  place?: boolean;
  /** A locked sticker the write does not put anywhere is left out: whoever takes the write moves it along. */
  leaveLocked?: boolean;
}

/**
 * The stickers a write takes along, path → the document with `x`, `y` and
 * `on` as {@link followStickerHosts} has them. `documents`: the board with
 * the write made; `before`: the board it was made on; `touched`: the paths
 * it writes.
 *
 * Only those the write concerns: a sticker whose recorded host it writes,
 * and one it puts somewhere (`x`, `y` or `on` not as they were) that is not
 * at its recorded place. So a record left stale by something else (the file
 * changed from outside) is not taken up by a write that has nothing to do
 * with it, and unlocking such a sticker does not move it. A new sticker
 * gets the host {@link findStickerHost} finds, as one put down by hand does;
 * one already there that has none was taken off on purpose.
 */
export function followedStickers(documents: DocumentMap, before: DocumentMap, touched: Iterable<string>, options: FollowOptions = {}): Map<string, DocumentValue> {
  const changes = new Map<string, DocumentValue>();
  const written = new Set(touched);
  const due = new Set<string>();
  const added = new Set<string>();
  for (const [path, data] of documents) {
    const id = elementIdOfPath(path);
    if (id === undefined || data.type !== 'sticker') continue;
    const was = before.get(path);
    if (!Array.isArray(data.on)) {
      if (options.place && written.has(path) && was?.type !== 'sticker') added.add(id);
      continue;
    }
    const host = data.on[0];
    const placed = written.has(path) && !(was !== undefined && was.x === data.x && was.y === data.y && canonicalValuesEqual(was.on ?? null, data.on));
    if (!placed && options.leaveLocked && was?.locked === true) continue;
    if (placed || (typeof host === 'string' && written.has(elementPath(host)))) due.add(id);
  }
  if (due.size === 0 && added.size === 0) return changes;

  // In drawing order: a sticker sits only on what is drawn under it.
  const { elements } = parseBoardContent({ elements: composeBoard(documents).content.elements });
  const followed = due.size === 0 ? elements : followStickerHosts(elements);
  followed.forEach((element, index) => {
    if (element === elements[index] || element.type !== 'sticker' || !due.has(element.id)) return;
    const path = elementPath(element.id);
    const { on: _on, ...doc } = documents.get(path)!;
    changes.set(path, { ...doc, x: element.x, y: element.y, ...(element.on === undefined ? {} : { on: element.on }) });
  });
  for (const element of elements) {
    if (element.type !== 'sticker' || !added.has(element.id)) continue;
    const host = findStickerHost(element, elements);
    const path = elementPath(element.id);
    if (host !== undefined) changes.set(path, { ...documents.get(path)!, on: [host.id, host.x, host.y, element.x, element.y] });
  }
  return changes;
}
