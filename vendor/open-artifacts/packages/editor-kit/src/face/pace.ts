// 已修改（Coda Artifacts）：新增文件。几张卡一起要画时分到几帧里画。见 vendor/open-artifacts/CHANGES.md。
/**
 * 缩放一下，几十张卡可能同时要画。都在一帧里画，画面会顿住十分之一秒；这里排成队，一帧只画到 {@link SPEND_MS} 为止，剩下的下一帧接着。
 * 排到时已经不用画了的，由交来的那一步自己看出来，什么也不做，不占时间。
 */

/** 一帧里最多花多久画卡片，毫秒。至少画一张。 */
export const SPEND_MS = 8;

export interface Pace {
  (job: () => void): void;
  /** 没有等着画的多久了，毫秒；还有等着的是 0。 */
  calm(): number;
}

/** `frame`：下一帧叫一声；`now`：现在几毫秒。 */
export function createPace({ frame, now }: { frame: (run: () => void) => void; now: () => number }): Pace {
  const waiting: (() => void)[] = [];
  let done = -Infinity;
  const go = (): void => {
    const end = now() + SPEND_MS;
    do {
      try {
        waiting.shift()!();
      } catch (error) {
        console.error(error);
      }
    } while (waiting.length > 0 && now() < end);
    done = now();
    if (waiting.length > 0) frame(go);
  };
  const add = (job: () => void): void => {
    waiting.push(job);
    if (waiting.length === 1) frame(go);
  };
  return Object.assign(add, { calm: () => (waiting.length > 0 ? 0 : now() - done) });
}
