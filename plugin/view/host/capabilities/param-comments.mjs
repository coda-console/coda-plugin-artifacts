// 挂在参数上的批注：模块里锚是线程的 location.keys（人从画面里点过来的，另有 location.from），anchor 是空串；没指参数的是整份。
// 编辑器里锚是这几样的 JSON（tune-editor 的 anchors.ts 读写同一个样子）。
import { anchoredComments } from './anchored-comments.mjs';

const isKeys = (keys) => Array.isArray(keys) && keys.length > 0 && keys.every((one) => typeof one === 'string');
const pointed = ({ keys, from } = {}) => (isKeys(keys) ? { keys, ...(typeof from === 'string' && from !== '' ? { from } : {}) } : null);

const read = (anchor) => {
  try {
    return pointed(JSON.parse(anchor));
  } catch {
    return null;
  }
};

export const paramComments = (comments) => anchoredComments(comments, {
  shown({ location }) {
    const at = pointed(location);
    return at ? JSON.stringify(at) : '';
  },
  stored: (anchor, { keys: _keys, from: _from, ...location } = {}) => ({ anchor: '', location: { ...location, ...read(anchor) } }),
});
