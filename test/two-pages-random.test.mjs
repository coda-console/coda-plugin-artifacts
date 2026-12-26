// 两个页面开着同一份文件，随机：甲改一下存一下，马上收到事件；乙有时晚到、有时先拿到批注后拿到字、有时几版并成一次，自己也打字、撤销、隔一阵才存。
// 都跟上、都存下以后，两边指着的和模块说的一样。一模一样的几段贴来贴去最多：只看前后两份字，分不清新来的是哪一份。
// 模块是真的（缓冲层、批注），页面这边跑真的那几个函数：文档 tracker.ts、白板 said.ts、网页 page-comments.mjs。
import assert from 'node:assert/strict';
import { copyFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { anchorFrom, findAnchor } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { createTrail, hunksOf } from '../plugin/lib/text/spans.mjs';
import { createSync } from '../plugin/lib/text/sync.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { textTools } from '../plugin/view/host/capabilities/words.mjs';
import { editorSource } from './support/editor.mjs';
import { createTracker, headlessEditor } from './support/headless-markdown.mjs';
import { setup } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const load = editorSource({
  'editor-kit/src/index': 'export const MAYBE = ""; export const saidNote = () => null;',
  'whiteboard-editor/src/services/session': 'export const maybeSession = () => null;',
  'whiteboard-editor/src/state/looking-back': 'export const useLookingBack = {};',
  'whiteboard-editor/src/state/preferences': 'export const usePreferences = {};',
  'whiteboard-editor/src/state/shown-board': 'export const useShownBoard = () => [];',
  'whiteboard-editor/src/collab/proposal-panel': 'export const useProposals = {};',
});
const { placeAgain, saidRange } = await load('whiteboard-editor/src/collab/said');

const [from, to] = (process.env.PAGES_SEEDS ?? '1-40').split('-').map(Number);
const AGAIN = process.env.PAGES_SEEDS ? [] : [562]; // 从前红过的
const SAID = ['发布前先备份。', '再看一遍说明，有疑问就提。', '遇到问题找值班的人。', '待定', '备份大约要十分钟，请提前确认版本、告警和回滚流程。'];
let pages = 0;
const place = (at) => at && { from: at.from, to: at.to };
const END = '完'; // 便签末尾的换行不画出来，最后垫一个字，位置就和写的一样
const note = (text, id = 'n1') => ({ id, type: 'note', x: 0, y: 0, w: 260, h: 220, color: 'yellow', text: `${text}${END}` });

/** 文档那一页，跑真的编辑器和同步核心。`write(text, s)`：存一版，回答第几版；`now()`：模块现在的 { text, version }。 */
function documentPage(threads, first, { write, now }) {
  const tracker = createTracker(textTools);
  const trail = createTrail();
  let [all, placed, seq, clock, timers] = [threads.threads, threads.followed, 1, 0, []];
  let writing = null;
  const editor = headlessEditor(first, {
    now: () => (clock += 1000), // 一步是一步，不并
    tools: textTools,
    onChange({ hunks, mine, edited, spans, before, after }) {
      tracker.moved(hunks, mine, () => after, () => before);
      if (!edited) return;
      trail.typed(spans, () => before);
      sync.edited();
    },
  });
  const same = () => sync.caughtUp() && sync.base().version === placed; // remarks.ts 的 inStep
  const hold = () => tracker.hold(all.map(({ id, location }) => ({ id, anchor: JSON.stringify(location.text) })), editor.text(), same());
  const state = ({ text, version }) => ({ text, version, hash: text, seq, epoch: 'e', actor: 'person' });
  const sync = createSync({
    editor: editor.port, initial: state(now()), origin: '乙', onChange: () => queueMicrotask(() => sync.caughtUp() && hold()),
    clock: { now: () => clock, setTimeout: (run) => timers.push(run), clearTimeout: (n) => (timers[n - 1] = null) },
    transport: {
      async write({ text, ifMatch, writeId }) {
        if (ifMatch !== now().text) throw Object.assign(new Error('底稿旧了'), { code: 'conflict' });
        const version = await (writing = write(text, trail.take(writeId, ifMatch, text)));
        seq += 1;
        return state({ text, version });
      },
      snapshot: async () => ({ ...state(now()), seq: (seq += 1) }),
    },
  });
  hold();
  return {
    same,
    hold({ threads: next, followed }) {
      [all, placed] = [next, followed];
      hold();
    },
    become() {
      seq += 1;
      sync.remote({ ...state(now()), origin: '甲' });
      if (sync.caughtUp()) hold();
    },
    text: editor.text,
    type: (cuts) => editor.edit(cuts.map(([start, end, insert]) => ({ from: start, to: end, insert }))),
    undo: editor.undo,
    unsaved: () => !sync.caughtUp(),
    async save() {
      for (let n = 0; n < 50 && !sync.caughtUp(); n += 1) {
        sync.flush();
        await writing;
        await new Promise(setImmediate);
      }
      assert.ok(sync.caughtUp(), '没存下');
      await new Promise(setImmediate);
    },
    at: ({ id }) => tracker.at(id),
    close: () => sync.dispose(),
  };
}

/** 一种格式：文件怎么起头、怎么写一版、对一段字的批注怎么记、页面怎么跟、模块说在哪。 */
const KINDS = {
  文档: {
    row: (words) => `${words}\n`,
    file: (seed) => `${seed}.md`,
    write: (text) => ({ op: 'set', path: TEXT_PATH, data: { text } }),
    location: (text, range) => ({ text: JSON.parse(textTools.anchor(text, range)) }),
    page: documentPage,
    told: (text, { text: anchor }) => place(textTools.locate(text, JSON.stringify(anchor))),
  },
  白板: {
    row: (words) => `${words}\n`,
    file: (seed) => `${seed}.board.json`,
    write: (text, first) => (first ? { op: 'set', path: 'elements/n1', data: note(text) } : { op: 'update', path: 'elements/n1', patch: { text: note(text).text } }),
    location: (text, range) => ({ ids: ['n1'], part: 'text', text: JSON.parse(textTools.anchor(note(text).text, range)) }),
    // 一张便签的字整个是一份：没存的盖着别处的，存下就是它。
    page(list, first, { write, now }) {
      const element = `n${(pages += 1)}`;
      let [{ threads: all, followed: placed }, text, stored, version, told] = [list, first, first, now().version, null];
      const undo = [];
      const trail = createTrail();
      let writes = 0;
      const same = () => text === stored && version === placed;
      // 画面每变一次都重新问一遍（said.ts 的 startSaid）。
      const draw = () => {
        if (told !== all && same()) [told] = [all, placeAgain()];
        return new Map(all.map(({ id, location }) => [id, place(saidRange(note(text, element), 'text', JSON.stringify(location.text), textTools))]));
      };
      let drawn = draw();
      const put = (next) => { text = next; drawn = draw(); };
      return {
        same,
        hold({ threads: next, followed }) {
          [all, placed] = [next, followed];
          drawn = draw();
        },
        become(next) {
          const mine = text !== stored;
          ({ version } = now());
          stored = next;
          put(mine ? text : next);
          if (!mine) undo.length = 0;
        },
        text: () => text,
        type(cuts) {
          const before = text;
          undo.push(text);
          trail.typed(cuts.map(([start, end, words]) => [start, end, words.length]), () => before);
          put(cut(text, cuts));
        },
        undo: () => undo.length > 0 && put(undo.pop()),
        unsaved: () => text !== stored,
        async save() {
          undo.length = 0;
          if (text !== stored) version = await write(text, trail.take((writes += 1), stored, text));
          stored = text;
          drawn = draw();
        },
        at: ({ id }) => drawn.get(id),
      };
    },
    told: (text, { text: anchor }) => place(textTools.locate(note(text).text, JSON.stringify(anchor))),
  },
  网页: {
    row: (words) => `<li>${words}</li>\n`,
    file: (seed) => `${seed}.html`,
    write: (text) => ({ op: 'set', path: TEXT_PATH, data: { text } }),
    location(text, { from: start, to: end }) {
      const one = pageOf(text).elements.filter((each) => each.tagEnd <= start && each.endTag?.start >= end).at(-1);
      return anchorFrom(text, { n: one.n, tag: one.tag, wide: 390, size: [390, 844], spot: [0.5, 0.5] }, { start, end });
    },
    page({ threads }, first) {
      let all = threads;
      let text = first;
      const moved = new Map();
      const nowOf = (anchor) => moved.get(anchor) ?? anchor;
      const key = ({ location }) => JSON.stringify(location);
      return {
        same: () => true,
        hold({ threads: next }) {
          all = next;
          for (const anchor of [...moved.keys()]) if (!all.some((one) => key(one) === anchor)) moved.delete(anchor);
        },
        become(next) {
          for (const anchor of all.map(key)) moved.set(anchor, pageTools.kept(nowOf(anchor), text, next, anchor));
          text = next;
        },
        at: (thread) => KINDS.网页.told(text, JSON.parse(nowOf(key(all.find((one) => one.id === thread.id))))),
      };
    },
    told(text, location) {
      const { part } = findAnchor(text, location);
      return part && !location.text.lost ? { from: part.start, to: part.end } : null;
    },
  },
};

const cut = (text, cuts) => cuts.toReversed().reduce((now, [start, end, words]) => now.slice(0, start) + words + now.slice(end), text);
/** 写的人这一下换了哪几处：[[从, 到, 换上的字]]，坐标是现在这份字的。 */
function edit({ int, pick, next }, text, row) {
  const starts = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)].filter((at) => at < text.length || at === 0);
  const end = (at) => text.indexOf('\n', at) + 1 || text.length;
  const [at, to] = [pick(starts), pick([...starts, text.length])];
  const block = text.slice(at, end(end(at)) > end(at) && next() < 0.3 ? end(end(at)) : end(at));
  const what = next();
  if (what < 0.4) return [[to, to, block]]; // 复制一段贴过去
  if (what < 0.55 && starts.length > 2) return [[at, end(at), '']];
  if (what < 0.65 && starts.length > 2 && (to < at || to >= end(at))) return [[at, end(at), ''], [to, to, text.slice(at, end(at))]].sort((a, b) => a[0] - b[0]); // 挪走
  if (what < 0.8) return [[to, to, row(pick(SAID))]];
  const words = [...text.matchAll(/[\p{Script=Han}]+/gu)];
  if (words.length === 0) return [[to, to, row(pick(SAID))]];
  const { 0: word, index } = pick(words);
  const inside = index + int(word.length + 1);
  return next() < 0.5 ? [[inside, inside, pick(['请', '务必', '一'])]] : [[index, index + Math.min(2, word.length), pick(['改', '发布', ''])]];
}

