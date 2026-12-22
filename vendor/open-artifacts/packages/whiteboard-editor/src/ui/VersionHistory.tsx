// 已修改（Coda Artifacts）：面板里加「本会话 / 全部」切换（history 能力有 scope 时）；「恢复选中元素」经宿主的局部恢复。去掉缩放菜单里的版本历史入口（`useVersionHistoryEntry`，入口挪到外壳栏的文件名下拉）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Version history on the board: the panel (`HistoryPanel` from the UI
 * package) on the right, and a read-only preview of a past version over the
 * board.
 *
 * The preview paints the version the way a board picture is painted (its
 * own elements, title and pictures, in the current color scheme) and fits
 * it to the window. Clicking an element picks it; the banner restores the
 * picked elements or the whole version (both through the host, recorded as
 * restored from that version), or goes back to the current board.
 *
 * When the host's history has a scope (Coda Artifacts: this conversation's
 * versions or all of them), the panel shows a switch over the list.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { History, Loader2, RotateCcw, X } from 'lucide-react';
import { Button, ConfirmDialog, HistoryPanel, cn, type HistoryPanelScope } from '@openartifactsai/ui';
import type { HistoryCapability, HistoryScope } from '@openartifactsai/runtime';
import { elementBounds, formatBoardHistoryPath, type Board } from '@openartifactsai/whiteboard-core';
import { drawnImagePen } from '../export/drawn-svg.ts';
import { exportFrameFor, type ExportFrame } from '../export/frame.ts';
import { loadPictureAssets } from '../export/images.ts';
import { canvasToPngBlob, drawBoardCanvas } from '../export/paint.ts';
import { faceNameResolver } from '../services/face-names.ts';
import { maybeSession } from '../services/session.ts';
import {
  historyCapability,
  loadLaterChanges,
  previewVersion,
  restorePickedElements,
  restoreVersion,
  togglePicked,
  toggleVersionHistory,
  useVersionHistory,
} from '../services/version-history.ts';
import { currentMeasures } from '../state/measures.ts';
import { useTheme } from '../state/theme.ts';

/** Longest edge of a preview picture, pixels. */
const PREVIEW_MAX_PX = 2400;
/** How long a preview waits for its pictures, ms. */
const PREVIEW_IMAGE_TIMEOUT_MS = 8000;
/** Room around the fitted picture, pixels. */
const FIT_MARGIN = 24;

/** The scope switch's options (Coda Artifacts' words). */
const SCOPE_OPTIONS: readonly { value: HistoryScope; label: string }[] = [
  { value: 'session', label: '本会话' },
  { value: 'all', label: '全部' },
];

