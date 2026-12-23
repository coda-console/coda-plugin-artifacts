// 随机核对纯打字的那一条：人打字、删字，别处往打过的一截中间插字。写过之后撤销、重做，那一截连同插的字一字不动；撤到底
// 再重做到头，正文回到撤之前。每一下各算一步；换掉原字的见 markdown-history-random、markdown-undo-others。
// 种子固定；MARKDOWN_TYPED_SEEDS=起-止 可以换一段。
import assert from 'node:assert/strict';
import test from 'node:test';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { headlessEditor } from './support/headless-markdown.mjs';
import { random } from './support/random.mjs';

const [FIRST, LAST] = (process.env.MARKDOWN_TYPED_SEEDS ?? '1-400').split('-').map(Number);
const STEPS = 30;

function play(seed) {
  const rng = random(seed);
  let now = 0;
  const editor = headlessEditor('甲段的原文。\n乙段的原文。\n丙段的原文。\n', { now: () => now, tools, onChange() {} });
  const log = [];
  /** 还没被人删过、劈开过的那几截；别处写过字之后的样子。 */
  const clean = new Set();
  const guarded = new Set();
  let made = 0;
  let checked = 0;
  const fail = (rule, more) => assert.fail(`种子 ${seed}：${rule}\n${log.join('\n')}\n${more}`);
  /** 人改 [from, to)：碰到的、已经不成一截的从此不算数。 */
  const touched = (from, to) => {
    const text = editor.text();
    for (const book of [clean, guarded]) {
      for (const word of book) {
        const at = text.indexOf(word);
        if (at < 0 || (from === to ? at < from && from < at + word.length : from < at + word.length && to > at)) book.delete(word);
      }
    }
  };
  const press = (name) => {
    const before = editor.text();
    const held = [...guarded].filter((word) => before.includes(word));
    editor[name]();
    log.push(`${name === 'undo' ? '撤销' : '重做'} → ${JSON.stringify(editor.text())}`);
    for (const word of held) {
      checked += 1;
      if (!editor.text().includes(word)) fail('撤销、重做动了别处写过的那一截', `${word}\n之前 ${JSON.stringify(before)}`);
    }
  };
  for (let step = 0; step < STEPS; step += 1) {
    now += 1000;
    const kind = rng.pick(['type', 'type', 'type', 'type', 'delete', 'delete', 'other', 'other', 'other', 'undo', 'undo', 'redo']);
    const at = rng.int(editor.text().length + 1);
    if (kind === 'type') {
      // 每截用自己的字，拆开再拼也认不错。
      const word = String.fromCharCode(0x3400 + (made += 1)).repeat(3);
      touched(at, at);
      editor.type(at, at, word);
      clean.add(word);
      log.push(`在 ${at} 打 ${word}`);
    } else if (kind === 'delete') {
      const end = editor.text().indexOf('\n', at);
      const to = Math.min(end < 0 ? editor.text().length : end, at + 1 + rng.int(8));
      if (to <= at) continue;
      touched(at, to);
      editor.type(at, to, '');
      log.push(`删 ${at}–${to}`);
    } else if (kind === 'other') {
      // 还有能重做的时候不写：重做本来就可能往那一截里放字。
      const here = [...clean].filter((word) => editor.text().includes(word));
      if (editor.steps().redo || here.length === 0) continue;
      const word = rng.pick(here);
      const cut = 1 + rng.int(word.length - 1);
      const spot = editor.text().indexOf(word) + cut;
      const mark = `⟦${(made += 1)}⟧`;
      editor.port.apply([{ from: spot, to: spot, insert: mark }], { actor: 'agent' });
      clean.delete(word);
      guarded.add(word.slice(0, cut) + mark + word.slice(cut));
      log.push(`别处在 ${spot} 插 ${mark}`);
    } else press(kind);
  }
  while (editor.steps().redo) press('redo');
  const before = editor.text();
  for (const name of ['undo', 'redo']) {
    for (let n = 0; editor.steps()[name]; n += 1) {
      if (n > 100) fail(`${name} 按不完`, '');
      press(name);
    }
  }
  if (editor.text() !== before) fail('撤到底再重做到头，正文没回到撤之前', `之前 ${JSON.stringify(before)}\n之后 ${JSON.stringify(editor.text())}`);
  return checked;
}

test(`随机 ${FIRST}–${LAST}，别处往人打的字中间插字，只看纯打字`, (t) => {
  let checked = 0;
  for (let seed = FIRST; seed <= LAST; seed += 1) checked += play(seed);
  t.diagnostic(`撤销、重做时核对过 ${checked} 次`);
  assert.ok(checked > 0 || LAST - FIRST < 10, '一次也没核对到');
});
