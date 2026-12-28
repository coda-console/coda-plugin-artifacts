// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 画小条，和助手指出来的几处（紫框紫字）。和批注的标记同一层；眼睛关了标记，小条还在（它是「我刚才交的事」，不是标记）。
 *
 * 手正按着小条时什么都不换、不挪、不收，等松了手：不然那一下点按落空。鼠标停在上面时也不挪。
 */
import { useEffect, useLayoutEffect, useReducer, useRef, type ReactNode } from 'react';
import type { CommentThread } from '@openartifactsai/runtime';
import type { Chrome, Rect } from '../chrome/index.ts';
import { CommentsLayer } from '../collab/cds/layer.tsx';
import type { AskDesk } from './ask.ts';
import { STRIP_CSS } from './styles.ts';
import { askedIn, placeStrip, type Spot, type StripAct } from './strip.ts';
import type { Strip, Strips } from './strips.ts';

const ACTS: Record<StripAct, string> = { withdraw: '撤回', see: '看第一处', pick: '挑一个', dials: '拨一拨', back: '回到这条之前' };
/** 外框里会压着它的：提示、撤销、选中条、卡片、层。 */
const OVER = '.cc-hint,.cc-notice,.cc-undo,.cc-pop,.cc-near,.cc-layer';
/** 松手以后，等那一下点按办完再刷新。 */
const LIFTED_MS = 60;

export interface StripsViewProps<A> {
  ask: AskDesk<A>;
  strips: Strips;
  chrome: Chrome;
  touch: boolean;
  /** 说的那样东西在页面的哪儿；整份的、找不到的是 `null`。 */
  rectOf(thread: CommentThread): Rect | null;
  /** 看着旧版本、正试着面板的效果：都不画。 */
  away: boolean;
  /** 眼睛关着：紫框紫字也不画。 */
  hidden: boolean;
}

