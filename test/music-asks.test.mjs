// 「请助手做」音乐的每个词一道考题：照技能 music 的 references/asks.md 那几步，经真的工具读、写、指，再由 support/music-asks.mjs 自己从声音里量。
// 词表（editor-kit/src/ask/music.ts）、做法（asks.md）、考题三处对得上，少一处就红。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { PANEL_APPLY, settleOn } from '../plugin/lib/music/asked.mjs';
import { MUSIC_ASKS, MUSIC_WHOLE } from '../plugin/lib/oa/asks.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { musicKit } from '../plugin/lib/proposal/kits/music.mjs';
import { audio, clip, daw, lane, project, track, wav } from './fixtures/music/make.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { barAt, dials, judge, JUDGES, PLANTED, sections, song } from './support/music-asks.mjs';
import { CHOICES, DOES, exam, open, sample } from './support/music-asks-done.mjs';
import { SONG } from './support/music-env.mjs';

const { asks } = musicFormat, TRY = fileURLToPath(new URL('../plugin/skills/music/scripts/try-proposal.mjs', import.meta.url));

test('词表、做法、判卷对得上：每个词有一段做法、一条判法，反过来也是；表不超过四行四词', () => {
  assert.deepEqual(Object.keys(JUDGES).sort(), ['dials', ...asks.all.map(({ id }) => id)].sort());
  assert.deepEqual([...sections].flatMap(([row, parts]) => [...parts.keys()].map((title) => `${row}·${title}`)).sort(), asks.all.map((one) => `${one.rowTitle}·${one.title}`).sort());
  for (const [, parts] of sections) for (const [title, body] of parts) for (const head of ['- 看：', '- 做：', '- 到哪为止：', '- 算对：']) assert.ok(body.includes(`\n${head}`), `「${title}」没写${head}`);
  assert.ok(MUSIC_ASKS.length <= 4 && MUSIC_ASKS.every(({ words }) => words.length <= 4));
  assert.deepEqual([asks.wholeFor('whole'), asks.wholeFor('track'), asks.wholeFor('time'), asks.wholeFor('recording')], [['dials'], [], [], []]);
  assert.deepEqual(MUSIC_WHOLE, { see: [], dials: ['whole'], most: { rows: 4, words: 4 } });
  assert.equal(musicFormat.skill, 'music');
});

