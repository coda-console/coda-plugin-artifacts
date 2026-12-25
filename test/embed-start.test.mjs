// 网页卡片起跑，编辑器这一侧（embed-start.ts）：框起不起得来只看口子到没到；一张载入完才起跑下一张；没处可记、记不上时怎么办。
// 和模块的记录接在一起随机用的在 cards.test.mjs，真的页面上的在测试台（harness-embed.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const { FRAMES_MS, WATCH_MS, askFrames, createStarter, mayRunCode, resetStarts, useFrames } = await editorSource()('whiteboard-editor/src/elements/embed-start');

test('框起不起得来：到点没说话先当起不来，什么时候说了话都改成起得来；别的窗口说的不算', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const heard = new Set();
  const frames = [];
  globalThis.window = { addEventListener: (_, hear) => heard.add(hear), removeEventListener: (_, hear) => heard.delete(hear) };
  globalThis.document = {
    createElement: () => ({ style: {}, contentWindow: {}, there: true, setAttribute() {}, remove() { this.there = false; } }),
    body: { append: (frame) => frames.push(frame) },
  };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const say = (source, data) => { for (const hear of [...heard]) hear({ source, data }); };
  const now = () => useFrames.getState().frames;

  askFrames();
  askFrames();
  assert.equal(frames.length, 1, '一页只探一次');
  assert.equal(now(), 'asking');
  t.mock.timers.tick(FRAMES_MS - 1);
  assert.equal(now(), 'asking');
  t.mock.timers.tick(1);
  assert.equal(now(), 'no');
  assert.equal(frames[0].there, true, '框留着，等它晚说');
  say({}, { boardEmbed: 'here' });
  say(frames[0].contentWindow, { boardEmbed: 'save' });
  say(frames[0].contentWindow, null);
  assert.equal(now(), 'no');
  resetStarts();
  assert.deepEqual([now(), frames[0].there, heard.size], ['asking', false, 0], '换了白板：没探到的收掉，重新探');
  askFrames();
  t.mock.timers.tick(60_000);
  assert.deepEqual([frames.length, now()], [2, 'no']);
  say(frames[1].contentWindow, { boardEmbed: 'here' });
  assert.equal(now(), 'yes');
  assert.deepEqual([frames[1].there, heard.size], [false, 0], '问完就收');
  resetStarts();
  askFrames();
  assert.deepEqual([frames.length, now()], [2, 'yes'], '探到过的不用再探');
});

/** 一页：`answers` 决定模块怎么答；`log` 按先后记下问了什么、答了什么。 */
function page(answer = () => ({ go: true }), { hosted = true } = {}) {
  let now = 0;
  const timers = new Set();
  const log = [];
  const host = {
    start: async (body) => { log.push(`记 ${body.key}${body.force ? '!' : ''}[${body.watching}]`); return answer(body); },
    watch: async ({ watching }) => void log.push(`观察 [${watching}]`),
    pulse: async () => {},
    hold: () => { log.push('挂上'); return () => log.push('松开'); },
  };
  const starter = createStarter({
    cards: async () => (hosted ? host : null), run: 'pageaaaa', tell: (key, said) => log.push(`${key} ${said}`),
    clock: { now: () => now, setTimeout: (callback, ms) => { const timer = { at: now + ms, callback }; timers.add(timer); return timer; }, clearTimeout: (timer) => timers.delete(timer) },
  });
  const settle = () => new Promise((done) => setTimeout(done, 1));
  const pass = async (ms) => {
    for (const end = now + ms; ; ) {
      await settle();
      const next = [...timers].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) { now = end; return; }
      timers.delete(next);
      now = next.at;
      next.callback();
    }
  };
  return { starter, log, pass, take: () => log.splice(0) };
}