export function StripsView<A>({ ask, strips, chrome, touch, rectOf, away, hidden }: StripsViewProps<A>): ReactNode {
  const { withdrawing } = strips.store();
  const { active, draft } = ask.host.comments.store();
  const full = ask.store((s) => s.full);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const layer = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);
  const wide = useRef(new Set<string>());
  const shown = useRef<readonly Strip[]>([]);
  if (!pressing.current) shown.current = away ? [] : strips.shown();
  const sees = away || hidden ? [] : strips.sees().filter((one) => rectOf(one));

  const { block, away: slid } = chrome.state.get();
  // 窄处一次只摆一层：批注卡片、留话框、调整、列表开着，小条先让开。
  const yields = (touch && slid) || ((touch || !chrome.layout.get().wide) && (active !== null || block !== null || (draft !== null && !full)));

  const places = useRef(new Map<string, { sig: string; at: Spot }>());
  const layout = useRef(() => {});
  layout.current = () => {
    const root = layer.current;
    if (!root) return;
    const page = root.ownerDocument;
    const home = root.getBoundingClientRect();
    const local = (one: Element | Rect): Spot => {
      const { x, y, w, h } = 'getBoundingClientRect' in one ? (({ x: left, y: top, width, height }) => ({ x: left, y: top, w: width, h: height }))(one.getBoundingClientRect()) : one;
      return { x: x - home.x, y: y - home.y, w, h };
    };
    const { covered } = chrome.layout.get();
    const room = { x: covered.left + 8, y: covered.top + 6, w: home.width - covered.left - covered.right - 16, h: home.height - covered.top - covered.bottom - 12 };
    const busy = [...page.querySelectorAll<HTMLElement>(`.ca-chrome :is(${OVER}${touch && !full ? ',.cc-plus' : ''})`)]
      .filter((one) => one.offsetWidth > 0 && getComputedStyle(one).visibility !== 'hidden' && getComputedStyle(one).opacity !== '0').map(local);
    if (touch && full) {
      const card = page.querySelector('.ca-chrome .cc-near');
      if (card) room.h = Math.min(room.h, local(card).y - 6 - room.y);
    }
    const nodes = [...root.querySelectorAll<HTMLElement>('.ask-strip')];
    for (const one of [...shown.current].reverse()) {
      const node = nodes.find(({ dataset }) => dataset.thread === one.thread.id);
      if (!node) continue;
      node.style.maxWidth = `${Math.min(touch ? 480 : 720, room.w)}px`;
      const about = rectOf(one.thread);
      const { offsetWidth: w, offsetHeight: h } = node;
      let at = placeStrip({ w, h, about: about && local(about), room, busy });
      const was = places.current.get(one.thread.id);
      const sig = [one.says.state, w, h, room.x, room.w, Math.round(room.y + room.h)].join();
      // 正要点它的时候不挪；被提示顶上去过，提示走了也不掉下来。
      const near = was && Math.round(was.at.x) === Math.round(at.x) && was.at.y < at.y && at.y - was.at.y < 60;
      if (was && (pressing.current || (was.sig === sig && (node.matches(':hover') || near) && placeStrip({ w, h, about: null, room: { ...was.at }, busy }).y === was.at.y))) at = { ...was.at, w, h };
      places.current.set(one.thread.id, { sig, at });
      node.style.left = `${Math.round(at.x)}px`;
      node.style.top = `${Math.round(at.y)}px`;
      busy.push(at);
    }
    // 紫字摆在框的上面；和别的紫字撞上了就换到下面。
    const used: Spot[] = [];
    for (const node of root.querySelectorAll<HTMLElement>('.ask-see')) {
      const found = sees.find(({ id }) => id === node.dataset.see);
      const rect = found && rectOf(found);
      if (!rect) continue;
      const [frame, label] = [node.firstElementChild as HTMLElement, node.lastElementChild as HTMLElement];
      const box = local(rect);
      Object.assign(frame.style, { left: `${box.x - 3}px`, top: `${box.y - 3}px`, width: `${box.w + 6}px`, height: `${box.h + 6}px` });
      const { offsetWidth: w, offsetHeight: h } = label;
      const x = Math.min(Math.max(room.x, box.x - 3), room.x + room.w - w);
      const up = Math.max(room.y, box.y - h - (touch ? -4 : 5));
      const free = (y: number): boolean => !used.some((one) => x < one.x + one.w && one.x < x + w && y < one.y + one.h && one.y < y + h);
      const y = [up, box.y + box.h + 5, up - h - 2, up + h + 2].find((one) => one >= room.y && free(one)) ?? up;
      used.push({ x, y, w, h });
      label.style.left = `${x}px`;
      label.style.top = `${y}px`;
    }
  };
  useLayoutEffect(() => layout.current());

  const any = shown.current.length > 0 || sees.length > 0;
  // 外框里的东西来了、走了（一闪的提示、选中条）：跟着让。
  useEffect(() => {
    const root = document.querySelector('.ca-chrome');
    if (!any || !root) return;
    let frame = 0;
    const later = (): void => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        layout.current();
      });
    };
    const seen = new MutationObserver(later);
    seen.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [any]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lift = (): void => {
    if (!pressing.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      pressing.current = false;
      redraw();
    }, LIFTED_MS);
  };
  // 在小条上松手的由小条自己听见（批注那一层不让它传出来），这里管在别处松手的。
  useEffect(() => {
    for (const type of ['pointerup', 'pointercancel']) addEventListener(type, lift, true);
    return () => {
      clearTimeout(timer.current);
      for (const type of ['pointerup', 'pointercancel']) removeEventListener(type, lift, true);
    };
  }, []);

  if (!any) return null;
  return (
    <CommentsLayer className="pointer-events-none absolute inset-0 z-[3]" mark="data-ask-strips">
      <style>{STRIP_CSS}</style>
      <div ref={layer} className="ask-over" data-touch={touch ? '' : undefined} data-yields={yields ? '' : undefined}>
        {sees.map((one) => (
          <div key={one.id} className="ask-see" data-see={one.id}>
            <i />
            <button type="button" onClick={() => { ask.close(); ask.host.comments.store.getState().setActive(one.id); }}><span>{one.messages[0]!.text}</span></button>
          </div>
        ))}
        {shown.current.map((one) => {
          const { thread: { id }, says: { state, lead, text, acts, busy }, older } = one;
          const fold = touch && older && !wide.current.has(id);
          return (
            <div key={id} className="ask-strip" role="status" data-thread={id} data-state={state} data-fold={fold ? '' : undefined} data-line={fold || state === 'waits' || state === 'doing' ? '' : undefined} onPointerDown={() => { pressing.current = true; }} onPointerUp={lift} onPointerCancel={lift}>
              <button
                type="button" className="ask-say" title={fold ? '展开' : state === 'waits' ? `打开这条批注：${askedIn(one.thread)?.text ?? ''}` : '打开这条批注'} aria-expanded={fold ? false : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (!fold) return strips.open(one);
                  wide.current.add(id);
                  redraw();
                }}
              >
                {busy ? <i /> : null}{lead ? <b>{lead}</b> : null}<span>{text}</span>
              </button>
              {fold || acts.length === 0 ? null : (
                <span className="ask-acts">
                  {acts.map((act) => <button key={act} type="button" data-act={act} disabled={act === 'withdraw' && withdrawing !== null} onMouseDown={(event) => event.preventDefault()} onClick={() => strips.act(one, act)}><span>{ACTS[act]}</span></button>)}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </CommentsLayer>
  );
}
