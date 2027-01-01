// 写回，真文件上随机跑：剪、挪、音量、静音随手做几步，再一步步撤。每走一步都写出一份文件，拿另写的裁判核（fixtures/music/songs.mjs）。
// MUSIC_ROUNDS 每条跑几轮，MUSIC_SEED 从哪个种子起；红了的报出是哪个种子。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { act } from '../plugin/lib/music/edit.mjs';
import { put, refusal } from '../plugin/lib/music/put.mjs';
import { index, read } from '../plugin/lib/music/read.mjs';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { q } from '../plugin/lib/timeline/q.mjs';
import { held, record } from '../plugin/lib/timeline/record.mjs';
import { cached } from './fixtures/music/fetch.mjs';
import { room } from './fixtures/music/make.mjs';
import { judge, song } from './fixtures/music/songs.mjs';
import { agrees, back, check, editsIn, untouched, xmlIn } from './support/music-check.mjs';
import { random } from './support/random.mjs';

const ROUNDS = Number(process.env.MUSIC_ROUNDS ?? 40);
const SEED = Number(process.env.MUSIC_SEED ?? 1);

/** 随手一步，照现在的样子做：新的文档；没什么可动的回 null。 */
function step(r, documents, t, id) {
  const edits = editsIn(documents), plan = project(t, edits), keys = t.tracks.map(({ key }) => key);
  if (r.int(5) === 0 || plan.length < 3) return new Map([...documents, ...act({ do: 'level', track: r.pick(keys), set: r.int(2) ? { gain: r.pick([0, 0.25, 0.707107, 1]) } : { mute: r.int(2) === 1 } }, documents)]);
  const point = (most) => { const grid = r.pick([1, 1, 4, 3, 1e6]); return Math.min(most, q(Math.round(r.next() * most * grid) / grid)); };
  const [a, b] = [point(plan.length), point(plan.length)].sort((x, y) => x - y), time = [a, Math.min(b, q(a + plan.length / 2))];
  if (time[1] - time[0] < 0.01) return null;
  const tracks = [undefined, undefined, [r.pick(keys)], keys.slice(0, 2)][r.int(4)], whole = tracks === undefined || tracks.length === keys.length;
  const wish = r.int(2) ? { do: 'cut', time } : { do: 'move', time, to: point(whole ? plan.length : q(plan.length - time[1] + time[0])) };
  const edit = record(plan, { ...wish, ...(tracks ? { tracks } : {}) }, id, edits);
  if (!edit) return null;
  const { hid, order, ...given } = edit, made = act({ do: 'edit', edit: given }, documents);
  assert.deepEqual(made.get(`edits/${id}`).order, order, '次序号');
  return new Map([...documents, ...made]);
}

/** 攒着一起过 xmllint：一份一个进程太慢。 */
function schema(here) {
  const xsd = cached('schema'), texts = [];
  let tool = xsd !== null;
  if (tool) try { execFileSync('xmllint', ['--version'], { stdio: 'pipe' }); } catch { tool = false; }
  return {
    tool,
    add: (text, seed) => { if (tool) texts.push([text, seed]); },
    flush() {
      for (let at = 0; at < texts.length; at += 200) {
        const files = texts.slice(at, at + 200).map(([text, seed], n) => { const path = join(here.dir, `x${at + n}-种子${seed}.xml`); writeFileSync(path, text); return path; });
        try { execFileSync('xmllint', ['--noout', '--schema', xsd, ...files], { stdio: 'pipe', maxBuffer: 1 << 26 }); } catch (error) { assert.fail(`过不了规格：${String(error.stderr).split('\n').filter((line) => /error/.test(line)).slice(0, 3).join('\n')}`); }
        files.forEach((path) => unlinkSync(path));
      }
      return texts.length;
    },
  };
}

