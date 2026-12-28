// 页面那一头的脚本（/__tune/tune.js）：在假的浏览器环境里跑它的源码。
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { clientScript } from '../plugin/lib/live/client.mjs';
import { createLivePort } from '../plugin/lib/live/port.mjs';
import { listen, targetOf } from './support/live.mjs';
import { tempDir, waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

// 每一页的脚本都跑在这一个空环境里，页面给它的东西当参数传进去。原来一页开一个环境，随机那条一口气要开四百个，
// Node 24 偶尔会段错误（反复跑 820 次红 3 次）：断言一条没错，进程没了，整份算没过。
const bare = vm.createContext({});

/**
 * 假页面。`stackAt(x, y)`：那一点底下的元素，从上到下。`reply()`：下一次往回报得到的状态。
 * 时钟自己拨：run(ms) 走到那么久以后。reports 是送出去的正文。
 */
function page(target, { stackAt = () => [], reply = () => 204 } = {}) {
  const sources = [];
  let timers = [];
  let clock = 0;
  let reloads = 0;
  const reports = [];
  const handlers = {};
  const layers = [];
  class EventSource {
    constructor(url) {
      this.url = url;
      this.closed = false;
      this.listeners = {};
      sources.push(this);
    }
    addEventListener(name, listener) { this.listeners[name] = listener; }
    close() { this.closed = true; }
    give(values, seq = 1, calm) { this.onmessage({ data: JSON.stringify({ seq, values, calm }) }); }
    tell(name, data) { this.listeners[name]({ data: JSON.stringify(data) }); }
  }
  const window = {
    addEventListener: (type, handler, options) => (handlers[type] ??= []).push({ handler, passive: options?.passive === true }),
    fetch: async (url, { method, headers, body }) => {
      const status = await reply();
      reports.push({ url, method, type: headers['content-type'], status, body: JSON.parse(body) });
      return { status };
    },
  };
  const document = {
    hidden: false, pointerLockElement: null, addEventListener: () => {}, elementsFromPoint: stackAt,
    createElement: () => ({ style: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, remove() { layers.splice(layers.indexOf(this), 1); } }),
    documentElement: { appendChild: (one) => layers.push(one) },
  };
  const console = { errors: [], error: (error) => console.errors.push(error) };
  const given = {
    window, document, EventSource, TextEncoder, console, encodeURIComponent, location: { reload: () => { reloads += 1; } },
    getComputedStyle: (element) => element.style ?? {}, requestAnimationFrame: () => {},
    setTimeout: (run, ms) => { const one = { run, ms, at: clock + ms }; timers.push(one); return one; },
    clearTimeout: (one) => { timers = timers.filter((other) => other !== one); },
  };
  vm.compileFunction(clientScript(target), Object.keys(given), { parsingContext: bare })(...Object.values(given));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const prevented = []; // 默认动作被取消了的事件
  /** 画面收到一个事件；回答它有没有被拦下（画面自己的监听收不到了）。和浏览器一样：passive 的监听里取消不了默认动作，控制台报一句。 */
  const fire = (type, more = {}) => {
    let stopped = false;
    const event = { type, cancelable: true, clientX: 0, clientY: 0, stopImmediatePropagation() { stopped = true; }, ...more };
    for (const { handler, passive } of handlers[type] ?? []) {
      event.preventDefault = () => { passive ? console.errors.push(`passive 的 ${type} 里调了 preventDefault`) : prevented.push(type); };
      handler(event);
    }
    return stopped;
  };
  return {
    window, sources, reports, layers, console, prevented, fire, settle, reloads: () => reloads,
    get timers() { return timers; },
    async run(ms) {
      const until = clock + ms;
      for (;;) {
        await settle();
        const next = timers.filter((one) => one.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((one) => one !== next);
        clock = next.at;
        next.run();
      }
      clock = until;
    },
    tap(x, y) {
      return ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((type) => fire(type, { clientX: x, clientY: y }));
    },
  };
}

test('只改页面本来就有、类型一样的键；后来接上的参数对象马上拿到现在的值', () => {
  const { window, sources } = page('abc:5173');
  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, '/__tune/events?for=abc%3A5173');
  const params = { gravity: 1800, name: '甲', on: false };
  const seen = [];
  window.tune(params, (now) => seen.push({ ...now }));
  sources[0].give({ gravity: 900, name: 5, extra: 1, on: true });
  assert.deepEqual(params, { gravity: 900, name: '甲', on: true });
  assert.equal(seen.length, 1);
  const more = { gravity: 0 };
  window.tune(more);
  assert.equal(more.gravity, 900);
  assert.equal(sources.length, 1, '再接一个对象不另开连接');
});

test('文件里没有了、类型变了的，页面回到它自己原来的数；没套过的、页面自己后来改的不碰', () => {
  const { window, sources } = page('abc:5173');
  const params = { gravity: 1800, speed: 5, name: '甲', on: false, left: 1 };
  const seen = [];
  window.tune(params, (now) => seen.push({ ...now }));
  const [source] = sources;
  source.give({ gravity: 900, speed: 7, name: '乙', on: true });
  source.give({ speed: 7, name: '乙', on: true });
  assert.deepEqual(params, { gravity: 1800, speed: 7, name: '乙', on: true, left: 1 });
  assert.equal(seen.at(-1).gravity, 1800, '还回去以后也叫 apply');
  source.give({ speed: 'quick', name: 3, on: true });
  assert.deepEqual(params, { gravity: 1800, speed: 5, name: '甲', on: true, left: 1 });
  // 又有了：照样跟着，原来的数还是头一回的。
  source.give({ gravity: 700, speed: 8, on: true });
  source.give({ gravity: 600, speed: 8, on: true });
  params.speed = 40; // 页面自己在改
  params.left = 9;
  source.give({ on: true });
  assert.deepEqual(params, { gravity: 1800, speed: 40, name: '甲', on: true, left: 9 });
});

test('流一断，正试着的当场回到文件里的数，没在试的停在最后的数上；断线的照手上那份接着给，换接、不再接（gone）的不再跟', async () => {
  const { window, sources, run } = page('abc:5173');
  const params = { gravity: 1800, speed: 5, on: false };
  const seen = [];
  window.tune(params, (now) => seen.push({ ...now }));
  const next = async () => {
    await run(3000);
    return sources.at(-1);
  };
  sources[0].give({ gravity: 700, on: true });
  sources[0].listeners.gone();
  assert.deepEqual(params, { gravity: 700, speed: 5, on: true });

  // 试着的里多一个文件里没有的键：回到页面自己的数。
  let source = await next();
  source.give({ gravity: 2600, speed: 9, on: true }, 1, { gravity: 700, on: true });
  assert.deepEqual(params, { gravity: 2600, speed: 9, on: true });
  source.listeners.gone();
  assert.deepEqual(params, { gravity: 700, speed: 5, on: true });
  assert.deepEqual(seen.at(-1), params, '退回也叫 apply');
  const late = { gravity: 1 };
  window.tune(late);
  assert.equal(late.gravity, 1, '不跟了，后来登记的不给值');

  // 试完了的（后来那次不带 calm）不退。
  source = await next();
  source.give({ gravity: 2600, on: true }, 1, { gravity: 700, on: true });
  source.give({ gravity: 2000, on: true }, 2);
  source.listeners.gone();
  assert.equal(params.gravity, 2000);

  // 断线：一样退回，后来登记的拿退回的那份；再连上来照旧拿最新的。
  source = await next();
  source.give({ gravity: 2600, on: true }, 3, { gravity: 700, on: true });
  source.onerror();
  assert.equal(params.gravity, 700);
  const joined = { gravity: 1 };
  window.tune(joined);
  assert.equal(joined.gravity, 700);
  source = await next();
  source.give({ gravity: 2600, on: true }, 3, { gravity: 700, on: true });
  assert.deepEqual([params.gravity, joined.gravity], [2600, 2600]);
  source.give({ gravity: 900, on: true }, 4);
  source.onerror();
  assert.equal(params.gravity, 900, '没在试的不动');
});

test('试着的时候断了线：当场退回文件里的数；这当口换接、不再接的停在那儿，还接着的再连上来又拿到试着的', async (t) => {
  const [FILE, OTHER] = ['aaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbb'];
  const live = createLivePort({ stateDir: await tempDir('coda-artifacts-live-'), port: 0, known: async () => true });
  t.after(() => live.close());
  await live.ensure();
  const port = Number(new URL(live.link(FILE)).port);
  for (const [leave, next, after] of [[() => live.allow(OTHER, 5173), 'gone', 1800], [() => live.deny(FILE, 5173), 'gone', 1800], [() => {}, 'message', 2600]]) {
    await live.allow(FILE, 5173);
    live.set(FILE, { gravity: 2600 }, { gravity: 1800 });
    const { window, sources, run } = page(await targetOf(port));
    const params = { gravity: 1 };
    window.tune(params);
    /** 把转发口真发来的，照先后交给页面现在的那条连接。 */
    const hear = async (name) => {
      const source = sources.at(-1);
      const stream = listen(port, decodeURIComponent(source.url.split('for=')[1]));
      await waitFor(() => stream.events.some((one) => one.event === name), name);
      for (const { event, data } of stream.events) event === 'message' ? source.onmessage({ data: JSON.stringify(data) }) : source.tell(event, data);
      return stream;
    };
    const stream = await hear('message');
    assert.equal(params.gravity, 2600);

    stream.close();
    sources.at(-1).onerror();
    await waitFor(() => live.state(FILE).pages === 0, '转发口知道它走了');
    await leave();
    assert.equal(params.gravity, 1800);
    await run(2000);
    assert.equal(sources.length, 2);
    await hear(next);
    assert.equal(params.gravity, after);
  }
});

test('写字段时报错的那一个不连累别的：换走时别的只退回一次，再连上来收到 gone 不再套；错记进上报', async () => {
  const { window, sources, run, console, reports } = page('abc:5173');
  const seen = [];
  window.tune({ gravity: 1 }, (now) => seen.push(now.gravity));
  let held = 1;
  window.tune({ get gravity() { return held; }, set gravity(value) { if (value === 1800) throw new Error('不收'); held = value; } }, () => seen.push('第二个'));
  sources[0].tell('screen', { key: 'k1' });
  sources[0].give({ gravity: 2600 }, 1, { gravity: 1800 });
  assert.deepEqual(seen, [2600, '第二个']);

  // 监听里漏出来的错，浏览器只记一句，流照样断。
  const gone = (source) => {
    try {
      source.listeners.gone();
    } catch (error) {
      console.error(error);
    }
    if (!source.closed) source.onerror();
  };
  gone(sources[0]);
  await run(3000);
  gone(sources[1]);
  assert.deepEqual(seen, [2600, '第二个', 1800]);
  assert.equal(console.errors.length, 1);

  await run(3000);
  sources[2].tell('screen', { key: 'k2' });
  sources[2].give({ gravity: 1800 }, 2);
  await run(200);
  assert.deepEqual([reports.at(-1).body.applied, reports.at(-1).body.failed], [2, '不收']);
});

test('页面把自己的字段删了、换了类型、写了取整的 set：还的时候不添乱；同一个对象接两次也还得对', () => {
  const { window, sources } = page('abc:5173');
  let held = 10;
  const params = { a: 1, b: 2, get c() { return held; }, set c(value) { held = Math.round(value); } };
  window.tune(params);
  sources[0].give({ a: 5, b: 6, c: 3.4 });
  window.tune(params);
  assert.deepEqual([params.a, params.b, params.c], [5, 6, 3]);
  delete params.a;
  params.b = '字';
  sources[0].give({});
  assert.deepEqual([Object.hasOwn(params, 'a'), params.b, params.c], [false, '字', 10]);
  const twice = { a: 1 };
  window.tune(twice);
  sources[0].give({ a: 5 });
  window.tune(twice);
  sources[0].give({ a: 6 });
  sources[0].give({});
  assert.equal(twice.a, 1);
});

test('随机：套、删、换类型、页面自己改，和「每个字段记着自己那份、盖着文件那份」的笨办法一样', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const { int, pick } = random(seed);
    const { window, sources } = page('abc:5173');
    const params = { a: 1, b: 2, c: '三' };
    const own = { ...params }; // 页面自己的那份
    const over = {}; // 盖在上面的
    window.tune(params);
    for (let act = 0; act < 25; act += 1) {
      if (int(4) === 0) {
        const name = pick(['a', 'b', 'c']);
        const value = pick([1000 + act, `页${act}`]);
        params[name] = value;
        own[name] = value;
        delete over[name];
        // 原来的数：同一类型时还是头一回的那个，页面改过的只在它停着时不碰。这里只查它停着的。
        sources[0].give(Object.fromEntries(['a', 'b', 'c'].filter((one) => one !== name && one in over).map((one) => [one, over[one]])));
        assert.equal(params[name], value, `种子 ${seed}`);
      } else {
        const file = Object.fromEntries(['a', 'b', 'c', 'd'].filter(() => int(3) > 0).map((name) => [name, pick([act, `字${act}`])]));
        sources[0].give(file);
        for (const name of ['a', 'b', 'c']) {
          if (typeof file[name] === typeof own[name]) over[name] = file[name];
          else delete over[name];
        }
      }
      assert.deepEqual(params, { ...own, ...over }, `种子 ${seed} 第 ${act} 步`);
    }
  }
});

