// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一轮一轮地画图：先后、什么时候画、画之前记一笔。不碰页面，所以能单测。
 *
 * 画图在页面这条线上算，开始了就停不下来：碰上算不完的一张，整个视图卡死，重开同一份又会卡死。所以和网页用同一套起跑记录
 * （frame/start.ts、模块的 plugin/lib/frames.mjs）：一轮记一笔，记到了才画，画完稳住几秒划掉。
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

interface Round {
  jobs: readonly Job[];
  over: boolean;
  /** 记到了，或者记不上：可以画了。 */
  went: boolean;
  recorded: boolean;
  /** 画它们的脚本都到了。先等它，再看人忙不忙：等的那一会儿人可能滚起来了。 */
  loaded: Promise<unknown>;
  done: boolean;
  held(): void;
}

export function createRounds({ starts, busy, clock, run }: { starts: () => Promise<FrameHost | null>; busy: () => boolean; clock: StartClock; run: string }): Rounds {
  const rounds = new Map<string, Round>();
  /** 先不画的几段源码。改过的就算新的。 */
  const stopped = new Set<string>();
  let latest: Round | null = null;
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
      round.recorded = said.how === 'go';
      if (round.done) return void starter.loaded(id);
      if (round.went) return;
      round.went = true;
      void work(id, round);
    },
  });
  async function work(id: string, round: Round): Promise<void> {
    const left = [...round.jobs];
    await round.loaded;
    while (left.length > 0) {
      while (busy() && !round.over) await sleep(BUSY_MS);
      if (round.over) return;
      const far = left.map((job) => job.far());
      await left.splice(far.indexOf(Math.min(...far)), 1)[0]!.draw();
      // 让页面先把这一张画出来、听一听人在干什么。
      await sleep(0);
    }
    if (round.over) return;
    round.done = true;
    if (round.recorded) starter.loaded(id);
    else starter.drop(id);
  }
  const open = async (jobs: readonly Job[], all: readonly string[], wait: number, held: (id: string) => void): Promise<void> => {
    const id = `round-${(count += 1)}`;
    const round: Round = { jobs, over: false, went: false, recorded: false, loaded: Promise.resolve(), done: false, held: () => held(id) };
    rounds.set(id, round);
    if (wait > 0) await sleep(wait);
    while (busy() && !round.over) await sleep(BUSY_MS);
    if (round.over) return;
    round.loaded = Promise.all(jobs.map((job) => job.load()));
    starter.want(id, pageKey(all.join('\n\0')), () => ({}));
  };
  const drop = (): void => {
    for (const [id, round] of rounds) {
      round.over = true;
      starter.drop(id);
    }
    rounds.clear();
    latest = null;
  };

  return {
    start(jobs, all) {
      drop();
      const often = clock.now() - last < 2 * SETTLE_MS;
      last = clock.now();
      const fresh = jobs.filter((job) => !stopped.has(job.code));
      for (const job of jobs) if (stopped.has(job.code)) job.held();
      if (fresh.length === 0) return;
      void open(fresh, all, often ? SETTLE_MS : 0, (id) => {
        latest = rounds.get(id)!;
        latest.done = true; // 这一轮不画了：以后记到了，只为划掉
        for (const job of fresh) {
          stopped.add(job.code);
          job.held();
        }
      });
    },
    force(job) {
      stopped.delete(job.code);
      const whole = latest;
      const draw = async (): Promise<void> => {
        await job.draw();
        const id = [...rounds].find(([, one]) => one === whole)?.[0];
        if (id !== undefined && whole!.jobs.every((one) => !stopped.has(one.code))) starter.force(id);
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
