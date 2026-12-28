// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手上正在弄的，和此刻画着的那一份图层：选中谁、圈着哪一块、正拖着谁。各处（舞台、图层那一块、选中条、批注）都从这里问，变了从这里听。
 * 改动只经 `act` 交给宿主，这里不记旧样子；没松手的那一下只盖在画面上，不算一步。
 */
import type { LayerAction, LayersCapability, PictureCanvas, PictureDocs } from '@openartifactsai/runtime';
import type { Camera } from './camera.ts';
import type { Layer } from './pieces.ts';
import { layerIn, pathOf, seen, type Point, type Sight } from './sight.ts';
import { watched, type Watched } from './watch.ts';

export interface Hand {
  /** 选中的那一层；`p` 是点在哪儿，从图层那一块选的没有。 */
  picked: { id: string; p: Point | null } | null;
  /** 圈着的一块。 */
  area: Point[] | null;
  /** 正在画的那一圈，一路经过的点。 */
  path: Point[] | null;
  /** 拿在手上的。 */
  tool: 'area' | null;
  /** 正拖着的那一层，拖到哪了。 */
  drag: { id: string; at: Point } | null;
}
const EMPTY: Hand = { picked: null, area: null, path: null, tool: null, drag: null };

export interface Desk {
  layers: LayersCapability;
  sight: Sight;
  camera: Camera;
  touch: boolean;
  hand: Watched<Hand>;
  /** 此刻画着的：正拖着的那一下也算上。没变还是同一个对象。 */
  docs(): PictureDocs;
  layer(id: string): Layer | null;
  paper(): { w: number; h: number } | null;
  mayEdit(): boolean;
  /** 拖得动的：字、小图，看得见的。原图、调色拖不动。 */
  movable(id: string): boolean;
  /** 那一点从上到下有谁。手指粗，容得多一点。 */
  under(p: Point): string[];
  /** 撤得了、重做得了：刚做、还没听到准话的也撤得了。 */
  steps(): { undo: boolean; redo: boolean };
  act(action: LayerAction): void;
  /** 只留交来的这几样，别的放下。 */
  hold(next: Partial<Hand>): void;
  /** 图层或手上的变了（看哪儿变了听 `camera`）。 */
  onChange(watcher: () => void): () => void;
  stop(): void;
}

export interface DeskHost {
  layers: LayersCapability;
  sight: Sight;
  camera: Camera;
  touch: boolean;
  /** 底中一闪的一句。 */
  say(text: string): void;
  /** 人刚改了一处。 */
  changed(): void;
}

export function createDesk({ layers, sight, camera, touch, say, changed }: DeskHost): Desk {
  const hand = watched<Hand>(EMPTY);
  const watchers = new Set<() => void>();
  let going = 0;
  let last: { docs: PictureDocs; drag: Hand['drag']; out: PictureDocs } | null = null;

  const docs = (): PictureDocs => {
    const now = layers.docs();
    const { drag } = hand.get();
    if (last?.docs === now && last.drag === drag) return last.out;
    const layer = drag && now.get(pathOf(drag.id));
    const out = layer ? new Map(now).set(pathOf(drag.id), { ...(layer as Layer), at: drag.at }) : now;
    last = { docs: now, drag, out };
    return out;
  };
  const tell = (): void => {
    for (const watcher of [...watchers]) watcher();
  };
  const layer = (id: string): Layer | null => layerIn(docs(), id);
  const mayEdit = (): boolean => layers.ready() && layers.readOnly() === null;
  const picture = (): PictureCanvas | null => (docs().get('canvas') as PictureCanvas | undefined) ?? null;

  let src = picture()?.src;
  const stops = [
    hand.subscribe(tell),
    layers.onChange(({ said }) => {
      const now = picture()?.src;
      const { picked, drag } = hand.get();
      // 图在外面换过：手上的都是照旧样子指的。
      if (src !== undefined && now !== src) hand.set(EMPTY);
      // 别处删了：不再选着，正拖着的当没拖。
      else hand.set({ picked: picked && layer(picked.id) ? picked : null, drag: drag && layers.docs().has(pathOf(drag.id)) ? drag : null });
      src = now;
      if (said) say(said);
      tell();
    }),
  ];

  return {
    layers, sight, camera, touch, docs, layer, mayEdit,
    hand: { get: hand.get, subscribe: hand.subscribe },
    paper: picture,
    movable(id) {
      const found = mayEdit() ? layer(id) : null;
      return found !== null && (found.kind === 'text' || found.kind === 'picture') && seen(found);
    },
    under: (p) => sight.under(docs(), p, (touch ? 12 : 5) / camera.get().zoom),
    steps() {
      const { undo, redo } = layers.steps();
      return { undo: undo !== null || going > 0, redo: redo !== null };
    },
    act(action) {
      if (!mayEdit()) return;
      const back = action.do === 'undo' || action.do === 'redo';
      if (!back) going += 1;
      void layers.act(action).then((receipt) => {
        if (!back) going -= 1;
        const undone = receipt?.undone;
        if (undone && undone.skipped.length > 0) say(undone.done ? `有 ${undone.skipped.length} 处后来又改过，留着没动` : `${action.do === 'undo' ? '撤' : '重做'}不了：后来又改过，留着没动`);
        tell();
      });
      changed();
    },
    hold: (next) => hand.set({ ...EMPTY, ...next }),
    onChange(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    stop() {
      for (const stop of stops) stop();
      watchers.clear();
    },
  };
}
