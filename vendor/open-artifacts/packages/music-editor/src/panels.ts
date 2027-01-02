// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 音乐上的可调面板：怎么开、怎么采纳、停在哪都在 editor-kit 的 dials/，这里是音乐自己的那几样。
 *
 * - 算法交出的是一张动作单子，变成文档的那一步是宿主的 `code.asked`，和采纳时模块用的是同一份。单子里的地址照着哪几版，那几版先取到手才算。
 * - 效果盖在现在的编排上，画的、放的都照它（`tracks.lay`）。没在放时点一个方案，从它说的那一段前面放起；拨着的时候听的停一停再换。
 * - 换一格是要听的，不跟着指针先换。采纳以后退哪几项、接着拨怎么接，和图片、三维是同一条规矩，怎么切成项由宿主的 `code.dialItems` 答。
 *
 * 不碰页面。
 */
import type { JsonRecord, MusicLaid, ProposalControl, ProposalsCapability, TracksCapability } from '@openartifactsai/runtime';
import { createPanels as panelsOf, same, type PanelFormat, type Panels, type PanelSource } from '@openartifactsai/editor-kit/dials';

export interface PanelsHost {
  host: ProposalsCapability;
  tracks: TracksCapability;
  /** 没在放时点了一个方案：从它说的那一段前面放起。那一段就在开头，要等换过去再放的，回 `false`。 */
  start(thread: string): boolean;
}

type Documents = ReadonlyMap<string, unknown>;
/** 拨着的：还是那个方案，改的是多少。别的控件换一格就是换了一个方案。 */
const dialled = ({ kind }: ProposalControl): boolean => kind === 'slider' || kind === 'stepper' || kind === 'pad';

/** 面板算的那份内容：真的现在，不是盖着的。盖上、走带动了一下 `tracks` 也叫，和面板没关系，不往下传。 */
export function musicSource(tracks: TracksCapability): PanelSource {
  const facts = (): unknown[] => [tracks.documents(), tracks.ready(), tracks.readOnly()?.message];
  return {
    ready: tracks.ready,
    readOnly: tracks.readOnly,
    docs: tracks.documents as () => ReadonlyMap<string, object>,
    version: tracks.version,
    settled: tracks.settled,
    caughtUp: tracks.caughtUp,
    onChange(listener) {
      let known = facts();
      return tracks.onChange((event) => {
        const next = facts();
        if (!event.agent && next.every((one, i) => one === known[i])) return;
        known = next;
        listener(event);
      });
    },
    words: tracks.words as Readonly<Record<string, string>>,
  };
}

export function createPanels({ host, tracks, start }: PanelsHost): Panels {
  const { asked, dialItems } = tracks.code;
  const source = musicSource(tracks);
  let laid: MusicLaid | null = null;
  /** 点了一个方案，等它画出来就放。 */
  let owed = false;
  /** 点了一个方案，替人从那一处前面放起来了，那个方案还没画出来。 */
  let begun = false;
  const drawn = (): void => {
    begun = false;
    if (!owed) return;
    owed = false;
    tracks.play(0);
  };
  const rest = (): void => {
    owed = begun = false;
  };
  const format: PanelFormat<ReadonlyMap<number, Documents | undefined>> = {
    idOf: (path) => path,
    ...dialItems,
    fetch: async (proposal) => new Map(await Promise.all(asked.versions(proposal).map(async (version) => [version, await tracks.past(version)] as const))),
    settle: (docs, changed, _, given, landed) => asked.settle({ at: (version) => given.get(version) })(docs, changed, landed),
    cover(changes, by) {
      if (!changes || !by) {
        laid = null;
        return tracks.lay(null, false, begun);
      }
      const which = JSON.stringify([by.proposal.id, ...by.proposal.controls.filter((one) => !dialled(one)).map(({ id }) => by.inputs[id])]);
      if (laid?.which !== which || !same(laid.changes, changes)) {
        laid = { changes: changes as Readonly<Record<string, JsonRecord | null>>, which, gone: source.words['cut'] ?? '' };
        tracks.lay(laid, true, begun);
      }
      drawn();
    },
    bare: drawn,
  };
  const panels = panelsOf(host, source, format, () => {}, () => {});
  return {
    ...panels,
    about: () => [], // 一处的号是锚，说不出一步、一条轨的
    open(id, changed) {
      rest();
      const opened = panels.open(id, changed);
      const proposal = host.list().find((one) => one.id === id);
      if (!opened || !proposal) return null;
      const { peek, name, tapped, ...panel } = opened;
      return {
        ...panel,
        set(control, value) {
          const one = proposal.controls.find((each) => each.id === control);
          const { busy, inputs } = panel.state();
          // 声音要在手点下去的这一下里起：iPhone 上等算完再放，就放不出来了。
          if (one?.kind === 'choice' && !busy && !tracks.state().playing && !same(inputs[control], value)) {
            begun = start(proposal.thread);
            owed = !begun;
          }
          panel.set(control, value);
        },
        hold(on) {
          if (!on && laid) tracks.lay(laid); // 松手：听的不用再等
        },
        close() {
          rest();
          panel.close();
        },
      };
    },
    stop() {
      rest();
      panels.stop();
    },
  };
}
