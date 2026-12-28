// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一轮一轮地画图：先后、什么时候画、画之前记一笔。不碰页面，所以能单测。
 *
 * 画图在页面这条线上算，开始了就停不下来：碰上算不完的一张，整个视图卡死，重开同一份又会卡死。所以和网页用同一套起跑记录
 * （frame/start.ts、模块的 plugin/lib/frames.mjs）：一轮记一笔，记到了才画，画完停半秒划掉（图画完就完了，不像网页还有脚本在后面跑）。
 * 记的是正文里所有的图合起来的指纹，不只这一轮要画的：改了其中一张才卡死的，重开时整份一起画，也对得上。
 * 上次没划掉的，这一轮都先不画，人点哪张画哪张；几张都这样画出来了，把那一笔也划掉。记不上（后台没回应、没有这个能力）照画，不拦人。
 */
import { pageKey } from '../frame/key.ts';
import { createStarter, type FrameHost, type StartClock } from '../frame/start.ts';

export interface Job {
  code: string;
  /** 离眼前多远（像素），看得见的是 0：近的先画。 */
  far(): number;
  /** 先把画它的脚本取来。取不到也算完，`draw` 会再取。 */
  load(): Promise<void>;
  draw(): Promise<void>;
  /** 上次画到一半没画完：先不画，等人点（{@link Rounds.force}）。 */
  held(): void;
}

export interface Rounds {
  /** 这几张要画；上一轮没画完的不要了。`all`：正文里所有图的源码，画好了的也在内。 */
  start(jobs: readonly Job[], all: readonly string[]): void;
  /** 人点了先不画的这一张。 */
  force(job: Job): void;
  /** 页面要走，或被收起来。 */
  leave(): void;
  end(): void;
}

/** 人在滚、在拖的时候等一等再画，隔这么久再看，毫秒。 */
const BUSY_MS = 100;
/** 字接连在变（打字、拖着滑杆）：停这么久再画，毫秒。 */
const SETTLE_MS = 150;
/** 都画完了再停这么久才划掉，毫秒：页面把它们放上去也要算一算，那时也可能卡住。 */
const STEADY_MS = 500;

/** 一笔记下这么久还没画完，下一张之前重新记，毫秒。frame/start.ts 是给网页用的，4 秒没载入完就当没起来、把那一笔划掉；人滚了很久、脚本来得慢都会超过。 */
const FRESH_MS = 3000;

interface Round {
  /** 正文里所有图的源码。 */
  all: readonly string[];
  /** 还没画的。 */
  left: Job[];
  /** 这一笔什么时候记到的；没记上是 null。 */
  at: number | null;
  over: boolean;
  /** 记到了，或者记不上：可以画了。 */
  went: boolean;
  /** 画它们的脚本都到了。先等它，再看人忙不忙：等的那一会儿人可能滚起来了。 */
  loaded: Promise<unknown>;
  held(): void;
}

export function createRounds({ starts, busy, clock, run }: { starts: () => Promise<FrameHost | null>; busy: () => boolean; clock: StartClock; run: string }): Rounds {
  const rounds = new Map<string, Round>();
  /** 先不画的几段源码。改过的就算新的。 */
  const stopped = new Set<string>();
  /** 正文里现在所有图的源码。 */
  let codes: readonly string[] = [];
  let count = 0;
  let last = -Infinity;
  const sleep = (ms: number): Promise<void> => new Promise((done) => void clock.setTimeout(done, ms));
  const starter = createStarter({
    host: starts,
    clock,
    run,
    tell(id, said) {
      const round = rounds.get(id);
      // `empty`：画得慢，它以为没起来，会自己再记一次。
      if (!round || !said || said.how === 'empty') return;
      if (said.how === 'held') return round.held();
      if (said.how === 'go') round.at = clock.now();
      if (round.went) return;
      round.went = true;
      void work(id, round);
    },
  });
  async function work(id: string, round: Round): Promise<void> {
    const { left } = round;
    await round.loaded;
    while (left.length > 0) {
      while (busy() && !round.over) await sleep(BUSY_MS);
      if (round.over) return;
      if (round.at !== null && clock.now() - round.at > FRESH_MS) {
        round.went = false;
        return ask(id, round);
      }
      const far = left.map((job) => job.far());
      await left.splice(far.indexOf(Math.min(...far)), 1)[0]!.draw();
      // 让页面先把这一张画出来、听一听人在干什么。
      await sleep(0);
    }
    await sleep(STEADY_MS);
    if (round.over) return;
    forget(id);
  }
  /** 这一轮完了，或不要了：那一笔划掉。 */
  const forget = (id: string): void => {
    rounds.get(id)!.over = true;
    rounds.delete(id);
    starter.drop(id);
  };
  const ask = (id: string, { all }: Round): void => starter.want(id, pageKey(all.join('\n\0')), () => ({}));
  const open = async (jobs: readonly Job[], all: readonly string[], wait: number, held: (id: string) => void): Promise<void> => {
    const id = `round-${(count += 1)}`;
    const round: Round = { all, left: [...jobs], at: null, over: false, went: false, loaded: Promise.resolve(), held: () => held(id) };
    rounds.set(id, round);
    if (wait > 0) await sleep(wait);
    while (busy() && !round.over) await sleep(BUSY_MS);
    if (round.over) return;
    round.loaded = Promise.all(jobs.map((job) => job.load()));
    ask(id, round);
  };
  const drop = (): void => {
    for (const id of [...rounds.keys()]) forget(id);
  };

  return {
    start(jobs, all) {
      drop();
      codes = all;
      const often = clock.now() - last < 2 * SETTLE_MS;
      last = clock.now();
      const fresh = jobs.filter((job) => !stopped.has(job.code));
      for (const job of jobs) if (stopped.has(job.code)) job.held();
      if (fresh.length === 0) return;
      void open(fresh, all, often ? SETTLE_MS : 0, (id) => {
        const { left } = rounds.get(id)!;
        forget(id);
        for (const job of left) {
          stopped.add(job.code);
          job.held();
        }
      });
    },
    force(job) {
      stopped.delete(job.code);
      const draw = async (): Promise<void> => {
        await job.draw();
        // 都画出来了：整份的那一笔也划掉，下次打开不再拦。只有一张的，它自己的就是整份的。
        if (codes.length > 1 && codes.every((code) => !stopped.has(code))) void open([], codes, 0, (id) => starter.force(id));
      };
      void open([{ ...job, draw }], [job.code], 0, (id) => starter.force(id));
    },
    leave: starter.leave,
    end() {
      drop();
      starter.end();
    },
  };
}
