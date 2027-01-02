// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「调整」：怎么接到外框上在 editor-kit 的 dials/connect.ts，这里把音乐的手、圈着的几处和批注说的那一处交给它。一处的号就是它的锚。 */
import type { Rect } from '@openartifactsai/editor-kit/chrome';
import { connectDials, type Dials, type DialsDesk, type DialsHost } from '@openartifactsai/editor-kit/dials/connect';
import type { TracksCapability } from '@openartifactsai/runtime';
import { createPanels, musicSource } from './panels.ts';

export interface TuneHost extends Omit<DialsHost, 'desk' | 'source' | 'panels' | 'saidOf' | 'sameId' | 'reveal' | 'redraw'>, Pick<DialsDesk, 'undo' | 'redo' | 'viewing'> {
  tracks: TracksCapability;
  rectOf(anchor: string): Rect | null;
  /** 圈着的换了，叫一声现在圈着哪几处。 */
  onPicked(listener: (anchors: readonly string[]) => void): () => void;
  /** 两个锚说的是不是同一处。 */
  same(a: string, b: string): boolean;
  /** 把 `anchor` 那一处带到眼前。 */
  reveal(anchor: string): void;
  /** 从 `anchor` 那一处前面放起；它就在开头，没有前面可放的，回 `false`。 */
  start(anchor: string): boolean;
}
export type Tune = Dials;

export function connectTune({ tracks, undo, redo, viewing, onPicked, same, reveal, start, ...rest }: TuneHost): Tune {
  const anchorOf = (thread: string): string => rest.comments.store.getState().threads.find((one) => one.id === thread)?.anchor ?? '';
  return connectDials({
    ...rest,
    source: musicSource(tracks),
    desk: { release() {}, undo, redo, viewing, onChange: tracks.onChange, picked: onPicked },
    panels: () => createPanels({ host: rest.host, tracks, start: (thread) => viewing() || start(anchorOf(thread)) }),
    saidOf: ({ anchor }) => (anchor ? [anchor] : []),
    sameId: same,
    reveal: ([anchor]) => anchor && reveal(anchor),
    redraw() {},
  });
}
