// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 把「调整」说的那样东西带到眼前（露着的框里不动）。等什么、人动过就不带，规矩和文档、白板是同一份：editor-kit 的 `tune/arrive.ts`。
 * 这里只说网页占的地方怎么看、画面到了没有、哪些动静算人动过。不碰页面，test/html-arrive.test.mjs 直接用。
 */
import type { CommentsController } from '@openartifactsai/editor-kit';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { createArrival } from '@openartifactsai/editor-kit/tune/arrive';
import type { PageShown } from '@openartifactsai/runtime';
import type { Desk, Old } from './desk.ts';
import { arrivedAt, type Page, type Target } from './page.ts';

/**
 * 框里的手说的这几句是人在用网页。按了标记的不算：面板多半就是那一下打开的。眼前露着的变了（`seen`）也不算，我们自己滚过去它一样说。
 * 滚轮、键盘往上滚的，往下还没滚满一小截的，框里不说，这里不知道。
 */
const TOUCHED = /^(?:down|swiped|pressed|pointed)$/;

export interface PanelArrivalHost {
  layout: Pick<Chrome['layout'], 'get'>;
  page: Pick<Page, 'on' | 'box' | 'reveal' | 'shown' | 'file'>;
  pointing: Pick<Desk['pointing'], 'get' | 'subscribe'>;
  old: Pick<Old, 'get' | 'subscribe'>;
  comments: { store: Pick<CommentsController<string>['store'], 'subscribe'> };
  /** 开着的是哪一块。 */
  current(): string | null;
  /** 这一块说的那样东西在画面上的这一份里是哪一处；说不出是 `null`。 */
  targetOf(shown: PageShown, id: string): Target | null;
  frame(run: () => void): void;
}

export interface PanelArrival {
  /** 开着的那一块、停的地方可能变了就叫。 */
  look(): void;
  /** 块里现在画着哪一块。 */
  drawn(id: string | null): void;
  /** 人从面板去了别处。 */
  left(): void;
  stop(): void;
}

export function panelArrival({ layout, page, pointing, old, comments, current, targetOf, frame }: PanelArrivalHost): PanelArrival {
  const arrival = createArrival({
    room: () => {
      const { left, top, right, bottom } = page.box();
      return [left, top, right, bottom, layout.get().covered.bottom].join();
    },
    frame,
    there: () => arrivedAt(page) !== null,
  });
  let shown = '';
  const look = (): void => {
    const id = current();
    arrival.open(id);
    const next = id ? `${id} ${layout.get().dock}` : '';
    if (next === shown) return;
    shown = next;
    if (!id) return;
    arrival.bring(() => {
      const now = arrivedAt(page);
      const at = now && targetOf(now, id);
      if (at) void page.reveal(at, { bottom: layout.get().covered.bottom });
    });
  };
  let picked = pointing.get().picked?.id;
  const stops = [
    page.on('shown', arrival.changed),
    page.on('heard', ({ message }) => {
      if (TOUCHED.test(message.kind)) arrival.act();
    }),
    // 选了另一样，包括在贴身条上放大、缩小一圈；放下了、跟着文件挪了的不算。
    pointing.subscribe((state) => {
      const was = picked;
      picked = state.picked?.id;
      if (picked !== undefined && picked !== was) arrival.act();
    }),
    // 去看旧版本，去了一条批注：画面归那边。
    old.subscribe(({ n }) => {
      if (n !== null) arrival.act();
    }),
    comments.store.subscribe((state, before) => {
      if (state.active !== before.active && state.active !== null && !state.activeByItself) arrival.act();
    }),
  ];
  return {
    look,
    drawn: arrival.drawn,
    left: arrival.act,
    stop() {
      for (const stop of stops) stop();
      arrival.open(null);
    },
  };
}
