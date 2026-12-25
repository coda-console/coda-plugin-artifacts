// 往网页文件里写一次（view/host/capabilities/page-write.mjs）：对不上就拿新的再问，没回答用原来的编号重发。模块是假的，只认依据和编号，和真的一样。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectPageWrite } from '../plugin/view/host/capabilities/page-write.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { random } from './support/random.mjs';

const PATH = 'text/body';
const unknown = () => Object.assign(new Error('连不上插件模块'), { code: 'unavailable', unknown: true });

/** 假的模块。`net(第几次请求)`：'ok'、'lost'（没到）、'deaf'（做了，回答丢了）。`before(写的内容)` 在模块收到写之前先跑。 */
function world(first, { net = () => 'ok', before = () => {}, giveUpMs = 10_000 } = {}) {
  const w = { text: first, seq: 1, posts: [], done: new Map(), said: [], tries: 0 };
  const hash = () => `h${w.seq}`;
  const receipt = () => ({ epoch: 'e', seq: w.seq, documents: { [PATH]: { text: w.text } }, hashes: { [PATH]: hash() }, version: w.seq });
  const snapshot = () => ({ type: 'snapshot', epoch: 'e', seq: w.seq, version: w.seq, documents: w.text === null ? [] : [{ path: PATH, sha256: hash(), data: { text: w.text } }] });
  w.edit = (text) => { w.text = text; w.seq += 1; };
  const request = async (route, body) => {
    const how = net(w.tries += 1);
    if (how === 'lost') throw unknown();
    if (route.endsWith('/snapshot')) return snapshot();
    before(body);
    const { ifMatch, data } = body.writes[0];
    w.posts.push(body.writeId);
    if (!w.done.has(body.writeId)) {
      if (ifMatch !== hash()) throw Object.assign(new Error('对不上'), { code: 'conflict' });
      if (data.text.includes('太大')) throw Object.assign(new Error('网页最大 8 MB'), { code: 'too_large' });
      w.edit(data.text);
      w.done.set(body.writeId, receipt());
    }
    if (how === 'deaf') throw unknown();
    return w.done.get(body.writeId);
  };
  w.bar = saveState();
  const writer = connectPageWrite({ id: 'f', session: 's', path: PATH, request, report: (event) => { w.said.push(event.type); w.bar.take(event); }, timing: { againMs: 1, giveUpMs } });
  w.stream = () => { const event = snapshot(); w.bar.take({ ...event, saved: true, problem: null }); writer.take(event); };
  w.stream();
  return Object.assign(w, { rewrite: writer.rewrite, take: writer.take });
}

test('写成了；不写、没变就不发请求', async () => {
  const w = world('甲');
  assert.equal(await w.rewrite((now) => `${now}乙`), true);
  assert.equal(w.text, '甲乙');
  assert.deepEqual(w.said, ['write-start', 'write-end']);
  assert.equal(await w.rewrite(() => null), false);
  w.stream();
  assert.equal(await w.rewrite((now) => now), false);
  assert.equal(w.posts.length, 1);
});

test('别处先改了：拿新的再问一遍；这次不写了就不写', async () => {
  let first = true;
  const w = world('甲', { before: () => { if (first) w.edit('甲丙'); first = false; } });
  const asked = [];
  assert.equal(await w.rewrite((now) => (asked.push(now), `${now}乙`)), true);
  assert.deepEqual([asked, w.text], [['甲', '甲丙'], '甲丙乙']);
  first = true;
  w.stream();
  let count = 0;
  assert.equal(await w.rewrite((now) => ((count += 1) === 1 ? `${now}丁` : null)), false);
  assert.equal(w.text, '甲丙', '那边写的一个字没动');
});

test('回答丢了：用同一个编号重发，不写两遍；一直没回答就说不确定；模块不收的说原因；栏上不留下话', async () => {
  const w = world('甲', { net: (n) => (n < 3 ? 'deaf' : 'ok') });
  assert.equal(await w.rewrite((now) => `${now}乙`), true);
  assert.deepEqual([w.text, w.seq, new Set(w.posts).size], ['甲乙', 2, 1]);
  assert.deepEqual(w.said.slice(-2), ['checked', 'write-end']);
  const none = world('甲', { net: () => 'lost', giveUpMs: 40 });
  await assert.rejects(none.rewrite((now) => `${now}乙`), /不确定写进去没有/);
  assert.equal(none.said.at(-1), 'checked');
  assert.equal(none.bar.text(), '已保存');
  const big = world('甲');
  await assert.rejects(big.rewrite(() => '太大'), /最大 8 MB/);
  assert.equal(big.bar.text(), '已保存', '没写就是没写，不说正在重试');
  const gone = world(null);
  await assert.rejects(gone.rewrite((now) => `${now}乙`), /文件不在了/);
});

test('关上以后不再重发', async () => {
  const stop = new AbortController();
  let tries = 0;
  const writer = connectPageWrite({ id: 'f', session: 's', path: PATH, signal: stop.signal, request: async () => { tries += 1; stop.abort(); throw unknown(); }, timing: { againMs: 1, giveUpMs: 1000 } });
  writer.take({ type: 'snapshot', documents: [{ path: PATH, sha256: 'x', data: { text: '甲' } }] });
  await assert.rejects(writer.rewrite(() => '乙'));
  assert.equal(tries, 1);
});

test('随机：别处不停地插进来改、回答时有时无，每次加的一段恰好写进去一遍，别处写的一个不丢', async () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const rng = random(seed);
    const theirs = [];
    const w = world('', {
      net: () => (rng.next() < 0.15 ? 'lost' : rng.next() < 0.15 ? 'deaf' : 'ok'),
      before: () => { if (rng.next() < 0.3) { theirs.push(`<${seed}-${theirs.length}>`); w.edit(w.text + theirs.at(-1)); } },
    });
    const mine = [];
    for (let k = 0; k < 6; k += 1) {
      if (rng.next() < 0.7) w.stream(); // 有时事件流还没跟上
      const piece = `[${k}]`;
      const wrote = await w.rewrite((now) => `${now}${piece}`).catch(() => null);
      if (wrote) mine.push(piece);
      if (wrote === null) assert.ok(w.text.split(piece).length <= 2);
    }
    for (const piece of [...mine, ...theirs]) assert.equal(w.text.split(piece).length, 2, `种子 ${seed}：${piece} 在 ${w.text}`);
  }
});
