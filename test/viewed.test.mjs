// 「上次看过的」（view/host/viewed.mjs）什么时候问、什么时候停，不往客户端那一格里存；以及一份文件一个标签的页「助手指着哪几份」怎么配上名字（opened.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOpened } from '../plugin/view/host/opened.mjs';
import { createViewed } from '../plugin/view/host/viewed.mjs';
import { hide } from './support/hide.mjs';

const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((done) => setImmediate(done)); };
const FILES = { a: { id: 'a', path: 'docs/周报.md', title: '第 30 周' }, b: { id: 'b', path: '计划.md' }, c: { id: 'c', path: '名单.xlsx' } };

/** 没带文件的首页。`seen` 是模块记得的，近的在前；`open` 是现在有页开着的，`doubt` 是这会儿说不清开不开得到的。钟自己走：`pass(ms)`。 */
function home({ seen = ['a', 'b'], open = new Set(), doubt = new Set(), fail = null } = {}) {
  const asked = [], drawn = [], marks = new Set();
  let at = 0, timer = null;
  const { shown, turns, says } = hide();
  const world = { seen, open, doubt, fail };
  const stop = new AbortController();
  createViewed({
    session: 's1', on: 'ios', shown, now: () => at,
    touched: { onMark: (run) => (marks.add(run), () => marks.delete(run)) },
    timers: { setTimeout: (run, ms) => { assert.equal(timer, null, '同时只排一次'); return (timer = { run, at: at + ms }); }, clearTimeout: (one) => { if (one && one === timer) timer = null; } },
    ask: async (path, body, { limit }) => {
      asked.push([path, body]);
      assert.ok(limit > 0, '一次没有回答，不能从此不问了');
      if (world.fail) throw world.fail;
      const ids = (body.ids ?? world.seen).filter((id) => world.seen.includes(id));
      return { at: 100 + at, ids, files: ids.filter((id) => !world.open.has(id) && !world.doubt.has(id)).map((id) => FILES[id]) };
    },
  }).watch((rows) => drawn.push(rows), stop.signal);
  return {
    world, asked, stop, marks, says, resting: () => timer === null,
    rows: () => drawn.at(-1)?.map((one) => one.name),
    show: async () => { turns('hidden'); turns('visible'); await settle(); },
    /** 人碰了一下。 */
    touch: async () => { for (const run of [...marks]) run(true); await settle(); },
    async pass(ms) {
      for (const until = at + ms; ;) {
        if (!timer || timer.at > until) { at = until; return; }
        const due = timer;
        at = due.at;
        timer = null;
        due.run();
        await settle();
      }
    },
  };
}

test('载入时问一声；以后带着头一回的时刻和剩下的几份再问，开一份少一颗，都了结了就不再问；名字照格式叫，不认识的不列', async () => {
  const one = home({ seen: ['a', 'b', 'c'] });
  await settle();
  assert.deepEqual([one.asked, one.rows()], [[['boards/viewed', { session: 's1', on: 'ios' }]], ['第 30 周', '计划']]);
  await one.pass(1000);
  one.world.seen = ['b', 'c']; // 又看过一份
  await one.show();
  assert.deepEqual([one.asked.at(-1)[1], one.rows()], [{ session: 's1', on: 'ios', since: 100, ids: ['a', 'b', 'c'] }, ['计划']]);
  one.world.seen = ['a', 'b', 'c'];
  await one.show();
  assert.deepEqual([one.asked.at(-1)[1], one.rows()], [{ session: 's1', on: 'ios', since: 100, ids: ['b', 'c'] }, ['计划']], '了结了的不再冒出来');
  one.says(false);
  await one.show();
  assert.equal(one.asked.length, 3, '藏着不问');
  one.world.seen = [];
  one.says(true);
  await settle();
  assert.deepEqual([one.rows(), one.asked.length], [[], 4]);
  await one.show();
  await one.touch();
  await one.pass(600_000);
  assert.deepEqual([one.asked.length, one.resting()], [4, true], '都了结了');
});

