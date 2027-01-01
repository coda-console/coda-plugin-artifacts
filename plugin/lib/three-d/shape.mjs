// 两种指纹。形状：一件的几何是不是还是原来那副，批注上的一点只在同一副形状、同一个坐标系里作数，照它分。
// 样子（finish）：除了形状以外画出来要用的一切变没变，只管比两版、说改过没有，认件和准不准不看它。不引 node:，哈希函数由调的人递。
//
// 一件的形状 = 归它的每个节点相对它自己的摆法 + 每片图元的顶点位置、索引（压缩过的是压缩那一块）的内容，再加上它底下每一件的摆法和形状
// （说在一组上的点，落在底下某一件的面上）。材质、名字、这一件自己摆在哪不算。数据取不到的（超出数据块、在别处）就没有指纹，当「不知道」。
// 一件的样子 = 每片图元除顶点位置以外的每一样顶点数据（连键名，变形目标里的也算）和它的材质（去掉名字、extras，贴图换成图片内容和
// 取样方式），一份摆多处时平移、旋转、缩放以外的那几样，再加上它底下每一件的样子。取不到内容的同样没有。动画段另记（parts.mjs 的 motionOf）。

const UNIT = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const ITEMS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const whole = (v) => Number.isInteger(v) && v >= 0;

// 材质扩展里套多深还认；再深的当不知道（防故意套几万层的文件把栈撑爆）。
const DEEPEST = 16;

/**
 * 文件里内容的指纹：`accessor(i)` 一份数据，`mesh(i)` 一份网格的形状，`finish(i)` 它除形状以外的样子，`plain(value)` 一小段描述
 * 按键排好的写法。一段内容只哈希一次；取不到的是 null。
 */
