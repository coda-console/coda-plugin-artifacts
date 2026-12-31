// 新版 → 旧版 → 新版的随机测试，两头都是真的图片适配器：「旧版」就是现在这一份，「新版」在它外面多认几样（层的 kind、adjust.type、area.type、层上的新键、canvas.v、新的路径）。
// 每次换版都真的关掉、换适配器、照磁盘重开。旧版里混着来：看、看旧版本、人的动作、撤销、采纳、恢复、助手写、传图、回批注、开批注、外面换图、换回来、删掉放回、换上读不了的、空闲放掉、重启。核对：
// 1. 旧版期间，每一步以后：ops.jsonl、meta.json、快照、matter/、made/、blobs/、欠账的标记，逐字节不变；用户的文件就是外面最后放上去的那份；一张图都没算。
// 2. 旧版里每种写都回那一句；看得见的是盘上那张平图；认不得的版本读不出来，认得的照旧读得出。
// 3. 换回新版：每一版的图层一样不少，批注还在；文件还是原来那份的，回到最新那一版、欠着的补上；外面换过的，记成新的一版。
// 4. 再空闲放掉一次：版本和批注提到过的原料都还在，谁都没提过的清掉。
import assert from 'node:assert/strict';
import fsp, { readdir, readFile, utimes } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createComments } from '../../plugin/lib/comments.mjs';
import { fileDir, sha256 } from '../../plugin/lib/files.mjs';
import { writeSnapshot } from '../../plugin/lib/history.mjs';
import { KEEP_MS } from '../../plugin/lib/matter.mjs';
import { runtimeFor } from '../../plugin/lib/runtime.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { lightSync } from './faults.mjs';
import { realPicture } from './image-real.mjs';
import { request, waitFor } from './mock-coda.mjs';
import { random } from './random.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value));
export const SAYING = { code: 'read_only', message: '这张图是更新的版本改过的，更新插件以后才能接着改' };

/* ---- 「新版」 ---- */

const PLACE = { in: null, ord: '7' }, base = (kind) => ({ kind, name: '新东西', by: 'agent', place: PLACE });
/** 新版才写得出来的几样：名字 → (现在的文档, 一块原料的编号) → 一份写。 */
const NOVEL = {
  '层的 kind': (_, px) => ({ op: 'set', path: 'layers/x1', data: { ...base('vector'), px, paths: ['M0 0'] } }),
  'adjust.type': () => ({ op: 'set', path: 'layers/x2', data: { ...base('adjust'), adjust: { type: 'dream', much: 3 } } }),
  'area.type': () => ({ op: 'set', path: 'layers/x3', data: { ...base('adjust'), adjust: { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0, shadows: 30 }, area: { type: 'brush', spots: [[1, 2]] } } }), // 阴影要底图：算底图、估内存也碰得到这种圈
  '层上的新键': () => ({ op: 'set', path: 'layers/x4', data: { ...base('text'), at: [3, 12], text: { t: '斜', size: 9, weight: 500, color: '#ff0000', align: 'left', line: 1.2 }, turn: 30 } }),
  'canvas.v': ({ canvas }) => ({ op: 'set', path: 'canvas', data: { ...canvas, v: 2, crop: [0, 0, 4, 4] } }),
  新路径: () => ({ op: 'set', path: 'extra/notes', data: { keep: true } }),
  没见过的混合: () => ({ op: 'set', path: 'layers/x5', data: { ...base('adjust'), adjust: { type: 'invert' }, blend: 'glitter', hidden: true } }),
};
const strange = (path, data) => path.startsWith('extra/') || /^layers\/x\d$/.test(path) || (path === 'canvas' && data?.v === 2);
/** 去掉只有新版认得的：新版自己也只画得出老的那几样，画出来是什么才算得准。 */
const usual = (documents) => new Map([...documents].flatMap(([path, data]) => {
  if (path === 'canvas' && data.v === 2) return [[path, (({ crop, ...rest }) => ({ ...rest, v: 1 }))(data)]];
  return strange(path, data) ? [] : [[path, data]];
}));
/** 真的适配器外面多认几样；`newer` 去掉：它什么都认得。 */
function later({ newer, ...format }) {
  return Object.freeze({
    ...format,
    isPath: (path) => format.isPath(path) || path.startsWith('extra/'),
    entityId: (path) => (path.startsWith('extra/') ? null : format.entityId(path)),
    validate: (path, data, before) => (strange(path, data) ? undefined : format.validate(path, data, strange(path, before) && before !== data ? null : before)),
    normalize: (documents, touched = [], before = new Map(), options) => format.normalize(usual(documents), touched.filter((path) => !strange(path, documents.get(path))), usual(before), options),
    heldBy: (documents, path) => format.heldBy(usual(documents), path),
    render: (documents, options) => format.render(usual(documents), options),
    annotate: (path, before, after) => ([before, after].some((data) => data && strange(path, data)) ? undefined : format.annotate(path, before, after)),
  });
}

