// 一份文件一个标签的页（plugin/lib/focus.mjs 的 alone）：藏在后台的标签事件流还连着，不能当成在人眼前；
// 助手指着的那份，这个会话开过就亮点，关掉了的、模块重启过的也亮；「上次看过的」列哪几份。先后随机跑，和笨办法比。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createFocus, focusFor } from '../plugin/lib/focus.mjs';
import { KEEP_MS, viewsOf } from '../plugin/lib/screens.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { failStat } from './support/faults.mjs';
import { clocked, spot } from './support/focus-clock.mjs';
import { setup, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const DAY = 24 * 3600_000;
const record = (real, session, ids, more = { alone: true }) => real.focus.viewed(session, ids.map((id, n) => ({ page: `p${n}`, ...more, files: [{ id, path: `${id}.md`, checkout: '/w', at: real.now() - n }], current: id, at: real.now() - n })));
const lone = (id) => [spot(id)];

/** 手机上的页，每一报都带着人最后碰它的时刻：手机自己的钟，重报不变，关掉的那一报也带。 */
const stamp = (real, one) => (one.on === 'ios' ? { touched: one.touched } : {});
/** 停在首页的手机页来问一次：`write` 只写好，不送。 */
const list = (real, { session = 's1', key = 'h', touched = real.phone() } = {}) => {
  const one = { key, on: 'ios', touched, write: (more = {}) => ({ view: key, session, alone: true, on: 'ios', files: [], ...stamp(real, one), ...more }), ask: (more) => real.focus.home(one.write(more)) };
  return one;
};
/** 一个标签：连上、报、藏、露、画出来、关。`write` 交回那一刻写好的一报，`send` 送到，`say` 写好就送。 */
function tab(real, id, { session = 's1', key = `${session}-${id}`, on = 'mac', touched = real.phone() } = {}) {
  let n = 0;
  let leave = real.focus.connect(id, key);
  const one = {
    id, session, key, on, visible: true, got: null, touched,
    write(more = {}) {
      const saw = one.got ? { saw: one.got } : {};
      const report = more.gone ? {} : { session, alone: true, on, visible: one.visible };
      return { view: key, n: (n += 1), ...report, ...stamp(real, one), ...saw, ...more };
    },
    send: (body) => real.focus.report(id, body),
    say(more) {
      one.send(one.write(more));
      return one;
    },
    show(visible) {
      one.visible = visible;
      return one.say();
    },
    /** 人碰了这一页：点过来、按下、敲键。 */
    touch() {
      one.touched = real.phone();
      return one.say();
    },
    /** 露着时画出来了：以后每报一次都带着它，藏起来以后也是（页面就是这么报的）。 */
    draw() {
      const { point } = real.focus.current(id, session, key);
      if (point && one.visible) one.got = point.id;
      return one.say();
    },
    dots: () => real.focus.current(id, session, key).pointed.map((row) => row.id),
    look: () => real.focus.current(id, session, key),
    drop: () => leave(),
    back: () => { leave = real.focus.connect(id, key); },
  };
  return one.say();
}
const point = (real, id, more = {}) => real.focus.point(id, { session: 's1', say: null, spots: lone('x'), ...more });

test('藏在后台的标签连着也不算在眼前：指它回没在眼前、眼前的页亮点；圈一片在改的也是；说人在眼前的只说露着的', () => {
  const real = clocked();
  record(real, 's1', ['f', 'g']);
  const f = tab(real, 'f').show(false);
  const g = tab(real, 'g');
  assert.deepEqual(real.focus.opened('s1'), [{ id: 'g', front: true }, { id: 'f' }]);
  real.told.length = 0;
  assert.deepEqual([point(real, 'f', { say: '看这里' }), real.focus.held('f')], [[], true]);
  assert.deepEqual(real.told.map(([id]) => id), ['f', 'g'], '后台那一页自己去取来画好，眼前的来取点');
  assert.deepEqual(g.look().pointed, [{ id: 'f', path: 'f.md', say: '看这里' }]);
  assert.deepEqual(real.focus.work('f', { session: 's1', at: ['x'], say: null, spots: lone('x') }), []);
  assert.equal(real.focus.work('g', { session: 's1', at: ['x'], say: null, spots: lone('x') }).length, 1);
  g.show(false);
  f.show(true).draw();
  assert.deepEqual([g.dots(), f.look().point.seen], [[], true], '切过去看到了，点就灭');
});

test('看过、藏到后台以后，又原样指了同一处：再亮；后台那一页还带着上回画出来的那一处来报，不算看过', () => {
  const real = clocked();
  record(real, 's1', ['f', 'g']);
  const f = tab(real, 'f');
  assert.equal(point(real, 'f').length, 1);
  f.draw().show(false);
  const g = tab(real, 'g');
  assert.deepEqual([g.dots(), point(real, 'f'), g.dots()], [[], [], ['f']]);
  f.say(); // 重连、版本换了都会重报一次
  assert.deepEqual(g.dots(), ['f']);
  f.show(true);
  assert.deepEqual(g.dots(), ['f'], '露出来了，新的这一处还没画出来');
  f.draw();
  assert.deepEqual(g.dots(), []);
});

test('手机上切走的页也说自己露着：几页都这么说时只认人最后碰过的那一页；别的画了圈、报了看过都不算，点过去才算', () => {
  const real = clocked();
  record(real, 's1', ['f', 'g']);
  const f = tab(real, 'f', { on: 'ios' });
  real.step(1000);
  const g = tab(real, 'g', { on: 'ios' });
  real.step(1000);
  assert.deepEqual(real.focus.opened('s1'), [{ id: 'g', front: true }, { id: 'f' }]);
  assert.deepEqual(real.focus.list().map(({ id, views }) => [id, views[0].away]), [['f', true], ['g', false]]);
  assert.deepEqual([point(real, 'f'), real.focus.work('f', { session: 's1', at: ['x'], say: null, spots: lone('x') })], [[], []], '没在眼前');
  f.draw(); // 在看不见的地方画了，照样报看过
  assert.deepEqual([g.dots(), f.look().point.seen], [['f'], false]);
  f.say({ seeing: { x: 9 }, idle: 0 }); // 助手改了藏着的那份，它看着的跟着变
  assert.deepEqual([g.dots(), real.focus.opened('s1')[0].id], [['f'], 'g']);
  // 卸掉以前说一声看不见了，还带着画过的那一处；关掉也是。
  f.show(false).say({ gone: true });
  assert.deepEqual(g.dots(), ['f']);
  f.show(true).touch();
  assert.deepEqual([g.dots(), f.look().point.seen, real.focus.opened('s1')[0].id], [[], true, 'f'], '点过去了');
  // 反过来：现在 g 是藏着的那一页。
  assert.deepEqual([point(real, 'g'), f.dots()], [[], ['g']]);
});

test('手机上整个收起来，几页一起交底：在后台画过的不当看过，谁先说藏了都一样；真在眼前画出来的照旧算；电脑上照旧', () => {
  for (const first of ['f', 'g']) {
    const real = clocked();
    record(real, 's1', ['f', 'g']);
    const f = tab(real, 'f', { on: 'ios' });
    real.step(1000);
    const g = tab(real, 'g', { on: 'ios' }); // 眼前是它
    point(real, 'f');
    f.draw();
    for (const one of first === 'g' ? [g, f] : [f, g]) one.show(false);
    assert.equal(f.look().point.seen, false, `${first} 先说藏了`);
    // 又回来，还是 g 在眼前：点还亮着；点过去看到了才灭。
    for (const one of [f, g]) one.show(true);
    assert.deepEqual([g.dots(), f.look().point.seen], [['f'], false]);
    f.touch();
    assert.deepEqual([g.dots(), f.look().point.seen], [[], true]);
  }
  const real = clocked();
  record(real, 's1', ['f']);
  const f = tab(real, 'f');
  point(real, 'f');
  f.got = f.look().point.id; // 露着时画出来了，还没报就藏了：电脑上的页自己说得准
  f.show(false);
  assert.equal(f.look().point.seen, true);
});

for (const [how, away] of [
  ['藏起来', (one) => one.show(false)],
  ['关掉', (one) => one.say({ gone: true })],
  ['先说藏了，接着页面就没了', (one) => { one.show(false); one.drop(); }],
]) test(`手机上眼前那一页刚画出来、还没报，就${how}：算看过，别的页的点灭`, () => {
  const real = clocked();
  record(real, 's1', ['f', 'g']);
  const g = tab(real, 'g', { on: 'ios' });
  real.step(1000);
  const f = tab(real, 'f', { on: 'ios' }); // 眼前是它
  assert.equal(point(real, 'f').length, 1);
  assert.deepEqual(g.dots(), ['f']);
  f.got = f.look().point.id; // 画出来了，还没来得及报
  away(f);
  assert.deepEqual([g.dots(), g.look().pointed], [[], []]);
  g.touch();
  assert.deepEqual(g.dots(), [], '点到别的页也不再亮');
});

for (const [how, away] of [
  ['说走了', (real, one) => { one.say({ gone: true }); one.drop(); }],
  ['断开久了', (real, one) => { one.drop(); real.step(5000); }],
]) for (const [then, leave] of [['说藏了', (one) => one.show(false)], ['也关了', (one) => one.say({ gone: true })]]) test(`手机上盖着它的那一页${how}，后台画过的这一页接着${then}：不算看过，别处的点还亮；人碰了它才算`, () => {
  const real = clocked();
  record(real, 's1', ['a', 'b', 'c']);
  const a = tab(real, 'a', { on: 'ios' });
  real.step(1000);
  const b = tab(real, 'b', { on: 'ios' });
  point(real, 'a');
  a.draw(); // 在看不见的地方画了
  const dots = () => real.focus.home({ view: 'h', session: 's1', alone: true, files: [] }).pointed.map((one) => one.id);
  assert.deepEqual(dots(), ['a']);
  away(real, b);
  a.say();
  assert.deepEqual([a.look().point.seen, dots()], [false, ['a']], '露着，人还没碰');
  leave(a);
  assert.deepEqual([a.look().point.seen, dots()], [false, ['a']]);
  if (then === '也关了') return;
  real.step(1);
  a.show(true).touch();
  assert.deepEqual([a.look().point.seen, dots()], [true, []]);
});

test('手机上同一页里从列表点到一份：两个画面报的是同一个时刻，列表那个晚到也不盖着它，画了就算看过；别的页碰得晚，照样盖着', () => {
  for (const [later, seen] of [[0, true], [5, false]]) {
    const real = clocked();
    record(real, 's1', ['f', 'g']);
    const g = tab(real, 'g', { on: 'ios' });
    real.step(1000);
    const f = tab(real, 'f', { on: 'ios' });
    point(real, 'f');
    real.step(5);
    list(real, { touched: f.touched + later }).ask();
    f.draw();
    assert.deepEqual([real.focus.opened('s1')[0].front === true, f.look().point.seen, g.dots()], [seen, seen, seen ? [] : ['f']]);
  }
});

test('手机上没带碰的时刻的当从没碰过：盖不住别的页，也不算人看过', () => {
  const real = clocked();
  record(real, 's1', ['f', 'g']);
  const f = tab(real, 'f', { on: 'ios' });
  real.step(1000);
  const g = tab(real, 'g', { on: 'ios', touched: null });
  assert.deepEqual(real.focus.opened('s1'), [{ id: 'f', front: true }, { id: 'g' }]);
  point(real, 'g');
  g.draw();
  assert.deepEqual(f.dots(), ['g']);
});

for (const what of ['首页走的那一报', '后台那一页的旧报告']) test(`手机上先碰的那一页，${what}晚到：改不了谁是后碰的；它关掉以后，眼前这一页画了照样算看过`, () => {
  const real = clocked();
  record(real, 's1', ['a', 'b', 'c']);
  const other = what.startsWith('首页') ? list(real) : tab(real, 'b', { on: 'ios' });
  if (other.ask) other.ask();
  real.step(50);
  const late = other.write(other.ask ? { gone: true } : {}); // 路上慢了
  real.step(50);
  const a = tab(real, 'a', { on: 'ios' });
  real.step(100);
  if (other.ask) real.focus.home(late);
  else other.send(late);
  assert.deepEqual(real.focus.opened('s1').filter((one) => one.front).map((one) => one.id), ['a']);
  if (!other.ask) {
    other.say({ gone: true });
    other.drop();
  }
  assert.equal(point(real, 'a').length, 1);
  assert.equal(a.draw().look().point.seen, true);
});

test('手机上画出来以后碰一下点回列表：列表先问到，文件那个画面走的那一报带着画过的那一处后到，算看过', () => {
  const real = clocked();
  record(real, 's1', ['a', 'b']);
  const a = tab(real, 'a', { on: 'ios' });
  point(real, 'a');
  a.got = a.look().point.id; // 画出来了，还没报
  real.step(1000);
  a.touched = real.phone(); // 碰了一下，也还没报
  const gone = a.write({ gone: true });
  const home = list(real, { touched: a.touched });
  assert.deepEqual(home.ask().pointed.map((one) => one.id), ['a']);
  real.step(5);
  a.send(gone);
  assert.deepEqual(home.ask().pointed, []);
});

test('只在手机上、同一个会话、都说自己露着的几页之间比：别的设备并排两页都算；说了藏着的、断开久了的不参加；停在首页的也算一页', () => {
  const real = clocked();
  record(real, 's1', ['f', 'g']);
  record(real, 's2', ['f']);
  const fronts = (session = 's1') => real.focus.opened(session).filter((one) => one.front).map((one) => one.id);
  const [mf, mg] = [tab(real, 'f', { key: 'mf' }), (real.step(500), tab(real, 'g', { key: 'mg' }))];
  assert.deepEqual(fronts(), ['f', 'g']);
  tab(real, 'k', { on: 'ios', key: 'pk' }).say({ gone: true });
  const pg = tab(real, 'g', { on: 'ios', key: 'pg' });
  assert.deepEqual(fronts(), ['f', 'g'], '同一个会话在手机上也开着，不管电脑上的');
  pg.say({ gone: true });
  mf.drop(); mg.drop(); pg.drop();
  real.step(6000);
  const f = tab(real, 'f', { on: 'ios', key: 'f1' });
  tab(real, 'f', { on: 'ios', key: 'f2', session: 's2' });
  real.step(500);
  const g = tab(real, 'g', { on: 'ios' });
  assert.deepEqual([fronts(), fronts('s2')], [['g'], ['f']], '别的会话的不比');
  g.show(false);
  assert.deepEqual(fronts(), ['f'], '切走时说了一声的：露着的只剩一页');
  g.show(true);
  assert.deepEqual(fronts(), ['g']);
  g.drop();
  real.step(4999);
  assert.deepEqual(fronts(), ['g']);
  real.step(1);
  assert.deepEqual(fronts(), ['f']);
  // 停在首页的那一页最后碰过：文件都没在眼前。
  const at = list(real);
  const home = () => at.ask();
  home();
  assert.deepEqual([fronts(), point(real, 'f').map((one) => one.session), home().pointed.map((one) => one.id)], [[], ['s2'], ['f']]);
  f.draw();
  assert.equal(home().pointed.length, 1, '藏着的那页报看过，不算');
  real.step(100);
  f.touch();
  assert.deepEqual([fronts(), home().pointed], [['f'], []]);
});

test('手机上藏着的那一页亮着的时间不算：碰了别的页，原来那页的就停下', () => {
  const real = clocked();
  record(real, 's1', ['f', 'g']);
  const f = tab(real, 'f', { on: 'ios' });
  point(real, 'f');
  real.step(1000);
  tab(real, 'g', { on: 'ios' });
  real.step(60_000);
  assert.ok(f.look().point, '眼前亮满时限才收');
});

test('看过、标签藏到后台：圈一直留着，切回来还在；真断了才照旧收', () => {
  const real = clocked();
  record(real, 's1', ['f']);
  const f = tab(real, 'f');
  point(real, 'f');
  f.draw().show(false);
  real.step(DAY);
  assert.ok(f.look().point, '还连着，不管藏了多久');
  f.drop();
  real.step(4999);
  assert.ok(real.focus.current('f', 's1').point);
  real.step(1);
  assert.equal(real.focus.current('f', 's1').point, null);
});

test('刚连上、还没报的那一会儿算在眼前；一页里换着看的藏起来了照旧算开着，另说 away', () => {
  const real = clocked();
  real.focus.connect('f', 'a');
  assert.equal(point(real, 'f').length, 1);
  real.focus.connect('g', 'b');
  real.focus.report('g', { view: 'b', n: 1, session: 's1', visible: false });
  assert.deepEqual(point(real, 'g').map((one) => one.away), [true]);
  assert.ok(real.focus.current('g', 's1').point, '记下了');
});

test('开过、关掉了的也亮；一页都没开着时来指也记下，过几天回来还看得到；从没开过的不记', () => {
  const real = clocked();
  record(real, 's1', ['f', 'g']);
  const g = tab(real, 'g');
  point(real, 'f');
  assert.deepEqual(g.dots(), ['f']);
  g.drop();
  real.step(3 * DAY);
  assert.deepEqual([point(real, 'g', { say: '几天后' }), real.focus.held('g'), real.focus.held('k'), point(real, 'k')], [[], true, false, []]);
  assert.deepEqual(real.focus.home({ view: 'h', session: 's1', alone: true, files: [] }), { beside: [], pointed: [{ id: 'g', path: 'g.md', say: '几天后' }, { id: 'f', path: 'f.md', say: 'x' }] });
  // 别的会话没开过的不亮；只给一个会话的，别的会话开过也不亮。
  assert.deepEqual(real.focus.home({ view: 'h2', session: 's2', alone: true, files: [] }).pointed, []);
  record(real, 's2', ['f', 'g']);
  point(real, 'g', { only: 's1', say: '只给它' });
  assert.deepEqual(real.focus.home({ view: 'h2', session: 's2', alone: true, files: [] }).pointed.map((one) => one.id), ['f']);
});

test('最多说三份，后指的在前；又指了一次的排到前面；内容改了、人收掉的当场没', () => {
  const real = clocked();
  record(real, 's1', ['a', 'b', 'c', 'd', 'e']);
  const e = tab(real, 'e');
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    real.step(10);
    point(real, id);
  }
  assert.deepEqual(e.dots(), ['d', 'c', 'b'], '眼前这一份不说');
  real.step(10);
  point(real, 'a');
  assert.deepEqual(e.dots(), ['a', 'd', 'c']);
  real.told.length = 0;
  real.change('a', ['x']);
  real.focus.clear('d', real.focus.current('d', 's1').point.id);
  assert.deepEqual([e.dots(), real.told.filter(([id]) => id === 'e').length], [['c', 'b'], 2]);
});

