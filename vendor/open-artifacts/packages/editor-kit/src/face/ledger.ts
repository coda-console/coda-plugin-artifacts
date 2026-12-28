// 已修改（Coda Artifacts）：新增文件。卡片里的图画之前记在哪一本账上。见 vendor/open-artifacts/CHANGES.md。
import { createStarter, newRun, pageClock, type FrameHost } from '../frame/start.ts';
import { starter, useStarts } from '../frame/starts.ts';
import type { Ledger } from '../paper/rounds.ts';

/** 宿主给的一项能力；没有是 null。 */
const use = async (name: string): Promise<FrameHost | null> =>
  ((await (globalThis as { openartifacts?: { use(name: string): Promise<unknown> } }).openartifacts?.use(name).catch(() => null)) as FrameHost | null | undefined) ?? null;

/**
 * 图也可能把页面卡死，和网页排同一个队：起跑一样完了才下一样，真卡死了只怪正在起跑的，不连累别的卡。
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
