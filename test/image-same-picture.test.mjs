// 四处说的是同一张图：助手 read 到的宽高和换算、助手整张看到的、写进文件再解开的、关掉重开以后的。走真的缓冲层、工具和算图进程。
// 页面自己一块一块拼出来的那一张，和写进文件的一个字节不差，在 image-cut-out.test.mjs（「和页面一块一块拼的」那条）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { apply, matrixOf } from '../plugin/lib/image/doc.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { imageEnv } from './support/image-env.mjs';
import { look } from './support/image-files.mjs';
import { fileOf } from './support/image-inside.mjs';
import { kindOf, mockCoda, workspaceOf } from './support/mock-coda.mjs';

const W = 320, H = 240, MARK = 30; // 四个角各一块 30 见方的记号，四种颜色
const MARKS = [[[15, 15], [220, 40, 40]], [[W - 15, 15], [40, 180, 60]], [[15, H - 15], [50, 70, 220]], [[W - 15, H - 15], [230, 200, 40]]];
const photo = () => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) {
    const mark = MARKS.find(([[cx, cy]]) => Math.abs(x + 0.5 - cx) < MARK / 2 && Math.abs(y + 0.5 - cy) < MARK / 2);
    data.set([...(mark?.[1] ?? [120 + (x >> 3), 130, 150 - (y >> 3)]), 255], o);
  }
  return { w: W, h: H, data };
};
/** 一样一样换着来，后一种都是从前一种改过去的；中间回到没裁过。 */
const WAYS = {
  转: { pose: { turn: 1 } }, 翻: { pose: { turn: 0, mirror: true } }, 裁到左上: { box: { at: [0, 0], size: [150, 120], tilt: 0 } }, 裁到右下: { box: { at: [170, 120], size: [150, 120], tilt: 0 }, pose: { turn: 3 } },
  都去掉: null, 摆平: { box: { at: [0, 0], size: [W, H], tilt: 4 }, fill: '#20c0c0' }, 拉正: { box: { at: [0, 0], size: [W, H], tilt: 0, quad: [[0, 0], [W, 6], [W - 4, H], [3, H - 5]] } },
  加边: { pad: [11, 0, 27, 40], fill: 'blur', round: 10 }, 改小: { size: { w: 200 } }, 放大: { size: { w: 555 }, pose: { turn: 1 } }, 又去掉: null,
};

