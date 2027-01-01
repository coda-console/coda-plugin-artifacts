// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 照版面画：尺子、格线、片段、波形。在哪儿全问版面，这里只管颜色和笔。
 * 轨那一块切成一格一格，画好了留着：滚的时候只贴上去，只画刚露出来的那几格。名字、尺子每帧现写（名字要贴着左边）。
 */
import { markWords } from './grid.ts';
import type { Layout, Tile } from './layout.ts';
import type { Block, Lane, Score } from './score.ts';
import { loudest, type Waves } from './waves.ts';

/** 八条轨八种颜色，再多就轮着来。 */
const HUES = [212, 28, 262, 172, 340, 312, 46, 130];
const FONT = '-apple-system, "PingFang SC", system-ui, sans-serif';
/** 轨高到这么多、片段宽到这么多才写名字；名字那一行多高。 */
const NAME = { lane: 36, width: 26, height: 14 };
/** 循环的接口上那个小缺口。 */
const NOTCH = { half: 4, deep: 5 };
/** 一格多宽；眼前用着的以外，再留几倍。 */
const WIDE = 256;
const SPARE = 2;

export interface Canvas { draw(layout: Layout, score: Score, waves: Waves, dark: boolean): void; size(w: number, h: number): void }
interface Look { layout: Layout; score: Score; waves: Waves; dark: boolean }
interface Kept { sheet: HTMLCanvasElement; /** 画的时候还没到的录音。 */ missing: readonly string[]; used: number }

const inks = (dark: boolean): { line: string; strong: string; dim: string; text: string; ground: string } => (dark
  ? { line: 'rgba(255,255,255,.10)', strong: 'rgba(255,255,255,.2)', dim: 'rgba(235,235,245,.55)', text: '#ececee', ground: '#1b1b1d' }
  : { line: 'rgba(0,0,0,.09)', strong: 'rgba(0,0,0,.19)', dim: 'rgba(40,40,46,.58)', text: '#1d1d1f', ground: '#f4f4f5' });

/** 画成空心的：没有声音可画，或者录音放不了。点它的时候也照这一条说为什么。 */
export const hollowOf = (one: Block, waves: Waves): boolean => one.hollow || (one.media !== undefined && waves.dead(one.media));
const heard = (one: Block, lane: Lane): boolean => lane.level > 0 && !one.off;
/** 名字写在哪一块上：够高、够宽、有名字。 */
const named = (one: Block, layout: Layout): boolean => layout.lane >= NAME.lane && one.name !== '' && layout.x(one.to) - layout.x(one.from) - 1 > NAME.width;