test('重新载入、换接别的、断线之后再连', async () => {
  const { window, sources, reloads, run } = page('abc:5173');
  const params = { gravity: 1 };
  window.tune(params);
  sources[0].listeners.reload();
  assert.equal(reloads(), 1);
  sources[0].listeners.gone();
  assert.equal(sources[0].closed, true);
  await run(2900);
  assert.equal(sources.length, 1);
  await run(100);
  assert.equal(sources.length, 2);
  sources[1].onerror();
  assert.equal(sources[1].closed, true);
  await run(2000);
  assert.equal(sources.length, 3);
  sources[2].give({ gravity: 2 });
  assert.equal(params.gravity, 2);
});

test('没接着哪一个时拿到的脚本什么都不连', () => {
  const { window, sources } = page(null);
  window.tune({ a: 1 });
  assert.equal(sources.length, 0);
});

test('编号里的字拼不出脚本来', () => {
  assert.doesNotMatch(clientScript('</script><script>alert(1)'), /<\/script>/);
});

/** 一个平放着的假元素。 */
const box = (x, y, width, height, more = {}) => {
  const rect = { left: x, top: y, right: x + width, bottom: y + height, width, height };
  const element = {
    nodeType: 1, offsetWidth: width, offsetHeight: height, parentElement: null, getClientRects: () => [rect], getBoundingClientRect: () => rect,
    contains(other) { for (let at = other; at; at = at.parentElement) if (at === element) return true; return false; }, ...more,
  };
  return element;
};
const within = (rect, x, y) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
const last = (list) => list.at(-1);
const ringOf = ({ layers }) => {
  const style = layers.find((one) => 'data-tune-ring' in one.attributes)?.style.cssText;
  if (!style) return null;
  const [left, top, width, height] = ['left', 'top', 'width', 'height'].map((name) => Number(new RegExp(`${name}:([-\\d.e]+)px`).exec(style)[1]));
  return { left, top, right: left + width, bottom: top + height };
};

