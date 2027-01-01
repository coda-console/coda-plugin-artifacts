// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 换文件只认最后一次。表换了一张就叫一次 `take`：先让前一次作废，再看要不要载；载好、载坏以后都核一遍表上的还是不是这一份，
 * 不是的不摆上来、也不报。不碰画面，单测直接跑。
 */
export interface LatestHost<T> {
  /** 表上现在是哪一份原件；还没读到给 null。 */
  wanted(): string | null;
  /** 眼前摆着的是哪一份。 */
  shown(): string | null;
  load(src: string, signal: AbortSignal): Promise<T>;
  show(made: T): void;
  fail(error: unknown): void;
  /** 载好了但已经用不上的。 */
  discard(made: T): void;
}

export function latestOnly<T>(host: LatestHost<T>): { take(): Promise<void>; stop(): void } {
  let taking: { src: string; stop: AbortController } | null = null;
  const drop = (): void => {
    taking?.stop.abort();
    taking = null;
  };
  return {
    async take() {
      const src = host.wanted();
      // 正在载的就是这一份（表只是版本号变了）：接着载。
      if (src === null || taking?.src === src) return;
      drop();
      if (host.shown() === src) return;
      const mine = taking = { src, stop: new AbortController() };
      const current = (): boolean => !mine.stop.signal.aborted && host.wanted() === src;
      try {
        const made = await host.load(src, mine.stop.signal);
        if (current()) host.show(made);
        else host.discard(made);
      } catch (error) {
        if (current()) host.fail(error);
      } finally {
        if (taking === mine) taking = null;
      }
    },
    stop: drop,
  };
}
