// 单条录音：一条轨一个片段，按秒。不引 node:。

import { q } from '../timeline/q.mjs';

/** `measured` 是 media.mjs 的 measure 给的 { frames, rate, channels }。回和 daw.mjs 一样的那一份工程，加上读过的录音。 */
export function readSingle({ hash, size }, { frames, rate, channels }) {
  const seconds = frames / rate; // 素材那一侧不舍入，编排那一侧六位
  const ref = 'self';
  return {
    project: {
      unit: 's',
      tempo: [],
      meter: [],
      marks: [],
      lacks: [],
      refs: new Map([[ref, { path: '' }]]),
      tracks: [{ key: 't1', name: '', kind: 'audio', up: null, level: 1, muted: false, lacks: [], clips: [{ at: [0, q(seconds)], ref, in: 0, out: seconds }] }],
    },
    media: new Map([[ref, { hash, in: 'self', size, seconds: q(seconds), rate, channels, frames }]]),
  };
}
