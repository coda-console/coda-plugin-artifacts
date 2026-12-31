// 能不能改，问文档用着的那张原图（docs/module-api.md 第 22、23 节）：真的图、真的算图进程。
import assert from 'node:assert/strict';
import { readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { imageEnv } from './support/image-env.mjs';
import { flatWebp, pngOf } from './support/image-files.mjs';
import { random } from './support/random.mjs';

const wave = (w, h) => Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) & 255));
const png = (w, h, seed, extra = []) => pngOf({ w, h, bits: 8, type: 6, samples: wave(w, h), extra }, random(seed));
const INVERT = { op: 'set', path: 'layers/all', data: { kind: 'adjust', name: '反相', adjust: { type: 'invert' } } };
const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 };

/**
 * 数着出图几回；`rule.as(字节, 认出来的)`：换一版插件认得不一样（更严、更松）。
 * 打开 `name`，回答台子和一个能关掉再起的缓冲层。
 */
async function begin(t, name, bytes) {
  const rule = { as: (given, parsed) => parsed, renders: 0 };
  const env = await imageEnv(t, { [name]: bytes }, {
    adapt: (format) => ({
      ...format,
      parse: (given) => rule.as(given, format.parse(given)),
      render: (...args) => {
        rule.renders += 1;
        return format.render(...args);
      },
    }),
  });
  await env.open();
  let { buffer } = env;
  t.after(() => buffer.close().catch(() => {}));
  const id = env.id;
  const it = {
    ...env,
    rule,
    get buffer() { return buffer; },
    // 照助手的写：新层的 place、by 由模块填。
    write: (writes) => buffer.write(id, writes, { actor: 'agent', session: 's1', waitForLanding: false }),
    restore: (version) => buffer.restore(id, { version, actor: 'person' }),
    async settle() {
      await buffer.flush(id);
      const { problem, saved, documents } = await buffer.snapshot(id);
      return { problem: problem?.message ?? null, saved, layers: documents.map(({ path }) => path).filter((path) => path.startsWith('layers/')) };
    },
    async put(next) {
      await writeFile(env.file, next);
      const later = new Date(Date.now() + 5000);
      await utimes(env.file, later, later);
      await buffer.snapshot(id, { checkDisk: true });
    },
    async restart() {
      await buffer.close().catch(() => {});
      buffer = createBuffer({ host: env.host, state: env.state, matter: env.matter, ...OPTIONS });
      await buffer.open({ session: 's1', path: name });
    },
    mode: async () => (await stat(env.file)).mode & 0o777,
  };
  return it;
}

for (const [what, name, only, plain] of [
  ['动图 PNG', '动.png', () => png(60, 40, 1, [['acTL', Buffer.alloc(8)]]), () => png(30, 20, 2)],
  ['有一边 16384 的 WebP', '长.webp', () => flatWebp(16_384, 16), () => flatWebp(100, 16)],
]) {
  test(`${what}换成能改的、再恢复回去：磁盘上就是第 1 版的字节，只能看；再加一层不收；恢复回第 2 版照旧能改`, async (t) => {
    const first = only(), second = plain(), env = await begin(t, name, first);
    const why = headOf(first).viewOnly.message;
    assert.deepEqual(await env.settle(), { problem: why, saved: true, layers: ['layers/photo'] });
    await env.put(second);
    assert.equal((await env.settle()).problem, null);
    await env.restore(1);
    assert.deepEqual(await env.settle(), { problem: why, saved: true, layers: ['layers/photo'] });
    assert.deepEqual(await env.disk(), first);
    await assert.rejects(env.write([INVERT]), { code: 'read_only', message: why });
    // 页面上人做的动作过同一道关。
    const hide = { session: 's1', writeId: 'w1', stack: 'a', src: sha256(first), action: { do: 'hide', layer: 'photo', hidden: true } };
    await assert.rejects(env.buffer.act(env.id, hide), { code: 'read_only', message: why });
    await env.restart();
    assert.deepEqual([await env.settle(), await env.disk()], [{ problem: why, saved: true, layers: ['layers/photo'] }, first]);
    await assert.rejects(env.write([INVERT]), { code: 'read_only' });
    await env.restore(2);
    assert.deepEqual(await env.settle(), { problem: null, saved: true, layers: ['layers/photo'] });
    assert.deepEqual([await env.disk(), env.rule.renders], [second, 0]);
    await env.write([INVERT]);
    assert.deepEqual(await env.settle(), { problem: null, saved: true, layers: ['layers/all', 'layers/photo'] });
    assert.notDeepEqual(await env.disk(), second);
    assert.equal(env.rule.renders, 1);
  });
}

test('能改的图恢复到没动过的那一版：原样那份字节放回去，一次都不叫出图，文件权限和画出来的一样', async (t) => {
  const first = png(30, 20, 3), env = await begin(t, '图.png', first);
  await env.write([INVERT]);
  await env.settle();
  const made = [env.rule.renders, await env.mode()];
  await env.restore(1);
  assert.deepEqual(await env.settle(), { problem: null, saved: true, layers: ['layers/photo'] });
  assert.deepEqual([await env.disk(), env.rule.renders, await env.mode()], [first, ...made]);
  assert.equal(made[0], 1);
});

test('磁盘上是我们自己存的成品、原图后来认成只能看：不收新的改动，恢复到没动过的那一版放回原图', async (t) => {
  const first = png(30, 20, 4), env = await begin(t, '图.png', first);
  await env.write([INVERT]);
  await env.settle();
  const product = await env.disk();
  env.rule.as = (given, parsed) => (sha256(given) === sha256(first) ? { ...parsed, viewOnly: { message: '这一版认它只能看', saveAs: false } } : parsed);
  await env.restart();
  assert.deepEqual(await env.settle(), { problem: '这一版认它只能看', saved: true, layers: ['layers/all', 'layers/photo'] });
  await assert.rejects(env.write([{ op: 'delete', path: 'layers/all' }, { ...INVERT, path: 'layers/more' }]), { code: 'read_only' });
  assert.deepEqual(await env.disk(), product);
  await env.restore(1);
  assert.deepEqual([await env.settle(), await env.disk()], [{ problem: '这一版认它只能看', saved: true, layers: ['layers/photo'] }, first]);
});

test('以前的版本收下过一层、没写进去的长条 WebP：看得见那一层，说没写进文件；恢复到没动过的那一版就好了', async (t) => {
  const first = flatWebp(16_384, 16), env = await begin(t, '长.webp', first);
  // 旧版当它能改：收下了，写回时算图进程不肯存。
  env.rule.as = (given, { viewOnly, ...parsed }) => parsed;
  await env.restart();
  await env.write([INVERT]);
  assert.equal((await env.settle()).saved, false);
  env.rule.as = (given, parsed) => parsed;
  await env.restart();
  const why = headOf(first).viewOnly.message;
  assert.deepEqual(await env.settle(), { problem: why, saved: false, layers: ['layers/all', 'layers/photo'] });
  assert.deepEqual(await env.disk(), first);
  await assert.rejects(env.write([{ ...INVERT, path: 'layers/more' }]), { code: 'read_only', message: why });
  await env.restore(1);
  assert.deepEqual([await env.settle(), await readFile(join(env.checkout, '长.webp'))], [{ problem: why, saved: true, layers: ['layers/photo'] }, first]);
});
