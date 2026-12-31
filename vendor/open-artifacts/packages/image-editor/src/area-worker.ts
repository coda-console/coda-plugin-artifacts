// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 后台线程那一头：来一件算一件。 */
import { doing, moves, type Asked } from './area-work.ts';

const self = globalThis as unknown as { onmessage: ((event: MessageEvent<{ n: number; asked: Asked }>) => void) | null; postMessage(message: unknown, moved?: Transferable[]): void };
self.onmessage = ({ data: { n, asked } }) => void doing(asked).then(
  (done) => self.postMessage({ n, done }, moves(done)),
  (error) => self.postMessage({ n, error: String(error) }),
);
