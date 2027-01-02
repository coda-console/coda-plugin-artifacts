// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 三维上的可调面板：怎么开、怎么采纳、停在哪都在 editor-kit 的 dials/，这里是三维自己的那几样：一件切成哪几项、外形怎么量、写进去会是什么样、盖在画面上。
 *
 * 采纳的一定是眼前看着的：摆放正让人拿着、手上没交的正盖着同一项、或按着「看原来的」时，头一下只把它画出来，再点一下才采纳。此刻画哪几项由 desk.ts 一处答。
 */
import type { CommentThread, Proposal, ProposalsCapability } from '@openartifactsai/runtime';
import { createPanels, docsOver, type PanelFormat, type Panels, type PanelSource } from '@openartifactsai/editor-kit/dials';
import { connectDials, type Dials, type DialsHost } from '@openartifactsai/editor-kit/dials/connect';
import type { Desk } from './desk.ts';
import { MODEL, modelOf, type ModelCode, type ModelData, type PartsCapability, type Table } from './host.ts';

/** 面板试着的先收着时，面板底下那一行。 */
export const WITHHELD = '你手上正改着，面板的先收着；点「采纳」先画出来看';

export interface ModelPanelHost {
  code: ModelCode;
  desk: Pick<Desk, 'cover'>;
  /** 眼前这份原件的描述：改动放不放得回去照它试。 */
  json(): unknown;
  outlines(): Readonly<Record<string, number[]>>;
  nameOf(part: string): string;
}
/** 写来的那四样，有的才有。 */
const shapeOf = ({ move, rotate, scale, paint }: ModelData): object => ({ move, rotate, scale, paint });

export function modelFormat({ code: { edit, panel }, desk, json, outlines, nameOf }: ModelPanelHost): PanelFormat {
  return {
    ...edit.dialItems, // 一件切成的一项一项：认的那半不算，面板动不了它
    idOf: (path) => path,
    still: true,
    boxes: () => ({ boxes: outlines() as never, whole: true }),
    /** 先核：那四样像不像样，是不是只动了那四样，不合规矩的不往下走。都合了才归整成存下来的样子（和模块收采纳时是同一个函数），再照原件放一遍：放不回去的说是哪一件、为什么。 */
    settle(docs, changes) {
      const table = docs as unknown as Table;
      const size = edit.sizeOf(modelOf(table));
      const unreadable = [...changes].flatMap(([path, data]) => {
        const had = table.get(path) ?? null;
        const reason = (had && data ? edit.checkEdits(path, { ...had, ...shapeOf(data as never) }) : undefined) ?? panel.panelRefused(path, had, data);
        return reason === undefined ? [] : [{ path, what: had ? nameOf(path) : path, reason }];
      });
      if (unreadable.length > 0) return { changes, unreadable };
      const next = new Map([...changes].map(([path, data]) => [path, edit.tidy(data as never, size)] as const));
      if (next.size > 0) try {
        edit.put(json(), docsOver(table, Object.fromEntries(next) as never) as Table);
      } catch (error) {
        const { path = [...next.keys()][0]!, message } = error as Error & { path?: string };
        unreadable.push({ path, what: nameOf(path), reason: message });
      }
      return { changes: next as never, unreadable };
    },
    cover: (changes) => desk.cover(changes),
  };
}

/** 面板算的那份内容：存着的文档，认的和改的都在。看着旧版本、换了文件还没画出来时不算准备好。 */
export const modelSource = (parts: PartsCapability, desk: Pick<Desk, 'here' | 'settle'>): PanelSource => ({
  ready: () => parts.ready() && desk.here(),
  readOnly: parts.readOnly,
  docs: parts.docs as () => ReadonlyMap<string, object>,
  version: parts.version,
  // 手上还有没交的先交：面板照交完的重算，写进去的才是眼前这份。
  settled() {
    desk.settle();
    return parts.settled();
  },
  caughtUp: parts.caughtUp,
  onChange: parts.onChange,
  words: parts.words,
  ended: ({ base }: Proposal) => (base !== undefined && parts.ready() && modelOf(parts.docs()).src !== base ? parts.replaced : null),
});

/** 拨旋钮、采纳都先问手上那只手。`shaded` 在收着的、画出来的变了时叫，面板跟着重写那一行。 */
export function handed(panels: Panels, desk: Desk): { panels: Panels; shaded(): void } {
  let tell = (): void => {};
  return {
    shaded: () => tell(),
    panels: {
      ...panels,
      open(id, changed) {
        const panel = panels.open(id, changed);
        if (!panel) return null;
        tell = changed;
        return {
          ...panel,
          state() {
            const state = panel.state();
            return desk.withheld() && !state.busy ? { ...state, news: WITHHELD } : state;
          },
          set(control, value) {
            desk.turn();
            panel.set(control, value);
          },
          preset(inputs) {
            desk.turn();
            panel.preset(inputs);
          },
          reset() {
            desk.turn();
            panel.reset();
          },
          adopt: () => (desk.withheld() ? desk.uncover() : panel.adopt()),
          close() {
            tell = () => {};
            panel.close();
          },
        };
      },
    },
  };
}

export interface TuneHost extends Omit<DialsHost, 'desk' | 'source' | 'panels' | 'saidOf'>, Omit<ModelPanelHost, 'desk'> {
  parts: PartsCapability;
  desk: Desk;
  viewing(): boolean;
  /** 画面换了；选着的换了，叫一声现在选着哪几件。 */
  onDrawn(listener: () => void): () => void;
  onPicked(listener: (parts: readonly string[]) => void): () => void;
  /** 那条批注说着哪几件。 */
  partsOf(thread: CommentThread): readonly string[];
}
export interface Tune extends Dials { shaded(): void }

export function connectTune({ parts, desk, viewing, onDrawn, onPicked, partsOf, code, json, outlines, nameOf, ...rest }: TuneHost): Tune {
  const source = modelSource(parts, desk);
  let shaded = (): void => {};
  const host: ProposalsCapability = rest.host;
  const dials = connectDials({
    ...rest, source,
    desk: { release: desk.settle, undo: desk.undo, redo: desk.redo, viewing, onChange: onDrawn, picked: onPicked },
    panels(redraw, learned) {
      const made = handed(createPanels(host, source, modelFormat({ code, desk, json, outlines, nameOf }), redraw, learned), desk);
      ({ shaded } = made);
      return made.panels;
    },
    saidOf: (thread) => partsOf(thread).filter((part) => part !== MODEL), // 说整个模型的不描哪一件
  });
  return { ...dials, shaded: () => shaded() };
}
