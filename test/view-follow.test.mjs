// 助手在画面外加了东西（editor-kit/src/follow.ts 的 added，whiteboard-editor 的 services/follow-agent.ts 接上）：只提示、不动画面，人点了才过去。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const { createFollower, shownIn, viewOf } = await editorSource()('editor-kit/src/follow');

/** 假的时钟、画面和白板。 */
function world({ zoom = 1, floor = 0.6875 } = {}) {
  const w = { now: 0, timers: [], boxes: new Map(), camera: { x: 0, y: 0, zoom }, went: 0, screen: { w: 1000, h: 600 } };
  w.follower = createFollower({
    now: () => w.now,
    after(ms, run) {
      const timer = { at: w.now + ms, run };
      w.timers.push(timer);
      return () => { w.timers = w.timers.filter((one) => one !== timer); };
    },
    boxes: () => new Map(w.boxes),
    minor: (key) => key.startsWith('~'),
    screen: () => w.screen,
    camera: () => w.camera,
    go: (camera) => { if (!w.glides) w.camera = camera; w.went += 1; },
    halt() {},
    get minZoom() { return Math.min(floor, w.camera.zoom); },
  });
  w.wait = (ms) => {
    for (const end = w.now + ms; ;) {
      const next = w.timers.filter((one) => one.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) { w.now = end; return; }
      w.now = next.at;
      w.timers = w.timers.filter((one) => one !== next);
      next.run();
    }
  };
  w.add = (key, x, y, size = 100) => { w.boxes.set(key, { x, y, w: size, h: size }); w.follower.remoteChanged(); w.follower.added([key]); };
  w.move = (x, y, to = w.camera.zoom) => { w.camera = { x, y, zoom: to }; w.follower.viewChanged(); };
  return w;
}
const of = ({ follower }) => { const { following, unseen, edge } = follower.state(); return { following, unseen, edge }; };

test('助手闲着时头一次加，落在画面外就记一个；画面不动，过多久都不动', () => {
  const w = world();
  w.add('a', 3000, 100);
  assert.deepEqual(of(w), { following: false, unseen: 1, edge: 'e' });
  w.wait(300_000);
  w.add('b', 3000, 400);
  w.wait(300_000);
  assert.deepEqual(of(w), { following: false, unseen: 2, edge: 'e' });
  assert.equal(w.went, 0);
});

test('加在看得见的地方不提示；自己挪过去看到了，提示就没了', () => {
  const w = world();
  w.add('a', 100, 100);
  assert.equal(of(w).unseen, 0);
  w.add('b', 100, 2000);
  assert.deepEqual(of(w), { following: false, unseen: 1, edge: 's' });
  w.move(0, -1900);
  assert.equal(of(w).unseen, 0);
  w.move(0, 0);
  assert.equal(of(w).unseen, 0, '看过的不再提示');
});

test('点了才过去，过去以后不算跟着，再加也不动', () => {
  const w = world();
  w.add('a', 3000, 100);
  w.follower.show();
  assert.equal(w.went, 1);
  assert.ok(shownIn(w.boxes.get('a'), viewOf(w.camera, w.screen)));
  assert.deepEqual([of(w).following, of(w).unseen], [false, 0]);
  w.add('b', -9000, 100);
  w.wait(300_000);
  assert.equal(w.went, 1);
  assert.deepEqual(of(w), { following: false, unseen: 1, edge: 'w' });
});

test('正滑过去的时候也不说在跟随，也不再提示正要去看的', () => {
  const w = world();
  w.add('a', 3000, 100);
  w.glides = true;
  w.follower.show();
  assert.deepEqual([w.went, of(w).following, of(w).unseen], [1, false, 0]);
});

test('过去时不缩到看不清；人本来就缩得更小的，保持原样', () => {
  for (const [zoom, least] of [[1, 0.6875], [0.7, 0.6875], [0.2, 0.2]]) {
    const w = world({ zoom });
    for (let n = 0; n < 6; n += 1) w.add(`k${n}`, 20_000 + n * 5000, 100);
    for (let n = 0; n < 6; n += 1) {
      w.follower.show();
      assert.ok(w.camera.zoom >= least - 1e-9 && w.camera.zoom <= zoom + 1e-9, `${w.camera.zoom}`);
      w.wait(3000);
    }
    assert.equal(of(w).unseen, 0, '一次放不下就一处一处看完');
  }
});

test('收起以后不再提那几个；删掉的不算', () => {
  const w = world();
  w.add('a', 3000, 100);
  w.follower.dismiss();
  assert.equal(of(w).unseen, 0);
  w.add('b', 3000, 100);
  w.add('c', 3000, 400);
  w.boxes.delete('b');
  w.follower.remoteChanged();
  assert.equal(of(w).unseen, 1);
});

test('随机：提示的数和笨办法数的一样，不点画面就不动', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const { next, int, pick } = random(seed);
    const w = world();
    const waiting = new Set(); // 加了还没看到的
    const look = () => { for (const key of waiting) if (!w.boxes.has(key) || shownIn(w.boxes.get(key), viewOf(w.camera, w.screen))) waiting.delete(key); };
    let went = 0;
    for (let n = 0; n < 60; n += 1) {
      const roll = next();
      if (roll < 0.45) {
        const key = `${next() < 0.2 ? '~' : ''}k${n}`;
        waiting.add(key);
        w.add(key, int(6000) - 3000, int(6000) - 3000, 40 + int(400));
      } else if (roll < 0.7) w.move(int(6000) - 3000, int(6000) - 3000, 0.3 + next());
      else if (roll < 0.8 && w.boxes.size > 0) {
        w.boxes.delete(pick([...w.boxes.keys()]));
        w.follower.remoteChanged();
      } else if (roll < 0.85) { w.follower.dismiss(); waiting.clear(); }
      else if (roll < 0.9) w.follower.touched();
      else if (roll < 0.95 && of(w).unseen > 0) { w.follower.show(); went += 1; w.wait(3000); }
      else w.wait(int(5000));
      look();
      const main = [...waiting].filter((key) => !key.startsWith('~')).length;
      assert.equal(of(w).unseen, main || waiting.size, `种子 ${seed} 第 ${n} 步`);
      assert.equal(of(w).following, false);
      assert.equal(w.went, went, `种子 ${seed} 第 ${n} 步：没点就动了`);
    }
  }
});
