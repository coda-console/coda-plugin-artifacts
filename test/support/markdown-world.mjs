// 文档的随机测试场地：真的模块（缓冲层、批注、助手的读写工具、版本恢复），真的视图那一半（text 能力、批注能力、批注跟随），
// 真的撤销历史（headless-markdown.mjs）。假的只有网络、钟和画面：每个请求分「到了模块」「回答到了」两站，由操作一步步放行，
// 事件流也一样，所以打字可以落在任何两站之间；丢请求、丢回答、断线、模块重启都按种子来。
//
// 一轮是一串操作 [{ kind, seed }]：每个操作自己带种子，删掉几个之后剩下的照样能跑，出了错自动缩到最短。
// 各方每次写进去的字都带一个记号（⟨p12⟩ 人的、⟦a12⟧ 助手的、«e12» 外部的；三种括号不一样，比两份文字时不会把谁的括号认成谁的），账本记下谁在哪一步明着去掉了哪个记号；
// 每一行有一个行号（§12），批注的引文在自己那一行里有没有被动过，按它看。
// 要带面板采纳的另说（plan 的 `adopt`）：照面板的做法按住、按版本提交、套进编辑器当作人的一步，中间照样打字、撤销、别处改写。
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { TEXT_PATH } from '../../plugin/lib/formats/markdown.mjs';
import { diffWrites } from '../../plugin/lib/proposal/apply.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { createTextTools } from '../../plugin/lib/text-tools.mjs';
import { mapEnd, mapStart } from '../../plugin/lib/text/diff.mjs';
import { toEditor } from '../../plugin/lib/text/sync.mjs';
import { connectComments } from '../../plugin/view/host/capabilities/comments.mjs';
import { textComments, textTools as tools } from '../../plugin/view/host/capabilities/text-comments.mjs';
import { connectText } from '../../plugin/view/host/capabilities/text.mjs';
import { createTracker, draftSlot, headlessEditor, post as postRemark } from './headless-markdown.mjs';
import { setup } from './mock-coda.mjs';
import { random } from './random.mjs';
import { tick, virtualClock } from './sync-world.mjs';
import { SERVICE } from './view-db.mjs';

const NAME = 'notes.md';
const HOUR = 3_600_000;
// 句子只有几种，整份里到处重复：锚、合并都容易认错。
const SENTENCES = ['发布前先备份。', '再看一遍说明。', '遇到问题找值班的人。', 'Check the log first.', '备份大约要十分钟😀。'];
const MARK = /⟨p\d+⟩|⟦a\d+⟧|«e\d+»/g;
const BRACKETS = { p: '⟨⟩', a: '⟦⟧', e: '«»' };
const marksIn = (text) => text.match(MARK) ?? [];
const countIn = (text) => {
  const count = new Map();
  for (const mark of marksIn(text)) count.set(mark, (count.get(mark) ?? 0) + 1);
  return count;
};
const LINE = /§\d+/g;
const linesOf = (text) => toEditor(text).split('\n');
/** 行号是 `id` 的那一行；没有、或不止一行，回答 null。 */
const lineOf = (text, id) => {
  const found = linesOf(text).filter((line) => (line.match(LINE) ?? []).includes(id));
  return found.length === 1 ? found[0] : null;
};

/** 各种操作和出现的多少。 */
const WEIGHTS = {
  type: 26, run: 6, erase: 8, eraseLines: 3, enter: 6, compose: 6, undo: 8, redo: 5, resolve: 5,
  agentEdit: 9, agentRead: 3, agentRewrite: 4, external: 5, flush: 4, notice: 3, restore: 2,
  comment: 5, send: 4, net: 26, events: 16, wait: 22, offline: 2, online: 4, restart: 1,
};
const kindsOf = (weights) => Object.entries(weights).flatMap(([kind, weight]) => Array(weight).fill(kind));
const KINDS = kindsOf(WEIGHTS);
// 不带采纳时的那一串一步不能变：固定种子跑出来的还是原来那些经过。
const ADOPTING = kindsOf({ ...WEIGHTS, adopt: 10 });
// 专门让别处往人连着打的几个字中间插一截，人也常选中重打、删了再打（另开一组种子，上面两串一步不变）。
const INSIDE = { run: 16, inside: 9, retype: 8 };

/** 种子 → 开头的文字和一串操作。`adopt`：操作里掺上面板采纳；`unsure`：采纳的回答有时丢了（撤销先占一步，过一阵查清再补）；`inside`：掺上 {@link INSIDE}。 */
export function plan(seed, length = 60, { adopt = false, unsure = false, inside = false } = {}) {
  const kinds = inside ? kindsOf({ ...WEIGHTS, ...INSIDE, ...(adopt ? { adopt: 10 } : {}) }) : adopt ? ADOPTING : KINDS;
  const rng = random(seed);
  const lines = Array.from({ length: 3 + rng.int(6) }, (_, i) => `${rng.pick(['', '', '- ', '1. ', '> - '])}§${i + 1} ${rng.pick(SENTENCES)}${rng.pick(['', rng.pick(SENTENCES)])}`);
  const eol = rng.next() < 0.2 ? '\r\n' : '\n';
  const text = lines.join(rng.next() < 0.6 ? eol + eol : eol) + (rng.next() < 0.8 ? eol : '');
  return { text, ops: Array.from({ length }, () => ({ kind: rng.pick(kinds), seed: rng.int(2 ** 31) })), unsure };
}

/**
 * 每个字是谁的，场地自己记（不看编辑器的账）：h 人打的（撤销和重做放回来的也算），q 采纳换掉、换进去的（旁边冻住了照样整次退，
 * 不在这里护；整份正文该是什么样，直接对历史的那组逐字核对），o 别的，u 别处写过的那几行里人打的（冻住了，
 * 之后再往里写不重新算）。只认明明白白的：写进来的带别处的记号、不带换行，换掉的和左右紧挨着的都是同一行里人打的字（换掉的是
 * 原有的字、人只在它两边各打了几个，不算写进人打的字里）。`late`：回答丢了的采纳写进去的记号，它们当别处的改动到，照样算 q。
 */
