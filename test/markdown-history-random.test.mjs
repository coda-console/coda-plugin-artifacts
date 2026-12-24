// 编辑器自己带的撤销历史（markdown-editor/src/history.ts），直接对着状态随机核对：
// - 没有冻住的时候，每撤、每重做一下，正文、选区、步数都和 `@codemirror/commands` 原来那份一样；
// - 别处往人打的字里写过：撤到底再重做到头，和撤之前逐字一样；冻住的那几段（连写进来的字）一直原样连着在，人自己后来又改过的
//   除外；删了旧字在原处重打的，冻住以后旧字不再放回它旁边；人的改动各在一段里的，别处没写过的那几段撤到底都回到最初的样子。
// - 掺着采纳（一次改几处，别处改走、改回来、只改旁边打的字、只删一半）：每撤、每重做一下，整份正文和按规则一处一处推出来的一样，
//   按钮亮着正文就变、不亮就不变。
// 哪些字是人打的、别处写没写进去，这里自己按字记（{@link ledger}），不看编辑器记的 `typed` 和冻住的段：不拿被测的东西核对它自己。
// 种子固定；MARKDOWN_HISTORY_SEEDS=起-止 可以换一段。
import assert from 'node:assert/strict';
import test from 'node:test';
import { wordwise } from '../plugin/lib/text/diff.mjs';
import { stands } from '../plugin/lib/text/origin.mjs';
import { changesBetween, turnsOf } from '../plugin/lib/text/sync.mjs';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { headlessEditor, histories } from './support/headless-markdown.mjs';
import { random } from './support/random.mjs';

const { own, original, changes: { Adopted, arriving, typed, waits }, EditorState, Transaction } = histories;
const [FIRST, LAST] = (process.env.MARKDOWN_HISTORY_SEEDS ?? '1-600').split('-').map(Number);
/** 各种情形都走到了：只对默认那一段要求，指定了种子（单跑一颗）时不管。 */
const covered = (total) => {
  if (process.env.MARKDOWN_HISTORY_SEEDS) return;
  for (const [key, value] of Object.entries(total)) assert.ok(value > 0, key);
};
const PEOPLE = 'abcdefgh甲乙丙\n';
const seeds = function* () {
  for (let seed = FIRST; seed <= LAST; seed += 1) yield seed;
};
const word = (rng, most, letters = PEOPLE) => Array.from({ length: 1 + rng.int(most) }, () => rng.pick([...letters])).join('');

/** 在 [low, high] 里随便改一处：插、删，或选中重打。 */
function change(rng, low, high, letters = PEOPLE) {
  const from = low + rng.int(high - low + 1);
  const to = rng.next() < 0.55 ? Math.min(high, from + rng.int(9)) : from;
  return { from, to, insert: to > from && rng.next() < 0.35 ? '' : word(rng, 7, letters) };
}

/** 每个字是谁的：h 人打的（采纳、撤销和重做放回来的也算），o 别的，u 别处写到的那几行里人打的（从此冻住）。 */
function ledger(length) {
  let owners = 'o'.repeat(length);
  return {
    /** 人打的几段（不止一个字的），按先后。 */
    runs: () => [...owners.matchAll(/hh+/g)].map(({ 0: run, index }) => ({ from: index, to: index + run.length })),
    /** 别处这一处写没写进人打的字里：换掉的有人打的，或插在人连着打的字中间（只隔着换行的头尾不算）。只删字的不算。 */
    within(text, { from, to, insert }) {
      if (insert === '') return false;
      if (from < to) return owners.slice(from, to).includes('h');
      const [left, right] = [owners.slice(0, from).match(/h*$/)[0].length, owners.slice(from).match(/^h*/)[0].length];
      return /[^\n]/.test(text.slice(from - left, from)) && /[^\n]/.test(text.slice(from, from + right));
    },
    /**
     * 记下一笔改动。别处的回答从此该冻住的那几截（改完以后的位置）：写进来的字，连同它同一行里紧挨着的人打的字。带换行的说不清算
     * 哪一行，不核对。`freezes`：为 false 时知道这一笔什么也没冻住（没写进人打的字里，或是人自己的内容），谁的字还是谁的。
     */
    note(tr, mine, freezes = !mine) {
      const [before, after] = [tr.startState.doc.toString(), tr.newDoc.toString()];
      const held = [];
      const lines = [];
      let next = '';
      let at = 0;
      tr.changes.iterChanges((from, to, newFrom, newTo, inserted) => {
        next += owners.slice(at, from) + (mine ? 'h' : 'o').repeat(newTo - newFrom);
        at = to;
        const insert = inserted.toString();
        if (!freezes || insert === '') return;
        if (this.within(before, { from, to, insert }) && !`${insert}${before.slice(from, to)}`.includes('\n')) {
          let [low, high] = [newFrom, newTo];
          const typedAt = (n) => owners[n] === 'h' && before[n] !== '\n';
          // 换掉的那头是别人的字，那一边人打的就没写到。
          if (from === to || typedAt(from)) for (let n = from - 1; typedAt(n); n -= 1) low -= 1;
          if (from === to || typedAt(to - 1)) for (let n = to; typedAt(n); n += 1) high += 1;
          held.push({ from: low, to: high });
        }
        // 写到的那几行，连两头的换行，从此都不算人打的：算不算写进去都记，宁可少护，不多护。
        let low = after.lastIndexOf('\n', newFrom - 1) + 1;
        let high = (after.indexOf('\n', newTo) + 1 || after.length + 1) - 1;
        while (after[low - 1] === '\n') low -= 1;
        while (after[high] === '\n') high += 1;
        lines.push({ from: low, to: high });
      });
      owners = next + owners.slice(at);
      for (const { from, to } of lines) owners = owners.slice(0, from) + owners.slice(from, to).replaceAll('h', 'u') + owners.slice(to);
      return held;
    },
  };
}
const said = (state) => ({ text: state.doc.toString(), selection: state.selection.toJSON() });

/* ---------- 没有冻住的：和原来那份一样 ---------- */

