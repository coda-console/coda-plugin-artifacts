// 写出来的工程对不对，照另写的裁判（fixtures/music/songs.mjs）核：随机写回、随机走步共用。
import assert from 'node:assert/strict';
import { bytesOf, entriesOf } from '../../plugin/lib/music/pack.mjs';
import { project } from '../../plugin/lib/timeline/plan.mjs';
import { q } from '../../plugin/lib/timeline/q.mjs';

export const check = (ok, what) => { if (!ok) assert.fail(typeof what === 'function' ? what() : what); };
export const xmlIn = (source) => bytesOf(source, entriesOf(source).get('project.xml'), 1 << 25).toString('utf8');
export const editsIn = (documents) => [...documents].flatMap(([path, one]) => (path.startsWith('edits/') ? [one] : []));

/** 现在的一刻是原件的哪一刻（大家的时间）；`home` 是现在一段接一段放着的原件时间。 */
export function back(plan, t) {
  const home = plan.length > 0 ? plan.toThen([0, plan.length]) : [];
  const then = (x) => {
    let past = 0;
    for (const [a, b] of home) {
      if (x < past + b - a) return a + x - past;
      past += b - a;
    }
    return t.length + x - past;
  };
  return { home, then };
}

/** 写出来的一份，一条轨一条轨、一刻一刻问裁判：和原件上该在那一刻的一样。 */
export function agrees(r, was, now, t, documents) {
  // 不取整格上的：原件里差不到一格的零头（读法不算一截的）就在那种地方。
  const plan = project(t, editsIn(documents)), moments = new Set();
  for (const pieces of plan.lanes.values()) for (const { now: [a, b] } of pieces) for (const x of [a - 2e-4, a + 2e-4, (a + b) / 2 + 3.7e-5, b - 2e-4, b + 2e-4]) moments.add(x);
  const { home, then } = back(plan, t);
  const picked = [...moments].filter((x) => x > 0).sort(() => r.next() - 0.5).slice(0, 40);
  // 离哪条边都不近的才问：边上差一格不算错。
  for (const x of picked) {
    for (const [key, pieces] of plan.lanes) {
      if (pieces.some(({ now: [a, b] }) => Math.abs(x - a) < 1e-4 || Math.abs(x - b) < 1e-4)) continue;
      const here = pieces.filter(({ now: [a, b] }) => a <= x && x < b), from = new Set(here.map(({ was: [a], now: [b] }) => q(a - b)));
      check(from.size <= 1, `「${key}」第 ${x} 刻的几截不是从一处来的`);
      const wanted = here.length > 0 ? was.at(key, x + [...from][0]) : [], got = now.at(key, x);
      const line = (list) => JSON.stringify(list.map(({ what, at, on }) => [what, at, on]));
      const same = wanted.length === got.length && wanted.every((one, n) => one.what === got[n].what && one.on === got[n].on && Math.abs(one.at - got[n].at) < 2e-5);
      check(same, () => `「${key}」第 ${x} 刻\n  要 ${line(wanted)}\n  写 ${line(got)}`);
    }
  }
  for (const x of [...picked.slice(0, 12), t.length + 30]) {
    const from = then(x);
    if (home.some(([a, b]) => Math.abs(from - a) < 1e-4 || Math.abs(from - b) < 1e-4)) continue;
    check(Math.abs(was.tempo(from) - now.tempo(x)) < 1e-2, () => `第 ${x} 刻的速度：要 ${was.tempo(from)}，写 ${now.tempo(x)}`);
    check(was.meter(from) === now.meter(x), () => `第 ${x} 刻的拍号：要 ${was.meter(from)}，写 ${now.meter(x)}`);
    for (let n = 0; n < was.moves; n += 1) check(Math.abs(was.move(n, from) - now.move(n, x)) < 1e-3, () => `第 ${n} 组自动化第 ${x} 刻：要 ${was.move(n, from)}，写 ${now.move(n, x)}`);
  }
  const marks = was.marks.flatMap(([at, name]) => {
    let past = 0;
    for (const [a, b] of [...home, [t.length, Infinity]]) {
      if (q(at) >= a && q(at) < b) return [[past + at - a, name]];
      past += b - a;
    }
    return [];
  }).sort((a, b) => a[0] - b[0]);
  check(marks.length === now.marks.length && marks.every(([at, name], n) => name === now.marks[n][1] && Math.abs(at - now.marks[n][0]) < 2e-6), () => `标记：要 ${JSON.stringify(marks)}，写 ${JSON.stringify(now.marks)}`);
  for (const { key } of t.tracks) {
    const { gain, mute, level, muted } = documents.get(`tracks/${key}`), channel = now.channel(key).children;
    const volume = channel.find(({ name }) => name === 'Volume').attrs, value = volume.unit === 'decibel' ? 10 ** (volume.value / 20) : Number(volume.value);
    check(Math.abs(value - (gain ?? level)) < 2e-6, `「${key}」的音量`);
    check((channel.find(({ name }) => name === 'Mute').attrs.value === 'true') === (mute ?? muted ?? false), `「${key}」的静音`);
  }
}

/** 没动的一个字不动：别的条目整段一样；编排外面、没碰的轨、没碰的片段，原文都还在。 */
export function untouched(was, now, source, made, t, documents) {
  const raw = (one) => {
    const entries = [...entriesOf(one).values()].sort((a, b) => a.header - b.header);
    return new Map(entries.map(({ name, header, data, packed }) => [name, one.read(header, data + packed - header)]));
  };
  const [before, after] = [raw(source), raw(made)];
  check([...before.keys()].join() === [...after.keys()].join(), '条目变了');
  for (const [name, bytes] of before) if (name !== 'project.xml') check(bytes.equals(after.get(name)), `条目 ${name} 变了`);
  for (const name of ['Application', 'Transport', 'Scenes']) check(was.project.children.find((one) => one.name === name).text === now.project.children.find((one) => one.name === name).text, `${name} 变了`);
  const edits = editsIn(documents), whole = edits.some(({ op }) => op.cut || op.move), touched = new Set(edits.flatMap(({ op }) => [...op.clear ?? [], ...op.paste ?? []].map(({ track }) => track)));
  for (const { key } of t.tracks) {
    const one = documents.get(`tracks/${key}`);
    if (one.gain === undefined && one.mute === undefined) check(was.channel(key).text === now.channel(key).text, `「${key}」的通道变了`);
    if (!whole && !touched.has(key) && was.rows.has(key)) check(was.rows.get(key).text === now.rows.get(key).text, `「${key}」没动，写出来变了`);
  }
}
