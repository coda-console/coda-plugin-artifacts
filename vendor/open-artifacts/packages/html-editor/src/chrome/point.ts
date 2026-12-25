// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 指一处：外框上那一颗、页面四周的边、贴着选中的那一条。 */
import type { Desk } from '../desk.ts';
import type { BottomBar } from './bottom.ts';

export function connectPoint(bar: BottomBar, { page, pointing }: Desk): () => void {
  const draw = (): void => {
    const { on } = pointing.get();
    page.place.toggleAttribute('data-pointing', on);
    bar.point({ on, toggle: () => pointing.point(!pointing.get().on) });
  };
  draw();
  const stop = pointing.subscribe(draw);
  return () => {
    stop();
    bar.point(null);
  };
}