function alike(seed) {
  const rng = random(seed);
  // 有的种子里一直有没查清的采纳：人自己的内容（actor 是 person）到了不冻住。
  const mine = seed % 3 === 0;
  const open = waits.of({ undo: () => false, redo: () => false, open: () => mine, can: () => ({ undo: false, redo: false }) });
  const doc = ['hello wide world', 'second line here', '', '第三行的字'].slice(0, 1 + rng.int(4)).join('\n');
  let states = [own, original].map(({ history }) => EditorState.create({ doc, extensions: [history(), typed, open] }));
  const book = ledger(doc.length);
  let now = 0;
  let far = 0;
  let steps = 0;
  const log = [];
  const same = () => {
    const [a, b] = states.map((state, n) => ({ ...said(state), undo: [own, original][n].undoDepth(state), redo: [own, original][n].redoDepth(state) }));
    assert.deepEqual(a, b, `种子 ${seed}\n${log.join('\n')}`);
  };
  /** 两边各派发一次；`spec(lib)` 给各自的标注。 */
  const both = (spec) => {
    const list = states.map((state, n) => state.update(spec([own, original][n]), { annotations: Transaction.time.of(now) }));
    book.note(list[0], true);
    states = list.map((tr) => tr.state);
  };
  const press = (name) => {
    log.push(name);
    states = states.map((state, n) => {
      let next = state;
      [own, original][n][name]({ state, dispatch(tr) {
        next = tr.state;
        if (n === 0) book.note(tr, true);
      } });
      return next;
    });
  };
  for (let step = 0; step < 40; step += 1) {
    now += rng.pick([20, 200, 900]);
    const { length } = states[0].doc;
    const roll = rng.next();
    if (roll < 0.4) {
      const one = change(rng, 0, length);
      const userEvent = rng.pick([one.insert === '' ? 'delete.backward' : 'input.type', 'input.paste', 'input.type.compose', undefined]);
      const list = [one];
      if (rng.next() < 0.2 && one.to + 2 < length) list.push(change(rng, one.to + 2, length));
      log.push(`打 ${userEvent} ${JSON.stringify(list)}`);
      both(() => ({ changes: list, selection: { anchor: one.from + one.insert.length }, userEvent }));
    } else if (roll < 0.46) {
      const one = change(rng, 0, length);
      log.push(`采纳 ${JSON.stringify(one)}`);
      both((lib) => ({ changes: one, annotations: [Adopted.of(true), lib.isolateHistory.of('full')], userEvent: 'input.tune' }));
    } else if (roll < 0.54) {
      const [anchor, head] = [rng.int(length + 1), rng.int(length + 1)];
      log.push(`选 ${anchor}–${head}`);
      const userEvent = rng.pick(['select', undefined]);
      both(() => ({ selection: { anchor, head }, userEvent }));
    } else if (roll < 0.8) press(rng.pick(['undo', 'undo', 'undo', 'redo', 'redo', 'undoSelection', 'redoSelection']));
    else {
      const one = change(rng, 0, length, 'XYZ\n');
      const tr = states[0].update(arriving(states[0], [one], mine ? 'person' : 'agent'));
      let into = false;
      tr.changes.iterChanges((from, to, _newFrom, _newTo, inserted) => void (into ||= book.within(tr.startState.doc.toString(), { from, to, insert: inserted.toString() })));
      if (into && !mine) continue;
      book.note(tr, false, false);
      far += 1;
      log.push(`别处 ${JSON.stringify(one)}`);
      states = [tr.state, states[1].update({ changes: tr.changes, annotations: Transaction.addToHistory.of(false) }).state];
    }
    same();
  }
  for (const name of ['undo', 'redo', 'undo']) {
    for (let n = 0; n < 60; n += 1) {
      press(name);
      same();
      steps += 1;
    }
  }
  return { far, steps };
}

test(`随机 ${FIRST}–${LAST}，没有冻住的时候：每撤、每重做一下都和 @codemirror/commands 原来那份一样`, (t) => {
  const total = { far: 0, steps: 0 };
  for (const seed of seeds()) for (const [key, value] of Object.entries(alike(seed))) total[key] += value;
  t.diagnostic(`别处的改动 ${total.far} 次，收尾时对过 ${total.steps} 下`);
  covered({ far: total.far });
});

/* ---------- 有冻住的 ---------- */

const PARTS = ['第一段 one two three。', '第二段的话\n接着的一行。', '', '第四段 plain words here。', '第五段收尾。'];

