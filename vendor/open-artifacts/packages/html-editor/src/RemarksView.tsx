// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画在网页外面的部分：贴着那一处出的线程、留话框，和全部批注。卡片和列表是 editor-kit 的，和白板、文档同一套；标记画在框里（remarks.ts）。 */
import { ASK_TALL, AskCard, AskCorner, StripsView, type Strips } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome, Rect as Box } from '@openartifactsai/editor-kit/chrome';
import { AllComments, CommentComposer, CommentsLayer, GoneCard, NearCard, ThreadCard, useNearChrome } from '@openartifactsai/editor-kit/react';
import { useEffect, type ReactNode } from 'react';
import type { PageAsk, StripPlaces } from './ask.ts';
import type { Old } from './desk.ts';
import type { Page, Rect } from './page.ts';
import { NOTES, WHOLE, type Remarks } from './remarks.ts';
import { useWatched } from './watch.ts';

const EDGE = 4;
/** 那一处露着的一截；滚出去的贴在那一头的边上。 */
function shown({ x, y, width, height }: Rect, page: Page): { left: number; top: number; width: number; height: number } {
  const around = page.box();
  const clamp = (value: number, from: number, to: number): number => Math.min(Math.max(value, from + EDGE), to - EDGE);
  const [left, top] = [clamp(x, around.left, around.right), clamp(y, around.top, around.bottom)];
  return { left, top, width: Math.max(1, clamp(x + width, around.left, around.right) - left), height: Math.max(1, clamp(y + height, around.top, around.bottom) - top) };
}

function Card({ remarks, page, ask, touch }: { remarks: Remarks; page: Page; ask: PageAsk; touch: boolean }): ReactNode {
  const { comments } = remarks;
  const chrome = useNearChrome();
  const { agent } = useWatched(remarks.state);
  const { at, place } = useWatched(remarks.spot);
  const draft = comments.store((s) => s.draft);
  const open = comments.store((s) => s.open);
  const adding = comments.store((s) => s.adding);
  const draftMark = comments.store((s) => s.draftMark);
  const thread = comments.store((s) => (s.draft === null && s.active ? s.threads.find((one) => one.id === s.active) : undefined));
  // 开着的那条在别处删掉了：说一声，写了一半的话还看得见。
  const gone = comments.store((s) => (s.draft === null && s.gone && !comments.isWhole(s.gone) ? s.gone : null));
  // 整个网页的，由列表那边画。
  const about = draft ? open!.id : thread && !comments.isWhole(thread) ? thread.id : gone?.id;
  // 转屏了：先挪回去，留话框摆好以后再看盖没盖住。
  useEffect(() => {
    let wide = window.innerWidth;
    const turned = (): void => {
      if (wide !== window.innerWidth) remarks.lower();
      wide = window.innerWidth;
    };
    window.addEventListener('resize', turned);
    return () => window.removeEventListener('resize', turned);
  }, [remarks]);
  // 说得出在哪再出来，不先停在右上又跳过去。
  if (!chrome || !about || adding || (!gone && at === undefined)) return null;
  const near = at && !gone ? shown(at, page) : null;
  const { left, top } = page.box();
  return (
    <NearCard
      key={about}
      chrome={chrome}
      at={near}
      inside={at ? `${Math.round(at.x - left)} ${Math.round(at.y - top)}` : ''}
      about={`${about} ${place ?? ''}`} // 说着几处的，换了一处要重新看盖没盖住
      {...(draft ? { keep: { of: open!.id, list: [place, ...open!.places.map((one) => one.id)].join() }, tall: ASK_TALL } : {})}
      onClose={remarks.dismiss}
      reveal={(by) => (near ? remarks.clear(near.top + near.height - by) : undefined)}
      lift={(by, top) => remarks.raise(Math.min(by, page.box().bottom - top), top)} // 网页的底边不离开留话框，不露出一条底
    >
      {(maxHeight) => (gone ? (
        <GoneCard comments={comments} thread={gone} maxHeight={maxHeight} />
      ) : thread ? (
        <ThreadCard comments={comments} agent={agent} thread={thread} state="ok" maxHeight={maxHeight} />
      ) : (
        <>
          {/* 回助手那一问的、看旧版本时的是平常那个框；别的带一颗「请助手做」。 */}
          {ask.refusal() === null && draftMark === null
            ? <AskCard ask={ask} size="small" subject={ask.host.of(open!.anchor, open!.places.slice(1).map((one) => one.anchor))} agent={agent} touch={touch} onClose={() => comments.store.getState().setDraft(null)} />
            : <CommentComposer comments={comments} agent={agent} anchor={draft!} />}
          {remarks.notes(open!.places.map((one) => one.anchor)).map((one) => <div key={one} className="cds-talk-said" data-comment-note="">{one}</div>)}
        </>
      ))}
    </NearCard>
  );
}

export interface RemarksViewProps {
  remarks: Remarks;
  page: Page;
  old: Old;
  ask: PageAsk;
  strips: Strips;
  places: StripPlaces;
  chrome: Chrome;
  touch: boolean;
}

export function RemarksView({ remarks, page, old, ask, strips, places, chrome, touch }: RemarksViewProps): ReactNode {
  const { comments } = remarks;
  const { agent, hidden } = useWatched(remarks.state);
  // 网页默认不画标记；人自己要的「指出来」照画紫框，关过眼睛的才不画。
  const shut = hidden && remarks.shut();
  const away = useWatched(old).n !== null;
  useWatched(places); // 小条贴着的那几处挪了，重摆
  useWatched(remarks.spot);
  /** 大号卡片要让开的：说着的那一处。 */
  const avoid = (): Box[] => {
    const at = remarks.spot.get().at;
    return at ? [{ x: at.x, y: at.y, w: at.width, h: at.height }] : [];
  };
  return (
    <>
      {away ? null : (
        <CommentsLayer mark="data-hp-cards">
          <Card remarks={remarks} page={page} ask={ask} touch={touch} />
        </CommentsLayer>
      )}
      <StripsView ask={ask} strips={strips} chrome={chrome} touch={touch} rectOf={places.rectOf} away={away || chrome.state.get().block === 'tune'} hidden={shut} />
      <AskCorner ask={ask} chrome={chrome} agent={agent} touch={touch} avoid={avoid} />
      <AllComments
        comments={comments}
        agent={agent}
        words={WHOLE}
        note={(thread) => remarks.notes(remarks.placesOf(thread)).find((one) => one !== NOTES.drawn) ?? null}
        lost={remarks.lost}
      />
    </>
  );
}
