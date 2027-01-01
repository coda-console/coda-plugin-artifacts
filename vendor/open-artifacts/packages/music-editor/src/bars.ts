// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 接外框的几处：底边那一排、时间条。都是「再看一遍」，变了才重交。播到哪、放没放问宿主，这里不记。 */
import type { Act, Chrome } from '@openartifactsai/editor-kit/chrome';
import type { TracksCapability } from '@openartifactsai/runtime';
import { newTimeStrip, type TimeStrip } from '../../model-editor/src/time.ts';
import { clockWords, type Grid } from './grid.ts';
import type { Score } from './score.ts';

/** 放大一下、缩小一下是多少倍。 */
const STEP = 1.5;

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
}
export interface Bars { draw(): void; /** 每一帧：时间条跟着走。 */ tick(): void; stop(): void }

/** 这一刻怎么说：工程是第几小节第几拍，单条录音是几分几秒。 */
export function momentWords(grid: Grid, at: number, length: number, short: boolean): { shown: string; spoken: string } {
  if (!grid.beaten) {
    const [now, all] = [clockWords(grid.seconds(at)), clockWords(grid.seconds(length))];
    return { shown: short ? now : `${now} / ${all}`, spoken: `${now}，共 ${all}` };
  }
  const [bar, beat] = [grid.bar(at), grid.beatIn(at)];
  return { shown: short ? `${bar} 小节 ${beat} 拍` : `第 ${bar} 小节第 ${beat} 拍 / ${grid.bars} 小节`, spoken: `第 ${bar} 小节第 ${beat} 拍，共 ${grid.bars} 小节` };
}

export function connectBars({ chrome, content, touch, tracks, score, play, seek, zoom, all }: BarsHost): Bars {
  const low = document.createElement('div');
  low.className = `ca-chrome td-low${touch ? ' cc-touch' : ''}`;
  content.append(low);
  const act = (id: string, label: string, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...more });
  const strip: TimeStrip = newTimeStrip({
    into: low, touch, toggle: play, menu() {}, open() {},
    // 时间条只认秒：杆是整首的几成，和轨上的坐标没关系。
    seek: (seconds) => seek(score().grid.at(seconds)),
    words: (seconds) => momentWords(score().grid, score().grid.at(seconds), score().length, touch),
  });
  chrome.bottom({ phone: 'add', groups: [[
    ...(touch ? [] : [{ ...act('out', '缩小', () => zoom(1 / STEP), { icon: 'zoom-out' }), wide: true }]),
    act('fit', '看全部', all, { icon: 'fit', goto: true }),
    ...(touch ? [] : [{ ...act('in', '放大', () => zoom(STEP), { icon: 'zoom-in' }), wide: true }]),
  ]] });
  function tick(): void {
    const { at, playing } = tracks.state();
    const { grid, length } = score();
    const { block, tucked } = chrome.state.get();
    strip.box.hidden = tucked || (touch && block !== null);
    strip.draw({ id: 'all', label: '', long: grid.seconds(length), many: false, time: grid.seconds(at), playing, dots: [] });
    chrome.raise(strip.box.hidden ? 0 : window.innerHeight - strip.box.getBoundingClientRect().top);
  }
  return {
    draw: tick,
    tick,
    stop() {
      strip.stop();
      low.remove();
      chrome.raise(0);
    },
  };
}
