// 当场叫会话的信（files/<编号>/letters/<信的编号>.json，一封一个文件）：叫之前先写好，写成了才叫（docs/module-api.md 第 10 节「当场开始」）。
//
// { v: 1, letter, call（调用编号）, asker（先给谁）, to（给的是谁）, from（谁交的）, at（照哪一刻的批注拼的）, words（聊天里那条的字）, renamed?（附注里带着改名那一行）,
//   threads: [{ thread, round, said（那时人说的几句的指纹）, status, reply（那时的 agent 状态、助手最后一句）, entries（待交队列里选中的项）, note（附注） }] }
//
// - 写下以后字和编号不再动：没听到准话、模块重启过，都拿它原样再叫。改了一个字平台就不认。
// - 收没收到不写在这里，看账：批注账那一轮的 letters 里有这封信，就是收到、记上了；没有，就是还说不准。所以「叫了、没落账就断了」和「没回音」是一种情形。
// - 不放进 comments.json：那份每动一下都整个重写。读不出的当没有：少的只是附注，或者再交时算新的一次。
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileDir, isAbsent, sha256, writeAtomic } from './files.mjs';
import { writeIn } from './turns.mjs';

export const LETTERS_DIR = 'letters';
const NAME = /^(l-[0-9a-f]{12})\.json$/;

/** 调用编号：平台只认 UUID 的样子。照信的编号和收件会话算，改投另一个会话是另一次叫。 */
export function callId(letter, session) {
  const hex = sha256(`${letter} ${session}`);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const filled = (...values) => values.every((value) => typeof value === 'string' && value !== '');
const threadOk = (one) => isObject(one) && filled(one.thread, one.said, one.note) && Number.isInteger(one.round) && one.round > 0 && Array.isArray(one.entries);
const cardOk = (card, letter) => isObject(card) && card.v === 1 && card.letter === letter && filled(card.call, card.asker, card.to, card.from, card.at, card.words)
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
