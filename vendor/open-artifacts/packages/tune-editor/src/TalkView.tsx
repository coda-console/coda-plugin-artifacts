// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画出来的部分：贴着那一行的线程和留话框、全部批注。卡片和列表是 editor-kit 的；行尾的标记在 list.ts。 */
import { AllComments, CommentComposer, CommentsLayer, GoneCard, NearCard, ThreadCard, useNearChrome } from '@openartifactsai/editor-kit/react';
import { Toaster, TooltipProvider } from '@openartifactsai/ui';
import type { CommentThread } from '@openartifactsai/runtime';
import type { ReactNode } from 'react';
import type { Talk } from './talk.ts';

const WORDS = { whole: '整份参数', say: '对整份参数说一句' };
const GONE = '参数已经不在了';

function OpenCard({ talk, scroll }: { talk: Talk; scroll(by: number): void }): ReactNode {
  const { comments, layout } = talk;
  const { spot, agent } = layout();
  const chrome = useNearChrome();
  const draft = comments.store((s) => s.draft);
  const thread = comments.store((s) => (s.draft === null && s.active ? s.threads.find((one) => one.id === s.active) : undefined));
  // 开着的那条在别处删掉了：说一声，写了一半的话还看得见。整份的由列表那边画。
  const gone = comments.store((s) => (s.draft === null && s.gone && !comments.isWhole(s.gone) ? s.gone : null));
  const writing = draft !== null && draft !== '';
  if (!chrome || !(writing || gone || (thread && !comments.isWhole(thread)))) return null;
  const { store } = comments;
  const close = (): void => (writing ? store.getState().setDraft(null) : gone ? store.getState().dismissGone() : store.getState().setActive(null));
  const about = writing ? draft : (gone ?? thread!).id;
  return (
    <NearCard key={about} chrome={chrome} at={spot} about={about} onClose={close} reveal={scroll}>
      {(maxHeight) =>
        gone ? (
          <GoneCard comments={comments} thread={gone} maxHeight={maxHeight} />
        ) : writing ? (
          <CommentComposer comments={comments} agent={agent} anchor={draft} />
        ) : (
          <ThreadCard comments={comments} agent={agent} thread={thread!} state={talk.gone(thread!) ? 'orphaned' : 'ok'} maxHeight={maxHeight} />
        )
      }
    </NearCard>
  );
}

export function TalkView({ talk, away, scroll }: { talk: Talk; /** 正在看旧版本：卡片说的是现在的，收起来。 */ away: boolean; scroll(by: number): void }): ReactNode {
  const { comments, layout } = talk;
  const agent = layout((s) => s.agent);
  const note = (thread: CommentThread): string | null => (talk.gone(thread) ? GONE : null);
  return (
    <TooltipProvider>
      {away ? null : (
        <CommentsLayer className="tn-cards" mark="data-comments-layer">
          <OpenCard talk={talk} scroll={scroll} />
        </CommentsLayer>
      )}
      <AllComments comments={comments} agent={agent} top={8} bottom="calc(12px + env(safe-area-inset-bottom, 0px))" words={WORDS} note={note} />
      <Toaster />
    </TooltipProvider>
  );
}
