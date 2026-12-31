// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 圈着的一块放后台线程算。线程的代码整个写在这份编辑器里、从 blob 地址起（`?worker&inline`），不用外壳先取好脚本。
 * 没起成、算到一半没了，就在页面里算：慢一点，不会没反应。
 */
import { keepLines } from './area-edge.ts';
import type { Mask } from './area-mask.ts';
import { doing, type Answer, type Asked, type Done, type Job, type Tap } from './area-work.ts';
import type { PictureRoom as Room } from '@openartifactsai/runtime';

export interface Backstage {
  run(job: Job): Promise<Done>;
  /** 认出来的一张解开、合进手上的；合不进来的是 `none`。 */
  tap(tap: Tap): Promise<Done | 'none'>;
  /** 编成要存的那一张 PNG。`box`：哪一块格子。 */
  pack(mask: Mask, box: Room): Promise<Uint8Array<ArrayBuffer>>;
  /** 此刻在哪儿算，测试台和诊断看。 */
  where(): 'thread' | 'page';
  stop(): void;
}
interface One { asked: Asked; done(result: Answer): void; failed(error: unknown): void }

export function createBackstage(start: (() => Worker) | null): Backstage {
  let thread: Worker | null = null;
  let tried = start === null;
  let count = 0;
  const waiting = new Map<number, One>();
  const here = ({ asked, done, failed }: One): void => void doing(asked).then(done, failed);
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
    thread.onmessage = ({ data: { n, done, error } }: MessageEvent<{ n: number; done?: Answer; error?: string }>) => {
      const one = waiting.get(n);
      waiting.delete(n);
      if (!one) return;
      if (!done) return one.failed(new Error(error));
      if (typeof done === 'object' && 'mask' in done) keepLines(done.mask, done.lines);
      one.done(done);
    };
    return thread;
  }
  const ask = (asked: Asked): Promise<Answer> => new Promise((done, failed) => {
    const one = { asked, done, failed };
    const to = open();
    if (!to) return here(one);
    const n = (count += 1);
    waiting.set(n, one);
    try {
      to.postMessage({ n, asked });
    } catch {
      fall();
    }
  });
  return {
    run: (job) => ask({ job }) as Promise<Done>,
    tap: (tap) => ask({ tap }) as Promise<Done | 'none'>,
    pack: (mask, box) => ask({ pack: mask, box }) as Promise<Uint8Array<ArrayBuffer>>,
    where: () => (open() ? 'thread' : 'page'),
    stop() {
      tried = true;
      thread?.terminate();
      thread = null;
      waiting.clear();
    },
  };
}
