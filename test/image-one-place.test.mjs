// 图片的批注一条只说一处（没有 manyPlaces、anchorTouched、tracksAnchor）：「一句话说几处」那几段共用的代码走到图片时，照只有一处的办，不因为少了哪个成员抛错。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { platform } from './support/platform.mjs';
import { random } from './support/random.mjs';

const PNG = pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Uint8Array.from({ length: 60 * 40 * 4 }, (_, i) => (i * 37) % 251) }, random(1));
const tone = (light) => ({ op: 'set', path: 'layers/tone', data: { kind: 'adjust', name: '调亮', adjust: { type: 'tone', light, contrast: 0, warm: 0, saturation: 0 } } });

test('写一条、发出去没听到回音、再点一次、做完再说一句：一处的账、信、提醒都在，不带几处', async (t) => {
  let heard = false;
  const env = await imageEnv(t, { 'a.png': PNG }, { platform: platform({ answers: () => (heard ? 'ok' : 'lost') }), pause: async () => {} });
  await env.open();
  await env.call('read');
  await env.call('write', { writes: [tone(10)] });
  const src = (await env.documents()).get('canvas').src.slice(0, 16);
  const location = { layer: 'tone', p: [30, 10], at: [30, 10], src };
  const { id } = await env.comments.create(env.id, { anchor: '', label: '调亮', text: '再亮一点', location });
  const send = () => env.comments.send(env.id, id, { session: 's1' });
  const rounds = async () => JSON.parse(await readFile(join(env.state, 'files', env.id, 'comments.json'), 'utf8')).rounds[id];

  await assert.rejects(send(), { noEcho: true });
  heard = true;
  assert.equal((await send()).agent.status, 'delivered');
  const [first, ...more] = await rounds();
  assert.deepEqual([more.length, first.round], [0, 1], '再点一次还是同一轮');
  assert.deepEqual(['location', 'places'].filter((key) => key in first), ['location'], '图层上的一点，那一层删掉时要换一次：记着交出时的；只有一处，不另记几处');

  const read = (session = 's1') => env.mock.invoke(ARTIFACT_KIND, 'threads', { file: 'a.png', thread: `${id}#1` }, session);
  const quiet = await read();
  assert.deepEqual([quiet.anchorNotice, quiet.thread.places.length], [undefined, 1]);
  const { hash } = (await env.call('read', {}, 's2')).layers.find((one) => one.id === 'tone');
  assert.equal((await env.call('write', { writes: [{ ...tone(20), ifMatch: hash }] }, 's2')).written, true);
  const { anchorNotice } = await read();
  assert.match(anchorNotice.message, /锚着的内容，自这一条交出时的版本 \d+ 以来被别人改过/);
  assert.deepEqual([anchorNotice.item, anchorNotice.total, 'places' in anchorNotice], [`${id}#1`, 1, false]);

  await env.call('reply', { thread: `${id}#1`, text: '亮了', result: 'done' });
  await env.comments.reply(env.id, id, '再来一点');
  await send();
  assert.deepEqual((await rounds()).map((one) => [one.round, 'location' in one, 'places' in one]), [[1, true, false], [2, true, false]]);
  assert.equal((await read()).thread.places.length, 1);
});

test('图片的一条说几处：整条不收，说得出为什么，什么都没记下；挪、读焦点照一处的办', async (t) => {
  const env = await imageEnv(t, { 'a.png': PNG });
  await env.open();
  const src = (await env.documents()).get('canvas').src.slice(0, 16);
  const at = (x) => ({ layer: 'photo', p: [x, 5], at: [x, 5], src });
  await assert.rejects(env.comments.create(env.id, { anchor: '', label: '几处', text: '一起改', location: at(5), places: [at(9)] }), { code: 'invalid', message: '图片的批注一条只说一处' });
  assert.deepEqual((await env.comments.list(env.id)).threads, []);
  const one = await env.comments.create(env.id, { anchor: '', label: '一处', text: '改', location: at(5) });
  await env.comments.move(env.id, one.id, '', at(20));
  assert.deepEqual((await env.comments.thread(env.id, one.id)).location, at(20));
  await assert.rejects(env.comments.move(env.id, one.id, '', at(30), undefined, undefined, 1), { code: 'invalid' });
});
