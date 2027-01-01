// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「调整」：怎么接到外框上在 editor-kit 的 dials/connect.ts，这里把图片的手、选中和批注说的那一层交给它。 */
import { connectDials, type Dials, type DialsHost } from '@openartifactsai/editor-kit/dials/connect';
import type { Desk } from './desk.ts';
import { createPanels } from './panels.ts';

export interface TuneHost extends Omit<DialsHost, 'desk' | 'source' | 'panels' | 'saidOf'> {
  desk: Desk;
  /** 那条批注说的是哪一层。 */
  layerOf(anchor: string): string | null;
}
export type Tune = Dials;

export const connectTune = ({ desk, layerOf, ...rest }: TuneHost): Tune => connectDials({
  ...rest,
  source: desk.layers,
  desk: {
    release: () => desk.hold({}), undo: desk.undo, redo: desk.redo, viewing: desk.viewing, onChange: desk.onChange,
    picked: (changed) => desk.hand.subscribe(({ picked }) => changed(picked ? [picked.id] : [])),
  },
  panels: (redraw, learned) => createPanels(rest.host, desk, redraw, learned),
  saidOf({ anchor }) { // 说的是底图的不跟着底图走
    const layer = layerOf(anchor);
    return layer && layer !== 'photo' ? [layer] : [];
  },
});
