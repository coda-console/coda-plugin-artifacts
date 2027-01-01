// 写回是另写一份、改名换上去：换上去的那份带着用户文件原来的权限和附加属性（访达标签这些）；用户那份不可写的不换，说得出为什么，改动留着。
// 文字、白板走 buffer.mjs 的写回，图片、三维走 derived.mjs 的收尾（图片是真的算图进程）。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { keepTraits, xattrTool } from '../plugin/lib/files.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { SAMPLE, mockCoda, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { env as threeDEnv } from './support/three-d-env.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 };

/** 一个工作目录里一份文件，开着。`change(字)`：人改一处。 */
async function opened(t, name, make, write) {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const file = join(workspace, name);
  await make(file);
  const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
  const buffer = createBuffer({ host, state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: name });
  return {
    workspace, file, buffer, id,
    change: (words) => buffer.write(id, [write(words)], { actor: 'person', session: 's1' }),
    holds: async (words) => (await readFile(file, 'utf8')).includes(words),
  };
}

const KINDS = {
  白板: (t) => opened(t, 'a.board.json', (file) => copyFile(SAMPLE, file), (words) => ({ op: 'set', path: `elements/${words}`, data: { type: 'text', x: 0, y: 0, text: words } })),
  文档: (t) => opened(t, 'a.md', (file) => writeFile(file, '原文\n'), (words) => ({ op: 'set', path: TEXT_PATH, data: { text: `${words}\n` } })),
  图片: async (t) => {
    const wave = Array.from({ length: 8 * 8 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) & 255));
    const env = await imageEnv(t, { 'a.png': pngOf({ w: 8, h: 8, bits: 8, type: 6, samples: wave }, random(1)) });
    await env.open();
    let layers = 0;
    return {
      workspace: env.checkout, file: env.file, buffer: env.buffer, id: env.id,
      change: () => env.buffer.write(env.id, [{ op: 'set', path: `layers/n${layers += 1}`, data: { kind: 'adjust', name: '反相', adjust: { type: 'invert' } } }], { actor: 'agent', session: 's1', waitForLanding: false }),
      holds: async () => { headOf(await readFile(env.file)); return true; },
    };
  },
  三维: async (t) => {
    const b = builder();
    const mesh = b.mesh([b.shape([1, 1, 1], 12)]);
    const box = b.node({ name: 'box', mesh, translation: [-1, 0, 0] });
    b.roots(b.node({ name: 'room' }, [box, b.node({ name: 'other', mesh, translation: [1, 0, 0] })]));
    const made = b.finish();
    const env = await threeDEnv(t, { 'a.glb': glb(made.json, made.bin) });
    await env.open('a.glb');
    const id = env.id('a.glb');
    let moves = 0;
    return {
      workspace: env.checkout, file: join(env.checkout, 'a.glb'), buffer: env.buffer, id,
      change: async () => {
        const src = (await env.documents('a.glb')).get('model').src;
        const res = await env.ask('POST', `/files/${id}/act`, { session: 's1', writeId: `w-${moves += 1}`, stack: 'st', src, do: 'put', set: { [`parts/${box}`]: { 'move.1': moves / 2 } } });
        assert.equal((await res.json()).error, undefined);
      },
      holds: async () => { assert.equal((await readFile(join(env.checkout, 'a.glb'))).subarray(0, 4).toString(), 'glTF'); return true; },
    };
  },
};

const modeOf = async (file) => (await stat(file)).mode & 0o777;

