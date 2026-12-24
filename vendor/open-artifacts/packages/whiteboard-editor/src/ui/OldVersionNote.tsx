// 已修改（Coda Artifacts）：新增文件。看旧版本时画布中间的一句：这一版读不出来，或是空的。见 vendor/open-artifacts/CHANGES.md。
import type { ReactNode } from 'react';
import { boardVersions } from '../services/version-history.ts';

export function OldVersionNote(): ReactNode {
  const { viewing, content, error } = boardVersions.store();
  if (viewing === null) return null;
  const empty = content?.board.content.elements.length === 0;
  if (error === null && !empty) return null;
  return <p className="wb-old-note" role="status">{error ?? '这一版是空的。'}</p>;
}