function apart(seed) {
  const rng = random(seed);
  // 段和段之间隔一行谁也不动的字。每一段现在在哪儿，跟着正文挪。
  const fence = (n) => `\n=${n}=\n`;
  let doc = '';
  let parts = PARTS.map((text, n) => {
    const from = doc.length;
    doc += `${text}${fence(n)}`;
    return { from, to: from + text.length, text, clean: true };
  });
  let state = EditorState.create({ doc, extensions: [own.history(), typed] });
  const book = ledger(doc.length);
  let now = 0;
  /** 该冻住的那几截现在在哪、是什么字。 */
  let held = [];
  const total = { frozen: 0, checked: 0, behind: 0, untouched: 0 };
  const log = [];
  const fail = (rule, more = '') => assert.fail(`种子 ${seed}：${rule}\n${log.join('\n')}\n${more}`);
  const follow = (tr, who = 'person', old = null) => {
    if (who === 'press') {
      // 旧字的位置让冻住的字占着：不许放回它里面、它旁边。
      tr.changes.iterChanges((a, b, _newFrom, _newTo, inserted) => {
        for (const one of held) if (one.old && a <= one.to && b >= one.from && inserted.toString().includes(one.old)) fail('占了的位置上又放回了旧字', JSON.stringify(one));
      });
    }
    parts = parts.map((part) => ({ ...part, from: tr.changes.mapPos(part.from, -1), to: tr.changes.mapPos(part.to, 1) }));
    const more = book.note(tr, who !== 'other');
    // 人后来改到的不再要求原样（碰到两头不算改到）；别处后来写在它里面的，连新写的一起还得原样连着，跨出去的不管。
    if (who !== 'press') {
      held = held.filter(({ from, to }) => {
        let hit = false;
        tr.changes.iterChangedRanges((a, b) => void (hit ||= a < to && b > from && (who === 'person' || a < from || b > to)));
        return !hit;
      });
    }
    held = held.map(({ from, to, text, old }) => {
      const now = { from: tr.changes.mapPos(from, 1), to: tr.changes.mapPos(to, -1) };
      return { ...now, old, text: who === 'other' ? tr.newDoc.sliceString(now.from, now.to) : text };
    });
    for (const { from, to } of more) held.push({ from, to, old, text: tr.newDoc.sliceString(from, to) });
    total.frozen += more.length;
    state = tr.state;
    for (const { from, to, text } of held) {
      total.checked += 1;
      if (state.doc.sliceString(from, to) !== text) fail('冻住的一段变了', `${JSON.stringify(text)} → ${JSON.stringify(state.doc.sliceString(from, to))}`);
    }
  };
  const press = (name) => {
    let pressed = false;
    own[name]({ state, dispatch: (tr) => ((pressed = true), follow(tr, 'press')) });
    if (pressed) log.push(`${name} → ${JSON.stringify(state.doc.toString())}`);
    return pressed;
  };
  const inside = (letters) => {
    const { from, to } = rng.pick(parts);
    return change(rng, from, to, letters);
  };
  /** 刚删了旧字、在原处重打的那几个字：接着让别处往里写（旧字的位置让冻住的字占着，更早那一步不能再放回来）。 */
  let fresh = null;
  for (let step = 0; step < 30; step += 1) {
    now += rng.pick([20, 200, 900]);
    const aimed = fresh;
    fresh = null;
    const roll = aimed ? 1 : rng.next();
    if (roll < 0.42) {
      const list = [inside()];
      const more = rng.next() < 0.25 ? inside() : null;
      // 同一步改两处：另一段里的。
      if (more && (more.from > list[0].to + 2 || more.to < list[0].from - 2)) list.push(more);
      log.push(`打 ${JSON.stringify(list)}`);
      const tune = rng.next() < 0.15;
      follow(state.update({ changes: list, annotations: [Transaction.time.of(now), ...(tune ? [Adopted.of(true), own.isolateHistory.of('full')] : [])], userEvent: tune ? 'input.tune' : rng.pick(['input.type', 'input.type', 'input.paste']) }));
    } else if (roll < 0.5) {
      // 先删，隔一会儿在原处打：两步。
      const one = inside();
      log.push(`删了再打 ${JSON.stringify(one)}`);
      const removed = state.doc.sliceString(one.from, one.to);
      follow(state.update({ changes: { from: one.from, to: one.to }, annotations: Transaction.time.of(now), userEvent: 'delete.backward' }));
      const words = one.insert || '重打';
      follow(state.update({ changes: { from: one.from, insert: words }, annotations: Transaction.time.of((now += rng.pick([100, 900]))), userEvent: 'input.type' }));
      // 太短的可能凑巧和别的字一样，不核对。
      const old = removed.length >= 3 ? removed : null;
      if (words.length > 1 && one.from + words.length <= parts[2].to && rng.next() < 0.5) fresh = { from: one.from, to: one.from + words.length, old: words.includes('\n') ? null : old };
    } else if (roll < 0.62) press('undo');
    else if (roll < 0.7) press('redo');
    else {
      // 别处只写头三段；多半挑人打过的字中间写。
      const mine = aimed ? [aimed] : book.runs().filter((range) => range.to <= parts[2].to);
      let one;
      if (mine.length > 0 && (aimed || rng.next() < 0.7)) {
        const { from, to } = rng.pick(mine);
        const at = from + 1 + rng.int(to - from - 1);
        one = { from: at, to: rng.next() < 0.5 ? at : Math.min(parts[2].to, at + rng.int(4)), insert: word(rng, 3, 'XYZ') };
        if (rng.next() < 0.1) one.insert += '\n';
      } else {
        const { from, to } = parts[rng.int(3)];
        one = change(rng, from, to, 'XYZ\n');
      }
      // 换到段外头去的不要。
      if (!parts.some(({ from, to }) => from <= one.from && one.to <= to)) continue;
      const redoable = own.redoDepth(state) > 0;
      const tr = state.update(arriving(state, [one], 'agent'));
      parts = parts.map((part) => {
        let hit = false;
        tr.changes.iterChangedRanges((a, b) => void (hit ||= a <= part.to && b >= part.from));
        return hit ? { ...part, clean: false } : part;
      });
      log.push(`别处 ${JSON.stringify(one)}，冻住 ${JSON.stringify(tr.annotation(own.Frozen) ?? [])}`);
      const had = total.frozen;
      follow(tr, 'other', aimed?.old);
      if (redoable && total.frozen > had) total.behind += 1;
      log.push(`  → ${JSON.stringify(state.doc.toString())}`);
    }
  }
  /** 撤到底、再重做到头，每一下之后的正文倒着对得上。打了又马上删掉的并成空的一步，撤它有一下、重做没有，所以正文没变的不算。 */
  const there = (name, back) => {
    const seen = [state.doc.toString()];
    const pass = (which, at) => {
      for (let n = 0; state.doc.toString() === at; n += 1) if (n > 200 || !press(which)) return false;
      return true;
    };
    while (pass(name, seen.at(-1))) {
      seen.push(state.doc.toString());
      if (seen.length > 200) fail(`${name} 按不完`);
    }
    return () => {
      for (let n = seen.length - 2; n >= 0; n -= 1) {
        if (!pass(back, seen[n + 1])) fail(`${back} 少了步子`);
        if (state.doc.toString() !== seen[n]) fail(`${name} 到底再 ${back}，和原来不一样`, `应该是 ${JSON.stringify(seen[n])}`);
      }
    };
  };
  // 别处改过之后还留着的重做那一摞：重做到头、撤回来，和现在一样；再重做到头。
  there('redo', 'undo')();
  while (press('redo'));
  const again = there('undo', 'redo');
  for (const { from, to, clean, text } of parts) {
    if (!clean) continue;
    total.untouched += 1;
    if (state.doc.sliceString(from, to) !== text) fail('别处没写过的一段，撤到底没回到最初', `${JSON.stringify(text)}，得到 ${JSON.stringify(state.doc.sliceString(from, to))}`);
  }
  again();
  return total;
}

test(`随机 ${FIRST}–${LAST}，别处往人打的字里写：撤到底再重做回到原样，冻住的不动，别处没写过的照样退`, (t) => {
  const total = { frozen: 0, checked: 0, behind: 0, untouched: 0 };
  for (const seed of seeds()) for (const [key, value] of Object.entries(apart(seed))) total[key] += value;
  t.diagnostic(`冻住 ${total.frozen} 段（其中 ${total.behind} 次还有能重做的），核对过 ${total.checked} 段次；没写过的段落 ${total.untouched} 段回到最初`);
  covered(total);
});

/* ---------- 掺着采纳 ---------- */

const LINES = 4;