test('往回报：用上了哪一次、没认出哪些、登记了什么；中间的只留最新，最后一次必报；登记表报到了就不再带', async () => {
  const one = page('abc:5173');
  const [source] = one.sources;
  source.give({ gravity: 900, coyote: 1 }, 7);
  await one.run(1000);
  assert.equal(one.reports.length, 0, '还没有编号，不报');
  source.tell('screen', { key: 'k1' });
  await one.run(200);
  assert.deepEqual(one.reports[0], { url: '/__tune/report?key=k1', method: 'POST', type: 'application/json', status: 204, body: { applied: 7, failed: null, tuned: false, hidden: false, missing: ['gravity', 'coyote'], parts: [] } });

  one.window.tune({ gravity: 1, coyote: 'x' });
  one.window.tune.part('主角', { params: ['gravity'], box: () => null });
  for (let seq = 8; seq <= 40; seq += 1) {
    source.give({ gravity: seq, coyote: 1 }, seq);
    await one.run(16);
  }
  await one.run(1000);
  assert.ok(one.reports.length <= 6, `拖了半秒，报了 ${one.reports.length - 1} 次`);
  assert.equal(last(one.reports).body.applied, 40);
  assert.deepEqual(last(one.reports).body.missing, ['coyote'], '类型对不上也算没认出');
  assert.deepEqual(one.reports.filter((report) => report.body.parts?.length).map((report) => report.body.parts), [[{ name: '主角', keys: ['gravity'] }]]);

  // 每一帧都重新登记一遍：不多报。
  const count = one.reports.length;
  for (let i = 0; i < 100; i += 1) {
    one.window.tune.part('主角', { params: ['gravity'], box: () => null });
    await one.run(16);
  }
  assert.equal(one.reports.length, count);

  // 断线重连是新的一代：从头报一遍。
  source.onerror();
  await one.run(2000);
  last(one.sources).tell('screen', { key: 'k2' });
  await one.run(200);
  assert.equal(last(one.reports).url, '/__tune/report?key=k2');
  assert.deepEqual([last(one.reports).body.applied, last(one.reports).body.parts], [null, [{ name: '主角', keys: ['gravity'] }]]);
});

