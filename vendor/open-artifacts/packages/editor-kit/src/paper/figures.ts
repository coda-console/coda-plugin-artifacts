// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 正文里写成源码的图：哪几段是图、画好了换上、记着上一张、哪一格是源码里哪几个字。
 * 这里不认得哪一种图的写法，只认「一个元素加一张表」（{@link Figure}）；认得的是 index.ts 的 DRAWERS 里列着的，用到才载入。
 *
 * 先照旧显示源码，画好了把源码藏起来（不删：找字、记着看到哪都还靠它），图放在它后面。画不出来就留着源码，加一行小字说哪一行。
 * 正写到一半写不通了，上一张留着。先后和防卡死见 rounds.ts。
 */
import type { TextRange } from '@openartifactsai/runtime';
import { createStarter, newRun, pageClock, type FrameHost } from '../frame/start.ts';
import type { Cell, Trouble } from './drawers.ts';
import { DRAWERS, type Block } from './index.ts';
import { createRounds, type Job } from './rounds.ts';
import { keyOf, put, shown as shownOf, take, type Shown } from './shelf.ts';

/** 图里最小的字缩到多大为止，像素；窄屏上再小一点。 */
const LEAST = { wide: 11, narrow: 10, below: 600 };
/** 点在格子外面这么近，算点了它：格子常常不到手指大。 */
const NEAR = 12;
/** 画不出来的记着多少张：改别处的字不用再试。 */
const TROUBLES = 40;
const troubles = new Map<string, Trouble>();

const HELD = '上次画到一半没画完，点一下再画';
const NOT_LOADED = '画图的那一部分没取到，先显示源码。';

interface Slot {
  block: Block;
  /** 源码里每一格在文档的哪一段。 */
  places: { cell: Cell; at: TextRange }[];
  key: string;
  view: HTMLElement;
  said: HTMLElement;
  shown: Shown | null;
  /** 放着的是上一张：源码已经不是它的了。 */
  stale: boolean;
}

export interface FiguresHost {
  /** 滚的那一层，和里面放正文的那一层。 */
  scroller: HTMLElement;
  body: HTMLElement;
  /** `scroller` 顶上被盖住多高。 */
  lead(): number;
  /** 人正在滚、在拖，或者正文这会儿没露着：先不画。 */
  busy(): boolean;
  /** 上一次的那一块到了这一次是不是这一块（中间改过字）。 */
  follows(old: Block, next: Block): boolean;
  /** `change` 会让正文挪位置，不是人动的。 */
  reflow(change: () => void): void;
  /** 源码露着时，文档里这一段画在哪（视口坐标）。描着圈的那几个字换成图以后照它放回原处；不给就只认块。 */
  spot?(range: TextRange): DOMRect | null;
  /** 这一块的源码马上要藏起来、换成图了：选在里面的字要换个样子留着。 */
  swapping?(block: Block): void;
  /** 起跑记录那几句（宿主的 `starts` 能力）；没有就不记，照画。 */
  starts(): Promise<FrameHost | null>;
}

/** 描出来的几样，各自一种样子（content.css 的 `.md-ring-…`）。 */
export type Ring = 'picked' | 'quoted' | 'pointed' | 'found' | 'found-now';

export interface Figures {
  /** 正文重画了，在放进页面之前叫：手上有的当场放好，别的先显示源码。 */
  show(blocks: readonly Block[]): void;
  /** 放进页面了。 */
  laid(): void;
  /** 点在了哪一格（文档里的位置）；没点中格子是整张图，不在图上是 null。 */
  at(target: Element, x: number, y: number): TextRange | null;
  /** 文档里这一段在图上的哪里（视口坐标，没露出来的一截不算）；不在画着的图里是 null。 */
  box(range: TextRange): DOMRect | null;
  /** 横着滚的图：让这一段露出来。 */
  reveal(range: TextRange): void;
  /** 给这几段各描一圈；空的收起。 */
  ring(kind: Ring, ranges: readonly TextRange[]): void;
  stop(): void;
}

