// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 时间条：播停、哪一段、拖到哪停哪。只有会动的文件才有。 */
import { DOWN, PAUSE, PLAY } from './icons.ts';

export const seconds = (time: number): string => (Math.round(time * 10) / 10).toFixed(1);

export interface TimeState { id: string; label: string; long: number; many: boolean; time: number; playing: boolean; /** 说在这一段上的批注。 */ dots: readonly { id: string; time: number }[] }
export interface TimeHost {
  into: HTMLElement;
  touch: boolean;
  toggle(): void;
  /** 段名点开的那一层，摆在页面的哪儿；开着就收掉。 */
  menu(at: { x: number; y: number }): void;
  seek(time: number): void;
  open(thread: string): void;
  /** 一刻怎么说：`shown` 写在条上，`spoken` 念给人听。不给就说几秒。 */
  words?(time: number, long: number): { shown: string; spoken: string };
}
export interface TimeStrip { readonly box: HTMLElement; draw(state: TimeState): void; stop(): void }

/** 轨道两头各留的地方：和 styles.css 里 `.td-line` 的 `left`、`right` 是同一个数。 */
const ENDS = 8;
/** 按一下左右键走多少，秒。 */
const STEP = 0.1;

export function newTimeStrip({ into, touch, toggle, menu, seek, open, words }: TimeHost): TimeStrip {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    node.className = name;
    if (node instanceof HTMLButtonElement) node.type = 'button';
    return node;
  };
  const box = make('div', 'cc-float td-time');
  const go = make('button', 'cc-b td-play');
  const name = make('button', 'cc-b cc-t td-clip');
  // 按它不算点旁边：收不收由这一下自己说（开着就收）。
  name.setAttribute('data-ca-keep', '');
  const rail = make('div', 'td-rail');
  const [line, fill, knob] = [make('i', 'td-line'), make('i', 'td-fill'), make('i', 'td-knob')];
  const marks = make('div', 'td-dots');
  const said = make('span', 'td-secs');
  rail.append(line, fill, marks, knob);
  rail.tabIndex = 0;
  rail.setAttribute('role', 'slider');
  rail.setAttribute('aria-label', '时间');
  box.append(go, name, rail, said);
  into.append(box);

  let state: TimeState | null = null;
  let [drawn, dotted] = ['', ''];
  let held: number | null = null;
  const along = (part: number): string => `calc(${ENDS}px + (100% - ${ENDS * 2}px) * ${part})`;
  const to = ({ clientX }: PointerEvent): void => {
    const { x, width } = rail.getBoundingClientRect();
    seek(Math.max(0, Math.min(1, (clientX - x - ENDS) / (width - ENDS * 2))) * state!.long);
  };
  go.addEventListener('click', toggle);
  name.addEventListener('click', () => {
    const { x, y } = name.getBoundingClientRect();
    menu({ x, y: y - 6 });
  });
  rail.addEventListener('pointerdown', (event) => {
    if (event.button || (event.target as Element).closest('.td-dot')) return;
    held = event.pointerId;
    rail.setPointerCapture(event.pointerId);
    to(event);
  });
  rail.addEventListener('pointermove', (event) => {
    if (held === event.pointerId) to(event);
  });
  for (const end of ['pointerup', 'pointercancel'] as const) rail.addEventListener(end, () => {
    held = null;
  });
  rail.addEventListener('keydown', (event) => {
    const by = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    seek(state!.time + by);
  });
  return {
    box,
    draw(next) {
      state = next;
      const { id, label, long, many, time, playing, dots } = next;
      const now = JSON.stringify([id, label, playing, many]);
      if (now !== drawn) {
        drawn = now;
        go.innerHTML = playing ? PAUSE : PLAY;
        go.setAttribute('aria-label', playing ? '停' : '播');
        go.title = playing ? '停（空格）' : '播（空格）';
        name.hidden = !many;
        name.innerHTML = `<span></span>${DOWN}`;
        name.firstElementChild!.textContent = label;
        name.setAttribute('aria-label', `换一段，现在是${label}`);
      }
      const at = along(long > 0 ? Math.min(1, time / long) : 0);
      fill.style.width = at;
      knob.style.left = at;
      const { shown, spoken } = words?.(time, long) ?? { shown: touch ? seconds(time) : `${seconds(time)} / ${seconds(long)} 秒`, spoken: `${seconds(time)} 秒，共 ${seconds(long)} 秒` };
      if (said.textContent !== shown) said.textContent = shown;
      // 照最后一刻的字留宽：「第 3 小节」走到「第 12 小节」不把轨道挤窄，拖着的那一颗不从手底下跑开。
      const widest = words?.(long, long).shown;
      if (widest !== undefined && said.dataset.most !== widest) said.dataset.most = widest;
      rail.setAttribute('aria-valuemin', '0');
      rail.setAttribute('aria-valuemax', seconds(long));
      rail.setAttribute('aria-valuenow', seconds(time));
      rail.setAttribute('aria-valuetext', spoken);
      const spots = JSON.stringify([id, dots]);
      if (spots === dotted) return;
      dotted = spots;
      marks.replaceChildren(...dots.map((one) => {
        const dot = make('button', 'td-dot');
        dot.title = `${seconds(one.time)} 秒有一条批注`;
        dot.setAttribute('aria-label', dot.title);
        dot.style.left = along(long > 0 ? Math.min(1, one.time / long) : 0);
        dot.addEventListener('click', () => open(one.id));
        return dot;
      }));
    },
    stop: () => box.remove(),
  };
}
