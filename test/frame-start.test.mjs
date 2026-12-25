// 隔离框里的网页起跑，页面这一侧（editor-kit 的 frame/start.ts）：一张载入完才起跑下一张；和文件里的对不上、记不上、别的页在跑、上次卡住过时怎么办。
// 和模块的记录接在一起随机用的在 cards.test.mjs，核对内容、给地址的在 pages.test.mjs，真的页面上的在测试台（harness-embed.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const { LOAD_MS, WATCH_MS, createStarter } = await editorSource()('editor-kit/src/frame/start');
const { createLeaving } = await editorSource()('editor-kit/src/frame/guards');

/** 一页：`answer` 决定模块怎么答（答得了的带上地址）；`log` 按先后记下问了什么、答了什么。 */
function page(answer = () => ({ go: true }), { frames = 'yes', hosted = true } = {}) {
  let now = 0;
  const timers = new Set();
  const log = [];
  const host = {
    frames,
    start: async (body) => {
      log.push(`记 ${body.card}=${body.key}${body.force ? '!' : ''}[${body.watching}]`);
      const said = await answer(body);
      return said.go ? { go: true, url: `框:${body.card}` } : said;
    },
    watch: async ({ watching }) => void log.push(`观察 [${watching}]`),
    pulse: async () => {},
    hold: () => { log.push('挂上'); return () => log.push('松开'); },
  };
  const starter = createStarter({
    host: async () => (hosted ? host : null), run: 'pageaaaa', tell: (id, said) => log.push(said ? `${id} ${said.how}${said.how === 'go' ? ` ${said.n} ${said.url}${said.late ? ' 晚' : ''}` : ''}` : `${id} 等`),
    clock: { now: () => now, setTimeout: (callback, ms) => { const timer = { at: now + ms, callback }; timers.add(timer); return timer; }, clearTimeout: (timer) => timers.delete(timer) },
  });
  const settle = () => new Promise((done) => setTimeout(done, 1));
  const pass = async (ms) => {
    for (const end = now + ms; ; ) {
      await settle();
      const next = [...timers].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) { now = end; return; }
      timers.delete(next);
      now = Math.max(now, next.at);
      next.callback();
    }
  };
  /** `id` 这一处要跑；内容不给就和 `id` 同名。 */
  const want = (id, key = id) => starter.want(id, key, () => ({ card: id }));
  /** 整个页面停了 `ms`：钟走了，计时器一个也没轮到。 */
  const freeze = (ms) => { now += ms; };
  return { starter, want, log, pass, freeze, take: () => log.splice(0) };
}

test('一张载入完才起跑下一张；稳定以后划掉、松开连接', async () => {
  const { starter, want, pass, take } = page();
  want('a');
  want('b');
  await pass(1000);
  assert.deepEqual(take(), ['挂上', '记 a=a[]', 'a go 1 框:a'], 'b 还没轮到');
  starter.loaded('a');
  await pass(0);
  assert.deepEqual(take(), ['记 b=b[a]', 'b go 2 框:b']);
  starter.loaded('b');
  await pass(WATCH_MS + 1000);
  assert.deepEqual(take(), ['观察 [a,b]', '观察 [b]', '观察 []', '松开']);
});

test('两处内容一样：各要各的地址，在观察的只报一个指纹', async () => {
  const { starter, want, pass, take } = page();
  want('a', 'same');
  want('b', 'same');
  await pass(100);
  starter.loaded('a');
  await pass(100);
  starter.loaded('b');
  await pass(100);
  assert.deepEqual(take(), ['挂上', '记 a=same[]', 'a go 1 框:a', '记 b=same[same]', 'b go 2 框:b', '观察 [same]']);
});

test('撤下来再回来从头起跑；正在起跑、在观察的撤下来，记着的跟着划掉，让出位置', async () => {
  const { starter, want, pass, take } = page();
  want('a');
  want('b');
  await pass(100);
  take();
  starter.drop('a');
  await pass(100);
  assert.deepEqual(take(), ['a 等', '记 b=b[]', 'b go 2 框:b'], '不等它载入');
  starter.loaded('b');
  starter.drop('b');
  await pass(100);
  assert.deepEqual(take().at(-1), '观察 []');
  want('a');
  await pass(100);
  assert.ok(take().includes('a go 3 框:a'));
});

