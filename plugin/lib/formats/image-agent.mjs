// 助手读、写、看图片（tools.mjs 的 read、write、look 问格式的 agent 成员，见 formats/index.mjs）。
import { BufferError } from '../errors.mjs';
import { aim, isPath, known } from '../image/doc.mjs';
import { boxesFor } from '../image/serve.mjs';
import { circledIn, listLayers } from './image-places.mjs';

const LAYER = 'layers/';
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const idOf = (path) => path.slice(LAYER.length);

/** `serve`：image/serve.mjs 的那几样。 */
export const imageAgentOn = (serve) => Object.freeze({
  writable: 'layers/<编号>',
  allows: (path) => path.startsWith(LAYER) && isPath(path),

  /** 照批注圈的那块写的（area: { item, … }）换成点；别的原样。`spot(条目编号)` → 那条批注的位置。 */
  async check(writes, documents, { spot }) {
    return Promise.all(writes.map(async (write) => {
      const field = write.op === 'update' ? 'patch' : 'data', given = write[field];
      if (!isObject(given?.area) || given.area.item === undefined) return write;
      const { item, ...area } = given.area;
      if (area.points !== undefined) throw new BufferError('invalid', `${write.path}：area 里 item 和 points 只给一个`);
      const points = circledIn(await spot(item), documents);
      if (typeof points === 'string') throw new BufferError('invalid', `${write.path}：${points}`);
      return { ...write, [field]: { ...given, area: { ...area, type: 'polygon', points } } };
    }));
  },

  /** `docs`：路径 → { data, sha256 }。`boxes`：量好的框，编号 → [x, y, 宽, 高]。 */
  read(docs, { ids, boxes }) {
    const documents = new Map([...docs].map(([path, { data }]) => [path, data])), { data, sha256 } = docs.get('canvas');
    return {
      canvas: { path: 'canvas', hash: sha256, w: data.w, h: data.h, kind: data.kind },
      layers: listLayers(documents, known).map(({ id, data: layer, unknown }) => {
        if (unknown) return { id, unknown };
        const path = `${LAYER}${id}`, aimed = aim(documents, layer), box = boxes?.get(id);
        return {
          id, path, kind: layer.kind, name: layer.name, by: layer.by, hash: docs.get(path).sha256, ...(box ? { box } : {}),
          ...(layer.hidden ? { hidden: true } : {}), ...(layer.locked ? { locked: true } : {}), ...(aimed.ok ? {} : { off: aimed.why }),
        };
      }),
      ...(ids ? { full: ids.map((id) => {
        const path = id === 'canvas' ? id : `${LAYER}${id}`, doc = docs.get(path);
        return { id, path, data: doc?.data ?? null, hash: doc?.sha256 ?? null };
      }) } : {}),
    };
  },
  shows: (data) => data,

  measure: (documents, hand) => serve.measure(documents, listLayers(documents, known).filter(({ unknown }) => !unknown).map(({ id }) => id), hand).then(({ boxes }) => boxes),
  numbers: serve.numbers,
  look: serve.look,

  /** 写成以后回执里多的：碰了哪几层不是这个会话加的、哪些字换成了系统字、各占画布哪一块。 */
  async wrote({ paths, documents, history, session }, hand) {
    const ids = [...new Set(paths.map(idOf))], here = ids.filter((id) => documents.has(`${LAYER}${id}`));
    const { boxes, missing } = await serve.measure(documents, here, hand);
    const touched = ids.filter((id) => {
      const born = history.versions.flatMap(({ actor, session: by, entries }) => entries.filter(({ path, before }) => path === `${LAYER}${id}` && before === null).map(() => ({ actor, by }))).at(-1);
      return !(born?.actor === 'agent' && born.by === session);
    });
    return { ...(touched.length > 0 ? { touched } : {}), ...(Object.keys(missing).length > 0 ? { missing } : {}), ...(boxes.size > 0 ? { boxes: boxesFor(documents, boxes) } : {}) };
  },
});
