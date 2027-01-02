// 当场叫会话的信（files/<编号>/letters/<信的编号>.json，一封一个文件）：叫之前先写好，写成了才叫（docs/module-api.md 第 10 节「当场开始」）。
//
// { v: 2, letter, call（调用编号）, asker（先给谁）, to（给的是谁）, from（谁交的）, at（照哪一刻的批注拼的）, words（聊天里那条的字）, moved?（不再拿来叫）,
//   threads: [{ thread, round, said（那时人说的几句的指纹）, status, reply（那时的 agent 状态、助手最后一句）, entries（待交队列里选中的项）, note（附注） }] }
//
// - 写下以后字和编号不再动：叫了一直没答、模块重启过，都拿它原样再叫，等到的是同一次的真答案。改了一个字平台就不认。
// - `moved: true`：这封只留着认「它来过」，不再原样叫。两种：改交了别的会话，给先前那个留的底；平台答过话、可还是说不准的（它对一个编号只存一个结果，再问也是这一句）。
// - `v: 1` 是 0.3.3 和以前写下的，那时叫会话走的是另一个操作，编号拿来再叫会被拒：同样只用来认。
// - 收没收到不写在这里，看账，一条一条地看（pending）。所以「叫了、没落账就断了」和「没回音」是一种情形。
// - 不放进 comments.json：那份每动一下都整个重写。读不出的当没有：少的只是附注，或者再交时算新的一次。
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileDir, isAbsent, sha256, writeAtomic } from './files.mjs';
import { STATES, saidAt } from './items.mjs';
import { writeIn } from './turns.mjs';

export const LETTERS_DIR = 'letters';
const NAME = /^(l-[0-9a-f]{12})\.json$/;