export function ownership(length, late = new Set()) {
  let owners = 'o'.repeat(length);
  const guarded = new Set(); // 那一段的全文
  // 眼下不在正文里的、采纳换掉或换进去的那几截：{ from, to（从哪拿走的，跟着正文挪）, text }。撤销、重做在原处放回来的才还算采纳的；
  // 别处有人打了一模一样的字，不归它。
  let taken = [];
  const note = ({ mine, applied, undoing, hunks, before, after }) => {
    const shifted = taken.map((one) => {
      const [from, to] = [mapStart(hunks, one.from), mapEnd(hunks, one.to)];
      return { ...one, from: Math.min(from, to), to: Math.max(from, to) };
    });
    const whose = ({ oldStart, oldEnd, newStart, newEnd }) => {
      const text = after.slice(newStart, newEnd);
      if (!mine) {
        let who = 'o'.repeat(text.length);
        for (const mark of late) if (text.includes(mark)) who = who.slice(0, text.indexOf(mark)) + 'q'.repeat(mark.length) + who.slice(text.indexOf(mark) + mark.length);
        return who;
      }
      if (applied) return 'q'.repeat(text.length);
      let who = 'h'.repeat(text.length);
      if (!undoing) return who;
      // 放回来的一截里也可能夹着采纳的字（人选中重打时一起盖掉过）。
      taken.forEach((one, k) => {
        const at = one.from <= oldEnd && one.to >= oldStart ? text.indexOf(one.text) : -1;
        if (at < 0) return;
        who = who.slice(0, at) + 'q'.repeat(one.text.length) + who.slice(at + one.text.length);
        shifted[k] = null;
      });
      return who;
    };
    const lost = hunks.flatMap(({ oldStart, oldEnd, newStart, newEnd }) => {
      if (applied) return oldEnd > oldStart ? [{ from: newStart, to: newEnd, text: before.slice(oldStart, oldEnd) }] : [];
      return [...owners.slice(oldStart, oldEnd).matchAll(/q+/g)].map(({ 0: run, index }) => ({ from: newStart, to: newEnd, text: before.slice(oldStart + index, oldStart + index + run.length) }));
    });
    let next = '';
    let at = 0;
    for (const { oldStart, oldEnd, newStart, newEnd } of hunks) {
      next += owners.slice(at, oldStart) + whose({ oldStart, oldEnd, newStart, newEnd });
      at = oldEnd;
    }
    next += owners.slice(at);
    taken = [...shifted.filter(Boolean), ...lost];
    if (!mine) {
      for (const { oldStart, oldEnd, newStart, newEnd } of hunks) {
        if (newEnd === newStart) continue;
        const typedAt = (n) => owners[n] === 'h' && before[n] !== '\n';
        const added = after.slice(newStart, newEnd);
        if (/[⟦⟧«»]/.test(added) && !`${added}${before.slice(oldStart, oldEnd)}`.includes('\n') && /^h*$/.test(owners.slice(oldStart, oldEnd)) && typedAt(oldStart - 1) && typedAt(oldEnd)) {
          let [from, to] = [oldStart, oldEnd];
          while (typedAt(from - 1)) from -= 1;
          while (typedAt(to)) to += 1;
          guarded.add(before.slice(from, oldStart) + added + before.slice(oldEnd, to));
        }
        // 写到的那几行（连两头的换行）从此不算人打的。
        let from = after.lastIndexOf('\n', newStart - 1) + 1;
        let to = (after.indexOf('\n', newEnd) + 1 || after.length + 1) - 1;
        while (after[from - 1] === '\n') from -= 1;
        while (after[to] === '\n') to += 1;
        next = next.slice(0, from) + next.slice(from, to).replaceAll('h', 'u') + next.slice(to);
      }
    }
    owners = next;
    // 人自己、别处后来又改过的，不再护着。
    if (!undoing) for (const words of guarded) if (!after.includes(words)) guarded.delete(words);
  };
  return { note, guarded, owners: () => owners };
}

