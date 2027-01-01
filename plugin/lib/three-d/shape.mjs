// 形状指纹：一件的几何是不是还是原来那副。批注上的一点只在同一副形状、同一个坐标系里作数，照它分。不引 node:，哈希函数由调的人递。
//
// 一件的形状 = 归它的每个节点相对它自己的摆法 + 每片图元的顶点位置、索引（压缩过的是压缩那一块）的内容，再加上它底下每一件的摆法和形状
// （说在一组上的点，落在底下某一件的面上）。材质、名字、这一件自己摆在哪不算。数据取不到的（超出数据块、在别处）就没有指纹，当「不知道」。

const UNIT = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const ITEMS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const whole = (v) => Number.isInteger(v) && v >= 0;

/** 文件里的数据：`block(view, from, length)` 一段字节；`accessor(i)`、`mesh(i)` 各自的指纹。一段只算一次；取不到的是 null。 */
export function contentsOf(json, bin, hash) {
  const blocks = new Map(), accessors = new Map(), meshes = new Map();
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
  return {
    accessor,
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