/** 调用编号：平台只认 UUID 的样子。照信的编号和收件会话算，改投另一个会话是另一次叫。 */
export function callId(letter, session) {
  const hex = sha256(`${letter} ${session}`);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ---- 收没收到，一条一条地算（docs/module-api.md「当场开始」的三条）：纯函数，`threads`、`rounds` 是账上的 ----

/** 人在这一条里说的几句。 */
export const byPerson = (thread) => thread.messages.filter((one) => one.author.kind === 'person');
/** 人在这一条里说的几句的指纹。 */
export const saidPrint = (thread) => sha256(JSON.stringify(byPerson(thread).map((one) => [one.id, one.text])));
/** 信里这一条（`one`）的话到现在变没变：指纹一样，而且没有一句是信拼好（`at`）以后说的、改的——改了又改回原样也算变了。 */
export const unchanged = (thread, one, at) => thread !== undefined && saidPrint(thread) === one.said && byPerson(thread).every((said) => saidAt(said) <= at);

/** 这封信里还说不准收没收的几条：批注还在，那一轮没撤回，账上那一轮没有给同一个会话、不早于这封的信。 */
export function pending(card, { threads, rounds = {} }) {
  return card.threads.filter(({ thread, round }) => {
    const stored = rounds[thread]?.find((one) => one.round === round);
    return threads.some((one) => one.id === thread) && stored?.end?.state !== STATES.withdrawn && !stored?.letters.some((one) => one.to === card.to && one.at >= card.at);
  });
}

/** 这一条最后一次是不是交给了 `to` 以外的会话、还说不准。`calls`：叫过的几次，按先后 [{ card, to }]，同一封再叫也算一次。 */
export const elsewhere = (calls, id, to, book) => {
  const last = calls.findLast(({ card }) => card.threads.some((one) => one.thread === id));
  return last !== undefined && last.to !== to && pending({ ...last.card, to: last.to }, book).some(({ thread }) => thread === id);
};

/** 这封信能不能解释这个会话说得出的条目编号。信是否还有待补的条目，与证据无关。 */
export const explainsReceipt = (card, session, items) => card.to === session && items.some(({ thread, round }) =>
  card.threads.some((one) => one.thread === thread && (round === null || one.round === round)));

/** `cards`（按先后）里至少到了一封，不知道是哪封：不管是哪封都到了的几条，也就是每一封里都有的；话到最早那封为止。 */
export const certain = ([first, ...rest]) => first.threads.filter((one) => rest.every((card) => card.threads.some(({ thread, round }) => thread === one.thread && round === one.round)));

/** 这一条不用再叫了：最近一轮（`record`，带事实的）还是已交出、助手没回过话，`sessions` 里的会话收过一封当场叫的、不早于人说的改的每一句。回答账上那一行。 */
export function covered(thread, record, sessions) {
  if (record?.state !== STATES.delivered || thread?.agent?.status !== 'delivered') return undefined;
  return record.letters.findLast((one) => one.how === 'start' && sessions.includes(one.to) && byPerson(thread).every((said) => saidAt(said) <= one.at));
}

/** 这封信能不能原样再叫：只在这里判。 */
const callable = (card) => card.v === 2 && !card.moved;

/**
 * 存着的几封（`cards`）里，这一次（点了 `ids`）能原样再叫的：平台还没答过这个编号；
 * 每一条都点到了、开着、话没变，轮次正是现在新写一封会用的（`next`），后来没有另写过一封（`flying` 是正在叫的，也算）；而且有一条既说不准、又还用叫（`covers` 说的是不用的）。
 * 所以每一条只跟着最后写的那一封走，同样几条接连按，不会一会儿这封、一会儿那封。
 */
export function replays(cards, { threads, rounds, ids, flying, next, covers }) {
  const rewritten = ({ at }, id) => [...cards, ...flying].some((one) => one.at > at && one.threads.some(({ thread }) => thread === id));
  return cards.filter((card) => callable(card) && card.threads.every((one) => {
    const thread = threads.find(({ id }) => id === one.thread);
    return ids.includes(one.thread) && thread?.status === 'open' && unchanged(thread, one, card.at) && next(one.thread) === one.round && !rewritten(card, one.thread);
  }) && pending(card, { threads, rounds }).some(({ thread }) => !covers(thread)));
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const filled = (...values) => values.every((value) => typeof value === 'string' && value !== '');
const threadOk = (one) => isObject(one) && filled(one.thread, one.said, one.note) && Number.isInteger(one.round) && one.round > 0 && Array.isArray(one.entries);
const cardOk = (card, letter) => isObject(card) && [1, 2].includes(card.v) && card.letter === letter && filled(card.call, card.asker, card.to, card.from, card.at, card.words)
  && Array.isArray(card.threads) && card.threads.length > 0 && card.threads.every(threadOk);

export function createLetters(state) {
  const files = new Map(); // 文件编号 → Promise<Map<信的编号, 信>>
  const dirOf = (id) => join(fileDir(state, id), LETTERS_DIR);
  async function read(id) {
    const found = [];
    const names = await readdir(dirOf(id)).catch((error) => (isAbsent(error) ? [] : (console.warn(`存着的信没列出来（${id}）：${error.message}`), [])));
    for (const name of names) {
      const letter = NAME.exec(name)?.[1];
      if (!letter) continue;
      try {
        const card = JSON.parse(await readFile(join(dirOf(id), name), 'utf8'));
        if (!cardOk(card, letter)) throw new Error('结构不对');
        found.push(card);
      } catch (error) {
        console.warn(`存着的信读不出，当没有（${id} ${name}）：${error.message}`);
      }
    }
    return new Map(found.sort((a, b) => (a.at < b.at ? -1 : 1)).map((card) => [card.letter, card]));
  }
  /** 这份文件存着的信，按先后。回答的就是内存里那一份，不要改。 */
  function list(id) {
    if (!files.has(id)) files.set(id, read(id));
    return files.get(id);
  }
  return {
    list,
    async put(id, card) {
      const cards = await list(id);
      await writeIn(fileDir(state, id), null, async () => {
        await mkdir(dirOf(id), { recursive: true });
        await writeAtomic(join(dirOf(id), `${card.letter}.json`), `${JSON.stringify(card)}\n`, { durable: true });
      });
      cards.set(card.letter, card);
    },
    /** 用不着了。删不掉只是多留一份，不报错。 */
    async drop(id, letter) {
      (await list(id)).delete(letter);
      await rm(join(dirOf(id), `${letter}.json`), { force: true }).catch((error) => console.warn(`存着的信没删掉（${id} ${letter}）：${error.message}`));
    },
    forget: (id) => files.delete(id),
  };
}
