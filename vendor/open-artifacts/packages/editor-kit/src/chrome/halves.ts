// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 右上两颗的数，批注和调整各交一半：各给一个外框的替身，它的 `assistant` 只认自己那一半，合起来再交给真外框。别的方法原样是那一个外框的。
 * 调批注那一半的照常写 `chrome.assistant({ tune: null, comments: { count } })`，`tune` 不看；调整那一半反过来。
 */
import type { Assistant, Chrome } from './index.ts';

export function assistantHalves(chrome: Chrome): { talk: Chrome; tune: Chrome } {
  let tune: Assistant['tune'] = null;
  let comments: Assistant['comments'] = { count: 0 };
  const half = (take: (next: Assistant) => void): Chrome => ({
    ...chrome,
    assistant(next) {
      take(next);
      chrome.assistant({ tune, comments });
    },
  });
  return { talk: half((next) => { comments = next.comments; }), tune: half((next) => { tune = next.tune; }) };
}
