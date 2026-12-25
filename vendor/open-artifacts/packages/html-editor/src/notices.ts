// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 一直留着的那一句（外框的 `notice`）只有一个位置，几路都可能有话：各按自己的名字放，只说最要紧的那一句，没有了自己消失。 */
import type { Act } from '@openartifactsai/editor-kit/chrome';

export interface Note { text: string; act?: Act }
/** 前面的要紧：网页没在跑、在和现在比、素材没载全。 */
export type NoteKind = 'stopped' | 'compare' | 'missing';
const ORDER: readonly NoteKind[] = ['stopped', 'compare', 'missing'];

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
