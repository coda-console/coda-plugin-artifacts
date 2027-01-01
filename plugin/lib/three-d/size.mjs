// 开之前算账：一份 .glb 解开以后有多大。照描述里写的数和贴图开头几个字节算，不解压。页面和后台画图问的是同一个函数，线各定各的。
// 不引 node:。压缩块解出来比描述里写的多得多的（故意做坏的）算不出来，见 README「没做的」。

/** 页面的几条线（原样解开的合计，缩之前）：`bytes` 文件多大，`side` 贴图缩到最长边多少，`decoded` 贴图解开占多少，`vertices` 要摆的顶点。手机、电脑各一组，真机试过再调。 */
export const PAGE_MOST = Object.freeze({
  phone: Object.freeze({ bytes: 60e6, side: 2048, decoded: 400e6, vertices: 4e6 }),
  desktop: Object.freeze({ decoded: 1600e6, vertices: 16e6 }),
});

/** 后台画图：贴图缩小之前得先整张解开，单张原样解开（宽×高×4 字节）超过这么多的不画。别的线在 draw/scene.mjs。 */
export const DRAW_MOST = Object.freeze({ image: 1e9 });

/** 算出来的超没超页面的线（`device`：'phone' | 'desktop'）。文件多大那条在读之前比，不在这里。 */
export const overPage = (size, device) => size.vertices > PAGE_MOST[device].vertices || size.bytes > PAGE_MOST[device].decoded;

/** 哪几样贴图当颜色用：同一张图当颜色和当数用，解出来是两份。 */
const COLOR = new Set(['baseColorTexture', 'emissiveTexture', 'sheenColorTexture', 'specularColorTexture', 'diffuseTexture', 'specularGlossinessTexture']);
const KTX2 = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const text = (bytes, at, words) => [...words].every((char, k) => bytes[at + k] === char.charCodeAt(0));

/** 一张图开头写着的 { w, h, levels?, packed? }（`packed`：进显卡也是压着的）；认不出是 null。 */
export function imageHead(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at, little = false) => view.getUint32(at, little);
  const u24 = (at) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
  const size = (w, h, more) => (w > 0 && h > 0 ? { w, h, ...more } : null);
  try {
    if (KTX2.every((byte, k) => bytes[k] === byte)) {
      // 没写 vkFormat 的是 Basis，转成显卡的压缩格式。
      return size(u32(20, true), Math.max(1, u32(24, true)), { levels: Math.max(1, u32(40, true)), packed: u32(12, true) === 0 });
    }
    if (u32(0) === 0x89504e47 && text(bytes, 12, 'IHDR')) return size(u32(16), u32(20));
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      for (let at = 2; at + 9 <= bytes.length;) {
        if (bytes[at] !== 0xff) return null;
        const mark = bytes[at + 1];
        if (mark === 0xff) at += 1;
        else if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return size(view.getUint16(at + 7), view.getUint16(at + 5));
        else if (mark === 0x01 || (mark >= 0xd0 && mark <= 0xd8)) at += 2;
        else at += 2 + view.getUint16(at + 2);
      }
      return null;
    }
    if (text(bytes, 0, 'RIFF') && text(bytes, 8, 'WEBP')) {
      if (text(bytes, 12, 'VP8X')) return size(u24(24) + 1, u24(27) + 1);
      if (text(bytes, 12, 'VP8L')) return size((u32(21, true) & 0x3fff) + 1, ((u32(21, true) >>> 14) & 0x3fff) + 1);
      if (text(bytes, 12, 'VP8 ')) return size(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
      return null;
    }
    if (text(bytes, 4, 'ftyp')) { // AVIF：大小写在 ispe 盒子里，几个的话取最大的
      let most = null;
      for (let at = 8; at + 16 <= bytes.length; at += 1) {
        if (!text(bytes, at, 'ispe')) continue;
        const one = size(u32(at + 8), u32(at + 12));
        if (one && !(most && most.w * most.h >= one.w * one.h)) most = one;
      }
      return most;
    }
  } catch {
    // 开头就短了一截
  }
  return null;
}