test('太勤（429）、没送到的过一会儿补报；一个 apply 出错会报，不连累后面的，下一次好了就清掉', async () => {
  let status = 429;
  const one = page('abc:5173', { reply: () => status });
  const [source] = one.sources;
  source.tell('screen', { key: 'k' });
  let bad = true;
  const seen = [];
  one.window.tune({ gravity: 1 }, () => { if (bad) throw new Error('没有这张图'); });
  one.window.tune({ gravity: 1 }, (now) => seen.push(now.gravity));
  source.give({ gravity: 2 }, 1);
  await one.run(200);
  assert.equal(one.reports.length, 1);
  status = 204;
  await one.run(1000);
  assert.equal(one.reports.length, 2);
  assert.deepEqual([last(one.reports).body.applied, last(one.reports).body.failed], [1, '没有这张图']);
  assert.deepEqual(seen, [2]);
  assert.equal(one.console.errors.length, 1);
  bad = false;
  source.give({ gravity: 3 }, 2);
  await one.run(200);
  assert.deepEqual([last(one.reports).body.applied, last(one.reports).body.failed], [2, null]);
});

test('要选了：这一下整个拦住，答从上到下的名字，在点中的框上描一圈；下一次点按照常', async () => {
  const canvas = box(10, 20, 200, 100, { width: 400, height: 200, style: { borderLeftWidth: '0px' } });
  const title = box(0, 0, 300, 60);
  const one = page('abc:5173', { stackAt: (x, y) => [title, canvas].filter((element) => within(element.getBoundingClientRect(), x, y)) });
  const [source] = one.sources;
  source.tell('screen', { key: 'k' });
  one.window.tune.part('背景', { params: ['sky'], on: canvas, box: { x: 0, y: 0, w: 400, h: 200 } });
  one.window.tune.part('主角', { params: ['gravity'], on: canvas, box: () => ({ x: 100, y: 100, w: 40, h: 40 }) });
  one.window.tune.part('坏的', { params: [], on: canvas, box: () => { throw new Error(); } });
  one.window.tune.part('乱的', { params: [], box: () => ({ x: 'a', y: 0, w: 1, h: 1 }) });
  one.window.tune.part('标题', { params: ['title'], box: title });
  await one.run(300);
  assert.deepEqual(one.tap(70, 75), [false, false, false, false, false], '没要选时一律放过');

  source.tell('pick', { n: 3 });
  assert.equal(one.layers.length, 1, '盖上了罩子');
  assert.deepEqual(one.tap(70, 75), [true, true, true, true, true]);
  await one.run(0);
  assert.deepEqual(last(one.reports).body.hit, { n: 3, names: ['主角', '背景'] });
  assert.deepEqual(ringOf(one), { left: 57, top: 67, right: 83, bottom: 93 });
  await one.run(1000);
  assert.equal(one.layers.length, 0, '罩子和那一圈都收了');
  assert.deepEqual(one.tap(70, 75), [false, false, false, false, false]);

  source.tell('pick', { n: 4 });
  one.tap(70, 40);
  await one.run(0);
  assert.deepEqual(last(one.reports).body.hit, { n: 4, names: ['标题', '背景'] });
  await one.run(1000);
  source.tell('pick', { n: 5 });
  one.tap(290, 300);
  await one.run(0);
  assert.deepEqual(last(one.reports).body.hit, { n: 5, names: [] }, '没登记的地方');
});

