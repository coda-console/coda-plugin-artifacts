// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
import type { Desk } from './desk.ts';
import { createDrag } from './drag.ts';

/** 摆平用的刻度尺：尺跟着手走，中间那根针指着几度。1 度占 10 个点，手走 1 个点就是 0.1 度。方向键一次 0.1 度，按住 Shift 一次 1 度。 */
const PER = 10;
const MOST = 45;
/** 离 0 度这么近就停在 0 度。 */
const FLAT = 0.35;
export const degrees = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}°`;

export interface RulerHost {
  touch: boolean;
  /** 上面带一行几度、「归零」。面板里另有地方写，不带。 */
  head: boolean;
  /** 眼前的画面顺时针转了几度。 */
  get(): number;
  to(degrees: number, held: boolean): void;
  /** 点「归零」，算一步。 */
  done(): void;
  /** 拖着的那一下。 */
  grab: Desk['grab'];
  /** 手按着没有：外框让开。 */
  held(on: boolean): void;
  subscribe(watcher: () => void): () => void;
}

export const mountRuler = ({ touch, head, get, to, done, grab, held, subscribe }: RulerHost) => (host: HTMLElement): (() => void) => {
  const box = host.ownerDocument.createElement('div');
  box.className = 'im-rule';
  if (touch) box.dataset.touch = '';
  const lines = Array.from({ length: 2 * MOST + 1 }, (_, i) => i - MOST).map((d) => `<line x1="${d * PER}" x2="${d * PER}" y1="${d % 5 ? 12 : 6}" y2="22"${d % 5 ? '' : ' class="big"'}/>`).join('');
  box.innerHTML = `<div class="im-rule-top"${head ? '' : ' hidden'}><output></output><button type="button">归零</button></div>`
    + `<div class="im-rule-dial" role="slider" tabindex="0" aria-label="角度" aria-valuemin="${-MOST}" aria-valuemax="${MOST}"><svg viewBox="-460 0 920 26" width="920" height="26" aria-hidden="true">${lines}<circle cx="0" cy="2.5" r="2"/></svg><i></i></div>`;
  const [text, zero, dial, scale] = [box.querySelector('output')!, box.querySelector('button')!, box.querySelector<HTMLElement>('.im-rule-dial')!, box.querySelector('svg')!];
  const draw = (): void => {
    const v = get();
    text.textContent = degrees(v);
    zero.disabled = v === 0;
    scale.style.transform = `translateX(${-460 - v * PER}px)`;
    dial.setAttribute('aria-valuenow', String(v));
    dial.setAttribute('aria-valuetext', degrees(v));
  };
  const round = (v: number): number => Math.max(-MOST, Math.min(MOST, Math.round(v * 10) / 10));
  const drag = createDrag({
    grab, held, from: get,
    to(from, dx) {
      const v = round(from - dx / PER);
      to(Math.abs(v) < FLAT ? 0 : v, true);
    },
  });
  dial.addEventListener('pointerdown', drag.down);
  dial.addEventListener('pointermove', drag.move);
  dial.addEventListener('pointerup', drag.up);
  dial.addEventListener('pointercancel', drag.cancel);
  dial.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drag.drop()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const by = ({ ArrowRight: 0.1, ArrowUp: 0.1, ArrowLeft: -0.1, ArrowDown: -0.1 } as Record<string, number>)[event.key];
    if (by === undefined && event.key !== 'Home') return;
    event.preventDefault();
    event.stopPropagation();
    to(by === undefined ? 0 : round(get() + by * (event.shiftKey ? 10 : 1)), false);
  });
  zero.addEventListener('click', () => {
    to(0, true);
    done();
  });
  host.append(box);
  draw();
  const off = subscribe(draw);
  return () => {
    off();
    drag.stop();
    box.remove();
  };
};
