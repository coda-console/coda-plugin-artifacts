// 已修改（Coda Artifacts）：新增文件。写进白板时贴纸跟着宿主走的那一步：模块的规整（plugin/lib/formats/board.mjs）和视图的规整（settle.ts）用同一份。见 vendor/open-artifacts/CHANGES.md。

import { composeBoard, elementIdOfPath, elementPath, type DocumentMap, type DocumentValue } from './codec.ts';
import { canonicalValuesEqual } from './json.ts';
import { parseBoardContent } from './normalize.ts';
import { followStickerHosts } from './sticker-hosts.ts';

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
 * with it, and unlocking such a sticker does not move it.
 */
export function followedStickers(documents: DocumentMap, before: DocumentMap, touched: Iterable<string>): Map<string, DocumentValue> {
  const changes = new Map<string, DocumentValue>();
  const written = new Set(touched);
  const due = new Set<string>();
  for (const [path, data] of documents) {
    const id = elementIdOfPath(path);
    if (id === undefined || data.type !== 'sticker' || !Array.isArray(data.on)) continue;
    const host = data.on[0];
    const was = before.get(path);
    const placed = written.has(path) && !(was !== undefined && was.x === data.x && was.y === data.y && canonicalValuesEqual(was.on ?? null, data.on));
    if (placed || (typeof host === 'string' && written.has(elementPath(host)))) due.add(id);
  }
  if (due.size === 0) return changes;

  // In drawing order: a sticker sits only on what is drawn under it.
  const { elements } = parseBoardContent({ elements: composeBoard(documents).content.elements });
  const followed = followStickerHosts(elements);
  followed.forEach((element, index) => {
    if (element === elements[index] || element.type !== 'sticker' || !due.has(element.id)) return;
    const path = elementPath(element.id);
    const { on: _on, ...doc } = documents.get(path)!;
    changes.set(path, { ...doc, x: element.x, y: element.y, ...(element.on === undefined ? {} : { on: element.on }) });
  });
  return changes;
}