/** 画一块。`g` 的原点是这一格的左上角，`dots` 是一个点几个像素。 */
function block(g: CanvasRenderingContext2D, dots: number, tile: Tile, one: Block, n: number, { layout, score, waves, dark }: Look): void {
  const lane = score.lanes[n]!;
  const on = heard(one, lane);
  const hue = HUES[n % HUES.length]!;
  const hollow = hollowOf(one, waves);
  const [x, y] = [layout.x(one.from) - tile.x + 0.5, layout.y(n) - tile.y + 2.5];
  const wide = Math.max(1, layout.x(one.to) - layout.x(one.from) - 1);
  const tall = layout.lane - 4;
  const edge = (): void => {
    g.beginPath();
    g.roundRect(x, y, wide, tall, Math.min(6, wide / 2));
  };
  if (hollow) {
    edge();
    g.strokeStyle = dark ? 'rgba(235,235,245,.5)' : 'rgba(40,40,46,.45)';
    g.lineWidth = 1.2;
    g.setLineDash([4, 3]);
    g.stroke();
    g.setLineDash([]);
    return;
  }
  edge();
  g.fillStyle = dark ? `hsl(${hue} ${on ? 20 : 0}% ${on ? 26 : 22}%)` : `hsl(${hue} ${on ? 52 : 0}% ${on ? 92 : 93}%)`;
  g.fill();
  const cap = named(one, layout) ? NAME.height : 0;
  const middle = y + cap + (tall - cap) / 2;
  const shape = waves.of(one.media!);
  g.fillStyle = dark ? `hsl(${hue} ${on ? 36 : 0}% ${on ? 68 : 42}%)` : `hsl(${hue} ${on ? 34 : 0}% ${on ? 54 : 74}%)`;
  if (!shape) g.fillRect(x, middle - 0.5, wide, 1);
  else {
    const half = ((tall - cap) / 2 - 2) * Math.min(1, 0.35 + 0.65 * (on ? lane.level : 1));
    // 矮的轨一个点画一列就够，高的画到半个点。都落在像素的格子上，画得快，也不发虚。
    const fine = layout.lane < NAME.lane ? 1 : Math.min(2, dots);
    const step = Math.max(1, Math.round(dots / fine)) / dots;
    for (const { now: [from, to], on: [first, last] } of score.waves(one)) {
      const [left, right] = [layout.x(from) - tile.x, layout.x(to) - tile.x];
      if (right <= 0 || left >= tile.w) continue;
      const each = (last - first) / (right - left);
      const end = Math.min(tile.w, right);
      for (let at = Math.ceil(Math.max(0, left) / step) * step; at < end; at += step) {
        const reach = Math.max(0.5, half * loudest(shape, first + (at - left) * each, first + (Math.min(right, at + step) - left) * each));
        g.fillRect(at, middle - reach, step, reach * 2);
      }
    }
  }
  g.fillStyle = inks(dark).ground;
  for (const seam of one.seams) {
    const at = layout.x(seam) - tile.x;
    if (at < -NOTCH.half || at > tile.w + NOTCH.half) continue;
    g.beginPath();
    g.moveTo(at - NOTCH.half, y);
    g.lineTo(at + NOTCH.half, y);
    g.lineTo(at, y + NOTCH.deep);
    g.moveTo(at - NOTCH.half, y + tall);
    g.lineTo(at + NOTCH.half, y + tall);
    g.lineTo(at, y + tall - NOTCH.deep);
    g.fill();
    g.fillRect(at - 0.5, y, 1, tall);
  }
}

