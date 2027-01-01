// 一份工程从头走到尾的台子：真的缓冲层、批注、工具、路由和磁盘上的文件（three-d-env.mjs），加上人在页面上的几个动作。
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { musicFormat } from '../../plugin/lib/formats/music.mjs';
import { index } from '../../plugin/lib/music/documents.mjs';
import { project as replayed } from '../../plugin/lib/timeline/plan.mjs';
import { record } from '../../plugin/lib/timeline/record.mjs';
import { audio, clip, daw, lane, project, track, warps, wav } from '../fixtures/music/make.mjs';
import { env } from './three-d-env.mjs';

export const PACK = { 'audio/a.wav': wav({ frames: 800, rate: 8000 }) };
const loop = warps(audio('audio/a.wav', 400, { rate: 8000 }), [[0, 0], [64, 32]]);
/** 拉着放的一段：一拍半秒。 */
export const at = (time, duration, more = {}, inside = loop) => clip({ time, duration, contentTimeUnit: 'beats', ...more }, inside);
/** 鼓、琴各一段放到底，`length` 拍。 */
export const band = (length = 40, more = {}) => daw(project({
  tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }), lanes: lane('t0', at(0, length)) + lane('t1', at(0, length)), ...more,
}), PACK);

export const editsIn = (documents) => [...documents].flatMap(([path, one]) => (path.startsWith('edits/') ? [one] : []));
export const planOf = (documents) => replayed(index(documents), editsIn(documents));
/** 每条轨现在放着什么：[[原件上的, 现在的], …]。 */
export const lanesOf = (documents) => Object.fromEntries([...planOf(documents).lanes].map(([key, list]) => [key, list.map(({ was, now }) => [was, now])]));

export const SONG = '曲.dawproject';
/** 打开一份工程。`person(栈)` 是一页：{ edit(现在的样子上做一步), level, undo, redo, steps }；`refused` 为真的回答是没收的那句。 */
export async function desk(t, bytes = band(), file = SONG, format = musicFormat) {
  const e = await env(t, { [file]: bytes }, { format });
  await e.open(file);
  let n = 0;
  const documents = () => e.documents(file);
  const act = async (stack, body, session = 's1') => {
    const src = (await documents()).get('timeline').src;
    const res = await e.ask('POST', `/files/${e.id(file)}/act`, { session, writeId: `w-${(n += 1)}`, stack, src, ...body });
    return res.json();
  };
  const done = async (answer) => {
    const got = await answer;
    assert.equal(got.error, undefined, got.error?.message);
    return got;
  };
  return Object.assign(e, {
    now: documents,
    act,
    /** 同一会话挨着的几版，版本列表上合成一行：要一版一版看的，各用各的会话。 */
    person: (stack = 'st', session = 's1') => ({
      async edit(now, id = `p${(n += 1)}`) {
        const docs = await documents(), edits = editsIn(docs), edit = record(planOf(docs), now, id, edits);
        return done(act(stack, { do: 'edit', edit: { src: edit.src, id, op: edit.op } }, session));
      },
      level: (track, set) => done(act(stack, { do: 'level', track, set }, session)),
      undo: () => done(act(stack, { do: 'undo' }, session)),
      redo: () => done(act(stack, { do: 'redo' }, session)),
      async steps() {
        const { undo, redo } = await (await e.ask('GET', `/files/${e.id(file)}/steps?stack=${stack}`)).json();
        return [undo?.say ?? null, redo?.say ?? null];
      },
    }),
    version: async () => (await e.buffer.snapshot(e.id(file))).version,
    /** 写完以后磁盘上的字节。 */
    async written() {
      await e.buffer.flush(e.id(file));
      const { saved, problem } = await e.buffer.snapshot(e.id(file));
      assert.deepEqual([saved, problem], [true, null]);
      return e.disk(file);
    },
    /** `work` 做完，文件没被碰过、版本没长。 */
    async untouched(work) {
      const look = async () => [(await stat(join(e.checkout, file), { bigint: true })).mtimeNs, await e.version()];
      await e.written();
      const before = await look(), answer = await work();
      await e.buffer.flush(e.id(file));
      assert.deepEqual(await look(), before, '文件、版本都没动');
      return answer;
    },
    /** 助手写。地址照现在这一版写：`#time[0b:4b]` 前面的文件名和版本号补上。 */
    async agent(writes, session = 's2') {
      const { version } = await e.buffer.snapshot(e.id(file)), line = (one) => (typeof one === 'string' && one.startsWith('#') ? `${file}@${version}${one}` : one);
      await e.call('read', { file }, session);
      return e.call('write', { file, writes: writes.map(({ data, ...one }) => ({ ...one, ...(data ? { data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, line(value)])) } : {}) })) }, session);
    },
    hash: async (path) => (await e.buffer.snapshot(e.id(file))).documents.find((one) => one.path === path)?.sha256,
  });
}
