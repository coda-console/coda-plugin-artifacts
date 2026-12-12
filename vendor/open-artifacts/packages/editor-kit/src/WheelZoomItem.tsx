// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * The "Scroll to zoom" menu row the canvases share (see wheel-zoom.ts), and
 * a hook for views that word their hints by it.
 */

import { useSyncExternalStore, type ReactNode } from 'react';
import { ChromeMenuItem } from './chrome.tsx';
import { MOD } from './keys.ts';
import { onWheelZoomsChange, setWheelZooms, wheelZooms } from './wheel-zoom.ts';

/** Whether a plain wheel zooms, kept current. */
export function useWheelZooms(): boolean {
  return useSyncExternalStore(onWheelZoomsChange, wheelZooms, () => false);
}

/** A checked row that turns "滚动缩放" on and off. */
export function WheelZoomMenuItem({ disabled, closeOnClick }: { disabled?: boolean; closeOnClick?: boolean }): ReactNode {
  const on = useWheelZooms();
  return (
    <ChromeMenuItem
      checked={on}
      disabled={disabled}
      closeOnClick={closeOnClick}
      title={`无需按住 ${MOD.replace(/\+$/, '')}，滚动鼠标滚轮即可在指针处缩放。触控板双指滚动也会缩放。`}
      description="按住鼠标右键拖动以平移"
      onSelect={() => setWheelZooms(!on)}
    >
      滚动缩放
    </ChromeMenuItem>
  );
}
