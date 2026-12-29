// 0.2.10 改了一批工具名。手动点「更新」时开着的会话还拿着旧名单：技能开头放下面这一行，换版后发给老会话的第一封信末尾也带一次。
// 不长留：0.2.10 发布满两个版本以后，删掉这个文件、三份技能开头的那一行、main.mjs 和 comments.mjs 里接它的几处。
//
// 老会话 = 换版前有过读取记录的（seen.json 的 agents、runtime.json 的 sessions）。换版后第一次起模块时记下来，之后照记着的来：
// 状态目录的 renamed.json，{ v: 1, pending: [会话, …] }，带到了一个划掉一个。记少了才是毛病：读不了、写不进都只是下次重新记，不挡起模块。
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from './files.mjs';
import { basisSessions } from './runtime.mjs';
import { readSeen } from './seen.mjs';

export const RENAMED_LINE = 'Coda Artifacts 的工具改名了（旧名 → 新名，都带 coda-artifacts_ 前缀）：board_read → artifact_read，board_write → artifact_write，board_image → artifact_look（原来的 id 填 only），artifact_thread → artifact_threads，artifact_version → artifact_versions（这两个入参照旧）。';
export const RENAMED_FILE = 'renamed.json';

async function recorded(path) {
  try {
    const stored = JSON.parse(await readFile(path, 'utf8'));
    return stored?.v === 1 && Array.isArray(stored.pending) ? new Set(stored.pending) : null;
  } catch {
    return null;
  }
}

async function readers(state) {
  const sessions = new Set();
  for (const id of await readdir(join(state, 'files')).catch(() => [])) {
    for (const session of (await readSeen(state, id)).agents?.keys() ?? []) sessions.add(session);
    for (const session of await basisSessions(state, id)) sessions.add(session);
  }
  return sessions;
}

/**
 * 回答 { carry(会话, 发信) }：`发信(那一行或 undefined)` 把一封信发给它，回答 { words（发出的整封信）, result（'told' 是送到了）, … }，原样交回。
 * 还欠着的会话才给那一行；带着它送到了就划掉。带着它的那封还没有下场时，同时发给这个会话的别的信不带；那封没送到就还欠着，下一封再带。
 */
export async function createRenamed(state) {
  const path = join(state, RENAMED_FILE);
  let writing = Promise.resolve();
  const save = (pending) => {
    writing = writing
      .then(async () => {
        await mkdir(state, { recursive: true });
        await writeAtomic(path, `${JSON.stringify({ v: 1, pending: [...pending] })}\n`);
      })
      .catch((error) => console.warn(`${path} 写不进：${error.message}`));
    return writing;
  };
  let pending = await recorded(path);
  if (!pending) {
    pending = await readers(state);
    await save(pending);
  }
  const carrying = new Set(); // 带着那一行的信正发着的会话
  return {
    async carry(session, send) {
      if (!pending.has(session) || carrying.has(session)) return send();
      carrying.add(session);
      try {
        const sent = await send(RENAMED_LINE);
        // 放不下时信里没有那一行（comments.mjs 自己让开），也不算带过。
        if (sent.result === 'told' && sent.words.endsWith(RENAMED_LINE)) {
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
