// 补交里几个指定先后的场景：修过的不许再回来，docs/module-api.md 第 9 节写着的已知局限照现在的样子固定（改好了会红，连文档一起改）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { desk, sleep, waitFor } from './support/replay-desk.mjs';

const NOTE = (id, text = '新') => ({ id, type: 'text', x: 0, y: 900, text });
const AGENT_NOTE = { op: 'set', path: 'elements/a1', data: { type: 'note', x: 1, y: 2, w: 200, h: 200, text: '助手加的' } };

const scene = (name, run) => test(name, { timeout: 20_000 }, async (t) => {
  const d = await desk();
  t.after(() => d.close());
  await run(d, t);
});
/** 网通了再开的那一页：补交的每个请求多等一会儿。这里考先后，机器忙时 40 毫秒不够，会当成没回答。 */
const later = (d, more) => d.open({ attemptMs: 3000, ...more });
/** 页面走了（网是坏的），之后网通，新开一页补交完。 */
async function reopen(d, page, between) {
  page.die();
  await d.calm();
  await between?.();
  const next = await later(d);
  if (d.client.kept) await d.recovered(next);
  return next;
}
const told = (page) => page.told.map((one) => ({ restored: one.restored, stuck: one.stuck?.steps.map((step) => step.key) ?? [] }));
const order = async (d) => (await d.docs()).get('board/meta').order.join();
const element = async (d, key) => (await d.docs()).get(`elements/${key}`) ?? null;

// 写成了、没等到回答，助手随后改同一处、页面也听到了，人没再碰：旧值不能把助手的盖掉。
const UNTOUCHED = {
  改字: { key: 'e3', act: (page) => page.edit('e3', { text: '人一' }), agent: { op: 'update', path: 'elements/e3', patch: { text: '助手写的' } }, check: (data) => assert.equal(data.text, '助手写的') },
  新建以后助手挪: { key: 'e3x', act: (page) => page.add(NOTE('e3x')), agent: { op: 'update', path: 'elements/e3x', patch: { x: 5000 } }, check: (data) => assert.equal(data.x, 5000) },
  删掉以后助手用同一个编号新建: { key: 'e8', act: (page) => page.remove('e8'), agent: { op: 'set', path: 'elements/e8', data: { type: 'note', x: 1, y: 2, w: 200, h: 200, text: '助手新建的' } }, check: (data) => assert.equal(data.text, '助手新建的') },
};
for (const closing of [true, false]) {
  for (const [what, { key, act, agent, check }] of Object.entries(UNTOUCHED)) {
    scene(`${what}写成了没回答，助手随后改同一处、页面听到了，${closing ? '关掉再打开' : '页面不关、网通了'}：助手的不被盖`, async (d) => {
      // 考的是盖不盖得住助手的，不考时限：不关页面的那一种，网通了还要靠这一页自己交完。
      const page = await later(d, { limitMs: 3000 });
      d.net.blind = true;
      d.net.write = () => 'deaf';
      act(page);
      void page.live.flush();
      await waitFor(() => page.unknowns() === 1, '结果不明');
      d.net.write = () => 'lost';
      await d.agent([agent]);
      await waitFor(() => page.reported.some((event) => event.type === 'change' && event.actor === 'agent'), '页面听到了');
      await sleep(70);
      if (closing) {
        page.unsent.leave();
        const next = await reopen(d, page);
        assert.deepEqual(told(next).flatMap((one) => one.stuck), []);
        assert.equal(d.client.kept?.unsent?.length ?? 0, 0);
      } else {
        d.net.blind = false;
        d.net.write = () => 'ok';
        page.live.retry();
        await waitFor(() => page.live.getSnapshot().pending === 0, '交完');
      }
      check(await element(d, key));
    });
  }
}

scene('同一批重发了七十次、只有中间一次写进去了，人又改回原来的字、另挪一处，页面没了：认得出来，只补后面的', async (d) => {
  const page = await d.open();
  const was = page.get('e3').text;
  d.net.blind = true;
  d.net.hush();
  d.net.write = () => (d.net.log.length === 6 ? 'deaf' : 'lost');
  page.edit('e3', { text: '人一' });
  void page.live.flush();
  for (let i = 1; i <= 70; i += 1) {
    await waitFor(() => page.unknowns() >= i, `第 ${i} 次没等到回答`);
    if (i < 70) page.live.retry();
  }
  // 原样再交用的是同一个编号：重发多少次都一样问得到（每次换一个编号的话，问不过来的那些里写进去的就认不出）。
  assert.equal(new Set(d.net.log.map((one) => one.id)).size, 1);
  page.edit('e3', { text: was, x: 777 });
  await sleep(20);
  page.unsent.leave();
  const next = await reopen(d, page);
  const { text, x } = await element(d, 'e3');
  assert.deepEqual([text, x, told(next).flatMap((one) => one.stuck)], [was, 777, []]);
});

