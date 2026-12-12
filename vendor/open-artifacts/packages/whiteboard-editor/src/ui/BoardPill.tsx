// 已修改（Coda Artifacts）：去掉保存状态（外壳栏显示保存状态，见 docs/design.md 第 10 节）；去掉白板计时器和它的铃声开关；去掉缩放菜单里的「Follow」「Follow me」（多人协作已裁掉）。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * The pill at the top right of the board: the zoom menu and, for viewers, a “Read-only” badge (“Comment only” for commenters)
 * saying why. The save status is the host's (Coda Artifacts' shell bar).
 *
 * The zoom menu also holds going to a section and the view options:
 * single-key tool shortcuts, "Scroll
 * to zoom" and, on a board with flowing arrows, whether
 * they move.
 */

import { hasFlowingArrow } from '@openartifactsai/whiteboard-core';
import { ChevronDown, Lock, MessageCircle } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { MAX_ZOOM, ZOOM_PRESETS, zoomPercent } from '../lib/camera.ts';
import { modKey } from '../lib/tools.ts';
import { redo, undo } from '../services/commands.ts';
import { useShellDraws } from '../services/shell.ts';
import { fitBoard, fitSelection, goToSection, titledSections } from '../services/navigation.ts';
import { readOnlyLabel } from '@openartifactsai/editor-kit';
import { useWheelZooms, WheelZoomMenuItem } from '@openartifactsai/editor-kit/react';
import { maybeSession } from '../services/session.ts';
import { zoomStep, zoomTo } from '../services/viewport.ts';
import { useBoard } from '../state/board.ts';
import { useCamera, zoomRange } from '../state/camera.ts';
import { useHistory } from '../state/history.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { useVersionHistoryEntry } from './VersionHistory.tsx';
import { toggleVersionHistory } from '../services/version-history.ts';
import { Card, ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, ChromeSubmenu, Tip } from './chrome.tsx';

/** The top-right pill. */
export function BoardPill() {
  const session = maybeSession();
  const readOnly = !(session?.canEdit ?? false);
  const corner = useShellDraws((state) => state.framed && state.draws.size > 0);
  const lockLabel = readOnlyLabel(session?.viewer.role ?? 'viewer');
  return (
    <>
      <Card role="toolbar" aria-label="白板视图" data-wb-region={corner ? 'document' : 'zoom'} className="wb-pill h-9 px-1">
        {corner ? null : <ZoomMenu readOnly={readOnly} />}
        {lockLabel && !corner ? <ReadOnlyBadge commenter={lockLabel === '仅可批注'} /> : null}
      </Card>
      {corner && <CornerZoom readOnly={readOnly} badge={lockLabel ? <ReadOnlyBadge commenter={lockLabel === '仅可批注'} /> : null} />}
    </>
  );
}

/** What a viewer who cannot change the board sees in the bar: “Read-only” (or “Comment only”) and why. */
function ReadOnlyBadge({ commenter }: { commenter: boolean }) {
  const label = commenter ? '仅可批注' : '只读';
  const reason = commenter ? '你可以添加和回复批注，无法修改白板。' : '你只能查看这块白板。';
  return (
    <Tip label={reason}>
      <span role="status" aria-label={`${label}: ${reason}`} data-wb-read-only="" className="flex h-7 items-center gap-1 px-1.5 text-[12px] text-chrome-muted">
        {commenter ? <MessageCircle className="size-3.5" aria-hidden="true" /> : <Lock className="size-3.5" aria-hidden="true" />}
        {label}
      </span>
    </Tip>
  );
}

/** When the shell supplies document controls, keep zoom at the foot, clear of the active tool tray. */
function CornerZoom({ readOnly, badge }: { readOnly: boolean; badge: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const zoom = ref.current;
    const root = zoom?.closest('.wb-root');
    const foot = root?.querySelector('.wb-foot');
    if (!root || !foot || !zoom) return;
    const place = () => {
      const area = root.getBoundingClientRect();
      const bar = foot.getBoundingClientRect();
      const fits = area.right - bar.right >= zoom.offsetWidth + 20;
      zoom.style.bottom = (area.bottom - (fits ? bar.bottom : bar.top - 8)) + 'px';
    };
    const observer = new ResizeObserver(place);
    for (const node of [root, zoom, foot]) observer.observe(node);
    place();
    return () => observer.disconnect();
  }, []);
  return <Card ref={ref} role="toolbar" aria-label="白板缩放" data-wb-region="zoom" className="wb-corner-zoom">
    <ZoomMenu readOnly={readOnly} corner />
    {badge}
  </Card>;
}

