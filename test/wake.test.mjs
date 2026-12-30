// 平台的 `wake` 怎么答，先照真的规矩做一个假的（support/wake-platform.mjs），这里核它自己。
import assert from 'node:assert/strict';
import test from 'node:test';
import { asHeard, platform } from './support/wake-platform.mjs';

const soon = async (holds) => { while (!holds()) await new Promise((resolve) => { setImmediate(resolve); }); };

test('假平台：同一个编号回放存下的结果，换了字、换了操作、多带字段、字不合格都拒；带了时限又没赶上的一直答「放弃了」', async () => {
  const world = platform();
  const wake = (text, id, more = {}, options = {}) => world.call({ kind: 'coda/thread@1', id: 's1' }, 'wake', { text, ...more }, { id, ...options });
  assert.deepEqual([await wake('甲', '1'), await wake('甲', '1')], [{ told: true }, { told: true }]);
  assert.equal(world.taken.length, 1);
  await assert.rejects(wake('乙', '1'), { code: 'idempotency_conflict', effects: 'none' });
  await assert.rejects(world.call({ kind: 'coda/thread@1', id: 's1' }, 'tell', { text: '甲' }, { id: '2' }), { code: 'not_found', effects: 'none' });
  await assert.rejects(world.call({ kind: 'coda/workflow@1', id: 'f' }, 'run', {}, { id: '2' }), { code: 'not_found', effects: 'none' });
  for (const [n, [text, more]] of [['甲', { key: 'k' }], ['字'.repeat(4001), {}], [' \n', {}]].entries()) await assert.rejects(wake(text, `bad-${n}`, more), { code: 'invalid_input', effects: 'none' });
  assert.deepEqual(await wake('字'.repeat(4000), '3'), { told: true });
  world.archived = () => true;
  assert.deepEqual(await wake('丙', '4'), { told: false });
  world.archived = () => false;
  assert.deepEqual([await wake('丙', '4'), await wake('丙', '5')], [{ told: false }, { told: true }], '归档时答过的，取消归档以后同一个编号还是那一句');
  world.answers = () => 'lost';
  await assert.rejects(wake('丁', '6'), { effects: 'unknown' });
  world.answers = () => 'ok';
  await assert.rejects(wake('丁', '6'), { effects: 'unknown' });
  world.answers = () => 'slow';
  const first = wake('戊', '7', {}, { timeout: 1 });
  await assert.rejects(first, { code: 'gave_up' });
  world.finish();
  await assert.rejects(wake('戊', '7'), { code: 'gave_up' });
});

test('假平台：还没答完又来问，等的是同一次；正忙的排在这一轮后面，几条一轮读完，字前面都有来源', async () => {
  const world = platform({ answers: () => 'slow' });
  const wake = (text, id) => world.call({ kind: 'coda/thread@1', id: 's1' }, 'wake', { text }, { id });
  const twice = [wake('甲', '1'), wake('甲', '1')];
  await soon(() => world.taken.length === 1);
  world.finish();
  assert.deepEqual(await Promise.all(twice), [{ told: true }, { told: true }]);
  await wake('乙', '2');
  await wake('丙', '3');
  assert.deepEqual(world.rounds.map((one) => one.words), [asHeard('甲')]);
  world.end('s1');
  assert.deepEqual(world.rounds.map((one) => one.words), [asHeard('甲'), `${asHeard('乙')}\n\n${asHeard('丙')}`]);
  assert.match(asHeard('甲'), /^插件「Coda Artifacts」：甲$/);
});
