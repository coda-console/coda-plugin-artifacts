// 页面那一头的脚本（/__tune/tune.js）：在假的浏览器环境里跑它的源码。
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { clientScript } from '../plugin/lib/live/client.mjs';

function page(target) {
  const sources = [];
  const timers = [];
  let reloads = 0;
  class EventSource {
    constructor(url) {
      this.url = url;
      this.closed = false;
      this.listeners = {};
      sources.push(this);
    }
    addEventListener(name, listener) { this.listeners[name] = listener; }
    close() { this.closed = true; }
    give(values) { this.onmessage({ data: JSON.stringify({ seq: 1, values }) }); }
  }
  const window = {};
  vm.runInNewContext(clientScript(target), { window, EventSource, JSON, Object, encodeURIComponent, location: { reload: () => { reloads += 1; } }, setTimeout: (run, ms) => timers.push({ run, ms }) });
  return { window, sources, timers, reloads: () => reloads };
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

test('重新载入、换接别的、断线之后再连', () => {
  const { window, sources, timers, reloads } = page('abc:5173');
  const params = { gravity: 1 };
  window.tune(params);
  sources[0].listeners.reload();
  assert.equal(reloads(), 1);
  sources[0].listeners.gone();
  assert.equal(sources[0].closed, true);
  assert.equal(timers.at(-1).ms, 3000);
  timers.shift().run();
  assert.equal(sources.length, 2);
  sources[1].onerror();
  assert.equal(sources[1].closed, true);
  timers.shift().run();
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
