// 已修改（Coda Artifacts）：文字改为中文；加「本会话 / 全部」切换、预览旧版本时顶上那一条、「之后还有谁的改动」（原在 whiteboard-editor，两个编辑器共用）；面板的样式由编辑器给；去掉平移缩放的预览框（没有编辑器用）。见 vendor/open-artifacts/CHANGES.md。
/**
 * Version history on the page, for any editor: the panel (`HistoryPanel`
 * from the UI package) and the bar over a past version being looked at. What
 * a version looks like is the editor's to draw.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import { Button, HistoryPanel, type HistoryPanelScope } from '@openartifactsai/ui';
import type { HistoryCapability, HistoryScope } from '@openartifactsai/runtime';
import { laterChanges, type HistoryController } from './history.ts';

/** The scope switch's options (Coda Artifacts' words). */
const SCOPE_OPTIONS: readonly { value: HistoryScope; label: string }[] = [
  { value: 'session', label: '本会话' },
  { value: 'all', label: '全部' },
];

/** The switch between this conversation's versions and all of them, when the host's history has one. */
export function useHistoryScope(history: HistoryCapability | null): HistoryPanelScope | undefined {
  const [value, setValue] = useState<HistoryScope | null>(() => history?.scope?.() ?? null);
  if (!history?.scope || !history.setScope || value === null) return undefined;
  const setScope = history.setScope.bind(history);
  return {
    value,
    options: SCOPE_OPTIONS,
    label: '列出哪些版本',
    onChange: (next) => {
      setScope(next as HistoryScope);
      setValue(next as HistoryScope);
    },
  };
}

/** The history panel. Where it sits is the editor's (`className`). */
export function HistoryAside<P>({ history, viewerId, className = 'flex w-80 shrink-0 flex-col border-l border-line bg-surface', formatPath }: { history: HistoryController<P>; viewerId: string; className?: string; formatPath?(path: string): string }): ReactNode {
  const open = history.store((s) => s.open);
  const previewing = history.store((s) => s.previewing);
  const capability = history.capability();
  const source = useMemo(() => capability && { ...capability, restore: history.restoreAs }, [capability, history]);
  const scope = useHistoryScope(capability);
  if (!open || !source) return null;
  return (
    <aside className={className} aria-label="版本历史">
      <HistoryPanel
        className="min-h-0 flex-1"
        history={source}
        viewerId={viewerId}
        previewing={previewing}
        onPreview={(n) => void history.preview(n)}
        onClose={() => history.toggle(false)}
        formatPath={formatPath}
        scope={scope}
      />
    </aside>
  );
}

/**
 * Who made the changes after version `n` (everyone's, whatever the panel lists), in words. New versions that arrive
 * while the preview stays open are counted too: restoring the whole version would undo them as well.
 */
export function useLaterChanges(history: HistoryCapability | null, n: number | null): string | null {
  const [later, setLater] = useState<{ n: number; text: string | null } | null>(null);
  useEffect(() => {
    // The line of an earlier preview of the same version is out of date; show none until this read comes back.
    setLater(null);
    if (n === null) return;
    let live = true;
    let asked = 0;
    const load = (): void => {
      const mine = ++asked;
      void laterChanges(history, n).then((text) => live && mine === asked && setLater({ n, text }));
    };
    load();
    const off = history?.onChange(load);
    return () => {
      live = false;
      off?.();
    };
  }, [history, n]);
  return n !== null && later?.n === n ? later.text : null;
}

export interface VersionBannerProps {
  /** The version on screen. */
  n: number;
  /** After the title ("点按选择元素"). */
  hint?: ReactNode;
  /** Buttons of the editor's own, before the others. */
  children?: ReactNode;
  /** Without it there is no restore button. */
  onRestore?: () => void;
  onBack(): void;
  /** {@link useLaterChanges}. */
  later: string | null;
  className?: string;
}

/** The bar over a version being looked at: which one it is, restore it, go back, and what came after it. */
export function VersionBanner({ n, hint, children, onRestore, onBack, later, className }: VersionBannerProps): ReactNode {
  return (
    <div className={className}>
      <History className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words text-[13px]">
        正在预览版本 {n}
        {hint}
      </span>
      {children}
      {onRestore ? (
        <Button size="sm" variant="primary" icon={<RotateCcw className="size-3.5" />} onClick={onRestore}>
          恢复此版本
        </Button>
      ) : null}
      <Button size="sm" icon={<X className="size-3.5" />} onClick={onBack}>
        返回当前版本
      </Button>
      {later ? (
        // Its own row under the title and buttons, so a narrow screen can read all of it.
        <span className="basis-full break-words pl-[22px] text-[12px] leading-4 text-chrome-muted" data-wb-later-changes="">
          {later}
        </span>
      ) : null}
    </div>
  );
}