scene('写成了没等到回答，人把它改回去、还没对完账页面就没了：改回去的那一笔补得上', async (d) => {
  const page = await d.open();
  const was = page.get('e3').text;
  d.net.blind = true;
  d.net.hush();
  d.net.write = () => 'deaf';
  page.edit('e3', { text: '人一' });
  void page.live.flush();
  await waitFor(() => page.unknowns() === 1, '结果不明');
  d.net.write = () => 'lost';
  page.edit('e3', { text: was });
  await sleep(20);
  page.unsent.leave();
  const next = await reopen(d, page);
  assert.deepEqual([(await element(d, 'e3')).text, told(next)], [was, [{ restored: 1, stuck: [] }]]);
});

for (const second of [false, true]) {
  scene(`写成了没等到回答，页面只听到比它更早的一处助手改动就关了${second ? '，人在那批后面又改了一笔' : ''}：不误报`, async (d) => {
    const page = await d.open();
    d.net.hush();
    d.net.blind = true;
    await d.agent([{ op: 'update', path: 'elements/e3', patch: { text: '助手早的' } }]);
    d.net.write = () => 'deaf';
    page.edit('e3', { text: '人一' });
    void page.live.flush();
    await waitFor(() => page.unknowns() === 1, '结果不明');
    d.net.write = () => 'lost';
    let delivered = false;
    d.net.pass = (text) => {
      const earlier = text.includes('助手早的') && !text.includes('人一');
      delivered ||= earlier;
      return earlier;
    };
    d.net.unhush();
    d.net.hush();
    await waitFor(() => delivered, '页面听到了更早的那一处');
    await sleep(30);
    if (second) page.edit('e3', { text: '人二' });
    await sleep(20);
    page.unsent.leave();
    const next = await reopen(d, page);
    assert.deepEqual([(await element(d, 'e3')).text, told(next).flatMap((one) => one.stuck)], [second ? '人二' : '人一', []]);
  });
}

// 改之前的样子只记摘要，整张图在一条留底里只占撤销那一步的一份。记两份（改之前的也存整份）就超过客户端那一格，整条被放弃，图补不回来。
scene('删掉一张大图写成了没回答，人撤销、恢复没送到页面就没了：留底里图只占一份，重开补回来一字不差', async (d) => {
  // 客户端那一格 128 KiB：一份装得下，两份装不下。
  const src = `data:image/png;base64,${'A'.repeat(70_000 - 'data:image/png;base64,'.length)}`;
  await d.agent([{ op: 'set', path: 'elements/img', data: { type: 'image', x: 0, y: 1200, w: 200, h: 140, src } }]);
  const before = [await element(d, 'img'), await order(d)];
  const page = await d.open();
  const shown = page.elements();
  d.net.blind = true;
  d.net.hush();
  d.net.write = () => 'deaf';
  page.remove('img');
  void page.live.flush();
  await waitFor(() => page.unknowns() === 1, '结果不明');
  assert.equal(await element(d, 'img'), null, '删除写进去了');
  d.net.write = () => 'lost';
  const copies = () => JSON.stringify(d.client.kept).split(src).length - 1;
  assert.equal(copies(), 0, '撤销以前，底里没有图');
  page.set(shown); // 撤销
  await d.client.until(() => copies() > 0); // 撤销进了留底
  page.unsent.leave();
  const [entry] = d.client.entries();
  assert.deepEqual([entry.lost ?? [], copies()], [[], 1]);
  const next = await reopen(d, page);
  assert.deepEqual([await element(d, 'img'), await order(d), told(next)], [...before, [{ restored: 1, stuck: [] }]]);
});

// ---- 下面几条是已知局限

scene('已知局限：自己新建的一批写成了没等到回答，对账前又调先后：调的那一下说对不上', async (d) => {
  const page = await d.open();
  const before = await order(d);
  d.net.hush();
  d.net.blind = true;
  d.net.write = () => 'deaf';
  page.add(NOTE('n1'));
  void page.live.flush();
  await waitFor(() => page.unknowns() === 1, '结果不明');
  d.net.write = () => 'lost';
  page.toBack('e8');
  page.leave();
  const next = await reopen(d, page);
  assert.deepEqual([await order(d), told(next).flatMap((one) => one.stuck)], [`${before},n1`, ['board/meta']]);
});

