// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 眼前画哪一份，只有这一处定。手上就三样：现在的（或者为什么打不开）、旧的一份、正在取的。画什么从它们算出来：
 * 旧的到了手就画旧的，没有就画现在的，现在的打不开就说那句话。各件事只改这三样，改完都在这里画。
 * 旧的一份连着那一版记下的表：同一份原件的两版是同一个对象树，换了表也要重摆。
 * 哪一份该收掉也归这里：三样里都没有了的当场收，一份占着两样的不收。不碰画面，单测直接跑。
 */
export interface Drawn { stop(): void }
export interface ScreenHost<W> {
  /** 眼前换成这一份，`null` 是什么也不摆；`old`：摆的是旧版本那一边。这两样或旧版本那张表换了才叫。 */
  put(world: W | null, old: boolean): void;
  say(words: string | null): void;
  /** 旧版本读不出来的那一句。 */
  unreadable(): string | null;
}
export interface Screen<W, R = unknown> {
  /** 现在的那一份：打不开、还没取到是 `null`。 */
  current(): W | null;
  /** 到了手的旧版本。 */
  old(): W | null;
  /** 眼前是旧版本那一边（读不出来的也算）。 */
  past(): boolean;
  /** 现在的那一份在取（头一份，或打不开以后再取）：画面正中写进度。 */
  opening(words: string): void;
  arrived(world: W): void;
  failed(why: string): void;
  /** 取给旧版本看、还没摆上的那一份：这时现在的换了也别收它。 */
  lend(world: W): void;
  /** 取到了但用不上的。 */
  discard(world: W): void;
  /** 旧版本到了：画哪一份、那一版记下的表。`null` 是读不出来。 */
  showOld(world: W | null, record?: R | null): void;
  /** 眼前这一版旧版本记下的表；不在看旧版本、读不出来是 `null`。 */
  record(): R | null;
  /** 不看旧版本了。 */
  showCurrent(): void;
  /** 画面被系统收走了：往后一直说这一句。 */
  lost(words: string): void;
  /** 旧版本读不出来的那一句晚一步才有：版本那一头变了再画一次。 */
  paint(): void;
  stop(): void;
}

export function newScreen<W extends Drawn, R = unknown>(host: ScreenHost<W>, words: string | null): Screen<W, R> {
  let current: W | null = null;
  let why: string | null = null;
  let coming = words;
  let old: { world: W | null; record: R | null } | null = null;
  let lent: W | null = null;
  let dead: string | null = null;
  let stopped = false;
  /** 经手过、还没收的。 */
  const owned = new Set<W>();
  let drawn: { world: W | null; old: boolean; record: R | null } = { world: null, old: false, record: null };

  function paint(): void {
    if (stopped) return;
    const next = old ? { world: old.world, old: true, record: old.record } : { world: current, old: false, record: null };
    if (next.world !== drawn.world || next.old !== drawn.old || next.record !== drawn.record) {
      drawn = next;
      host.put(next.world, next.old);
    }
    host.say(dead ?? (old ? (old.world ? null : host.unreadable()) : current ? null : why ?? coming));
    // 画面换走了才收。
    for (const one of owned) {
      if (one === current || one === old?.world || one === lent) continue;
      owned.delete(one);
      one.stop();
    }
  }
  const own = (world: W | null): W | null => {
    if (world) owned.add(world);
    return world;
  };

  return {
    current: () => current,
    old: () => old?.world ?? null,
    past: () => old !== null,
    opening(said) {
      if (current) return;
      [coming, why] = [said, null];
      paint();
    },
    arrived(world) {
      current = own(world);
      why = coming = null;
      paint();
    },
    failed(said) {
      [current, why, coming] = [null, said, null];
      paint();
    },
    lend(world) {
      lent = own(world);
      paint();
    },
    discard(world) {
      if (world === current || world === old?.world || world === lent) return;
      owned.delete(world);
      world.stop();
    },
    record: () => old?.record ?? null,
    showOld(world, record = null) {
      old = { world: own(world), record };
      lent = null;
      paint();
    },
    showCurrent() {
      old = lent = null;
      paint();
    },
    lost(said) {
      dead = said;
      paint();
    },
    paint,
    stop() {
      stopped = true;
      for (const one of owned) one.stop();
      owned.clear();
    },
  };
}
