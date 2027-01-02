// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 一句话说着哪几处：写话的卡片、留下的批注头上，一处一行。 */
import { useState, type ReactNode } from 'react';
import { Icon } from './cds/cds.tsx';
import type { CommentsController, Draft } from './comments.ts';
import type { Place } from './places.ts';

/** 超过这么多行先折着。 */
const LINES = 3;

/** 按在这几颗上不抢走打字的焦点。 */
const keepFocus = (event: { preventDefault(): void }): void => event.preventDefault();

/** 点一行带人去那一处，`go` 给了的同时叫它；`drop` 给了的，每行能去掉。 */
export function PlaceLines<A>({ comments, places, go, drop }: { comments: CommentsController<A>; places: readonly Place<A>[]; go?(id: string): void; drop?(id: string): void }): ReactNode {
  const [all, setAll] = useState(false);
  const shown = all ? places : places.slice(0, LINES);
  return (
    <div className="cds-places" data-place-lines="">
      {shown.map(({ id, anchor }) => {
        const label = comments.labelOf(anchor);
        const lost = comments.picks?.many.gone?.(anchor) === true;
        return (
          <div key={id} className="cds-place" data-place-line={id} data-place-lost={lost ? '' : undefined}>
            <button type="button" className="cds-place-go" data-place-go="" title={label} disabled={lost} onMouseDown={keepFocus} onClick={() => { go?.(id); comments.adapter.reveal?.(anchor); }}>
              {label}
            </button>
            {lost ? <span className="cds-place-lost">已经没了</span> : null}
            {drop ? (
              <button type="button" className="cds-place-drop" aria-label={`去掉 ${label}`} data-place-drop="" onMouseDown={keepFocus} onClick={() => drop(id)}>
                <Icon name="X" size="sm" />
              </button>
            ) : null}
          </div>
        );
      })}
      {places.length > LINES ? (
        <button type="button" className="cds-talk-link cds-place-more" data-place-more="" aria-expanded={all} onMouseDown={keepFocus} onClick={() => setAll(!all)}>
          {all ? '收起' : `还有 ${places.length - LINES} 处`}
        </button>
      ) : null}
    </div>
  );
}

/** 引着几个字的标题（`便签「…」里的「下周三」`）：放不下时先截前面，要紧的是后面引的那几个。 */
function What({ label }: { label: string }): ReactNode {
  const at = label.endsWith('」') ? label.lastIndexOf('里的「') : -1;
  return at > 0 ? <span className="cds-places-what" data-quote=""><span>{label.slice(0, at)}</span><span>{label.slice(at)}</span></span> : <span className="cds-places-what">{label}</span>;
}

/** 写话的卡片最上面：说的是什么，和一颗 `再指一处`。 */
export function PlacesHead<A>({ comments, draft, go }: { comments: CommentsController<A>; draft: Draft<A>; go?(id: string): void }): ReactNode {
  const { picks } = comments;
  const { places } = draft;
  const more = picks !== null && !draft.mark && picks.many.more(places.map((one) => one.anchor));
  return (
    <div className="cds-places-head">
      <div className="cds-places-top">
        <What label={places.length > 1 ? `说的是 ${places.length} 处` : comments.labelOf(draft.anchor)} />
        {more ? (
          <button type="button" className="cds-talk-link cds-place-add" data-place-add="" onMouseDown={keepFocus} onClick={() => picks.begin()}>
            再指一处
          </button>
        ) : null}
      </div>
      {places.length > 1 ? <PlaceLines comments={comments} places={places} {...(go ? { go } : {})} drop={(id) => picks?.drop(id)} /> : null}
    </div>
  );
}