/**
 * 每行一处值，后面跟着人打的几截；行后头还可以多一个空行。采纳换值、添空行，人接着值往后打，别处动值和人打的字。
 * 场地把这几处各记一份：现在什么字、每个字是不是人打的（h）、历史里哪几步动过它、那几步在它上面还作不作数：冻住了（`dead`），
 * 或别处删掉过它一截（`cut`：历史里的位置从此只盖住剩下的那半截，补齐了也一样）。
 *
 * 规矩只有一条：采纳那一步的撤销、重做，每一处要么整处换掉，要么原样不动；撤销只看还在生效的几处，重做只放回上次退掉的几处。它另有
 * 一份不看这本账的核对（`whole`），下面还有一个更不客气的场地（{@link facts}）。`refill`：别处删了一半的，有时又补齐。
 */
function adopting(seed, refill) {
  const rng = random(seed);
  const more = random(~seed);
  let serial = 0x4e00;
  const fresh = (size) => Array.from({ length: size }, () => String.fromCharCode((serial += 1))).join('');
  /** `who` 一个字一位；`full`：别处删掉一截之前的整个字。 */
  const piece = (text) => ({ text, who: 'o'.repeat(text.length), full: '' });
  const lines = Array.from({ length: LINES }, () => ({ value: piece(fresh(3)), tail: [], gap: piece('') }));
  // 收尾另有一行：按字认时文末多一个空行不算改动，那是认字的事，不在这里核对。
  const render = () => lines.map(({ value, tail, gap }, n) => `${n}「${value.text}${tail.map((one) => one.text).join('')}」\n${gap.text}`).join('') + '尾\n';
  /** 那一处现在从哪开始。 */
  const where = (wanted) => {
    let at = 0;
    for (const { value, tail, gap } of lines) {
      at += 2;
      for (const one of [value, ...tail]) {
        if (one === wanted) return at;
        at += one.text.length;
      }
      at += 2;
      if (gap === wanted) return at;
      at += gap.text.length;
    }
    throw new Error('没有这一处');
  };
  let now = 0;
  const editor = headlessEditor(render(), { now: () => (now += 1000), tools, onChange() {} });
  /**
   * 能撤的、能重做的：{ adopted, sites, live: 还在生效的几处, off: 上次撤销退掉的几处 }。
   * 一处 { piece, was（那一步之前的字）, to（之后的字）, dead, cut }。
   */
  let done = [];
  let undone = [];
  const log = [JSON.stringify(render())];
  const total = { adopted: 0, away: 0, back: 0, near: 0, half: 0, refill: 0, presses: 0, words: 0, parts: 0, skipped: 0 };
  const fail = (rule, more = '') => assert.fail(`种子 ${seed}：${rule}\n${log.join('\n')}\n${more}`);
  const same = () => {
    if (editor.text() !== render()) fail('正文和推出来的不一样', `应该是 ${JSON.stringify(render())}\n得到   ${JSON.stringify(editor.text())}`);
  };
  /**
   * 这一处还有没有 `text` 这几个字。不要求只有它：值只剩一个字时采纳过，别处后来把它写回三个字，那一个字还在，另两个算写在它旁边。
   * 两边都写了，就认不出是它了。
   */
  const has = (one, text) => (text.trim() === '' ? one.text === text : one.text.startsWith(text) || one.text.endsWith(text));
  /** 把这一处的 `old` 换成 `text`。 */
  const put = (one, text, old = one.text) => {
    const at = one.text.indexOf(old);
    one.text = one.text.slice(0, at) + text + one.text.slice(at + old.length);
    one.who = one.who.slice(0, at) + 'h'.repeat(text.length) + one.who.slice(at + old.length);
    one.full = '';
  };
  /** 这一步在这一处的位置还作不作数：正好盖住 `text`。 */
  const exact = (site, text) => !site.dead && !site.cut && has(site.piece, text);
  const record = (step) => {
    done.push(step);
    undone = [];
  };

  /**
   * 一行里的这几处从此冻住：历史里（`back`、`ahead` 两摞）动过它们的步子，在这几处不再作数。`whose`：那一刻之前，值的每个字是谁的。
   */
  const freeze = (row, run, [back, ahead], whose) => {
    for (const step of back) for (const site of step.sites) if (run.includes(site.piece)) site.dead = true;
    // 等着重做的字在这几处后头，照样放得回来；只有它紧挨着的那个值也等着重做、这一次作废了，位置就让冻住的字占了。
    let taken = false;
    // 值的末尾是别处补上的，后头的字挨着的就是那几个字，不是等着重做的那个值。
    let near = !whose.endsWith('o') && row.slice(1).every((next) => next.text === '');
    for (const step of ahead.toReversed()) {
      for (const site of step.sites) {
        if (run.includes(site.piece)) [taken, site.dead] = [taken || !site.dead, true];
        else if (row.includes(site.piece) && !site.dead) {
          if (taken && near && !site.beyond) site.dead = true;
          else near = false; // 它先重做出来，后面的就不挨着那个值了
        }
      }
    }
  };

  /**
   * 采纳的一步在 `sites` 这几处从 `old` 换到 `next`：位置都作数的照位置；不然按字整次（`words`：认不认得出）；再不然只换作数的。
   * 换过的几处，这一步的位置又作数了；没照位置换的几处，那一摞里更早的（`rest`）从此不作数。回答动了哪几处。
   */
  const swap = (sites, old, next, rest, words) => {
    const right = sites.filter((site) => exact(site, site[old]));
    const lost = sites.filter((site) => !right.includes(site));
    const all = lost.length === 0;
    const byWords = !all && words();
    const whose = new Map(lost.map((site) => [site, site.piece.who]));
    const moved = byWords ? sites : right;
    for (const site of moved) put(site.piece, site[next], site[old]);
    for (const site of lost) {
      const { piece: one, dead } = site;
      Object.assign(site, { dead: !byWords, cut: false });
      // 早就不作数的，这一下在这儿什么也没动。
      if (dead && !byWords) continue;
      const line = lines.find(({ value }) => value === one);
      freeze(line ? [line.value, ...line.tail] : [one], [one], rest, whose.get(site));
    }
    if (byWords) total.words += 1;
    else if (!all && right.length > 0) total.parts += 1;
    return moved;
  };

  /** 按一下：该变成什么样，从最上面一步一步推，推到正文变了为止。回答变没变。 */
  const undo = () => {
    while (done.length > 0) {
      const step = done.pop();
      undone.push(step);
      if (!step.adopted) {
        const [site] = step.sites;
        if (!site.dead) {
          put(site.piece, site.was);
          return true;
        }
      } else {
        const { sites, live } = step;
        step.off = swap(live, 'to', 'was', [done, []], () => live.length === sites.length && sites.every(({ piece: one, to }) => has(one, to)));
        step.live = live.filter((site) => !step.off.includes(site));
        if (step.off.length > 0) return true;
      }
      total.skipped += 1;
    }
    return false;
  };
  const redo = () => {
    let changed = false;
    while (undone.length > 0) {
      const step = undone.at(-1);
      const { adopted, sites, live, off } = step;
      const words = () => off.length === sites.length && sites.every(({ piece: one, was }) => has(one, was));
      const moves = adopted ? off.length > 0 && (words() || off.some((site) => exact(site, site.was))) : !sites[0].dead;
      // 变过了：紧接着什么也不变的一起带回来，会变的留给下一下。
      if (changed && moves) break;
      done.push(undone.pop());
      if (adopted) {
        const back = swap(off, 'was', 'to', [[], undone], words);
        Object.assign(step, { live: sites.filter((site) => live.includes(site) || back.includes(site)), off: [] });
      } else if (moves) put(sites[0].piece, sites[0].to);
      changed ||= moves;
    }
    return changed;
  };

  /**
   * 不看上面那本账：一下前后逐行比。变了的行要么是人打的一截整个没了、整个回来，要么是哪次采纳换过的一处整处换掉（撤销从新字换回
   * 旧字，重做反过来，而且只能是上次撤销退掉的）。`swaps`：每次采纳换过的一处 { row, was, to, back: 退掉了还没放回 }，空行那一处
   * 的字是换行。
   */
  const swaps = [];
  const typedIn = [];
  const whole = (key, before, after) => {
    const rows = (text) => text.split(/^(?=\d「|尾)/m).slice(0, LINES).map((row) => /「([^]*)」\n(\n?)$/.exec(row)?.slice(1) ?? fail('行乱了', row));
    const [old, now] = [rows(before), rows(after)];
    const [from, to] = key === 'undo' ? ['to', 'was'] : ['was', 'to'];
    const used = [];
    const swapsTo = (row, one, other, tail) => {
      const found = swaps.find((site) => site.row === row && (key === 'undo' || site.back) && tail(site[from], site[to]) && !used.includes(site));
      if (!found) fail('动了的一处不是整处换掉，或者重做了没退掉过的', `${key} ${row} 行 ${JSON.stringify(one)} → ${JSON.stringify(other)}`);
      used.push(found);
      found.back = key === 'undo';
    };
    old.forEach(([text, gap], row) => {
      const [text2, gap2] = now[row];
      if (gap !== gap2) swapsTo(row, gap, gap2, (a, b) => a === gap && b === gap2);
      if (text === text2) return;
      const [long, short] = text.length > text2.length ? [text, text2] : [text2, text];
      if ((long === text) === (key === 'undo') && typedIn.some((word) => long.includes(word) && long.replace(word, '') === short)) return;
      swapsTo(row, text, text2, (a, b) => a !== '\n' && b !== '\n' && a !== '' && b !== '' && text.includes(a) && text.replace(a, b) === text2);
    });
  };
  const press = (key) => {
    const before = editor.text();
    const lit = editor.steps()[key];
    editor[key]();
    log.push(`${key}（按钮${lit ? '亮' : '不亮'}）→ ${JSON.stringify(editor.text())}`);
    total.presses += 1;
    whole(key, before, editor.text());
    if ((editor.text() !== before) !== lit) fail(lit ? '按钮亮着，按了正文没变' : '按钮没亮，按了正文变了');
    const changed = (key === 'undo' ? undo : redo)();
    same();
    return changed;
  };

  /**
   * 别处把 `one` 里 [from, to) 换成 `insert`。写进人打的字里（换掉的有人打的，或插在人连着打的字中间），碰到的那几截人打的字整个冻住。
   */
  const other = (line, one, from, to, insert, kind) => {
    const at = where(one);
    log.push(`别处（${kind}）${line} 行 ${JSON.stringify(one.text)} 的 ${from}–${to} 换成 ${JSON.stringify(insert)}`);
    total[kind] += 1;
    editor.port.apply([{ from: at + from, to: at + to, insert }], { actor: 'agent' });
    const row = [lines[line].value, ...lines[line].tail];
    const start = row.slice(0, row.indexOf(one)).reduce((all, { text }) => all + text.length, 0);
    const [low, high] = [start + from, start + to];
    const hit = insert === '' ? [] : [...row.map(({ who }) => who).join('').matchAll(/h+/g)].map(({ 0: run, index }) => [index, index + run.length]).filter(([a, b]) => a < high && b > low);
    const run = [];
    let end = 0;
    for (const each of row) {
      const begin = end;
      end += each.text.length;
      if (hit.some(([a, b]) => a < end && b > begin)) run.push(each);
    }
    const before = one.text;
    one.text = before.slice(0, from) + insert + before.slice(to);
    const whose = row[0].who;
    one.who = one.who.slice(0, from) + 'o'.repeat(insert.length) + one.who.slice(to);
    if (run.length > 0) {
      freeze(row, run.includes(one) ? run : [...run, one], [done, undone], whose);
      for (const each of run) each.who = 'f'.repeat(each.text.length);
    }
    // 只剩半截的值后面让别处补了字：等着重做的那几截排在补的字后头，从此不挨着那个值的位置。值后来整次换过，末尾看不出是补的，位置还是这样。
    if (insert !== '' && one === lines[line].value && one.who.endsWith('o')) {
      const mine = undone.flatMap(({ sites }) => sites);
      if (mine.some((site) => site.piece === one && site.cut)) for (const site of mine) if (lines[line].tail.includes(site.piece)) site.beyond = true;
    }
    // 只删掉一截：动过它的步子，位置只盖住剩下的了。
    if (insert === '') {
      for (const [steps, now] of [[done, 'to'], [undone, 'was']]) {
        for (const site of steps.flatMap(({ sites }) => sites)) {
          const at = site.piece === one ? before.indexOf(site[now]) : -1;
          if (at >= 0 && at < to && at + site[now].length > from) site.cut = true;
        }
      }
    }
    same();
  };

  for (let step = 0; step < 24; step += 1) {
    const roll = rng.next();
    const n = rng.int(LINES);
    const { value, tail, gap } = lines[n];
    if (roll < 0.2) {
      const sites = [];
      const before = render();
      const changes = [];
      // 有的采纳几行都换成一样的字：接连两次，换掉的、写进去的就都一样了。
      const shared = more.next() < 0.3 ? fresh(3) : '';
      lines.forEach((line, k) => {
        if (k !== n && rng.next() < 0.6) return;
        if (rng.next() < 0.85) {
          sites.push({ piece: line.value, was: line.value.text, to: shared || fresh(3), dead: false, cut: false });
          changes.push({ from: where(line.value), to: where(line.value) + line.value.text.length, insert: sites.at(-1).to });
        }
        if (line.gap.text === '' && rng.next() < 0.3) {
          sites.push({ piece: line.gap, was: '', to: '\n', dead: false, cut: false });
          changes.push({ from: where(line.gap), to: where(line.gap), insert: '\n' });
        }
      });
      if (sites.length === 0) continue;
      for (const site of sites) put(site.piece, site.to);
      for (const { piece: one, was, to } of sites) swaps.push({ row: lines.findIndex((line) => line.value === one || line.gap === one), was, to, back: false });
      const after = render();
      log.push(`采纳 → ${JSON.stringify(after)}`);
      editor.port.step(changes, undefined, undefined, turnsOf(before, after));
      record({ adopted: true, sites, live: sites, off: [] });
      total.adopted += 1;
    } else if (roll < 0.36) {
      const words = fresh(3);
      const at = where(value) + value.text.length + tail.reduce((all, one) => all + one.text.length, 0);
      log.push(`在 ${n} 行打 ${words}`);
      editor.type(at, at, words);
      const one = piece('');
      put(one, words);
      tail.push(one);
      typedIn.push(words);
      record({ adopted: false, sites: [{ piece: one, was: '', to: words, dead: false, cut: false }] });
    } else if (roll < 0.62) press('undo');
    else if (roll < 0.72) press('redo');
    else if (roll < 0.8) other(n, value, 0, value.text.length, fresh(3), 'away');
    else if (roll < 0.88) {
      // 改回上一次采纳留下的样子（没撤掉的里头最近的）。
      const to = done.flatMap((one) => one.sites).findLast((site) => site.piece === value)?.to;
      if (to && to !== value.text) other(n, value, 0, value.text.length, to, 'back');
    } else if (roll < 0.95) {
      const words = tail.filter((one) => one.text.length > 1);
      if (words.length > 0) other(n, rng.pick(words), 1, 2, fresh(1), 'near');
    } else if (value.text.length > 1) {
      const cut = 1 + rng.int(value.text.length - 1);
      const full = value.full || value.text;
      if (rng.next() < 0.5) other(n, value, 0, cut, '', 'half');
      else other(n, value, cut, value.text.length, '', 'half');
      value.full = full;
      if (refill && more.next() < 0.6) {
        // 又补齐：缺的在前头就插在前头。
        const { text } = value;
        const missing = full.length - text.length;
        if (full.endsWith(text)) other(n, value, 0, 0, full.slice(0, missing), 'refill');
        else if (full.startsWith(text)) other(n, value, text.length, text.length, full.slice(text.length), 'refill');
      }
    }
    same();
  }
  while (press('redo'));
  const top = editor.text();
  let count = 0;
  while (press('undo')) count += 1;
  for (let n = 0; n < count; n += 1) press('redo');
  if (editor.text() !== top) fail('撤到底再重做到头，和原来不一样', `${JSON.stringify(top)}\n${JSON.stringify(editor.text())}`);
  return total;
}

