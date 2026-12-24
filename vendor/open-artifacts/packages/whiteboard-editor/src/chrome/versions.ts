// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 版本和看旧版本。还没接：名字那一层里先放一行，开关原来的版本面板。接的时候换成 `chrome.versions(真的版本)` 和 `chrome.review(…)`。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { toggleVersionHistory, useVersionHistory } from '../services/version-history.ts';

export function connectVersions(chrome: Chrome): () => void {
  const draw = (): void => {
    const { available, open } = useVersionHistory.getState();
    chrome.versions(available ? { rows: [{ id: 'panel', time: '版本历史', who: '' }], current: open ? 'panel' : null, view: () => toggleVersionHistory() } : null);
  };
  draw();
  return useVersionHistory.subscribe((state, before) => { if (state.available !== before.available || state.open !== before.open) draw(); });
}