async function round(env, kind, seed) {
  const { buffer, comments, workspace } = env;
  const how = KINDS[kind];
  const rng = random(seed);
  const { int, pick, next } = rng;
  const story = [];
  const name = `n${seed}`;
  let text = Array.from({ length: 2 + int(4) }, () => how.row(pick(SAID))).join('');
  const file = how.file(`${kind === '白板' ? 'b' : 'p'}${seed}`);
  if (kind === '白板') await copyFile(join(workspace, 'board.board.json'), join(workspace, file));
  else await writeFile(join(workspace, file), text);
  const { id } = await buffer.open({ session: 's1', path: file });
  if (kind === '白板') await buffer.write(id, [how.write(text, true)], { actor: 'person', session: 's1' });
  for (let n = 0; n < 3; n += 1) {
    const { 0: words, index } = pick([...text.matchAll(/[^<>\n]+(?=<\/li>|\n)/g)]);
    const start = index + (next() < 0.4 ? int(words.length - 1) : 0);
    const range = { from: start, to: next() < 0.5 ? index + words.length : Math.min(index + words.length, start + 2) };
    await comments.create(id, { anchor: kind === '白板' ? '#wb-n1' : '', label: '批注', location: how.location(text, range), text: '请核对' });
  }
  const list = () => comments.list(id);
  let version = await buffer.version(id);
  const first = await list();
  const past = [];
  /** 存一版。`page`：谁存的；别的页面晚点收到。 */
  const save = async (after, s, actor = 'person', page = null) => {
    text = after;
    ({ version } = await buffer.write(id, [{ ...how.write(after), ...(s ? { s } : {}) }], { actor, session: 's1' }));
    await list(); // 批注跟完这一版
    for (const one of pages) one.behind ||= one !== page;
    return version;
  };
  const pages = ['甲', '乙'].map((who) => {
    const page = { who, stale: false, behind: false };
    return Object.assign(page, how.page(first, text, { now: () => ({ text, version }), write: (after, s) => save(after, s, 'person', page) }));
  });
  const stop = await buffer.connect(id, {}, { send: (event) => event.type === 'comments' && pages.forEach((page) => (page.stale = true)), end() {} });
  const same = async () => {
    for (const thread of (await list()).threads) {
      const want = how.told(text, thread.location);
      for (const page of pages) if (!page.owed) assert.deepEqual(page.at(thread), want, `${kind} 种子 ${seed}，${page.who}：「${thread.location.text.quote}」${JSON.stringify(thread.location.text)}\n${JSON.stringify(text)}\n${story.join('\n')}`);
    }
  };
  const settle = async (page) => {
    // 清单到的时候这里正好有没存的字：存下以后模块又没再说的，等下次重取才照它的（记下没修的）。
    const pull = async () => {
      if (page.stale) page.hold(await list());
      if (page.stale) page.owed = !page.same();
      page.stale = false;
    };
    if (next() < 0.3) await pull(); // 批注比字先到
    if (page.behind) page.become(text);
    page.behind = false;
    await pull();
    if (page.same()) page.owed = false;
  };
  /** 乙存下，两边都跟上。 */
  const saved = async (page) => {
    if (!page.save) return;
    const before = text;
    await page.save();
    if (text !== before) past.length = 0; // 甲的撤销对不上了
    story.push(`　乙存了 ${JSON.stringify(text)}`);
    await settle(page);
    await settle(pages[0]);
  };
  try {
    for (let step = 0; step < 14; step += 1) {
      const undo = past.length > 0 && next() < 0.25;
      const cuts = undo ? past.pop() : edit(rng, text, how.row);
      const back = [];
      let more = 0;
      for (const [start, end, words] of cuts) {
        back.push([start + more, start + more + words.length, text.slice(start, end)]);
        more += words.length - (end - start);
      }
      const after = cut(text, cuts);
      if (after === text || !after.trim()) continue;
      if (!undo) past.push(back);
      const person = next() < 0.8;
      if (!person) past.length = 0;
      story.push(`${undo ? '撤销' : person ? '人' : '助手'} ${JSON.stringify(cuts)}`);
      const s = cuts.map(([start, end, words]) => [start, end, words.length]);
      const [one, two] = pages;
      if (person && one.type) {
        one.type(cuts);
        await one.save();
      } else await save(after, person ? s : undefined, person ? 'person' : 'agent');
      assert.equal(text, after);
      await settle(one);
      if (two.type && next() < 0.5) {
        if (next() < 0.4) {
          two.undo();
          story.push('　乙撤销');
        } else {
          const cuts = edit(rng, two.text(), how.row);
          if (cut(two.text(), cuts).trim()) two.type(cuts);
          story.push(`　乙打字，没存 ${JSON.stringify(cuts)}`);
        }
      }
      if (next() < 0.7) await settle(two);
      else story.push('　乙还没收到');
      if (next() < 0.3) two.stale = true; // 断过线，连上以后批注也重取
      if (two.unsaved?.() && next() < 0.5) await saved(two);
      if (!two.behind && !two.unsaved?.()) {
        await settle(two);
        await same();
      }
    }
    await saved(pages[1]);
    for (const page of pages) page.stale = true; // 重取过一定一样
    for (const page of pages) await settle(page);
    await same();
  } finally {
    stop();
    for (const page of pages) page.close?.();
  }
}

for (const kind of Object.keys(KINDS)) {
  test(`${kind}：两个页面指着的和模块说的一样，${from}–${to}`, async () => {
    const { state, workspace, mock: { host } } = await setup();
    const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
    const env = { buffer, comments: createComments({ host, state, buffer }), workspace };
    const failed = [];
    try {
      for (const seed of [...Array.from({ length: to - from + 1 }, (_, n) => from + n), ...AGAIN]) await round(env, kind, seed).catch((error) => failed.push(error));
      if (failed.length > 0) assert.fail(`${failed.length} 组不一样，头一组：${failed[0].stack}`);
    } finally {
      await buffer.close();
    }
  });
}
