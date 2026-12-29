// 「上次看过的」（view/host/viewed.mjs）和它在客户端那一格里的记号（unsent.mjs 的 seen），以及一份文件一个标签的页「助手指着哪几份」怎么配上名字（opened.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOpened } from '../plugin/view/host/opened.mjs';
import { createViewed } from '../plugin/view/host/viewed.mjs';
import { slot } from './support/kept.mjs';

const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((done) => setImmediate(done)); };
const FILES = { a: { id: 'a', path: 'docs/周报.md', title: '第 30 周' }, b: { id: 'b', path: '计划.md' }, c: { id: 'c', path: '名单.xlsx' } };

/** 没带文件的首页一次。`client` 是那一格，`open` 是现在有页开着的，`seen` 是模块记得的，近的在前。 */
function home(client, { seen = ['a', 'b'], open = new Set(), fail = null, session = 's1' } = {}) {
  const asked = [], drawn = [], waiting = [];
  const events = {};
  const page = { visibilityState: 'visible', addEventListener: (type, run) => { events[type] = run; } };
  const world = { seen, open, fail };
  const { unsent } = client.page();
  const stop = new AbortController();
  createViewed({
    session, on: 'ios', cell: unsent.seen, page, coda: undefined,
    timers: { setTimeout: (run, ms) => (waiting.push({ run, ms }), waiting.length), clearTimeout: (n) => { if (n) waiting[n - 1] = null; } },
    ask: async (path, body) => {
      asked.push([path, body]);
      if (world.fail) throw world.fail;
      const ids = body.ids ?? world.seen;
      return { at: body.since ?? 100, ids, files: ids.filter((id) => !world.open.has(id)).map((id) => FILES[id]) };
    },
  }).watch((rows) => drawn.push(rows), stop.signal);
  return {
    world, asked, stop, waiting: () => waiting.filter(Boolean),
    rows: () => drawn.at(-1)?.map((one) => one.name),
    show: async () => { events.visibilitychange(); await settle(); },
    page,
    tick: async () => { const [one] = waiting.filter(Boolean); waiting.fill(null); one.run(); await settle(); },
  };
}

test('启动以后头一次进来问一声、记下；以后照记号问，开一份少一颗，都开了就没了；名字照格式叫，不认识的不列', async () => {
  const client = slot();
  const one = home(client, { seen: ['a', 'b', 'c'] });
  await settle();
  assert.deepEqual([one.asked, one.rows()], [[['boards/viewed', { session: 's1', on: 'ios' }]], ['第 30 周', '计划']]);
  one.world.open.add('a');
  await one.show();
  assert.deepEqual([one.asked.at(-1)[1], one.rows()], [{ session: 's1', on: 'ios', since: 100, ids: ['a', 'b', 'c'] }, ['计划']]);
  one.page.visibilityState = 'hidden';
  await one.show();
  assert.equal(one.asked.length, 2, '藏着不问');
  one.stop.abort();

  // 同一次启动里这一页重来：照记号，后来看过的不冒出来。
  const again = home(client, { seen: ['x', 'a', 'b'], open: new Set(['a', 'b', 'c']) });
  await settle();
  assert.deepEqual([again.asked[0][1].since, again.rows()], [100, []]);
});

test('刚退出又进来，模块还当那几页开着：过一会儿再问一次，只再问一次；一开始就什么都没有的，以后不再问', async () => {
  const one = home(slot(), { open: new Set(['a', 'b']) });
  await settle();
  assert.deepEqual([one.rows(), one.waiting().length], [[], 1]);
  one.world.open.clear();
  await one.tick();
  assert.deepEqual([one.rows(), one.waiting().length], [['第 30 周', '计划'], 0]);

  const client = slot();
  const none = home(client, { seen: [] });
  await settle();
  await none.show();
  assert.deepEqual([none.asked.length, none.rows(), none.waiting().length], [1, [], 0]);
});

test('问不到就没有这一行，记号也不落下，露出来再问；停了以后晚到的不画', async () => {
  const client = slot();
  const one = home(client, { fail: new Error('连不上') });
  await settle();
  assert.equal(one.rows(), undefined);
  one.world.fail = null;
  await one.show();
  assert.deepEqual([one.asked.at(-1)[1].since, one.rows()], [undefined, ['第 30 周', '计划']]);
  const late = home(slot());
  late.stop.abort();
  await settle();
  assert.equal(late.rows(), undefined);
});

