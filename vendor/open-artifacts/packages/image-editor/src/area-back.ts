// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 圈着的一块放后台线程算。线程的代码整个写在这份编辑器里、从 blob 地址起（`?worker&inline`），不用外壳先取好脚本。
 * 没起成、算到一半没了，就在页面里算：慢一点，不会没反应。
 */
import { keepLines } from './area-edge.ts';
import { work, type Done, type Job } from './area-work.ts';

export interface Backstage {
  run(job: Job): Promise<Done>;
  /** 此刻在哪儿算，测试台和诊断看。 */
  where(): 'thread' | 'page';
  stop(): void;
}

export function createBackstage(start: (() => Worker) | null): Backstage {
  let thread: Worker | null = null;
  let tried = start === null;
  let count = 0;
  const waiting = new Map<number, { job: Job; done(result: Done): void; failed(error: unknown): void }>();
  const here = ({ job, done, failed }: { job: Job; done(result: Done): void; failed(error: unknown): void }): void => {
    try {
      done(work(job));
    } catch (error) {
      failed(error);
    }
  };
  /** 线程没了：等着的都在页面里算，以后也是。 */
  function fall(): void {
    thread?.terminate();
    thread = null;
    const left = [...waiting.values()];
    waiting.clear();
    left.forEach(here);
  }
  function open(): Worker | null {
    if (tried) return thread;
    tried = true;
    try {
      thread = start!();
    } catch {
      return null;
    }
    thread.onerror = (event) => {
      event.preventDefault?.();
      fall();
    };
    thread.onmessageerror = fall;
    thread.onmessage = ({ data: { n, done, error } }: MessageEvent<{ n: number; done?: Done; error?: string }>) => {
      const one = waiting.get(n);
      waiting.delete(n);
      if (!one) return;
      if (!done) return one.failed(new Error(error));
      keepLines(done.mask, done.lines);
      one.done(done);
    };
    return thread;
  }
  return {
    run: (job) => new Promise((done, failed) => {
      const one = { job, done, failed };
      const to = open();
      if (!to) return here(one);
      const n = (count += 1);
      waiting.set(n, one);
      try {
        to.postMessage({ n, job });
      } catch {
        fall();
      }
    }),
    where: () => (open() ? 'thread' : 'page'),
    stop() {
      tried = true;
      thread?.terminate();
      thread = null;
      waiting.clear();
    },
  };
}