for (const [kind, begin] of Object.entries(KINDS)) {
  test(`${kind}：写回不换掉文件的权限`, async (t) => {
    const it = await begin(t);
    for (const [n, mode] of [0o600, 0o640, 0o664].entries()) {
      await chmod(it.file, mode);
      const before = await readFile(it.file);
      await it.change(`w${n}`);
      await it.buffer.flush(it.id);
      const { problem, saved } = await it.buffer.snapshot(it.id);
      assert.deepEqual([problem?.message ?? null, saved], [null, true]);
      assert.equal(before.equals(await readFile(it.file)), false, '写进去了');
      assert.equal((await modeOf(it.file)).toString(8), mode.toString(8));
    }
  });

  test(`${kind}：只读的文件不写，改动留着，改回可写以后写得进去`, async (t) => {
    const it = await begin(t);
    await chmod(it.file, 0o444);
    const before = await readFile(it.file), { ino } = await stat(it.file);
    await it.change('kept');
    await it.buffer.flush(it.id);
    const held = await it.buffer.snapshot(it.id);
    assert.equal(held.problem?.code, 'write_failed');
    assert.match(held.problem.message, /这个文件是只读的/);
    assert.equal(held.saved, false);
    assert.equal(before.equals(await readFile(it.file)), true, '一个字节没动');
    assert.equal((await stat(it.file)).ino, ino, '没换成别的文件');
    assert.equal(await modeOf(it.file), 0o444);
    assert.deepEqual((await readdir(it.workspace)).filter((name) => name.endsWith('.tmp')), []);
    const documents = JSON.stringify(held.documents);

    await chmod(it.file, 0o644);
    await it.buffer.flush(it.id);
    const after = await it.buffer.snapshot(it.id, { checkDisk: true });
    assert.deepEqual([after.problem?.message ?? null, after.saved], [null, true]);
    assert.equal(before.equals(await readFile(it.file)), false, '写进去了');
    assert.equal(await modeOf(it.file), 0o644);
    assert.equal(await it.holds('kept'), true);
    // 自己写的那一份认得出是自己写的：文档还是那一套，没当成外部改动合一遍。
    assert.equal(JSON.stringify(after.documents), documents);
    assert.equal(after.version, held.version);
  });
}

test('那里还没有文件：临时文件照旧，不改它的权限', async () => {
  const dir = await tempDir();
  await mkdir(join(dir, 'd'));
  const temp = join(dir, 'd', 'new.tmp');
  await writeFile(temp, 'x', { mode: 0o640 });
  const before = await modeOf(temp);
  await keepTraits(join(dir, 'd', 'absent'), temp);
  assert.equal(await modeOf(temp), before);
});

// ---- 附加属性（只在 macOS 上抄） ----

const MAC = { skip: process.platform !== 'darwin' && '只有 macOS 抄附加属性' };
const xattr = (...args) => execFileSync('/usr/bin/xattr', args, { encoding: 'utf8' });
/** 文件上除系统自己记的那条以外的附加属性：{ 名字: 十六进制 }。 */
const attributesOf = (file) => Object.fromEntries(xattr(file).split('\n')
  .filter((name) => name && name !== 'com.apple.provenance')
  .map((name) => [name, xattr('-px', name, file).replace(/\s/g, '')]));
const TAGS = 'com.apple.metadata:_kMDItemUserTags';
// 访达里真会有的几种：标签（二进制 plist）、32 字节的 FinderInfo、下载来源、空值。
const GIVEN = {
  [TAGS]: Buffer.from('bplist00\xa1\x01URed\n6\x08\x0a\0\0\0\0\0\0\x01\x01\0\0\0\0\0\0\0\x02\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\x12', 'latin1').toString('hex'),
  'com.apple.FinderInfo': `${'00'.repeat(9)}0c${'00'.repeat(22)}`,
  'com.apple.metadata:kMDItemWhereFroms': Buffer.from('https://example.com/a').toString('hex'),
  'com.example.empty': '',
};
const give = (file, attributes = GIVEN) => {
  for (const [name, hex] of Object.entries(attributes)) xattr('-wx', name, hex, file);
  return attributesOf(file);
};

async function written(it, words) {
  const before = await readFile(it.file);
  await it.change(words);
  await it.buffer.flush(it.id);
  const snapshot = await it.buffer.snapshot(it.id, { checkDisk: true });
  assert.deepEqual([snapshot.problem?.message ?? null, snapshot.saved], [null, true]);
  assert.equal(before.equals(await readFile(it.file)), false, '写进去了');
  assert.deepEqual((await readdir(it.workspace)).filter((name) => name.endsWith('.tmp')), []);
  return snapshot;
}

