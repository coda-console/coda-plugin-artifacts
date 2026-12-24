// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 线程和留话框交给界面外框摆（`chrome.near`）：Mac 上贴着说的那样东西，iPhone 上从底下升起、让到键盘上面。
 * 组件在就是开着；外框收掉它（点旁边、Esc、开了别的层）时告诉 `onClose`，写了一半的话在批注的草稿里，不受影响。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Chrome, Near } from '../chrome/index.ts';
import { CommentsLayer } from './cds/layer.tsx';

/** 说的那样东西在哪（相对画这张卡片的那一层）。 */
export interface NearSpot { left: number; top: number; width: number; height: number }

export interface NearCardProps {
  chrome: Chrome;
  /** `null`：说的是整份，或没有东西可贴了。 */
  at: NearSpot | null;
  /** 说的是哪一样：换了才重新看有没有被盖住。 */
  about: string;
  onClose(): void;
  /** 触屏上卡片盖住了它 `by` 像素：编辑器把内容往上挪。 */
  reveal?(by: number): void;
  children(maxHeight: number): ReactNode;
}

/** 屏幕上边至少留出这么高（顶上那排名字牌）。 */
const TOP_CLEAR = 60;

/** 卡片最多多高：页面的六成，键盘上来时不超过看得见的那一截。 */
function useRoom(): number {
  const read = (): number => Math.round(Math.min(window.innerHeight * 0.6, (window.visualViewport?.height ?? window.innerHeight) - 24));
  const [room, setRoom] = useState(read);
  useEffect(() => {
    const change = (): void => setRoom(read());
    window.addEventListener('resize', change);
    window.visualViewport?.addEventListener('resize', change);
    return () => {
      window.removeEventListener('resize', change);
      window.visualViewport?.removeEventListener('resize', change);
    };
  }, []);
  return room;
}

export function NearCard({ chrome, at, about, onClose, reveal, children }: NearCardProps): ReactNode {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const marker = useRef<HTMLDivElement>(null);
  const latest = useRef({ onClose, reveal });
  latest.current = { onClose, reveal };
  const room = useRoom();

  const near = useMemo((): Near => ({
    anchor: () => {
      const box = marker.current?.getBoundingClientRect();
      return box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null;
    },
    content: (element) => {
      setHost(element);
      return () => setHost(null);
    },
    closed: () => latest.current.onClose(),
  }), []);

  useLayoutEffect(() => {
    // 窄的时候「全部批注」占着底下：先收掉，再去那一处。
    if (!chrome.layout.get().wide && chrome.state.get().block === 'comments') chrome.went();
    return () => {
      // 外框自己收掉的不用再收；那时开着的可能已经是别的层了。
      if (chrome.state.get().layer === 'near') chrome.near(null);
    };
  }, [chrome]);

  // 每画一遍：还没开着（刚出现，或刚被收掉又接着要说）就交出去，开着就让它跟着挪。
  useLayoutEffect(() => {
    if (chrome.state.get().layer !== 'near') chrome.near(near);
    else chrome.moved();
  });

  useEffect(() => {
    if (!host || !host.closest('.cc-touch')) return;
    let frame = 0;
    const check = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const spot = marker.current?.getBoundingClientRect();
        const card = host.parentElement?.getBoundingClientRect();
        if (!spot || !card) return;
        // 东西比留出来的地方还高时，只挪到它的上沿露在顶上。
        const by = Math.min(spot.bottom - card.top + 8, spot.top - TOP_CLEAR);
        if (by > 1) latest.current.reveal?.(by);
      });
    };
    const observer = new ResizeObserver(check);
    observer.observe(host);
    window.visualViewport?.addEventListener('resize', check);
    check();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.visualViewport?.removeEventListener('resize', check);
    };
  }, [host, about]);

  return (
    <>
      {at ? <div ref={marker} aria-hidden="true" data-near-spot="" style={{ position: 'absolute', ...at, pointerEvents: 'none', visibility: 'hidden' }} /> : null}
      {host
        ? createPortal(
            <CommentsLayer mark="data-comment-near-layer">
              <div className="cds-near" data-comment-card="">{children(room)}</div>
            </CommentsLayer>,
            host,
          )
        : null}
    </>
  );
}