test('判卷不碰助手用的那份数，也不碰页面摆词时问的那一份', async () => {
  const text = await readFile(new URL('./support/music-asks.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /loud\.mjs|useful\.mjs|\bloud\b|asksOn|quietOf/);
});

/* ---- 照做法做一遍 ---- */

for (const id of Object.keys(DOES)) test(`照做法做一遍，判得过：${asks.all.find((one) => one.id === id).say}`, async (t) => assert.deepEqual(await exam(t, id), []));

test('本来就没毛病的：照做法一处都不指，判得过；硬指一处判得出来', async (t) => {
  for (const id of ['check.clip', 'check.jump', 'check.empty']) assert.deepEqual(await exam(t, id, undefined, { plain: true }), [], id);
  const [made, name] = sample('check.jump', { plain: true }), stage = await open(t, made, name);
  await stage.point('#time[32b:80b]', '轻了 7 分贝', CHOICES);
  assert.match(judge('check.jump', { from: stage.from, to: await stage.to(), points: stage.points, planted: {} }).join(), /冤枉了 1 处/);
});

/* ---- 面板：挑剪法、给我几颗旋钮 ---- */

/** 一块面板拨到这样，算出来是什么样。和页面、采纳同一条路。 */
function panelled(documents, compute, inputs) {
  const writes = new Function(`return (${compute}\n);`)()(inputs, { docs: documents }, musicKit({ docs: documents })), settled = musicKit({ docs: documents }).settle(writes), { changed } = applyWrites(documents, settled, PANEL_APPLY);
  const { changes, unreadable } = settleOn({ file: SONG, at: () => documents })(documents, changed);
  assert.deepEqual(unreadable, []);
  return new Map([...documents, ...changes]);
}
async function tried(bytes, { panel, compute, start }) {
  const dir = await tempDir(), at = (name) => join(dir, name);
  await Promise.all(Object.entries({ [SONG]: bytes, 'p.json': JSON.stringify(panel), 'c.js': compute, ...(start ? { 's.js': start } : {}) }).map(([name, text]) => writeFile(at(name), text)));
  const { stdout } = await promisify(execFile)(process.execPath, [TRY, at('p.json'), at(SONG), '--compute', at('c.js'), ...(start ? ['--start', at('s.js')] : [])]);
  return stdout;
}
test('剪法给几个我挑：一块面板，打开时原样，两种剪法各不一样；写坏的判得出来', async (t) => {
  const made = song(), { from, e, to } = await open(t, made), cut = (a, b) => `kit.剪('${SONG}@1#time[${a}b:${b}b]')`;
  const given = { panel: { title: '几种剪法', controls: [{ id: 'pick', kind: 'choice', label: '怎么剪', value: 'now', options: [['now', '原样'], ['gaps', '去掉空白'], ['half', '留半分钟']].map(([value, label]) => ({ value, label })) }] },
    compute: `({ pick }, artifact, kit) => ({ now: [], gaps: [${cut(0, 3)}, ${cut(128, 144)}], half: [${cut(0, 192)}, ${cut(240, 264)}] })[pick]` };
  assert.match(await tried(made.bytes, given), /没发现要改的地方/);
  const { proposal } = await e.call('propose', { file: SONG, at: `${SONG}@1`, say: '三种剪法，听听看', ...given.panel, compute: given.compute });
  assert.equal(typeof proposal, 'string');
  const at = (pick) => panelled(from, given.compute, { pick }), stage = { from, to: await to(), sounds: made.sounds, rest: at('now') };
  assert.deepEqual(judge('length.pick', { ...stage, panels: [at('gaps'), at('half')] }), []);
  assert.match(judge('length.pick', { ...stage, panels: [at('gaps'), at('gaps')] }).join(), /有两项是一样的/);
  assert.match(judge('length.pick', { ...stage, panels: [at('gaps')] }).join(), /有 1 项/);
  assert.match(judge('length.pick', { ...stage, to: at('half'), panels: [at('gaps'), at('half')] }).join(), /还没挑就写了/);
});

const KEYS = { drm: '鼓', bas: '贝斯', pno: '琴', gtr: '吉他', pad: '铺底', voc: '人声' };
const few = (keys) => daw(project({ tracks: keys.map((id) => track({ id, name: KEYS[id], volume: id === 'drm' ? 0.5 : 0.8 })).join(''), lanes: keys.map((id) => lane(id, clip({ time: 0, duration: 16 }, audio('a.wav', 8, { rate: 8000 })))).join('') }), { 'a.wav': wav({ frames: 64_000, rate: 8000 }) });
test('给我几颗旋钮：做法里的两块照抄就能用，打开时不变，每颗只管它那一组；写坏的判得出来', async (t) => {
  for (const [keys, { panel, compute, start }, groups] of [
    [['voc', 'drm'], dials.few, { voc: ['voc'], drm: ['drm'] }],
    [Object.keys(KEYS), dials.many, { vocal: ['voc'], beat: ['drm', 'bas'], rest: ['pno', 'gtr', 'pad'] }],
  ]) {
    const bytes = few(keys), { from, to, e } = await open(t, { bytes });
    assert.match(await tried(bytes, { panel, compute, start }), /没发现要改的地方/);
    assert.equal(typeof (await e.call('propose', { file: SONG, at: `${SONG}@1`, say: '自己拨拨看', ...panel, compute, ...(start ? { start } : {}) })).proposal, 'string');
    const still = { ...Object.fromEntries(panel.controls.map(({ id, value }) => [id, value])), ...(start ? new Function(`return (${start}\n);`)()({ docs: from }, musicKit({ docs: from })) : {}) };
    const at = (code, more) => panelled(from, code, { ...still, ...more }), ends = (code) => panel.controls.flatMap(({ id, min, max }) => [min, max].map((value) => ({ id, documents: at(code, { [id]: value }) })));
    const given = { from, to: await to(), panel, groups };
    assert.deepEqual(judge('dials', { ...given, rest: at(compute, {}), ends: ends(compute) }), []);
    const loose = compute.replace("'tracks/' + key", "'tracks/drm'");
    assert.notEqual(judge('dials', { ...given, rest: at(loose, {}), ends: ends(loose) }).length, 0);
    const bold = `(inputs, artifact, kit) => kit.音量('tracks/drm', 0.3)`;
    assert.match(judge('dials', { ...given, rest: at(bold, {}), ends: [] }).join(), /打开时就变了/);
  }
});

test('两行一起要的：做完后一样，前一样判得还过', async (t) => {
  const made = song(), stage = await open(t, made);
  await DOES['length.half'](stage);
  const cut = await stage.to();
  await DOES['level.voice'](stage);
  const to = await stage.to(), levels = new Map([...to].map(([path, data]) => [path, path.startsWith('tracks/') ? cut.get(path) : data]));
  assert.deepEqual(judge('length.half', { from: stage.from, to: levels, sounds: made.sounds }), []);
  assert.deepEqual([barAt(1), PLANTED.gap[1] - PLANTED.gap[0]].map((one) => Math.round(one * 10)), [24, 96]);
  assert.deepEqual(['drm', 'bas', 'pno'].map((key) => to.get(`tracks/${key}`).gain), [0.7, 0.7, 0.7]);
});
