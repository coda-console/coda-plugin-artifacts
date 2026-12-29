// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 正在一处一处加减时，底下换成的那一条和 Esc。几种格式共用；上面写什么、有哪几颗由 {@link pickingBar} 定。 */
import { flushSync } from 'react-dom';
import type { Chrome } from '../chrome/index.ts';
import type { CommentsController } from './comments.ts';
import { focusComposer } from './composer-focus.ts';
import type { ManyPlaces } from './places.ts';
import { pickingBar } from './picks.ts';

/** 底下那几颗、和它们一样的快捷键都这么按：卡片当场画出来，还在这一下点按里时把光标放回去，晚了 iPhone 不出键盘。 */
export function pressPick(run: () => void): void {
  flushSync(run);
  focusComposer();
}

/**
 * `draw`：批注这边没动静、那一条却该变时叫一声：格式自己存着的几处（{@link ManyPlaces.hand}）变了，中间那几颗变了。`escaped`：Esc 在别处听到的（网页的框里）转给它，回答用掉没有。
 * 一处一句的格式，叫了也什么都不做。
 */
export function hostPicking<A>(chrome: Chrome, comments: CommentsController<A>): { draw(): void; escaped(): boolean; stop(): void } {
  const { picks, store } = comments;
  if (!picks) return { draw() {}, escaped: () => false, stop() {} };
  let face = '';
  const now = () => pickingBar(picks, store.getState().adding);
  /** 样子没变就不重交，所以点的时候再问一遍现在的是哪一颗：几处可能已经换过了。 */
  const press = (id: string) => (): void => {
    const bar = now();
    const one = bar && [...bar.acts, bar.go].find((each) => each.id === id);
    if (!one || one.disabled) return;
    if (id.startsWith('pick-')) pressPick(one.run);
    else one.run();
  };
  const draw = (): void => {
    const bar = now();
    const next = bar === null ? '' : JSON.stringify(bar);
    if (next === face) return;
    face = next;
    chrome.picking(bar && { ...bar, acts: bar.acts.map((one) => ({ ...one, run: press(one.id) })), go: { ...bar.go, run: press(bar.go.id) } });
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
