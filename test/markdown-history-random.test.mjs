// 编辑器自己带的撤销历史（markdown-editor/src/history.ts），直接对着状态随机核对：
// - 没有冻住的时候，每撤、每重做一下，正文、选区、步数都和 `@codemirror/commands` 原来那份一样；
// - 别处往人打的字里写过：撤到底再重做到头，和撤之前逐字一样；冻住的那几段（连写进来的字）一直原样连着在，人自己后来又改过的
//   除外；删了旧字在原处重打的，冻住以后旧字不再放回它旁边；人的改动各在一段里的，别处没写过的那几段撤到底都回到最初的样子。
// 哪些字是人打的、别处写没写进去，这里自己按字记（{@link ledger}），不看编辑器记的 `typed` 和冻住的段：不拿被测的东西核对它自己。
// 种子固定；MARKDOWN_HISTORY_SEEDS=起-止 可以换一段。
import assert from 'node:assert/strict';
import test from 'node:test';
import { histories } from './support/headless-markdown.mjs';
import { random } from './support/random.mjs';

const { own, original, changes: { Adopted, arriving, typed, waits }, EditorState, Transaction } = histories;
const [FIRST, LAST] = (process.env.MARKDOWN_HISTORY_SEEDS ?? '1-600').split('-').map(Number);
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
  const open = waits.of({ undo: () => false, redo: () => false, open: () => mine, none: () => ({ undo: 0, redo: 0, owed: 0 }) });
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
  assert.ok(total.far > 0);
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
  assert.ok(total.frozen > 0 && total.behind > 0 && total.untouched > 0);
});
