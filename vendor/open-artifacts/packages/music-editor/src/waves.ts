// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 录音的波形：用得着才要，按粗细缩成几级。缩得再小，画一列也只看两三格，不漏最高的那一下。 */
import type { TracksCapability } from '@openartifactsai/runtime';

/** 一级比一级少一半；第 0 级每秒 `per` 格，每格是那一小截最响多少，0 到 1。 */
export interface Shape { per: number; levels: readonly Float32Array[] }
export interface Waves {
  /** 还没到是 `null`，放不了的也是（`dead` 说得出）。 */
  of(media: string): Shape | null;
  dead(media: string): boolean;
  /** 还在路上。 */
  waiting(media: string): boolean;
  stop(): void;
}

/** 没要到的隔这么久再要。 */
const AGAIN_MS = 5000;

export function shapeOf({ perSecond, pairs }: { perSecond: number; pairs: Int16Array }): Shape {
  const first = new Float32Array(pairs.length >> 1);
  for (let n = 0; n < first.length; n += 1) first[n] = Math.min(1, Math.max(-pairs[n * 2]!, pairs[n * 2 + 1]!) / 32_767);
  const levels = [first];
  for (let last = first; last.length > 2;) {
    const next = new Float32Array(Math.ceil(last.length / 2));
    for (let n = 0; n < next.length; n += 1) next[n] = Math.max(last[n * 2]!, last[n * 2 + 1] ?? 0);
    levels.push(next);
    last = next;
  }
  return { per: perSecond, levels };
}
/** 从第 `from` 秒到第 `to` 秒最响多少。 */
export function loudest({ per, levels }: Shape, from: number, to: number): number {
  const wide = Math.max(0, Math.min(levels.length - 1, Math.floor(Math.log2(Math.max(1, (to - from) * per)))));
  const list = levels[wide]!;
  const unit = per / 2 ** wide;
  const first = Math.max(0, Math.floor(from * unit));
  const last = Math.min(list.length, Math.max(first + 1, Math.ceil(to * unit)));
  let top = 0;
  for (let n = first; n < last; n += 1) if (list[n]! > top) top = list[n]!;
  return top;
}

/** `past`：眼前画的是旧的第几版，现在的是 `null`。到了的波形各版共用；在要的、放不了的只算那一版的。 */
export function newWaves(tracks: Pick<TracksCapability, 'peaks'>, arrived: () => void, past: () => number | null): Waves {
  const shapes = new Map<string, Shape>();
  const held = new Map<string, 'asked' | 'dead'>();
  const here = (media: string): string => `${media} ${past() ?? ''}`;
  const timers = new Set<number>();
  let stopped = false;
  function ask(media: string): void {
    const key = here(media);
    held.set(key, 'asked');
    tracks.peaks(media, past()).then((got) => {
      if (stopped) return;
      if ('problem' in got) held.set(key, 'dead');
      else {
        shapes.set(media, shapeOf(got));
        held.delete(key);
      }
      arrived();
    }, () => {
      if (stopped) return;
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        held.delete(key);
        arrived();
      }, AGAIN_MS);
      timers.add(timer);
    });
  }
  return {
    of(media) {
      const shape = shapes.get(media);
      if (!shape && !held.has(here(media))) ask(media);
      return shape ?? null;
    },
    dead: (media) => !shapes.has(media) && held.get(here(media)) === 'dead',
    waiting: (media) => !shapes.has(media) && held.get(here(media)) !== 'dead',
    stop() {
      stopped = true;
      timers.forEach((timer) => clearTimeout(timer));
    },
  };
}
