// 重放：原件加上记着的几步，算出现在的样子。规矩只写在这里；记一步、问能不能撤、比两版、跟批注都拿它的结果。
// 改动（Edit）的样子见 README.md。原件（T）和改动都不改。
import { clockOf, gather, join, lay, minus, narrow, q, seal, spanOf, tempoAlong, through, without } from './q.mjs';

/** 哪一步在前：次序号、批内序号，都一样的比编号。编号照字符比，不看地区，模块和页面排得一样。 */
const byOrder = (a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * 重放一遍，留着来历：
 * - lanes：轨 → 这条轨上的内容 [{ clip, was（在原件编排里的哪一段）, on（现在摆在原件时间的哪一段）, by（哪一步放过来的，没动过是 null） }]，剪掉的时间里的也在；
 * - gone：被盖掉、剪掉的内容，同上，on 是没的时候在哪，by 是哪一步弄没的，另带 track；
 * - cuts：全轨剪掉的时间 [{ by, span }]；
 * - axis：原件时间 on 对现在 now，一段一段，照现在的次序。
 */
export function replay(t, edits) {
  const steps = edits.filter(({ src }) => src === t.src).sort(byOrder);

  // 一、只动几条轨的，都在原件的时间上做。
  const lanes = new Map(t.tracks.map(({ key }) => [key, []]));
  for (const { key, track, at } of t.clips) lanes.get(track).push({ clip: key, was: at, on: at, by: null });
  let gone = [];
  /** 从一条轨上拿走 `axis` 轴落在 `span` 里的（给了 `clip` 就只拿它的），回拿走的几截。 */
  const lift = (track, axis, other, span, clip) => {
    const taken = [], stay = [];
    for (const piece of lanes.get(track)) {
      const hit = clip === undefined || piece.clip === clip ? narrow(piece, axis, other, span) : null;
      if (hit) taken.push(hit);
      stay.push(...(hit ? without([piece], axis, other, [span]) : [piece]));
    }
    lanes.set(track, stay);
    return taken;
  };
  const lose = (track, by, pieces) => gone.push(...pieces.map((piece) => ({ ...piece, track, by })));
  for (const { id, op } of steps) {
    for (const { track, clip, time } of op.clear ?? []) lose(track, id, lift(track, 'was', 'on', spanOf(time), clip));
    if (!op.paste) continue;
    // 先照身份把源头都拿走，再清落处，再照当时记的铺：源头和落处叠着也对。
    for (const { track, parts } of op.paste) for (const { part: { clip, time } } of parts) lift(track, 'was', 'on', spanOf(time), clip);
    const onto = lay(op.onto, 'on', 'off');
    for (const { track, parts } of op.paste) {
      for (const span of op.onto) lose(track, id, lift(track, 'on', 'was', span));
      for (const { part: { clip, time }, at } of parts) {
        const was = spanOf(time), [{ off }] = lay([was], 'was', 'off', at);
        lanes.get(track).push(...through({ clip, was, off }, 'was', 'off', onto, 'on').map(({ off: _, ...piece }) => ({ ...piece, by: id })));
        gone = gone.flatMap((piece) => (piece.clip === clip ? without([piece], 'was', 'on', [was]) : [piece]));
      }
    }
  }

  // 二、全轨的挪：抽出来，插到指定的那一刻前面。剪掉的时间还在里头，所以那一刻一定找得到。
  let order = [[0, t.length]];
  for (const { op: { move, before } } of steps) {
    if (!move) continue;
    const rest = minus(order, move);
    order = before === 'end' ? [...rest, ...move] : rest.flatMap((span) => (span[0] <= before && before < span[1] ? [...minus([span], [[before, Infinity]]), ...move, [before, span[1]]] : [span]));
  }

  // 三、去掉全轨剪的，余下的一段接一段。
  const cuts = steps.flatMap(({ id, op }) => (op.cut ?? []).map((span) => ({ by: id, span })));
  const axis = lay(join(minus(order, cuts.map(({ span }) => span))), 'on', 'now');
  return { lanes, gone, cuts, axis };
}

/** 只要这几条轨：{ t, edits }。别的轨、片段、动别的轨的那几截都去掉，照它重放出来的这几条和大家的时间，与整份重放的一样。 */
export function sliced(t, edits, tracks) {
  const some = new Set(tracks), on = ({ track }) => some.has(track);
  return {
    t: { ...t, tracks: t.tracks.filter(({ key }) => some.has(key)), clips: t.clips.filter(on) },
    edits: edits.map((edit) => {
      const { op } = edit;
      return op.clear ? { ...edit, op: { clear: op.clear.filter(on) } } : op.paste ? { ...edit, op: { ...op, paste: op.paste.filter(on) } } : edit;
    }),
  };
}

/** 现在听得到的一条轨：{@link replay} 的内容接上现在的时间。 */
export const heard = (pieces, axis) => pieces.flatMap((piece) => through(piece, 'was', 'on', axis, 'now'));

/** 现在的样子（接口见 README.md 的 Plan）。同样的原件和改动，怎么撤、怎么重做过都是同一个样子。 */
export function project(t, edits) {
  const { lanes, axis } = replay(t, edits);
  const rank = new Map(t.clips.map(({ key }, n) => [key, n]));
  const passes = new Map(t.clips.filter(({ loop }) => loop).map((clip) => [clip.key, materialOf(t, clip).passes]));
  const now = (pieces) => {
    const list = heard(pieces, axis).flatMap(({ on: _on, by: _by, ...piece }) => passes.get(piece.clip)?.flatMap(({ pass, was }) => {
      const part = narrow(piece, 'was', 'now', was);
      return part ? [{ ...part, pass }] : [];
    }) ?? [piece]);
    // 先照片段排，并起来，再照现在的先后排；叠着的照原件里的先后。
    list.sort((a, b) => rank.get(a.clip) - rank.get(b.clip) || a.now[0] - b.now[0]);
    return seal(list, 'was', 'now', (a, b) => a.clip === b.clip && a.pass === b.pass).sort((a, b) => a.now[0] - b.now[0]);
  };
  const across = (spans, a, b) => spans.flatMap((span) => axis.map((link) => narrow(link, a, b, span)?.[b]).filter(Boolean));
  return {
    src: t.src,
    length: axis.at(-1)?.now[1] ?? 0,
    tempo: tempoAlong(t.tempo, axis),
    lanes: new Map([...lanes].map(([track, pieces]) => [track, now(pieces)])),
    toNow: (spans) => gather(across(spans, 'on', 'now')),
    toThen: (span) => across([span], 'now', 'on'),
  };
}

/**
 * 一个片段的编排时间和素材时间怎么换：{ unit, passes: [{ pass?, was（编排里的哪一段）, 没循环的没有 pass }], when(素材时间, pass) → 编排时间, media(编排时间, pass) → 素材时间（不舍入） }。
 * 有录音的素材按秒，没有的（音符）按原件的轴。没写 `stretch` 的照原速放，快慢由速度表定；写了的，轴上走一个单位、素材走这么多秒。
 * 循环的：第一遍从入点放到循环尾，往后每遍从循环头放到循环尾。每一遍的界都从片段开头算，不一遍一遍累加。
 */
export function materialOf(t, { at: [start, end], in: first, loop, media, stretch }) {
  const clock = clockOf(t.unit, t.tempo), zero = clock.seconds(start), rate = media === undefined ? 1 : stretch;
  const spent = (x) => (rate === undefined ? clock.seconds(x) - zero : (x - start) * rate); // 从片段开头放到 x，走掉多少素材
  const after = (amount) => (rate === undefined ? clock.axis(zero + amount) : q(start + amount / rate));
  const ahead = (pass = 1) => (pass === 1 ? -first : loop[1] - first + (pass - 2) * (loop[1] - loop[0]) - loop[0]); // 这一遍的素材时间加上它，是走掉多少。素材那一侧不归到六位：舍了，放到后面几遍会多出一小截
  const when = (x, pass) => after(x + ahead(pass)), material = (x, pass) => spent(x) - ahead(pass);
  const passes = [];
  for (let pass = 1, at = start; at < end; pass += 1) {
    let stop = loop ? Math.min(end, when(loop[1], pass)) : end;
    if (stop <= at && pass === 1) continue; // 入点就在循环尾上，没有第一遍
    if (stop <= at) stop = end; // 循环短得不到一格：剩下的都算这一遍
    passes.push({ ...(loop ? { pass } : {}), was: [at, stop] });
    at = stop;
  }
  return { unit: media === undefined ? t.unit : 's', passes, when, media: material };
}