test('没用过一份文件一个标签的会话不照记录算；从旧的升上来，原来开过的也算', () => {
  const real = clocked();
  record(real, 's1', ['f', 'g'], {});
  assert.deepEqual([point(real, 'f'), real.focus.current('f').point], [[], null]);
  return real.focus.recall('s1', true).then(() => {
    point(real, 'f');
    assert.deepEqual(tab(real, 'g').dots(), ['f']);
  });
});

test('刚开了一份、记录晚到一步：记录一到，指着的就亮，眼前的来取', () => {
  const real = clocked();
  record(real, 's2', ['f']);
  point(real, 'f', { session: 's2' });
  record(real, 's1', ['g']);
  const g = tab(real, 'g');
  assert.deepEqual(g.dots(), []);
  real.told.length = 0;
  record(real, 's1', ['g', 'f']);
  assert.deepEqual([g.dots(), real.told.map(([id]) => id)], [['f'], ['g']]);
});

test('开过的几份里少了一份：指着它的点跟着灭，还开着的页听到一次；没人能回来看它了，照平常的收', () => {
  const real = clocked();
  record(real, 's1', ['b', 'a']);
  const b = tab(real, 'b');
  const heard = () => real.told.splice(0).filter(([id]) => id === 'b').length;
  heard();
  point(real, 'a');
  assert.deepEqual([heard(), b.dots()], [1, ['a']]);
  record(real, 's1', ['b']);
  assert.deepEqual([heard(), b.dots()], [1, []]);
  record(real, 's1', ['b']);
  assert.equal(heard(), 0, '没变不说');
  real.step(5000);
  assert.deepEqual([real.focus.held('a'), real.focus.current('a', 's1').point], [false, null]);
  // 只差眼前自己这一份的不用告诉。
  point(real, 'b');
  heard();
  record(real, 's1', ['c']);
  assert.equal(heard(), 0);
});

