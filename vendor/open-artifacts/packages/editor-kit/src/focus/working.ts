// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 助手手上正弄着的几片怎么画，和格式无关：虚线框、左上一句；整片看不见的在那一边的边上写一条，点了带过去；
 * 认不出在哪的（那段被整个重写了）只在底边留那一句。编辑器只说每一片现在画在哪（{@link WorkSurface}）。
 *
 * 只画：框不挡手，不抢焦点、不挪画面。没有「点别处收掉」：它跟着助手那一轮走。助手写的话只当文字放进去。
 * 画面动了调 `moved()`。
 */
import type { FocusCapability, WorkMark } from '@openartifactsai/runtime';
import type { Rect } from '../chrome/index.ts';
import { edgeAt, isSeen, overlap, sideOf, type SayPlace, type Side } from './place.ts';
import { clearOf, floats, rectOf, sayButton } from './pointed.ts';

export interface WorkSurface {
  /** 露着内容的那一块（同 `PointSurface.frame`）。 */
  frame(): HTMLElement;
  /** 框和那一句放在哪、边上的小条放在哪（同 `PointSurface.layer`）。 */
  layer(): { near: HTMLElement; edge: HTMLElement };
  /** 这一片现在占着哪一块（页面坐标，滚出去的也说）；认不出、没画出来回答 `null`。 */
  box(work: WorkMark): (Rect & { out?: Side }) | null;
  /** 带人去那一片。 */
  go(work: WorkMark): void;
  /** 内容是一行行的字：看不见的只分上下。 */
  vertical?: boolean;
  /** 现在别画：看着旧版本、正套着面板的效果。变了要叫 `moved()`。 */
  hidden(): boolean;
}

export interface Working {
  moved(): void;
  stop(): void;
}

const ARROW: Record<Side, string> = { up: '↑', down: '↓', left: '←', right: '→' };
const SETTLE_MS = 250;
const EDGE = 8;

export const WORKING_CSS = `
.ca-working { --ca-point: #9333ea; position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.ca-working.ca-work-edges { z-index: 2; padding: env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px); }
.ca-working.ca-loose { inset: auto; top: 0; left: 0; width: 0; height: 0; overflow: visible; }
@media (prefers-color-scheme: dark) { .ca-working { --ca-point: #c084fc; } }
.ca-working [hidden] { display: none !important; }
.ca-working > * { position: absolute; top: 0; left: 0; box-sizing: border-box; }
.ca-work-ring { border: 2px dashed var(--ca-point); border-radius: 12px; background: color-mix(in srgb, var(--ca-point) 6%, transparent); }
.ca-work-say {
  width: max-content; max-width: min(300px, 80vw); margin: 0; padding: 4px 9px; border: 0; border-radius: 8px;
  background: #9333ea; color: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  font: 500 12px/1.45 -apple-system, BlinkMacSystemFont, 'PingFang SC', system-ui, sans-serif;
  text-align: left; white-space: normal; overflow-wrap: anywhere; user-select: none; -webkit-user-select: none; -webkit-font-smoothing: antialiased;
}
.ca-work-from { margin-right: 6px; opacity: 0.82; }
button.ca-work-say { pointer-events: auto; cursor: pointer; }
button.ca-work-say:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
button.ca-work-edge { border-radius: 999px; padding: 4px 12px; }
@media (pointer: coarse) {
  .ca-work-say { font-size: 13px; padding: 5px 10px; }
  button.ca-work-edge { padding: 7px 14px; }
  button.ca-work-say::after { content: ''; position: absolute; inset: -9px; }
}
`;