test('手指点选：每一下都拦住，触屏那几种不去取消默认动作（它们是 passive 的，调了控制台会报警告）', async () => {
  const one = page('abc:5173');
  const [source] = one.sources;
  source.tell('screen', { key: 'k' });
  await one.run(300);
  source.tell('pick', { n: 1 });
  const types = ['pointerdown', 'touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup', 'click'];
  assert.deepEqual(types.map((type) => one.fire(type)), types.map(() => true));
  assert.deepEqual(one.console.errors, []);
  assert.deepEqual(one.prevented, types.filter((type) => !type.startsWith('touch')));
});

test('取消：Esc、别处取消、断线、35 秒都放开；没有 click 的那一下过一会儿也放开', async () => {
  const one = page('abc:5173');
  const [source] = one.sources;
  source.tell('screen', { key: 'k' });
  await one.run(300);
  source.tell('pick', { n: 1 });
  assert.equal(one.fire('keydown', { key: 'a' }), false, '别的键不管');
  assert.equal(one.fire('keydown', { key: 'Escape' }), true);
  assert.equal(one.fire('keyup', { key: 'Escape' }), true);
  assert.equal(one.fire('keydown', { key: 'Escape' }), false);
  await one.run(0);
  assert.deepEqual(last(one.reports).body.hit, { n: 1, stop: true });

  source.tell('pick', { n: 2 });
  source.tell('unpick', { n: 2 });
  assert.equal(one.fire('pointerdown'), false);
  source.tell('pick', { n: 3 });
  await one.run(35_000);
  assert.equal(one.fire('pointerdown'), false);
  source.tell('pick', { n: 4 });
  one.fire('pointerdown');
  one.fire('pointerup');
  await one.run(399);
  assert.equal(one.fire('click'), true);
  await one.run(100);
  assert.equal(one.fire('click'), false);
  source.tell('pick', { n: 5 });
  source.onerror();
  assert.equal(one.fire('pointerdown'), false);
  assert.equal(one.layers.filter((layer) => !('data-tune-ring' in layer.attributes)).length, 0);
});