/** 这条测试里把工具换掉：`body` 是个 Node 脚本，`args` 是它收到的参数；每叫一次记一行。回答读记录的函数。 */
async function tool(t, body, ms) {
  const dir = await tempDir();
  const script = join(dir, 'xattr.mjs'), log = join(dir, 'calls');
  await writeFile(script, `#!${process.execPath}
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, args[0].startsWith('-') ? args[0] + '\\n' : 'list\\n');
${body}
`);
  await chmod(script, 0o755);
  swap(t, { path: script, ...(ms ? { ms } : {}) });
  return { dir, calls: async () => (await readFile(log, 'utf8')).trim().split('\n') };
}
function swap(t, changes) {
  const real = { ...xattrTool };
  Object.assign(xattrTool, changes);
  t.after(() => Object.assign(xattrTool, real));
}
// 不考时限的测试把时限放得很宽：机器忙的时候不因为起进程慢而红。
const PATIENT_MS = 60_000;
const REAL = `process.stdout.write(execFileSync('/usr/bin/xattr', args));`;

for (const [kind, begin] of Object.entries(KINDS)) {
  test(`${kind}：写回以后标签这些还在，也不把自己写的当成外面改的`, MAC, async (t) => {
    const it = await begin(t);
    swap(t, { ms: PATIENT_MS });
    const given = give(it.file);
    assert.deepEqual(Object.keys(given).sort(), Object.keys(GIVEN).sort());
    for (const words of ['once', 'twice']) {
      await it.change(words);
      await it.buffer.flush(it.id);
      const ours = await it.buffer.snapshot(it.id);
      const again = await it.buffer.snapshot(it.id, { checkDisk: true });
      assert.deepEqual([again.problem?.message ?? null, again.saved], [null, true]);
      assert.equal(again.version, ours.version, '版本记录没多出一条');
      assert.equal(JSON.stringify(again.documents), JSON.stringify(ours.documents));
      assert.deepEqual(attributesOf(it.file), given);
    }
  });

  test(`${kind}：没有标签的只多起一个进程`, MAC, async (t) => {
    const it = await begin(t);
    const { calls } = await tool(t, REAL, PATIENT_MS);
    await written(it, 'plain');
    assert.deepEqual(await calls(), ['list']);
  });
}

test('工具不在：照样写回，记一句', MAC, async (t) => {
  const it = await KINDS.文档(t);
  give(it.file);
  swap(t, { path: '/nowhere/xattr' });
  const warn = t.mock.method(console, 'warn', () => {});
  await written(it, 'no-tool');
  assert.match(warn.mock.calls.map((call) => call.arguments[0]).join('\n'), /附加属性没抄成.*ENOENT/);
});

test('工具睡十秒：到点不等它，照样写回', MAC, async (t) => {
  const it = await KINDS.文档(t);
  give(it.file);
  const marker = join(await tempDir(), 'woke');
  await tool(t, `setTimeout(() => writeFileSync(${JSON.stringify(marker)}, ''), 10_000);`, 200);
  const warn = t.mock.method(console, 'warn', () => {});
  await written(it, 'asleep');
  await assert.rejects(stat(marker), { code: 'ENOENT' }, '没等它睡醒');
  assert.match(warn.mock.calls.map((call) => call.arguments[0]).join('\n'), /超时/);
});

test('到了时限就停：头一条读不出来就卡住的，后面几条不再起', MAC, async (t) => {
  const it = await KINDS.文档(t);
  const { calls } = await tool(t, `if (args[0] === '-px') setTimeout(() => {}, 10_000); else process.stdout.write('a\\nb\\nc\\n');`, 1500);
  t.mock.method(console, 'warn', () => {});
  await written(it, 'stuck');
  assert.ok((await calls()).length <= 2, String(await calls()));
});

test('一条太长放不进命令行：只跳过它，记一句，别的照抄', MAC, async (t) => {
  const it = await KINDS.文档(t);
  swap(t, { ms: PATIENT_MS });
  const given = give(it.file);
  await writeFile(`${it.file}/..namedfork/rsrc`, Buffer.alloc(700_000, 7));
  const warn = t.mock.method(console, 'warn', () => {});
  await written(it, 'long');
  assert.deepEqual(attributesOf(it.file), given);
  const said = warn.mock.calls.map((call) => call.arguments[0]);
  assert.equal(said.length, 1);
  assert.match(said[0], /com\.apple\.ResourceFork.*太长/);
  assert.ok(said[0].length < 500, '日志里不带内容');
});