export function contentsOf(json, bin, hash) {
  const blocks = new Map(), accessors = new Map(), meshes = new Map(), finishes = new Map(), materials = new Map(), images = new Map(), textures = new Map();
  function bytes(view, from, length) {
    const buffer = json.buffers?.[view?.buffer];
    if (!bin || view.buffer !== 0 || !buffer || buffer.uri !== undefined) return null;
    const start = (view.byteOffset ?? 0) + from;
    if (![from, length, start].every(whole) || !(from + length <= view.byteLength) || !(start + length <= bin.length)) return null;
    return bin.subarray(start, start + length);
  }
  /** 一段里的数。`stride` 比一项宽的（几样数据交错着存），只抠出这一样。 */
  function block(view, from, count, size, stride = size) {
    const key = `${view?.buffer}/${(view?.byteOffset ?? 0) + from}/${count}/${size}/${stride}`;
    if (blocks.has(key)) return blocks.get(key);
    const raw = stride >= size ? bytes(view, from, count > 0 ? stride * (count - 1) + size : 0) : null;
    let packed = raw;
    if (raw && stride > size) {
      packed = new Uint8Array(size * count);
      for (let at = 0; at < count; at += 1) packed.set(raw.subarray(at * stride, at * stride + size), at * size);
    }
    const made = packed && hash(packed);
    blocks.set(key, made);
    return made;
  }
  /** 整个数据段（压缩过的那一块）。 */
  const viewed = (i) => {
    const view = json.bufferViews?.[i];
    return view ? block(view, 0, view.byteLength, 1) : null;
  };
  function read(i) {
    const one = json.accessors?.[i];
    const size = one && UNIT[one.componentType] * ITEMS[one.type];
    if (!size || !whole(one.count)) return null;
    const head = `${one.componentType}/${one.type}/${one.count}/${one.normalized ? 1 : 0}`;
    let data = '';
    if (one.bufferView !== undefined) {
      const view = json.bufferViews?.[one.bufferView];
      if (!view) return null;
      const packed = view.extensions?.EXT_meshopt_compression;
      if (packed) {
        const got = block(packed, 0, packed.byteLength, 1);
        data = got && `${got}/${packed.mode}/${packed.filter}/${packed.byteStride}/${packed.count}/${one.byteOffset ?? 0}`;
      } else data = block(view, one.byteOffset ?? 0, one.count, size, view.byteStride ?? size);
      if (!data) return null;
    }
    const { sparse } = one;
    if (sparse !== undefined) {
      const [at, to] = [json.bufferViews?.[sparse?.indices?.bufferView], json.bufferViews?.[sparse?.values?.bufferView]];
      const unit = UNIT[sparse?.indices?.componentType];
      const got = at && to && unit && whole(sparse.count) && [block(at, sparse.indices.byteOffset ?? 0, sparse.count, unit), block(to, sparse.values.byteOffset ?? 0, sparse.count, size)];
      if (!got || !got.every(Boolean)) return null;
      data = `${data}+${got.join('+')}`;
    }
    return `${head}:${data}`;
  }
  function accessor(i) {
    if (i === undefined) return '';
    if (!accessors.has(i)) accessors.set(i, read(i));
    return accessors.get(i);
  }
  function primitive(one) {
    const draco = one.extensions?.KHR_draco_mesh_compression;
    const targets = Array.isArray(one.targets) ? one.targets.map((target) => accessor(target?.POSITION)) : [];
    const got = draco
      ? [viewed(draco.bufferView), String(draco.attributes?.POSITION), ...targets]
      : [accessor(one.attributes.POSITION), accessor(one.indices), ...targets];
    return got.every((each) => each !== null) ? [one.mode ?? 4, ...got] : null;
  }
  function image(i) {
    if (!images.has(i)) {
      const uri = json.images?.[i]?.uri;
      // 写成 data: 的，那串字就是内容；指到文件外面的取不到。
      images.set(i, uri === undefined ? viewed(json.images?.[i]?.bufferView) : String(uri).startsWith('data:') ? hash(uri) : null);
    }
    return images.get(i);
  }
  /**
   * 描述里的一段照键排好，`extras` 不算；叫 `…Texture` 的槽（扩展里的也算，认不得的扩展别的照原文）把贴图号换成它的内容。
   * 有哪样取不到、或套得太深：null。
   */
  function plain(value, deep = 0) {
    if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? '';
    if (deep > DEEPEST) return null;
    const list = Array.isArray(value);
    const got = (list ? [...value.keys()] : Object.keys(value).sort().filter((key) => key !== 'extras')).map((key) => {
      let one = value[key];
      if (!list && /Texture$/.test(key) && Number.isInteger(one?.index)) {
        const picture = texture(one.index, deep);
        if (picture === null) return null;
        one = { ...one, index: picture };
      }
      const made = plain(one, deep + 1);
      return made === null ? null : list ? made : `${JSON.stringify(key)}:${made}`;
    });
    return got.includes(null) ? null : list ? `[${got.join()}]` : `{${got.join()}}`;
  }
  /** 一张贴图：图片内容（各种格式的那几份都算）、取样方式，别的照原文。只算一次；绕回自己的当不知道。 */
  function texture(i, deep) {
    if (!textures.has(i)) {
      textures.set(i, null);
      textures.set(i, pictureOf(i, deep));
    }
    return textures.get(i);
  }
  function pictureOf(i, deep) {
    const one = json.textures?.[i];
    if (!one) return null;
    const { name, sampler, source, extensions, ...rest } = one;
    const { name: _, ...sampling } = json.samplers?.[sampler] ?? {};
    const pictured = (holder) => (Number.isInteger(holder?.source) ? { ...holder, source: image(holder.source) } : holder);
    const others = Object.fromEntries(Object.entries(extensions ?? {}).map(([key, value]) => [key, pictured(value)]));
    const got = [source === undefined ? '' : image(source), ...Object.values(others).map((each) => (each?.source === null ? null : ''))];
    return got.includes(null) ? null : plain({ ...rest, source: got[0], sampling, extensions: others }, deep + 1);
  }
  function material(i) {
    if (!materials.has(i)) {
      const { name, ...rest } = json.materials?.[i] ?? {}; // 没写材质和写了个空的，画出来一样
      materials.set(i, plain(rest));
    }
    return materials.get(i);
  }
  /** 一个图元除形状以外要画的几样。压缩过的照压缩那一块。 */
  function dressed(one) {
    const draco = one.extensions?.KHR_draco_mesh_compression;
    const beside = (attributes) => Object.keys(attributes ?? {}).filter((key) => key !== 'POSITION').sort().map((key) => [key, accessor(attributes[key])]);
    const got = [
      draco ? [viewed(draco.bufferView), plain(draco.attributes)] : [],
      ...beside(one.attributes),
      ...(Array.isArray(one.targets) ? one.targets : []).map((target) => beside(target)),
      [material(one.material)],
    ];
    return got.flat(2).every((each) => each !== null) ? got : null;
  }
  return {
    accessor,
    plain,
    finish(i) {
      if (!finishes.has(i)) {
        const got = json.meshes[i].primitives.map(dressed);
        finishes.set(i, got.every(Boolean) ? hash(JSON.stringify(got)) : null);
      }
      return finishes.get(i);
    },
    mesh(i) {
      if (!meshes.has(i)) {
        const { primitives, weights } = json.meshes[i];
        const got = primitives.map(primitive);
        meshes.set(i, got.every(Boolean) ? hash(JSON.stringify([got, weights ?? null])) : null);
      }
      return meshes.get(i);
    },
  };
}
