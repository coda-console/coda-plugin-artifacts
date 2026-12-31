// 批注、指向说到插图里的一层（location.part = layers/<层的编号>）：按编号认、只认唯一的那一个；别的层变了不算；没了照实说，不挂到隔壁那层。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { layerPart, partLayer } from '../plugin/lib/oa/board-core.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { learned } from './support/items.mjs';
import { readEvents, request } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const svg = (...layers) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">${layers.join('')}</svg>`;
const layer = (id, fill = '#9cf', more = '') => `<g id="${id}"${more}><rect width="90" height="40" fill="${fill}"/></g>`;
const image = (source, more = {}) => ({ type: 'image', x: 10, y: 20, w: 200, h: 100, src: `data:image/svg+xml;base64,${Buffer.from(source).toString('base64')}`, ...more });
const SKY = layer('天空');
const LAND = layer('地', '#6a4');
const PICTURE = image(svg(SKY, LAND));
const documents = (data, id = 'p1') => new Map(data ? [[`elements/${id}`, data]] : []);
const about = (name, id = 'p1') => ({ id: 't1', anchor: '', location: { ids: [id], part: layerPart(name) } });
const told = (location, data) => boardFormat.tell(location, documents(data));
const went = (location, before, after) => boardFormat.follow(location, { path: 'elements/p1', before, after });

test('地址：layers/<编号>，空格、斜杠、百分号编码，别的字原样，解得回来', () => {
  assert.equal(layerPart('天空'), 'layers/天空');
  assert.equal(layerPart('a b/c%d'), 'layers/a%20b%2Fc%25d');
  for (const name of ['天空', 'a b/c%d', '%20', 'layers/x', '  两头  ']) assert.equal(partLayer(layerPart(name)), name);
  assert.equal(partLayer('rows/r1/c1'), null);
  assert.equal(partLayer('text'), null);
  assert.equal(layerPart('长'.repeat(500)), null, '长得离谱的编号不当部件，按整张图');
});

test('助手读到的话：哪一层；藏着、没了照实说；同一个编号两层的认不出是哪个', () => {
  const { location } = about('天空');
  const here = { docs: ['elements/p1'], moves: true, path: ['elements', 'p1', 'layers', '天空'] };
  assert.deepEqual(told(location, PICTURE), here);
  assert.deepEqual(told(location, image(svg(layer('天空', '#9cf', " opacity='0'"), LAND))), { ...here, note: '这一层现在藏着' });
  for (const gone of [image(svg(LAND)), image(svg(layer('天'), LAND)), image(svg('<rect width="9" height="9"/>')), { type: 'note', x: 0, y: 0, text: 'x' }, undefined]) {
    assert.deepEqual(told(location, gone), { docs: ['elements/p1'], moves: true, gone: true, note: '原来是图里的「天空」这一层' });
  }
  assert.deepEqual(told(location, image(svg(SKY, SKY, LAND))), { ...here, sure: 'guess', note: '现在有 2 层都叫这个编号' });
});

test('改没改到只看那一层自己的那段图', () => {
  const { location } = about('天空');
  const touched = (before, after) => went(location, before, after);
  for (const [what, after] of [
    ['别的层改了颜色', image(svg(SKY, layer('地', '#000')))],
    ['别的层删了', image(svg(SKY))],
    ['调了先后', image(svg(LAND, SKY))],
    ['整张图挪了、转了、换了画风、裁了', image(svg(SKY, LAND), { x: 900, turn: 90, style: 'comic', crop: { zoom: 2, x: 0, y: 0 } })],
    ['别的层改了名', image(svg(SKY, layer('地面', '#6a4')))],
  ]) assert.deepEqual(touched(PICTURE, after), { touched: false, location }, what);
  for (const [what, after] of [
    ['这一层改了颜色', image(svg(layer('天空', '#000'), LAND))],
    ['藏起来了', image(svg(layer('天空', '#9cf', " opacity='0'"), LAND))],
    ['删了', image(svg(LAND))],
    ['改了名', image(svg(layer('云'), LAND))],
    ['整张图换了', image(svg(layer('别的')))],
    ['元素删了', null],
  ]) assert.deepEqual(touched(PICTURE, after), { touched: true, location }, what);
  assert.equal(touched(image(svg(LAND)), PICTURE).touched, true, '回来了');
  assert.equal(touched(image(svg(LAND)), image(svg(LAND, layer('云')))).touched, false, '本来就没有，还是没有');
});

