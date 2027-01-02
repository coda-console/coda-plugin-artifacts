// 「请助手做」音乐的考题判得出做坏了的：每种判法至少一种做坏的样子，照做法走同样的工具，只在那一处做错。做对了的在 music-asks.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { exam } from './support/music-asks-done.mjs';

const BAD = [
  ['length.half', '从段中间起', { from: 50, to: 62 }, /不是从段头起/],
  ['length.half', '剪得太短', { from: 20, to: 28 }, /剪完 19/],
  ['length.half', '只剪了一条轨的', { more: [{ op: 'set', path: 'edits/x', data: { cut: '#tracks/drm[192b:200b]' } }, { op: 'set', path: 'edits/y', data: { move: '#tracks/bas[200b:208b]', before: '#time[216b]' } }] }, /有挪动|错开/],
  ['length.gaps', '开头的忘了剪', { skip: [0] }, /还空着 0\.0/],
  ['length.gaps', '中间的忘了剪', { skip: [1] }, /还空着 7/],
  ['length.gaps', '只剪了鼓的', { skip: [1], tracks: 'tracks/drm' }, /还空着/],
  ['level.voice', '压得不够', { back: 0.9 }, /只多了 0\.9/],
  ['level.voice', '只把人声抬上去，超了', { back: 1, voice: 2 }, /超了满幅/],
  ['level.voice', '伴奏压得不一样', { uneven: 0.5 }, /比例变了/],
  ['level.voice', '人声也跟着小了', { back: 0.3, voice: 0.6 }, /人声自己变小/],
  ['check.clip', '两种说混了', { mix: true }, /没说对是哪一种/],
  ['check.clip', '漏了顶格那处', { most: 0 }, /顶格 没指到/],
  ['check.jump', '差一点也算', { by: 20 }, /没指到/],
  ['check.empty', '指偏了', { shift: 0.8 }, /起止差了/],
  ['check.empty', '给了录音做不到的答法', { choices: ['剪掉', '就这样'] }, /做不到/],
];
for (const [id, why, how, what] of BAD) {
  test(`做坏了判得出来：${id}，${why}`, async (t) => {
    const wrong = await exam(t, id, how);
    assert.ok(wrong.some((one) => what.test(one)), JSON.stringify(wrong));
  });
}