/** 照着跑一遍，静下来之后核对。不对就抛错，错误的 message 写明哪一条、`trace` 是经过。 */
export async function play({ text: first, ops, unsure = false }) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, first);
  const clock = virtualClock();
  let serial = 0;
  let line = 100;
  const trace = [];
  const note = (said) => void trace.push(said);
  let broken = null; // 在回调里抛的会被别处吞掉或没人接：记下来，每一步之后看一眼
  const fail = (what, more = {}) => {
    broken ??= Object.assign(new Error(`${what}\n${Object.entries(more).map(([key, value]) => `  ${key}：${JSON.stringify(value)}`).join('\n')}`), { rule: what });
    throw broken;
  };
  const sound = () => {
    if (broken) throw broken;
  };

  /* ---- 账本：每个记号最近一次是出现了还是被谁去掉了 ---- */
  const born = new Set();
  const gone = new Map(); // 记号 → 谁、哪一步明着去掉的
  const others = new Set(); // 别处明着去掉过的：撤销把旧的样子带回来，还没套进来的那次去掉照样算数
  const dropped = new Set(); // 明着去掉过的，后来又回来了也算：在路上的旧写入、还没送到的旧版本里它可能还是没有的
  const twice = new Set(); // 出现过两份的由头：进过冲突、被恢复或撤销带回来过
  const ledger = (before, after, who) => {
    const [was, is] = [countIn(before), countIn(after)];
    for (const [mark, count] of was) {
      if ((is.get(mark) ?? 0) >= count) continue;
      dropped.add(mark);
      if (!who.startsWith('人')) others.add(mark);
      if (!is.has(mark)) gone.set(mark, who);
    }
    for (const [mark, count] of is) {
      if (who.startsWith('人') && was.has(mark) && count > was.get(mark)) twice.add(mark); // 撤销把自己删掉的带回来，别处已经另有一份
      if (was.has(mark)) continue;
      if (born.has(mark)) twice.add(mark);
      born.add(mark);
      gone.delete(mark);
    }
  };

  /* ---- 别处往人打的字中间写过：那一段连同写进来的字，撤销、重做前后原样连着 ---- */
  let undoing = false;
  let checked = 0;
  const lateMarks = new Set(); // 回答丢了、其实写成了的采纳写进去的记号
  const owned = ownership(toEditor(first).length, lateMarks);
  const { guarded } = owned; // 那一段的全文
  let unsettled = 0; // 占着位置、还没查清的采纳
  let presses = 0;
  /** 按一下撤销（重做）：护着的一字不动；没有占位在等、没有提交按着的时候，按钮亮着正文就变，不亮就不变。 */
  const pressed = (key) => {
    const press = editor[key];
    const before = editor.text();
    const lit = editor.steps()[key];
    const plain = unsettled === 0 && pending === null;
    const held = [...guarded];
    undoing = true;
    try {
      press();
    } finally {
      undoing = false;
    }
    if (plain) {
      presses += 1;
      if ((editor.text() !== before) !== lit) fail(lit ? '按钮亮着，按了正文没变' : '按钮没亮，按了正文变了', { key, before, after: editor.text() });
    }
    checked += held.length;
    for (const words of held) if (!editor.text().includes(words)) fail('撤销、重做动了别处往里写过字的那一段', { words, before, after: editor.text() });
  };

  /* ---- 批注：引文在自己那一行里有没有被动过 ---- */
  let twinned = 0; // 认到一字不差的另一句上的
  let guessed = 0; // 没碰过、却指到了别处，标着「可能是」的
  const excused = { gone: new Set(), lost: new Set(), left: 0 }; // 靠放过才没算错的：字只有别处去掉过、别处整份换过后批注脱了锚；没人碰过的批注一共核对了几次
  const DRAFT = 'draft'; // 这一页正在写的那条批注在 homes 里的名字
  const homes = new Map(); // 线程编号（草稿是 DRAFT）→ { line, quote, touched, swept（别处整份重写、恢复时，比出来连引文一起换过：认不出可以脱锚，但不能挂错） }
  const touch = (before, after) => {
    for (const home of homes.values()) {
      if (home.touched) continue;
      const [was, is] = [lineOf(before, home.line), lineOf(after, home.line)];
      home.touched = was === null || is === null || was.split(home.quote).length !== 2 || is.split(home.quote).length !== 2;
      if (home.touched || was === is) continue;
      // 这一行里改了哪一段（两头一样的不算）：碰到引文、插在引文中间都算动过。
      let head = 0;
      while (head < Math.min(was.length, is.length) && was[head] === is[head]) head += 1;
      let tail = 0;
      while (tail < Math.min(was.length, is.length) - head && was.at(-1 - tail) === is.at(-1 - tail)) tail += 1;
      const at = was.indexOf(home.quote);
      home.touched = head < at + home.quote.length && was.length - tail > at;
    }
  };

  /* ---- 模块 ---- */
  let buffer;
  let handler;
  let agent;
  let comments;
  let id;
  let unwatch = () => {};
  let known = toEditor(first); // 模块里现在的文字
  const running = []; // 正在做的写；取条目之类不等网络的请求可能和它叠着
  const doing = () => (running.includes('restore') ? 'restore' : running.at(-1));
  let mixed = false; // 外部自己写进过另一种换行
  let pending = null; // 在路上的那次采纳写进去的整份
  let asking = null; // 最近一次不经过 wires、直接问模块的查询：它花的是真时间，静下来数轮数之前要等它回来
  let adopted = 0; // 写成了几次
  let landed = 0; // 其中当作人的一步套进了编辑器的
  let filled = 0; // 不知道写没写成、后来查到写成了、补上了撤销那一步的
  let voided = 0; // 查到没写成、占的那一步作废的
  const lateOnes = new Set(); // 回答丢了而写成了的整份：它的事件到时照采纳记账
  let spoken = 0; // 页面听说到了第几版
  const returned = new Set(); // 采纳套进编辑器时多出来的记号
  const cut = new Set(); // 外部改文件时明着去掉过的记号（模块自己也盯着文件，哪一刻并进来说不准）
  let overridden = []; // 还没有交代的：外部的改动盖过、等着冲突记录来说明的记号
  const seen = (event) => {
    try {
      heard(event);
    } catch (error) {
      broken ??= error; // 抛进模块里会打断它的写入
    }
  };
  const heard = (event) => {
    if (event.type === 'conflict') {
      const mine = new Set(marksIn(event.mine?.text ?? ''));
      overridden = overridden.filter((mark) => !mine.has(mark));
      return;
    }
    if (event.type !== 'change' || !(TEXT_PATH in event.changes)) return;
    const next = toEditor(event.changes[TEXT_PATH].text);
    // 采纳写成的那一版：它去掉的字是人明着去掉的。
    if (event.actor === 'person' && ((pending !== null && next === toEditor(pending)) || lateOnes.delete(next))) {
      adopted += 1;
      ledger(known, next, '人：采纳');
    }
    if (event.actor === 'person' && doing() !== 'restore') {
      // 视图交上来的：少了的记号，都得是人自己在编辑器里去掉的，或者早就没了。
      for (const mark of countIn(known).keys()) if (!marksIn(next).includes(mark) && !dropped.has(mark)) fail('视图交上来的一份弄丢了字', { mark, known, next });
    } else if (event.actor === 'external') {
      const lost = [...countIn(known).keys()].filter((mark) => !marksIn(next).includes(mark));
      overridden = lost.filter((mark) => !cut.has(mark));
      ledger(known, next, '外部改动');
      touch(known, next);
    } else {
      ledger(known, next, doing() ?? event.actor);
      touch(known, next);
    }
    known = next;
  };
  const boot = async () => {
    buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: HOUR, idleMs: HOUR, heartbeatMs: HOUR, watchDelayMs: HOUR });
    comments = createComments({ host: env.mock.host, state: env.state, buffer });
    agent = createTextTools({ host: env.mock.host, buffer, comments });
    handler = filesHandler(buffer, comments, env.state);
    ({ id } = await buffer.open({ session: 's1', path: NAME }));
    // 载入时并进来的外部改动没有事件：照现在的样子接着记账（载入时的合并另有缓冲层自己的测试）。
    const loaded = toEditor((await buffer.snapshot(id)).documents[0].data.text);
    ledger(known, loaded, '外部改动');
    touch(known, loaded);
    known = loaded;
    unwatch = await buffer.connect(id, {}, { send: seen, end: () => {} });
  };
  /** 模块做一件事；外部的改动可能在这时并进来，盖过的字都要有冲突记录。 */
  const module = async (who, run) => {
    running.push(who);
    try {
      return await run();
    } finally {
      running.splice(running.indexOf(who), 1);
      if (running.length === 0 && overridden.length > 0) fail('外部改动盖过了字，没有记冲突', { marks: overridden, known });
    }
  };
  await boot();

  /* ---- 网络 ---- */
  let online = true;
  const wires = []; // 在路上的：{ say, go(outcome) }
  const post = (say, serve, fragile) => new Promise((resolve, reject) => {
    const broken = () => reject(new TypeError('Failed to fetch'));
    const back = (answer, lost) => wires.push({ say: `${say} 的回答`, go: async (outcome) => (lost || !online || (fragile && outcome === 'lost') ? broken() : resolve(answer)) });
    wires.push({
      say,
      async go(outcome) {
        if (!online || (fragile && outcome === 'lost')) return broken();
        const response = await serve();
        const body = await response.json();
        back({ ok: response.ok, status: response.status, json: async () => body }, fragile && outcome === 'mute');
      },
    });
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => {
    const path = String(input).slice(`${SERVICE}files/`.length);
    const who = path.endsWith('/history/restore') ? 'restore' : 'person';
    const serve = () => module(who, () => handler(new Request(`http://service/${path}`, { method: init.method, body: init.body }), { caller: { local: true } }));
    // 批注之外的读写会丢；挪锚也会。
    return /\/(queue|items|outcomes)$/.test(path) ? serve() : post(path.replace(/^files\/[^/]+\//, ''), serve, /\/(write|snapshot|move)$/.test(path));
  };
  const inbox = [];
  let position = null;
  let unlisten = () => {};
  let listening = 0;
  const listen = async () => {
    const turn = ++listening;
    unlisten();
    inbox.length = 0;
    unlisten = await buffer.connect(id, position ?? {}, { send: (event) => turn === listening && event.type !== 'ping' && inbox.push(event), end: () => {} });
  };

  /* ---- 视图 ---- */
  let status = 'saved';
  let conflicts = [];
  let threads = [];
  let draft = null;
  let sending = false;
  let restoring = false;
  let step = '';
  let binding = null;
  const tracker = createTracker(tools);
  const editor = headlessEditor(toEditor(first), {
    now: clock.now,
    tools,
    onChange(change) {
      try {
        changed(change);
      } catch (error) {
        broken ??= error; // 抛进定时器里没人接
      }
    },
  });
  let typing = false; // 上次核对之后人改过字
  const spliced = new Set(); // 人删掉换行、和别的行并在一起过的行：后半截的字撤销后回别的行，说不清引文算哪一行的
  function changed({ mine, adopted: applied, spans, hunks, before, after }) {
    owned.note({ mine, applied, undoing, hunks, before, after });
    if (applied) {
      // 采纳套进来时撞上提交途中打的字，会两份都留（打字时删掉的也可能这样回来）：撤销采纳退掉它带回来的那份，不算退别人的字。
      const had = countIn(before);
      for (const [mark, count] of countIn(after)) if (count > (had.get(mark) ?? 0)) returned.add(mark);
    }
    if (mine) {
      typing = true;
      for (const { oldStart, oldEnd, newStart } of hunks) {
        if (!before.slice(oldStart, oldEnd).includes('\n')) continue;
        const row = after.slice(after.lastIndexOf('\n', newStart - 1) + 1).split('\n')[0];
        for (const label of row.match(LINE) ?? []) spliced.add(label);
      }
      ledger(before, after, `人：${step}`);
      touch(before, after);
      if (step === '撤销') {
        // 自己删掉的回到别人的字中间，不算；去掉了别人的字才算。
        // 撤销采纳是整段换回去：换回来的几段里那个字还有那么多份（可能在另一处：采纳换了几段的先后），也不算。
        const still = (mark) => (countIn(after).get(mark) ?? 0) >= countIn(before).get(mark);
        const hurt = [...before.matchAll(MARK)].filter(({ 0: mark, index }) => mark[1] !== 'p' && !returned.has(mark) && hunks.some((hunk) => hunk.oldEnd > hunk.oldStart && hunk.oldStart < index + mark.length && hunk.oldEnd > index && !still(mark)));
        if (hurt.length > 0) fail('撤销把别人的字也退掉了', { marks: hurt.map((one) => one[0]), before, after });
      }
      // 和页面一样：套进来的采纳文件里已经是这样了，不算人打的字要交；
      if (applied) queueMicrotask(() => binding.caughtUp());
      else binding.edited(spans, () => before);
    } else {
      // 别处来的改动套进来：没了的记号都得是谁明着去掉的。
      const left = countIn(after);
      for (const mark of countIn(before).keys()) if (!left.has(mark) && !dropped.has(mark)) fail('套别处的改动时弄丢了字', { mark, before, after });
    }
    if (!mine) touch(before, after);
    for (const [key, home] of homes) {
      const at = tracker.at(key === DRAFT ? draftSlot(draft) : key);
      if (at && hunks.some((hunk) => hunk.oldStart < at.to && hunk.oldEnd > at.from)) home[mine ? 'touched' : 'swept'] = true;
      // 同一次里，引文那一行改过、别处又新写了和它原来一模一样的一句：说不清该算哪一句，不核对。
      const was = lineOf(before, home.line);
      const body = was?.slice(was.indexOf(home.line) + home.line.length);
      if (!mine && was !== null && lineOf(after, home.line) !== was && linesOf(after).some((one) => !linesOf(before).includes(one) && !one.includes(home.line) && one.includes(body))) home.touched = true;
      // 引文那一行变了，这次新写出来的另一行里也有同样的话：说不准是哪处，脱开了也算（指到别处不算）。
      if (!mine && was && lineOf(after, home.line) !== was && linesOf(after).some((one) => !one.includes(home.line) && one.includes(home.quote) && !linesOf(before).includes(one))) home.doubtful = true;
      // 整份恢复、整份重写时这一行或它的上下行和别处一起改了，别的行里又有一字不差的一句：认到那一句上也算。
      const near = (text) => linesOf(text).flatMap((one, k, all) => (one.includes(home.line) ? [all.slice(Math.max(0, k - 1), k + 2).join('\n')] : [])).join('\n');
      const plain = (one) => one.replace(MARK, '').replace(/^.*§\d+ /, '');
      if (!mine && was && hunks.length >= 2 && near(after) !== near(before) && linesOf(after).some((one) => !one.includes(home.line) && plain(one).includes(plain(was)))) home.shuffled = true;
    }
    tracker.moved(hunks, mine, () => after, () => before);
  }
  const raw = connectComments({ id, session: 's1', target: () => 's1' });
  const remarks = textComments(raw.capability);
  const hold = () => tracker.hold([...threads.filter((one) => one.anchor !== ''), ...(draft ? [{ id: draftSlot(draft), anchor: draft, fixed: true }] : [])], editor.text());
  remarks.onChange((list) => {
    threads = list;
    hold();
  });
  const link = connectText({ id, session: 's1', path: TEXT_PATH, report: () => {}, tools, timing: { clock } });
  const take = (event) => {
    if (Number.isInteger(event.version)) spoken = Math.max(spoken, event.version);
    raw.take(event);
    link.take(event);
  };
  const deliver = async () => {
    const event = inbox.shift();
    if (!event) return;
    if (event.type === 'reset') {
      // 续不上：重取快照，再从那里连。
      unlisten();
      const turn = ++listening;
      inbox.length = 0;
      const answer = await buffer.snapshot(id);
      if (turn !== listening) return;
      position = { since: answer.seq, epoch: answer.epoch };
      take({ type: 'snapshot', ...answer });
      await listen();
      return;
    }
    if (event.seq !== undefined) position = { since: event.seq, epoch: event.epoch };
    take(event);
  };
  const boardNow = await buffer.snapshot(id);
  position = { since: boardNow.seq, epoch: boardNow.epoch };
  take({ type: 'snapshot', ...boardNow });
  binding = link.capability.attach(editor.port, (now) => {
    ({ status, conflicts } = now);
    for (const one of conflicts) for (const mark of [...marksIn(one.mine), ...marksIn(one.theirs)]) twice.add(mark);
  });
  await listen();

  /* ---- 操作 ---- */
  const reconnect = async () => {
    online = true;
    await listen();
    take({ type: 'connection', connected: true });
  };
  // 光标能停的地方：不在记号、行号、表情中间。
  const stops = (text) => {
    const out = [];
    const solid = [...text.matchAll(/⟨p\d+⟩|⟦a\d+⟧|«e\d+»|§\d+ |😀|\r\n/g)].map((one) => [one.index, one.index + one[0].length]);
    for (let at = 0, k = 0; at <= text.length; at += 1) {
      while (k < solid.length && solid[k][1] <= at) k += 1;
      if (!(k < solid.length && solid[k][0] < at)) out.push(at);
    }
    return out;
  };
  const place = (rng, text) => rng.pick(stops(text));
  const mark = (who) => `${BRACKETS[who][0]}${who}${++serial}${BRACKETS[who][1]}`;
  const span = (rng, text, most) => {
    const all = stops(text);
    const at = rng.int(all.length);
    return [all[at], all[Math.min(all.length - 1, at + 1 + rng.int(most))]];
  };
  // 助手、外部程序改一份文字：换几行里的字、加一行、删一行、挪一行。
  const revise = (rng, text, who, most, moves = true) => {
    let list = text.split(/(?<=\n)/);
    const say = [];
    const eolOfAll = text.includes('\r\n') ? '\r\n' : '\n';
    for (let n = 1 + rng.int(most); n > 0; n -= 1) {
      const at = rng.int(Math.max(1, list.length));
      const eol = /\r?\n$/.exec(list[at] ?? '')?.[0] ?? '';
      const body = (list[at] ?? '').slice(0, (list[at] ?? '').length - eol.length);
      const roll = rng.next();
      if (roll < 0.45) {
        const spot = place(rng, body);
        list[at] = body.slice(0, spot) + mark(who) + body.slice(spot) + eol;
        say.push(`改第 ${at + 1} 行`);
      } else if (roll < 0.6) {
        const [from, to] = span(rng, body, 8);
        list[at] = body.slice(0, from) + (marksIn(body.slice(from, to)).length > 0 ? '' : mark(who)) + body.slice(to) + eol;
        say.push(`换掉第 ${at + 1} 行几个字`);
      } else if (roll < 0.8) {
        list.splice(at, 0, `§${++line} ${rng.pick(SENTENCES)}${mark(who)}${eolOfAll}`);
        say.push(`在第 ${at + 1} 行前加一行`);
      } else if (roll < 0.92) {
        list.splice(at, 1);
        say.push(`删第 ${at + 1} 行`);
      } else if (eol && moves) {
        const [moved] = list.splice(at, 1);
        const to = rng.int(list.length + 1);
        list.splice(to, 0, moved);
        // 别处挪了行、人正改着这几行：按现有规矩原处留人改的、新处留挪过去的，两份都在。（往下挪一行，也可以看成下面几行往上挪。）
        for (const one of marksIn(list.slice(Math.min(at, to), Math.max(at, to) + 1).join(''))) twice.add(one);
        list = list.join('').split(/(?<=\n)/);
        say.push(`挪第 ${at + 1} 行`);
      }
    }
    return { text: list.join(''), say: say.join('、') };
  };
  const now = async () => (await buffer.snapshot(id)).documents[0].data.text;
  let reading = null; // 助手读到、还没写回去的
  const doIt = {
    async inside(rng) {
      // 多半自己先另起一行连着打两截、等它交上去、让助手读过：光靠碰上现成的，很少走得到。
      if (!editor.composing && rng.next() < 0.7) {
        const at = rng.pick([...editor.text().matchAll(/$/gm)].map((one) => one.index));
        const words = mark('p') + mark('p');
        note(`在 ${at} 另起一行连打 ${words}`);
        editor.type(at, at, `\n${words}`);
        await clock.run(clock.now() + 3000, tick);
        await module('agent', () => agent.read({ file: NAME }, 's1'));
      }
      const text = await now();
      const spots = [...text.matchAll(/⟨p\d+⟩(?=⟨p\d+⟩|字|ab)/g)].map((one) => one.index + one[0].length);
      if (spots.length === 0) return;
      const spot = rng.pick(spots);
      const start = text.lastIndexOf('\n', spot - 1) + 1;
      const old = text.slice(start, (text.indexOf('\n', spot) + 1 || text.length + 1) - 1);
      const word = mark('a');
      const next = old.slice(0, spot - start) + word + old.slice(spot - start);
      const answer = await module('agent', () => agent.write({ file: NAME, edits: [{ old, new: next }] }, 's1'));
      note(`助手在人打的字中间插 ${word}：${answer.written ? '写了' : answer.message ?? '没写'}`);
    },
    async retype(rng) {
      if (editor.composing) return;
      const [from, to] = span(rng, editor.text(), 14);
      const words = mark('p') + mark('p');
      if (rng.next() < 0.5) {
        note(`选中 ${from}–${to} 重打 ${words}`);
        return editor.type(from, to, words, 'input.type');
      }
      // 删了隔一会儿在原处接着打：两步（或并成一步）。
      note(`删 ${from}–${to}，接着在原处打 ${words}`);
      editor.type(from, to, '');
      await clock.run(clock.now() + rng.int(1000), tick);
      // 等的时候别处、采纳可能套进来，原处挪成了别的字：别打进一个表情的两半中间。
      const now = editor.text();
      let at = Math.min(from, now.length);
      if (/[\udc00-\udfff]/.test(now[at] ?? '')) at -= 1;
      editor.type(at, at, words);
    },
    type(rng) {
      if (editor.composing) return;
      const at = place(rng, editor.text());
      const word = mark('p');
      note(`在 ${at} 打 ${word}`);
      editor.type(at, at, word);
    },
    async run(rng) {
      if (editor.composing) return;
      let at = place(rng, editor.text());
      for (let n = 2 + rng.int(3); n > 0; n -= 1) {
        const word = rng.pick([mark('p'), '字', ' ', 'ab']);
        // 两下之间别处可能把文件改短了、挪了位置：别打到文件外头，也别打在一个表情的两半中间。
        at = Math.min(at, editor.text().length);
        if (/[\uD800-\uDBFF]/.test(editor.text()[at - 1] ?? '')) at -= 1;
        note(`接着在 ${at} 打 ${word}`);
        editor.type(at, at, word);
        at += word.length;
        await clock.run(clock.now() + rng.int(300), tick);
      }
    },
    erase(rng) {
      if (editor.composing) return;
      const [from, to] = span(rng, editor.text(), 8);
      note(`删 ${from}–${to}`);
      editor.type(from, to, rng.next() < 0.3 ? mark('p') : '');
    },
    eraseLines(rng) {
      if (editor.composing) return;
      const text = editor.text();
      const starts = [0, ...[...text.matchAll(/\n/g)].map((one) => one.index + 1), text.length];
      const at = rng.int(starts.length - 1);
      const to = starts[Math.min(starts.length - 1, at + 1 + rng.int(3))];
      note(`删几行 ${starts[at]}–${to}`);
      editor.type(starts[at], to, '');
    },
    enter(rng) {
      if (editor.composing) return;
      const text = editor.text();
      const ends = [...text.matchAll(/$/gm)].map((one) => one.index);
      const at = rng.next() < 0.7 ? rng.pick(ends) : place(rng, text);
      note(`在 ${at} 回车`);
      editor.enter(at);
    },
    compose(rng) {
      if (editor.composing) return endComposing();
      const at = place(rng, editor.text());
      editor.composing = true;
      note(`在 ${at} 组字`);
      editor.type(at, at, 'pin', 'input.type.compose');
      composed = [at, at + 3];
    },
    undo() {
      if (editor.composing) return;
      note('撤销');
      step = '撤销';
      pressed('undo');
    },
    redo() {
      if (editor.composing) return;
      note('重做');
      pressed('redo');
    },
    resolve(rng) {
      if (editor.composing || conflicts.length === 0) return;
      const one = rng.pick(conflicts);
      choose(one.id, rng.pick(['mine', 'theirs', 'both']));
    },
    async adopt(rng) {
      if (pending !== null || restoring || !online) return;
      endComposing(); // 点「采纳」的那一下，组着的字先上屏
      // 和面板一样：自己的字先交上去、听说的先套进来，编辑器里的字就是某一版了才拿它当依据。
      for (let round = 0; !binding.caughtUp() && round < 8; round += 1) {
        binding.flush();
        while (wires.length > 0) {
          await wires.shift().go('ok');
          await tick();
        }
        while (inbox.length > 0) await deliver();
        await clock.run(clock.now() + 1000, tick);
      }
      const version = binding.version();
      if (!binding.caughtUp() || version === undefined) return;
      const from = binding.raw();
      // 挪行不做：挪走的是别处写的行，撤销采纳会把它挪回来，按字记的账认不出。
      const { text: written, say } = revise(rng, from, 'p', 3, false);
      const next = binding.lined(written);
      if (next === from) return;
      const hold = binding.hold();
      if (!hold) return;
      pending = next;
      // 放在改写之后掷：不带 `unsure` 时排出来的经过一步不变。
      const drop = unsure && rng.next() < 0.6; // 回答当作丢了
      const unsent = drop && rng.next() < 0.3; // 丢了的里面有的压根没送到
      const wait = 500 + rng.int(20_000);
      note(`采纳（${say}），依据第 ${version} 版`);
      const body = { session: 's1', basis: { kind: 'artifact', version }, operation: `adopt-${++serial}`, writes: diffWrites({ [TEXT_PATH]: { text: from } }, { [TEXT_PATH]: { text: next } }) };
      const later = (ms) => new Promise((done) => clock.setTimeout(done, ms));
      const finish = async (answer) => {
        const receipt = await answer.json();
        if (!answer.ok) return void note(`采纳没写成：${receipt.error?.code ?? answer.status}`);
        // 这一版的事件到了才套得进去；等不到的照别处的改动合。
        for (let tries = 0; spoken < receipt.version && tries < 20; tries += 1) await later(500);
        while (editor.composing) await later(200);
        step = '采纳落地';
        const applied = hold.adopt(next);
        if (applied) landed += 1;
        note(applied ? '采纳套进编辑器' : '采纳没套上，照别处的改动合');
      };
      const send = () => fetch(`${SERVICE}files/files/${id}/commit`, { method: 'POST', body: JSON.stringify(body) });
      // 不知道写没写成：和面板一样占一步撤销、放开，过一阵问模块（不经过会丢的那条线）。
      const lost = async () => {
        while (editor.composing) await later(200);
        asking = (async () => {
          const asked = await handler(new Request(`http://service/files/${id}/operations/${body.operation}`), { caller: { local: true }, signal: new AbortController().signal });
          return asked.ok ? asked.json() : null;
        })();
        const receipt = await asking;
        if (receipt) {
          lateOnes.add(toEditor(next));
          // 写成了而编辑器还没套进来：这一次去掉的字和别处去掉的一样，撤销自己的删除把旧样子带回来，它照样去掉。
          const kept = marksIn(next);
          for (const mark of marksIn(from)) if (!kept.includes(mark)) others.add(mark);
          for (const mark of kept) if (!marksIn(from).includes(mark)) lateMarks.add(mark);
        }
        const place = hold.keep();
        unsettled += 1;
        pending = null;
        note('采纳的回答丢了，先放开');
        await later(wait);
        if (!receipt) {
          voided += 1;
          note('采纳没写成，占的那一步作废');
          place?.drop();
          return void (unsettled -= 1);
        }
        for (let tries = 0; spoken < receipt.version && tries < 20; tries += 1) await later(500);
        while (editor.composing) await later(200);
        step = '采纳补上';
        place?.fill(next);
        unsettled -= 1;
        filled += 1;
        note('采纳查到写成了，补上撤销那一步');
      };
      (unsent ? lost() : send().then((answer) => (drop ? lost() : finish(answer)), () => (unsure ? lost() : note('采纳的回答没收到'))))
        .catch((error) => { broken ??= error; })
        .finally(() => {
          // 占过位置的已经放开了（`pending` 也可能是下一次的了）。
          if (pending === next) {
            hold.release();
            pending = null;
          }
        });
    },
    async agentRead() {
      const text = await module('agent', async () => {
        await agent.read({ file: NAME }, 's1');
        return buffer.snapshot(id);
      });
      reading = { text: text.documents[0].data.text, hash: text.documents[0].sha256 };
      note('助手读');
    },
    async agentEdit(rng) {
      // 照规则来：读过之后别人改了就重读再写。
      await module('agent', () => agent.read({ file: NAME }, 's1'));
      const text = await now();
      const list = text.split(/(?<=\n)/).filter((one) => one.trim() !== '' && text.split(one).length === 2);
      if (list.length === 0) return;
      const old = rng.pick(list);
      const { text: next } = revise(rng, old, 'a', 1);
      if (next === old) return;
      const answer = await module('agent', () => agent.write({ file: NAME, edits: [{ old, new: next }] }, 's1'));
      note(`助手把 ${JSON.stringify(old)} 换成 ${JSON.stringify(next)}：${answer.written ? '写了' : answer.message ?? '没写'}`);
    },
    async agentRewrite(rng) {
      if (!reading) return doIt.agentRead();
      const { text: next, say } = revise(rng, reading.text, 'a', 4);
      const { hash } = reading;
      reading = null;
      if (next === '') return;
      const answer = await module('agent', () => agent.write({ file: NAME, content: next, hash }, 's1').catch((error) => ({ message: error.message })));
      note(`助手整份重写（${say}）：${answer.written ? '写了' : answer.message ?? '没写'}`);
    },
    async external(rng) {
      const before = await readFile(file, 'utf8');
      const { text: next, say } = revise(rng, before, 'e', 3);
      if (next === before) return;
      const drops = marksIn(before).filter((one) => !marksIn(next).includes(one));
      for (const one of drops) cut.add(one);
      if (/(^|[^\r])\n/.test(next)) mixed = true; // 文件里没有换行可照着的时候，它写的就是 \n
      await writeFile(file, next);
      note(`外部改文件（${say}）`);
      if (rng.next() < 0.7) await doIt.notice();
    },
    async notice() {
      note('模块核对文件');
      await module('external', () => buffer.snapshot(id, { checkDisk: true }));
    },
    async flush() {
      note('模块写回文件');
      await module('external', () => buffer.flush(id));
    },
    async restore(rng) {
      const { version } = await buffer.snapshot(id);
      if (!version || version < 2 || restoring) return;
      const n = 1 + rng.int(version - 1);
      restoring = true;
      note(`恢复到版本 ${n}`);
      // 面板先等正文存完再恢复。
      binding.settled().then(() => fetch(`${SERVICE}files/files/${id}/history/restore`, { method: 'POST', body: JSON.stringify({ session: 's1', version: n }) })).then((answer) => answer.json()).catch(() => {}).finally(() => { restoring = false; });
    },
    comment(rng) {
      if (draft || sending) return;
      const text = editor.text();
      const candidates = linesOf(text).filter((one) => /§\d+ ./.test(one) && lineOf(text, one.match(LINE)[0]) === one);
      if (candidates.length === 0) return;
      const home = rng.pick(candidates);
      const label = home.match(LINE)[0];
      const start = text.indexOf(home);
      const body = home.indexOf(label) + label.length + 1;
      const [from, to] = span(rng, home.slice(body), 12);
      const quote = home.slice(body + from, body + to);
      if (quote.trim() === '') return;
      draft = tools.anchor(text, { from: start + body + from, to: start + body + to });
      homes.set(DRAFT, { line: label, quote, touched: home.split(quote).length !== 2 || spliced.has(label) });
      note(`在 ${label} 上选中「${quote}」写批注`);
      hold();
    },
    send() {
      if (!draft || sending) return;
      sending = true;
      note('发出批注');
      postRemark({ anchor: draft, label: '批注', text: '看看这里' }, { settled: () => binding.settled(), draft: () => 'open', subscribe: () => () => {}, anchorOf: (slot) => tracker.anchorOf(slot, editor.text()), create: remarks.create })
        .then((thread) => {
          homes.set(thread.id, homes.get(DRAFT));
          if (!threads.some((one) => one.id === thread.id)) threads = [...threads, thread];
          homes.delete(DRAFT);
          draft = null;
        }, (error) => note(`批注没存上，草稿还在：${error.message}`))
        .finally(() => {
          sending = false;
          hold();
        });
    },
    async net(rng) {
      for (let n = 1 + rng.int(3); n > 0 && wires.length > 0; n -= 1) {
        const [wire] = wires.splice(rng.int(wires.length), 1);
        const roll = rng.next();
        const outcome = roll < 0.12 ? 'lost' : roll < 0.24 ? 'mute' : 'ok';
        note(`网络放行：${wire.say}${outcome === 'ok' ? '' : outcome === 'lost' ? '（丢了）' : '（回答会丢）'}`);
        await wire.go(outcome);
        await tick();
      }
    },
    async events(rng) {
      if (!online) return;
      for (let n = 1 + rng.int(4); n > 0 && inbox.length > 0; n -= 1) {
        note(`收到事件：${inbox[0].type} ${inbox[0].seq ?? ''}`);
        await deliver();
      }
    },
    async wait(rng) {
      const ms = rng.pick([100, 400, 900, 900, 2000, 6000]);
      note(`过 ${ms} 毫秒`);
      await clock.run(clock.now() + ms, tick);
    },
    offline() {
      if (!online) return;
      note('断线');
      online = false;
      listening += 1;
      unlisten();
      inbox.length = 0;
      take({ type: 'connection', connected: false });
    },
    async online() {
      if (online) return;
      note('连上');
      await reconnect();
    },
    async restart() {
      note('模块重启');
      await module('external', () => buffer.close().catch(() => {})); // 写不回的记在版本记录里，载入时补写
      await module('external', boot);
      reading = null;
      if (online) await reconnect();
    },
  };
  let composed = null;
  const endComposing = () => {
    if (!editor.composing) return;
    const word = mark('p');
    note(`组字上屏 ${word}`);
    editor.type(composed[0], composed[1], word, 'input.type.compose');
    editor.composing = false;
    binding.composed();
  };
  const choose = (which, side) => {
    const one = binding.conflicts().find((item) => item.id === which);
    if (!one) return;
    const before = editor.text();
    for (const mark of [...marksIn(one.mine), ...marksIn(one.theirs)]) twice.add(mark);
    for (const part of one.parts) if (before.slice(part.from, part.to).trim() === '' || part.from < one.from || part.to > one.to) fail('冲突块上没有东西可选', { one, before });
    // 选了哪份，那份现在的字一个不少，另一份的不留。
    const wanted = side === 'both' ? null : before.slice(0, one.from) + (one[side] === '' ? '' : one[side].replace(/\n$/, '') + (before[one.to - 1] === '\n' ? '\n' : '')) + before.slice(one.to);
    note(`冲突 ${JSON.stringify(before.slice(one.from, one.to))} 留 ${side}`);
    if (!binding.resolve(which, side)) fail('冲突选了没反应', { one });
    if (binding.conflicts().some((item) => item.id === which)) fail('冲突选过了还在', { one });
    if (wanted !== null && editor.text() !== wanted) fail('选了一份，剩下的不是那一份', { side, one, before, after: editor.text() });
    if (side === 'both' && editor.text() !== before) fail('都留不该动文字', { before, after: editor.text() });
  };
  // 冲突的头、尾、中间都在行的边上；人自己把那里的换行删了、接上字了，就不再要求。
  const level = new Map();
  const watched = () => {
    if (editor.composing) return; // 标记等上屏再跟
    const text = editor.text();
    const edge = (at) => at === 0 || at === text.length || text[at - 1] === '\n' || text[at] === '\n';
    for (const one of conflicts) {
      const now = one.parts.every((part) => edge(part.from) && edge(part.to));
      if (!now && level.get(one.id) && !typing) fail('别处一改，冲突的标记停在了一行中间', { one, text });
      level.set(one.id, now);
    }
    typing = false;
  };

  /* ---- 静下来、核对 ---- */
  const quiet = async () => {
    endComposing();
    if (!online) await reconnect();
    let calm = 0;
    for (let round = 0; calm < 3; round += 1) {
      if (round > 80) fail('静不下来', { status, wires: wires.map((one) => one.say), text: editor.text() });
      const before = `${editor.text()}|${known}|${JSON.stringify(threads.map((one) => one.anchor))}`;
      const busy = wires.length + inbox.length;
      await asking?.catch(() => {});
      while (wires.length > 0) {
        await wires.shift().go('ok');
        await tick();
      }
      while (inbox.length > 0) await deliver();
      remarks.list().catch(() => {}); // 没列成的过一会儿会自己再列，那个钟是真的，这里不等
      await clock.run(clock.now() + 3000, tick);
      await module('external', () => buffer.snapshot(id, { checkDisk: true }));
      await module('external', () => buffer.flush(id));
      sound();
      watched();
      const same = before === `${editor.text()}|${known}|${JSON.stringify(threads.map((one) => one.anchor))}`;
      calm = same && busy === 0 && wires.length + inbox.length === 0 && status === 'saved' && !sending && !restoring && pending === null ? calm + 1 : 0;
    }
  };
  const agree = async (when) => {
    if (pending !== null) fail('采纳一直没有下文', { when });
    const [mine, inside, disk] = [editor.text(), await now(), await readFile(file, 'utf8')];
    if (inside !== disk || toEditor(inside) !== mine) fail('三处的字不一样', { when, editor: mine, module: inside, file: disk });
    if (/只留这份|都留|<<<<<<<|=======|>>>>>>>/.test(disk)) fail('标记写进了文件', { when, disk });
    if (first.includes('\r\n') && /[^\r]\n/.test(disk) && !/[^\r]\n/.test(first) && !mixed) fail('换行符变了', { when, disk });
    const left = countIn(mine);
    for (const mark of born) if (!left.has(mark) && !gone.has(mark) && others.has(mark)) excused.gone.add(mark);
    for (const mark of born) if (!left.has(mark) && !gone.has(mark) && !others.has(mark)) fail('字没有交代地消失了', { when, mark, text: mine });
    for (const [mark, count] of left) if (count > 1 && !twice.has(mark)) fail('同样的字多出一份', { when, mark, text: mine });
  };
  const anchors = async (when) => {
    const text = editor.text();
    const { threads: stored } = await comments.list(id);
    for (const thread of stored) {
      const anchor = thread.location.text;
      const live = tracker.at(thread.id);
      const found = tools.locate(text, JSON.stringify(anchor));
      const quote = live && text.slice(live.from, live.to);
      const home = homes.get(thread.id);
      if (home && !home.touched) excused.left += 1;
      if (home && !home.touched && live === null && (home.swept || home.doubtful)) excused.lost.add(thread.id);
      if (home && !home.touched && !(live === null && (home.swept || home.doubtful))) {
        const [from] = live ? [text.lastIndexOf('\n', live.from - 1) + 1] : [];
        const row = live && text.slice(from, (text.indexOf('\n', live.to) + 1 || text.length + 1) - 1);
        const sentence = SENTENCES.find((one) => one.includes(home.quote));
        const twin = quote === home.quote && !row.includes(home.line) && (home.shuffled || (home.swept && sentence && row.replace(MARK, '').includes(sentence)));
        if (twin) twinned += 1;
        else if (live && anchor.at?.soft && (quote !== home.quote || !row.includes(home.line))) guessed += 1;
        else if (quote !== home.quote || !row.includes(home.line)) fail('没碰过的引文，批注不在原处了', { when, home, quote, row, anchor, text });
      }
      // 模块是推的、两处的字和前后文又都一样：两边各说一处不算。
      const either = live && found && anchor.at?.soft && tools.near(text, JSON.stringify(anchor), live.from)?.from === live.from;
      if (either && live.from !== found.from) guessed += 1;
      else if (JSON.stringify(live) !== JSON.stringify(found && { from: found.from, to: found.to })) fail('批注指着哪里，编辑器和模块说得不一样', { when, live, quote, found, stored: found && text.slice(found.from, found.to), anchor, touched: home?.touched, text });
    }
  };

  try {
    for (const op of ops) {
      step = op.kind;
      const rng = random(op.seed);
      await doIt[op.kind](rng);
      await tick();
      sound();
      watched();
    }
    note('—— 静下来 ——');
    step = '收尾';
    await quiet();
    await agree('静下来');
    await anchors('静下来');
    const rng = random(ops.length);
    for (let n = 0; conflicts.length > 0; n += 1) {
      if (n > 30) fail('冲突选不完', { conflicts, text: editor.text() });
      choose(conflicts[0].id, rng.pick(['mine', 'theirs', 'both']));
      await quiet();
    }
    await agree('选完冲突');
    await anchors('选完冲突');
    note('—— 全撤掉 ——');
    // 还有能重做的，先重做到头：那一摞在别处改过之后也得对得上。
    step = '重做';
    while (editor.steps().redo) pressed('redo');
    step = '撤销';
    const text = editor.text();
    let undone = 0;
    while (editor.steps().undo) {
      pressed('undo');
      if ((undone += 1) > 500) fail('撤不完');
    }
    if (undone > 0) {
      step = '重做';
      for (let n = 0; n < undone; n += 1) pressed('redo');
      if (editor.text() !== text) fail('全撤掉再全重做，和原来不一样', { before: text, after: editor.text() });
      step = '撤销';
      while (editor.steps().undo) pressed('undo');
    }
    note(`撤了 ${undone} 步`);
    step = '收尾';
    await quiet();
    await agree('全撤掉');
    await anchors('全撤掉');
    return { adopted, landed, filled, voided, marks: born.size, conflicts: twice.size, threads: threads.length, twinned, guessed, untouched: excused.left, lost: excused.lost.size, removed: excused.gone.size, guarded: checked, presses, text: editor.text() };
  } catch (error) {
    const first = broken ?? error;
    first.trace = trace;
    throw first;
  } finally {
    globalThis.fetch = realFetch;
    raw.close();
    unlisten();
    unwatch();
    binding?.detach();
    await buffer.close().catch(() => {});
    // 一次跑很多轮，用完就删，不攒到最后。
    await Promise.all([env.workspace, env.state].map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})));
  }
}