test('指着一层：<元素>/layers/<编号>，照写和编码都认；认不出的整批不亮，重名的按整张图', () => {
  const docs = documents(image(svg(layer('a b/c'), LAND, layer('重', '#111'), layer('重', '#222'))));
  const spot = (at) => boardFormat.readPlace([{ short: at }], docs);
  for (const at of ['p1/layers/a b/c', 'p1/layers/a%20b%2Fc']) {
    const { location, label } = spot(at);
    assert.deepEqual(location, { x: 210, y: 20, ids: ['p1'], part: 'layers/a%20b%2Fc' }, at);
    assert.equal(label, '图片 · a b/c');
  }
  assert.deepEqual(spot('p1/layers/重').location, { x: 210, y: 20, ids: ['p1'] });
  for (const at of ['p1/layers/没有', 'p9/layers/地', 'p1/rows/r1/c1', 'p1/layers/']) assert.throws(() => spot(at), { code: 'not_found' }, at);
  assert.deepEqual(spot('p1').location, { x: 210, y: 20, ids: ['p1'] }, '整张图照旧');
});

test('随机改名、删、调先后、换图：每一步和逐层比编号的笨办法一致', () => {
  const names = ['天', '地', 'a b', 'c/d', '%', '人'];
  for (let seed = 1; seed <= 200; seed += 1) {
    const rand = random(seed);
    const make = () => ({ id: rand.pick(names), fill: rand.pick(['#111', '#222']) });
    let list = Array.from({ length: 1 + rand.int(4) }, make);
    const draw = () => image(svg(...list.map(({ id, fill }) => layer(id, fill))), rand.int(2) ? { turn: rand.int(360) } : {});
    const target = rand.pick(names);
    const { location } = about(target);
    let before = draw();
    let was = list.filter((one) => one.id === target);
    for (let step = 0; step < 30; step += 1) {
      const at = rand.int(Math.max(1, list.length));
      const move = rand.int(6);
      if (move === 0 && list.length) list = list.map((one, i) => (i === at ? { ...one, id: rand.pick(names) } : one));
      else if (move === 1) list = list.filter((_, i) => i !== at);
      else if (move === 2 && list.length < 6) list = [...list.slice(0, at), make(), ...list.slice(at)];
      else if (move === 3) list = [...list].reverse();
      else if (move === 4) list = list.map((one, i) => (i === at ? { ...one, fill: one.fill === '#111' ? '#222' : '#111' } : one));
      else if (move === 5) list = Array.from({ length: rand.int(4) }, make);
      const after = draw();
      const is = list.filter((one) => one.id === target);
      const seen = (found) => (found.length === 1 ? found[0].fill : null);
      const label = `${seed}/${step}`;
      assert.equal(went(location, before, after).touched, seen(was) !== seen(is), label);
      const now = told(location, after);
      assert.deepEqual([now.gone === true, now.sure === 'guess'], [is.length === 0, is.length > 1], `${label} ${JSON.stringify(now)}`);
      [before, was] = [after, is];
    }
  }
});