test('点到了但没送到：重连后带着新编号补送，不用人再点一次；不再等这一次的，送一回就算', async () => {
  let status = 0;
  const one = page('abc:5173', { reply: () => (status === 0 ? Promise.reject(new Error('断了')) : status) });
  one.sources[0].tell('screen', { key: 'k1' });
  one.sources[0].tell('pick', { n: 9 });
  one.tap(1, 1);
  await one.run(0);
  one.sources[0].onerror();
  status = 204;
  await one.run(2000);
  one.sources[1].tell('screen', { key: 'k2' });
  one.sources[1].tell('pick', { n: 9 });
  await one.run(0);
  assert.equal(one.fire('pointerdown'), false, '不再拦');
  assert.deepEqual([one.reports.length, last(one.reports).url, last(one.reports).body.hit], [1, '/__tune/report?key=k2', { n: 9, names: [] }]);
  await one.run(5000);
  assert.ok(one.reports.slice(1).every((report) => report.body.hit === undefined));
});

test('上报在路上时断线重连，旧编号的 404 晚到：新编号的头一次照样报；编号没换的 404 不再送', async () => {
  const answers = [];
  const one = page('abc:5173', { reply: () => new Promise((resolve) => answers.push(resolve)) });
  one.sources[0].tell('screen', { key: 'k1' });
  one.sources[0].give({ gravity: 1 }, 1);
  await one.run(200);
  assert.equal(answers.length, 1);
  one.sources[0].onerror();
  await one.run(2000);
  one.sources[1].tell('screen', { key: 'k2' });
  one.sources[1].give({ gravity: 2 }, 2);
  await one.run(500);
  assert.equal(answers.length, 1, '一次只有一个在路上');
  answers[0](404);
  await one.run(500);
  assert.equal(answers.length, 2, '新编号的报上去了');
  answers[1](404);
  await one.run(5000);
  assert.deepEqual([one.reports.map((report) => [report.url.split('=')[1], report.body.applied]), answers.length], [[['k1', 1], ['k2', 2]], 2]);
});

test('正文放不下时少报几样，不超过上限', async () => {
  const one = page('abc:5173');
  one.sources[0].tell('screen', { key: 'k' });
  for (let i = 0; i < 200; i += 1) one.window.tune.part(`东西${i}`, { params: Array.from({ length: 20 }, (_, n) => `很长的参数名${'长'.repeat(20)}${n}`), box: null });
  await one.run(200);
  const { body } = one.reports[0];
  assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 60_000);
  assert.ok(body.parts.length > 0 && body.parts.length < 200);
});

