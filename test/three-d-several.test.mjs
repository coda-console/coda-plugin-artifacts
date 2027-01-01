// 一条说几处：换了文件，逐处跟的结果和每一处单独记一条跟出来的一样；处数和先后不变。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { activate, deactivate } from '../plugin/main.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { tableOf } from '../plugin/lib/three-d/parts.mjs';
import { builder, random } from './fixtures/three-d/make.mjs';
import { mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';

const ROUNDS = Number(process.env.THREE_D_SEVERAL_ROUNDS ?? 24);

/** 几件摆开的东西：[名字, x, 面数]，照给的次序当节点号。 */
function room(list) {
  const b = builder();
  b.roots(b.node({ name: 'room' }, list.map(([name, x, tris]) => b.node({ name, translation: [x, 0, 0], mesh: b.mesh([b.shape([1, 1, 1], tris)]) }))));
  return b.bytes();
}
/** 换一份：打乱次序、删一件、改名、挪、换面数里随便来几样。 */
function changed(r, list) {
  const next = list.map((one) => [...one]);
  for (let n = 1 + r.int(2); n > 0; n -= 1) {
    const kind = r.int(5), one = next[r.int(next.length)];
    if (kind === 0) next.push(...next.splice(0, 1 + r.int(next.length - 1)));
    else if (kind === 1 && next.length > 3) next.splice(next.indexOf(one), 1);
    else if (kind === 2) one[0] = `新${r.int(9)}`;
    else if (kind === 3) one[1] += 3;
    else one[2] += 2;
  }
  return next;
}
const NAMES = ['椅子', '桌子', '灯', '柜子', '床', '地毯'];

test(`随机：一条说几处，换了文件逐处跟和单独跟一样（${ROUNDS} 轮）`, async (t) => {
  const root = await tempDir(), state = join(root, 'state'), work = join(root, 'work');
  await Promise.all([mkdir(state), mkdir(work)]);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(work) } });
  await activate(mock.coda, { livePort: 0 });
  t.after(deactivate);
  const call = (operation, input) => mock.invoke(ARTIFACT_KIND, operation, input, 's1');
  let moved = 0;
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const r = random(seed), file = `${seed}.glb`;
    const before = NAMES.slice(0, 4 + r.int(3)).map((name, n) => [name, n * 4, 4 + n]);
    const bytes = room(before);
    await writeFile(join(work, file), bytes);
    await call('read', { file });
    const src = createHash('sha256').update(bytes).digest('hex');
    const table = tableOf(readGlb(bytes).json, { src });
    const parts = [...table.keys()].filter((path) => path !== 'model');
    const spot = (part) => ({ part, src: src.slice(0, 16), words: table.get(part).name, ...(r.chance(0.5) ? { point: [0, 0.5, 0] } : {}), ...(r.chance(0.5) ? { hidden: [r.pick(parts)] } : {}) });
    const picked = [...parts].sort(() => r.next() - 0.5).slice(0, 2 + r.int(3)).map(spot);
    const id = fileIdOf(await (await import('node:fs/promises')).realpath(work), file);
    const post = async (location, places) => {
      const res = await request(mock.services.get('files'), 'POST', `/files/${id}/comments/create`, { anchor: JSON.stringify(location), label: '几处', location, ...(places && { places }), text: '看看' });
      assert.equal(res.status, 200, await res.clone().text());
      return (await res.json()).thread.id;
    };
    const together = await post(picked[0], picked.slice(1));
    const alone = [];
    for (const location of picked) alone.push(await post(location));
    await writeFile(join(work, `${file}.new`), room(changed(r, before)));
    await rename(join(work, `${file}.new`), join(work, file));
    await call('read', { file });
    const list = await (await request(mock.services.get('files'), 'GET', `/files/${id}/comments`)).json();
    const threadOf = (want) => list.threads.find((one) => one.id === want);
    const joined = threadOf(together), each = alone.map((one) => threadOf(one).location);
    assert.deepEqual([joined.location, ...joined.places], each, `种子 ${seed}`);
    if (each.some((one, n) => one.part !== picked[n].part || one.sure)) moved += 1;
  }
  assert.ok(moved > ROUNDS / 4, `换文件换得太轻：${moved}`);
});