test('开过多久都算：记录里还留着就亮；从记录里清掉的那一刻就不算了，连着的页听到一次，指着的那一处照平常的收', () => {
  const real = clocked();
  record(real, 's1', ['b', 'a']);
  const b = tab(real, 'b');
  real.step(4 * KEEP_MS);
  assert.deepEqual([point(real, 'a'), real.focus.held('a'), b.dots()], [[], true, ['a']]);
  real.step(4 * KEEP_MS);
  assert.deepEqual([real.focus.held('a'), b.dots(), real.focus.opened('s1').map((one) => one.id)], [true, ['a'], ['b', 'a']]);
  real.told.length = 0;
  record(real, 's1', ['b']);
  assert.deepEqual([real.focus.held('a'), b.dots()], [false, []]);
  real.step(5000);
  assert.deepEqual([real.focus.current('a', 's1').point, real.told.filter(([id]) => id === 'b').length], [null, 1]);
});

test('重启后头一次从盘上补：只读一次；读着的时候又存了新的，听新的；读不出下回再读', async () => {
  let reads = 0;
  let answer = Promise.reject(new Error('一时读不出'));
  const views = (ids) => ({ views: ids.map((id) => ({ page: id, alone: true, files: [{ id, path: `${id}.md`, checkout: '/w', at: 1_000_000 }], at: 1_000_000 })) });
  const real = clocked({ read: () => ((reads += 1), answer) });
  await real.focus.recall('s1');
  assert.deepEqual([reads, real.focus.held('f')], [1, false]);
  answer = Promise.resolve(views(['f']));
  await Promise.all([real.focus.recall('s1'), real.focus.recall('s1')]);
  await real.focus.recall('s1');
  assert.deepEqual([reads, point(real, 'f'), real.focus.held('f')], [2, [], true]);
  let open;
  answer = new Promise((done) => { open = done; });
  const late = real.focus.recall('s2');
  record(real, 's2', ['g']);
  open(views(['f']));
  await late;
  assert.deepEqual(real.focus.opened('s2'), [{ id: 'g' }]);
});