for (const kind of ['png', 'jpeg']) test(`四处说的是同一张图：${kind}，裁、转、翻、摆平、拉正、加边、改大小各来一次`, { timeout: 120_000 }, async (t) => {
  const env = await imageEnv(t, { '图.png': await fileOf(kind, photo(), 0) });
  await env.open();
  const put = (id, ord, data) => ({ op: 'set', path: `layers/${id}`, data: { name: id, by: 'agent', place: { in: null, ord }, ...data } });
  let { buffer, mock } = env;
  const write = (...writes) => buffer.write(env.id, writes, { actor: 'agent', session: 's1', waitForLanding: false });
  const { src } = (await env.documents()).get('canvas');
  const logo = await env.matter.put(env.id, await fileOf('png', { w: 30, h: 20, data: new Uint8ClampedArray(30 * 20 * 4).fill(200) }, 0));
  await write(
    put('word', '2', { kind: 'text', at: [120, 80], text: { t: '周末', size: 24, weight: 700, color: '#000000', align: 'left', line: 1.2 } }),
    put('logo', '3', { kind: 'picture', px: logo, of: [30, 20], at: [60, 150], size: [45, 30] }),
    put('ring', '4', { kind: 'adjust', adjust: { type: 'tone', light: -30, contrast: 0, warm: 0, saturation: 0 }, area: { type: 'polygon', feather: 4, points: [[250, 80], [380, 90], [370, 160], [240, 150]], about: [{ layer: 'photo', was: matrixOf({ kind: 'photo' }), saw: { px: src } }] } }),
  );
  const seen = async (input = {}) => look(Buffer.from(await (await mock.openStream(ARTIFACT_KIND, 'look', Object.fromEntries(new URLSearchParams({ file: env.path, ...input })), 's1')).arrayBuffer()));
  const at = ({ w, data }, [x, y]) => [...data.subarray((Math.floor(y) * w + Math.floor(x)) * 4, (Math.floor(y) * w + Math.floor(x)) * 4 + 3)], apart = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  const near = kind === 'png' ? 1 : 12;
  const read = () => mock.invoke(kindOf('read'), 'read', { file: env.path }, 's1'), documents = async () => (await buffer.snapshot(env.id)).documents;
  /** 插件重启：缓冲层、工具都换新的，只剩盘上那些。 */
  const reopen = async () => {
    await buffer.close();
    mock = mockCoda({ state: env.state, threads: { s1: workspaceOf(env.checkout) } });
    buffer = createBuffer({ host: mock.host, state: env.state, matter: env.matter, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
    await registerTools(mock.host, { buffer, comments: createComments({ host: mock.host, state: env.state, buffer }) });
    await buffer.open({ session: 's1', path: env.path });
  };
  t.after(() => buffer.close());
  let part, spotted = 0, gone = 0, plain;
  for (const [name, frame] of Object.entries(WAYS)) {
    await write(frame ? { op: 'set', path: 'frame', data: frame } : { op: 'delete', path: 'frame' });
    await buffer.flush(env.id);
    const said = await read(), { canvas, frame: crop } = said, size = crop ? [crop.w, crop.h] : [canvas.w, canvas.h];
    const [whole, file] = [await seen(), await look(await env.disk())];
    assert.deepEqual([canvas.w, canvas.h, !!crop], [W, H, !!frame], name);
    assert.deepEqual([[whole.w, whole.h], [file.w, file.h]], [size, size], `${name}：三处的宽高`);
    if (kind === 'png') assert.ok(Buffer.from(whole.data).equals(Buffer.from(file.data)), `${name}：看到的和文件里的`);
    // 记号照 read 给的换算，落在看到的、文件里的那一处；换算到外面的就是裁掉了。
    for (const [spot, color] of MARKS) {
      const to = crop ? ((m, [x, y]) => { const k = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / k, (m[3] * x + m[4] * y + m[5]) / k]; })(crop.map, spot) : spot;
      if (to[0] < 0 || to[1] < 0 || to[0] >= size[0] || to[1] >= size[1]) { gone++; continue; }
      spotted++;
      for (const [where, picture] of Object.entries({ 看到的: whole, 文件里的: file })) assert.ok(apart(at(picture, to), color) <= near, `${name}：${spot} 的记号在${where} ${to.map(Math.round)}，是 ${at(picture, to)}`);
    }
    // 只看一块、只看一层，说的一直是原图的坐标：怎么裁都一样。
    const now = [await seen({ area: [0, 0, 40, 40] }), await seen({ only: 'logo' })].map(({ w, h, data }) => [w, h, Buffer.from(data)]);
    assert.deepEqual(now, part ??= now, `${name}：只看一块、只看一层`);
    if (!frame) assert.ok(Buffer.from(file.data).equals(plain ??= Buffer.from(file.data)), '裁剪去掉了，和头一回去掉时一样');
    // 关掉重开：文件没再写，看到的、读到的还是它。
    if (!['裁到右下', '拉正', '放大'].includes(name)) continue;
    const [was, bytes] = [await documents(), await env.disk()];
    await reopen();
    assert.deepEqual([await documents(), (await read()).frame], [was, crop], `${name}：重开`);
    const after = await seen();
    await buffer.flush(env.id);
    assert.deepEqual([after.w, after.h, Buffer.from(after.data).equals(Buffer.from(whole.data)), bytes.equals(await env.disk())], [...size, true, true], `${name}：重开以后看到的、文件`);
  }
  assert.ok(spotted > 25 && gone > 4, `${spotted} ${gone}`);
});
