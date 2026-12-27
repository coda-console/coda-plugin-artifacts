// 试跑脚本查「两个控件抢同一处」（plugin/lib/try-cli.mjs，判法在 plugin/lib/proposal/probe.mjs）：三种格式都报得出来，
// 说清哪两个、哪一处、听谁的、怎么改；两个都起作用的、写了 when 的、写成预设的不报。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { PLUGIN, tempDir } from './support/mock-coda.mjs';
import { script } from './support/script.mjs';

const BOARD = await readFile(join(PLUGIN, 'fixtures', 'proposals', 'launch-plan.board.json'), 'utf8');
const DOC = '# 题\n\n语气：平\n\n尾巴，可以删。\n';
const PAGE = '<!doctype html>\n<html><head><meta charset="utf-8"><style>\n:root { --gap: 16px; }\n.card { padding: 20px; margin: var(--gap); }\n</style></head><body><div class="card">内容</div></body></html>\n';
const FILES = { board: ['b.board.json', BOARD], markdown: ['d.md', DOC], html: ['p.html', PAGE] };
const slider = (id, label, more = {}) => ({ id, kind: 'slider', label, min: 0, max: 40, step: 10, value: 0, ...more });
const pick = (id, label, values, more = {}) => ({ id, kind: 'choice', label, options: values.map((value) => ({ value, label: value })), value: values[0], ...more });

async function tried(format, controls, compute, more = {}) {
  const dir = await tempDir();
  const [name, content] = FILES[format];
  await writeFile(join(dir, 'p.json'), JSON.stringify({ title: 't', controls, compute, ...more }));
  await writeFile(join(dir, name), content);
  const result = await script(join(PLUGIN, 'skills', format, 'scripts', 'try-proposal.mjs'), join(dir, 'p.json'), join(dir, name));
  return result.stdout + result.stderr;
}
const REMEDY = /抢同一处的这样改，照先后挑头一个说得通的：[^\n]*预设[^\n]*when[^\n]*合成一个控件/;
/** 三种格式里各一对：后写的赢（`fight`）、两个都算数（`both`）。`only`：细处的那个只在「不管」时有用。 */
const CASES = {
  board: {
    controls: [slider('gap', '间距'), pick('density', '密度', ['不管', '紧凑'])],
    fight: '(inputs, artifact, kit) => { const dx = inputs.density === "紧凑" ? 5 : inputs.gap / 4; return dx ? kit.moveBy(["n1"], 0, dx) : []; }',
    both: '(inputs, artifact, kit) => { const dx = (inputs.density === "紧凑" ? 5 : 0) + inputs.gap / 4; return dx ? kit.moveBy(["n1"], 0, dx) : []; }',
    said: /「间距」（gap）和「密度」（density）抢同一处：「密度」是 "紧凑" 时怎么拨「间距」都动不了 n1 的 y，听「密度」的/,
  },
  markdown: {
    controls: [pick('gap', '语气', ['平', '热', '冷']), pick('density', '场合', ['不管', '正式'])],
    fight: '(inputs, artifact, kit) => { const to = inputs.density === "正式" ? "郑重" : inputs.gap; return to === "平" ? [] : kit.replace("语气：平", "语气：" + to); }',
    both: '(inputs, artifact, kit) => { const to = inputs.gap + (inputs.density === "正式" ? "，郑重" : ""); return to === "平" ? [] : kit.replace("语气：平", "语气：" + to); }',
    said: /「语气」（gap）和「场合」（density）抢同一处：「场合」是 "正式" 时怎么拨「语气」都动不了「[^」]*平[^」]*」，听「场合」的/,
  },
  html: {
    controls: [slider('gap', '留白'), pick('density', '疏密', ['不管', '紧凑'])],
    fight: '(inputs, artifact, kit) => { const px = inputs.density === "紧凑" ? 8 : 20 + inputs.gap; return px === 20 ? [] : kit.set(".card", "padding", px + "px"); }',
    both: '(inputs, artifact, kit) => { const px = 20 + inputs.gap + (inputs.density === "紧凑" ? -8 : 0); return px === 20 ? [] : kit.set(".card", "padding", px + "px"); }',
    said: /「留白」（gap）和「疏密」（density）抢同一处：「疏密」是 "紧凑" 时怎么拨「留白」都动不了「[^」]*20px[^」]*」，听「疏密」的/,
  },
};

for (const [format, { controls, fight, both, said }] of Object.entries(CASES)) {
  test(`${format}：后写的赢的报出来，写了三种改法；两个都算数的、写了 when 的、写成预设的不报`, async () => {
    const [bad, sum, gated, preset] = await Promise.all([
      tried(format, controls, fight),
      tried(format, controls, both),
      tried(format, [{ ...controls[0], when: { id: 'density', is: ['不管'] } }, controls[1]], fight),
      tried(format, [controls[0]], both, { presets: [{ label: '紧凑', inputs: { gap: controls[0].options?.[1].value ?? 10 } }] }),
    ]);
    assert.match(bad, said);
    assert.match(bad, REMEDY);
    assert.equal(bad.match(/抢同一处：/g).length, 1, bad);
    for (const good of [sum, gated, preset]) {
      assert.doesNotMatch(good, /抢同一处/);
      assert.doesNotMatch(good, /算出错|出错了/);
    }
  });
}
