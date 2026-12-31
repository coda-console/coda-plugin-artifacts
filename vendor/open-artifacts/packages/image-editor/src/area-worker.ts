// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 后台线程那一头：来一件算一件。 */
import { moves, work, type Job } from './area-work.ts';

const self = globalThis as unknown as { onmessage: ((event: MessageEvent<{ n: number; job: Job }>) => void) | null; postMessage(message: unknown, moved?: Transferable[]): void };
self.onmessage = ({ data: { n, job } }) => {
  try {
    const done = work(job);
    self.postMessage({ n, done }, moves(done));
  } catch (error) {
    self.postMessage({ n, error: String(error) });
  }
};
