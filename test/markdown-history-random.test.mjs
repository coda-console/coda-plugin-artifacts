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
import { stands, startOf } from '../plugin/lib/text/origin.mjs';
import { changesBetween } from '../plugin/lib/text/sync.mjs';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';
import { headlessEditor, histories } from './support/headless-markdown.mjs';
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

/* ---------- 掺着采纳 ---------- */

const LINES = 4;

/**
 * 每行一处值，后面跟着人打的几截；行后头还可以多一个空行。采纳换值、添空行，人接着值往后打，别处动值和人打的字。
 * 场地把这几处各记一份：现在什么字、是不是人打的（h）、历史里哪几步动过它、那几步在它上面还作不作数（`dead`：冻住了）。
 */
function adopting(seed) {
  const rng = random(seed);
  let serial = 0x4e00;
  const fresh = (size) => Array.from({ length: size }, () => String.fromCharCode((serial += 1))).join('');
  const piece = (text) => ({ text, who: 'o' });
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
   * 能撤的、能重做的：{ adopted, sites, undone: 上次撤销前后各处的字, words: 那次按字退的 }。一处 { piece, was（那一步之前的字）,
   * from（按位置退回的字：重做之前别处删掉了一半的，退回来也只有一半）, to, dead }。
   */
  let done = [];
  let undone = [];
  const log = [JSON.stringify(render())];
  const total = { adopted: 0, away: 0, back: 0, near: 0, half: 0, presses: 0, words: 0, parts: 0, skipped: 0, blocked: 0 };
  const fail = (rule, more = '') => assert.fail(`种子 ${seed}：${rule}\n${log.join('\n')}\n${more}`);
  const same = () => {
    if (editor.text() !== render()) fail('正文和推出来的不一样', `应该是 ${JSON.stringify(render())}\n得到   ${JSON.stringify(editor.text())}`);
  };
  const put = (one, text) => {
    one.text = text;
    one.who = 'h';
  };
  const record = (step) => {
    done.push(step);
    undone = [];
  };

  /** 一行里的这几处从此冻住：历史里动过它们的步子，在这几处不再作数。 */
  const freeze = (row, run) => {
    for (const step of done) for (const site of step.sites) if (run.includes(site.piece)) site.dead = true;
    // 等着重做的字在这几处后头，照样放得回来；只有它紧挨着的那个值也等着重做、这一次作废了，位置就让冻住的字占了。
    let taken = false;
    let near = row.slice(1).every((next) => next.text === '');
    for (const step of undone.toReversed()) {
      for (const site of step.sites) {
        if (run.includes(site.piece)) [taken, site.dead] = [taken || !site.dead, true];
        else if (row.includes(site.piece) && !site.dead) {
          if (taken && near) site.dead = true;
          else near = false; // 它先重做出来，后面的就不挨着那个值了
        }
      }
    }
    for (const one of run) one.who = 'f';
  };

  /** 按字补回去的那几处（位置已经不作数的，或按位置只退得回一半的），历史里没有位置了：和冻住一样。字还是人的（撤销、重做放回来的）。 */
  const settled = (sites) => {
    for (const { piece: one, dead, was, from } of sites) {
      const line = (dead || from !== was) && lines.find(({ value }) => value === one);
      if (!line) continue;
      freeze([line.value, ...line.tail], [one]);
      one.who = 'h';
    }
  };

  /** 按一下：该变成什么样，从最上面一步一步推，推到正文变了为止。回答变没变。 */
  const undo = () => {
    while (done.length > 0) {
      const step = done.pop();
      undone.push(step);
      const { sites } = step;
      const was = sites.map(({ piece: one }) => one.text);
      const dead = sites.filter((site) => site.dead).length;
      let words = step.adopted && dead > 0 && sites.every(({ piece: one, to }) => one.text === to);
      // 旁边还等着重做的、人打的字：按字一改它就对不上了，这时只按位置退。
      if (words && lines.some(({ value, tail }) => sites.some((site) => site.piece === value) && tail.every((one) => one.text === '') && undone.some((one) => !one.adopted && !one.sites[0].dead && tail.includes(one.sites[0].piece)))) {
        words = false;
        total.blocked += 1;
      }
      for (const site of sites) if (words || !site.dead) put(site.piece, words ? site.was : site.from);
      step.undone = sites.map(({ piece: one }, n) => ({ before: was[n], after: one.text }));
      step.words = words;
      if (words) {
        total.words += 1;
        for (const other of undone) if (other !== step && other.sites.some((site) => !site.dead && sites.some((one) => one.piece === site.piece))) other.words = true;
        settled(sites);
      } else if (dead > 0 && dead < sites.length) total.parts += 1;
      if (step.undone.some(({ before, after }) => before !== after)) return true;
      total.skipped += 1;
    }
    return false;
  };
  const redo = () => {
    let changed = false;
    while (undone.length > 0) {
      const step = undone.at(-1);
      const words = step.words && step.sites.every(({ piece: one }, n) => one.text === step.undone[n].after);
      const moves = step.sites.map((site, n) => ({ site, ...step.undone[n] })).filter(({ site, before, after }) => before !== after && (words || !site.dead) && site.piece.text !== before);
      // 变过了：紧接着什么也不变的一起带回来，会变的留给下一下。
      if (changed && moves.length > 0) break;
      done.push(undone.pop());
      for (const { site, before } of moves) {
        if (!words) site.from = site.piece.text;
        put(site.piece, before);
      }
      if (words) settled(moves.map(({ site }) => site));
      changed ||= moves.length > 0;
    }
    return changed;
  };
  const press = (key) => {
    const before = editor.text();
    const lit = editor.steps()[key];
    editor[key]();
    log.push(`${key}（按钮${lit ? '亮' : '不亮'}）→ ${JSON.stringify(editor.text())}`);
    total.presses += 1;
    if ((editor.text() !== before) !== lit) fail(lit ? '按钮亮着，按了正文没变' : '按钮没亮，按了正文变了');
    const changed = (key === 'undo' ? undo : redo)();
    same();
    return changed;
  };

  /** 别处把 `one` 里 [from, to) 换成 `insert`。写进人打的字里（换掉的有人打的），那一处连同同一行里紧挨着的人打的字都冻住。 */
  const other = (line, one, from, to, insert, kind) => {
    const at = where(one);
    log.push(`别处（${kind}）${line} 行 ${JSON.stringify(one.text)} 的 ${from}–${to} 换成 ${JSON.stringify(insert)}`);
    total[kind] += 1;
    editor.port.apply([{ from: at + from, to: at + to, insert }], { actor: 'agent' });
    const typedIn = one.who === 'h';
    one.text = one.text.slice(0, from) + insert + one.text.slice(to);
    if (insert !== '' && typedIn) {
      const row = [lines[line].value, ...lines[line].tail];
      const mine = row.indexOf(one);
      const run = [one];
      for (const way of [-1, 1]) for (let n = mine + way; row[n] && (row[n].text === '' || row[n].who === 'h'); n += way) if (row[n].text !== '') run.push(row[n]);
      freeze(row, run);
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
      lines.forEach((line, k) => {
        if (k !== n && rng.next() < 0.6) return;
        if (rng.next() < 0.85) {
          sites.push({ piece: line.value, was: line.value.text, from: line.value.text, to: fresh(3), dead: false });
          changes.push({ from: where(line.value), to: where(line.value) + line.value.text.length, insert: sites.at(-1).to });
        }
        if (line.gap.text === '' && rng.next() < 0.3) {
          sites.push({ piece: line.gap, was: '', from: '', to: '\n', dead: false });
          changes.push({ from: where(line.gap), to: where(line.gap), insert: '\n' });
        }
      });
      if (sites.length === 0) continue;
      for (const site of sites) put(site.piece, site.to);
      const after = render();
      log.push(`采纳 → ${JSON.stringify(after)}`);
      const by = (adoption) => (text) => (stands(adoption, text) ? startOf(adoption, text) : null);
      editor.port.step(changes, undefined, undefined, { back: by({ before, after }), forth: by({ before: after, after: before }), between: changesBetween });
      record({ adopted: true, sites });
      total.adopted += 1;
    } else if (roll < 0.36) {
      const words = fresh(3);
      const at = where(value) + value.text.length + tail.reduce((all, one) => all + one.text.length, 0);
      log.push(`在 ${n} 行打 ${words}`);
      editor.type(at, at, words);
      const one = { text: words, who: 'h' };
      tail.push(one);
      record({ adopted: false, sites: [{ piece: one, was: '', from: '', to: words, dead: false }] });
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
      if (rng.next() < 0.5) other(n, value, 0, cut, '', 'half');
      else other(n, value, cut, value.text.length, '', 'half');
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
  for (const seed of seeds()) for (const [key, value] of Object.entries(adopting(seed))) total[key] = (total[key] ?? 0) + value;
  t.diagnostic(`采纳 ${total.adopted} 次；别处改走 ${total.away}、改回 ${total.back}、改旁边打的 ${total.near}、删一半 ${total.half} 次；撤销、重做 ${total.presses} 下：按字整次退 ${total.words}，只退一部分 ${total.parts}，越过没用的 ${total.skipped}，让等着重做的挡住 ${total.blocked}`);
  for (const [key, value] of Object.entries(total)) assert.ok(value > 0, key);
});