export function createFigures({ scroller, body, lead, busy, follows, reflow, spot, swapping, starts }: FiguresHost): Figures {
  let slots: Slot[] = [];
  let blocks: readonly Block[] = [];
  const rings = new Map<Ring, readonly TextRange[]>();
  const night = matchMedia('(prefers-color-scheme: dark)');
  const rounds = createRounds({ ledger: (tell) => createStarter({ host: starts, tell, clock: pageClock, run: newRun() }), busy, clock: pageClock });
  const make = (tag: string, name: string): HTMLElement => Object.assign(document.createElement(tag), { className: name });

  /** 画面上面的东西换了高矮，人正看着的那一块不动。 */
  const keep = (change: () => void): void => {
    if (scroller.scrollTop <= 1) return reflow(change);
    const top = scroller.getBoundingClientRect().top + lead();
    const seen = [...body.children].find((one) => one.getBoundingClientRect().bottom > top);
    const was = seen?.getBoundingClientRect().top;
    reflow(() => {
      change();
      if (seen && was !== undefined) scroller.scrollTop += seen.getBoundingClientRect().top - was;
    });
  };

  /** 人正看着的那几个字在这一块里的话，是哪一段：点中的、找字停着的、引着的，先有哪样算哪样。 */
  const aimIn = ({ block }: Slot): TextRange | undefined =>
    (['picked', 'found-now', 'quoted'] as const).flatMap((kind) => rings.get(kind) ?? []).find(({ from, to }) => block.from <= from && to <= block.to);
  /** 源码换成图：那几个字在眼前的话，图上那一格放回它原来的高度；不在眼前照 {@link keep}。 */
  const swap = (slot: Slot, change: () => void): void => {
    if (!slot.shown) swapping?.(slot.block);
    const aim = aimIn(slot);
    const was = aim && !slot.shown ? spot?.(aim) : null;
    const frame = scroller.getBoundingClientRect();
    const seen = was && was.bottom > frame.top + lead() && was.top < frame.bottom;
    const settle = (): void => {
      change();
      if (aim) reveal(aim);
    };
    if (!seen) return keep(settle);
    reflow(() => {
      settle();
      scroller.scrollTop += box(aim!)!.top - was.top;
    });
  };

  /* ---- 放上去、拿下来 ---- */

  const placesOf = ({ figure }: Shown, { fence }: Block): Slot['places'] =>
    figure.cells.flatMap((cell) => {
      const at = fence!.range(cell.from, cell.to);
      return at ? [{ cell, at }] : [];
    });
  const wear = (slot: Slot, shown: Shown | null, stale = false): void => {
    const pre = slot.block.element.querySelector('pre')!;
    Object.assign(slot, { shown, stale, places: shown && !stale ? placesOf(shown, slot.block) : [] });
    pre.hidden = shown !== null;
    if (shown) {
      slot.view.replaceChildren(shown.figure.element);
      pre.after(slot.view);
    } else slot.view.remove();
  };
  const say = (slot: Slot, what: string | HTMLElement | null): void => {
    slot.said.replaceChildren(...(what === null ? [] : [what]));
    if (what === null) slot.said.remove();
    else if (slot.shown) slot.view.after(slot.said);
    else slot.block.element.prepend(slot.said);
  };
  const complain = (slot: Slot, { line, words }: Trouble): void => say(slot, line === null ? words : `第 ${line} 行：${words}`);
  const fit = (slot: Slot): void => {
    const { shown, view, places } = slot;
    if (!shown || view.clientWidth === 0) return;
    shown.figure.fit(view.clientWidth, scroller.clientWidth < LEAST.below ? LEAST.narrow : LEAST.wide);
    if (shown.left === null) {
      // 放不下的从源码里头一格开始露：竖着排的图头一格常在中间。
      const first = places.filter(({ cell }) => !cell.group).sort((a, b) => a.at.from - b.at.from)[0]?.cell.element.getBoundingClientRect();
      shown.left = first ? first.left + first.width / 2 - view.getBoundingClientRect().left - view.clientWidth / 2 : 0;
    }
    view.scrollLeft = shown.left;
  };
  const taken = (slot: Slot): void => {
    if (slot.shown) put(slot.shown);
    slot.shown = null;
  };

  /* ---- 画 ---- */

  const jobOf = (slot: Slot): Job => {
    const { lang, code } = slot.block.fence!;
    const drawer = DRAWERS[lang]!;
    const job: Job = {
      code,
      far() {
        const [mine, seen] = [slot.block.element.getBoundingClientRect(), scroller.getBoundingClientRect()];
        return Math.max(0, mine.top - seen.bottom, seen.top - mine.bottom);
      },
      load: () => drawer().then((one) => one.load()).then(() => {}, () => {}),
      async draw() {
        const made = await drawer().then((one) => one.draw(code, night.matches)).catch((): Trouble => ({ line: null, words: NOT_LOADED }));
        const shown = 'element' in made ? shownOf(made, slot.key) : null;
        if (!slots.includes(slot)) return void (shown && put(shown));
        if (shown) {
          swap(slot, () => {
            taken(slot);
            say(slot, null);
            wear(slot, shown);
            fit(slot);
          });
        } else if ('words' in made) {
          keep(() => {
            if (made.words !== NOT_LOADED) troubles.set(slot.key, made);
            if (troubles.size > TROUBLES) troubles.delete(troubles.keys().next().value!);
            complain(slot, made);
          });
        }
        paint();
      },
      held() {
        const again = Object.assign(make('button', ''), { type: 'button', textContent: HELD });
        again.addEventListener('click', () => {
          again.replaceWith('正在画…');
          rounds.force(job);
        });
        keep(() => say(slot, again));
      },
    };
    return job;
  };

  /* ---- 描一圈 ---- */

  /** 文档里的一段落在哪几格上；对不上格子的是整张图（null）。同一处字画成几格的都算。 */
  const cellsAt = ({ block, places }: Slot, range: TextRange): Cell[] | null => {
    const all = block.fence!.range(0, block.fence!.code.trimEnd().length);
    if (range.from <= (all ?? block).from && range.to >= (all ?? block).to) return null;
    const size = ({ at }: Slot['places'][number]): number => at.to - at.from;
    const around = places.filter(({ at }) => at.from <= range.from && at.to >= range.to).sort((a, b) => size(a) - size(b));
    const found = around.length > 0 ? around.filter((one) => size(one) === size(around[0]!)) : places.filter(({ at }) => at.from < range.to && at.to > range.from);
    return found.length > 0 ? found.map(({ cell }) => cell) : null;
  };
  const slotAt = ({ from, to }: TextRange): Slot | undefined => slots.find(({ block, shown }) => shown && block.from <= from && to <= block.to);
  const paint = (): void => {
    for (const slot of slots) {
      for (const old of slot.view.querySelectorAll('.md-ring')) old.remove();
      if (!slot.shown) continue;
      const origin = slot.shown.figure.element.getBoundingClientRect();
      for (const [kind, ranges] of rings) {
        for (const range of ranges) {
          if (slotAt(range) !== slot) continue;
          for (const element of cellsAt(slot, range)?.map((cell) => cell.element) ?? [slot.shown.figure.element]) {
            const rect = element.getBoundingClientRect();
            const ring = make('div', `md-ring md-ring-${kind}`);
            ring.style.cssText = `left: ${rect.left - origin.left}px; top: ${rect.top - origin.top}px; width: ${rect.width}px; height: ${rect.height}px`;
            slot.view.append(ring);
          }
        }
      }
    }
  };

  const box = (range: TextRange): DOMRect | null => {
    const slot = slotAt(range);
    if (!slot) return null;
    const frame = slot.view.getBoundingClientRect();
    const rect = cellsAt(slot, range)?.[0]?.element.getBoundingClientRect();
    if (!rect) return frame;
    const left = Math.min(Math.max(rect.left, frame.left), frame.right);
    return new DOMRect(left, rect.top, Math.max(0, Math.min(rect.right, frame.right) - left), rect.height);
  };
  const reveal = (range: TextRange): void => {
    const slot = slotAt(range);
    const rect = slot && cellsAt(slot, range)?.[0]?.element.getBoundingClientRect();
    if (!rect) return;
    const frame = slot.view.getBoundingClientRect();
    if (rect.left < frame.left || rect.right > frame.right) slot.view.scrollLeft += rect.left + rect.width / 2 - frame.left - frame.width / 2;
  };

  let { clientWidth: width } = scroller;
  const resized = new ResizeObserver(() => {
    if (scroller.clientWidth === width) return;
    width = scroller.clientWidth;
    if (width > 0 && slots.some((one) => one.shown)) {
      for (const { shown, view } of slots) if (shown && shown.left !== null) shown.left = view.scrollLeft;
      keep(() => slots.forEach(fit));
      paint();
    }
  });
  resized.observe(scroller);

  const show = (next: readonly Block[]): void => {
    const before = slots.filter((one) => one.shown);
    for (const { shown, view } of before) if (shown!.left !== null && view.clientWidth > 0) shown!.left = view.scrollLeft;
    blocks = next;
    slots = blocks.flatMap((block): Slot[] => {
      const { lang, code } = block.fence ?? {};
      if (!lang || !Object.hasOwn(DRAWERS, lang)) return [];
      block.element.querySelectorAll('.md-figure-view, .md-figure-say').forEach((old) => old.remove());
      const view = make('div', 'md-figure-view');
      // 点一格有自己的用处，手机上不算点空白（外框的规矩）。
      view.setAttribute('data-ca-own', '');
      return [{ block, places: [], key: keyOf(lang, code!, night.matches), view, said: make('p', 'md-figure-say'), shown: null, stale: false }];
    });
    const want: Slot[] = [];
    for (const slot of slots) {
      const same = before.findIndex((one) => one.shown!.key === slot.key);
      const shown = same < 0 ? take(slot.key) : before.splice(same, 1)[0]!.shown;
      wear(slot, shown);
      if (!shown) want.push(slot);
    }
    for (const slot of want) {
      const old = before.findIndex((one) => one.block === slot.block || follows(one.block, slot.block));
      if (old >= 0) wear(slot, before.splice(old, 1)[0]!.shown, true);
    }
    before.forEach(taken);
    const unknown = want.filter((slot) => {
      const known = troubles.get(slot.key);
      if (known) complain(slot, known);
      return !known;
    });
    rounds.start(unknown.map(jobOf));
  };
  const laid = (): void => {
    slots.forEach(fit);
    paint();
  };
  const flip = (): void => {
    keep(() => {
      show(blocks);
      laid();
    });
  };
  night.addEventListener('change', flip);
  window.addEventListener('openartifacts:leaving', rounds.leave);

  return {
    show,
    laid,
    at(target, x, y) {
      const slot = slots.find(({ shown, view }) => shown && view.contains(target));
      if (!slot) return null;
      const { places, block } = slot;
      const away = ({ cell }: Slot['places'][number]): number => {
        const rect = (cell.label ?? cell.element).getBoundingClientRect();
        return Math.hypot(Math.max(0, rect.left - x, x - rect.right), Math.max(0, rect.top - y, y - rect.bottom));
      };
      const single = places.filter(({ cell }) => !cell.group || cell.label);
      const hit = places.find(({ cell }) => (cell.group ? cell.label : cell.element)?.contains(target))
        ?? single.map((one) => ({ one, far: away(one) })).filter(({ far }) => far <= NEAR).sort((a, b) => a.far - b.far)[0]?.one
        ?? places.findLast(({ cell }) => cell.group && cell.element.contains(target));
      return hit?.at ?? { from: block.from, to: block.to };
    },
    box,
    reveal,
    ring(kind, ranges) {
      if (ranges.length === 0 && !rings.has(kind)) return;
      if (ranges.length === 0) rings.delete(kind);
      else rings.set(kind, ranges);
      paint();
    },
    stop() {
      rounds.end();
      resized.disconnect();
      night.removeEventListener('change', flip);
      window.removeEventListener('openartifacts:leaving', rounds.leave);
      slots.forEach(taken);
      slots = [];
    },
  };
}
