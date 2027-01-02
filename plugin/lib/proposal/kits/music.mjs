// 音乐面板的现成算法（docs/runtime.md 第 4.2 节的 kit）。只把地址和数摆成一张单子，写法和助手的 write 一样；
// 由单子变成文档、收不收、是哪一步收不了，都在 music/asked.mjs 的 carryOut。地址要带版本（`曲.dawproject@3#time[8b:16b]`），没写的那边收不了，这里原样摆上去。
// musicKit 是一个自成一体的函数：它的源码原样送进 Worker（sandbox.mjs 的 workerSource），里面只能引用 musicKit.uses 里写着的（文件末尾）。
import { base, gainAt, timesOf } from '../../music/edit.mjs';
import { q } from '../../timeline/q.mjs';

export function musicKit(artifact) {
  const docs = artifact?.docs ?? {};
  const trackOf = (key) => (docs instanceof Map ? docs.get(`tracks/${key}`) : docs[`tracks/${key}`]);
  const addressed = (line, what) => {
    if (typeof line !== 'string' || line.trim() === '') throw new Error(`${what}要写一行地址，现在是 ${JSON.stringify(line)}`);
    return line.trim();
  };
  // 占位名：单子里认是哪一条用的，真的编号由 carryOut 起。
  const step = (name, data) => [{ op: 'set', path: `edits/${name}`, data }];
  /** 哪几条轨：键、`tracks/A+C`、整行地址，或它们的一组。 */
  const keysOf = (tracks) => [...new Set([tracks].flat().flatMap((one) => addressed(one, '哪条轨').replace(/^.*#/, '').replace(/^tracks\//, '').split('+')))];
  /** 改一条轨的一项：和现在一样的不写，和原件一样的写 null（退回原样）。 */
  const level = (key, name, want, own) => {
    const track = trackOf(key);
    if (track && (track[name] ?? own) === want) return [];
    return [{ op: 'update', path: `tracks/${key}`, patch: { [name]: track && want === own ? null : want } }];
  };

  const 剪 = (地址) => step(`剪 ${addressed(地址, '剪')}`, { cut: addressed(地址, '剪') });
  const 挪 = (地址, 到) => step(`挪 ${addressed(地址, '挪')}`, { move: addressed(地址, '挪'), before: addressed(到, '挪到哪') });
  const 音量 = (轨, 倍数) => {
    if (!Number.isFinite(倍数) || 倍数 < 0) throw new Error(`音量写原来的几倍，1 是原样，现在是 ${JSON.stringify(倍数)}`);
    return keysOf(轨).flatMap((key) => level(key, 'gain', gainAt(trackOf(key) ?? {}, 倍数), trackOf(key)?.level));
  };
  const 静音 = (轨, 要 = true) => keysOf(轨).flatMap((key) => level(key, 'mute', Boolean(要), trackOf(key)?.muted ?? false));
  /** 一条轨现在的样子：{ 音量（原来的几倍）, 静音 }。 */
  const 现在 = (轨) => {
    const [key] = keysOf(轨), track = trackOf(key);
    if (!track) throw new Error(`没有轨 ${key}`);
    return { 音量: timesOf(track), 静音: track.mute ?? track.muted ?? false };
  };

  /** compute 交回时过一遍（sandbox.mjs）：几串直接摆在一个数组里的摊平，同一条轨、同一步写了两回的合成一条。这样数第几步，和单子上的一条一条对得上。 */
  const settle = (writes) => {
    if (!Array.isArray(writes)) return writes;
    const out = new Map();
    for (const [n, write] of writes.flat(Infinity).entries()) {
      const known = out.get(write?.path), both = known?.op === 'update' && write.op === 'update';
      out.set(write?.path ?? n, both ? { ...write, patch: { ...known.patch, ...write.patch } } : write);
    }
    return [...out.values()];
  };
  return { 剪, 挪, 音量, 静音, 现在, settle };
}

/** 跟着源码一起送进 Worker 的函数，互相引用，一个都不能少。 */
musicKit.uses = Object.freeze({ q, base, gainAt, timesOf });