/** "54% ⌄": the zoom readout and its menu. */
function ZoomMenu({ readOnly, corner = false }: { readOnly: boolean; corner?: boolean }) {
  const zoom = useCamera((state) => state.camera.zoom);
  const range = zoomRange();
  const hasSelection = useSelection((state) => state.ids.length > 0);
  const empty = useBoard((state) => state.board.content.elements.length === 0);
  const canUndo = useHistory((state) => state.canUndo);
  const canRedo = useHistory((state) => state.canRedo);
  const keysOn = usePreferences((state) => state.letterKeys);
  const wheelZooms = useWheelZooms();
  const animateLines = usePreferences((state) => state.animateLines);
  const flowing = useBoard((state) => hasFlowingArrow(state.board.content.elements));
  const history = useVersionHistoryEntry();
  const mod = modKey();
  const percent = zoomPercent(zoom);
  const preset = ZOOM_PRESETS.some((value) => Math.abs(value - zoom) < 1e-4);
  return (
    <ChromeMenu
      side={corner ? 'top' : 'bottom'}
      align="end"
      tip={{ label: <ZoomTip mod={mod} keysOn={keysOn} wheelZooms={wheelZooms} /> }}
      trigger={
        <ChromeButton className="pl-2 pr-1.5 tabular-nums" aria-label={`缩放 ${percent}`}>
          <span className="grid">
            <span className="invisible col-start-1 row-start-1" aria-hidden="true">
              100%
            </span>
            <span className="col-start-1 row-start-1 text-right">{percent}</span>
          </span>
          <ChevronDown className="!size-3 text-chrome-muted" strokeWidth={2} aria-hidden="true" />
        </ChromeButton>
      }
    >
      <ChromeMenuItem shortcut={`${mod}+`} disabled={zoom >= Math.min(MAX_ZOOM, range.max) - 1e-6} onSelect={() => zoomStep(1)} closeOnClick={false}>
        放大
      </ChromeMenuItem>
      <ChromeMenuItem shortcut={`${mod}−`} disabled={zoom <= range.min + 1e-6} onSelect={() => zoomStep(-1)} closeOnClick={false}>
        缩小
      </ChromeMenuItem>
      <ChromeMenuItem shortcut={`${mod}0`} disabled={empty} onSelect={fitBoard}>
        适合窗口
      </ChromeMenuItem>
      <ChromeMenuItem
        shortcut={keysOn ? '⇧2' : undefined}
        disabled={!hasSelection}
        description={hasSelection ? undefined : '请先选中元素。'}
        onSelect={fitSelection}
      >
        缩放到选区
      </ChromeMenuItem>
      <SectionItems />
      <ChromeMenuSeparator />
      {preset ? null : <ChromeMenuLabel>现在 {percent}</ChromeMenuLabel>}
      {ZOOM_PRESETS.map((value) => (
        <ChromeMenuItem key={value} checked={Math.abs(value - zoom) < 1e-4} onSelect={() => zoomTo(value)}>
          {Math.round(value * 100)}%
        </ChromeMenuItem>
      ))}
      {readOnly ? null : (
        <>
          <ChromeMenuSeparator />
          <ChromeMenuItem shortcut={`${mod}Z`} disabled={!canUndo} onSelect={undo} closeOnClick={false}>
            撤销
          </ChromeMenuItem>
          <ChromeMenuItem shortcut={`⇧${mod}Z`} disabled={!canRedo} onSelect={redo} closeOnClick={false}>
            重做
          </ChromeMenuItem>
        </>
      )}
      <ChromeMenuSeparator />
      <ChromeMenuItem checked={keysOn} onSelect={() => usePreferences.getState().setLetterKeys(!keysOn)}>
        单键快捷键
      </ChromeMenuItem>
      <WheelZoomMenuItem />
      {flowing ? (
        <ChromeMenuItem checked={animateLines} onSelect={() => usePreferences.getState().setAnimateLines(!animateLines)}>
          线条动画
        </ChromeMenuItem>
      ) : null}
      {history.shown ? (
        <>
          <ChromeMenuSeparator />
          <ChromeMenuItem checked={history.open} onSelect={() => toggleVersionHistory()}>
            版本历史
          </ChromeMenuItem>
        </>
      ) : null}
    </ChromeMenu>
  );
}

/** The zoom readout's tooltip: what it opens, and the zoom keys. */
function ZoomTip({ mod, keysOn, wheelZooms }: { mod: string; keysOn: boolean; wheelZooms: boolean }) {
  const rows: [string, string][] = [
    ['适合窗口', keysOn ? `${mod}0 或 ⇧1` : `${mod}0`],
    ...(keysOn ? [['缩放到选区', '⇧2'] as [string, string]] : []),
    ['放大或缩小', `${mod}+ / ${mod}−`],
    ['以指针为中心缩放', wheelZooms ? '滚动或双指捏合' : `${mod}滚动或双指捏合`],
    ['平移', wheelZooms ? '按住右键或中键拖动' : '滚动或按住右键、中键拖动'],
  ];
  return (
    <span className="grid gap-0.5">
      <span>缩放与视图</span>
      {rows.map(([label, keys]) => (
        <span key={label} className="flex justify-between gap-3 text-tip-fg/70">
          <span>{label}</span>
          <span>{keys}</span>
        </span>
      ))}
    </span>
  );
}

/** “Go to section”: the board's titled sections, in reading order; nothing when it has none. */
function SectionItems() {
  const elements = useBoard((state) => state.board.content.elements);
  const sections = useMemo(() => titledSections(elements), [elements]);
  if (sections.length === 0) return null;
  return (
    <ChromeSubmenu label="跳转到分区">
      {sections.map((section) => (
        <ChromeMenuItem key={section.id} onSelect={() => goToSection(section.id)}>
          {section.text.trim()}
        </ChromeMenuItem>
      ))}
    </ChromeSubmenu>
  );
}
