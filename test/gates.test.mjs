// 替身扣住请求的闸（support/gates.mjs）：先到的只认自己那个闸，后挂的不归它管。
import assert from 'node:assert/strict';
import test from 'node:test';
import { gates } from './support/gates.mjs';

/** 等的有结果了没有：'等着'、'放了'、'断了'。 */
const stateOf = (promise) => {
  let state = '等着';
  Promise.resolve(promise).then(() => (state = '放了'), () => (state = '断了'));
  return async () => (await new Promise(setImmediate), state);
};
const ends = () => gates((path, end) => path.endsWith(end));

test('同一个地址先后挂两个闸：各等各的，放哪个只到哪笔', async () => {
  for (const reversed of [false, true]) {
    const held = ends();
    const releases = [];
    const requests = [];
    for (const path of ['1/commit', '2/commit']) {
      releases.push(held.hold('/commit'));
      requests.push(held.arrive(path));
    }
    // 两笔的回答都等第二个闸挂上了才回来。
    const answers = requests.map((one) => stateOf(one.after()));
    const now = async () => [await answers[0](), await answers[1]()];
    assert.deepEqual(await now(), ['等着', '等着']);
    releases[reversed ? 1 : 0]();
    assert.deepEqual(await now(), reversed ? ['等着', '放了'] : ['放了', '等着']);
    releases[reversed ? 0 : 1]();
    assert.deepEqual(await now(), ['放了', '放了']);
  }
});

test('请求在路上才挂的闸，扣得住它的回答；自己的闸放了，不再等后挂的', async () => {
  const held = ends();
  const early = held.arrive('1/commit');
  const first = held.hold('/commit');
  const caught = stateOf(early.after());
  assert.equal(await caught(), '等着');
  const own = held.arrive('2/commit');
  held.hold('/commit');
  first();
  assert.deepEqual([await caught(), await stateOf(own.after())()], ['放了', '放了']);
});

test('扣着时听中止；没给中止信号的照样等到放行', async () => {
  const held = ends();
  const release = held.hold('/commit', { before: true });
  const [stop, gone] = [new AbortController(), AbortSignal.abort()];
  const one = held.arrive('1/commit', stop.signal);
  const [before, plain] = [stateOf(one.before()), stateOf(held.arrive('2/commit').before())];
  assert.equal(await stateOf(held.arrive('3/commit', gone).before())(), '断了');
  assert.deepEqual([await before(), await plain()], ['等着', '等着']);
  stop.abort();
  assert.deepEqual([await before(), await plain()], ['断了', '等着']);
  release();
  assert.equal(await plain(), '放了');
});

test('skip 个照常放过去；open() 全放开，之后的不扣', async () => {
  const held = ends();
  held.hold('/write', { before: true, skip: 1 });
  const states = [1, 2].map(() => stateOf(held.arrive('1/write').before()));
  assert.deepEqual([await states[0](), await states[1]()], ['放了', '等着']);
  held.open();
  assert.deepEqual([await states[1](), await stateOf(held.arrive('1/write').before())()], ['放了', '放了']);
});
