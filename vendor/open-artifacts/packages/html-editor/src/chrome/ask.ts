// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 底边那颗「请助手做」：开着没有、为什么用不了。 */
import type { PageAsk } from '../ask.ts';
import type { Old } from '../desk.ts';
import type { BottomBar } from './bottom.ts';

export function connectAsk(bar: BottomBar, ask: PageAsk, old: Old): () => void {
  let shown = '';
  const draw = (): void => {
    const [on, why] = [ask.store.getState().full !== null, ask.refusal()];
    const now = JSON.stringify([on, why]);
    if (now === shown) return;
    shown = now;
    bar.ask({ on, toggle: ask.toggle, ...(why === null ? {} : { why }) });
  };
  draw();
  const stops = [ask.store.subscribe(draw), old.subscribe(draw)];
  return () => {
    for (const stop of stops) stop();
    bar.ask(null);
  };
}