test('重启以后头一次没读成：什么都不记，单份页再来问就再读；中间页报到了，名单照样是全的，指着的那份亮得出来', async () => {
  const views = { views: ['f', 'g'].map((id) => ({ page: id, alone: true, files: [{ id, path: `${id}.md`, checkout: '/w', at: 1_000_000 }], at: 1_000_000 })) };
  let reads = 0;
  const real = clocked({ read: async () => { if ((reads += 1) === 1) throw new Error('一时读不出'); return views; } });
  await real.focus.recall('s1', true);
  const g = tab(real, 'g');
  assert.deepEqual([point(real, 'f'), g.dots()], [[], []], '还不知道开过它');
  await real.focus.recall('s1', true);
  await real.focus.recall('s1', true);
  assert.deepEqual([reads, point(real, 'f'), real.focus.held('f'), g.dots()], [2, [], true, ['f']]);
  assert.deepEqual(real.focus.opened('s1'), [{ id: 'g', front: true }, { id: 'f' }]);
  // 没读成以后，别处存了新的：那是读过、存好的整份，不用再读。
  let tries = 0;
  const other = clocked({ read: async () => { tries += 1; throw new Error('一时读不出'); } });
  await other.focus.recall('s1', true);
  record(other, 's1', ['f', 'g']);
  await other.focus.recall('s1', true);
  assert.deepEqual([tries, other.focus.opened('s1')], [1, [{ id: 'f' }, { id: 'g' }]]);
});

