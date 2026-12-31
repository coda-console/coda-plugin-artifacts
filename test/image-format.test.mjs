// 图片的格式适配器（plugin/lib/formats/image.mjs）里不用算图的部分：收不收、位置、版本、给助手的样子；放图那一口用真的算图进程。
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { deskFor } from '../plugin/lib/image/desk.mjs';
import { apply, matrixOf } from '../plugin/lib/image/doc.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { serveOn } from '../plugin/lib/image/serve.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { fixture, look, pngOf } from './support/image-files.mjs';
import { another, reddens, world } from './support/image-world.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { selectedOf } from '../plugin/lib/where.mjs';

const format = imageFormatOn({}); // 用到台面就会炸：这里的都不该用到
const KEY = 'a'.repeat(64), PX = 'b'.repeat(64), SRC = KEY.slice(0, 16);
const TEXT = { t: '标题', size: 40, weight: 500, color: '#112233', align: 'left', line: 1.2 };
const base = () => new Map([
  ['canvas', { v: 1, w: 400, h: 300, src: KEY, kind: 'png', space: 'srgb' }],
  ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: KEY }],
  ['layers/title', { kind: 'text', name: '标题', by: 'person', place: { in: null, ord: '5' }, at: [20, 30], text: TEXT }],
]);
const strange = { kind: 'video', name: '片子', by: 'agent', place: { in: null, ord: '7' } };

test('写进来的由模块填的几样可以不给；人的动作、恢复和记录里的差一样都不收', () => {
  const documents = base(), { place, by, ...bare } = documents.get('layers/title');
  assert.equal(format.validate('layers/new', bare, null), undefined);
  assert.match(format.validate('layers/new', bare, bare), /^layers\/new：缺 /);
  documents.set('layers/new', bare);
  assert.equal(format.normalize(documents, ['layers/new'], base(), { place: true }).get('layers/new').by, 'agent');
  assert.throws(() => format.normalize(documents, ['layers/new'], base()), { code: 'invalid' });
  assert.deepEqual([...format.normalize(base(), ['layers/title'], base())], []); // 没差的不回
  const gone = base();
  gone.delete('layers/photo');
  assert.throws(() => format.normalize(gone, ['layers/photo'], base(), { place: true }), { code: 'invalid', message: '画布和原图删不掉' });
});

test('面板改不了的：画布、新加一层、换图、删原图；别的照收', () => {
  const picture = { kind: 'picture', name: '标', px: PX, of: [1, 1], at: [0, 0], size: [1, 1] }, title = base().get('layers/title');
  assert.match(format.refusesProposal('canvas', {}, {}), /画布/);
  assert.match(format.refusesProposal('layers/x', null, title), /不能新加/);
  assert.match(format.refusesProposal('layers/p', picture, { ...picture, px: KEY }), /换不了图/);
  assert.match(format.refusesProposal('layers/photo', {}, null), /删不掉/);
  for (const [was, now] of [[null, { round: 3 }], [{ round: 3 }, { fill: 'blur' }], [{ round: 3 }, null]]) assert.equal(format.refusesProposal('frame', was, now), undefined, '裁剪加、改、去掉都行');
  assert.deepEqual([format.refusesProposal('layers/title', title, null), format.refusesProposal('layers/title', title, { ...title, at: [1, 1] })], [undefined, undefined]);
});