test('大插图上的一层批注走版本记录：改别的层不提示，改这一层才提示', async (t) => {
  const env = await baselineEnv(t);
  // 大到版本记录里要另存成块的插图。
  const bulk = `<!--${'很长的一段。'.repeat(3000)}-->`;
  const picture = (sky, land) => image(svg(layer('天空', sky), layer('地', land), bulk));
  await env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/pic', data: picture('#111', '#222'), ifMatch: null }] });
  const thread = await env.comments.create(env.id, { anchor: '#wb-item=pic@1,0', label: '图片 · 天空', location: { x: 210, y: 20, ids: ['pic'], part: 'layers/天空' }, text: '这层淡一点' });
  await env.comments.send(env.id, thread.id, { session: 's1', to: 's1' });
  assert.match(await learned(env), /锚点：board\.board\.json@\d+#elements\/pic\/layers\/天空；标签 图片 · 天空$/m);
  const person = (data) => env.buffer.write(env.id, [{ op: 'set', path: 'elements/pic', data }], { actor: 'person', session: 's2' });
  const notice = async () => (await env.call('threads', { file: FILE, thread: thread.id })).anchorNotice;
  await person(picture('#111', '#333'));
  assert.equal(await notice(), undefined);
  await person(picture('#444', '#333'));
  assert.equal((await notice()).changed.length, 1);
});

test('指着一层走工具：别的层改了圈不收，这一层改了才收；人点着一层时问得到是哪一层', async (t) => {
  const env = await baselineEnv(t);
  const picture = (sky, land) => image(svg(layer('天空', sky), layer('地', land)));
  await env.call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/pic', data: picture('#111', '#222'), ifMatch: null }] });
  const controller = new AbortController();
  const response = await request(env.handler, 'GET', `/files/${env.id}/events?view=a`, undefined, { signal: controller.signal });
  const stream = readEvents(response, controller);
  t.after(() => stream.close());
  await env.svc('POST', `/files/${env.id}/focus`, { view: 'a', n: 1, version: (await env.buffer.snapshot(env.id)).version, session: 's1', visible: true, idle: 0, seeing: { x: 0, y: 0, w: 800, h: 600, zoom: 1, ids: ['pic'] }, selected: { ids: ['pic'], part: 'layers/天空' } });
  const [seen] = (await env.call('focus', {})).open;
  assert.deepEqual(seen.selected.places, [{ at: `${FILE}@${seen.version}#elements/pic/layers/天空` }]);
  const lit = async () => (await env.svc('GET', `/files/${env.id}/focus`)).body.point?.spots.map((spot) => spot.location.part);
  const person = (data) => env.buffer.write(env.id, [{ op: 'set', path: 'elements/pic', data }], { actor: 'person', session: 's2' });
  assert.equal((await env.call('point', { file: FILE, at: ['pic/layers/天空', 'pic/layers/地'] })).shown, true);
  assert.deepEqual(await lit(), ['layers/天空', 'layers/地']);
  await person(picture('#111', '#333'));
  assert.deepEqual(await lit(), ['layers/天空'], '改了地，只收地那一圈');
  await person({ ...picture('#111', '#333'), x: 500, style: 'comic' });
  assert.deepEqual(await lit(), ['layers/天空'], '挪图、换画风不算');
  await person(picture('#444', '#333'));
  assert.equal(await lit(), undefined);
});

test('助手指一层：先照地址的写法认，认不到再当原样的编号', () => {
  const both = documents(image(svg(layer('a/b'), layer('a%2Fb', '#6a4'))));
  const at = (rest, docs = both) => boardFormat.readPlace([{ short: `p1/layers/${rest}` }], docs).location.part;
  assert.equal(at('a%2Fb'), layerPart('a/b'));
  assert.equal(at('a%252Fb'), layerPart('a%2Fb'));
  assert.equal(at('a/b'), layerPart('a/b'));
  assert.equal(at('a%2Fb', documents(image(svg(layer('a%2Fb'))))), layerPart('a%2Fb'), '只有原样叫这个的');
  assert.equal(at('50%', documents(image(svg(layer('50%'))))), layerPart('50%'), '不是地址的写法');
  assert.throws(() => at('没有'), { code: 'not_found' });
});
