// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 正在一处一处加减时，底下换成的那一条和 Esc。几种格式共用；上面写什么、有哪几颗由 {@link pickingBar} 定。 */
import { flushSync } from 'react-dom';
import type { Chrome } from '../chrome/index.ts';
import type { CommentsController } from './comments.ts';
import { focusComposer } from './composer-focus.ts';
import { pickingBar, type PickingBar } from './picks.ts';

/**
 * `draw`：格式中间那几颗变了（批注这边没动静）时叫一声。`escaped`：Esc 在别处听到的（网页的框里）转给它，回答用掉没有。
 * 一处一句的格式，叫了也什么都不做。
 */
export function hostPicking<A>(chrome: Chrome, comments: CommentsController<A>): { draw(): void; escaped(): boolean; stop(): void } {
  const { picks, store } = comments;
  if (!picks) return { draw() {}, escaped: () => false, stop() {} };
  let face = '';
  /** 卡片当场画出来，还在这一下点按里时把光标放回去：晚了 iPhone 不出键盘。 */
  const then = (run: () => void) => (): void => {
    flushSync(run);
    focusComposer();
  };
  const facing = (bar: PickingBar | null): string => (bar === null ? '' : JSON.stringify(bar));
  const draw = (): void => {
    const bar = pickingBar(picks, store.getState().adding);
    const next = facing(bar);
    if (next === face) return;
    face = next;
    chrome.picking(bar && { ...bar, acts: bar.acts.map((one) => (one.id.startsWith('pick-') ? { ...one, run: then(one.run) } : one)), go: { ...bar.go, run: then(bar.go.run) } });
  };
  const escaped = (): boolean => {
    let used = false;
    flushSync(() => { used = picks.escape(); });
    if (used) focusComposer();
    return used;
  };
  const key = (event: KeyboardEvent): void => {
    // 开着层的时候，这一下先归外框收层。
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || chrome.state.get().layer !== null || !escaped()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', key, true);
  const unfollow = store.subscribe(draw);
  draw();
  return {
    draw,
    escaped,
    stop() {
      unfollow();
      window.removeEventListener('keydown', key, true);
      if (face !== '') chrome.picking(null);
      face = '';
    },
  };
}