test('加完存不回去的提前说：照这张图的大小、位数和层数估', async (t) => {
  const documents = base(), deep = fixture('basn2c16.png'), src = format.parse(deep).documents.get('canvas').src, big = (more) => new Map([...documents, ['canvas', { ...documents.get('canvas'), w: 8000, h: 6000, ...more }]]);
  const root = await tempDir(), file = join(root, '原图.png'), held = async (key) => (key === src ? file : key === KEY ? join(root, '没有') : null);
  await writeFile(file, deep);
  assert.equal(await format.roomFor(documents, { held }), undefined);
  const pile = (it, n) => { for (let i = 0; i < n; i++) it.set(`layers/p${i}`, { kind: 'picture', name: 'p', px: PX, of: [6000, 4000], at: [0, 0], size: [6000, 4000] }); return it; };
  const cover = (more) => pile(big(more), 10); // 十张最大的小图，合起来五整层
  const plain = format.parse(fixture('basn2c08.png')).documents.get('canvas').src;
  assert.deepEqual([await format.roomFor(big({ src }), { held }), await format.roomFor(cover({ src: plain }), { held })], [undefined, undefined]);
  assert.match(await format.roomFor(cover({ src }), { held }), /存不回去/); // 16 位的占得多
  // 重启以后没见过原图：读留着的那份的头；读不出、没留着的按 16 位估。不是 PNG 的不用问。
  const again = imageFormatOn({}), never = { held: () => assert.fail('不用读') };
  assert.match(await again.roomFor(cover({ src }), { held }), /存不回去/);
  assert.match(await again.roomFor(cover({ src }), never), /存不回去/); // 读过一次就记着
  await writeFile(file, fixture('basn2c08.png'));
  const other = imageFormatOn({});
  assert.equal(await other.roomFor(cover({ src }), { held }), undefined);
  for (const lost of [cover(), cover({ src: PX })]) assert.match(await other.roomFor(lost, { held }), /存不回去/);
  assert.equal(await other.roomFor(cover({ src: PX, kind: 'jpeg' }), never), undefined);
  for (const kind of ['jpeg', 'webp', 'png']) assert.equal(await format.roomFor(pile(big({ kind, src }), 8), { held }), undefined, `${kind}：四整层放得下`);
  assert.match(await format.roomFor(pile(big({ kind: 'jpeg' }), 17), never), /存不回去/);
});

test('只删、只藏、只变小的算变轻：别的都不算', () => {
  const picture = { kind: 'picture', name: 'p', px: PX, of: [400, 300], at: [0, 0], size: [400, 300] }, title = base().get('layers/title');
  const yes = [[picture, null], [title, null], [picture, { ...picture, hidden: true }], [picture, { ...picture, size: [200, 150], at: [9, 9] }], [{ ...picture, size: [800, 600] }, picture],
    [picture, { ...picture, px: KEY, of: [100, 75], size: [100, 75] }], [title, { ...title, text: { ...TEXT, size: 20 } }], [{ ...picture, hidden: true }, { ...picture, hidden: true, size: [20, 15] }]];
  const no = [[null, picture], [picture, picture], [picture, { ...picture, at: [5, 5] }], [picture, { ...picture, size: [200, 600] }], [{ ...picture, hidden: true }, picture], [{ ...picture, hidden: true }, { ...picture, size: [20, 15] }],
    [picture, { ...picture, px: KEY, of: [4000, 3000], size: [100, 75] }], [title, { ...title, text: { ...TEXT, color: '#000000' } }], [title, { ...title, text: { ...TEXT, size: 41 } }]];
  for (const [before, after] of yes) assert.equal(format.lighter(before, after), true, JSON.stringify([before, after]));
  for (const [before, after] of no) assert.equal(format.lighter(before, after), false, JSON.stringify([before, after]));
});

