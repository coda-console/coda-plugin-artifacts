// 已修改（Coda Artifacts）：新增文件。几张卡一起要画时分到几帧里画。见 vendor/open-artifacts/CHANGES.md。
/**
 * 缩放一下，几十张卡可能同时要画。都在一帧里画，画面会顿住十分之一秒；这里排成队，一帧只画到 {@link SPEND_MS} 为止，剩下的下一帧接着。
 * 排到时已经不用画了的，由交来的那一步自己看出来，什么也不做，不占时间。
 */

/** 一帧里最多花多久画卡片，毫秒。至少画一张。 */
export const SPEND_MS = 8;

/** `frame`：下一帧叫一声；`now`：现在几毫秒。 */
export function createPace({ frame, now }: { frame: (run: () => void) => void; now: () => number }): (job: () => void) => void {
  const waiting: (() => void)[] = [];
  const go = (): void => {
    const end = now() + SPEND_MS;
    do {
      try {
        waiting.shift()!();
      } catch (error) {
        console.error(error);
      }
    } while (waiting.length > 0 && now() < end);
    if (waiting.length > 0) frame(go);
  };
  return (job) => {
    waiting.push(job);
    if (waiting.length === 1) frame(go);
  };
}
