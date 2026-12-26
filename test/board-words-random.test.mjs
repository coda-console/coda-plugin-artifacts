// 随机改一块带批注的白板（人写、助手写、外部改文件、撤销、改格式、增删行列、关掉再开），每一步之后核对：批注一条不少；
// 指着的字要么是跟过来的，要么卡片上看得出原来说的是什么。笨办法：给每个字一个身份，自己记着哪条批注当初指着哪几个身份。
// 账时不时有一阵子写不成；关着的时候文件也会被改；一部分便签长到版本记录里只放引用。不管怎样，列出来的位置要和
// 「拿每一版改前改后的字直接推算」的一字不差；每一步另开一份冷的（只从盘上的账和版本记录来），也要一字不差。
// 改了几版都没写回文件、进程就没了的也有，一半是旧版本留下的账（停在文件那一版，没记是第几版）。一个 rev 只说一份内容，重开以后也不回头。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { createComments } from '../plugin/lib/comments.mjs';
import { partText } from '../plugin/lib/oa/board-core.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { normalizedElement } from '../plugin/lib/formats/board-elements.mjs';
import { locate, makeAnchor, saidBefore, saying } from '../plugin/lib/text/anchor.mjs';
import { editFile } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { failRename } from './support/faults.mjs';
import { setup, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const ALPHABET = [...'甲乙丙丁同意周三好'];

// ---- 一段字的笨办法：一串带身份的字（换行也是字），另记加粗和哪几行是列表 ----
const lines = (chars) => chars.reduce((all, char) => (char.c === '\n' ? all.push([]) : all.at(-1).push(char), all), [[]]);
/** 存成什么样：列表记号和加粗只是格式，画出来的字不变。 */
function stored(model) {
  const heads = [model.list, ...model.chars.filter((char) => char.c === '\n').map((char) => char.list)];
  return lines(model.chars).map((line, i) => {
    let text = '';
    for (let at = 0; at < line.length;) {
      let end = at;
      while (end < line.length && line[end].bold === line[at].bold) end += 1;
      const run = line.slice(at, end).map((char) => char.c).join('');
      text += line[at].bold ? `**${run}**` : run;
      at = end;
    }
    return heads[i] && line.length > 0 ? `- ${text}` : text;
  }).join('\n');
}
/** 画出来的样子：末尾的空行不算。 */
const drawn = (model) => model.chars.map((char) => char.c).join('').replace(/\n+$/, '');
const lineAt = (text, at) => text.slice(text.lastIndexOf('\n', at - 1) + 1).split('\n')[0];

async function round(t, seed, count) {
  const rng = random(seed);
  let ids = 0;
  const char = (c) => ({ c, id: (ids += 1), bold: false, list: false });
  const fresh = (length, newlines = true) => Array.from({ length }, () => char(newlines && rng.next() < 0.18 ? '\n' : rng.pick(ALPHABET)));
  const passage = (length, newlines) => ({ list: false, chars: fresh(length, newlines) });

  // 整块的笨办法模型：便签一段字，表格按行列。
  let note = passage(14 + rng.int(20));
  const pad = seed % 4 === 0 ? `\n${'垫'.repeat(1400)}` : ''; // 垫在便签末尾、从不改的一长行：四千多字节
  const seen = (model) => (model === note && pad ? model.chars.map((one) => one.c).join('') + pad : drawn(model));
  let cols = ['c1', 'c2'];
  let rows = ['r1', 'r2', 'r3'];
  const cells = new Map();
  const cell = (row, col) => {
    if (!cells.has(`${row}/${col}`)) cells.set(`${row}/${col}`, passage(1 + rng.int(5), false));
    return cells.get(`${row}/${col}`);
  };
  for (const row of rows) for (const col of cols) cell(row, col);
  const rowData = (row) => ({ at: Number(row.slice(1)), ...Object.fromEntries(cols.map((col) => [col, stored(cell(row, col))])) });
  const table = () => ({ type: 'table', x: 1200, y: 300, head: true, cols: Object.fromEntries(cols.map((col) => [col, { at: Number(col.slice(1)), w: 120 }])), rows: Object.fromEntries(rows.map((row) => [row, rowData(row)])) });
  const noteData = () => ({ type: 'note', x: 1200, y: 0, w: 260, h: 220, color: 'yellow', text: stored(note) + pad });

  const { workspace, state, file } = await setup();
  const lib = await loadLib();
  const threads = { s1: workspaceOf(workspace) };
  const start = async () => ({ ...await startEnv({ lib, workspace, state, threads }), file });
  let env = await start();
  let down = null; // 账正写不成：回答修好的函数
  const mend = () => (down?.(), down = null);
  t.after(() => (mend(), env.buffer.close().catch(() => {})));
  const person = (writes) => env.buffer.write(env.id, writes, { actor: 'person', session: 's1' });
  await person([{ op: 'set', path: 'elements/wn', data: noteData(), ifMatch: null }, { op: 'set', path: 'elements/wt', data: table(), ifMatch: null }]);

  const partOf = (part) => {
    if (part === 'text') return note;
    const [, row, col] = part.split('/');
    return rows.includes(row) && cols.includes(col) ? cell(row, col) : null;
  };
  const marks = []; // { thread, id, part, words, chars: [身份], held: 上一次认得它时整段的字和指着的字 }
  const log = [];
  const counted = count.what;
  const note_ = (what) => (log.push(what), counted[what.split(' ')[0]] = (counted[what.split(' ')[0]] ?? 0) + 1);

  async function say() {
    mend(); // 写不成的时候说不了话
    const part = rng.next() < 0.6 ? 'text' : `rows/${rng.pick(rows)}/${rng.pick(cols)}`;
    const model = partOf(part);
    const text = seen(model);
    const spots = model.chars.flatMap((one, i) => (one.c === '\n' ? [] : [i]));
    if (spots.length === 0) return;
    const start = rng.pick(spots);
    let end = start + 1;
    while (end < text.length && text[end] !== '\n' && rng.next() < 0.6) end += 1;
    const words = text.slice(start, end);
    const id = part === 'text' ? 'wn' : 'wt';
    const made = await env.comments.create(env.id, { anchor: `#wb-${id}`, label: words, location: { ids: [id], part, text: saying(makeAnchor(text, start, end), words) }, text: '看看' });
    marks.push({ thread: made.id, location: made.location, id, part, words, chars: model.chars.slice(start, end).map((one) => one.id), held: { text, words, start } });
    note_(`say ${part} ${words}`);
  }

  // ---- 改一段字 ----
  function edit(model, multiline) {
    const { chars } = model;
    const at = rng.int(chars.length + 1);
    const roll = rng.next();
    const all = lines(chars);
    const join = (list) => list.flatMap((line, i) => (i ? [{ ...char('\n'), list: rng.next() < 0.2 }, ...line] : line));
    if (roll < 0.22) return chars.splice(at, 0, ...fresh(1 + rng.int(4), multiline)), 'insert';
    if (roll < 0.36) return chars.splice(at, 1 + rng.int(5)), 'delete';
    if (roll < 0.48) return chars.splice(at, 1 + rng.int(4), ...fresh(1 + rng.int(4), false)), 'replace';
    if (roll < 0.58 && all.length > 1) {
      const [a, b] = [rng.int(all.length), rng.int(all.length)];
      [all[a], all[b]] = [all[b], all[a]];
      // 换行字跟着行尾走会改身份，这里只要行里的字身份不变。
      return (model.chars = join(all)), 'swap';
    }
    if (roll < 0.63 && all.length > 1) return all.splice(rng.int(all.length), 1), (model.chars = join(all)), 'dropline';
    if (roll < 0.68 && multiline) {
      const line = rng.pick(all);
      all.splice(rng.int(all.length + 1), 0, line.map((one) => char(one.c)));
      return (model.chars = join(all)), 'dupline';
    }
    if (roll < 0.74) return (model.chars = fresh(rng.int(10), multiline)), 'rewrite';
    if (roll < 0.88) {
      const to = at + 1 + rng.int(5);
      const bold = rng.next() < 0.5;
      for (const one of chars.slice(at, to)) if (one.c !== '\n') one.bold = bold;
      return 'bold';
    }
    if (rng.next() < 0.5) model.list = !model.list;
    else {
      const breaks = chars.filter((one) => one.c === '\n');
      if (breaks.length) rng.pick(breaks).list = rng.next() < 0.7;
    }
    return 'list';
  }

  const copy = (model) => ({ list: model.list, chars: model.chars.map((one) => ({ ...one })) });
  const snapshot = () => ({ note: copy(note), cols: [...cols], rows: [...rows], cells: new Map([...cells].map(([key, model]) => [key, copy(model)])) });
  const back = (saved) => {
    note = saved.note;
    cols = saved.cols;
    rows = saved.rows;
    cells.clear();
    for (const [key, model] of saved.cells) cells.set(key, model);
  };
  const history = [];
  let nextRow = 4;
  let nextCol = 3;

  function change() {
    history.push(snapshot());
    const roll = rng.next();
    if (roll < 0.5) return `note.${edit(note, true)}`;
    if (roll < 0.72 && rows.length && cols.length) {
      const [row, col] = [rng.pick(rows), rng.pick(cols)];
      return `cell.${edit(cell(row, col), false)}`;
    }
    if (roll < 0.78 && rows.length > 1) return rows.splice(rng.int(rows.length), 1), 'droprow';
    if (roll < 0.83 && rows.length < 4) {
      const row = `r${(nextRow += 1)}`;
      rows.splice(rng.int(rows.length + 1), 0, row);
      for (const col of cols) cell(row, col);
      return 'addrow';
    }
    if (roll < 0.86 && cols.length > 1) return cols.splice(rng.int(cols.length), 1), 'dropcol';
    if (roll < 0.89 && cols.length < 3) {
      const col = `c${(nextCol += 1)}`;
      cols.push(col);
      for (const row of rows) cell(row, col);
      return 'addcol';
    }
    history.pop();
    if (history.length === 0) return null;
    back(history.pop());
    return 'undo';
  }

  // 交给缓冲层：人写、助手写，或外部改文件（`outside` 为假时不用这一种：文件正写不回去）。
  async function deliver(outside = true) {
    const roll = rng.next() * (outside ? 1 : 0.82);
    const data = { wn: noteData(), wt: table() };
    if (roll < 0.62) {
      await person(Object.entries(data).map(([id, value]) => ({ op: 'set', path: `elements/${id}`, data: value })));
      return 'person';
    }
    if (roll < 0.82) {
      const read = await env.call('read', { file: FILE, ids: ['wn', 'wt'] });
      const writes = read.full.map((doc) => ({ op: 'set', path: `elements/${doc.id}`, data: data[doc.id], ifMatch: doc.hash }));
      const done = await env.call('write', { file: FILE, writes });
      assert.notEqual(done.written, false, JSON.stringify(done));
      return 'agent';
    }
    await env.buffer.flush(env.id);
    await editFile(env, (value) => {
      for (const item of value.items) if (data[item.id]) Object.assign(item, data[item.id]);
    });
    return 'external';
  }

  const places = (threads) => threads.map((one) => [one.id, one.location]);
  let held = new Map(); // 上一次核对时的两个元素。两次核对之间正好是一版（或没有）
  const revs = new Map(); // rev → 那时列出来的
  async function check() {
    const { rev, threads: list } = await env.comments.list(env.id);
    assert.ok(rev >= Math.max(0, ...revs.keys()), `rev 往回走了：${rev}\n种子 ${seed}\n${log.join('\n')}`);
    assert.equal(JSON.stringify(list), revs.get(rev) ?? JSON.stringify(list), `同一个 rev 列出来两样\n种子 ${seed}\n${log.join('\n')}`);
    revs.set(rev, JSON.stringify(list));
    const now = new Map((await env.buffer.snapshot(env.id)).documents.filter((one) => ['elements/wn', 'elements/wt'].includes(one.path)).map((one) => [one.path, one.data]));
    const changes = [...now].map(([path, after]) => ({ path, before: held.get(path) ?? null, after }));
    if (held.size > 0) for (const mark of marks) mark.location = boardFormat.followAnchor(mark.location, changes) ?? mark.location;
    held = now;
    assert.deepEqual(places(list), marks.map((mark) => [mark.thread, mark.location]), `和直接推算的不一样\n种子 ${seed}\n${log.join('\n')}`);
    const cold = createComments({ host: env.mock.host, state, buffer: { version: env.buffer.version, onRelease() {}, publish() {} } });
    const again = await cold.list(env.id);
    assert.deepEqual([again.rev, places(again.threads)], [rev, places(list)], `另开一份列出来的不一样\n种子 ${seed}\n${log.join('\n')}`);
    const { documents } = await env.buffer.snapshot(env.id);
    const element = (id) => normalizedElement(id, documents.find((one) => one.path === `elements/${id}`).data);
    const where = () => `种子 ${seed}\n${log.join('\n')}`;
    assert.equal(list.length, marks.length, `批注少了\n${where()}`);
    for (const mark of marks) {
      const thread = list.find((one) => one.id === mark.thread);
      const anchor = thread.location.text;
      assert.equal(anchor.said, mark.words, `原话变了\n${where()}`);
      const model = partOf(mark.part);
      const text = partText(element(mark.id), mark.part);
      assert.equal(text, model && seen(model), `画出来的字和笨办法不一样（${mark.part}）\n${where()}`);
      if (text === null) continue; // 卡片写「原来说的那一格已经删掉了」
      const chars = model.chars;
      // 当初那几个字（按身份）现在还整整齐齐在哪。
      const original = chars.findIndex((one, i) => mark.chars.every((id, k) => chars[i + k]?.id === id));
      const found = locate(text, anchor);
      if (!found) {
        count.what.lost = (count.what.lost ?? 0) + 1;
        if (original >= 0) {
          count.what.falselost = (count.what.falselost ?? 0) + 1;
        }
        // 改回上一次认得它时的那一版，就该认回来。那一版里这几个字不止一处时除外：分不清是哪一处，卡片照写原话。
        const again = text.indexOf(mark.held.words) !== text.lastIndexOf(mark.held.words);
        assert.ok(!(text === mark.held.text && !again), `和上次认得时一模一样，却认不出（${mark.words}）\n${JSON.stringify([text, anchor])}\n${where()}`);
        mark.gone = true;
        continue;
      }
      // 丢过一次以后再指上的，不是原来那几个字，就得紧挨着的字和记的一字不差（开头、末尾是空的就顶着头尾）：别处随手写进同样的字不认过去。
      if (mark.gone && !chars.slice(found.start, found.end).some((one) => mark.chars.includes(one.id))) {
        const [left, right] = [text.slice(0, found.start), text.slice(found.end)];
        const same = (anchor.prefix ? left.endsWith(anchor.prefix) : left === '') && (anchor.suffix ? right.startsWith(anchor.suffix) : right === '');
        assert.ok(same, `丢了以后认到了不相干的一处（${mark.words}）@${found.start}\n${JSON.stringify([text, anchor])}\n${where()}`);
      }
      mark.gone = false;
      const words = text.slice(found.start, found.end);
      const held = mark.held;
      // 指着的位置和上一版认得时相比，前面（或后面）一个字没变：只看改前改后的字，这就是「没挪过」，别的改法分不出来。
      const unmoved = found.start === held.start && text.slice(0, found.end) === held.text.slice(0, held.start + held.words.length) || text.slice(found.start) === held.text.slice(held.start);
      mark.held = { text, words, start: found.start };
      if (saidBefore(anchor, words) !== null) {
        count.what.shown = (count.what.shown ?? 0) + 1; // 卡片上写着原来说的是什么
        continue;
      }
      // 卡片上没有那一行：指着的必须是跟过来的字。
      if (chars.slice(found.start, found.end).some((one) => mark.chars.includes(one.id))) continue;
      if (!unmoved && original >= 0 && lineAt(text, original) !== lineAt(text, found.start)) {
        assert.fail(`悄悄指到了别处：说的是「${mark.words}」，原来那几个字在 @${original}，现在指着 @${found.start}\n${JSON.stringify(text)}\n${where()}`);
      }
      // 指着另一份一样的字：当场两行一字不差（复制出来的行），或原来那几个字已经没了、别处又写了一样的。只看改前改后的字分不出来，
      // 卡片上引着的仍是当初的话；记个数，之后按它现在指的这份认。
      const kind = original < 0 ? 'retyped' : lineAt(text, original) === lineAt(text, found.start) ? 'twin' : 'unmoved';
      count.what[kind] = (count.what[kind] ?? 0) + 1;
      mark.chars = chars.slice(found.start, found.end).map((one) => one.id);
    }
  }

  const itemsOf = async () => JSON.parse(await readFile(file, 'utf8')).items.filter((item) => item.id === 'wn' || item.id === 'wt');
  /** 文件里的这两样和 `data` 说的一样不一样（一样一个）。 */
  const matches = (items, data) => items.map((item) => isDeepStrictEqual({ ...item, ...data[item.id] }, item));
  // 已经关了：说不定文件里又改了一处，再开起来。改完正好是文件原来的样子、而没写回的不是，这种看不出有人改过，不试。
  async function open(how) {
    const before = snapshot();
    const items = await itemsOf();
    const ours = matches(items, { wn: noteData(), wt: table() });
    let what = rng.next() < 0.5 ? change() : null;
    const data = { wn: noteData(), wt: table() };
    if (what !== null && matches(items, data).some((same, at) => same && !ours[at])) (back(before), what = null);
    if (what !== null) {
      const value = JSON.parse(await readFile(file, 'utf8'));
      for (const item of value.items) if (data[item.id]) Object.assign(item, data[item.id]);
      await writeFile(file, JSON.stringify(value, null, 2));
    }
    env = await start();
    note_(how);
    if (what !== null) note_(`${what} while-closed`);
  }
  // 改了几版都没写回文件，进程就没了。旧版本留下的账：停在文件那一版，也没记是第几版。
  async function crash() {
    await env.buffer.flush(env.id);
    const book = join(state, 'files', env.id, 'comments.json');
    const { followed: _followed, ...old } = JSON.parse(await readFile(book, 'utf8'));
    const level = JSON.stringify(places(old.threads)) === JSON.stringify(places((await env.comments.list(env.id)).threads));
    const stuck = failRename(file);
    for (let n = 1 + rng.int(3); n > 0; n -= 1) {
      const what = change();
      if (what === null) continue;
      note_(`${what} by ${await deliver(false)} unwritten`);
      await check();
    }
    await env.buffer.close().catch(() => {});
    stuck();
    const legacy = level && !down && matches(await itemsOf(), { wn: noteData(), wt: table() }).includes(false) && rng.next() < 0.5;
    if (legacy) {
      await writeFile(book, JSON.stringify(old));
      for (const rev of revs.keys()) if (rev > old.rev) revs.delete(rev); // 旧版本的账没写成，这几份页面就没见过
    }
    await open(legacy ? 'legacy' : 'crash');
  }

  for (let i = 0; i < count.steps; i += 1) {
    const roll = rng.next();
    if (marks.length < 3 || (roll < 0.14 && marks.length < 10)) await say();
    else if (roll < 0.17) {
      await env.buffer.flush(env.id);
      await env.comments.list(env.id);
      await env.buffer.close();
      if (rng.next() < 0.5) mend();
      await open('restart');
    } else if (roll < 0.2) await crash();
    else if (roll < 0.25) {
      if (down) mend();
      else down = failRename(join(state, 'files', env.id, 'comments.json'));
      note_(down ? 'down' : 'up');
      continue;
    } else {
      const what = change();
      if (what === null) continue;
      note_(`${what} by ${await deliver()}`);
      log.push(`   便签 ${JSON.stringify(stored(note))}`);
    }
    await check();
  }
}

test('随机改、撤销、增删行列、重启：批注一条不少，指着的字要么跟过来、要么看得出原来说的是什么', { timeout: 600_000 }, async (t) => {
  const count = { steps: Number(process.env.WORDS_STEPS ?? 80), what: {} };
  const { warn } = console;
  t.mock.method(console, 'warn', (line) => (/^批注挪过的位置没写进账.*模拟 rename 失败/.test(line) ? (count.what.unsaved = (count.what.unsaved ?? 0) + 1) : warn(line)));
  const seeds = Number(process.env.WORDS_SEEDS ?? 16);
  for (let seed = 1; seed <= seeds; seed += 1) await round(t, Number(process.env.WORDS_FROM ?? 0) + seed, count);
  console.log(JSON.stringify(count.what));
  for (const kind of ['say', 'restart', 'crash', 'legacy', 'droprow', 'undo', 'lost', 'shown', 'down', 'unsaved']) assert.ok(count.what[kind] > 0, `没走到 ${kind}`);
});