test('位置：锚在哪、照谁说、那一层删了还指得出', () => {
  const documents = base(), at = (location) => format.tell(location, documents);
  const circle = (x, y, w, h) => format.readPlace([{ short: [x, y, w, h] }], documents);
  const spot = { layer: 'title', p: [5, -5], at: [1, 1], src: SRC }, circled = circle(10.4, 20.6, 30, 40);
  const onTitle = { docs: ['layers/title'], moves: true, path: ['layers', 'title'], blocks: ['5,-5'], note: '「标题」上的一点，画布 [25, 25]；写着「标题」' };
  assert.deepEqual(at(spot), onTitle);
  assert.match(at({ ...spot, src: 'f'.repeat(16) }).note, /换过/);
  assert.deepEqual(at({ whole: true, src: SRC }), { docs: [], moves: false, path: [] });
  const photo = { docs: ['layers/photo'], moves: false };
  assert.deepEqual(at(circled.location), { ...photo, path: ['layers', 'photo'], blocks: ['10,20,31,41'] });
  assert.deepEqual(circled.location.p, [41, 20]);
  assert.throws(() => circle(900, 0, 5, 5), { code: 'invalid' });
  assert.deepEqual([spot, { whole: true }].map((location) => format.tell(location).docs), [['layers/title'], []]);
  // 按像素圈的、说的是圈外面的：一行写不尽，只给外框；写坏了的说认不出。
  const cells = (more) => ({ layer: 'photo', p: [50, 20], at: [50, 20], src: SRC, area: { type: 'pixels', px: KEY, box: [-4, 20, 60, 40], ...more } });
  const about = (location) => [at(location).near.blocks, at(location).note];
  assert.deepEqual(about(cells()), [['0,20,56,40'], '圈的一块，[-4, 20, 60, 40] 只是外框']);
  assert.deepEqual(about(cells({ invert: true })), [['0,20,56,40'], '圈的一块以外的地方，[-4, 20, 60, 40] 只是那一圈的外框']);
  assert.deepEqual(about({ ...circled.location, area: { ...circled.location.area, invert: true } }), [['10,20,31,41'], '圈的一块以外的地方，[10, 20, 31, 41] 只是那一圈的外框']);
  for (const bad of [{ px: 'x' }, { px: 7 }, { box: [0, 0, 0, 4] }, { box: [0, 0, 4] }, { box: null }]) assert.deepEqual(about(cells(bad)), [undefined, '圈的一块，认不出是什么形状'], JSON.stringify(bad));
  const layers = (...ids) => format.readPlace(ids.map((short) => ({ short })), documents);
  assert.deepEqual(layers('title', 'photo'), { anchor: '', label: '标题 等 2 层', location: { layer: 'title', src: SRC } });
  assert.throws(() => layers('title', 'no'), { code: 'not_found' });
  const before = { ...documents.get('layers/title'), at: [70, 80] }, moved = format.follow(spot, { path: 'layers/title', before, after: null }).location;
  assert.deepEqual(moved, { ...spot, at: [75, 75] });
  assert.equal(format.follow(spot, { path: 'layers/title', before, after: { ...before, at: [0, 0] } }).location, spot); // 挪了不用记
  documents.delete('layers/title');
  assert.deepEqual(at(moved), { docs: ['layers/title'], moves: true, gone: true, note: '原来在画布 [75, 75]' });
  // 人的焦点和发批注时看着哪。
  const focus = format.focusForAgent({ seeing: { x: 1, y: 2, w: 3, h: 4, zoom: 0.5, ids: ['title', 7] } });
  assert.deepEqual(focus, { seeing: { x: 1, y: 2, w: 3, h: 4, zoom: 0.5, ids: ['title'] } });
  assert.deepEqual(selectedOf(format, { layer: 'photo' }, { file: 'a.png', v: 3, documents }), { selected: { places: [{ at: 'a.png@3#layers/photo「照片」' }] } });
  assert.equal(format.sightForAgent(focus, '（第 3 版）'), '画布 [1, 2, 3, 4] 这一片，缩放 0.5（第 3 版）');
  assert.deepEqual(format.focusForAgent({ seeing: { x: 'a' } }), {});
});

test('以后的插件加的层：读旧版本、比两版不抛也不少列，标明不认识', () => {
  const documents = base().set('layers/clip', strange).set('groups/a', { any: 1 });
  const { layers, canvas } = format.versionForAgent(documents, { full: true });
  assert.deepEqual(layers.map(({ id, unknown }) => [id, unknown]), [['photo', undefined], ['title', undefined], ['groups/a', true], ['clip', true]]);
  assert.equal(canvas.w, 400);
  assert.deepEqual(format.versionForAgent(new Map([['canvas', { v: 2 }]]), {}).canvas, { unknown: true });
  const told = format.compareForAgent(documents, new Map([...base(), ['layers/clip', { ...strange, name: '换了' }], ['layers/x', strange]]));
  assert.deepEqual(told, { added: [{ id: 'x', unknown: true }], removed: [{ id: 'groups/a', unknown: true }], changed: [{ id: 'clip', unknown: true }] });
  assert.equal(format.annotate('layers/clip', null, strange), undefined);
  assert.deepEqual(format.summarize([{ path: 'layers/clip' }], []), {});
  assert.equal(format.newer([{ path: 'layers/clip', before: null, after: strange }]), true);
});