test('还没回答就撤下来：等有了回答再划掉，不留一笔没人管的', async () => {
  let reply;
  const { starter, want, pass, take } = page(() => new Promise((done) => { reply = done; }));
  want('a');
  await pass(100);
  starter.drop('a');
  await pass(100);
  assert.deepEqual(take(), ['挂上', '记 a=a[]', 'a 等']);
  reply({ go: true });
  await pass(2000);
  assert.deepEqual(take(), ['观察 []', '松开']);
});

test('一直载入不完的不占着位置，后面的照样起跑', async () => {
  const { want, pass, take } = page();
  want('a');
  want('b');
  await pass(10_000);
  assert.ok(take().includes('b go 2 框:b'));
});

test('和文件里的对不上：过一会儿再问，不挡后面的，几次以后说一声还没存上；存上了就跑', async () => {
  let saved = false;
  const { starter, want, pass, take } = page(({ card }) => (card !== 'a' || saved ? { go: true } : { go: false, changed: true }));
  want('a');
  want('b');
  await pass(10);
  assert.deepEqual(take(), ['挂上', '记 a=a[]', '记 b=b[]', 'b go 1 框:b']);
  starter.loaded('b');
  await pass(1000);
  assert.equal(take().some((one) => /^a /.test(one)), false, '刚打完字的那一下什么也不说');
  await pass(10_000);
  const said = take();
  assert.equal(said.filter((one) => one === 'a unsaved').length, 1);
  assert.ok(said.filter((one) => one.startsWith('记 a')).length < 8, '越问越稀');
  saved = true;
  await pass(6000);
  assert.ok(take().includes('a go 2 框:a'));
});

test('换了内容：旧的那份不再问', async () => {
  const { starter, want, pass, take } = page(({ key }) => (key === '旧' ? { go: false, changed: true } : { go: true }));
  want('a', '旧');
  await pass(100);
  want('a', '新');
  await pass(100);
  starter.loaded('a');
  await pass(20_000);
  const asked = take().filter((one) => one.startsWith('记'));
  assert.deepEqual(asked, ['记 a=旧[]', '记 a=新[]']);
});

test('给了地址却没有内容：收掉框再起跑，三次都没有就不再试', async () => {
  const { starter, want, pass, take } = page();
  want('a');
  await pass(100);
  starter.empty('a');
  await pass(1000);
  assert.deepEqual(take().filter((one) => one.startsWith('a')), ['a go 1 框:a', 'a 等', 'a go 2 框:a']);
  starter.empty('a');
  await pass(3000);
  starter.empty('a');
  await pass(60_000);
  assert.deepEqual(take().filter((one) => one.startsWith('a')), ['a 等', 'a go 3 框:a', 'a empty']);
});

test('上次没跑完的先不跑，不挡后面的；点「仍要运行」带着强制再问，同一份内容的另一处跟着跑', async () => {
  let stuck = true;
  const { starter, want, pass, take } = page(({ key, force }) => {
    if (key === '坏' && force) stuck = false;
    return { go: key !== '坏' || !stuck };
  });
  want('a', '坏');
  want('b');
  want('c', '坏');
  await pass(100);
  starter.loaded('b');
  await pass(100);
  assert.deepEqual(take(), ['挂上', '记 a=坏[]', 'a held', '记 b=b[]', 'b go 1 框:b', '记 c=坏[b]', 'c held', '观察 [b]']);
  starter.force('a');
  starter.force('a');
  await pass(100);
  assert.deepEqual(take(), ['记 a=坏![b]', 'a go 2 框:a'], '点两下也只跑一次，另一处等它载入完');
  starter.loaded('a');
  await pass(100);
  assert.deepEqual(take(), ['记 c=坏[b,坏]', 'c go 3 框:c']);
});