test('重启以后助手指一份关掉了的：回没在眼前、亮了个点；没开过的说人开过哪几份', async (t) => {
  const { workspace, state } = await setup();
  const lib = await loadLib();
  const threads = { s1: workspaceOf(workspace) };
  for (const name of ['a.md', 'b.md', 'c.md']) await writeFile(join(workspace, name), '# 一\n\n先发给一成的人。\n');
  const first = await startEnv({ lib, workspace, state, threads, open: false });
  const ids = {};
  for (const name of ['a.md', 'b.md', 'c.md']) ids[name] = (await first.buffer.open({ session: 's1', path: name })).id;
  for (const [n, name] of ['a.md', 'b.md'].entries()) {
    await first.boardsSvc('/enter', { session: 's1', by: `p${n}`, on: 'mac', opening: n, asked: name, alone: true });
    await first.boardsSvc('/keep', { session: 's1', by: `p${n}`, n: 1, on: 'mac', opening: n, asked: name, alone: true, current: ids[name], files: [{ id: ids[name], at: Date.now() }] });
  }
  await first.buffer.close();
  const env = await startEnv({ lib, workspace, state, threads, open: false });
  t.after(() => env.buffer.close().catch(() => {}));
  assert.deepEqual(await env.call('point', { file: 'a.md', at: '先发给一成的人', say: '这一句' }), { file: 'a.md', shown: false, places: [{ at: 'a.md@1#text/body[5:12]「先发给一成的人」', note: '第 3 行' }], message: '人开过它，这会儿没在眼前，已经给它亮了个点：点过去就到你指的那一处。' });
  assert.match((await env.call('point', { file: 'c.md', at: '先发给一成的人' })).message, /^没有画面开着这份文件，没亮。人开过「[ab]\.md」、「[ab]\.md」。在回复里/);
  // 页面先重报焦点，再来取。
  await env.svc('POST', `/files/${ids['b.md']}/focus`, { view: 'v', n: 1, session: 's1', alone: true, on: 'mac', visible: true });
  assert.deepEqual((await env.svc('GET', `/files/${ids['b.md']}/focus?session=s1&view=v`)).body.pointed, [{ id: ids['a.md'], path: 'a.md', say: '这一句' }]);
  assert.deepEqual((await env.svc('POST', '/home', { view: 'h', session: 's1', alone: true, files: [] })).body.pointed.length, 1);
  assert.equal(focusFor(env.buffer).openOn('s1', 'mac').size, 1);
  assert.equal(focusFor(env.buffer).openOn('s1', 'ios').size, 0);
});