test('每一版一句话：改了什么；改了又改回去的不说', () => {
  const was = base().get('layers/title'), note = (before, after) => format.annotate('layers/title', before, after);
  const notes = [note(was, { ...was, at: [0, 0] }), note(was, { ...was, text: { ...TEXT, size: 50 } })], changes = [{ path: 'layers/title', op: 'edited' }];
  assert.deepEqual(format.summarize(changes, notes), { say: '挪了「标题」，改了「标题」的大小' });
  assert.deepEqual(format.summarize([{ path: 'layers/photo' }], notes), {});
  assert.equal(format.annotate('canvas', null, base().get('canvas')), undefined); // 头一次打开
  assert.deepEqual(format.summarize(changes), {});
});

/** 随便改几下，两版比出来的几项套回前一版，就是后一版。 */
function compared(seed, adapter) {
  const { documents, step } = world(seed);
  for (let i = 0; i < 10; i++) step();
  const before = new Map([...documents].map(([path, data]) => [path, structuredClone(data)]));
  for (let i = 0; i < 6; i++) step();
  const { added, removed, changed } = adapter.compareForAgent(before, documents), next = new Map(before);
  for (const { id } of removed) next.delete(`layers/${id}`);
  for (const { id } of added) next.set(`layers/${id}`, documents.get(`layers/${id}`));
  for (const { id, fields } of changed) for (const [item, { after }] of Object.entries(fields)) next.set(`layers/${id}`, adapter.putItem(`layers/${id}`, next.get(`layers/${id}`), item, after ?? undefined));
  assert.deepEqual(new Map([...next].sort()), new Map([...documents].sort()), `第 ${seed} 回`);
}
/** 随便挪、改、删：批注指着的那一点，删的时候记下的就是最后在画布的那一点。 */
function followed(seed, adapter) {
  const r = random(seed), { documents, step } = world(seed);
  for (let i = 0; i < 8; i++) step();
  const layers = [...documents].filter(([, data]) => data.at);
  if (layers.length === 0) return 0;
  const [path, first] = r.pick(layers), p = [r.int(100), r.int(100)];
  let location = { layer: path.slice(7), p, at: apply(matrixOf(first), p).map(Math.round), src: SRC }, last = first;
  for (let i = 0; i < 30 && documents.has(path); i++) {
    const old = documents.get(path);
    step();
    if (i === 20) documents.delete(path);
    last = old;
    if (documents.get(path) !== old) for (const change of [{ path: 'layers/other', before: null, after: {} }, { path, before: old, after: documents.get(path) ?? null }]) location = adapter.follow(location, change).location;
  }
  assert.deepEqual(location.at, apply(matrixOf(last), p).map(Math.round), `第 ${seed} 回`);
  return 1;
}
const both = (adapter) => {
  let sum = 0;
  for (let seed = 1; seed <= 200; seed++) {
    compared(seed, adapter);
    sum += followed(seed, adapter);
  }
  return sum;
};

test('随机：两版比出来的几项够还原；删掉的层记得最后在哪', () => {
  assert.ok(both(format) > 100);
});

test('故意写坏的几种，随机那条都红', async () => {
  const items = (changes) => another('../formats/image.mjs', changes), places = (changes) => another('../formats/image-places.mjs', changes);
  await reddens(async () => both((await items([['new Set([...a.keys(), ...b.keys()])', 'new Set(b.keys())']])).imageFormatOn({})), '去掉的几项没比出来');
  await reddens(async () => both({ ...format, ...(await places([['const at = onCanvas(layer, location.p);', 'const { at } = location;']])).imagePlaces }), '删的时候没记');
});

