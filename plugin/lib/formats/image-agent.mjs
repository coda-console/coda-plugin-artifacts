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

  /** 照批注圈的那块写的（area: { item, … }）换成那一圈，点的、像素的都行；裁剪只写了四个角的补全。别的原样。`spot(条目编号)` → 那条批注的位置。 */
  async check(writes, documents, { spot }) {
    return Promise.all(writes.map(async (write) => {
      const field = write.op === 'update' ? 'patch' : 'data', given = write[field];
      if (write.path === 'frame' && isObject(given?.box)) return { ...write, [field]: { ...given, box: spelled(documents.get('canvas'), given.box) } };
      if (!isObject(given?.area) || given.area.item === undefined) return write;
      const { item, ...area } = given.area;
      const twice = ['points', 'px', 'box', 'pick', 'src'].find((key) => area[key] !== undefined);
      if (twice) throw new BufferError('invalid', `${write.path}：area 里 item 和 ${twice} 只给一个`);
      const shape = circledIn(await spot(item), documents);
      if (typeof shape === 'string') throw new BufferError('invalid', `${write.path}：${shape}`);
      return { ...write, [field]: { ...given, area: { ...shape, ...area, type: shape.type } } };
    }));
  },

  /** 还没写的也看得到（look 的 writes）：和真写走同一道收拾（serve.mjs 的 intake）。要先收文件、要跑模型的不做，说清楚。 */
  async draft(writes, documents, { held }) {
    for (const { op, path, data, patch } of writes) {
      const given = op === 'update' ? patch : data;
      if (!isObject(given)) continue;
      const { src, px, area } = given;
      const brought = path !== 'layers/photo' && (src !== undefined || (typeof px === 'string' && px !== documents.get(path)?.px));
      if (brought || (isObject(area) && (area.pick !== undefined || area.src !== undefined))) throw new BufferError('invalid', `${path}：放图、换图、抠图（area 的 pick、src）先写了才看得到`);
    }
    return (await serve.intake(writes, documents, { held })).writes;
  },

  /** `docs`：路径 → { data, sha256 }。`boxes`：量好的框，编号 → [x, y, 宽, 高]。`level`：量过才有，歪几度，见 image/level.mjs；没量成是 { error }。`carried`：带得走的原料，见 serve.mjs。 */
  read(docs, { ids, boxes, level, carried }) {
    const documents = new Map([...docs].map(([path, { data }]) => [path, data])), { data, sha256 } = docs.get('canvas'), crop = docs.get('frame');
    const plane = crop && known('frame', crop.data) ? frameOf(documents) : null;
    return {
      canvas: { path: 'canvas', hash: sha256, w: data.w, h: data.h, kind: data.kind },
      ...(crop ? { frame: { path: 'frame', hash: crop.sha256, ...(plane ? { ...finishedOf(documents, plane), ...(crop.data.pad ? { pad: crop.data.pad } : {}), map: mapOf(plane) } : { unknown: true }) } } : {}),
      layers: listLayers(documents, known).map(({ id, data: layer, unknown }) => {
        if (unknown) return { id, unknown };
        const path = `${LAYER}${id}`, aimed = aim(documents, layer), box = boxes?.get(id);
        return {
          id, path, kind: layer.kind, name: layer.name, by: layer.by, hash: docs.get(path).sha256, ...(box ? { box } : {}),
          ...(layer.hidden ? { hidden: true } : {}), ...(layer.locked ? { locked: true } : {}), ...(aimed.ok ? {} : { off: aimed.why }),
        };
      }),
      ...(ids ? { full: ids.flatMap((id) => pathsOf(docs, id).map((path) => {
        const doc = docs.get(path);
        return { id, path, data: doc?.data ?? null, hash: doc?.sha256 ?? null, ...(path === 'frame' && level !== undefined ? { level } : {}), ...carried?.get(path) };
      })) } : {}),
    };
  },
  shows: (data) => data,

  /** 读之前先备的：各层的框；`ids` 点到的备好带得走的原料，有 frame 的另量歪了几度，没做成只在那一项里说，内容照给。 */
  async measure(documents, hand, ids) {
    const layers = listLayers(documents, known).filter(({ unknown }) => !unknown).map(({ id }) => id);
    const [{ boxes }, level, carried] = await Promise.all([
      serve.measure(documents, layers, hand),
      ids?.includes('frame') ? serve.level(documents, hand).catch((error) => (error instanceof BufferError ? { error: error.message } : Promise.reject(error))) : undefined,
      ids ? serve.carried(documents, ids.flatMap((id) => pathsOf(documents, id)), hand) : undefined,
    ]);
    return { boxes, level, carried };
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
