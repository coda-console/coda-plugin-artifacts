// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本的控制器（version-viewer.ts）接到外框（chrome/index.ts）上：名字那一层里的列表、看旧版本时底边换成的那一条。
 * 白板和文档共用，各自的 `chrome/versions.ts` 里只剩：
 *   export const connectVersions = (chrome: Chrome) => connectVersionViewer(chrome, viewer);
 *
 * 接口没有位置放的两样，由编辑器办：读不出来的那句话（`store` 的 `error`）画在内容的位置上，条上只写「读不出来」；
 * 「恢复这一样」「恢复这一段」是选中条上的一颗，看着旧版本时（`viewing` 不空）才交，点了叫 `viewer.restorePart(…)`。
 */
import type { Chrome, Review, Versions } from '../chrome/index.ts';
import { versionTime, versionTitle, type VersionViewer, type VersionViewerState } from './version-viewer.ts';

type Viewer = Pick<VersionViewer<unknown, unknown, never>, 'show' | 'older' | 'newer' | 'now' | 'compare' | 'restore' | 'refresh' | 'unlit'> & {
  readonly store: { getState(): VersionViewerState<unknown, unknown>; subscribe(watcher: () => void): () => void };
};

/** Coda Artifacts: 这种格式能不能和现在比、能不能回到旧版本；不写是能。 */
export interface Can { compare?: boolean; restore?: boolean }

/** 底边那一条；在看现在的就没有。 */
export function reviewOf(viewer: Viewer, can: Can = {}): Review | null {
  const { viewing, hasOlder, hasNewer, content, error, comparing, differences, restoring } = viewer.store.getState();
  if (!viewing) return null;
  const note = error !== null ? '读不出来' : comparing ? viewer.unlit() : null; // 读不出来的没得比
  return {
    label: versionTitle(viewing),
    ...(note === null ? {} : { note }),
    ...(hasOlder ? { prev: () => void viewer.older() } : {}),
    ...(hasNewer ? { next: () => void viewer.newer() } : {}),
    // 没读到、和现在一样的，没得比；已经开着的总能关。
    ...(can.compare === false ? {} : { compare: { on: comparing, disabled: !comparing && (content === null || differences.length === 0), toggle: () => viewer.compare() } }),
    ...(can.restore === false ? {} : { restore: () => void viewer.restore(), restoring }),
    leave: () => viewer.now(),
  };
}

/** 名字那一层里的列表，第一行就是现在；宿主不留版本、还没读到就没有。 */
export function versionsOf(viewer: Viewer): Versions | null {
  const { versions, viewing } = viewer.store.getState();
  if (versions.length === 0) return null;
  // 夹在一条中间的那一版（批注那里来的），亮着的是包着它的那一行。
  const row = viewing && versions.findLast(({ n }) => n >= viewing.n);
  return {
    rows: versions.map(({ n, at, who, what }) => ({ id: String(n), time: versionTime(at), who, ...(what === '' ? {} : { what }) })),
    current: row ? String(row.n) : null,
    view(id) {
      if (id === null || Number(id) === viewer.store.getState().versions[0]?.n) viewer.now();
      else void viewer.show(Number(id));
    },
  };
}

/** 接上：变了才重交；点开名字那一层时重新读一遍列表。回答拆掉（不替编辑器回到现在，那是 `viewer.stop()`）。 */
export function connectVersionViewer(chrome: Pick<Chrome, 'review' | 'versions' | 'state'>, viewer: Viewer, can: Can = {}): () => void {
  /** 函数不进这个比较：它们叫的都是同一个控制器，只有「有没有」要紧。 */
  const drawn = (value: object | null): string => JSON.stringify(value, (key, one: unknown) => (typeof one === 'function' ? key : one));
  const handing = <T extends Review | Versions>(read: () => T | null, hand: (value: T | null) => void): (() => void) => {
    let last = drawn(null);
    return () => {
      const value = read();
      const next = drawn(value);
      if (next === last) return;
      last = next;
      hand(value);
    };
  };
  const review = handing(() => reviewOf(viewer, can), (value) => chrome.review(value));
  const versions = handing(() => versionsOf(viewer), (value) => chrome.versions(value));
  const hand = (): void => {
    versions();
    review();
  };
  let open = chrome.state.get().layer === 'name';
  const offs = [
    viewer.store.subscribe(hand),
    chrome.state.subscribe(({ layer }) => {
      const was = open;
      open = layer === 'name';
      if (open && !was) void viewer.refresh();
    }),
  ];
  hand();
  return () => {
    for (const off of offs) off();
    chrome.review(null);
    chrome.versions(null);
  };
}
