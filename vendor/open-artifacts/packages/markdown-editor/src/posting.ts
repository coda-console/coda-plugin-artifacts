// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 交一条新批注。它引着编辑器里的字，所以先等模块收下正文再建：助手听到批注时，读到的已经是它说的那份。不必等写回磁盘。
 * 等不到就不建，草稿还在，人再点一次就是重试。不碰页面。
 */
import type { CommentsCapability, CommentThread } from '@openartifactsai/runtime';
import { WORDS } from './choices.ts';
import { draftSlot, type Tracker } from './tracker.ts';

type Create = CommentsCapability['create'];

export interface PostingHost {
  /** 模块收下了编辑器里这份字；等不到回答 `false`。 */
  settled(): Promise<boolean>;
  /** 正在写的那条：还开着、收起来了（字还留着）、字删光了。 */
  draft(): 'open' | 'put away' | 'gone';
  /** 上面那句可能变了。 */
  subscribe(listener: () => void): () => void;
  /** 按现在的字给草稿里的一处建锚（{@link Tracker.anchorOf}）。 */
  anchorOf(slot: string): ReturnType<Tracker['anchorOf']>;
  create: Create;
}

export async function post(input: Parameters<Create>[0], { settled, draft, subscribe, anchorOf, create }: PostingHost): Promise<CommentThread> {
  // 等的时候人收掉了或清空了：不再建，不然它过一会儿自己冒出来。
  let stop = (): void => {};
  const left = new Promise<false>((done) => {
    stop = subscribe(() => {
      if (draft() !== 'open') done(false);
    });
  });
  const taken = await Promise.race([settled(), left]).finally(() => stop());
  if (!taken) throw new Error(draft() === 'gone' ? WORDS.dropped : WORDS.untaken);
  // 等的时候引着的字可能挪过：每一处的锚都按交的这一刻建。
  const now = (anchor: string): string => (anchor === '' ? null : anchorOf(draftSlot(anchor))) ?? anchor;
  const { anchor, places } = input;
  return create({ ...input, anchor: now(anchor), ...(places ? { places: places.map((one) => ({ ...one, anchor: now(one.anchor) })) } : {}) });
}
