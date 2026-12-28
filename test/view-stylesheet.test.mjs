// 编辑器样式表的开关和载入。WebKit 里改 `<link>` 的 media 属性要过几百毫秒才生效，无头 Chrome 当场生效、量不出来，所以在这里钉住：
// 载入了的样式表只改样式表对象。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { showStyle, styled } from '../plugin/view/host/stylesheet.mjs';

test('开关载入了的样式表不碰 link 的 media 属性', () => {
  const style = { media: 'not all', sheet: { media: { mediaText: 'not all' } } };
  showStyle(style, true);
  assert.deepEqual([style.media, style.sheet.media.mediaText], ['not all', 'all']);
  showStyle(style, false);
  assert.deepEqual([style.media, style.sheet.media.mediaText], ['not all', 'not all']);
});

test('还没载入的只能改属性', () => {
  const style = { media: '', sheet: null };
  showStyle(style, false);
  assert.equal(style.media, 'not all');
  showStyle(style, true);
  assert.equal(style.media, 'all');
});

test('等样式表：载入了、到时限都放行；没取到就抛错', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const states = [];
  const [loads, fails, hangs] = [new EventTarget(), new EventTarget(), new EventTarget()];
  fails.href = 'x.css';
  for (const [name, style] of [['load', loads], ['error', fails], ['limit', hangs]]) styled(style, 100).then(() => states.push(name), (error) => states.push(error.message));
  const turn = () => new Promise((done) => setImmediate(done));
  await turn();
  assert.deepEqual(states, []);
  loads.dispatchEvent(new Event('load'));
  fails.dispatchEvent(new Event('error'));
  await turn();
  assert.deepEqual(states, ['load', '编辑器样式载入失败：x.css']);
  t.mock.timers.tick(100);
  await turn();
  assert.deepEqual(states, ['load', '编辑器样式载入失败：x.css', 'limit']);
});
