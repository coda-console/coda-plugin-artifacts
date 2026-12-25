// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 一直留着的那一句（外框的 `notice`）只有一个位置，几路都可能有话：各按自己的名字放，只说最要紧的那一句，没有了自己消失。 */
import type { Act, FileFacts, Watched } from '@openartifactsai/editor-kit/chrome';

export interface Note { text: string; act?: Act }
/** 前面的要紧：网页没在跑、在和现在比。 */
export type NoteKind = 'stopped' | 'compare';
const ORDER: readonly NoteKind[] = ['stopped', 'compare'];

export interface Notices { put(kind: NoteKind, note: Note | null): void }

export function createNotices(say: (note: Note | null) => void): Notices {
  const notes = new Map<NoteKind, Note>();
  let last: string | undefined;
  return {
    put(kind, note) {
      if (note) notes.set(kind, note);
      else notes.delete(kind);
      const first = ORDER.find((one) => notes.has(one));
      const now = first === undefined ? null : notes.get(first)!;
      const key = now ? JSON.stringify([first, now.text, now.act?.label]) : undefined;
      if (key === last) return;
      last = key;
      say(now);
    },
  };
}

/** 名字旁的话。`standing`：一直在的，左上收着时不自己弹出来；外框那一路的类型里有了以后去掉这一层。 */
type Problem = NonNullable<FileFacts['problem']> & { standing?: boolean };

/** 名字旁那个位置：宿主有要人办的（没存上、没送到）先说它的，没有才说我们这一句一直在的。 */
export function besideName(file: Watched<FileFacts>): { file: Watched<FileFacts>; say(text: string | null): void } {
  let mine: string | null = null;
  let [from, value] = [file.get(), file.get()];
  const facts = (): FileFacts => {
    const host = file.get();
    const problem: Problem | undefined = host.problem ?? (mine === null ? undefined : { text: mine, standing: true });
    if (host !== from || problem?.text !== value.problem?.text) [from, value] = [host, problem === host.problem ? host : { ...host, problem }];
    return value;
  };
  const watchers = new Set<(next: FileFacts) => void>();
  return {
    file: {
      get: facts,
      subscribe(watcher) {
        const off = file.subscribe(() => watcher(facts()));
        watchers.add(watcher);
        return () => {
          off();
          watchers.delete(watcher);
        };
      },
    },
    say(text) {
      if (text === mine) return;
      mine = text;
      for (const watcher of [...watchers]) watcher(facts());
    },
  };
}
