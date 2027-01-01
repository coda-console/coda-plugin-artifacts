// 随机走很多步，守四条（助手走的是真的 read、write 工具，两个会话轮着）：
// - 不管人、助手、撤销、重做怎么排，磁盘上的总是「照原件把现在这张表放一遍」；人退到底，每一项是助手最后写的样子，助手没写过的是原件的。
// - 中间外面换了文件：先前的步原样在，换进来的那份一个字节不动。以后撤、重做到哪一步，退成了的照退，退不成的说得出为什么、文件一个字节不动。
//   认没认错件不在这里核（three-d-carry-random.test.mjs 另有一本对照的流水）。
// - 撤销那本账：照版本记录现建的和当场记着的，每一步都一样。
// - 写到一半随便哪一步、写到几成被杀：磁盘上是完整的一份，重开接着写好。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { ledgerOf } from '../plugin/lib/steps.mjs';
import { build } from '../plugin/lib/three-d/build.mjs';
import { itemsOf, setItem, tidy } from '../plugin/lib/three-d/edit.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { mockCoda, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { rewritten } from './support/three-d-edit.mjs';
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

/** 动作那种写法 → 助手写的补丁（move 是整个三个数）。 */
function patchOf(data, items) {
  const patch = {};
  for (const [item, value] of Object.entries(items)) {
    const [head, k, field] = item.split('.');
    if (head === 'move') (patch.move ??= [...(data.move ?? [0, 0, 0])])[k] = value ?? 0;
    else if (head === 'paint') ((patch.paint ??= {})[k] ??= {})[field] = value;
    else patch[head] = value;
  }
  return patch;
}
const keys = (documents) => [...documents].flatMap(([path, data]) => [...itemsOf(data)].filter(([item]) => item !== '').map(([item, value]) => [`${path} ${item}`, value]));

/** 撤、重做一样没退成时只能是这几句。 */
const WHY = new Set(['后来又改过', '文件换过，和当时对不上了', '文件换过，说不准是哪一件', '同一步里有一件说不准，整步没退']);
const tally = { 退成跨过换文件的: 0, 说不准没退: 0 };

