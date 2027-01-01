// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 接外框的几处：底边那一排、贴着圈着的那一条、iPhone 上它头顶那行字、底边上方常驻的一句、时间条。都是「再看一遍」，变了才重交；播到哪、循环、独听问宿主，这里不记。 */
import type { Act, Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import type { TracksCapability } from '@openartifactsai/runtime';
import { MANY } from '@openartifactsai/editor-kit/chrome/icons';
import { newTimeStrip, type TimeStrip } from '@openartifactsai/editor-kit/time';
import { clockWords, type Grid } from './grid.ts';
import type { Score } from './score.ts';

/** 放大一下、缩小一下是多少倍。 */
const STEP = 1.5;
/** 内容宽到这个数，底边的「多选」带字。 */
const ROOMY = 720;
/** 选中条离底边多高：时间条上面。 */
const LOW = { mouse: 108, touch: 120 };

/** 圈着的说给选中条：叫什么，能循环还是能独听、正开着没有；几处时两样都没有。 */
export interface Chosen { name: string; loop?: boolean; solo?: boolean }
export interface BarsHost {
  chrome: Chrome;
  content: HTMLElement;
  touch: boolean;
  tracks: TracksCapability;
  score(): Score;
  play(): void;
  seek(at: number): void;
  zoom(by: number): void;
  all(): void;
  chosen(): Chosen | null;
  /** 圈着的露在哪，内容里的坐标。 */
  box(): { x: number; y: number; w: number; h: number } | null;
  /** 正圈着的那一段怎么说；没在圈是 `null`。 */
  marking(): string | null;
  /** 循环着、只听着什么；都没有是空串。 */
  heard(): string;
  free(): void;
  loop(): void;
  solo(): void;
  say(): void;
  many(): void;
  adding(): boolean;
  talking(): boolean;
  /** 看着旧版本。 */
  resting(): boolean;
  pins(): Rect[];
}
export interface Bars { /** 手上的、外框的变了：再看一遍。 */ draw(): void; /** 每一帧：时间条、那行字跟着走。 */ tick(): void; stop(): void }

/** 这一刻怎么说：工程是第几小节第几拍，单条录音是几分几秒。 */
export function momentWords(grid: Grid, at: number, length: number, short: boolean): { shown: string; spoken: string } {
  if (!grid.beaten) {
    const [now, all] = [clockWords(grid.seconds(at)), clockWords(grid.seconds(length))];
    return { shown: short ? now : `${now} / ${all}`, spoken: `${now}，共 ${all}` };
  }
  const [bar, beat] = [grid.bar(at), grid.beatIn(at)];
  return { shown: short ? `${bar} 小节 ${beat} 拍` : `第 ${bar} 小节第 ${beat} 拍 / ${grid.bars} 小节`, spoken: `第 ${bar} 小节第 ${beat} 拍，共 ${grid.bars} 小节` };
}

/** 一样的不重交。 */
function changes(): (next: unknown) => boolean {
  let was = '';
  return (next) => {
    const now = JSON.stringify(next);
    const other = now !== was;
    was = now;
    return other;
  };
}

export function connectBars(host: BarsHost): Bars {
  const { chrome, content, touch, tracks, score } = host;
  const low = document.createElement('div');
  low.className = `ca-chrome td-low${touch ? ' cc-touch' : ''}`;
  const line = document.createElement('div');
  line.className = 'td-said';
  line.hidden = true;
  low.append(line);
  content.append(low);
  const act = (id: string, label: string, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...more });
  const strip: TimeStrip = newTimeStrip({
    into: low, touch, toggle: host.play, menu() {}, open() {},
    // 时间条只认秒：杆是整首的几成，和轨上的坐标没关系。
    seek: (seconds) => host.seek(score().grid.at(seconds)),
    words: (seconds) => momentWords(score().grid, score().grid.at(seconds), score().length, touch),
  });

  const [bottomed, selected, noted] = [changes(), changes(), changes()];
  function bottom(): void {
    const big = !touch && content.clientWidth >= ROOMY;
    const [on, edit] = [host.adding(), !host.resting()];
    if (!bottomed([big, on, edit])) return;
    chrome.bottom({ phone: 'add', groups: [
      ...(edit ? [[act('multi', '多选', host.many, { icon: MANY, tool: true, on, goto: true, text: big })]] : []),
      [
        ...(touch ? [] : [{ ...act('out', '缩小', () => host.zoom(1 / STEP), { icon: 'zoom-out' }), wide: true }]),
        act('fit', '看全部', host.all, { icon: 'fit', goto: true }),
        ...(touch ? [] : [{ ...act('in', '放大', () => host.zoom(STEP), { icon: 'zoom-in' }), wide: true }]),
      ],
    ] });
  }

  /** iPhone 上固定在时间条上面，不挡手。 */
  const foot = (): Rect => {
    const { right, bottom: end } = content.getBoundingClientRect();
    return { x: right - 20, y: end - LOW.touch, w: 8, h: 1 };
  };
  const beside = (): Rect | null => {
    const box = host.box();
    if (!box) return null;
    const { x, y, height } = content.getBoundingClientRect();
    const end = Math.min(box.y + box.h, height - LOW.mouse);
    return end <= box.y ? null : { x: x + box.x, y: y + box.y, w: box.w, h: end - box.y };
  };
  function selection(): void {
    const one = host.chosen();
    // 「多选」开着时底下换成加减的那一条，这一条不摆。
    const shown = one && !host.adding() && host.marking() === null && !(touch && chrome.state.get().block !== null) ? one : null;
    if (!selected(shown)) return;
    if (!shown) return chrome.selection(null);
    const listen = shown.loop !== undefined ? [act('loop', '循环', host.loop, { on: shown.loop })] : shown.solo !== undefined ? [act('solo', '独听', host.solo, { on: shown.solo })] : [];
    chrome.selection({
      rect: touch ? foot : beside, marks: touch ? () => [] : host.pins, say: host.say, again: host.many,
      tools: [...(touch ? [] : [[act('what', shown.name, () => {}, { still: true })]]), ...(listen.length > 0 ? [listen] : [])],
    });
  }
  function notice(): void {
    const text = host.heard();
    const { loop, solo } = tracks.state();
    if (!noted(text)) return;
    chrome.notice(text === '' ? null : { text, act: act('free', loop && solo.length > 0 ? '都放开' : '放开', host.free) });
  }
  function words(): void {
    const marking = host.marking();
    const text = !touch ? null : marking ?? (!host.talking() && !host.adding() && chrome.state.get().block === null ? host.chosen()?.name ?? null : null);
    line.hidden = text === null;
    if (text === null) return;
    if (line.textContent !== text) line.textContent = text;
    const bar = document.querySelector('.ca-chrome .cc-pop:not([hidden])');
    line.style.bottom = `${bar ? content.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 5 : LOW.touch + 44}px`;
  }
  function tick(): void {
    const { at, playing } = tracks.state();
    const { grid, length } = score();
    const { block, tucked } = chrome.state.get();
    low.toggleAttribute('data-old', host.resting());
    strip.box.hidden = tucked || (touch && (block !== null || host.talking() || host.adding()));
    strip.draw({ id: 'all', label: '', long: grid.seconds(length), many: false, time: grid.seconds(at), playing, dots: [] });
    words();
    const tops = [strip.box, line].flatMap((box) => (box.hidden ? [] : [box.getBoundingClientRect().top]));
    chrome.raise(tops.length > 0 ? window.innerHeight - Math.min(...tops) : 0);
  }
  return {
    draw() {
      bottom();
      selection();
      notice();
    },
    tick,
    stop() {
      strip.stop();
      low.remove();
      chrome.raise(0);
    },
  };
}