test('一张载入完才起跑下一张；稳定以后划掉、松开连接；同一份内容只问一次', async () => {
  const { starter, pass, take } = page();
  for (const key of ['a', 'b', 'a']) starter.want(key);
  await pass(1000);
  assert.deepEqual(take(), ['挂上', '记 a[]', 'a go'], 'b 还没轮到');
  starter.loaded('a');
  await pass(0);
  assert.deepEqual(take(), ['记 b[a]', 'b go']);
  starter.loaded('b');
  await pass(WATCH_MS + 1000);
  assert.deepEqual(take(), ['观察 [a,b]', '观察 [b]', '观察 []', '松开']);
  starter.want('a');
  await pass(1000);
  assert.deepEqual(take(), []);
});

test('一直载入不完的不占着位置，后面的照样起跑', async () => {
  const { starter, pass, take } = page();
  starter.want('a');
  starter.want('b');
  await pass(10_000);
  assert.ok(take().includes('b go'));
});

test('上次没跑完的先不跑，不挡后面的；点「仍要运行」再问一次、带着强制', async () => {
  const { starter, pass, take } = page(({ key, force }) => ({ go: key !== 'a' || force === true }));
  starter.want('a');
  starter.want('b');
  await pass(100);
  assert.deepEqual(take(), ['挂上', '记 a[]', 'a held', '记 b[]', 'b go']);
  starter.loaded('b');
  starter.force('a');
  await pass(100);
  assert.deepEqual(take().filter((one) => one.includes('a')).slice(-2), ['记 a![b]', 'a go']);
});

test('记不上就先不跑，自己再试；别的页正在起跑时等它', async () => {
  let down = 2;
  const { starter, pass, take } = page(() => { if (down-- > 0) throw new Error('断了'); return { go: true }; });
  starter.want('a');
  await pass(500);
  assert.ok(take().includes('a offline'));
  await pass(10_000);
  assert.equal(take().at(-1) !== undefined && down < 0, true);
  let first = true;
  const other = page(() => (first ? ((first = false), { go: false, wait: 3000 }) : { go: true }));
  other.starter.want('a');
  await other.pass(2900);
  assert.equal(other.log.some((one) => /^a /.test(one)), false, '还在等，什么也不说');
  await other.pass(500);
  assert.ok(other.take().includes('a go'));
});

test('页面要走的那一下把记着的划掉；没走成就接着起跑', async () => {
  const { starter, pass, take } = page();
  starter.want('a');
  await pass(100);
  starter.loaded('a');
  await pass(100);
  take();
  starter.leave();
  starter.want('b');
  await pass(100);
  assert.deepEqual(take(), ['观察 []']);
  await pass(5000);
  assert.ok(take().includes('b go'));
});

test('白板卸下：记着的划掉、松开连接，之后不再起跑也不再说话', async () => {
  let reply;
  const { starter, pass, take } = page(({ key }) => (key === 'b' ? new Promise((done) => { reply = done; }) : { go: true }));
  for (const key of ['a', 'b', 'c']) starter.want(key);
  await pass(100);
  starter.loaded('a');
  await pass(100);
  take();
  starter.end();
  await pass(100);
  assert.deepEqual(take(), [], '等那一笔有了回答再划');
  reply({ go: true });
  starter.want('d');
  await pass(60_000);
  assert.deepEqual(take(), ['观察 []', '松开']);
});

test('没有这项能力的宿主没处可记，照直跑', async () => {
  const { starter, pass, take } = page(undefined, { hosted: false });
  starter.want('a');
  await pass(100);
  assert.deepEqual(take(), ['a go']);
});

test('会不会跑出东西来：宁可多认', () => {
  for (const html of ['<script>1</script>', '< SCRIPT src=x>', '<img src=x onerror="1">', '<a href="javascript:1">', '<iframe srcdoc="x">', "<b a='1'onclick=1>"]) assert.equal(mayRunCode(html), true, html);
  for (const html of ['<p>第一段</p>', '<style>b{color:red}</style><b>once = 1</b>', '']) assert.equal(mayRunCode(html), false, html);
});