test('「上次看过的」：近的在前，最多六份；之后又看过的、现在开着的、别种设备上看的、不在了的都不列', async (t) => {
  const { workspace, state } = await setup();
  const lib = await loadLib();
  const env = await startEnv({ lib, workspace, state, threads: { s1: workspaceOf(workspace) }, open: false });
  t.after(() => env.buffer.close().catch(() => {}));
  const names = Array.from({ length: 9 }, (_, n) => `f${n}.md`);
  let turn = 0;
  const see = async (name, on = 'ios') => {
    const { id } = await env.buffer.open({ session: 's1', path: name });
    // 手机的钟慢一分钟：先后照模块收到的时候算。
    await env.boardsSvc('/keep', { session: 's1', by: `p${(turn += 1)}`, n: 1, on, opening: turn, asked: name, alone: true, current: id, files: [{ id, at: Date.now() - 60_000 }] });
    await new Promise((done) => setTimeout(done, 2));
    return id;
  };
  for (const name of names) await writeFile(join(workspace, name), `# 标题 ${name}\n`);
  const ids = {};
  for (const name of names) ids[name] = await see(name, name === 'f7.md' ? 'mac' : 'ios');
  const { rm } = await import('node:fs/promises');
  await rm(join(workspace, 'f6.md'));
  const viewed = async (more = {}) => (await env.boardsSvc('/viewed', { session: 's1', on: 'ios', ...more })).body;
  const first = await viewed();
  assert.deepEqual(first.files.map((one) => one.path), ['f8.md', 'f5.md', 'f4.md', 'f3.md', 'f2.md', 'f1.md']);
  assert.equal(first.files[0].title, '标题 f8.md');
  const left = async () => (await viewed({ since: first.at, ids: first.ids })).files.map((one) => one.path);
  assert.deepEqual(await left(), ['f8.md', 'f5.md', 'f4.md', 'f3.md', 'f2.md', 'f1.md']);
  await see('f5.md');
  await see('f0.md'); // 没列着的，看了也不多出来
  assert.deepEqual(await left(), ['f8.md', 'f4.md', 'f3.md', 'f2.md', 'f1.md']);
  await env.svc('POST', `/files/${ids['f4.md']}/focus`, { view: 'v', n: 1, session: 's1', alone: true, on: 'ios', visible: false });
  await env.svc('POST', `/files/${ids['f3.md']}/focus`, { view: 'w', n: 1, session: 's1', alone: true, on: 'mac', visible: false });
  assert.deepEqual(await left(), ['f8.md', 'f3.md', 'f2.md', 'f1.md'], '开着的不列；开在 Mac 上的照列');
  // 一时读不出的不当成没有：这回不列，还记在里头，读得出了就又列着。
  const undo = failStat(join(workspace, 'f2.md'));
  const doubt = await viewed({ since: first.at, ids: first.ids });
  undo();
  assert.deepEqual([doubt.files.map((one) => one.path), doubt.ids.includes(ids['f2.md'])], [['f8.md', 'f3.md', 'f1.md'], true]);
  assert.deepEqual((await viewed({ since: first.at, ids: doubt.ids })).files.map((one) => one.path), ['f8.md', 'f3.md', 'f2.md', 'f1.md']);
  await rm(join(workspace, 'f1.md'));
  assert.ok(!(await viewed({ since: first.at, ids: doubt.ids })).ids.includes(ids['f1.md']), '真没有了的不再问');
  // f4 的那一页刚断开：头一次问（退出 App 又进来）列得出，再问时当它在重连，不列；还连着的两次都不列，记在里头，断了再列。
  const twice = async () => {
    const { at, ids: left, files } = await viewed();
    const paths = (some) => some.map((one) => one.path);
    return [paths(files), paths((await viewed({ since: at, ids: left })).files)].map((some) => [some.includes('f4.md'), left.includes(ids['f4.md'])]);
  };
  assert.deepEqual(await twice(), [[true, true], [false, true]], '刚断开的');
  const leave = focusFor(env.buffer).connect(ids['f4.md'], 'v');
  assert.deepEqual(await twice(), [[false, true], [false, true]], '还连着的');
  leave();
  assert.deepEqual(await twice(), [[true, true], [false, true]], '断了');
});