test('一直停在首页：从聊天里又点开了一份，没有谁来说一声，过一会儿这一颗自己没了；刚退出时模块还当开着的、说不清的，过一会儿自己列出来', async () => {
  const one = home({ open: new Set(['a']), doubt: new Set(['b']) });
  await settle();
  assert.deepEqual(one.rows(), []);
  one.world.open.clear();
  await one.pass(12_000);
  assert.deepEqual(one.rows(), ['第 30 周']);
  one.world.doubt.clear();
  await one.pass(12_000);
  assert.deepEqual(one.rows(), ['第 30 周', '计划']);
  one.world.seen = ['b'];
  await one.pass(12_000);
  assert.deepEqual([one.rows(), one.asked.length], [['计划'], 4]);
});

test('人久没碰就停：剩下的一直空不了也不会问个没完；再碰一下当场问、接着问；刚问过的不为碰一下多问', async () => {
  const one = home();
  await settle();
  await one.pass(3_600_000);
  assert.deepEqual([one.asked.length, one.resting()], [6, true], '载入时一次，一分钟里五次');
  one.world.seen = ['b'];
  await one.touch();
  assert.deepEqual([one.asked.length, one.rows()], [7, ['计划']]);
  await one.pass(3000);
  await one.touch();
  assert.equal(one.asked.length, 7);
  await one.pass(3_600_000);
  assert.deepEqual([one.asked.length, one.resting()], [12, true]);
  // 上回问完已经停了、不到 12 秒又碰了一下：接着排。
  await one.show();
  await one.pass(3000);
  await one.touch();
  assert.deepEqual([one.asked.length, one.resting()], [13, false]);
});

test('问不到就先没有这一行，照样隔一会儿再问；模块没有这条路由的不再问；停了以后晚到的不画，也不留着听', async () => {
  const one = home({ fail: new Error('连不上') });
  await settle();
  assert.equal(one.rows(), undefined);
  one.world.fail = null;
  await one.pass(12_000);
  assert.deepEqual([one.asked.at(-1)[1].since, one.rows()], [undefined, ['第 30 周', '计划']]);
  one.world.fail = new Error('连不上');
  await one.pass(12_000);
  assert.deepEqual(one.rows(), ['第 30 周', '计划'], '已经列着的留着');
  const old = home({ fail: Object.assign(new Error('没有这个地址'), { code: 'not_found' }) });
  await settle();
  await old.show();
  await old.touch();
  await old.pass(600_000);
  assert.equal(old.asked.length, 1);
  const late = home();
  late.stop.abort();
  await settle();
  assert.deepEqual([late.rows(), late.marks.size, late.resting()], [undefined, 0, true]);
});

/** 一份文件一个标签的页。 */
function tabs(recent) {
  const asked = [];
  const screen = { files: () => [], onChange() {}, catchUp() {} };
  const opened = createOpened({ screen, alone: { on: 'ios', touched: { at: () => 7 } }, page: undefined, timers: { setTimeout: () => 0, clearTimeout() {} }, ask: async (path, body, how) => (asked.push([path, body, how]), recent(path, body)) });
  let told = 0;
  opened.onChange(() => (told += 1));
  return { opened, asked, told: () => told };
}

test('指着的几份：名字问到了才列，照名字打不开的不列，会话里现在叫什么就叫什么；只是话变了不再问；没有名单也没有点', async () => {
  const { opened, asked, told } = tabs((_, { opened: ids }) => ({ opened: ids.filter((id) => id !== 'c').map((id) => FILES[id]), unsure: [] }));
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
  assert.equal(asked.length, 1);
});