export function newCanvas(into: HTMLElement, touch: boolean): Canvas {
  const sheet = document.createElement('canvas');
  sheet.className = 'ms-canvas';
  into.append(sheet);
  const g = sheet.getContext('2d')!;
  let [width, height, dots] = [1, 1, 1];
  const kept = new Map<string, Kept>();
  /** 留着的那些是照什么画的：这几样一变，全作废。 */
  let made: readonly unknown[] = [];
  let turn = 0;

  /** 一格：留着的、录音也没有新到的就用它，不然画。 */
  function tileOf(tile: Tile, look: Look, spare: HTMLCanvasElement[]): HTMLCanvasElement {
    const { layout, waves, dark } = look;
    const had = kept.get(tile.name);
    // 看着的才要；上回没要到的，到时候了在这里再要一次。
    had?.missing.forEach(waves.of);
    if (had && had.missing.every(waves.waiting)) {
      had.used = turn;
      return had.sheet;
    }
    const own = had?.sheet ?? spare.pop() ?? document.createElement('canvas');
    own.width = Math.round(tile.w * dots);
    own.height = Math.ceil(tile.h * dots);
    const pen = own.getContext('2d')!;
    pen.setTransform(dots, 0, 0, dots, 0, 0);
    const { line, strong } = inks(dark);
    for (const big of [false, true]) {
      pen.fillStyle = big ? strong : line;
      for (const one of layout.lines(tile.now)) {
        const at = Math.round(one.x - tile.x);
        if (one.big === big && at >= 0 && at < tile.w) pen.fillRect(at, 0, 1, tile.h);
      }
    }
    const end = Math.min(tile.w, layout.x(look.score.length) - tile.x);
    const missing = new Set<string>();
    for (let n = tile.lanes[0]; n < tile.lanes[1]; n += 1) {
      pen.fillStyle = line;
      pen.fillRect(0, layout.y(n) - tile.y, end, 1);
      for (const one of layout.blocks(n, tile.now)) {
        block(pen, dots, tile, one, n, look);
        if (!one.hollow && waves.waiting(one.media!)) missing.add(one.media!);
      }
    }
    kept.set(tile.name, { sheet: own, missing: [...missing], used: turn });
    return own;
  }

  function names(look: Look): void {
    const { layout, score, waves, dark } = look;
    if (layout.lane < NAME.lane) return;
    const { text, dim } = inks(dark);
    g.font = `11px ${FONT}`;
    g.textBaseline = 'alphabetic';
    for (const { lane, y, blocks } of layout.seen()) for (const one of blocks) {
      if (!named(one, layout)) continue;
      // 片段的头滚出去了，名字还贴着左边。
      const left = Math.max(layout.x(one.from) + 0.5, layout.head) + 6;
      const room = layout.x(one.to) - left - 4;
      if (room <= 22) continue;
      const on = heard(one, score.lanes[lane]!);
      g.save();
      g.beginPath();
      g.rect(left, y + 2, room, 16);
      g.clip();
      g.fillStyle = on && !hollowOf(one, waves) ? text : dim;
      g.globalAlpha = on ? 0.82 : 0.9;
      g.fillText(one.name, left, y + 14);
      g.restore();
    }
  }

  return {
    size(w, h) {
      const now = Math.min(3, window.devicePixelRatio || 1);
      if (w === width && h === height && now === dots) return;
      [width, height, dots] = [w, h, now];
      sheet.width = Math.round(w * dots);
      sheet.height = Math.round(h * dots);
      sheet.style.width = `${w}px`;
      sheet.style.height = `${h}px`;
    },
    draw(layout, score, waves, dark) {
      const { ruler, body, head } = layout;
      const look: Look = { layout, score, waves, dark };
      const { line, strong, dim } = inks(dark);
      const bottom = body.y + body.h;
      turn += 1;
      const now = [score, dark, dots, layout.view.scale, layout.lane];
      const spare: HTMLCanvasElement[] = [];
      if (now.some((one, n) => one !== made[n])) {
        made = now;
        spare.push(...[...kept.values()].map((one) => one.sheet));
        kept.clear();
      }
      g.setTransform(dots, 0, 0, dots, 0, 0);
      g.clearRect(0, 0, width, height);
      g.save();
      g.beginPath();
      g.rect(head, ruler.y, width - head, ruler.h);
      g.clip();
      g.font = `${touch ? 12 : 11}px ${FONT}`;
      g.textBaseline = 'middle';
      for (const { x, big, say } of layout.lines()) {
        const at = Math.round(x);
        g.fillStyle = big ? strong : line;
        const top = big ? ruler.y + 6 : body.y - 7;
        g.fillRect(at, top, 1, body.y - top);
        if (say === undefined) continue;
        g.fillStyle = dim;
        g.fillText(score.grid.beaten ? String(say) : markWords(say), at + 4, ruler.y + ruler.h / 2 + 0.5);
      }
      g.restore();
      g.save();
      g.beginPath();
      g.rect(head, body.y, width - head, body.h);
      g.clip();
      const tiles = layout.tiles(Math.round(WIDE * dots) / dots);
      g.setTransform(1, 0, 0, 1, 0, 0);
      for (const tile of tiles) g.drawImage(tileOf(tile, look, spare), Math.round(tile.x * dots), Math.round(tile.y * dots));
      g.setTransform(dots, 0, 0, dots, 0, 0);
      names(look);
      const end = Math.min(width, layout.x(score.length));
      if (end < width) {
        g.fillStyle = dark ? 'rgba(0,0,0,.25)' : 'rgba(0,0,0,.045)';
        g.fillRect(end, body.y, width - end, body.h);
      }
      g.fillStyle = line;
      g.fillRect(head, bottom - 1, end - head, 1);
      g.restore();
      // 离得远的先扔。
      if (kept.size > tiles.length * (1 + SPARE) + 8) for (const [name, one] of [...kept].sort(([, a], [, b]) => a.used - b.used).slice(0, kept.size - tiles.length * (1 + SPARE))) if (one.used !== turn) kept.delete(name);
    },
  };
}