test('随机：叠着的画布（带缩放、边框）、元素、浮着的框，点到的和照先后画一遍的笨办法一致；描的那一圈包着点的地方', async () => {
  let seed = 20261224;
  const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const int = (from, to) => from + Math.floor(random() * (to - from + 1));
  let several = 0;
  let empty = 0;
  for (let round = 0; round < 400; round += 1) {
    // 从下到上的几层：画布，或元素（可能套着一个里层的）。
    const layers = Array.from({ length: int(1, 4) }, () => {
      const at = [int(0, 40), int(0, 40), int(40, 160), int(40, 160)];
      if (random() < 0.5) {
        const border = int(0, 4);
        return { canvas: box(...at, { width: int(10, 500), height: int(10, 500), style: { borderLeftWidth: `${border}px`, borderTopWidth: `${border}px`, borderRightWidth: '0px', borderBottomWidth: '0px' } }), border };
      }
      const outer = box(...at);
      const inner = random() < 0.5 ? box(at[0] + int(-5, 20), at[1] + int(-5, 20), int(5, 60), int(5, 60), { parentElement: outer }) : null;
      return { outer, inner };
    });
    const elements = layers.flatMap((layer) => (layer.canvas ? [layer.canvas] : [layer.outer, layer.inner].filter(Boolean)));
    const one = page('abc:5173', { stackAt: (x, y) => elements.filter((element) => within(element.getBoundingClientRect(), x, y)).reverse() });
    one.sources[0].tell('screen', { key: 'k' });
    // 登记：画布里的带 z、同名多处；元素直接给；没给 on 的是浮在最上面的。
    const paints = []; // 笨办法：{ name, layer, inside, z, order, index, rect }
    const total = int(1, 9);
    for (let order = 0; order < total; order += 1) {
      const name = `东西${order}`;
      const layer = int(0, layers.length); // 等于层数的是浮着的
      const target = layers[layer];
      if (target && !target.canvas) {
        const inside = target.inner && random() < 0.5 ? 1 : 0;
        const element = inside ? target.inner : target.outer;
        one.window.tune.part(name, { params: [], box: random() < 0.5 ? element : () => [null, element] });
        paints.push({ name, layer, inside, z: 0, order, index: 1, rect: element.getBoundingClientRect() });
        continue;
      }
      const boxes = Array.from({ length: int(1, 3) }, () => ({ x: int(-20, 80), y: int(-20, 80), w: int(1, 300), h: int(1, 300), ...(random() < 0.5 ? { z: int(-2, 2) } : {}) }));
      one.window.tune.part(name, { params: [], ...(target ? { on: target.canvas } : {}), box: () => boxes });
      boxes.forEach((given, index) => {
        let rect = { left: given.x, top: given.y, right: given.x + given.w, bottom: given.y + given.h };
        if (target) {
          const own = target.canvas.getBoundingClientRect();
          const toX = (x) => own.left + target.border + (x / target.canvas.width) * (own.width - target.border);
          const toY = (y) => own.top + target.border + (y / target.canvas.height) * (own.height - target.border);
          rect = { left: toX(rect.left), top: toY(rect.top), right: toX(rect.right), bottom: toY(rect.bottom), clip: own };
        }
        paints.push({ name, layer, inside: 0, z: given.z ?? 0, order, index, rect });
      });
    }
    const [x, y] = [int(0, 130) + 0.37, int(0, 130) + 0.41];
    const painted = [];
    // 从下往上画一遍：层、里外、z、登记先后、第几个框。
    for (const paint of paints.toSorted((a, b) => a.layer - b.layer || a.inside - b.inside || a.z - b.z || a.order - b.order || a.index - b.index)) {
      if (within(paint.rect, x, y) && (!paint.rect.clip || within(paint.rect.clip, x, y))) painted.push(paint.name);
    }
    const expected = [...new Set(painted.reverse())];
    one.sources[0].tell('pick', { n: 1 });
    one.tap(x, y);
    await one.run(0);
    assert.deepEqual(last(one.reports).body.hit.names, expected, `第 ${round} 轮`);
    const ring = ringOf(one);
    assert.equal(ring !== null, expected.length > 0);
    if (ring) assert.ok(paints.some((paint) => paint.name === expected[0] && within(paint.rect, x, y) && Math.abs(paint.rect.left - 3 - ring.left) < 1e-6 && Math.abs(paint.rect.bottom + 3 - ring.bottom) < 1e-6), '描的是点中的那一处');
    if (expected.length > 1) several += 1;
    if (expected.length === 0) empty += 1;
  }
  assert.ok(several > 80 && empty > 20, `叠着的 ${several} 轮，空的 ${empty} 轮`);
});
