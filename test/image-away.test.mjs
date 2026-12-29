// 图片页转到后台：画布、画好的格子都放掉，原图只留最粗一档；露回来先用粗的画，再取细的。模块、图层、像素、舞台都是真的（support/image-desk.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { frame, imageWorld, openPage, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';

const [W, H] = [1040, 256]; // 最粗一档是缩一半，眼前要的是不缩的那档，两块
const TEXT = { kind: 'text', name: '标题', by: 'person', at: [300, 120], text: { t: '周末', size: 48, weight: 700, color: '#ff2200', align: 'left', line: 1.3 } };
const frames = async (n = 30) => { for (let i = 0; i < n; i += 1) await frame(); };

/** 开一张图。`net.gate`：原图细的那档先扣着；`net.off`：断网；`asked`：细的那档问过几趟。 */
async function world(t) {
  const it = await imageWorld(t, { 'a.png': picture(W, H, { seed: 3 }) });
  const { id, layers, again } = await it.open('a.png');
  const net = { off: false, gate: null }, asked = [];
  const fine = (body) => body.do === 'tiles' && body.n === 1;
  const through = { ...layers, async made(body, ...more) {
    if (fine(body)) asked.push(body.tiles.length);
    if (net.off) throw Object.assign(new Error('连不上插件'), { code: 'unavailable', unknown: true });
    if (fine(body)) await net.gate;
    return layers.made(body, ...more);
  } };
  const whole = async () => Buffer.from((await it.fake.flat(layers.docs(), async (key) => Buffer.from(await layers.bytes(key)))).data);
  const helps = async (data) => {
    const ord = String(3 + (await it.buffer.snapshot(id)).documents.length);
    await it.buffer.write(id, [{ op: 'set', path: 'layers/title', data: { ...data, place: { in: null, ord } } }], { actor: 'agent', session: 's1' });
    await again();
  };
  const hold = () => {
    let go;
    net.gate = new Promise((done) => { go = done; });
    return () => { net.gate = null; go(); };
  };
  return { net, asked, whole, helps, hold, layers: through, open: () => openPage(through) };
}
/** 藏着时该是什么样。 */
function empty({ stage, pieces, pixels }, what) {
  assert.deepEqual([pixels().length, stage.facts().cells, stage.painted(), stage.shown(), stage.settled()], [0, 0, false, false, false], what);
  assert.deepEqual([pieces.has(1, [0, 0]), pieces.has(1, [1, 0]), pieces.has(2, [0, 0])], [false, false, true], `${what}：只剩最粗的`);
}

test('藏起来画布是空的，只留最粗的原图；露回来当场用粗的画满，细的到了再换上，和整张算的一样', async (t) => {
  const it = await world(t);
  await it.helps(TEXT);
  const page = it.open();
  await page.settled();
  assert.equal(page.firsts(), 1);
  page.stage.rest(true);
  empty(page, '藏起来');
  page.stage.rest(true);
  page.resize(); // 只是变透明的那种藏法：量大小的、换了样的照样会叫它
  page.stage.arrived();
  await frames();
  empty(page, '藏着时又动了几下');

  const free = it.hold();
  page.stage.rest(false);
  await until(() => page.stage.painted(), '第一眼一直没有');
  assert.equal(page.firsts(), 2, '又画满了要说一声：指着的那一处等它才算看过');
  const coarse = page.pixels();
  assert.ok(coarse.every((v, i) => i % 4 !== 3 || v > 0), '一眼就是满的');
  assert.equal(page.stage.shown(), false, '细的还没到');
  free();
  await page.settled();
  assert.ok(page.pixels().equals(await it.whole()));
  assert.ok(!page.pixels().equals(coarse), '变细了');
  assert.deepEqual(page.said, []);
  page.stop();
});

test('连着藏露十次：在路上的不重复问，藏着时到的细的不留；停下来一格不漏', async (t) => {
  const it = await world(t);
  const page = it.open();
  await page.settled();
  page.stage.rest(true);
  it.asked.length = 0;
  const free = it.hold();
  for (let i = 0; i < 10; i += 1) {
    page.stage.rest(false);
    await frame();
    page.stage.rest(true);
    if (i % 3 === 0) await frame();
  }
  assert.deepEqual(it.asked, [2], '只问了头一趟');
  free();
  await until(() => page.pieces.settled(), '在路上的那一趟一直没回来');
  empty(page, '藏着时细的到了');
  page.stage.rest(false);
  await page.settled();
  assert.deepEqual(it.asked, [2, 2]);
  assert.ok(page.pixels().equals(await it.whole()));
  page.stop();
});

test('断网时露回来停在粗的、什么都不说；藏着时那一趟没取成的，连上以后也接着取', async (t) => {
  const it = await world(t);
  const page = it.open();
  await page.settled();
  const late = async (between) => {
    await until(() => page.stage.painted(), '粗的也没有');
    await frames();
    assert.deepEqual([page.stage.shown(), page.said], [false, []]);
    await between();
    it.net.off = false;
    await page.settled();
    assert.ok(page.pixels().equals(await it.whole()));
  };
  page.stage.rest(true);
  it.net.off = true;
  page.stage.rest(false);
  await late(async () => {});
  // 露一下就断、马上又藏：那一趟失败以后要等一会儿再试，到点时正藏着。
  page.stage.rest(true);
  it.net.off = true;
  it.asked.length = 0;
  page.stage.rest(false);
  await until(() => it.asked.length === 1, '没去取');
  page.stage.rest(true);
  await new Promise((done) => setTimeout(done, 600)); // 过了头一回重试（400 毫秒）
  assert.equal(it.asked.length, 1, '藏着时不去取细的');
  page.stage.rest(false);
  await late(() => until(() => it.asked.length > 1, '露回来不再取了'));
  page.stop();
});

test('藏着时助手改了字、又加了一层：新的先取来，露回来第一眼就是新的', async (t) => {
  const it = await world(t);
  await it.helps(TEXT);
  const page = it.open();
  await page.settled();
  page.stage.rest(true);
  await it.helps({ ...TEXT, at: [600, 160], text: { ...TEXT.text, t: '改过了', color: '#0033ff' } });
  const layer = () => page.desk.layer('title');
  await until(() => page.pieces.fresh(2, layer()), '藏着时没去取新的字');
  empty(page, '助手改过');
  const free = it.hold();
  page.stage.rest(false);
  const other = it.open(); // 这时才打开的一页，第一眼也只有粗的
  await until(() => page.stage.painted() && other.stage.painted() && other.pieces.fresh(2, layer()), '第一眼一直没有');
  await frames();
  assert.ok(page.pixels().equals(other.pixels()), '第一眼和新开的一样');
  free();
  await page.settled();
  assert.ok(page.pixels().equals(await it.whole()));
  for (const one of [page, other]) one.stop();
});

test('还没画出来就转到后台：只取最粗的，不开画布；露出来当场就有', async (t) => {
  const it = await world(t);
  const page = it.open();
  page.stage.rest(true);
  await until(() => page.pieces.has(2, [0, 0]) && page.pieces.color(), '粗的没取来');
  await frames();
  empty(page, '还没画出来过');
  assert.equal(page.firsts(), 0);
  page.stage.rest(false);
  await page.settled();
  assert.ok(page.pixels().equals(await it.whole()));
  page.stop();
});