test(`随机 ${FIRST}–${LAST}，掺着采纳：每撤、每重做一下都和按规则推出来的一样，按钮亮着就变、不亮就不变`, (t) => {
  const total = {};
  for (const seed of seeds()) for (const refill of [false, true]) for (const [key, value] of Object.entries(adopting(seed, refill))) total[key] = (total[key] ?? 0) + value;
  t.diagnostic(`采纳 ${total.adopted} 次；别处改走 ${total.away}、改回 ${total.back}、改旁边打的 ${total.near}、删一半 ${total.half}（又补齐 ${total.refill}）次；撤销、重做 ${total.presses} 下：按字整次换 ${total.words}，只换一部分 ${total.parts}，越过没用的 ${total.skipped}`);
  covered(total);
});

// 9200902、9205295：只退掉一部分的采纳，重做成了整次，盖掉、补回了别处改过的字；148：撤销时跳过的一处带坏了别的采纳的重做；
// 121：什么也退不掉的一步随着重做带回来，多出半截字。10013936：账忘了值的末尾是别处补的，把放得回来的字推成了冻住（用例的账错）。
test('掺着采纳的回归种子', () => {
  for (const seed of [121, 148, 9200902, 9205295, 10013936]) for (const refill of [false, true]) adopting(seed, refill);
});