/** 第 `i` 张图的那几个字节；指着别处的、取不到的是 null。 */
function imageBytes(json, bin, i) {
  const image = json.images?.[i];
  if (image?.bufferView !== undefined) {
    const view = json.bufferViews?.[image.bufferView];
    if (!bin || view?.buffer !== 0) return null;
    return bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
  }
  const found = typeof image?.uri === 'string' && /^data:[^,]*;base64,/.exec(image.uri);
  if (!found) return null;
  try {
    return Uint8Array.from(atob(image.uri.slice(found[0].length)), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** 材质里引着的每一张贴图：[槽名, 贴图编号]。扩展里的也算；最深是 材质 → extensions → 某一项 → 槽，不往更深处找。 */
function* slotsIn(value, deep = 0) {
  if (typeof value !== 'object' || value === null || deep > 3) return;
  for (const [key, one] of Object.entries(value)) {
    if (/Texture$/.test(key) && Number.isInteger(one?.index)) yield [key, one.index];
    else if (key !== 'extras') yield* slotsIn(one, deep + 1);
  }
}

/** 解开占多少字节：缩小层算在里面。压缩贴图照它在显卡里的大小（4×4 一块 16 字节，只有文件带的那几级）。 */
function bytesOf({ w, h, levels, packed }) {
  if (!packed) return (w * h * 4 * 4) / 3;
  let total = 0;
  for (let level = 0; level < Math.min(levels, 32); level += 1) total += Math.ceil(Math.max(1, w >> level) / 4) * Math.ceil(Math.max(1, h >> level) / 4) * 16;
  return total;
}

/**
 * `json`、`bin`：glb.mjs 的 readGlb 给的。→ { vertices, bytes, textures }：
 * - vertices：各个场景里要摆的顶点（页面的载入器每个场景都解开；一个节点在几个场景里算一次，一份摆几处算几份）；
 * - textures：文件里的节点用得到的贴图 [{ image, color, slots, placed: 场景里摆着的东西用不用它, w, h, bytes }]，大小读不出的 w、h 是 null、bytes 是 0；
 * - bytes：这些贴图原样解开的合计。
 */
export function unpackedSize(json, bin) {
  const nodes = json.nodes ?? [];
  const under = (roots) => {
    const found = new Set(), stack = [...roots];
    while (stack.length > 0) {
      const i = stack.pop();
      if (found.has(i)) continue;
      found.add(i);
      for (const child of nodes[i].children ?? []) stack.push(child);
    }
    return found;
  };
  const placed = under(json.scenes?.[json.scene ?? 0]?.nodes ?? []); // 默认场景：后台画的就是它
  const anywhere = under((json.scenes ?? []).flatMap((scene) => scene.nodes ?? []));
  const points = new Map(); // 网格编号 → 顶点数
  const pointsOf = (mesh) => {
    if (!points.has(mesh)) points.set(mesh, json.meshes[mesh].primitives.reduce((sum, p) => sum + (json.accessors?.[p.attributes.POSITION]?.count ?? 0), 0));
    return points.get(mesh);
  };
  let vertices = 0;
  const used = new Map(); // 网格编号 → 摆没摆着
  nodes.forEach((node, i) => {
    if (node.mesh === undefined) return;
    used.set(node.mesh, used.get(node.mesh) || placed.has(i));
    if (!anywhere.has(i)) return;
    const copies = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
    vertices += pointsOf(node.mesh) * (copies ? json.accessors?.[Object.values(copies)[0]]?.count ?? 0 : 1);
  });
  const materials = new Map(); // 材质编号 → 摆没摆着
  for (const [mesh, on] of used) for (const { material } of json.meshes[mesh].primitives) if (material !== undefined) materials.set(material, materials.get(material) || on);
  const textures = new Map(); // `图:当不当颜色` → 那一份
  const heads = new Map();
  for (const [material, on] of materials) {
    for (const [slot, index] of slotsIn(json.materials[material])) {
      const texture = json.textures?.[index];
      const more = texture?.extensions;
      const image = more?.KHR_texture_basisu?.source ?? more?.EXT_texture_webp?.source ?? more?.EXT_texture_avif?.source ?? texture?.source;
      if (!Number.isInteger(image)) continue;
      const color = COLOR.has(slot);
      const key = `${image}:${color}`;
      if (!textures.has(key)) {
        if (!heads.has(image)) {
          const bytes = imageBytes(json, bin, image);
          heads.set(image, bytes && imageHead(bytes));
        }
        const head = heads.get(image);
        textures.set(key, { image, color, slots: [], placed: false, w: head?.w ?? null, h: head?.h ?? null, bytes: head ? bytesOf(head) : 0 });
      }
      const one = textures.get(key);
      if (!one.slots.includes(slot)) one.slots.push(slot);
      one.placed ||= on;
    }
  }
  const list = [...textures.values()];
  return { vertices, textures: list, bytes: list.reduce((sum, one) => sum + one.bytes, 0) };
}
