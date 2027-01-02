// 采纳没成，把原因带给人：模块给人看的那一句（BufferError 的 say）经接口原样到页面，几种格式一条路；没有这一句的，页面才说通用的。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { BufferError, toPerson } from '../plugin/lib/errors.mjs';
import { failure } from '../plugin/lib/service.mjs';
import { daw, lane, project, track } from './fixtures/music/make.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { at, desk, PACK } from './support/music-env.mjs';
import { bench, partNamed } from './support/three-d-bench.mjs';
import { random } from './support/random.mjs';
import { env } from './support/three-d-env.mjs';

/** 交一块面板，照页面那样采纳 `writes`：回答接口说的错。 */
async function refused(e, file, id, writes) {
  await e.call('read', { file });
  const { proposal } = await e.call('propose', { file, at: `${file}@1`, title: '调一调', controls: [{ id: 'n', kind: 'slider', label: '大小', min: 1, max: 2, value: 1 }], compute: '(inputs, artifact, kit) => []' });
  const { version, log } = await e.buffer.snapshot(id);
  const answer = await e.ask('POST', `/files/${id}/commit`, { session: 's1', basis: { kind: 'artifact', version, log }, operation: 'view-1', proposal, inputs: {}, writes });
  return (await answer.json()).error;
}
/** 各格式一次模块不收的采纳，和给人看的那一句。 */
const CASES = {
  async 音乐(t) {
    const points = '<Points><Target parameter="t0-vol"/><RealPoint time="0" value="1"/></Points>', file = '曲.dawproject';
    const e = await desk(t, daw(project({ tracks: track({ id: 't0', name: '鼓' }), lanes: lane('t0', at(0, 40), points) }), PACK), file);
    return [await refused(e, file, e.id(file), [{ op: 'update', path: 'tracks/t0', patch: { gain: 0.5 } }]), /「鼓」的音量有自动化管着/];
  },
  async 图片(t) {
    const e = await imageEnv(t, { 'a.png': pngOf({ w: 20, h: 10, bits: 8, type: 6, samples: new Array(800).fill(9) }, random(1)) });
    await e.open();
    return [await refused(e, 'a.png', e.id, [{ op: 'set', path: 'layers/title', data: { kind: 'text', name: '标题', at: [2, 2], text: { t: '好', size: 8, weight: 700, color: '#ff0000', align: 'left', line: 1.2 } } }]), /^面板不能新加一层/];
  },
  async 三维(t) {
    const e = await env(t, { 'a.glb': bench() }, { format: threeDFormat });
    await e.open('a.glb');
    return [await refused(e, 'a.glb', e.id('a.glb'), [{ op: 'delete', path: partNamed(await e.documents('a.glb'), 'left') }]), /^零件删不了$/];
  },
};

for (const [name, run] of Object.entries(CASES)) test(`${name}：模块不收的采纳，回答里带给人看的那一句，不带文件里的路径`, async (t) => {
  const [error, said] = await run(t);
  assert.match(String(error?.say), said, JSON.stringify(error));
  assert.doesNotMatch(error.say, /(layers|parts|tracks)\//);
});

test('没有给人看的话就不带：写法不对这一类只给代码看', async () => {
  for (const [error, say] of [[toPerson('invalid', '这一段放不下'), { say: '这一段放不下' }], [new BufferError('invalid', '这一段放不下'), {}]]) {
    assert.deepEqual((await failure(error).json()).error, { code: 'invalid', message: '这一段放不下', ...say });
  }
});
