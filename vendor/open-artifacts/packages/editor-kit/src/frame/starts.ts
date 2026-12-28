// 已修改（Coda Artifacts）：新增文件。编辑器这一页用的那一个起跑的（start.ts），等到了什么放进界面读得到的地方。从 start.ts 分出来，不用 zustand 的也能用 start.ts。见 vendor/open-artifacts/CHANGES.md。
import { create } from 'zustand';
import type { Ledger } from '../paper/rounds.ts';
import { createStarter, newRun, pageClock, type FrameHost, type Said, type Starter } from './start.ts';

/** 这一页各处等到了什么。 */
export const useStarts = create<{ starts: ReadonlyMap<string, Said> }>()(() => ({ starts: new Map() }));

/** 宿主给的一项能力；没有是 null。 */
const use = async (name: string): Promise<FrameHost | null> =>
  ((await (globalThis as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts?.use(name).catch(() => null)) as FrameHost | null | undefined) ?? null;

/** 给现在这份文件用的一个。能力跟着文件走：同一页里换了一份，原来那一份的请求全被掐断，所以每份各取各的。 */
function fileStarter(): Starter {
  let host: FrameHost | null | undefined;
  let mine = true;
  const made = createStarter({
    async host() {
      if (host !== undefined) return host;
      host = await use('frames');
      return host;
    },
    tell(id, said) {
      if (!mine) return;
      useStarts.setState(({ starts }) => {
        const next = new Map(starts);
        if (said) next.set(id, said);
        else next.delete(id);
        return { starts: next };
      });
    },
    clock: pageClock,
    run: newRun(),
  });
  return {
    ...made,
    end() {
      mine = false;
      made.end();
    },
  };
}
let current: Starter | undefined;
export const starter = (): Starter => (current ??= fileStarter());

/**
 * 这一页里不是网页、也可能把页面卡死的（白板卡片里的图），和网页排同一个队：起跑一样完了才下一样，真卡死了只怪正在起跑的，不连累别的卡。
 * 放不了隔离框的客户端上没有网页在跑，另起一个只记账的。`tell` 会听到别人的编号，自己认。
 */
export async function joinStarts(): Promise<Ledger> {
  if ((await use('frames'))?.here !== 'yes') return (tell) => createStarter({ host: () => use('starts'), tell, clock: pageClock, run: newRun() });
  return (tell) => {
    const mine = starter();
    const end = useStarts.subscribe(({ starts }, { starts: before }) => {
      for (const [id, said] of starts) if (said !== before.get(id)) tell(id, said);
    });
    return { want: mine.want, drop: mine.drop, leave() {}, end };
  };
}

/** 这份文件卸下（同一页里换一份、回首页）：下一份从头来。 */
export function resetStarts(): void {
  current?.end();
  current = undefined;
  useStarts.setState({ starts: new Map() });
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('openartifacts:leaving', () => current?.leave());
