// 0.2.10 改了一批工具名。手动点「更新」时开着的会话还拿着旧名单：技能开头放下面这一行，换版后发给老会话的第一封信末尾也带一次。
// 只留两个版本：0.2.12 删掉这个文件、三份技能开头的那一行、main.mjs 和 comments.mjs 里接它的几处。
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

/** 回答 { line(会话) → 这封信要带的那一行或 undefined；delivered(会话, 信) → 信送到了，带着那一行就划掉 }。 */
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
  return {
    line: (session) => (pending.has(session) ? RENAMED_LINE : undefined),
    async delivered(session, text) {
      if (text.endsWith(RENAMED_LINE) && pending.delete(session)) await save(pending);
    },
  };
}
