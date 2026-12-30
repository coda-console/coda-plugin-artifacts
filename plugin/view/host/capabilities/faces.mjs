// faces 能力（OA 契约之外，我们加的）：白板上的大链接卡要看别的文件里面时用（docs/module-api.md 的「文件卡面」）。只读：看了等于没打开。
// 形状见 runtime/src/capabilities.ts 的 FacesCapability，模块那一半是 plugin/lib/faces.mjs。
// - 「旧了」跟着白板自己的事件流来（{ type: 'face', paths }），不补发；所以每次连上都说一遍「全部都旧了」，页面带着手上的 have 去核对。
// - 交像素的格式：模块给的是票，这里换成地址。
// - 各格式怎么画不归这里：模块给什么就交什么，画法在编辑器里（editor-kit 的 face/；白板的在 whiteboard-editor/src/export/board-face.ts）。
import { ArtifactError } from '../errors.mjs';
import { LIMIT_MS } from '../keep-up.mjs';
import { createLink } from '../link.mjs';
import { call, SERVICE } from '../service.mjs';

/** `id`：白板的文件编号；`view`：这个画面的编号，和事件流带的是同一个；`formatOf(path)`：按名字是哪种格式（formats/index.mjs 的 formatFor）；`limit`：一次请求的时限。 */
export function connectFaces({ id, session, view, link = createLink(), formatOf, limit = LIMIT_MS }) {
  const listeners = new Set();
  const closed = new AbortController();
  const tell = (paths) => {
    for (const listener of [...listeners]) listener(paths);
  };
  return {
    capability: {
      sees: (path) => formatOf(path)?.face === true,
      formatOf: (path) => formatOf(path)?.name,
      icon: (path) => formatOf(path)?.icon,
      async ask({ signal, ...ask }) {
        const both = AbortSignal.any([closed.signal, signal]);
        const { ticket, ...face } = await call(`files/files/${id}/face`, { session, view, ...ask }, { signal: both, limit }).catch((error) => {
          throw new ArtifactError(error.code ?? 'unavailable', error.message);
        });
        return ticket === undefined ? face : { ...face, url: `${SERVICE}files/files/${id}/faces/${ticket}/look.webp` };
      },
      onStale(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    take(raw) {
      for (const event of link.take(raw)) {
        if (event.type === 'face') tell(event.paths);
        if (event.type === 'connection' && event.connected) tell(null);
      }
    },
    close() {
      closed.abort();
      listeners.clear();
    },
  };
}
