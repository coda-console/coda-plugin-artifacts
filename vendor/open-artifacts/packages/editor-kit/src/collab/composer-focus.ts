// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * The focus of the comment being written, for a caller that has just drawn
 * its box (react-dom's `flushSync`) and is still inside the press that asked:
 * only then does an iPhone bring up or keep its keyboard. No views here, so
 * an editor's plain modules can import it.
 */

let openBox: HTMLElement | null = null;

/** The composer names its box while it is drawn; returns the way to take the name back. */
export function holdComposer(box: HTMLElement | null): () => void {
  openBox = box;
  return () => {
    if (openBox === box) openBox = null;
  };
}

export function focusComposer(): void {
  openBox?.focus({ preventScroll: true });
}