test('记录里标着用过一份文件一个标签；旧版的照认', () => {
  assert.deepEqual(viewsOf({ views: [{ page: 'a', alone: true, files: [], at: 1 }] })[0].alone, true);
  assert.equal(typeof createFocus, 'function');
});

test('先后随机：两个会话开标签、切来切去、关掉、断开，助手到处指，电脑上、手机上各一半：亮点和笨办法一样', () => {
  const FILES = ['f', 'g', 'h', 'k'];
  const met = { dots: 0, seen: 0, relit: 0, closed: 0, none: 0, later: 0, fold: 0, unsaid: 0, untouched: 0, all: 0, fewer: 0, late: 0 };
  for (let seed = 1; seed <= 1000; seed += 1) {
    const { pick, next } = random(seed);
    const real = clocked({ limits: { away: 600_000, grace: 300_000, turn: 300_000, lit: 3_600_000 } }); // 走一趟不到一分钟：没有到点就收的
    const sides = ['s1', 's2'].map((session) => ({ session, tabs: new Map(), front: null, last: null, opened: [], ever: new Set() })); // front：眼前那一页；last：手机上人最后碰的那一页，关掉的也算；ever：开过页的（都算刚关的）
    const on = seed % 2 ? 'mac' : 'ios'; // 手机上切走的页不知道，照样说露着、照样画
    const points = new Map(); // 文件 → { id, only, seen }
    let turn = 0;
    let heard = 0;
    /** 每个连着的页手上记着上次取到的点：听到通知才重取（头一次在 show 里取）。 */
    const hear = () => {
      const ids = new Set(real.told.slice(heard).map(([id]) => id));
      heard = real.told.length;
      for (const side of sides) for (const one of side.tabs.values()) if (ids.has(one.id)) one.hand = one.dots();
    };
    /** 人看着 `side` 眼前那一页画出来了，算不算看过：手机上要他最后碰的就是它。 */
    const facing = (side) => on === 'mac' || side.last === side.tabs.get(side.front);
    const show = (side, id) => {
      const was = side.tabs.get(side.front);
      if (on === 'mac' && was && was.id !== id) was.show(false);
      real.step(1);
      side.front = id;
      if (!side.tabs.has(id)) {
        const one = tab(real, id, { on, session: side.session, key: `${side.session}-${(turn += 1)}` });
        hear();
        one.hand = one.dots();
        side.tabs.set(id, one);
      } else if (on === 'mac') side.tabs.get(id).show(true);
      else {
        const one = side.tabs.get(id).touch(), point = points.get(id);
        if (point && !point.seen && one.got && one.got === one.look().point?.id) { point.seen = true; met.later += 1; } // 藏着时画好了的，点过来就算看到
      }
      side.last = side.tabs.get(id);
      side.ever.add(id);
      side.opened = [id, ...side.opened.filter((one) => one !== id)];
      hear();
      record(real, side.session, side.opened);
      hear();
    };
    /** 关掉一页：说一声关了；`hushed`：只说藏了，页面就没了。眼前的关了，换到剩下的一页；`touch`：假的话只是露出来，人没碰（手机上）。 */
    const shut = (side, id, { hushed = false, touch = true } = {}) => {
      const one = side.tabs.get(id);
      if (hushed) one.show(false);
      else one.say({ gone: true });
      one.drop();
      side.tabs.delete(id);
      hear();
      if (side.front !== id) return;
      side.front = null;
      const [other] = [...side.tabs.values()].sort((a, b) => b.touched - a.touched);
      if (other && touch) show(side, other.id);
      else if (other) {
        side.front = other.id;
        met.untouched += 1;
      }
    };
    for (let i = 0; i < 60; i += 1) {
      const side = pick(sides);
      const kind = pick(['open', 'open', 'close', 'point', 'point', 'point', 'again', 'again', 'draw', 'draw', 'draw', 'report', 'fold', 'unsaid', 'fewer', 'late']);
      const looked = [...points].filter(([, point]) => point.seen).map(([file]) => file);
      const id = pick(kind === 'again' && looked.length > 0 ? looked : FILES);
      const front = side.tabs.get(side.front);
      if (kind === 'open') show(side, id);
      else if (kind === 'close' && side.tabs.has(id)) shut(side, id, { touch: on === 'mac' || next() < 0.5 });
      else if (kind === 'unsaid' && front) { // 眼前那一页画出来了，没来得及报就藏起来、关掉：人看过了
        const point = points.get(side.front);
        const shown = front.look().point;
        if (shown) front.got = shown.id;
        if (shown && !point.seen && facing(side)) { point.seen = true; met.unsaid += 1; }
        shut(side, side.front, { hushed: next() < 0.5, touch: on === 'mac' || next() < 0.5 });
      } else if (kind === 'point' || (kind === 'again' && points.has(id))) {
        const old = points.get(id);
        const only = kind === 'again' ? old.only : next() < 0.3 ? 's1' : undefined;
        const say = kind === 'again' ? old.say : String(i);
        const seen = sides.filter((one) => !only || one.session === only);
        const front = seen.some((one) => one.front === id);
        const views = real.focus.point(id, { session: 's1', only, say, spots: lone('x') });
        assert.equal(views.length > 0, front, `${seed}/${i} ${kind} ${id} 在不在眼前说错了`);
        if (seen.some((one) => one.ever.has(id))) {
          if (kind === 'again' && old.seen && !front) met.relit += 1;
          points.set(id, { only, say, seen: kind === 'again' ? old.seen && front : false });
          if (!seen.some((one) => one.tabs.has(id))) met.closed += 1;
        } else {
          assert.equal(real.focus.held(id, only), false);
          met.none += 1;
        }
      } else if (kind === 'draw' && front && (on === 'mac' || id === side.front || next() < 0.5)) {
        front.draw();
        const point = points.get(side.front);
        if (point && !point.seen && facing(side) && (!point.only || point.only === side.session)) { point.seen = true; met.seen += 1; }
      } else if (kind === 'draw' && on === 'ios') {
        for (const one of side.tabs.values()) if (one.id !== side.front) one.draw(); // 藏着的都画上
      }
      else if (kind === 'report') for (const one of side.tabs.values()) one.say();
      else if (kind === 'fold' && on === 'ios' && next() < 0.2) { // 几页一个接一个地关掉：也谁都没碰
        for (const [, one] of [...side.tabs.values()].map((one) => [next(), one]).sort(([a], [b]) => a - b)) {
          if (next() < 0.5) one.show(false);
          else one.say({ gone: true });
          one.drop();
          side.tabs.delete(one.id);
        }
        side.front = null;
        met.all += 1;
      } else if (kind === 'fold' && on === 'ios') { // 整个收起来、又回来：各页一个接一个地说，先后不定；没碰谁，谁也不多看过一处
        for (const visible of [false, true]) for (const [, one] of [...side.tabs.values()].map((one) => [next(), one]).sort(([a], [b]) => a - b)) one.show(visible);
        met.fold += 1;
      } else if (kind === 'fewer' && side.opened.length > 1 && side.opened.at(-1) !== side.front) { // 最久没看的那一份从记录里挤掉，页还开着没有都一样
        side.opened.pop();
        record(real, side.session, side.opened);
        met.fewer += 1;
      }
      else if (kind === 'late' && on === 'ios') { // 藏着的一页写好了一报，路上慢：眼前换过别的页、人碰过了才送到，谁也不多看过一处
        const behind = pick([...side.tabs.values()].filter((one) => one.id !== side.front));
        if (behind) {
          const body = behind.write();
          show(side, pick(FILES.filter((file) => file !== behind.id)));
          real.step(1 + Math.floor(next() * 1000));
          behind.send(body);
          met.late += 1;
        }
      }
      hear();
      for (const [file, point] of points) if (point.seen && !sides.some((one) => one.tabs.has(file))) point.may = true; // 看过、都关了的：过一会儿收，收没收都不亮点
      for (const one of sides) {
        const want = one.opened.filter((file) => file !== one.front && points.has(file) && !points.get(file).seen && (!points.get(file).only || points.get(file).only === one.session));
        const got = one.front === null ? real.focus.home({ view: `h-${one.session}`, session: one.session, alone: true, files: [] }).pointed.map((row) => row.id) : one.tabs.get(one.front).dots();
        assert.equal(got.length, Math.min(3, want.length), `${seed}/${i} ${kind}：${got} 对 ${want}`);
        assert.ok(got.every((file) => want.includes(file)), `${seed}/${i} ${kind}：${got} 对 ${want}`);
        met.dots += got.length;
        for (const { id: mine, hand } of one.tabs.values()) {
          const all = one.opened.filter((file) => file !== mine && points.has(file) && !points.get(file).seen && (!points.get(file).only || points.get(file).only === one.session));
          assert.deepEqual([...hand].sort(), all.sort(), `${seed}/${i} ${kind}：${one.session} 的 ${mine} 手上的点变了没告诉它`);
        }
      }
    }
    real.focus.close();
  }
  assert.ok(met.dots > 3000 && met.seen > 300 && met.relit > 100 && met.later > 30 && met.closed > 100 && met.none > 100 && met.fold > 100 && met.unsaid > 100 && met.untouched > 100 && met.all > 100 && met.fewer > 100 && met.late > 100, JSON.stringify(met));
});