const SEEDS = Number(process.env.SEEDS ?? 16), STEPS = 40;
for (let seed = 1; seed <= SEEDS; seed += 1) {
  test(`随机走 ${STEPS} 步（种子 ${seed}）`, async (t) => {
    const r = random(seed);
    let base = room(), swaps = 0, n = 0;
    const e = await env(t, { 'a.glb': base });
    await e.open('a.glb');
    const id = e.id('a.glb');
    const send = async (body) => {
      const src = (await e.documents('a.glb')).get('model').src;
      const answer = await (await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: `w-${(n += 1)}`, stack: 'st', src, ...body })).json();
      assert.equal(answer.error, undefined, answer.error?.message);
      return answer;
    };
    const steps = async () => (await e.ask('GET', `/files/${id}/steps?stack=st`)).json();
    const done = [];
    /** 第 3 条要的账：助手最后把哪一项写成了什么。换了原件从头记；换文件以前的步后来退（重做）成了的，把哪几项弄成什么样也记进来。 */
    const agents = new Map();
    const born = new Map(); // 步的编号 → 这一步是换过几回文件以后做的；倒过来的那一步算同一回
    const act = async (body) => {
      if (body.do === 'put') {
        const answer = await send(body);
        const top = answer.steps.undo?.id;
        if (top !== undefined && !born.has(top)) born.set(top, swaps);
        return answer;
      }
      const target = (await steps())[body.do];
      await e.buffer.flush(id);
      const [disk, had] = [await e.disk('a.glb'), new Map(keys(await e.documents('a.glb')))];
      const answer = await send(body);
      if (!target) return answer;
      const { done: turned, skipped } = answer.undone;
      for (const { why } of skipped) assert.ok(WHY.has(why), `${why}：${done.join(' ')}`);
      if (!turned) {
        await e.buffer.flush(id);
        assert.ok((await e.disk('a.glb')).equals(disk), `没退成，文件却动了：${done.join(' ')}`);
        if (skipped.some(({ why }) => why === '文件换过，说不准是哪一件')) tally.说不准没退 += 1;
        return answer;
      }
      const other = answer.steps[body.do === 'undo' ? 'redo' : 'undo'].id;
      born.set(other, born.get(target.id));
      if (born.get(target.id) < swaps) {
        tally.退成跨过换文件的 += 1;
        for (const [key, value] of keys(await e.documents('a.glb'))) if (JSON.stringify(had.get(key)) !== JSON.stringify(value)) agents.set(key, value);
      }
      return answer;
    };
    /** 助手的一写：真的工具，写成以后核对读到的和照 setItem 算的一样，记下它改了哪几项。 */
    const write = async (session, writes) => {
      const was = await e.documents('a.glb');
      const answer = await e.call('write', { file: 'a.glb', writes }, session);
      if (!answer.written) return answer;
      const now = await e.documents('a.glb'), old = new Map(keys(was));
      for (const [key, value] of keys(now)) if (JSON.stringify(old.get(key)) !== JSON.stringify(value)) agents.set(key, value);
      return answer;
    };
    const hashes = async (session) => {
      const read = await e.call('read', { file: 'a.glb' }, session);
      return new Map([['model', read.model.hash], ...read.parts.map((one) => [/#(parts\/\d+)/.exec(one.at)[1], one.hash])]);
    };
    const writesOf = (documents, set, hash) => Object.entries(set).map(([path, items]) => ({ op: 'update', path, patch: patchOf(documents.get(path), items), ifMatch: hash.get(path) }));
    /** 每一步以后都核对一遍；错了报得出走过的是哪几步。 */
    async function check() {
      await e.buffer.flush(id);
      const disk = await e.disk('a.glb');
      assert.ok(disk.equals(build(base, await e.documents('a.glb'))), `磁盘上的和照原件放一遍的不一样：${done.join(' ')}`);
      const history = await readHistory(e.state, id, threeDFormat);
      const rebuilt = ledgerOf({ versions: history.versions, passed: history.passed, format: threeDFormat }).top('st');
      const { undo, redo } = await steps();
      assert.deepEqual(rebuilt, { undo, redo }, `账照记录现建的不一样：${done.join(' ')}`);
    }
    // 每四轮有一轮只有人（不插助手、不换文件）：退到底一定是原件原样。
    const alone = seed % 4 === 0;
    for (let step = 0; step < STEPS; step += 1) {
      const what = r.pick(alone ? ['put', 'put', 'put', 'undo', 'undo', 'redo', 'restart'] : ['put', 'put', 'put', 'agent', 'agent', 'back', 'late', 'undo', 'undo', 'redo', 'restart', 'swap']);
      if (what === 'swap' && r.int(2)) continue;
      done.push(what);
      const session = r.pick(['s2', 's3']);
      if (what === 'put') await act({ do: 'put', set: someSet(r, await e.documents('a.glb')) });
      else if (what === 'agent' || what === 'back') {
        const documents = await e.documents('a.glb'), set = someSet(r, documents);
        await e.buffer.flush(id);
        const disk = await e.disk('a.glb');
        const writes = writesOf(documents, set, await hashes(session));
        if (isDeepStrictEqual(applied(documents, set), documents)) {
          const empty = await write(session, writes);
          assert.deepEqual([empty.written, empty.parts.map((one) => Object.keys(one.was).length)], [true, writes.map(() => 0)], `什么都没改的一写：${done.join(' ')}`);
          assert.deepEqual(await e.documents('a.glb'), documents);
          assert.ok((await e.disk('a.glb')).equals(disk));
          continue;
        }
        const answer = await write(session, writes);
        assert.equal(answer.written, true, `${done.join(' ')} ${JSON.stringify(answer)}`);
        assert.deepEqual(await e.documents('a.glb'), applied(documents, set), done.join(' '));
        if (what === 'back') {
          const again = answer.parts.map((one) => {
            const path = /#(parts\/\d+)/.exec(one.at)?.[1] ?? 'model';
            return { op: 'update', path, patch: one.was, ifMatch: answer.hashes[path] };
          }).filter((one) => Object.keys(one.patch).length);
          if (again.length) {
            assert.equal((await write(session, again)).written, true, done.join(' '));
            await e.buffer.flush(id);
            assert.ok((await e.disk('a.glb')).equals(disk), `照 was 写回去没回到原样：${done.join(' ')}`);
          }
        }
      } else if (what === 'late') {
        // 读完以后人又动了同一件：老的 hash 一个字都写不进去，重读了再写。
        const documents = await e.documents('a.glb'), set = someSet(r, documents), stale = await hashes(session);
        await act({ do: 'put', set: Object.fromEntries(Object.keys(set).map((path) => [path, { scale: documents.get(path).scale === 3 ? 4 : 3 }])) });
        const now = await e.documents('a.glb');
        const refused = await write(session, writesOf(now, set, stale));
        assert.equal(refused.written, false, done.join(' '));
        assert.deepEqual(await e.documents('a.glb'), now);
        if (!isDeepStrictEqual(applied(now, set), now)) {
          const again = await write(session, writesOf(now, set, await hashes(session)));
          assert.equal(again.written, true, `${done.join(' ')} ${JSON.stringify(again)}`);
        }
      } else if (what === 'undo' || what === 'redo') await act({ do: what });
      else if (what === 'restart') {
        await e.restart();
        await e.open('a.glb');
      } else {
        // 两种换法：另造一份（名字全换了），或者脚本照磁盘上现在这份改别处存回去。
        await e.buffer.flush(id);
        const before = await steps();
        swaps += 1;
        if (r.int(2)) base = room(` ${swaps}`);
        else {
          const disk = await e.disk('a.glb'), { json } = readGlb(disk);
          json.asset.generator = `script ${swaps}`;
          base = rewritten(disk, json);
        }
        await e.replace('a.glb', base);
        agents.clear();
        assert.deepEqual(await steps(), before, `换了文件，先前的步变了：${done.join(' ')}`);
        assert.ok((await e.disk('a.glb')).equals(base), '换进来的那份不动');
        await check();
        await act({ do: 'undo' });
      }
      await check();
    }
    // 自己做的全退回去（别人改过的退不动，照旧留着）。
    for (let i = 0; i < STEPS && (await steps()).undo; i += 1) await act({ do: 'undo' });
    await check();
    // 第 3 条：每一项回到人动之前——助手写过的是它最后写的样子，没写过的是原件的。
    const original = new Map(keys(threeDFormat.parse(base).documents));
    for (const [key, value] of keys(await e.documents('a.glb'))) assert.deepEqual(value, agents.has(key) ? agents.get(key) : original.get(key), `${key}：${done.join(' ')}`);
    if (alone) assert.ok((await e.disk('a.glb')).equals(base), `全退回去是原件原样：${done.join(' ')}`);
  });
}

test('随机走的那些种子里，两样都走到过：跨过换文件退成的、说不准没退的', { skip: SEEDS < 16 && '种子太少' }, () => {
  assert.ok(tally.退成跨过换文件的 > 0 && tally.说不准没退 > 0, JSON.stringify(tally));
});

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
