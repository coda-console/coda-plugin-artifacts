// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 说一句时附上「那时网页上是什么样」：留话框一开就问，发出时带上。接法是批注控制器的 `look`（editor-kit 的 CommentsAdapter）：
 * `look: createLooks(page)`。发送不为它停：没答完最多再等 {@link WAIT_MS} 毫秒，还没有、对不上现在这一版，就不带。
 */
import type { CommentLook } from '@openartifactsai/runtime';
import type { Page } from './page.ts';

export const WAIT_MS = 300;

export interface Looks {
  /** 留话框在这一处开了。 */
  ahead(anchor: string): void;
  /** 要发了：那几句话和那时是第几版。 */
  take(anchor: string): Promise<CommentLook | undefined>;
}

export function createLooks(page: Pick<Page, 'why' | 'file' | 'on'>): Looks {
  let held: { anchor: string; answer: Promise<CommentLook | undefined> } | null = null;
  const ask = (anchor: string): Promise<CommentLook | undefined> => {
    const answer = page.why(anchor).then((found) => (found?.words && found.version !== undefined ? { version: found.version, text: found.words } : undefined), () => undefined);
    held = { anchor, answer };
    return answer;
  };
  page.on('file', () => void (held && ask(held.anchor))); // 换了一版，问过的不算了
  return {
    ahead: (anchor) => void ask(anchor),
    async take(anchor) {
      const answer = held?.anchor === anchor ? held.answer : ask(anchor);
      held = null;
      const found = await Promise.race([answer, new Promise<undefined>((done) => { setTimeout(done, WAIT_MS); })]);
      return found?.version === page.file().version ? found : undefined;
    },
  };
}
