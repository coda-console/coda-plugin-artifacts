// 「另一个会话里还有…　接过来」那一行（plugin/view/host/carry.mjs）：说什么、什么时候能点、没接上怎么说。
import assert from 'node:assert/strict';
import test from 'node:test';
import { carryText, createCarry } from '../plugin/view/host/carry.mjs';

const answer = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
/** `reply(方法)` 回答模块说什么。 */
function desk(t, reply) {
  const asked = [];
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const method = init.method ?? 'GET';
    asked.push(method);
    if (method === 'POST') sent.push(JSON.parse(init.body));
    return reply(method, asked.length);
  });
  const rows = [];
  const carry = createCarry({ id: 'f1', signal: new AbortController().signal, changed: () => rows.push(carry.row()) });
  return { carry, rows, asked, sent };
}

test('有几条说几条，没有的不说', () => {
  assert.equal(carryText({ threads: 3, versions: 12 }), '另一个会话里还有 3 条批注、12 个版本');
  assert.equal(carryText({ threads: 0, versions: 1 }), '另一个会话里还有 1 个版本');
  assert.equal(carryText({ threads: 2, versions: 0 }), '另一个会话里还有 2 条批注');
});

test('没有可接的不画；有就能点，点着的时候再点没用，接上了那一行就没了', async (t) => {
  let found = null;
  const { carry, rows, asked } = desk(t, (method) => (method === 'POST' ? answer({}) : answer({ found })));
  await carry.ask();
  assert.equal(carry.row(), undefined);
  found = { threads: 1, versions: 2 };
  await carry.ask();
  assert.equal(carry.row().text, '另一个会话里还有 1 条批注、2 个版本');
  const { go } = carry.row();
  await Promise.all([go(), go(), carry.ask()]);
  assert.deepEqual(asked, ['GET', 'GET', 'POST']);
  assert.equal(rows.at(-2).busy, true);
  assert.equal(carry.row(), undefined);
});

test('没接上：原地说原因；还有得接就还能点，没有了只剩那句话，下次点开名字就收掉', async (t) => {
  let found = { threads: 1, versions: 2 };
  const { carry } = desk(t, (method) => {
    if (method === 'GET') return answer({ found });
    found = null;
    return answer({ error: { code: 'conflict', message: '那边或这里刚有变化，接不上了' } }, 409);
  });
  await carry.ask();
  await carry.row().go();
  assert.deepEqual(carry.row(), { text: '那边或这里刚有变化，接不上了' });
  await carry.ask();
  assert.equal(carry.row(), undefined);
});

test('点的是这一行说的那一份；这当口换成了另一份：不说原因，直接说现在的，再点接的是它', async (t) => {
  let found = { from: 'a', threads: 1, versions: 2 };
  const { carry, sent } = desk(t, (method) => {
    if (method === 'GET') return answer({ found });
    if (sent.length > 1) return answer({});
    found = { from: 'b', threads: 5, versions: 0 };
    return answer({ error: { code: 'conflict', message: '那边或这里刚有变化，接不上了' } }, 409);
  });
  await carry.ask();
  const { go } = carry.row();
  await go();
  assert.equal(carry.row().text, '另一个会话里还有 5 条批注');
  await carry.row().go();
  assert.deepEqual(sent, [{ from: 'a' }, { from: 'b' }]);
  assert.equal(carry.row(), undefined);
  await go(); // 旧的那颗再点没用
  assert.equal(sent.length, 2);
});

test('没听到准话：照现在还有没有说', async (t) => {
  let left = { threads: 1, versions: 0 };
  const { carry } = desk(t, (method) => {
    if (method === 'POST') throw new TypeError('断了');
    return answer({ found: left });
  });
  await carry.ask();
  await carry.row().go();
  assert.equal(carry.row().text, '没接上，再点一次');
  assert.equal(typeof carry.row().go, 'function');
  left = null; // 其实接上了，回答丢在路上
  await carry.row().go();
  assert.equal(carry.row(), undefined);
});
