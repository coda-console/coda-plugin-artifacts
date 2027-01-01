// 随机走很多步，守四条：
// - 不管人、助手、撤销、重做怎么排，磁盘上的总是「照原件把现在这张表放一遍」，全退回去就是原件原样。
// - 中间外面换了文件：没有可退的，换进来的那份一个字节不动。
// - 撤销那本账：照版本记录现建的和当场记着的，每一步都一样。
// - 写到一半随便哪一步、写到几成被杀：磁盘上是完整的一份，重开接着写好。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { ledgerOf } from '../plugin/lib/steps.mjs';
import { build } from '../plugin/lib/three-d/build.mjs';
import { setItem, tidy } from '../plugin/lib/three-d/edit.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { mockCoda, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { env } from './support/three-d-env.mjs';

/** 几件共用一份网格和木料的，加一件挂着别的；`tag` 换了就是另一份原件。 */
function room(tag = '') {
  const b = builder();
  const wood = b.material('wood');
  b.json.materials[wood] = { name: 'wood', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 0.1, 1], roughnessFactor: 0.8 } };
  const seat = b.mesh([{ ...b.shape([0.6, 0.2, 0.6], 8), material: wood }], 'seat');
  const chairs = [0, 1].map((n) => b.node({ name: `chair${tag}`, mesh: seat, translation: [n * 3, 0, 0] }));
  const leg = b.node({ name: `leg${tag}`, mesh: b.mesh([b.shape([0.1, 1, 0.1], 4)], 'leg'), translation: [0, -0.6, 0] });
  const table = b.node({ name: `table${tag}`, mesh: b.mesh([{ ...b.shape([2, 0.1, 1], 4), material: wood }], 'top'), translation: [0, 0, 3] }, [leg]);
  b.roots(b.node({ name: 'room' }, [...chairs, table]));
  const made = b.finish();
  return glb(made.json, made.bin);
}

const VALUES = {
  'move.0': [null, 0.5, -0.25], 'move.1': [null, 0.5, 1], 'move.2': [null, -1], rotate: [null, [0, 15, 0], [30, 0, 45]], scale: [null, 0.5, 2],
  'paint.0.color': [null, '#2244cc', '#cc2222'], 'paint.0.rough': [null, 0.3],
};
/** 挑一两件，各改一两项。 */
function someSet(r, documents) {
  const paths = [...documents.keys()];
  const out = {};
  for (let n = 1 + r.int(2); n > 0; n -= 1) {
    const path = r.pick(paths);
    const items = Object.keys(VALUES).filter((item) => !item.startsWith('paint') || documents.get(path).looks?.length > 0);
    out[path] = { ...out[path], [r.pick(items)]: null };
    for (const item of Object.keys(out[path])) out[path][item] ??= r.pick(VALUES[item]);
  }
  return out;
}
const applied = (documents, set) => new Map([...documents].map(([path, data]) => [path, set[path] ? tidy(Object.entries(set[path]).reduce((sum, [item, value]) => setItem(sum, item, value ?? undefined), data)) : data]));