/** 那一句和边上那一条写什么。 */
function written(node: HTMLElement, { from, say }: WorkMark, side: Side | null): void {
  const words = say ?? '在改这儿';
  const next = `${side ?? ''}|${from ?? ''}|${words}`;
  if (node.dataset['words'] === next) return;
  node.dataset['words'] = next;
  node.setAttribute('aria-label', `${from ?? '助手'}：${words}`);
  const part = (text: string, className = ''): HTMLSpanElement => Object.assign(document.createElement('span'), { textContent: text, className });
  node.replaceChildren(...(side && side !== 'right' ? [part(`${ARROW[side]} `)] : []), ...(from === null ? [] : [part(`「${from}」`, 'ca-work-from')]), part(words), ...(side === 'right' ? [part(' →')] : []));
}

/** 那一句放在框的左上：先框外上面，再框里头一行，再框下面；都压着东西挑压得最少的。 */
function besideTop(box: Rect, size: { w: number; h: number }, clear: Rect, avoid: readonly Rect[]): SayPlace {
  const within = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, Math.max(low, high)));
  const x = within(box.x, clear.x + EDGE, clear.x + clear.w - EDGE - size.w);
  const [top, bottom] = [clear.y + EDGE, clear.y + clear.h - EDGE - size.h];
  const places = [box.y - size.h - 4, box.y + 4, box.y + box.h + 4].map((y) => ({ x, y: within(y, top, bottom) }));
  const hit = (place: SayPlace): number => avoid.reduce((sum, one) => sum + overlap({ ...place, ...size }, one), 0);
  return places.reduce((best, one) => (hit(one) < hit(best) ? one : best));
}

/** 几块合起来的一块，四边留出 `gap`；一块都没有回答 `null`。全在同一边滚出去的带上往哪边。 */
export function around(boxes: readonly (Rect & { out?: Side })[], gap: number): (Rect & { out?: Side }) | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((one) => one.x)) - gap;
  const y = Math.min(...boxes.map((one) => one.y)) - gap;
  const out = boxes[0]!.out;
  return {
    x, y,
    w: Math.max(...boxes.map((one) => one.x + one.w)) + gap - x,
    h: Math.max(...boxes.map((one) => one.y + one.h)) + gap - y,
    ...(out && boxes.every((one) => one.out === out) ? { out } : {}),
  };
}