test('记不上就先不跑，自己再试；别的页正在起跑时等它', async () => {
  let down = 2;
  const { want, pass, take } = page(() => { if (down-- > 0) throw new Error('断了'); return { go: true }; });
  want('a');
  await pass(500);
  assert.ok(take().includes('a offline'));
  await pass(10_000);
  assert.ok(take().includes('a go 1 框:a'));
  let first = true;
  const other = page(() => (first ? ((first = false), { go: false, wait: 3000 }) : { go: true }));
  other.want('a');
  await other.pass(2900);
  assert.equal(other.log.some((one) => /^a /.test(one)), false, '还在等，什么也不说');
  await other.pass(500);
  assert.ok(other.take().includes('a go 1 框:a'));
});

test('页面要走的那一下把记着的划掉；没走成就接着起跑', async () => {
  const { starter, want, pass, take } = page();
  want('a');
  await pass(100);
  starter.loaded('a');
  await pass(100);
  take();
  starter.leave();
  want('b');
  await pass(100);
  assert.deepEqual(take(), ['观察 []']);
  await pass(5000);
  assert.ok(take().includes('b go 2 框:b'));
});

test('这一份卸下：记着的划掉、松开连接，之后不再起跑也不再说话', async () => {
  let reply;
  const { starter, want, pass, take } = page(({ key }) => (key === 'b' ? new Promise((done) => { reply = done; }) : { go: true }));
  for (const id of ['a', 'b', 'c']) want(id);
  await pass(100);
  starter.loaded('a');
  await pass(100);
  take();
  starter.end();
  await pass(100);
  assert.deepEqual(take(), [], '等那一笔有了回答再划');
  reply({ go: true });
  want('d');
  starter.drop('a');
  await pass(60_000);
  assert.deepEqual(take(), ['观察 []', '松开']);
});

test('放不了隔离框的地方：不问模块、不记，分得出要更新客户端还是这里就不能', async () => {
  for (const [options, how] of [[{ frames: 'update' }, 'update'], [{ frames: 'no' }, 'no'], [{ hosted: false }, 'no']]) {
    const { want, pass, take } = page(undefined, options);
    want('a');
    await pass(1000);
    assert.deepEqual(take(), [`a ${how}`]);
  }
});

test('给了地址一直没动静（客户端不认了，框一声不响）：说一声，重新要一个地址；还是没有，框就留着等，让别的先起跑', async () => {
  const { starter, want, pass, take } = page();
  want('a');
  await pass(100);
  assert.deepEqual(take(), ['挂上', '记 a=a[]', 'a go 1 框:a']);
  await pass(LOAD_MS + 400);
  assert.deepEqual(take().filter((one) => !/^(?:观察|松开|挂上)/.test(one)), ['a empty', '记 a=a[]', 'a go 2 框:a 晚'], '重新要了一次');
  want('b');
  await pass(LOAD_MS + 100);
  assert.deepEqual(take(), ['记 b=b[a]', 'b go 3 框:b'], '框没收掉，位置让给了 b');
  starter.loaded('b');
  await pass(WATCH_MS + 100);
  assert.deepEqual(take(), ['观察 [a,b]', '观察 [b]', '观察 []'], '不再重来');
});

test('框里的脚本忙得整个页面停了一阵：先等它的话到，不当成没动静', async () => {
  const { starter, want, pass, freeze, take } = page();
  want('a');
  await pass(100);
  freeze(LOAD_MS * 3);
  await pass(0);
  starter.loaded('a');
  await pass(LOAD_MS);
  assert.deepEqual(take(), ['挂上', '记 a=a[]', 'a go 1 框:a', '观察 [a]']);
});

test('框又响了 load：里面还答话就没走；没人答才算跳走，接连响也只等一遍', async () => {
  const asked = [];
  let left = 0;
  const leaving = createLeaving({ ask: (n) => asked.push(n), left: () => { left += 1; }, ms: 30 });
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  leaving.loaded();
  leaving.echo(asked.at(-1));
  await wait(60);
  assert.equal(left, 0, '答了');
  leaving.loaded();
  leaving.loaded();
  leaving.echo(asked.at(-2));
  await wait(60);
  assert.equal(left, 1, '答的是跳走以前那一句');
  leaving.loaded();
  leaving.close();
  await wait(60);
  assert.equal(left, 1, '收掉以后不再说');
  assert.ok(asked.every((n) => n < 0), '和心跳的号错开');
});