/* ---------- 掺着采纳，只看实际发生的 ---------- */

/**
 * 上面那本账推演的办法和代码一样，规则想错了两边会一起错。这里不推演，只看正文里实际发生了什么：每处各占一行、行首唯一；某一处上一次
 * 真的变了是因为采纳或重做，就记「生效」，是因为撤销，就记「退掉」；别处改字不改这笔账。撤销只许动生效的，重做只许动退掉的；重做动了
 * 几处，没动的几处从此两边都不许再动。
 *
 * 别处写的多半从这一行采纳过的旧值、新值，和现在值的半截里挑，专门去撞；有的采纳回执迟到（先占位置，字当别处的改动到，中间又让别处改过，
 * 只补记得了一部分）。值有整数、小数、负数、带单位的，别处也常把它接长一截。
 *
 * 另有一条：采纳动过的那几处上的每一个数，都得是这一行上以前某个时刻整个出现过的，不能是两边的字拼出来的。
 */
function facts(seed) {
  const rng = random(seed);
  const total = { adopted: 0, late: 0, partly: 0, presses: 0, moved: 0, some: 0, again: 0, clash: 0, longer: 0, split: 0, alone: 0 };
  let serial = 1000 + rng.int(50);
  const fresh = () => {
    serial += 1 + rng.int(60);
    const shape = rng.next();
    return `${shape < 0.2 ? '-' : ''}${shape > 0.5 && shape < 0.8 ? serial / 1000 : serial}${shape > 0.7 ? rng.pick(['px', '%', 'em']) : ''}`;
  };
  const doc = `${Array.from({ length: LINES }, (_, n) => `${n}「${fresh()}」`).join('\n')}\n尾\n`;
  let now = 0;
  const editor = headlessEditor(doc, { now: () => (now += 1000), tools, onChange() {} });
  const log = [JSON.stringify(doc)];
  const fail = (rule) => assert.fail(`种子 ${seed}：${rule}\n${log.join('\n')}`);
  /** 每行：值从哪到哪、什么字。值后面隔一个空格是人打的单位。 */
  const values = (text = editor.text()) => Array.from({ length: LINES }, (_, n) => {
    const found = new RegExp(`^${n}「(\\S*?)(?: [^」\n]*)?」$`, 'm').exec(text) ?? fail(`${n} 行乱了：${JSON.stringify(text)}`);
    return { from: found.index + 2, to: found.index + 2 + found[1].length, text: found[1] };
  });
  /** 一行里的数（带负号、小数点；连字符不是负号）：这里自己认，不用编辑器的切法。 */
  const numbers = (text) => text.match(/(?:(?<![A-Za-z\p{Nd}-])-)?(?:\p{Nd}+(?:\.\p{Nd}+)*|(?<![A-Za-z.])\.\p{Nd}+)/gu) ?? [];
  const had = Array.from({ length: LINES }, () => new Set());
  const remember = () => values().forEach(({ text }, n) => numbers(text).forEach((one) => had[n].add(one)));
  /**
   * 每次采纳：改了哪几行，各从什么换成什么，此刻算什么。`late`：回执迟到的，改了哪几处是后来比出来的，一行可能比成两处：`11-1.09` 换成
   * `1.56`，是删掉 `11-`、把 `1.09` 换成 `1.56`，两处各记各的（`spots`，前一处的 `to` 是空串）。
   */
  const adoptions = [];
  const full = (site, side) => site[side] + site.unit;
  /** 别处写 `n` 行的值；不给写成什么就挑一个。 */
  const other = (n, given) => {
    const { from, to, text } = values()[n];
    const near = adoptions.flatMap(({ sites }) => sites).filter((site) => site.row === n);
    const roll = rng.next();
    const next = given ?? (roll < 0.35 && near.length > 0 ? full(rng.pick(near), 'was') : roll < 0.7 && near.length > 0 ? full(rng.pick(near), 'to') : roll < 0.85 ? text.slice(0, 1 + rng.int(text.length)).replace(/[\ud800-\udbff]$/, '') || fresh() : fresh());
    if (next === text) return;
    if (near.some((site) => full(site, 'was') === next || full(site, 'to') === next)) total.clash += 1;
    // 一半照字比出来的写（只写差的那几个字），一半整个换掉。
    const changes = rng.next() < 0.5 ? changesBetween(text, next).map((one) => ({ ...one, from: from + one.from, to: from + one.to })) : [{ from, to, insert: next }];
    editor.port.apply(changes, { actor: rng.pick(['agent', 'external']) });
    log.push(`别处 ${n} 行 ${text} → ${next}`);
    remember();
  };
  /** 别处把 `n` 行的值接长一截：多一位（有的占两个位置）、小数、负号、单位。 */
  const longer = (n) => {
    const { from, to, text } = values()[n];
    // 已经有单位的，后面只把单位那个词接长：一个值最多一个单位，数和单位各算各的才说得清。
    const behind = /\p{Nd}$/u.test(text) ? ['5', '𝟞', '.5', 'px', '%'] : text.endsWith('%') ? [] : ['x'];
    const ahead = text.startsWith('-') ? ['1', '𝟞'] : ['1', '𝟞', '-'];
    const [front, back] = rng.pick([...behind.map((one) => ['', one]), ...ahead.map((one) => [one, ''])]);
    editor.port.apply([front ? { from, to: from, insert: front } : { from: to, to, insert: back }], { actor: 'agent' });
    log.push(`别处 ${n} 行 ${text} 接成 ${front}${text}${back}`);
    total.longer += 1;
    remember();
  };
  /** 别处把一次采纳的几处都写成它换之前（之后）的字，有的先绕一下：看着像整次，其实不是。 */
  const align = () => {
    const { sites } = rng.pick(adoptions.slice(-2));
    const side = rng.pick(['was', 'to']);
    for (const site of sites) {
      if (rng.next() < 0.3) other(site.row, fresh());
      other(site.row, full(site, side));
    }
  };
  const adopt = () => {
    const before = editor.text();
    const at = values();
    const rows = at.map((_, n) => n).filter(() => rng.next() < 0.6);
    if (rows.length === 0) return;
    // 单位没变的，改的只是前面那个数：别处动单位不碰它。`unit`：没变的单位。
    const sites = rows.map((row) => {
      const to = fresh();
      const [, was, unit = ''] = /^(.*?)([a-z%]+)?$/.exec(at[row].text);
      return unit !== '' && was !== '' && /[a-z%]*$/.exec(to)[0] === unit ? { row, was, to: to.slice(0, -unit.length), unit, state: '生效' } : { row, was: at[row].text, to, unit: '', state: '生效' };
    });
    const changes = sites.map(({ row, to, unit }) => ({ from: at[row].from, to: at[row].to, insert: to + unit }));
    let after = before;
    for (const { from, to, insert } of changes.toReversed()) after = after.slice(0, from) + insert + after.slice(to);
    const late = rng.next() < 0.35;
    log.push(`采纳${late ? '（回执迟到）' : ''} ${sites.map(({ row, was, to }) => `${row} 行 ${was} → ${to}`).join('、')}`);
    total.adopted += 1;
    adoptions.push({ sites, late });
    const cuts = late ? wordwise(before, changesBetween(before, after)) : [];
    for (const site of sites) {
      const { from, to } = at[site.row];
      const [front, rest, ...more] = cuts.filter((one) => one.from >= from && one.to <= to);
      const head = front ? before.slice(front.from, front.to) : '';
      if (!rest || more.length > 0 || front.insert !== '' || front.from !== from || rest.from !== front.to || !/^\p{Nd}+-$/u.test(head)) continue;
      site.spots = [{ row: site.row, was: head, to: '', unit: '', state: '生效' }, { ...site, was: site.was.slice(head.length) }];
      total.split += 1;
    }
    if (!late) {
      editor.port.step(wordwise(before, changes), undefined, undefined, turnsOf(before, after));
      return remember();
    }
    total.late += 1;
    const place = editor.port.keep(() => true);
    editor.port.apply(changes, { actor: null });
    remember();
    for (let n = rng.int(3); n > 0; n -= 1) other(rng.pick(rows));
    if (!stands({ before, after }, editor.text())) total.partly += 1;
    place.fill(turnsOf(before, after));
    log.push('  查到写成了');
  };
  const press = (key) => {
    const [before, lit] = [editor.text(), editor.steps()[key]];
    const old = values(before);
    editor[key]();
    const next = values();
    log.push(`${key}（按钮${lit ? '亮' : '不亮'}）→ ${next.map(({ text }) => text).join('、')}`);
    total.presses += 1;
    if ((editor.text() !== before) !== lit) fail('按钮和按了变不变对不上');
    const rows = next.map((_, n) => n).filter((n) => next[n].text !== old[n].text);
    if (rows.length === 0) return lit;
    const [from, to, may] = key === 'undo' ? ['to', 'was', '生效'] : ['was', 'to', '退掉'];
    /** 整处从 `cut` 换成 `put`；别处后来在后面添的单位、在没有负号的数前面添的 `1-`（那一横是连字符）、在 `1-` 和 `%` 后面添的数留着。别的都算接长，不是原来那一处。 */
    const swapped = (one, cut, put, after) => ['', /^-\d/.test(cut) ? '' : (/^-?\p{Nd}+-/u.exec(one)?.[0] ?? '')].some((front) => {
      const rest = one.startsWith(front + cut) ? one.slice(front.length + cut.length) : null;
      return rest !== null && (/^\.?[a-z%]*$/.test(rest) || (/(\p{Nd}-|%)$/u.test(cut) && /^\p{Nd}+(\.\p{Nd}+)*[a-z%]*$/u.test(rest))) && !(/[a-z]$/.test(cut) && /^[a-z]/.test(rest)) && front + put + rest === after;
    });
    /** 这一行动了的是 `site` 的哪几处：一处的就是它自己，两处的可能一起动、也可能只动一处；对不上是空的。 */
    const swaps = (site) => {
      if (!rows.includes(site.row)) return [];
      const [one, after] = [old[site.row].text, next[site.row].text];
      if (swapped(one, site[from], site[to], after)) return site.spots ?? [site];
      if (!site.spots) return [];
      const [front, rest] = site.spots;
      // 只放回（删掉）前面那截的：后面一个字不动，而且后面是个没有负号的数。
      if (front[to] + one === front[from] + after && /^\p{Nd}/u.test(one) && /^\p{Nd}/u.test(after)) return [front];
      return swapped(one, rest[from], rest[to], after) ? [rest] : [];
    };
    // 两次采纳可能都删过同一截 `11-`，单看字分不清是哪一次：撤销先退最近的、重做先放回最早的，挑此刻该动的那次。
    const could = adoptions.filter(({ sites }) => sites.filter((site) => swaps(site).length > 0).length === rows.length);
    if (key === 'undo') could.reverse();
    const moved = could.find(({ sites }) => sites.flatMap(swaps).every(({ state }) => state === may)) ?? could[0];
    if (!moved) fail('动了的不是哪一次采纳的整几处');
    const mine = moved.sites.flatMap(swaps);
    const every = moved.sites.flatMap((site) => site.spots ?? [site]);
    if (moved.sites.some((site) => site.spots && swaps(site).length === 1)) total.alone += 1;
    if (mine.some(({ state }) => state !== may)) fail(`动了不是${may}的一处：${JSON.stringify(mine)}`);
    // 该动的正好是全部几处、字又都原样在，就得整次。
    if (!moved.late && mine.length < every.length && moved.sites.every((site) => site.state === may && old[site.row].text === full(site, from))) fail('处处认得出，却只动了一部分');
    for (const n of rows) for (const one of numbers(next[n].text)) if (!had[n].has(one)) fail(`拼出了 ${n} 行从没有过的数 ${one}`);
    total.moved += 1;
    if (mine.length < every.length) total.some += 1;
    if (moved.partial) total.again += 1;
    moved.partial = mine.length < every.length;
    for (const site of every) if (site.state === '退掉') site.state = '没了';
    for (const site of mine) site.state = key === 'undo' ? '退掉' : '生效';
    return true;
  };
  remember();
  for (let step = 0; step < 30; step += 1) {
    const roll = rng.next();
    if (roll < 0.14) adopt();
    else if (roll < 0.2) {
      // 紧跟着值打单位：别处再写这个值，会连带冻住它。
      const { to } = values()[rng.int(LINES)];
      editor.type(to, to, rng.pick([' px', ' 毫米']));
      log.push('打单位');
    } else if (roll < 0.42) press('undo');
    else if (roll < 0.6) press('redo');
    else if (roll < 0.7 && adoptions.length > 0) align();
    else if (roll < 0.8) longer(rng.int(LINES));
    else other(rng.int(LINES));
  }
  while (press('redo'));
  while (press('undo'));
  while (press('redo'));
  return total;
}