test('记号按会话认，另一个会话后来的盖掉先前的；和没交上的字存在一格里，字清掉了记号还在', () => {
  const client = slot();
  const one = client.page();
  one.unsent.seen.write('s1', { at: 5, ids: ['a'] });
  one.now?.();
  const next = client.page();
  assert.deepEqual([next.unsent.seen.read('s1'), next.unsent.seen.read('s2')], [{ at: 5, ids: ['a'] }, null]);
  next.unsent.seen.write('s2', { at: 6, ids: [] });
  assert.deepEqual([client.page().unsent.seen.read('s1'), client.page().unsent.seen.read('s2')], [null, { at: 6, ids: [] }]);
});

/** 一份文件一个标签的页。 */
function tabs(recent) {
  const asked = [];
  const screen = { files: () => [], onChange() {}, catchUp() {} };
  const opened = createOpened({ screen, alone: { on: 'ios', touched: { ago: () => 7 } }, page: undefined, timers: { setTimeout: () => 0, clearTimeout() {} }, ask: async (path, body) => (asked.push([path, body]), recent(path, body)) });
  let told = 0;
  opened.onChange(() => (told += 1));
  return { opened, asked, told: () => told };
}

test('指着的几份：名字问到了才列，照名字打不开的不列，会话里现在叫什么就叫什么；只是话变了不再问；没有名单也没有点', async () => {
  const { opened, asked, told } = tabs((_, { opened: ids }) => ({ opened: ids.filter((id) => id !== 'c').map((id) => FILES[id]) }));
  const rows = [{ id: 'c', path: '没了.md', say: '看看' }, { id: 'a', path: '旧名字.md', say: '数字对不上' }];
  opened.lit('s1', undefined, rows);
  assert.deepEqual(opened.pointed('s1'), [], '名字还没问到');
  await settle();
  assert.deepEqual([opened.pointed('s1'), opened.pointed('s2'), told()], [[{ id: 'a', path: 'docs/周报.md', say: '数字对不上', name: '第 30 周' }], [], 1]);
  opened.lit('s1', undefined, rows);
  await settle();
  assert.equal(told(), 1, '没变不惊动');
  opened.lit('s1', undefined, []);
  await settle();
  assert.deepEqual([opened.pointed('s1'), told(), opened.dotted('s1', 'a'), opened.rows('s1')], [[], 2, false, []]);
  assert.equal(asked.filter(([, body]) => body.opened.length > 0).length, 1);
});

test('指着的几份：先问的后答，不盖掉后来的；问不到名字照文件名列', async () => {
  const gates = [];
  const slow = tabs(() => new Promise((done) => gates.push(done)));
  slow.opened.lit('s1', undefined, [{ id: 'a', path: 'docs/周报.md', say: '一' }]);
  slow.opened.lit('s1', undefined, [{ id: 'b', path: '计划.md', say: '二' }]);
  gates[1]({ opened: [FILES.b] });
  await settle();
  gates[0]({ opened: [FILES.a] });
  await settle();
  assert.deepEqual(slow.opened.pointed('s1').map((one) => one.say), ['二']);
  const lost = tabs(async () => { throw new Error('连不上'); });
  lost.opened.lit('s1', undefined, [{ id: 'b', path: '计划.md', say: '二' }]);
  await settle();
  assert.deepEqual(lost.opened.pointed('s1').map((one) => [one.name, one.say]), [['计划', '二']]);
});

test('停在首页的单份页：问的时候说自己是这种，不带名单', async () => {
  const { opened, asked } = tabs((path) => (path === 'files/home' ? { pointed: [{ id: 'b', path: '计划.md', say: '二' }] } : { opened: [FILES.b] }));
  opened.watch('s1', new AbortController().signal);
  await settle();
  const { alone, on, touched, files } = asked.find(([path]) => path === 'files/home')[1];
  assert.deepEqual([alone, on, touched, files, opened.pointed('s1').length], [true, 'ios', 7, [], 1]);
});
