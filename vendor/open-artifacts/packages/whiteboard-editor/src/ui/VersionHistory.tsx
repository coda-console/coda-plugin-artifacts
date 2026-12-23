// 已修改（Coda Artifacts）：面板里加「本会话 / 全部」切换（history 能力有 scope 时）；点一版改成在画布上看，去掉盖在白板上的那张大图；顶上那一条只叫公用控制器，等外框的底边接上后连面板一起删。去掉缩放菜单里的版本历史入口（`useVersionHistoryEntry`，入口挪到外壳栏的文件名下拉）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Version history on the board: the panel (`HistoryPanel` from the UI
 * package) on the right, and a bar for the old version on the canvas.
 *
 * Both only read and call `boardVersions`; the version itself is drawn by
 * the canvas. They stand in until the page's own chrome shows the versions
 * (`connectVersionViewer`), and go away then.
 */

import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Loader2, RotateCcw } from 'lucide-react';
import { Button, ConfirmDialog, HistoryPanel } from '@openartifactsai/ui';
import { versionTitle } from '@openartifactsai/editor-kit';
import { VersionBanner, useHistoryScope, useLaterChanges } from '@openartifactsai/editor-kit/react';
import { formatBoardHistoryPath } from '@openartifactsai/whiteboard-core';
import { restorable } from '../services/old-version.ts';
import { maybeSession } from '../services/session.ts';
import { boardVersions, historyCapability, toggleVersionHistory, useVersionHistory } from '../services/version-history.ts';
import { useLookingBack } from '../state/looking-back.ts';

/** The history panel, on the right. */
function VersionHistoryPanel(): ReactNode {
  const open = useVersionHistory((s) => s.open);
  const viewing = boardVersions.store((s) => s.viewing?.n ?? null);
  const history = historyCapability();
  const scope = useHistoryScope(history);
  if (!open || !history) return null;
  return (
    <aside className="wb-history-panel" aria-label="版本历史">
      <HistoryPanel
        className="min-h-0 flex-1"
        history={history}
        viewerId={maybeSession()?.viewer.id}
        previewing={viewing}
        onPreview={(n) => (n === null ? boardVersions.now() : void boardVersions.show(n))}
        onClose={() => toggleVersionHistory(false)}
        formatPath={formatBoardHistoryPath}
        scope={scope}
      />
    </aside>
  );
}

/** Which version is on the canvas, and what can be done with it. */
function OldVersionBar(): ReactNode {
  const { viewing, hasOlder, hasNewer, content, loading, error, canRestore, comparing, differences } = boardVersions.store();
  const picked = useLookingBack((s) => s.picked);
  const later = useLaterChanges(historyCapability(), viewing?.n ?? null);
  const [confirm, setConfirm] = useState(false);
  if (!viewing) return null;
  const back = restorable(picked, differences);
  const empty = content?.board.content.elements.length === 0;
  return (
    <div className="wb-history-preview" role="region" aria-label={`版本 ${viewing.n}，只读`} data-wb-chrome="">
      <VersionBanner
        className="wb-history-banner"
        n={viewing.n}
        hint={
          <span className="text-chrome-muted">
            {` · ${versionTitle(viewing)}`}
            {loading ? <Loader2 className="ml-1.5 inline size-3.5 animate-spin" aria-label="正在加载版本" /> : null}
          </span>
        }
        later={later}
        {...(canRestore ? { onRestore: () => setConfirm(true) } : {})}
        onBack={() => boardVersions.now()}
      >
        <Button size="sm" aria-label="上一版" title="上一版" disabled={!hasOlder} icon={<ChevronLeft className="size-3.5" />} onClick={() => void boardVersions.older()} />
        <Button size="sm" aria-label="下一版" title="下一版" disabled={!hasNewer} icon={<ChevronRight className="size-3.5" />} onClick={() => void boardVersions.newer()} />
        <Button size="sm" aria-pressed={comparing} disabled={!comparing && differences.length === 0} onClick={() => boardVersions.compare()}>
          和现在比
        </Button>
        {canRestore && picked.length > 0 ? (
          <Button size="sm" icon={<RotateCcw className="size-3.5" />} disabled={back.length === 0} onClick={() => void boardVersions.restorePart(back)}>
            {back.length > 1 ? `恢复这 ${back.length} 样` : '恢复这一样'}
          </Button>
        ) : null}
      </VersionBanner>
      {error !== null || empty ? <p className="wb-history-note">{error ?? '这一版是空的。'}</p> : null}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`恢复版本 ${viewing.n}？`}
        description="整块白板将恢复到此版本。所有人都能看到改动，当前版本保留在历史中。"
        confirmLabel="恢复"
        onConfirm={() => {
          setConfirm(false);
          void boardVersions.restore();
        }}
      />
    </div>
  );
}

/** Version history: the panel and the bar. */
export function VersionHistory(): ReactNode {
  return (
    <>
      <OldVersionBar />
      <VersionHistoryPanel />
    </>
  );
}
