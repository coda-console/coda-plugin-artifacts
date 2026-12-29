// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一轮一轮地画图：先后、什么时候画、画之前记一笔。不碰页面，所以能单测。
 *
 * 画图在页面这条线上算，开始了就停不下来：碰上算不完的一张，整个视图卡死，重开同一份又会卡死。所以和网页用同一套起跑记录
 * （frame/start.ts、模块的 plugin/lib/frames.mjs）：一轮记一笔，记到了才画，画完停一停就划掉（图画完就完了，不像网页还有脚本在后面跑）。
 * 一笔里写着这一轮要画的每一张各自的指纹。白板的卡片只露出文档的一截，整页打开露出全部，改了一张的又是另一份：碰到其中哪一张都认得。
 * 上次没划掉的先不画：几张一起问到了，就一张一张另问，没卡过的照画。人点哪张画哪张，画完它那一份就划掉了。记不上（后台没回应、没有这个能力）照画，不拦人。
 */
import { pageKey } from '../frame/key.ts';
import type { Said, StartClock, Starter } from '../frame/start.ts';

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
  /** 这几张要画；上一轮没画完的不要了。 */
  start(jobs: readonly Job[]): void;
  /** 再加一组，不动别的，另记一笔（白板上的一张卡）。回答一个不要它了时叫的。 */
  add(jobs: readonly Job[]): () => void;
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
/** 都画完了再停这么久才划掉，毫秒：页面把它们放上去也要算一算，那时也可能卡住。后面还有别的组等着时少停一会儿。 */
const STEADY_MS = { last: 500, next: 60 };
/** 一笔记下这么久还没画完，下一张之前重新记，毫秒。frame/start.ts 是给网页用的，4 秒没载入完就当没起来、把那一笔划掉；人滚了很久、脚本来得慢都会超过。 */
const FRESH_MS = 3000;
/** 一笔里最多写几张；再多的画到了再记。 */
const MOST = 50;

interface Round {
  /** 哪一组的：一组可能分成几笔问。 */
  group: number;
  /** 人点的：上次没画完也画。 */
  force: boolean;
  /** 还没画的。 */
  left: Job[];
  /** 这一笔里写着哪几张。 */
  noted: ReadonlySet<string>;
  /** 这一笔什么时候记到的；没记上是 null。 */
  at: number | null;
  over: boolean;
  /** 记到了，或者记不上：可以画了。 */
  went: boolean;
  /** 画它们的脚本都到了。先等它，再看人忙不忙：等的那一会儿人可能滚起来了。 */
  loaded: Promise<unknown>;
}

/** 起跑的（frame/start.ts）里用到的几样。`tell`：等到了什么。 */
export type Ledger = (tell: (id: string, said: Said | null) => void) => Pick<Starter, 'want' | 'drop' | 'leave' | 'end'>;

export function createRounds({ ledger, busy, clock }: { ledger: Ledger; busy: () => boolean; clock: StartClock }): Rounds {
  const rounds = new Map<string, Round>();
  /** 先不画的几段源码。改过的就算新的。 */
  const stopped = new Set<string>();
  let count = 0;
  let groups = 0;
  let last = -Infinity;
  const sleep = (ms: number): Promise<void> => new Promise((done) => void clock.setTimeout(done, ms));
  const starter = ledger((id, said) => {
    const round = rounds.get(id);
    // `empty`：画得慢，它以为没起来，会自己再记一次。
    if (!round || !said || said.how === 'empty') return;
    if (said.how === 'held') return held(id, round);
    if (said.how === 'go') round.at = clock.now();
    if (round.went) return;
    round.went = true;
    void work(id, round);
  });
  /** 几张一起问的，不知道是哪一张：分开再问。 */
  function held(id: string, { left, group }: Round): void {
    forget(id);
    if (left.length > 1) return left.forEach((job) => void open([job], { group }));
    stopped.add(left[0]!.code);
    left[0]!.held();
  }
  async function work(id: string, round: Round): Promise<void> {
    const { left } = round;
    await round.loaded;
    while (left.length > 0) {
      if (busy()) {
        // 等人停手的时候没有东西在画：那一笔先划掉，别占着排队的位置（网页也在等），要画了再记。
        starter.drop(id);
        if (round.at !== null) round.at = -Infinity;
        while (busy() && !round.over) await sleep(BUSY_MS);
      }
      if (round.over) return;
      const next = nearest(left)[0]!;
      if (round.at !== null && (clock.now() - round.at > FRESH_MS || !round.noted.has(next.code))) {
        round.went = false;
        return ask(id, round);
      }
      left.splice(left.indexOf(next), 1);
      await next.draw();
      // 让页面先把这一张画出来、听一听人在干什么。
      await sleep(0);
    }
    await sleep(rounds.size > 1 ? STEADY_MS.next : STEADY_MS.last);
    if (!round.over) forget(id);
  }
  const nearest = (jobs: readonly Job[]): Job[] => jobs.map((job) => ({ job, far: job.far() })).sort((a, b) => a.far - b.far).map(({ job }) => job);
  /** 这一轮完了，或不要了：那一笔划掉。 */
  const forget = (id: string): void => {
    const round = rounds.get(id);
    if (!round) return;
    round.over = true;
    rounds.delete(id);
    starter.drop(id);
  };
  const ask = (id: string, round: Round): void => {
    round.noted = new Set(nearest(round.left).slice(0, MOST).map(({ code }) => code));
    const each = [...round.noted].map(pageKey);
    starter.want(id, each.length === 1 ? each[0]! : pageKey(each.join()), () => ({ each }), round.force);
    round.force = false;
  };
  const open = async (jobs: readonly Job[], { wait = 0, force = false, group = 0 } = {}): Promise<void> => {
    const id = `figures-${(count += 1)}`;
    const round: Round = { group, force, left: [...jobs], noted: new Set(), at: null, over: false, went: false, loaded: Promise.resolve() };
    rounds.set(id, round);
    if (wait > 0) await sleep(wait);
    while (busy() && !round.over) await sleep(BUSY_MS);
    if (round.over) return;
    round.loaded = Promise.all(jobs.map((job) => job.load()));
    ask(id, round);
  };
  const drop = (group?: number): void => {
    for (const [id, round] of [...rounds]) if (group === undefined || round.group === group) forget(id);
  };

  return {
    start(jobs) {
      drop();
      const often = clock.now() - last < 2 * SETTLE_MS;
      last = clock.now();
      const fresh = jobs.filter((job) => !stopped.has(job.code));
      for (const job of jobs) if (stopped.has(job.code)) job.held();
      if (fresh.length > 0) void open(fresh, { wait: often ? SETTLE_MS : 0 });
    },
    add(jobs) {
      const group = (groups += 1);
      void open(jobs, { group });
      return () => drop(group);
    },
    force(job) {
      stopped.delete(job.code);
      void open([job], { force: true });
    },
    leave: () => starter.leave(),
    end() {
      drop();
      starter.end();
    },
  };
}