for (const [name, fault] of [['', false], ['，补交那一写没等到回答、模块又重启过', true]]) {
  scene(`已知局限：没发出去的调先后，期间助手加了一个元素${name}：说对不上，先后没补上，新画的照补，再打开还说`, async (d) => {
    const page = await d.open();
    const before = await order(d);
    d.net.write = () => 'lost';
    page.add(NOTE('n1', '人的便签'));
    page.toBack('e8');
    page.leave();
    page.die();
    await d.calm();
    await d.agent([AGENT_NOTE]);
    if (fault) d.net.recover = (step) => (step === 'write' ? 'deaf' : 'ok');
    const first = await later(d, fault ? { recoverRetryMs: [] } : {});
    if (fault) await waitFor(() => d.net.log.some((one) => one.recovering && one.how === 'deaf'), '那一写没等到回答');
    else await d.recovered(first);
    await sleep(50);
    first.die();
    d.net.recover = () => 'ok';
    if (fault) await d.restart();
    const second = await later(d);
    await d.recovered(second);
    assert.deepEqual([await order(d), (await element(d, 'n1'))?.text, told(second).flatMap((one) => one.stuck)], [`${before},a1,n1`, '人的便签', ['board/meta']]);
  });
}

scene('已知局限：同上，补交那一写没等到回答、页面自己重试：先后照样说对不上，不当成写过', async (d) => {
  const page = await d.open();
  d.net.write = () => 'lost';
  page.add(NOTE('n1', '人的便签'));
  page.toBack('e8');
  page.leave();
  page.die();
  await d.calm();
  await d.agent([AGENT_NOTE]);
  let first = true;
  d.net.recover = (step) => {
    if (step !== 'write' || !first) return 'ok';
    first = false;
    return 'deaf';
  };
  const next = await later(d);
  await d.recovered(next);
  assert.deepEqual([(await element(d, 'n1'))?.text, told(next).flatMap((one) => one.stuck)], ['人的便签', ['board/meta']]);
});

scene('已知局限：只画了一个分区（排在原有元素中间）、没发出去，期间助手加了一个元素：分区照补，先后说对不上，再打开还说', async (d) => {
  const page = await d.open();
  d.net.write = () => 'lost';
  const elements = page.elements();
  const at = elements.findIndex((one) => one.id === 'e3');
  page.set([...elements.slice(0, at), { id: 's1', type: 'container', x: 0, y: 1200, w: 400, h: 300, color: 'white', text: '新分区' }, ...elements.slice(at)]);
  page.leave();
  page.die();
  await d.calm();
  await d.agent([AGENT_NOTE]);
  for (let round = 1; round < 3; round += 1) {
    const next = await later(d);
    await d.recovered(next);
    assert.deepEqual([(await element(d, 's1'))?.text, told(next).flatMap((one) => one.stuck)], ['新分区', ['board/meta']], `第 ${round} 次`);
    next.die();
    await sleep(20);
  }
});

scene('已知局限：删掉一个方框，连着的箭头也跟着没了；助手在这期间改过箭头标签，会说箭头那处没存上', async (d) => {
  const page = await d.open();
  d.net.write = () => 'lost';
  page.remove('e3', 'e6');
  page.leave();
  const next = await reopen(d, page, () => d.agent([{ op: 'update', path: 'elements/e6', patch: { label: '助手写的' } }]));
  assert.deepEqual([await element(d, 'e3'), await element(d, 'e6'), told(next).flatMap((one) => one.stuck)], [null, null, ['elements/e6']]);
});

for (const [what, patch, rows, stuck] of [
  ['涂色：行删掉，涂色跟着没了，不另说', { fills: { r2: { c1: 'green' } } }, ['r1', 'r3', 'r4'], []],
  ['改字：说对不上，行留着', { rows: { r2: { c1: '助手字' } } }, ['r1', 'r2', 'r3', 'r4'], ['elements/e10']],
]) {
  scene(`删掉表格的一行，期间助手给那一行${what}`, async (d) => {
    const page = await d.open();
    d.net.write = () => 'lost';
    const { r2, ...left } = page.get('e10').rows;
    page.edit('e10', { rows: left });
    page.leave();
    const next = await reopen(d, page, () => d.agent([{ op: 'update', path: 'elements/e10', patch }]));
    const table = await element(d, 'e10');
    assert.deepEqual([Object.keys(table.rows).sort(), table.fills?.r2 ?? null, told(next).flatMap((one) => one.stuck)], [rows, null, stuck]);
  });
}
