// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 版本和看旧版本：名字那一层里的列表、底边换成的那一条，都用公用的（editor-kit 的 version-chrome.ts）。
 * 白板自己多一样：在旧版本上点中东西，贴着它的条上只有「恢复这一样」。
 */

import { connectVersionViewer } from '@openartifactsai/editor-kit';
import type { Chrome, Groups } from '@openartifactsai/editor-kit/chrome';
import { restorable } from '../services/old-version.ts';
import { boardVersions } from '../services/version-history.ts';
import { useLookingBack } from '../state/looking-back.ts';

export const connectVersions = (chrome: Chrome): (() => void) => connectVersionViewer(chrome, boardVersions);

/** 看着旧版本时贴着点中的那一条；没点中、这个人不能恢复，是 null。和现在一样的，那一颗是灰的。 */
export function oldVersionTools(): Groups | null {
  const { viewing, canRestore, differences } = boardVersions.store.getState();
  const { picked } = useLookingBack.getState();
  if (viewing === null || !canRestore || picked.length === 0) return null;
  const back = restorable(picked, differences);
  return [[{
    kind: 'act', id: 'restore-part', label: back.length > 1 ? `恢复这 ${back.length} 样` : '恢复这一样', disabled: back.length === 0 && '和现在的一样',
    run: () => void boardVersions.restorePart(back),
  }]];
}
