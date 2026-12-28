// 0.2.10 改了一批工具名。手动点「更新」时开着的会话还拿着旧名单：技能开头放下面这一行，换版后发给老会话的第一封信末尾也带一次。
// 不长留：0.2.10 发布满两个版本以后，删掉这个文件、三份技能开头的那一行、main.mjs 和 comments.mjs 里接它的几处。
//
// 老会话 = 换版前有过读取记录的（seen.json 的 agents、runtime.json 的 sessions）。换版后第一次起模块时记下来，之后照记着的来：
// 状态目录的 renamed.json，{ v: 1, pending: [会话, …] }，带到了一个划掉一个。记少了才是毛病：写不进只是下次重新记，不挡起模块；
// 有哪一份这一次没读成（不是没有，也不是内容坏了），名单就可能不全：这一次先照扫到的来，一个字不落盘，下次起模块再扫。
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isAbsent, writeAtomic } from './files.mjs';
import { basisSessions } from './runtime.mjs';
import { readSeen } from './seen.mjs';

export const RENAMED_LINE = 'Coda Artifacts 的工具改名了（旧名 → 新名，都带 coda-artifacts_ 前缀）：board_read → artifact_read，board_write → artifact_write，board_image → artifact_look（原来的 id 填 only），artifact_thread → artifact_threads，artifact_version → artifact_versions（这两个入参照旧）。';
export const RENAMED_FILE = 'renamed.json';

/** 记着的名单；没有、内容坏了是 null。这一次没读成就抛。 */
async function recorded(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (isAbsent(error)) return null;
    throw error;
  }
  try {
    const stored = JSON.parse(text);
    return stored?.v === 1 && Array.isArray(stored.pending) ? new Set(stored.pending) : null;
  } catch {
    return null;
  }
}

/** 扫一遍各文件的读取记录：{ sessions, whole }，有哪一份没读成 `whole` 是 false。 */
async function readers(state) {
  const sessions = new Set();
  let whole = true;
  const missed = (what, error) => {
    whole = false;
    console.warn(`${what} 这一次没读成，老会话的名单先不记下：${error?.message ?? '读不了'}`);
    return [];
  };
  for (const id of await readdir(join(state, 'files')).catch((error) => (isAbsent(error) ? [] : missed('files', error)))) {
    const seen = await readSeen(state, id);
    if (seen.unreadable) missed(`${id} 的读取位置`);
    for (const session of seen.agents?.keys() ?? []) sessions.add(session);
    for (const session of await basisSessions(state, id, { strict: true }).catch((error) => missed(`${id} 的写入依据`, error))) sessions.add(session);
  }
  return { sessions, whole };
}

/**
 * 回答 { carry(会话, 拼信, 发信) }：`拼信(那一行或 undefined)` 当场回答 { carries（真带上了没有，放不下会让开）, … }，`发信(拼好的)` 回答
 * { result（'told' 是送到了）, … }，原样交回。还欠着的会话才给那一行；带着它送到了就划掉。带着它的那封还没有下场时，同时发给这个会话的
 * 别的信不带；那封没送到就还欠着，下一封再带。没带上的不占这个名额：同时发的另一封放得下，由它带。
 */
export async function createRenamed(state) {
  const path = join(state, RENAMED_FILE);
  let writing = Promise.resolve();
  let keeps = true; // 名单不全的这一次不落盘
  const save = (pending) => {
    if (!keeps) return writing;
    writing = writing
      .then(async () => {
        await mkdir(state, { recursive: true });
        await writeAtomic(path, `${JSON.stringify({ v: 1, pending: [...pending] })}\n`);
      })
      .catch((error) => console.warn(`${path} 写不进：${error.message}`));
    return writing;
  };
  let pending = await recorded(path).catch((error) => {
    keeps = false;
    console.warn(`${path} 这一次没读成：${error.message}`);
    return null;
  });
  if (!pending) {
    const { sessions, whole } = await readers(state);
    pending = sessions;
    keeps &&= whole;
    await save(pending);
  }
  const carrying = new Set(); // 带着那一行的信正发着的会话
  return {
    async carry(session, compose, send) {
      const letter = compose(pending.has(session) && !carrying.has(session) ? RENAMED_LINE : undefined);
      if (!letter.carries) return send(letter);
      carrying.add(session); // 从问欠不欠到这里中间没有等待，同时发的两封不会都占上
      try {
        const sent = await send(letter);
        if (sent.result === 'told') {
          pending.delete(session);
          await save(pending);
        }
        return sent;
      } finally {
        carrying.delete(session);
      }
    },
  };
}