const SEEDS = 16, STEPS = 40;
for (let seed = 1; seed <= SEEDS; seed += 1) {
  test(`随机走 ${STEPS} 步（种子 ${seed}）`, async (t) => {
    const r = random(seed);
    let base = room(), swaps = 0, n = 0;
    const e = await env(t, { 'a.glb': base });
    await e.open('a.glb');
    const id = e.id('a.glb');
    const act = async (body) => {
      const src = (await e.documents('a.glb')).get('model').src;
      const answer = await (await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: `w-${(n += 1)}`, stack: 'st', src, ...body })).json();
      assert.equal(answer.error, undefined, answer.error?.message);
      return answer;
    };
    const steps = async () => (await e.ask('GET', `/files/${id}/steps?stack=st`)).json();
    const done = [];
    /** 每一步以后都核对一遍；错了报得出走过的是哪几步。 */
    async function check() {
      await e.buffer.flush(id);
      const disk = await e.disk('a.glb');
      const want = Buffer.from(build(base, await e.documents('a.glb')));
      if (!disk.equals(want)) {
        const text = (bytes) => bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString();
        console.log('DISK', text(disk).slice(0, 1500));
        console.log('WANT', text(want).slice(0, 1500));
        console.log('SNAP', JSON.stringify([...(await e.documents('a.glb'))].map(([p, d]) => [p, d.move, d.rotate, d.scale, d.paint])), JSON.stringify((({ version, saved, problem }) => ({ version, saved, problem }))(await e.buffer.snapshot(id))));
      }
      assert.ok(disk.equals(want), `磁盘上的和照原件放一遍的不一样：${done.join(' ')}`);
      const history = await readHistory(e.state, id, threeDFormat);
      const rebuilt = ledgerOf({ versions: history.versions, passed: history.passed, format: threeDFormat }).top('st');
      const { undo, redo } = await steps();
      assert.deepEqual(rebuilt, { undo, redo }, `账照记录现建的不一样：${done.join(' ')}`);
    }
    for (let step = 0; step < STEPS; step += 1) {
      const what = r.pick(['put', 'put', 'put', 'agent', 'agent', 'undo', 'undo', 'redo', 'restart', 'swap']);
      if (what === 'swap' && r.int(2)) continue;
      done.push(what);
      if (what === 'put') await act({ do: 'put', set: someSet(r, await e.documents('a.glb')) });
      else if (what === 'agent') {
        const documents = await e.documents('a.glb'), set = someSet(r, documents), next = applied(documents, set);
        await e.buffer.write(id, Object.keys(set).map((path) => ({ op: 'set', path, data: next.get(path) })), { actor: 'agent', session: 's2' });
      } else if (what === 'undo' || what === 'redo') await act({ do: what });
      else if (what === 'restart') {
        await e.restart();
        await e.open('a.glb');
      } else {
        base = room(` ${(swaps += 1)}`);
        await e.replace('a.glb', base);
        assert.deepEqual(await steps(), { undo: null, redo: null }, done.join(' '));
        assert.equal((await act({ do: 'undo' })).undone.done, false);
        assert.ok((await e.disk('a.glb')).equals(base), '换进来的那份不动');
      }
      await check();
    }
    // 自己做的全退回去（别人改过的退不动，照旧留着）；没有助手插过手、没换过文件的，退完是原件原样。
    for (let i = 0; i < STEPS && (await steps()).undo; i += 1) await act({ do: 'undo' });
    await check();
    if (!done.includes('agent') && swaps === 0) assert.ok((await e.disk('a.glb')).equals(base), done.join(' '));
  });
}

const CHILD = fileURLToPath(new URL('./support/crash-three-d.mjs', import.meta.url));
const KILLS = 12;
for (let seed = 1; seed <= KILLS; seed += 1) {
  const r = random(1000 + seed);
  const point = r.pick(['算到一半', '抄到一半', '改名之前', '改名之后']);
  test(`随机的一笔写回，停在「${point}」被杀（种子 ${seed}）`, async (t) => {
    const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work'), path = join(checkout, 'a.glb');
    await Promise.all([mkdir(state), mkdir(checkout)]);
    const original = room();
    await writeFile(path, original);
    const { documents } = threeDFormat.parse(original);
    let set, wanted;
    do {
      set = someSet(r, documents);
      wanted = Buffer.from(build(original, applied(documents, set)));
    } while (wanted.equals(original));

    const child = spawn(process.execPath, [CHILD, state, checkout, point, JSON.stringify({ set, cut: r.next() })], { stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(() => child.exitCode === null && child.signalCode === null && child.kill('SIGKILL'));
    let out = '', err = '';
    child.stderr.on('data', (data) => (err += data));
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (data) => (out += data).includes('parked') && resolve());
      child.on('exit', (code) => reject(new Error(`没停住就退了（${code}）：${out}${err}`)));
    });
    const gone = once(child, 'exit');
    child.kill('SIGKILL');
    await gone;
    assert.ok((await readFile(path)).equals(point === '改名之后' ? wanted : original), `磁盘上是完整的一份：${JSON.stringify(set)}`);

    const off = registerFormat(threeDFormat);
    const buffer = createBuffer({ host: mockCoda({ state, threads: { s1: workspaceOf(checkout) } }).host, state, matter: matterFor(state), writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
    t.after(async () => { await buffer.close(); off(); });
    const { id } = await buffer.open({ session: 's1', path: 'a.glb' });
    await buffer.flush(id);
    assert.ok((await readFile(path)).equals(wanted), `重开以后写好了：${JSON.stringify(set)}`);
  });
}
