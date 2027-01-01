// 开之前算账（plugin/lib/three-d/size.mjs）：照描述里写的数和贴图开头几个字节算解开以后有多大，页面和后台画图各按各的线。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from '../plugin/lib/three-d/draw/scene.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { DRAW_MOST, imageHead, overPage, PAGE_MOST, unpackedSize } from '../plugin/lib/three-d/size.mjs';
import { REMOTE, cached } from './fixtures/three-d/fetch.mjs';
import { builder } from './fixtures/three-d/make.mjs';
import { skip } from './support/three-d-draw.mjs';

const ascii = (words) => [...words].map((char) => char.charCodeAt(0));
const be32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n) => be32(n).reverse();
const HEADS = {
  png: Uint8Array.from([0x89, ...ascii('PNG'), 13, 10, 26, 10, ...be32(13), ...ascii('IHDR'), ...be32(640), ...be32(480), 8, 6, 0, 0, 0]),
  jpeg: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 6, 1, 2, 3, 4, 0xff, 0xc2, 0, 11, 8, 1, 224, 2, 128, 1, 1, 0x11, 0]),
  webp: Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8X'), ...le32(10), 0, 0, 0, 0, 127, 2, 0, 223, 1, 0]),
  webpLossless: Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8L'), ...le32(10), 0x2f, ...le32(639 | (479 << 14))]),
  ktx2: Uint8Array.from([0xab, ...ascii('KTX 20'), 0xbb, 13, 10, 26, 10, ...[0, 1, 2048, 1024, 0, 0, 1, 12, 1].flatMap(le32)]),
};

/** 一张图放进数据块，回它的贴图号。 */
function picture(b, bytes, mimeType, more = {}) {
  const at = b.accessor(new Uint8Array(bytes), 5121, 'SCALAR');
  (b.json.images ??= []).push({ mimeType, bufferView: b.json.accessors[at].bufferView });
  (b.json.textures ??= []).push({ source: b.json.images.length - 1, ...more });
  return b.json.textures.length - 1;
}
/** 一个节点挂一个网格：`points` 个顶点，摆 `copies` 份。 */
function node(b, points, { copies = 0, material } = {}) {
  const position = b.accessor(new Float32Array(points * 3), 5126, 'VEC3');
  const fields = { mesh: b.mesh([{ attributes: { POSITION: position }, ...(material !== undefined && { material }) }]) };
  if (copies) {
    fields.extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: b.accessor(new Float32Array(copies * 3), 5126, 'VEC3') } } };
    b.json.extensionsUsed = ['EXT_mesh_gpu_instancing'];
  }
  return b.node(fields);
}
const sizeOf = (bytes) => {
  const read = readGlb(bytes);
  assert.equal(read.problem, undefined);
  return unpackedSize(read.json, read.bin);
};

test('图开头几个字节认得出宽高：PNG、JPEG、WebP、KTX2；认不出、短了一截是 null', () => {
  for (const name of ['png', 'jpeg', 'webp', 'webpLossless']) assert.deepEqual(imageHead(HEADS[name]), { w: 640, h: 480 }, name);
  assert.deepEqual(imageHead(HEADS.ktx2), { w: 2048, h: 1024, levels: 12, packed: true });
  for (const [name, bytes] of Object.entries(HEADS)) assert.equal(imageHead(bytes.subarray(0, 14)), null, name);
  assert.equal(imageHead(new Uint8Array(40)), null);
});