export function createWorking(focus: FocusCapability, surface: WorkSurface): Working {
  const style = document.createElement('style');
  style.textContent = WORKING_CSS;
  document.head.append(style);
  const layerOf = (className: string): HTMLElement => {
    const node = document.createElement('div');
    node.className = className;
    node.dataset['caWorking'] = '';
    return node;
  };
  const near = layerOf('ca-working');
  const edge = layerOf('ca-working ca-work-edges');
  interface Drawn { work: WorkMark; ring: HTMLElement; say: HTMLElement; chip: HTMLButtonElement }
  const drawn = new Map<string, Drawn>();
  let frame = 0;
  let settle: ReturnType<typeof setTimeout> | undefined;

  const put = (node: HTMLElement, { x, y }: SayPlace, origin: Rect): void => {
    const next = `translate(${Math.round(x - origin.x)}px, ${Math.round(y - origin.y)}px)`;
    if (node.style.transform !== next) node.style.transform = next;
  };
  const ringAt = (one: Drawn, box: Rect, origin: Rect): void => {
    put(one.ring, box, origin);
    one.ring.style.width = `${Math.round(box.w)}px`;
    one.ring.style.height = `${Math.round(box.h)}px`;
  };

  const place = (): void => {
    frame = 0;
    if (drawn.size === 0) return;
    const host = surface.layer();
    if (near.parentElement !== host.near) host.near.append(near);
    if (edge.parentElement !== host.edge) host.edge.append(edge);
    near.className = host.near === host.edge ? 'ca-working' : 'ca-working ca-loose';
    const hidden = surface.hidden();
    near.hidden = edge.hidden = hidden;
    if (hidden) return;
    const clear = clearOf(surface.frame(), edge);
    const origin = rectOf(near);
    const ground = rectOf(edge);
    const avoid = [...floats(), ...[...document.querySelectorAll('[data-ca-pointed] .ca-point-say')].map(rectOf).filter(({ w }) => w > 1)];
    for (const one of drawn.values()) {
      const box = surface.box(one.work);
      const seen = box !== null && !box.out && isSeen(box, clear);
      one.ring.hidden = one.say.hidden = !seen;
      one.chip.hidden = seen;
      if (box && seen) {
        ringAt(one, box, origin);
        written(one.say, one.work, null);
        const { width: w, height: h } = one.say.getBoundingClientRect();
        const at = besideTop(box, { w, h }, clear, avoid);
        put(one.say, at, origin);
        avoid.push({ ...at, w, h });
        continue;
      }
      // 看不见的写在那一边；认不出在哪的写在底下，点不动。
      const side = box ? box.out ?? sideOf(box, clear, surface.vertical) : null;
      written(one.chip, one.work, side);
      one.chip.disabled = !box;
      const { width: w, height: h } = one.chip.getBoundingClientRect();
      const at = edgeAt({
        side: side ?? 'down', size: { w, h }, clear, avoid,
        at: box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : { x: clear.x + clear.w / 2, y: clear.y + clear.h },
      });
      put(one.chip, at, ground);
      avoid.push({ ...at, w, h });
    }
  };
  const later = (): void => {
    if (drawn.size === 0) return;
    frame ||= requestAnimationFrame(place);
    clearTimeout(settle);
    settle = setTimeout(place, SETTLE_MS);
  };
  const watchChrome = new MutationObserver(later);
  const sizes = new ResizeObserver(later);

  const erase = (): void => {
    cancelAnimationFrame(frame);
    clearTimeout(settle);
    frame = 0;
    near.remove();
    edge.remove();
    watchChrome.disconnect();
    sizes.disconnect();
  };

  const draw = (): void => {
    const all = focus.work?.() ?? [];
    const ids = new Set(all.map(({ id }) => id));
    for (const [id, one] of drawn) {
      if (ids.has(id)) continue;
      for (const node of [one.ring, one.say, one.chip]) node.remove();
      drawn.delete(id);
    }
    if (all.length === 0) return erase();
    const first = drawn.size === 0;
    for (const work of all) {
      const known = drawn.get(work.id);
      if (known) {
        known.work = work;
        continue;
      }
      const ring = document.createElement('div');
      ring.className = 'ca-work-ring';
      ring.setAttribute('aria-hidden', 'true');
      const say = sayButton('ca-work-say', () => {
        const { id, session, say: words, anchor, spots } = drawn.get(work.id)!.work;
        return { id, session, say: words, spot: anchor ?? spots[0] };
      });
      say.addEventListener('click', () => later());
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ca-work-say ca-work-edge';
      // 不抢焦点：正打着字、键盘开着都不动。
      chip.addEventListener('mousedown', (event) => event.preventDefault());
      const one: Drawn = { work, ring, say, chip };
      chip.addEventListener('click', () => surface.go(one.work));
      near.append(ring, say);
      edge.append(chip);
      drawn.set(work.id, one);
    }
    if (first) {
      const chrome = document.querySelector('.ca-chrome');
      if (chrome) watchChrome.observe(chrome, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden', 'class'] });
      sizes.observe(surface.frame());
    }
    place();
  };

  window.visualViewport?.addEventListener('resize', later);
  const off = focus.onChange(draw);
  draw();

  return {
    moved() {
      if (drawn.size === 0) return;
      // 框先跟着内容走，话和边上的条下一帧再定。
      if (near.parentElement === edge.parentElement && !near.hidden) {
        const origin = rectOf(near);
        for (const one of drawn.values()) {
          const box = one.ring.hidden ? null : surface.box(one.work);
          if (box) ringAt(one, box, origin);
        }
      }
      later();
    },
    stop() {
      off();
      erase();
      drawn.clear();
      style.remove();
      window.visualViewport?.removeEventListener('resize', later);
    },
  };
}
