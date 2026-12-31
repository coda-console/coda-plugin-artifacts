// 假格式的「一处在哪」三件（plugin/lib/formats/index.mjs）：指的都是整个文档，或整份文件。
import { BufferError } from '../../plugin/lib/errors.mjs';

/**
 * `at(location)`：指的是哪个文档，回答路径；说的是整份或说不出的回答 null。`of(名字, documents)`：短写指的那一处，{ anchor, label, location }，没有回答 undefined。
 * `whole`：整份在哪几个文档里。
 */
export function docPlaces({ at = () => null, of = () => undefined, whole = [] }) {
  const tell = (location, documents) => {
    const path = at(location);
    if (path === null) return { docs: location?.whole === true ? whole : [], moves: false, whole: true, path: [] };
    if (documents && !documents.get(path)) return { docs: [path], moves: false, gone: true };
    return { docs: [path], moves: false, path: path.split('/') };
  };
  const labelOf = (location) => ({ anchor: '', label: at(location) ?? '整份', location });
  return {
    tell,
    follow(location, { path, before, after }) {
      const mine = tell(location).docs.includes(path);
      return { location, touched: mine && before !== undefined, ...(mine && after === null ? { gone: true } : {}) };
    },
    readPlace(list, documents) {
      const [one] = list.map((asked) => {
        if (asked.location) return labelOf(asked.location);
        const found = of(asked.short ?? asked.path.join('/'), documents);
        if (!found) throw new BufferError('not_found', `没有这一处：${asked.short ?? asked.path.join('/')}`);
        return found;
      });
      return one;
    },
  };
}
