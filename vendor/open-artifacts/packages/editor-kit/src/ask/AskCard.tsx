// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」那张卡片，两种大小：从底边开的露出整张词表，「说一句」的只有一行最常用的。输入框、先记下、`↑` 都是批注现在那个。
 *
 * 手正按着时东西不能换掉、键盘不能收，不然那一下落空：除了输入框，按下都不抢焦点；按钮里的字不接鼠标；词按编号留着原来那颗。
 */
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import type { Chrome, Rect } from '../chrome/index.ts';
import { CommentComposer, type AgentBadge } from '../collab/CommentViews.tsx';
import { PlacesHead } from '../collab/PlaceLines.tsx';
import { useNearChrome } from '../collab/list-host.ts';
import { NearCard } from '../collab/NearCard.tsx';
import type { AskDesk, AskSize, AskSubject } from './ask.ts';
import { ASK_CSS } from './styles.ts';
import { pieces, WHOLE_ASKS, type Ask, type AskLine } from './table.ts';

/** 「说一句」、iPhone 打着字时，一行摆几个词。 */
const FEW = 4;
/** 底边那张最高多少。 */
export const ASK_TALL = 340;

const keepFocus = (event: MouseEvent): void => {
  if (!(event.target as Element).closest('textarea')) event.preventDefault();
};

/** 一行最常用的：每行的头一个，不够再取第二个；亮着的一定在。 */
export function fewOf(lines: readonly AskLine[], lit: readonly Ask[]): Ask[] {
  const out: Ask[] = [];
  for (let i = 0; out.length < FEW && lines.some(({ words }) => words.length > i); i += 1) {
    for (const { words } of lines) if (words[i] && out.length < FEW) out.push(words[i]!);
  }
  for (const word of lit) {
    if (out.some(({ id }) => id === word.id)) continue;
    const same = out.findIndex((one) => one.row === word.row && !lit.some(({ id }) => id === one.id));
    const at = same >= 0 ? same : out.findLastIndex((one) => !lit.some(({ id }) => id === one.id));
    if (at >= 0) out[at] = word;
    else out.push(word);
  }
  return out;
}

export interface AskCardProps<A> {
  ask: AskDesk<A>;
  size: AskSize;
  subject: AskSubject<A>;
  agent: AgentBadge;
  touch: boolean;
  onClose(): void;
  /** 说的是谁底下再多的一行（{@link CommentPinsProps.over}）：交出去会带上的。两种大小都有。 */
  over?: ReactNode;
  /** 点了说着的哪一行。 */
  onPlace?(id: string): void;
}