test('顶点按摆几份算；贴图照原样的宽高算，当颜色和当数各一份，压缩的照显卡里的大小', () => {
  const b = builder();
  const plain = picture(b, HEADS.png, 'image/png'), packed = picture(b, HEADS.ktx2, 'image/ktx2');
  b.json.materials.push(
    { pbrMetallicRoughness: { baseColorTexture: { index: plain }, metallicRoughnessTexture: { index: plain } } },
    { normalTexture: { index: packed }, extensions: { KHR_materials_clearcoat: { clearcoatTexture: { index: plain } } } },
    { emissiveTexture: { index: plain } },
  );
  const used = node(b, 100, { material: 0 }), many = node(b, 10, { copies: 7, material: 1 }), left = node(b, 1000, { material: 2 });
  b.roots(used, many);
  assert.ok(left > many);
  const size = sizeOf(b.bytes());
  assert.equal(size.vertices, 100 + 10 * 7, '场景外的不摆');
  const one = (640 * 480 * 16) / 3;
  const ktx = Array.from({ length: 12 }, (_, level) => Math.ceil(Math.max(1, 2048 >> level) / 4) * Math.ceil(Math.max(1, 1024 >> level) / 4) * 16).reduce((a, c) => a + c);
  assert.equal(size.bytes, one * 2 + ktx, '同一张图：当颜色（底色、场景外的自发光）一份，当数（粗糙度、清漆）一份');
  assert.deepEqual(size.textures.map(({ image, color, placed, w, h }) => [image, color, placed, w, h]), [[0, true, true, 640, 480], [0, false, true, 640, 480], [1, false, true, 2048, 1024]]);
});

test('别的场景里摆着的顶点也算（页面的载入器全解开），几个场景里都有的只算一次；贴图摆没摆着仍看默认场景', () => {
  const b = builder();
  const skin = picture(b, HEADS.png, 'image/png');
  b.json.materials.push({ pbrMetallicRoughness: { baseColorTexture: { index: skin } } });
  const both = node(b, 100), other = node(b, 10, { copies: 3, material: 0 }), left = node(b, 1000);
  b.roots(both);
  b.json.scenes.push({ nodes: [both, other] });
  assert.ok(left > other);
  const size = sizeOf(b.bytes());
  assert.equal(size.vertices, 100 + 10 * 3);
  assert.deepEqual(size.textures.map(({ placed }) => placed), [false]);
});

test('后台画图：单张贴图原样解开超过线的，不等解它就说太大', { skip }, async () => {
  assert.equal(DRAW_MOST.image, 1e9);
  const b = builder();
  const wide = Uint8Array.from(HEADS.png);
  wide.set([...be32(16384), ...be32(16384)], 16);
  const skin = picture(b, wide, 'image/png');
  b.json.materials.push({ pbrMetallicRoughness: { baseColorTexture: { index: skin } } });
  b.roots(node(b, 3, { material: 0 }));
  const bytes = b.bytes();
  // 图只有开头几个字节，真去解会说「读不出来」。
  await assert.rejects(load(bytes, readGlb(bytes).json), { code: 'too_large' });
});

test('页面的线：手机和电脑各一组数，超顶点或超贴图就是超', () => {
  assert.deepEqual(PAGE_MOST.phone, { bytes: 60e6, side: 2048, decoded: 400e6, vertices: 4e6 });
  assert.deepEqual(PAGE_MOST.desktop, { decoded: 1600e6, vertices: 16e6 });
  assert.equal(overPage({ vertices: 4e6, bytes: 400e6 }, 'phone'), false);
  assert.equal(overPage({ vertices: 4e6 + 1, bytes: 0 }, 'phone'), true);
  assert.equal(overPage({ vertices: 0, bytes: 400e6 + 1 }, 'phone'), true);
  assert.equal(overPage({ vertices: 4e6 + 1, bytes: 400e6 + 1 }, 'desktop'), false);
});

test('后台画图：顶点太多的，不等读库读数据就说太大', { skip }, async () => {
  // 贴图指着别处：读库一开读就说「引用了别的文件」。先算账的话轮不到它。
  const b = builder();
  node(b, 3000, { copies: 1500 });
  (b.json.images ??= []).push({ uri: 'outside.png' });
  b.json.textures = [{ source: 0 }];
  b.roots(0);
  const bytes = b.bytes();
  await assert.rejects(load(bytes, readGlb(bytes).json), { code: 'too_large' });
});

test('十份大样本（取过才考）：手机的线全开得了', () => {
  let seen = 0;
  for (const name of Object.keys(REMOTE)) {
    const bytes = cached(name);
    if (!bytes) continue;
    seen += 1;
    const size = sizeOf(bytes);
    assert.equal(overPage(size, 'phone'), false, name);
    assert.ok(size.vertices > 0 && bytes.length <= PAGE_MOST.phone.bytes, name);
    assert.equal(size.textures.filter((one) => !one.w).length, 0, name);
  }
  if (seen) assert.equal(seen, Object.keys(REMOTE).length);
});