async function walk(t, make, rounds) {
  const here = room(), xsd = schema(here), count = { 写: 0, 拒: 0, 撤: 0, 撤不掉: 0 }, why = {}, red = [];
  let hurried; // 裁判看：挪过去的哪一截，两处的速度真不一样
  const refused = (no, documents) => {
    // 写完自己核对不上才拒的，是写错了；说速度不一样的，只有挪几条轨的时候才会。
    check(!/对不上|多出来|认不回来/.test(no), no);
    if (/速度不一样/.test(no)) check(hurried(documents), no);
    count.拒 += 1;
    const kind = no.replace(/「[^」]*」/g, '「…」').replace(/[\d.]+/g, 'N');
    why[kind] = (why[kind] ?? 0) + 1;
  };
  try {
    for (let seed = SEED; seed < SEED + rounds; seed += 1) {
      const r = random(seed);
      try {
        const source = make(r, here), { documents: first, problem } = await read(source, 'dawproject');
        check(problem === undefined, `原件读不了：${problem}`);
        const shape = index(first), text = xmlIn(source), was = judge(text), to = join(here.dir, 'out.dawproject');
        if (seed % 10 === 0) xsd.add(text, seed);
        hurried = (now) => {
          const plan = project(shape, editsIn(now)), { then } = back(plan, shape);
          // 从片段开头以前十拍数起，藏着的前半截也算（playStart 造得最长三秒）：里面按另一种时间走的跟着它。
          return [...plan.lanes.values()].flat().some(({ clip, was: [a, b], now: [c] }) => {
            const start = shape.clips.find(({ key }) => key === clip).at[0] - 10;
            return Array.from({ length: 4001 }, (_, n) => start + ((b - start) * n) / 4000).some((x) => Math.abs(was.tempo(Math.max(0, x)) - was.tempo(then(Math.max(0, c + x - a)))) > 1e-6);
          });
        };
        let documents = first;
        const write = async () => {
          // 收之前问的和写的时候说的是同一句；写得了的隔几回问一次。
          const said = await put(source, documents, to).then((hash) => ({ hash }), (error) => (error.code === 'invalid' ? { no: error.message } : Promise.reject(error)));
          if (said.no !== undefined || r.int(4) === 0) assert.equal(refusal(source, documents), said.no);
          if (said.no !== undefined) return said.no;
          const { hash } = said, made = here.source(to);
          check(made.hash === hash, '回的摘要不是写出来那份的');
          count.写 += 1;
          const out = xmlIn(made), now = judge(out);
          if (seed % 10 === 0) xsd.add(out, seed);
          untouched(was, now, source, made, shape, documents);
          agrees(r, was, now, shape, documents);
          check((await read(made, 'dawproject')).problem === undefined, '写出来的读不了');
          return null;
        };
        for (let n = 0; n < 4; n += 1) {
          let next;
          try {
            next = step(r, documents, shape, `e${n}`);
          } catch (error) {
            if (error.code !== 'invalid') throw error;
            refused(error.message, documents); // 当场就说改不了的（音量有自动化管着）
          }
          if (!next) continue;
          const before = documents;
          documents = next;
          const no = await write();
          if (no === null) continue;
          refused(no, documents);
          documents = before; // 整步不做
        }
        // 一步步撤，次序随手挑；撤不掉的等别的撤了再来。
        for (let left = editsIn(documents); left.length > 0; left = editsIn(documents)) {
          const free = left.filter(({ id }) => !held(shape, left, left.filter((one) => one.id !== id)));
          check(free.length > 0, '一步都撤不掉');
          count.撤不掉 += left.length - free.length;
          documents = new Map([...documents].filter(([path]) => path !== `edits/${r.pick(free).id}`));
          count.撤 += 1;
          const no = await write();
          // 撤完剩下的几步凑在一起写不了，也是整步不做：撤还没落，文件停在上一份。这里接着往下撤。
          if (no !== null) {
            refused(no, documents);
            count.撤完写不了 = (count.撤完写不了 ?? 0) + 1;
          }
        }
        for (const { key } of shape.tracks) documents = new Map([...documents, ...act({ do: 'level', track: key, set: { gain: null, mute: null } }, documents)]);
        await put(source, documents, to);
        check(readFileSync(to).equals(readFileSync(source.path)), '全撤了，和原件不是逐字节一样');
      } catch (error) {
        red.push(`种子 ${seed}：${error.message}`);
        console.error(red.at(-1)); // 跑得久，红了当时就看得到
        if (red.length === 5) break;
      }
    }
    check(red.length === 0, () => red.join('\n'));
    count.过规格 = xsd.flush();
    t.diagnostic(`种子 ${SEED}～${SEED + rounds - 1}，${JSON.stringify(count)}，拒的话 ${JSON.stringify(why, null, 1)}`);
    return count;
  } finally {
    here.done();
  }
}

test('随手造的工程：每一步写出来都和重放一样，没动的一个字不动；全撤了和原件逐字节一样', async (t) => {
  const count = await walk(t, (r, here) => here.put(song(r).bytes, 'song.dawproject'), ROUNDS);
  check(count.写 > ROUNDS * 2, `大多数应当写得了：${JSON.stringify(count)}`);
});

test('Bitwig 导出的 canon：同上', { skip: !cached('canon') && '没取样本' }, async (t) => {
  await walk(t, (r, here) => here.source(cached('canon')), Math.ceil(ROUNDS / 4));
});