/* ---- 一轮 ---- */

async function tree(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error) => (error.code === 'ENOENT' ? [] : Promise.reject(error)));
  return Object.fromEntries(await Promise.all(entries.map(async (entry) => [entry.name, entry.isDirectory() ? await tree(join(dir, entry.name)) : sha256(await readFile(join(dir, entry.name)))])));
}

export async function round(seed, { steps = 14 } = {}) {
  const dice = random(seed), { int, pick, next } = dice, chance = (p) => next() < p;
  const kind = realPicture(seed, { formatOf: (format, edition) => (edition === 'new' ? later(format) : format) });
  const env = await kind.env({ first: kind.photo(`原图 ${seed}`), clones: seed % 4 < 2, edition: 'new' });
  const { desk, file, id } = env, dir = fileDir(env.state, id), heavy = lightSync();
  const trail = [], met = new Map(), outside = new Map([[sha256(env.first), env.first]]);
  const say = (what) => trail.push(what);
  const meet = (what) => met.set(what, (met.get(what) ?? 0) + 1);
  let serial = 0, comments, handler, spare;
  const start = (options) => {
    env.start(options);
    comments = createComments({ host: env.host, buffer: env.buffer, state: env.state });
    handler = filesHandler(env.buffer, comments, env.state);
  };
  const ask = async (method, route, body) => {
    const answer = await request(handler, method, `/files/${id}/${route}`, body), value = await answer.json();
    if (!answer.ok) throw Object.assign(new Error(value.error.message), value.error);
    return value;
  };
  const upload = async (bytes) => {
    const answer = await handler(new Request(`http://test/files/${id}/matter?upload=upload-${serial += 1}&at=0&done=1`, { method: 'POST', body: bytes }), { signal: new AbortController().signal }), value = await answer.json();
    if (!answer.ok) throw Object.assign(new Error(value.error.message), value.error);
    return value.key;
  };
  const kept = async () => (await readdir(join(dir, 'matter')).catch(() => [])).filter((name) => /^[0-9a-f]{64}$/.test(name)).sort();
  const put = (bytes) => {
    outside.set(sha256(bytes), bytes);
    return env.put(bytes);
  };
  const edit = async () => {
    const actor = chance(0.25) ? 'agent' : 'person';
    const one = await kind.edit({ dice, chance, count: () => (serial += 1), env, kept: async () => (await kept()).filter((name) => name !== spare), actor }); // 要看它清没清的那块不许捡去用
    await one.send({ writeId: `w${serial += 1}`, ...(actor === 'agent' ? { actor, checkDisk: true, waitForLanding: false } : {}) });
    say(`新：${actor} ${one.what}`);
  };
  const old = async (path) => {
    const outdated = new Date(Date.now() - KEEP_MS - 60_000);
    await utimes(path, outdated, outdated);
  };
  const versionsNow = async () => {
    const all = new Map();
    for (const { v } of (await env.history()).versions) all.set(v, plain(await env.at(v)));
    return all;
  };

  try {
    // ---- 新版 ----
    start();
    await env.open();
    const strangers = [], place = { layer: 'photo', p: [1, 1], at: [1, 1] };
    const novelty = async (name) => {
      const documents = await env.documents(), key = await env.matter.put(id, kind.photo(`新东西 ${seed}-${serial += 1}`));
      await env.write([NOVEL[name](documents, key)]);
      strangers.push(name);
      say(`新：写了${name}`);
      meet(`新版写了${name}`);
    };
    const thread = await comments.create(id, { anchor: 'photo', label: '照片', location: place, text: '这里', session: 's1' });
    for (let i = 3 + int(5); i > 0; i -= 1) {
      await edit();
      if (chance(0.3)) await env.buffer.flush(id);
      if (chance(0.15)) {
        await put(kind.photo(`外面 ${seed}-${serial += 1}`));
        await env.check();
        say('新：外面换图');
      }
      if (chance(0.15)) await writeSnapshot(env.state, id, { v: (await env.history()).head, documents: Object.entries(await env.documents()) });
      if (chance(0.35)) await novelty(pick(Object.keys(NOVEL)));
    }
    await novelty(Object.keys(NOVEL)[seed % 7]);
    const historyOnly = chance(0.5);
    if (historyOnly) {
      meet('认不得的只在历史里');
      for (const [path, data] of Object.entries(await env.documents())) if (strange(path, data)) await env.write([path === 'canvas' ? { op: 'set', path, data: usual(new Map([[path, data]])).get(path) } : { op: 'delete', path }]);
    }
    if (chance(0.5)) await writeSnapshot(env.state, id, { v: (await env.history()).head, documents: Object.entries(await env.documents()) });
    // 两块够旧的原料：一块谁都没提过，一块只有批注提过。
    spare = await env.matter.put(id, kind.photo(`没人要 ${seed}`));
    const quoted = await env.matter.put(id, kind.photo(`批注里的 ${seed}`));
    await comments.create(id, { anchor: 'photo', label: '圈的一块', location: { ...place, area: { type: 'polygon', points: [[1, 1], [5, 1], [5, 5]] }, look: quoted }, text: '照这张来', session: 's1' });
    if (chance(0.7)) {
      await env.buffer.flush(id);
      await env.write(kind.plain('owed'));
      desk.fail(1);
      await env.buffer.close().catch(() => {});
      meet('还欠着没写进文件');
    } else await env.buffer.close();
    desk.fail(0);
    for (const name of await kept()) await old(join(dir, 'matter', name));
    say('新：关了');
    const versions = await versionsNow(), latest = versions.get(Math.max(...versions.keys())), before = await env.disk();
    outside.set(sha256(before), before);
    const threads = plain((await comments.list(id)).threads);
    const ledger = async () => [...await Promise.all(['ops.jsonl', 'meta.json'].map((name) => readFile(join(dir, name)).then(sha256))), ...await Promise.all([...['snapshots', 'matter', 'made', 'blobs'].map((name) => join(dir, name)), join(env.state, 'owed')].map(tree))];
    const book = await ledger(), drawn = desk.calls.length;
    let shown = before; // 外面最后放上去的；没了是 null

    // ---- 旧版 ----
    env.useEdition('old');
    const refused = async (what, run) => {
      meet(`旧版：${what}`);
      say(`旧：${what}`);
      await assert.rejects(run, (error) => {
        assert.deepEqual({ code: error.code, message: error.message }, SAYING, `旧版里${what}，回的不是那一句`);
        return true;
      }, `旧版里${what}，竟然收了`);
    };
    const look = async () => {
      const { problem, documents } = await env.check();
      assert.deepEqual(problem, { ...SAYING, saveAs: false }, '旧版里看，说的不是那一句');
      const seen = new Map(documents.map(({ path, data }) => [path, data]));
      assert.deepEqual([...seen.keys()].sort(), ['canvas', 'layers/photo'], '旧版里看到的不是一张平图');
      assert.equal(seen.get('canvas').src, sha256(shown), '旧版里看到的不是盘上那张');
    };
    const reopen = async (options) => {
      start(options);
      if (chance(0.5)) await env.buffer.settleOwed();
      await env.open();
      await look();
    };
    await reopen();
    const words = { kind: 'text', name: '字', at: [2, 9], text: { t: '旧', size: 9, weight: 500, color: '#ffffff', align: 'left', line: 1.2 } };
    const act = (action) => ask('POST', 'act', { session: 's1', origin: 'p1', stack: 's1', src: sha256(shown), writeId: `old-${serial += 1}`, ...action });
    const actions = {
      look: [2, async () => { say('旧：看'); await look(); }],
      page: [1, async () => { say('旧：页面取快照'); assert.equal((await ask('GET', 'snapshot')).problem.message, SAYING.message); }],
      older: [3, async () => {
        const v = pick([...versions.keys()]);
        say(`旧：看第 ${v} 版`);
        const found = await ask('GET', `history/${v}`).catch((error) => error);
        if (found instanceof Error) {
          assert.equal(found.message, SAYING.message);
          return meet('旧版：看认不得的版本');
        }
        assert.ok(!Object.entries(versions.get(v)).some(([path, data]) => strange(path, data)), '认不得的一版，照样给看了');
        assert.deepEqual(found.documents, versions.get(v), '看到的旧版本变了样');
        return meet('旧版：看认得的版本');
      }],
      list: [1, async () => { say('旧：列版本'); await ask('POST', 'history', { session: 's1' }).catch((error) => assert.equal(error.message, SAYING.message)); }],
      act: [3, () => refused('人的动作', () => act(pick([{ do: 'add', layer: 'n', data: words }, { do: 'hide', layer: 'photo', hidden: true }])))],
      undo: [2, () => refused('撤销重做', () => act({ do: pick(['undo', 'redo']) }))],
      write: [1, () => refused('整份写', () => env.write(kind.plain('n')))],
      agent: [2, () => refused('助手写', () => comments.agentWrite(id, [{ op: 'set', path: 'layers/n', data: words }], { session: 's1' }))],
      adopt: [1, () => refused('采纳', () => runtimeFor(env.buffer, env.state).commit(id, { basis: { kind: 'artifact', version: 1 }, operation: `adopt-${serial += 1}`, session: 's1', proposal: 'p1', inputs: {}, writes: kind.plain('n') }, { comments, proposals: { get: async () => ({ title: '面板', session: 's1' }), adopted: async () => {} } }))],
      restore: [2, () => refused('恢复', () => (chance(0.5) ? env.buffer.restore(id, { version: pick([...versions.keys()]), actor: 'agent' }) : ask('POST', 'history/restore', { session: 's1', stack: 's1', version: pick([...versions.keys()]) })))],
      upload: [1, () => refused('传图', () => upload(kind.photo(`旧版传的 ${serial += 1}`)))],
      reply: [1, async () => { say('旧：回批注'); await comments.agentReply(id, thread.id, `收到 ${serial += 1}`); meet('旧版：回批注'); }],
      comment: [1, async () => {
        await refused('在图上开批注', () => comments.create(id, { anchor: 'photo', label: '照片', location: place, text: '局部', session: 's1' }));
        await comments.create(id, { anchor: '', label: '整张图', location: { whole: true, src: sha256(shown).slice(0, 16) }, text: '整张', session: 's1' });
      }],
      flush: [1, async () => { say('旧：到点写回'); await env.buffer.flush(id); }],
      replace: [2, async () => {
        shown = kind.photo(`旧版时外面 ${seed}-${serial += 1}`);
        await put(shown);
        say('旧：外面换图');
        meet('旧版：外面换图');
        if (chance(0.8)) await look();
      }],
      back: [2, async () => {
        shown = pick([before, env.first]);
        await put(shown);
        say('旧：外面换回以前的');
        meet('旧版：外面换回以前的');
        if (chance(0.8)) await look();
      }],
      odd: [1, async () => {
        const good = shown;
        shown = kind.odd(`读不了的 ${serial += 1}`);
        await put(shown);
        say('旧：外面换上读不了的');
        meet('旧版：读不了的');
        assert.notEqual((await env.check()).problem, null);
        await assert.rejects(env.write(kind.plain('n')));
        assert.deepEqual(await ledger(), book, '换上读不了的以后，记录动了');
        assert.ok((await env.disk()).equals(shown), '读不了的那份动了');
        shown = good;
        await put(shown);
        await look();
      }],
      vanish: [1, async () => {
        await env.move('away');
        say('旧：删掉又放回');
        meet('旧版：删掉放回');
        assert.notEqual((await env.check()).problem, null);
        await assert.rejects(env.write(kind.plain('n')));
        await env.buffer.flush(id);
        await env.move('back');
        await look();
      }],
      restart: [1, async () => { say('旧：重启'); meet('旧版：重启'); await env.buffer.close().catch(() => {}); await reopen(); }],
      release: [1, async () => {
        say('旧：空闲放掉');
        meet('旧版：空闲放掉');
        await env.buffer.close().catch(() => {});
        await reopen({ idleMs: 5 });
        await waitFor(() => !env.buffer.loaded().includes(id), '放掉');
        for (let i = 0; i < 12; i += 1) await ledger(); // 清原料在放掉以后才做：给它工夫，真动了才看得见
        await env.buffer.close();
        await reopen();
      }],
    };
    env.move = (way) => (way === 'away' ? fsp.rename(file, `${file}.gone`) : fsp.rename(`${file}.gone`, file));
    const bag = Object.entries(actions).flatMap(([name, [weight]]) => Array(weight).fill(name));
    for (let i = 0; i < steps; i += 1) {
      await actions[pick(bag)][1]();
      assert.deepEqual(await ledger(), book, '旧版动了新版的记录');
      assert.ok((await env.disk()).equals(shown), '旧版动了用户的文件');
      assert.equal(desk.calls.length, drawn, '旧版算了图');
    }
    await env.buffer.close().catch(() => {});
    assert.deepEqual(await ledger(), book, '旧版关的时候动了记录');

    // ---- 换回新版 ----
    const home = chance(0.7);
    if (home) await put(shown = before);
    say(home ? '新：文件还是原来那份' : '新：文件是外面最后放的那份');
    env.useEdition('new');
    start();
    if (chance(0.5)) await env.buffer.settleOwed();
    await env.open();
    await env.check();
    assert.equal(await env.problem(), null, '换回新版，还有毛病');
    const after = await versionsNow();
    for (const [v, documents] of versions) assert.deepEqual(after.get(v), documents, `换回新版，第 ${v} 版的图层少了或者变了`);
    if (shown.equals(before)) {
      meet('换回来接着欠的写');
      assert.deepEqual(plain(await env.documents()), latest, '换回新版，最新那一版没回来');
      assert.equal(after.size, versions.size, '没人动过，却多记了一版');
    } else {
      meet('换回来文件已经换过');
      // 换上去的可能正好是以前哪一版写的，那就是那一版的样子；不然是一张平图。
      const documents = await env.documents();
      assert.ok(documents.canvas.src === sha256(shown) || await kind.shows(Object.fromEntries(usual(new Map(Object.entries(documents)))), shown, (hash) => outside.get(hash)), '换回新版，看到的不是盘上那张');
    }
    await env.buffer.flush(id);
    assert.equal(await env.problem(), null);
    const now = await env.documents();
    assert.ok(await kind.shows(Object.fromEntries(usual(new Map(Object.entries(now)))), await env.disk(), (hash) => outside.get(hash)), '换回新版，欠着的没补上');
    assert.deepEqual(await readdir(join(env.state, 'owed')).catch(() => []), [], '追上了标记还在');
    for (const one of threads) assert.ok((await comments.list(id)).threads.some((other) => other.id === one.id && isDeepStrictEqual(other.location, one.location)), '批注少了或者挪了');
    await edit();
    await env.buffer.flush(id);

    // 空闲放掉：该留的留，该清的清。
    await env.buffer.close();
    start({ idleMs: 5 });
    await env.open();
    await waitFor(async () => !(await kept()).includes(spare), '谁都没提过的那块清掉');
    await env.buffer.close();
    const left = new Set(await kept());
    const used = new Set([...(await versionsNow()).values()].flatMap((documents) => Object.values(documents).flatMap(kind.keysOf)));
    for (const key of used) assert.ok(left.has(key) || (!env.clones && key === sha256(env.first)) || key === sha256(await env.disk()), '版本里用到的一块原料被清掉了');
    assert.ok(left.has(quoted), '批注提到的一块原料被清掉了');
    return { met, trail };
  } catch (error) {
    throw new Error(`种子 ${seed}：${error.message}\n${trail.map((one, i) => `${i} ${one}`).join('\n')}`, { cause: error });
  } finally {
    desk.go();
    desk.fail(0);
    await env.buffer?.close().catch(() => {});
    heavy();
    syncBuiltinESMExports();
    env.unregister();
  }
}
