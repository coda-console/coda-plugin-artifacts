// 两个页面开着同一份文件，随机：一个（写的人）马上收到事件，另一个有时晚到、有时先拿到批注后拿到字、有时几版并成一次。
// 都跟上以后，两边指着的和模块说的一样。一模一样的几段贴来贴去最多：只看前后两份字，分不清新来的是哪一份。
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
import { hunksOf } from '../plugin/lib/text/spans.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { textTools } from '../plugin/view/host/capabilities/words.mjs';
import { createTracker } from '../vendor/open-artifacts/packages/markdown-editor/src/tracker.ts';
import { editorSource } from './support/editor.mjs';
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
const { saidRange } = await load('whiteboard-editor/src/collab/said');

const [from, to] = (process.env.PAGES_SEEDS ?? '1-40').split('-').map(Number);
const AGAIN = process.env.PAGES_SEEDS ? [] : [344, 416, 548]; // 从前红过的
const SAID = ['发布前先备份。', '再看一遍说明，有疑问就提。', '遇到问题找值班的人。', '待定', '备份大约要十分钟，请提前确认版本、告警和回滚流程。'];
const place = (at) => at && { from: at.from, to: at.to };
const END = '完'; // 便签末尾的换行不画出来，最后垫一个字，位置就和写的一样
const note = (text, id = 'n1') => ({ id, type: 'note', x: 0, y: 0, w: 260, h: 220, color: 'yellow', text: `${text}${END}` });

/** 一种格式：文件怎么起头、怎么写一版、对一段字的批注怎么记、页面怎么跟、模块说在哪。 */
const KINDS = {
  文档: {
    row: (words) => `${words}\n`,
    file: (seed) => `${seed}.md`,
    write: (text) => ({ op: 'set', path: TEXT_PATH, data: { text } }),
    location: (text, range) => ({ text: JSON.parse(textTools.anchor(text, range)) }),
    page(threads, first) {
      const tracker = createTracker(textTools);
      let text = first;
      const hold = (all) => tracker.hold(all.map(({ id, location }) => ({ id, anchor: JSON.stringify(location.text) })), text);
      hold(threads);
      return {
        hold,
        become(next, typed) {
          const before = text;
          text = next;
          tracker.moved(typed ?? textTools.hunks(before, next), typed !== undefined, () => next, () => before);
        },
        at: ({ id }) => tracker.at(id),
      };
    },
    told: (text, { text: anchor }) => place(textTools.locate(text, JSON.stringify(anchor))),
  },
  白板: {
    row: (words) => `${words}\n`,
    file: (seed) => `${seed}.board.json`,
    write: (text, first) => (first ? { op: 'set', path: 'elements/n1', data: note(text) } : { op: 'update', path: 'elements/n1', patch: { text: note(text).text } }),
    location: (text, range) => ({ ids: ['n1'], part: 'text', text: JSON.parse(textTools.anchor(note(text).text, range)) }),
    page(threads, first, name) {
      let all = threads;
      let text = first;
      // 画面每变一次都重新问一遍。
      const draw = () => new Map(all.map(({ id, location }) => [id, place(saidRange(note(text, name), 'text', JSON.stringify(location.text), textTools))]));
      let drawn = draw();
      return {
        hold(next) { all = next; drawn = draw(); },
        become(next) { text = next; drawn = draw(); },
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
    page(threads, first) {
      let all = threads;
      let text = first;
      const moved = new Map();
      const nowOf = (anchor) => moved.get(anchor) ?? anchor;
      const key = ({ location }) => JSON.stringify(location);
      return {
        hold(next) {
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
  const threads = async () => (await comments.list(id)).threads;
  const first = await threads();
  const pages = ['甲', '乙'].map((who) => ({ who, stale: false, behind: false, ...how.page(first, text, `${name}${who}`) }));
  const stop = await buffer.connect(id, {}, { send: (event) => event.type === 'comments' && pages.forEach((page) => (page.stale = true)), end() {} });
  const past = [];
  const same = async () => {
    for (const thread of await threads()) {
      const want = how.told(text, thread.location);
      for (const page of pages) assert.deepEqual(page.at(thread), want, `${kind} 种子 ${seed}，${page.who}：「${thread.location.text.quote}」${JSON.stringify(thread.location.text)}\n${JSON.stringify(text)}\n${story.join('\n')}`);
    }
  };
  const settle = async (page) => {
    const list = async () => {
      if (page.stale) page.hold(await threads());
      page.stale = false;
    };
    if (next() < 0.3) await list(); // 批注比字先到
    if (page.behind) page.become(text);
    page.behind = false;
    await list();
  };
  try {
    for (let step = 0; step < 14; step += 1) {
      const undo = past.length > 0 && next() < 0.25;
      const cuts = undo ? past.pop() : edit(rng, text, how.row);
      let after = '';
      let at = 0;
      const back = [];
      for (const [start, end, words] of cuts) {
        after += text.slice(at, start);
        back.push([after.length, after.length + words.length, text.slice(start, end)]);
        after += words;
        at = end;
      }
      after += text.slice(at);
      if (after === text || !after.trim()) continue;
      if (!undo) past.push(back);
      const person = next() < 0.8;
      if (!person) past.length = 0;
      story.push(`${undo ? '撤销' : person ? '人' : '助手'} ${JSON.stringify(cuts)}`);
      const s = cuts.map(([start, end, words]) => [start, end, words.length]);
      const before = text;
      text = after;
      await buffer.write(id, [{ ...how.write(after), ...(person ? { s } : {}) }], { actor: person ? 'person' : 'agent', session: 's1' });
      await threads(); // 批注跟完这一版
      pages[0].become(after, person ? hunksOf(s) : undefined);
      await settle(pages[0]);
      pages[1].behind = true;
      if (next() < 0.7 || step === 13) await settle(pages[1]);
      else {
        story.push('　乙还没收到');
        if (next() < 0.3) pages[1].stale = true; // 断过线，连上以后批注也重取
        continue;
      }
      assert.notEqual(before, text);
      await same();
    }
    await settle(pages[1]);
    await same();
  } finally {
    stop();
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
