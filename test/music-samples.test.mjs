// 公开的真样本：先 node test/fixtures/music/fetch.mjs，没取过就跳过。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { index, read } from '../plugin/lib/music/read.mjs';
import { cached } from './fixtures/music/fetch.mjs';
import { room } from './fixtures/music/make.mjs';

const opened = async (path) => {
  const here = room();
  try {
    const out = await read(here.source(path), 'dawproject');
    assert.equal(out.problem, undefined);
    return { timeline: out.documents.get('timeline'), tracks: out.documents.get('timeline').order.map((key) => out.documents.get(`tracks/${key}`)), t: index(out.documents) };
  } finally {
    here.done();
  }
};

test('Bitwig 导出的 canon：四条轨两个片段，吉他没拉伸、没循环', { skip: !cached('canon') && '没取样本' }, async () => {
  const { timeline, tracks, t } = await opened(cached('canon'));
  assert.equal(timeline.unit, 'b');
  assert.equal(timeline.length, 48);
  assert.deepEqual(timeline.tempo, [[0, 150, 'hold']]);
  assert.deepEqual(timeline.meter, [[0, 4, 4]]);
  assert.equal(timeline.lacks, undefined);
  assert.deepEqual(tracks.map((track) => [track.name, track.kind, track.level, track.clips.length]), [
    ['Acoustic Piano (Nektar)', 'notes', 0.316228, 1],
    ['canon_guitar_150bpm', 'audio', 0.316228, 1],
    ['FX 1', 'effect', 1, 0],
    ['Master', 'master', 1, 0],
  ]);
  assert.deepEqual(tracks[0].lacks, ['插件和效果不会执行', '音符轨：软件里的乐器我们放不出声']);
  assert.equal(tracks[1].lacks, undefined);
  const [media] = Object.keys(timeline.media);
  assert.deepEqual(timeline.media[media], { in: 'pack', path: 'audio/canon_guitar_150bpm.wav', size: 1694174, seconds: 19.2, rate: 44100, channels: 1, frames: 846720 });
  assert.deepEqual(t.clips, [
    { key: 'id2-1', track: 'id2', at: [4, 40], in: 0, out: 36 },
    { key: 'id9-1', track: 'id9', at: [0, 48], media, in: 0, out: 19.2 },
  ]);
});

test('手写的小样本：两条轨、没有片段、插件说出来', { skip: !cached('lens') && '没取样本' }, async () => {
  const { tracks, t } = await opened(cached('lens'));
  assert.deepEqual(tracks.map((track) => [track.name, track.lacks]), [['Guitar', ['插件和效果不会执行']], ['Master', undefined]]);
  assert.deepEqual(t.clips, []);
});