test(`随机 ${FIRST}–${LAST}，掺着采纳，只看实际发生的：撤销只动还在生效的，重做只动上次退掉的，每一处整处换掉或不动`, (t) => {
  const total = {};
  for (const seed of seeds()) for (const [key, value] of Object.entries(facts(seed))) total[key] = (total[key] ?? 0) + value;
  t.diagnostic(`采纳 ${total.adopted} 次，回执迟到 ${total.late}（只认得出一部分 ${total.partly}）；别处写出采纳用过的值 ${total.clash} 次、把值接长 ${total.longer} 次；撤销、重做 ${total.presses} 下，动了采纳的 ${total.moved}，其中只动一部分 ${total.some}，动过一部分之后又动 ${total.again}；一行记成两处 ${total.split} 次，只动其中一处 ${total.alone} 次`);
  // 一行切成两处的几百颗里不一定有，另有回归种子。
  const { split, alone, ...rest } = total;
  covered(rest);
});

// 9718256：一行采纳切成了两处（删掉 `11-`、换掉后面的数），别处改走了后一处，撤销只放回前一处；用例当成一处，错报过。
test('只看实际发生的，回归种子：一行切成两处的按两处记', () => {
  const { split, alone } = facts(9718256);
  assert.ok(split > 0 && alone > 0, `${split} ${alone}`);
});
