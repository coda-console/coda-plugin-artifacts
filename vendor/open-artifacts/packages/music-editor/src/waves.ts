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

export function newWaves(tracks: Pick<TracksCapability, 'peaks'>, arrived: () => void): Waves {
  const held = new Map<string, Shape | 'asked' | 'dead'>();
  const timers = new Set<number>();
  let stopped = false;
  function ask(media: string): void {
    held.set(media, 'asked');
    tracks.peaks(media).then((got) => {
      if (stopped) return;
      held.set(media, 'problem' in got ? 'dead' : shapeOf(got));
      arrived();
    }, () => {
      if (stopped) return;
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        held.delete(media);
        arrived();
      }, AGAIN_MS);
      timers.add(timer);
    });
  }
  return {
    of(media) {
      if (!held.has(media)) ask(media);
      const got = held.get(media)!;
      return typeof got === 'string' ? null : got;
    },
    dead: (media) => held.get(media) === 'dead',
    waiting: (media) => !held.has(media) || held.get(media) === 'asked',
    stop() {
      stopped = true;
      timers.forEach((timer) => clearTimeout(timer));
    },
  };
}
