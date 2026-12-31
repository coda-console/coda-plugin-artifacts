// 助手读、写、看图片（tools.mjs 的 read、write、look 问格式的 agent 成员，见 formats/index.mjs）。
import { BufferError } from '../errors.mjs';
import { aim, isPath, known } from '../image/doc.mjs';
import { KIT, bareOf, frameOf, spelled } from '../image/frame.mjs';
import { boxesFor } from '../image/serve.mjs';
import { circledIn, listLayers } from './image-places.mjs';

const LAYER = 'layers/';
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const idOf = (path) => path.slice(LAYER.length);
const LONE = ['canvas', 'frame']; // 不是层的两份，编号就是路径
/** `ids` 里写的一个编号指哪几份。层的编号没有保留字：有一层也叫 canvas、frame 的，两份都给，靠 `path` 分。 */
const pathsOf = (docs, id) => (LONE.includes(id) ? [id, ...(docs.has(`${LAYER}${id}`) ? [`${LAYER}${id}`] : [])] : [`${LAYER}${id}`]);

/** 裁剪以后成品什么样：多宽多高、给哪一条收住了、框里有几成没有照片（两位小数，露了一点也不说成 0）、还拉正着没有。`plane` 是 frameOf 的回答。 */
function finishedOf(documents, { out: { w, h, held } }) {
  const { box } = documents.get('frame'), bare = box ? bareOf(documents.get('canvas'), box) : 0;
  return { w, h, ...(held ? { held } : {}), ...(bare > 0 ? { bare: Math.max(0.01, Math.round(bare * 100) / 100) } : {}), ...(box?.quad ? { quad: true } : {}) };
}
/** 原图上的一点 → 成品上的一点，九个数，留八位有效数字。 */
const mapOf = ({ out, w, h, map }) => KIT.times([out.w / w, 0, 0, 0, out.h / h, 0, 0, 0, 1], map).map((v) => Number(v.toPrecision(8)));

/** `serve`：image/serve.mjs 的那几样。 */
export const imageAgentOn = (serve) => Object.freeze({
  writable: 'frame、layers/<编号>',
  allows: (path) => path === 'frame' || (path.startsWith(LAYER) && isPath(path)),

  /** 照批注圈的那块写的（area: { item, … }）换成点；裁剪只写了四个角的补全。别的原样。`spot(条目编号)` → 那条批注的位置。 */
  async check(writes, documents, { spot }) {
    return Promise.all(writes.map(async (write) => {
      const field = write.op === 'update' ? 'patch' : 'data', given = write[field];
      if (write.path === 'frame' && isObject(given?.box)) return { ...write, [field]: { ...given, box: spelled(documents.get('canvas'), given.box) } };
      if (!isObject(given?.area) || given.area.item === undefined) return write;
      const { item, about, ...area } = given.area; // 点是照现在的画面换的：圈着谁照写的，那一刻一定是现在
      if (area.points !== undefined) throw new BufferError('invalid', `${write.path}：area 里 item 和 points 只给一个`);
      const points = circledIn(await spot(item), documents);
      if (typeof points === 'string') throw new BufferError('invalid', `${write.path}：${points}`);
      return { ...write, [field]: { ...given, area: { ...area, ...(Array.isArray(about) ? { about: about.map((one) => (isObject(one) ? { layer: one.layer } : one)) } : about === undefined ? {} : { about }), type: 'polygon', points } } };
    }));
  },

  /** `docs`：路径 → { data, sha256 }。`boxes`：量好的框，编号 → [x, y, 宽, 高]。`level`：量过才有，歪几度，见 image/level.mjs；没量成是 { error }。 */
  read(docs, { ids, boxes, level }) {
    const documents = new Map([...docs].map(([path, { data }]) => [path, data])), { data, sha256 } = docs.get('canvas'), crop = docs.get('frame');
    const plane = crop && known('frame', crop.data) ? frameOf(documents) : null;
    return {
      canvas: { path: 'canvas', hash: sha256, w: data.w, h: data.h, kind: data.kind },
      ...(crop ? { frame: { path: 'frame', hash: crop.sha256, ...(plane ? { ...finishedOf(documents, plane), ...(crop.data.pad ? { pad: crop.data.pad } : {}), map: mapOf(plane) } : { unknown: true }) } } : {}),
      layers: listLayers(documents, known).map(({ id, data: layer, unknown }) => {
        if (unknown) return { id, unknown };
        const path = `${LAYER}${id}`, aimed = aim(documents, layer, id), box = boxes?.get(id);
        return {
          id, path, kind: layer.kind, name: layer.name, by: layer.by, hash: docs.get(path).sha256, ...(box ? { box } : {}),
          ...(layer.hidden ? { hidden: true } : {}), ...(layer.locked ? { locked: true } : {}), ...(aimed.ok ? {} : { off: aimed.why }),
        };
      }),
      ...(ids ? { full: ids.flatMap((id) => pathsOf(docs, id).map((path) => {
        const doc = docs.get(path);
        return { id, path, data: doc?.data ?? null, hash: doc?.sha256 ?? null, ...(path === 'frame' && level !== undefined ? { level } : {}) };
      })) } : {}),
    };
  },
  shows: (data) => data,

  /** 读之前先量的：各层的框；`ids` 里有 frame 的另量歪了几度，没量成只在这一项里说，内容照给。 */
  async measure(documents, hand, ids) {
    const layers = listLayers(documents, known).filter(({ unknown }) => !unknown).map(({ id }) => id);
    const [{ boxes }, level] = await Promise.all([
      serve.measure(documents, layers, hand),
      ids?.includes('frame') ? serve.level(documents, hand).catch((error) => (error instanceof BufferError ? { error: error.message } : Promise.reject(error))) : undefined,
    ]);
    return { boxes, level };
  },
  numbers: serve.numbers,
  look: serve.look,

  /**
   * 写成以后回执里多的：碰了哪几层不是这个会话加的、哪些字换成了系统字、各占画布哪一块。
   * 图裁过的另说成品现在什么样：只写了层也说，加一层可能把成品收小。这一批把裁剪去掉了是 null。
   * 裁剪不进 `touched`：六项各有各的主人，没有「谁加的」。
   */
  async wrote({ paths, documents, history, session }, hand) {
    const ids = [...new Set(paths.filter((path) => path.startsWith(LAYER)).map(idOf))], frame = documents.get('frame'), here = ids.filter((id) => documents.has(`${LAYER}${id}`));
    const { boxes, missing } = await serve.measure(documents, here, hand);
    const touched = ids.filter((id) => {
      const born = history.versions.flatMap(({ actor, session: by, entries }) => entries.filter(({ path, before }) => path === `${LAYER}${id}` && before === null).map(() => ({ actor, by }))).at(-1);
      return !(born?.actor === 'agent' && born.by === session);
    });
    const crop = frame ? { frame: finishedOf(documents, frameOf(documents)) } : paths.includes('frame') ? { frame: null } : {};
    return { ...crop, ...(touched.length > 0 ? { touched } : {}), ...(Object.keys(missing).length > 0 ? { missing } : {}), ...(boxes.size > 0 ? { boxes: boxesFor(documents, boxes) } : {}) };
  },
});
