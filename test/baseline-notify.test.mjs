// 交给会话的全文基线：批注（聊天里那条，加会话拿编号读到的附注，经 /comments/send）和提问（askText，经 /ask）各种写法的完整文字，整体比对
// （基线在 test/fixtures/baseline/notify.json，文字按行存）。覆盖：锚点的三种写法（元素、整块白板、白板上的一处位置）、元素描述（有文字、表格表头、已删除）、
// 超过 10 个元素、标签和详情的截断、人说的几句、一句特别长时截到哪、提问的标题、上下文、截断。
import assert from 'node:assert/strict';
import test from 'node:test';
import { WAKE_LIMIT } from '../plugin/lib/plugin-note.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { baseline } from './support/golden.mjs';
import { learned } from './support/items.mjs';

const golden = baseline('notify');

// 最近交出的一条：{ session, chars, lines }，`chars` 是聊天里那条的字数，`lines` 后面接着它拿编号读到的附注。
const told = async (env) => {
  const last = env.mock.told.at(-1);
  assert.ok(last.text.length <= WAKE_LIMIT, `不超过 ${WAKE_LIMIT} 字：${last.text.length}`);
  return { session: last.session, chars: last.text.length, lines: (await learned(env, last)).split('\n') };
};
const create = async (env, input) => (await env.svc('POST', `/files/${env.id}/comments/create`, input)).body.thread;
const send = (env, thread, to) => env.svc('POST', `/files/${env.id}/comments/send`, { thread, session: 's1', ...(to ? { to } : {}) });
const ask = (env, request, to) => env.svc('POST', `/files/${env.id}/ask`, { session: 's1', ...(to ? { to } : {}), request });

test('批注知会：锚点是元素（形状、表格、已删除的元素）、整块白板、白板上的一处位置；详情和标签的截断；超过 10 个元素', async (t) => {
  const env = await baselineEnv(t);
  const one = await create(env, { anchor: '#wb-e3', label: 'Shape "e3"', detail: '数据库形状', location: { x: 40, y: 170, ids: ['e3'] }, text: '这个改成红色' });
  await send(env, one.id);
  await golden.check('delivery.element', await told(env), { ...env.exact, [one.id]: '<THREAD>' });

  const several = await create(env, { anchor: '#wb-several', label: 'Several', location: { ids: ['e10', 'e1', 'e12', 'e6', 'gone', 'e2'] }, text: '表格、文字、图片、箭头、已删除的元素、分区' });
  await send(env, several.id, 's2');
  await golden.check('delivery.elements.mixed', await told(env), { ...env.exact, [several.id]: '<THREAD>' });

  const ids = Array.from({ length: 12 }, (_, n) => `e${n + 1}`);
  const many = await create(env, { anchor: '#wb-many', label: '选了很多', location: { ids }, text: '这些都对齐' });
  await send(env, many.id);
  await golden.check('delivery.elements.many', await told(env), { ...env.exact, [many.id]: '<THREAD>' });

  const board = await create(env, { anchor: '', label: 'Whole board', text: '整块白板的布局再松一点' });
  await send(env, board.id);
  await golden.check('delivery.board', await told(env), { ...env.exact, [board.id]: '<THREAD>' });

  const place = await create(env, { anchor: '#wb-board', label: 'Board position', location: { x: 500, y: 600 }, text: '这里空着，放个说明' });
  await send(env, place.id);
  await golden.check('delivery.place', await told(env), { ...env.exact, [place.id]: '<THREAD>' });

  const long = await create(env, { anchor: '#wb-e3', label: `标签${'很长'.repeat(60)}`, detail: `详情${'很长的详情'.repeat(120)}`, location: { ids: [`e3${'x'.repeat(60)}`] }, text: '标签、详情、元素编号都很长' });
  await send(env, long.id);
  await golden.check('delivery.longLabels', await told(env), { ...env.exact, [long.id]: '<THREAD>' });
});

test('批注知会：批注原文——人和 agent 轮流说话、回复指定的名字、换行；加起来超过 4000 字时截短，写明读全文', async (t) => {
  const env = await baselineEnv(t);
  const thread = await create(env, { anchor: '', label: 'Whole board', text: '第一条\n分了两行', to: ['Agent'] });
  const exact = { ...env.exact, [thread.id]: '<THREAD>' };
  await env.svc('POST', `/files/${env.id}/comments/reply`, { thread: thread.id, text: '第二条，人说的', to: ['Agent', '别人'] });
  await env.comments.agentReply(env.id, thread.id, 'agent 回的一条');
  await env.svc('POST', `/files/${env.id}/comments/reply`, { thread: thread.id, text: '第四条，人又说' });
  await send(env, thread.id);
  await golden.check('delivery.messages', await told(env), exact);

  const long = await create(env, { anchor: '', label: 'Whole board', text: `开头${'字'.repeat(1300)}` });
  for (const n of [2, 3, 4]) await env.svc('POST', `/files/${env.id}/comments/reply`, { thread: long.id, text: `第 ${n} 条${'字'.repeat(1300)}` });
  await send(env, long.id);
  const cut = await told(env);
  assert.ok(cut.lines.some((line) => line.includes('…（后面还有，读这一条看全文）')));
  await golden.check('delivery.truncated', cut, { ...env.exact, [long.id]: '<THREAD>' });
});

test('提问知会：只有文字、带标题、带上下文、较长上下文完整保留、文字很长被截；发给别的会话', async (t) => {
  const env = await baselineEnv(t);
  await ask(env, { text: '把三个形状排整齐' });
  await golden.check('ask.plain', await told(env), env.exact);
  await ask(env, { title: '整理布局', text: '把三个形状排整齐\n再加个标题', context: { ids: ['e3', 'e4', 'e5'], selection: '三个形状' } }, 's2');
  await golden.check('ask.titleContext', await told(env), env.exact);
  await ask(env, { title: `标题${'很长'.repeat(60)}`, text: '看看这个', context: { selection: '很长的上下文'.repeat(200) } });
  await golden.check('ask.longContext', await told(env), env.exact);
  await ask(env, { text: `很长的请求${'字'.repeat(6000)}`, context: { ids: ['e3'] } });
  const cut = await told(env);
  assert.ok(cut.lines.some((line) => line.includes('（已截断）')));
  await golden.check('ask.longText', cut, env.exact);
  await ask(env, { text: `请求${'字'.repeat(3500)}`, context: { selection: '上下文'.repeat(300) } });
  await golden.check('ask.longBoth', await told(env), env.exact);
  assert.equal(env.mock.told.length, 5);
});