/** 删掉用不着的操作，还在同一条上出错就留着这个更短的。`tries`：最多重跑几次。 */
export async function shrink(plan, failure, tries = 200) {
  let best = plan;
  let last = failure;
  for (let size = Math.ceil(best.ops.length / 2); size >= 1 && tries > 0;) {
    let cut = false;
    for (let at = 0; at < best.ops.length && tries > 0;) {
      const ops = [...best.ops.slice(0, at), ...best.ops.slice(at + size)];
      tries -= 1;
      const error = await play({ ...best, ops }).then(() => null, (one) => one);
      if (error?.rule !== undefined && error.rule === failure.rule) [best, last, cut] = [{ ...best, ops }, error, true];
      else at += size;
    }
    if (size > 1) size = Math.ceil(size / 2);
    else if (!cut) break;
  }
  return { plan: best, failure: last };
}

/** 跑一个种子；出错时缩短、把经过写进错误里。`options` 交给 {@link plan}。 */
export async function check(seed, length, options) {
  const whole = plan(seed, length, options);
  try {
    return await play(whole);
  } catch (failure) {
    const { plan: short, failure: last } = failure.rule === undefined ? { plan: whole, failure } : await shrink(whole, failure);
    assert.fail(`种子 ${seed}：${last.message}\n开头：${JSON.stringify(short.text)}\n经过（${short.ops.length} 步）：\n  ${(last.trace ?? []).join('\n  ')}\n${failure.rule === undefined ? failure.stack : ''}`);
  }
}