test('指着的几份：说不清的、整次没问成的照文件名列着，下回收到同一份再问，问清了才算数；再问的时候不闪；问着的时候不重复问', async () => {
  let answer = { opened: [FILES.a], unsure: ['b'] };
  const { opened, asked, told } = tabs(async () => { if (answer instanceof Error) throw answer; return answer; });
  const rows = [{ id: 'a', path: 'docs/周报.md', say: '一' }, { id: 'b', path: '计划.md', say: '二' }, { id: 'c', path: '没了.md', say: '三' }];
  const names = () => opened.pointed('s1').map((one) => one.name);
  opened.lit('s1', undefined, rows);
  await settle();
  assert.deepEqual([names(), told()], [['第 30 周', '计划'], 1]);
  answer = new Error('连不上');
  opened.lit('s1', undefined, rows);
  opened.lit('s1', undefined, rows);
  assert.deepEqual(names(), ['第 30 周', '计划'], '再问的时候照旧列着');
  await settle();
  assert.deepEqual([names(), told(), asked.length, asked.at(-1)[1].opened, asked.at(-1)[2].limit > 0], [['第 30 周', '计划'], 1, 2, ['b'], true], '只问没问清的');
  answer = { opened: [{ ...FILES.b, title: '年度计划' }], unsure: [] };
  opened.lit('s1', undefined, rows);
  await settle();
  assert.deepEqual([names(), told()], [['第 30 周', '年度计划'], 2]);
  opened.lit('s1', undefined, rows);
  await settle();
  assert.equal(asked.length, 3, '都问清了，不再问');
  // 只是话变了：名字早知道的照旧列着，确认没有的再问一声。
  answer = { opened: [], unsure: [] };
  opened.lit('s1', undefined, rows.map((one) => ({ ...one, say: '换了' })));
  assert.deepEqual(names(), ['第 30 周', '年度计划']);
  await settle();
  assert.deepEqual([asked.at(-1)[1].opened, told()], [['c'], 3]);
});

test('指着的几份：模块是旧版，没说的分不出是没有还是说不清，先不列，下回再问', async () => {
  let answer = { opened: [] };
  const { opened } = tabs(async () => answer);
  const rows = [{ id: 'b', path: '计划.md', say: '看这里' }];
  opened.lit('s1', undefined, rows);
  await settle();
  assert.deepEqual(opened.pointed('s1'), []);
  answer = { opened: [FILES.b] };
  opened.lit('s1', undefined, rows);
  await settle();
  assert.equal(opened.pointed('s1').length, 1);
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

test('停在首页的单份页：问的时候说自己是这种，不带名单；走的那一声也带人最后碰它的时刻', async () => {
  const { opened, asked } = tabs((path) => (path === 'files/home' ? { pointed: [{ id: 'b', path: '计划.md', say: '二' }] } : { opened: [FILES.b] }));
  const stop = new AbortController();
  opened.watch('s1', stop.signal);
  await settle();
  const { alone, on, touched, files } = asked.find(([path]) => path === 'files/home')[1];
  assert.deepEqual([alone, on, touched, files, opened.pointed('s1').length], [true, 'ios', 7, [], 1]);
  stop.abort();
  const last = asked.at(-1)[1];
  assert.deepEqual([last.gone, last.touched], [true, 7]);
});

test('图片在「上次看过的」和助手指着的那几行里带扩展名，模块还没给标题也一样', async () => {
  FILES.p = { id: 'p', path: '照片/风景.jpg' };
  const page = home({ seen: ['p'] });
  await settle();
  assert.deepEqual(page.rows(), ['风景.jpg']);
  page.stop.abort();
  delete FILES.p;
  const opened = createOpened({ screen: { files: () => [], onChange: () => () => {}, catchUp() {} }, alone: { on: 'ios' }, ask: async () => ({ opened: [{ id: 'p', path: '照片/风景.jpg' }] }) });
  opened.lit('s1', [], [{ id: 'p', path: '照片/风景.jpg', say: '看这里' }]);
  await settle();
  assert.deepEqual(opened.pointed('s1').map((row) => row.name), ['风景.jpg']);
});
