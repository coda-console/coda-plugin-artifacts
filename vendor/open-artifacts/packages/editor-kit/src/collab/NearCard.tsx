// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 线程和留话框交给界面外框摆（`chrome.near`）：Mac 上贴着说的那样东西，iPhone 上从底下升起、让到键盘上面。
 * 组件在就是开着；外框收掉它（点旁边、Esc、开了别的层）时告诉 `onClose`，写了一半的话在批注的草稿里，不受影响。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Chrome, Near, Rect } from '../chrome/index.ts';
import { stayCap } from '../chrome/place.ts';
import { CommentsLayer } from './cds/layer.tsx';

/** 说的那样东西在哪（相对画这张卡片的那一层）。 */
export interface NearSpot { left: number; top: number; width: number; height: number }

export interface NearCardProps {
  chrome: Chrome;
  /** `null`：说的是整份，或没有东西可贴了。 */
  at: NearSpot | null;
  /** 内容在另一个框里、位置要等它报来的才给：那一处在内容里的位置，内容整个挪了不算变。转屏以后等它变了再量一次。 */
  inside?: string;
  /** 说的是哪一样：换了才重新看有没有被盖住。 */
  about: string;
  /**
   * 能说几处的才给：是哪一份话（`of`），`at` 说的是列里哪几处（`list`）。同一份的列变了而卡片还开着（人去掉了一行），
   * 就留在原地，接着点第二个 `×` 不会点空。`list` 要和 `at` 一起变；新的位置还不知道时 `at` 给 `null`。
   */
  keep?: { of: string; list: string };
  onClose(): void;
  /** 触屏上卡片盖住了它 `by` 像素：编辑器把内容往上挪。滚好了再兑现的，滚完会再量一次，见 `lift`。 */
  reveal?(by: number): void | Promise<boolean>;
  /** 滚完还差 `by`（内容到头了）；负的是富余这么多，卡片变矮了、键盘收了。`top` 是卡片的上沿。 */
  lift?(by: number, top: number): void;
  /** 见 `Near` 里同名的三项。`stays`、`tall` 只看刚画出来那一次的。 */
  stays?: boolean;
  tall?: number;
  avoid?(): readonly Rect[];
  /** 停在底边那条的上面，不贴着 `at`；`at` 只用来看有没有盖住它。 */
  docked?: boolean;
  children(maxHeight: number): ReactNode;
}

/** 屏幕上边至少留出这么高（顶上那排名字牌）。 */
const TOP_CLEAR = 60;
/** 转屏以后量过一次，再等它换位置最多等多久，毫秒：内容在另一个框里的，新的位置晚一点才报来，头一次量的是转以前的。只再量一次，后面是人在滚。 */
const TURNED_MS = 1000;

/** 同一份话的列变了：东西换了地方，卡片照原来的地方摆，以后跟着新的那处一起挪。手机上从底下升起，不用管。 */
function useSteady(at: NearSpot | null, keep: NearCardProps['keep'], touch: boolean): { spot: NearSpot | null; held: boolean } {
  const last = useRef<{ of: string; list: string; shown: NearSpot; by: { left: number; top: number; width: number; height: number } | null } | null>(null);
  if (!at || !keep || touch) return { spot: at, held: false };
  const was = last.current?.of === keep.of ? last.current : null;
  const by = was && was.list !== keep.list ? { left: was.shown.left - at.left, top: was.shown.top - at.top, width: was.shown.width, height: was.shown.height } : was?.by ?? null;
  const shown = by ? { left: at.left + by.left, top: at.top + by.top, width: by.width, height: by.height } : at;
  last.current = { ...keep, shown, by };
  return { spot: shown, held: by !== null };
}

/** 卡片最多多高：页面的六成，键盘上来时不超过看得见的那一截。 */
function useRoom(stays?: boolean): number {
  const read = (): number => Math.round(Math.min(stays ? stayCap(window.innerHeight) : window.innerHeight * 0.6, (window.visualViewport?.height ?? window.innerHeight) - 24));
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

export function NearCard({ chrome, at, inside, about, keep, onClose, reveal, lift, stays, tall, avoid, docked, children }: NearCardProps): ReactNode {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const marker = useRef<HTMLDivElement>(null);
  /** 转屏以后量过了，等新的位置，到这时为止；再量一次的办法。 */
  const waits = useRef(-Infinity);
  const again = useRef<(() => void) | null>(null);
  const latest = useRef({ onClose, reveal, lift, avoid, docked });
  latest.current = { onClose, reveal, lift, avoid, docked };
  const room = useRoom(stays);
  const { spot, held } = useSteady(at, keep, host?.closest('.cc-touch') != null);
  const holds = useRef(held);
  holds.current = held;

  const near = useMemo((): Near => ({
    anchor: () => {
      const box = latest.current.docked ? null : marker.current?.getBoundingClientRect();
      return box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null;
    },
    content: (element) => {
      setHost(element);
      return () => setHost(null);
    },
    closed: () => latest.current.onClose(),
    holds: () => holds.current,
    ...(stays ? { stays, avoid: () => latest.current.avoid?.() ?? [] } : {}),
    ...(tall === undefined ? {} : { tall }),
  }), []);

  useLayoutEffect(() => {
    // 窄的时候「全部批注」占着底下：先收掉，再去那一处。
    if (!chrome.layout.get().wide && chrome.state.get().block === 'comments') chrome.went();
    return chrome.near(near);
  }, [chrome, near]);

  useLayoutEffect(() => chrome.moved());

  useEffect(() => {
    if (!host || !host.closest('.cc-touch')) return;
    let frame = 0;
    let gone = false;
    let wide = window.innerWidth;
    const measure = (): { by: number; top: number } | null => {
      const spot = marker.current?.getBoundingClientRect();
      const card = host.parentElement?.getBoundingClientRect();
      // 东西比留出来的地方还高时，只挪到它的上沿露在顶上。
      return spot && card ? { by: Math.min(spot.bottom - card.top + 8, spot.top - TOP_CLEAR), top: card.top } : null;
    };
    const check = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(async () => {
        const by = measure()?.by ?? 0;
        if (wide !== window.innerWidth) waits.current = performance.now() + TURNED_MS;
        wide = window.innerWidth;
        const there = by > 1 ? latest.current.reveal?.(by) : true;
        if (!latest.current.lift || (await there) === false || gone) return;
        const left = measure();
        if (left) latest.current.lift?.(left.by, left.top);
      });
    };
    const observer = new ResizeObserver(check);
    observer.observe(host);
    window.visualViewport?.addEventListener('resize', check);
    again.current = check;
    check();
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.visualViewport?.removeEventListener('resize', check);
      again.current = null;
    };
  }, [host, about]);

  useEffect(() => {
    if (performance.now() >= waits.current) return;
    waits.current = -Infinity;
    again.current?.();
  }, [inside]);

  return (
    <>
      {spot ? <div ref={marker} aria-hidden="true" data-near-spot="" style={{ position: 'absolute', ...spot, pointerEvents: 'none', visibility: 'hidden' }} /> : null}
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