/** The switch between this conversation's versions and all of them, when the host's history has one. */
function useHistoryScope(history: HistoryCapability | null): HistoryPanelScope | undefined {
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

/** The history panel, on the right. */
function VersionHistoryPanel(): ReactNode {
  const open = useVersionHistory((s) => s.open);
  const previewing = useVersionHistory((s) => s.previewing);
  const history = historyCapability();
  const scope = useHistoryScope(history);
  if (!open || !history) return null;
  return (
    <aside className="wb-history-panel" aria-label="版本历史">
      <HistoryPanel
        className="min-h-0 flex-1"
        history={history}
        viewerId={maybeSession()?.viewer.id}
        previewing={previewing}
        onPreview={(n) => void previewVersion(n)}
        onClose={() => toggleVersionHistory(false)}
        formatPath={formatBoardHistoryPath}
        scope={scope}
      />
    </aside>
  );
}

/** A painted version: the picture's URL and its frame. */
interface Painted {
  url: string;
  frame: ExportFrame;
}

/** Paints a version's board into a picture URL (revoked by the caller). */
async function paintVersion(board: Board, scheme: 'light' | 'dark'): Promise<Painted | null> {
  const elements = board.content.elements;
  const measures = currentMeasures();
  const frame = exportFrameFor(elements, measures, PREVIEW_MAX_PX);
  if (!frame) return null;
  const assets = await loadPictureAssets(elements, drawnImagePen(scheme), PREVIEW_IMAGE_TIMEOUT_MS);
  try {
    const canvas = drawBoardCanvas({
      elements,
      title: board.title,
      measures,
      frame,
      scheme,
      images: assets.images,
      imageSources: assets.imageSources,
      icons: assets.icons,
      showAuthors: true,
      faceName: faceNameResolver(),
    });
    try {
      return { url: URL.createObjectURL(await canvasToPngBlob(canvas)), frame };
    } finally {
      canvas.width = 0;
    }
  } finally {
    assets.release();
  }
}

/** The read-only preview of a past version, over the board. */
function VersionPreview(): ReactNode {
  const previewing = useVersionHistory((s) => s.previewing);
  const preview = useVersionHistory((s) => s.preview);
  const loading = useVersionHistory((s) => s.loading);
  const error = useVersionHistory((s) => s.error);
  const canRestore = useVersionHistory((s) => s.canRestore);
  const picked = useVersionHistory((s) => s.picked);
  const scheme = useTheme((s) => s.scheme);
  const [painted, setPainted] = useState<Painted | null>(null);
  const [painting, setPainting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [later, setLater] = useState<{ n: number; text: string | null } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!preview) {
      setPainted(null);
      return;
    }
    let live = true;
    let made: Painted | null = null;
    setPainting(true);
    paintVersion(preview.board, scheme)
      .then((result) => {
        made = result;
        if (live) setPainted(result);
        else if (result) URL.revokeObjectURL(result.url);
      })
      .catch(() => {
        if (live) setPainted(null);
      })
      .finally(() => {
        if (live) setPainting(false);
      });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made.url);
    };
  }, [preview, scheme]);

  // Who made the changes after this version: a restore of the whole version would undo them too. New versions that
  // arrive while the preview stays open are counted too (the host says the history changed), so what is read before
  // restoring is the latest.
  useEffect(() => {
    // The line of an earlier preview of the same version is out of date; show none until this read comes back.
    setLater(null);
    if (previewing === null) return;
    let live = true;
    let asked = 0;
    const load = (): void => {
      const mine = ++asked;
      void loadLaterChanges(previewing).then((text) => live && mine === asked && setLater({ n: previewing, text }));
    };
    load();
    const off = historyCapability()?.onChange(load);
    return () => {
      live = false;
      off?.();
    };
  }, [previewing]);

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ w: element.clientWidth, h: element.clientHeight }));
    observer.observe(element);
    setSize({ w: element.clientWidth, h: element.clientHeight });
    return () => observer.disconnect();
  }, [previewing]);

  const boxes = useMemo(() => {
    if (!preview || !painted) return [];
    const measures = currentMeasures();
    const { frame } = painted;
    return preview.board.content.elements.flatMap((element) => {
      const box = elementBounds(element, measures);
      if (!box) return [];
      return [
        {
          id: element.id,
          left: ((box.x - frame.board.x) * frame.scale) / frame.width,
          top: (frame.titleBar + (box.y - frame.board.y) * frame.scale) / frame.height,
          width: (box.w * frame.scale) / frame.width,
          height: (box.h * frame.scale) / frame.height,
        },
      ];
    });
  }, [preview, painted]);

  if (previewing === null) return null;
  const n = previewing;
  const fit = painted ? Math.min(1, (size.w - FIT_MARGIN * 2) / painted.frame.width, (size.h - FIT_MARGIN * 2) / painted.frame.height) : 0;
  const empty = preview !== null && preview.board.content.elements.length === 0;
  const editable = canRestore && (maybeSession()?.canEdit ?? false);
  const laterText = later?.n === n ? later.text : null;
  const pickedSet = new Set(picked);
  return (
    <div className="wb-history-preview" role="region" aria-label={`版本 ${n}，只读`}>
      <div className="wb-history-banner">
        <History className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words text-[13px]">
          正在预览版本 {n}
          {editable && !empty ? <span className="text-chrome-muted"> · 点按选择元素</span> : null}
        </span>
        {editable && picked.length > 0 ? (
          <Button size="sm" icon={<RotateCcw className="size-3.5" />} onClick={() => void restorePickedElements()}>
            恢复 {picked.length} 个元素
          </Button>
        ) : null}
        {editable ? (
          <Button size="sm" variant="primary" icon={<RotateCcw className="size-3.5" />} onClick={() => setConfirm(true)}>
            恢复此版本
          </Button>
        ) : null}
        <Button size="sm" icon={<X className="size-3.5" />} onClick={() => void previewVersion(null)}>
          返回当前版本
        </Button>
        {laterText ? (
          // Its own row under the title and buttons, so a narrow screen can read all of it.
          <span className="basis-full break-words pl-[22px] text-[12px] leading-4 text-chrome-muted" data-wb-later-changes="">
            {laterText}
          </span>
        ) : null}
      </div>
      <div ref={stage} className="wb-history-stage">
        {loading || painting ? (
          <Loader2 className="size-5 animate-spin text-chrome-muted" aria-label="正在加载版本" />
        ) : error ? (
          <p className="text-[13px] text-chrome-muted">无法读取此版本 {error}</p>
        ) : empty ? (
          <p className="text-[13px] text-chrome-muted">此版本的白板为空。</p>
        ) : painted && fit > 0 ? (
          <div className="relative shadow-chrome" style={{ width: painted.frame.width * fit, height: painted.frame.height * fit }}>
            <img src={painted.url} alt={`白板版本 ${n}`} className="block size-full select-none" draggable={false} />
            {editable
              ? boxes.map((box) => (
                  <button
                    key={box.id}
                    type="button"
                    aria-pressed={pickedSet.has(box.id)}
                    aria-label={`选择元素 ${box.id}`}
                    className={cn('wb-history-pick', pickedSet.has(box.id) && 'wb-history-picked')}
                    style={{ left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}
                    onClick={() => togglePicked(box.id)}
                  />
                ))
              : null}
          </div>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`恢复版本 ${n}？`}
        description="整块白板将恢复到此版本。所有人都能看到改动，当前版本保留在历史中。"
        confirmLabel="恢复"
        onConfirm={() => {
          setConfirm(false);
          void restoreVersion(n);
        }}
      />
    </div>
  );
}

/** Version history: the panel and the preview. */
export function VersionHistory(): ReactNode {
  return (
    <>
      <VersionPreview />
      <VersionHistoryPanel />
    </>
  );
}