export function AskCard<A>({ ask, size, subject, agent, touch, onClose, over, onPlace }: AskCardProps<A>): ReactNode {
  const { comments, table, whole, circle } = ask.host;
  const { anchor, others, kind, name } = subject;
  const text = comments.store((s) => s.drafts[comments.wordsIndex(s, anchor, others)]?.text ?? '');
  const busy = comments.store((s) => s.writing.includes('new'));
  ask.store((s) => s.pressed);
  /** 一句话能说几处的，小号头上是那几行和「再指一处」。 */
  const writing = comments.store((s) => (size === 'small' && comments.picks ? s.open : null));
  const handing = ask.store((s) => s.going !== null);
  const wrong = ask.store(() => ask.wrongAt(anchor, others));
  const [typing, setTyping] = useState(false);
  const [focused, setFocused] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const fade = (): void => {
    const box = list.current;
    box?.toggleAttribute('data-more', box.scrollHeight - box.clientHeight - box.scrollTop > 6);
  };
  // 高矮刚变就摆好，不等下一帧：不然先在旧地方闪一下。
  const chrome = useNearChrome();
  useLayoutEffect(() => chrome?.moved());
  useLayoutEffect(() => {
    fade();
    const box = list.current;
    if (!box) return;
    const seen = new ResizeObserver(fade);
    seen.observe(box);
    return () => seen.disconnect();
  });

  const full = size === 'full';
  const short = touch && focused;
  const lines = ask.rowsOf(subject);
  const { lit, off, body } = ask.read(text, subject);
  const typed = typing ? table.typingOf(text) : '';
  const row = typed ? table.match(typed) : !full || short ? fewOf(lines.map((line) => ({ ...line, words: line.words.filter((one) => !ask.idle(one, subject)) })), lit.filter((one) => ask.fits(one, subject))) : null;
  const sendable = comments.canSendToAgent() && agent.available;
  const press = (word: Ask): void => {
    ask.press(word, subject, typed);
    setTyping(false);
  };
  const Word = (word: Ask, title?: string): ReactNode => (
    <button key={word.id} disabled={ask.idle(word, subject) && !lit.some(({ id }) => id === word.id)} type="button" className="ask-word" data-word={word.id} data-pick={word.back === 'pick' ? '' : undefined} aria-pressed={lit.some(({ id }) => id === word.id)} title={title} onClick={() => press(word)}>
      <span>{word.title}</span>
    </button>
  );
  return (
    <div
      className="ask" role="dialog" aria-label="请助手做" data-size={size} data-touch={touch ? '' : undefined} data-dim={off.length > 0 ? '' : undefined}
      onMouseDown={keepFocus}
      onFocus={(event) => setFocused((event.target as Element) === field.current)}
      onBlur={() => {
        if (!document.hasFocus()) return; // 切到别的窗口，回来接着写
        setFocused(false);
        setTyping(false);
      }}
    >
      <style>{ASK_CSS}</style>
      <div className="ask-head">
        {writing ? <div className="ask-places">{over}<PlacesHead comments={comments} draft={writing} {...(onPlace ? { go: onPlace } : {})} /></div> : <><span>说的是</span><b title={name}>{name}</b></>}
        {full && !comments.isWholeAnchor(anchor) ? <button type="button" className="ask-link" data-do="whole" onClick={() => ask.host.select(comments.wholeArtifact()!)}>换成{whole}</button> : null}
        {writing ? null : <i />}
        {circle ? <button type="button" className="ask-link" data-do="circle" onClick={() => ask.circle(size)}>{kind === 'area' ? '重圈' : '圈一块'}</button> : null}
        {full || touch ? <button type="button" className="ask-shut" data-do="shut" aria-label="关闭" onClick={onClose}><svg viewBox="0 0 14 14"><path d="M2 2l10 10M12 2L2 12" /></svg></button> : null}
      </div>
      {full && over ? <div className="ask-over-line">{over}</div> : null}
      {full && !short && sendable ? (
        <div className="ask-big">
          {(['see', 'dials'] as const).map((which) => <button key={which} type="button" data-do={which} disabled={busy} onClick={() => void ask.submit(subject, WHOLE_ASKS[which], { send: true })}>{WHOLE_ASKS[which]}</button>)}
        </div>
      ) : null}
      {row ? (row.length > 0 ? <div className="ask-line">{row.map((word) => Word(word, `${word.rowTitle}：${word.title}`))}</div> : null) : lines.length > 0 ? (
        <div className="ask-list" ref={list} onScroll={fade}>
          {lines.map(({ name: id, title, description, words }) => (
            <div className="ask-row" key={id} data-row={id}><span title={description}>{title}</span><div>{words.map((word) => Word(word))}</div></div>
          ))}
        </div>
      ) : null}
      <div className="ask-write" onInput={() => setTyping(true)}>
        <CommentComposer
          comments={comments} agent={agent} anchor={anchor} {...(others?.length ? { others } : {})} onCancel={onClose}
          card={{
            field, rests: full, blocked: off.length > 0 && body === '', handing,
            overlay: off.length > 0 ? <Dim field={field} text={text} says={off.map(({ say }) => say)} /> : null,
            submit: (words, how) => void ask.submit(subject, words, how),
          }}
        />
      </div>
      {off.length > 0 ? <p className="ask-note" role="status">这样东西没有这一项</p> : null}
      {wrong ? <p className="ask-note" role="alert" data-wrong="">{wrong}</p> : null}
    </div>
  );
}

/** 照输入框里的字原样再画一遍，用不上的那几截是灰的；底下输入框自己的字这时候是透明的。 */
function Dim({ field, text, says }: { field: RefObject<HTMLTextAreaElement | null>; text: string; says: readonly string[] }): ReactNode {
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [box, copy] = [field.current, inner.current];
    if (!box || !copy) return;
    const { font, letterSpacing, padding } = getComputedStyle(box);
    Object.assign(copy.style, { font, letterSpacing, padding, width: `${box.clientWidth}px` });
    const follow = (): void => void (copy.style.transform = `translateY(${-box.scrollTop}px)`);
    follow();
    box.addEventListener('scroll', follow);
    return () => box.removeEventListener('scroll', follow);
  });
  return <div className="ask-dim" aria-hidden="true"><div ref={inner}>{pieces(text).map((one, i) => (says.includes(one.trim()) ? <s key={i}>{one}</s> : one))}</div></div>;
}

export interface AskCornerProps<A> {
  ask: AskDesk<A>;
  chrome: Chrome;
  agent: AgentBadge;
  touch: boolean;
  /** 要让开的：说的那样东西、看得见的标记。 */
  avoid(): readonly Rect[];
  /** 说的是谁底下再多的一行（{@link AskCardProps.over}）。画的时候叫。 */
  over?(subject: AskSubject<A>): ReactNode;
}

/** 从底边开的那张，停在底边那条的上面。 */
export function AskCorner<A>({ ask, chrome, agent, touch, avoid, over }: AskCornerProps<A>): ReactNode {
  const full = ask.store((s) => s.full);
  if (!full) return null;
  return (
    <NearCard chrome={chrome} at={null} about="ask" onClose={ask.close} stays tall={ASK_TALL} avoid={avoid} docked>
      {() => <AskCard ask={ask} size="full" subject={full} agent={agent} touch={touch} onClose={ask.close} over={over?.(full)} />}
    </NearCard>
  );
}