/** 放图：真的算图进程、真的原料格。 */
async function intakeWorld(t) {
  const root = await tempDir(), state = join(root, 'state'), id = 'f'.repeat(24), matter = matterFor(state), desk = deskFor(mockCoda({ state }).host), { intake, convert } = imageFormatOn(desk);
  t.after(() => desk.close());
  await mkdir(join(state, 'files', id), { recursive: true });
  let serial = 0;
  const hands = {
    held: async (key) => (await matter.hold(id, key))?.path ?? null,
    locate: async (path) => (path.startsWith('外面') ? Promise.reject(Object.assign(new Error('不在工作目录里'), { code: 'outside_workspace' })) : join(root, path)),
    put: (path) => matter.putFile(id, path),
    async convert(src, options) {
      const to = join(root, `${serial += 1}.part`);
      return { path: to, ...await convert({ src, to, ...options }) };
    },
  };
  return { root, matter, id, add: (src, more) => intake([{ op: 'set', path: 'layers/p', data: { kind: 'picture', name: 'p', src, at: [0, 0], size: [4, 4], ...more } }], base(), hands), intake: (writes) => intake(writes, base(), hands), put: (name, bytes) => writeFile(join(root, name), bytes) };
}
const flat = (w, h, bits = 8) => pngOf({ w, h, bits, type: 2, samples: Array.from({ length: w * h * 3 }, (_, i) => (i % 3 === 0 ? 2 ** bits - 1 : 0)) }, random(1));

test('放图：能直接用的原样留；16 位的、太长的先转一份；真缩小了才说', async (t) => {
  const { root, matter, id, add, intake, put } = await intakeWorld(t);
  await put('小.png', flat(6, 4));
  await put('深.png', flat(6, 4, 16));
  await put('长.png', flat(8300, 2));
  const small = await add('小.png', { px: 'c'.repeat(64), of: [9, 9] });
  assert.deepEqual([small.writes[0].data.px, small.writes[0].data.of, small.writes[0].data.src, small.shrunk], [sha256(flat(6, 4)), [6, 4], undefined, {}]);
  const deep = await add('深.png'), bytes = await matter.read(id, deep.writes[0].data.px);
  assert.deepEqual([headOf(bytes).bits, deep.writes[0].data.of, deep.shrunk], [8, [6, 4], {}]);
  assert.deepEqual([...(await look(bytes)).data.subarray(0, 4)], [255, 0, 0, 255]);
  const long = await add('长.png');
  assert.deepEqual(long.shrunk, { p: { from: [8300, 2], to: long.writes[0].data.of } });
  assert.ok(Math.max(...long.writes[0].data.of) <= 8192);
  assert.deepEqual((await readdir(root)).filter((name) => name.endsWith('.png')).sort(), ['小.png', '深.png', '长.png'].sort());
  // 改已有的那层换图写在 patch 里；不写 src 的一字不动。
  const plain = { op: 'update', path: 'layers/t', patch: { at: [1, 1] } }, swapped = await intake([plain, { op: 'update', path: 'layers/p', patch: { src: '小.png' } }, { op: 'delete', path: 'layers/q' }]);
  assert.equal(swapped.writes[0], plain);
  assert.deepEqual(swapped.writes[1].patch, { px: sha256(flat(6, 4)), of: [6, 4] });
});

test('放图：坏的、不是图的、不在这里的说清楚是哪一个；量的时候文件正在换就不收', async (t) => {
  const { root, add, put } = await intakeWorld(t);
  await put('坏.png', flat(6, 4).subarray(0, 60));
  await put('字.png', Buffer.from('不是图，是一段字，长一点免得算没写完'));
  await assert.rejects(add('坏.png'), { code: 'bad_file', message: /^坏\.png：/ });
  await assert.rejects(add('字.png'), { code: 'bad_file', message: /^字\.png：/ });
  await assert.rejects(add('外面/a.png'), { code: 'outside_workspace' });
  await put('换.png', flat(6, 4));
  const { intake } = serveOn({}), at = join(root, '换.png');
  await assert.rejects(intake([{ op: 'set', path: 'layers/p', data: { src: '换.png' } }], base(), { locate: async () => at, put: async () => (await writeFile(at, flat(9, 9)), sha256(await readFile(at))) }), { code: 'conflict' });
});
