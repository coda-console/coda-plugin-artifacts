// 要另起进程算的格式共用的台面：排队、起进程、派活、收回话、喊停、同一件死过两次不试、成品缓存。只在模块里跑，进程里的那一头是 worker.mjs。
// 一种格式起一套（lanesFor），自己给一份名单：起哪个脚本、各条队的内存几条线、起进程带什么、成品照什么算法版本编号、出错怎么说。两套之间什么都不共用。
// - 一条队同时只有一件、只有一个进程，用到才起：旧的退干净了才起新的。
// - 先来先做；同一个 `slot` 只留最新的一份在排，接着原来的位置，所以别的不会被一直往后挤；`last` 的别的都做完了才做。
// - 同一件不做两遍：编号由做法、照着哪几块、算法版本定；几处在等同一件，最后一个不要了才算不要。放进哪一格也算在内：内容一样的两份文件各算各的。
// - 起进程也有时限：到了这一件就算没做成（再试可能好），接着做下一件；晚到的进程一到就收掉，不接着用。
// - 一件只结一次账。回话按哪个进程、第几件认，迟到的、认不得的丢掉。
// - 错误用 errors.mjs 的码，话直接给人看；带 `final: true` 的再试也一样。不要了的抛名为 AbortError 的错。
import { BufferError } from '../errors.mjs';
import { madeKey } from '../matter.mjs';

/** 起进程最多等多久，从叫平台那一刻算起，和诊断（image/check.mjs）一样长。 */
const START_MS = 12_000;
/** 喊停以后多久没停就 SIGTERM，再过这么久 SIGKILL。 */
const PATIENCE_MS = 2000;
const CLOSE_MS = 500; // 模块在关：宿主一共只给两秒
const DRAIN_MS = 1000; // 进程退了，它最后几句话最多再等这么久
const TOOL_MS = 60_000; // 系统的一个程序做一件最多等多久
const KEEP = 4000; // 记着多少份回答、多少件出过事的

export const FINAL = { final: true };
export const stopped = () => new DOMException('不要了', 'AbortError');
export const replaced = () => new BufferError('unavailable', '有更新的一份了，这一份没做');
const closing = () => new BufferError('unavailable', '插件正在关，没做成');

/** 只留最近的 `most` 个。 */
export const remember = (map, key, value, most = KEEP) => {
  map.delete(key);
  map.set(key, value);
  if (map.size > most) map.delete(map.keys().next().value);
};

/**
 * 一套队。`host`：要有 spawn。名单：
 * - `script`：进程跑哪个脚本，参数是「哪条队 内存上限 闲多少毫秒就退」；`spawning`：host.spawn 的第三个参数；
 * - `megabytes`：哪条队 → 内存上限（MB）；
 * - `by()`：算法版本，编进成品的编号：改了怎么算，以前算好的不再拿来用；
 * - `say`：出错给人看的话，{ died, large, late, slow }；要起系统程序（hand.tool）的另给 { unopened, broken }。
 * `note(一句话)`：认不得的回话记一笔。`idleMs`、`clock` 不给照平常的。
 */
export function lanesFor(host, { script, spawning, megabytes, by, say: SAY, note = () => {}, idleMs = 30_000, clock = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (timer) => clearTimeout(timer) } }) {
  const answers = new Map(); // 编号 → 宽高、偏移这些；字节在 store 里
  const deaths = new Map(); // 哪一件 → 做它的时候进程死过几次；做成了就忘掉
  const lanes = [];
  let serial = 0, turns = 0, closed = false;

  /**
   * 叫平台起一个进程：`child` 等它起来，`drop(错误)` 不等了；到时限也是不等了。
   * 叫、等、收都在 `call` 这一段里（和 image/check.mjs 一样）：平台当场抛错和过后才说不行是同一条出路；不等以后才起来的，也由它收掉。
   */
  function raise(command, args, options) {
    let over = false, drop, timer;
    const call = async () => {
      const child = await host.spawn(command, args, options);
      if (over) bury(child);
      return child;
    };
    const given = new Promise((_, reject) => {
      drop = (error) => {
        over = true;
        reject(error);
      };
      timer = clock.setTimeout(() => drop(new BufferError('unavailable', SAY.slow)), START_MS);
    });
    return { child: Promise.race([call(), given]).finally(() => clock.clearTimeout(timer)), drop };
  }
  /** 没人要的进程：收掉，它说什么都不听。 */
  function bury(child) {
    child.exited.catch(() => {});
    child.stdout.resume();
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.kill('SIGKILL');
  }

  function laneFor(kind, file = script) {
    const waiting = []; // 还没做的几件：{ key, work, waiters: [{ turn, slot, last, … }] }，先后写在等的人身上
    const newest = new Map(); // slot → 最新那一份的 turn
    let now = null; // 手上这件
    let proc = null; // 现在的进程；退干净了才是 null
    let coming = null; // 正在起的那一个；要它的那件不要了，留给下一件

    // ---- 进程 ----
    /** 起一个，已经在起的就接着等它。 */
    function start() {
      if (!coming) {
        const { child, drop } = raise(process.execPath, [file, kind, String(megabytes[kind]), String(idleMs)], spawning);
        coming = { drop, ready: child.then((one) => (proc = take(one))).finally(() => (coming = null)) };
        coming.ready.catch(() => {}); // 可能已经没人在等
      }
      return coming.ready;
    }
    function take(child) {
      const it = { child, call: null, over: false, used: false, leaving: false, timers: new Set() }; // used：派过活，手上可能还占着前面的
      let rest = Buffer.alloc(0);
      const hear = (chunk) => {
        rest = Buffer.concat([rest, chunk]);
        for (let end; (end = rest.indexOf(10)) >= 0; rest = rest.subarray(end + 1)) if (end > 0) heard(it, rest.toString('utf8', 0, end));
      };
      const drained = new Promise((resolve) => {
        child.stdout.on('data', hear).once('end', resolve).once('error', resolve);
      });
      child.stderr.resume(); // 两条都要读走，不读会把它堵住
      child.stdin.on('error', () => {}); // 它先走了，写不进
      it.gone = child.exited.catch(() => {}).then(async () => {
        it.leaving = true;
        await Promise.race([drained, new Promise((resolve) => after(it, DRAIN_MS, resolve))]);
        for (const timer of it.timers) clock.clearTimeout(timer);
        proc = null;
        it.call?.done({ died: true });
      });
      if (closed) quit(it); // 正好和关撞在一起
      return it;
    }
    /** 模块在关：标准输入断了它自己走，忙着的停掉。 */
    function quit(it) {
      it.child.stdin.end();
      it.child.kill('SIGTERM');
      after(it, CLOSE_MS, () => it.child.kill('SIGKILL'));
    }
    /** 这个进程的计时，它走了就一起清。 */
    function after(it, ms, run) {
      const timer = clock.setTimeout(() => {
        it.timers.delete(timer);
        run();
      }, ms);
      it.timers.add(timer);
      return () => {
        clock.clearTimeout(timer);
        it.timers.delete(timer);
      };
    }
    function heard(it, line) {
      let said;
      try {
        said = JSON.parse(line);
      } catch {
        return note('算图的进程说了一句认不得的');
      }
      if (said?.over !== undefined || said?.bye !== undefined) {
        it.leaving = true;
        after(it, PATIENCE_MS, () => it.child.kill('SIGKILL'));
        if (said.over !== undefined) it.over = true;
        else it.call?.done({ missed: true }); // 它没有活才说走：刚派的那件它没收到，换一个接着做
      } else if (it.call && said?.id === it.call.id) {
        if (said.ok === undefined) it.call.progress(said.at);
        else it.call.done(said);
      } else if (said?.up === undefined) note('算图的进程答了一件没在等的');
    }

    /** 派一件，等到有个了结：{ ok, … }、{ died } 或 { missed }。`ms` 是最多多久没动静：它每报一次做到几成就重新数。到点和不要了都先喊停，不听再停进程。 */
    const send = (it, job, message, ms) => new Promise((resolve) => {
      if (proc !== it) return resolve({ died: true }); // 刚起来就没了
      const id = ++serial, cancels = [];
      let why = null;
      const stop = (reason) => {
        if (why || it.leaving) return; // 它已经自己走了，怪不到喊停头上
        why = reason;
        it.child.stdin.write(`${JSON.stringify({ cancel: id })}\n`);
        cancels.push(after(it, PATIENCE_MS, () => {
          it.child.kill('SIGTERM');
          cancels.push(after(it, PATIENCE_MS, () => it.child.kill('SIGKILL')));
        }));
      };
      let hush = () => {};
      const wait = () => {
        hush();
        hush = after(it, ms, () => stop('late'));
      };
      it.call = {
        id,
        progress(at) {
          wait();
          job.progress?.(at);
        },
        done(outcome) {
          it.call = null;
          job.stop = null;
          hush();
          for (const cancel of cancels) cancel();
          resolve({ ...outcome, why, said: outcome.why });
        },
      };
      job.stop = () => stop('unwanted');
      wait();
      it.used = true;
      it.child.stdin.write(`${JSON.stringify({ id, ...message })}\n`);
    });

    /** 做它的时候进程已经死过两次的，不再试。 */
    const fit = (blame) => {
      if (deaths.get(blame) >= 2) throw new BufferError('unavailable', SAY.died, FINAL);
    };
    const died = (job) => {
      const times = (deaths.get(job.blame) ?? 0) + 1;
      remember(deaths, job.blame, times);
      return times;
    };
    async function talk(job, message, ms) {
      for (let missed = 0; ;) {
        while (proc?.leaving) await proc.gone;
        if (job.unwanted) throw stopped();
        let it = proc;
        try {
          it ??= await new Promise((resolve, reject) => {
            job.stop = () => reject(stopped());
            start().then(resolve, reject);
          });
        } catch (error) {
          if (job.unwanted) throw stopped();
          if (error instanceof BufferError) throw error;
          throw new BufferError('unavailable', `${SAY.died}（起不了算图的进程：${error?.code ?? error?.name ?? '原因不明'}）`);
        }
        job.stop = null;
        if (job.unwanted) throw stopped();
        const { used } = it, got = await send(it, job, message, ms);
        if (got.missed && ++missed <= 3) continue;
        const over = got.died && it.over, stale = over && used; // 做过活的进程超了，怪前面占着的没还，不怪这一件
        if (stale && got.why === null) continue; // 换一个干净的重做：那时再超才算这一件太大
        if (got.ok) {
          deaths.delete(job.blame);
          return got;
        }
        // 因为没人要了才停掉的，不算它弄死的。
        const times = got.died && !stale && got.why !== 'unwanted' ? died(job) : 0;
        if (job.unwanted) throw stopped();
        if ((over && !stale) || got.code === 'too_large') throw new BufferError('too_large', SAY.large, FINAL);
        if (got.why === 'late') throw new BufferError('unavailable', SAY.late, FINAL);
        if (got.code === 'bad_file') throw new BufferError('bad_file', got.said, FINAL);
        if (got.died) throw new BufferError('unavailable', SAY.died, times >= 2 ? FINAL : {});
        note(`算图没做成：${got.said}`);
        throw new BufferError('unavailable', SAY.died);
      }
    }

    /** 起系统的一个程序，做完才回来。 */
    async function tool(job, command, args) {
      if (job.unwanted) throw stopped();
      const coming = raise(command, args);
      job.stop = () => coming.drop(stopped());
      let child;
      try {
        child = await coming.child;
      } catch (error) {
        job.stop = null;
        if (job.unwanted) throw stopped();
        if (error instanceof BufferError) throw error;
        throw new BufferError('bad_file', SAY.unopened, FINAL);
      }
      child.stdout.resume();
      child.stderr.resume();
      child.stdin.on('error', () => {});
      child.stdin.end();
      let late = false;
      const timer = clock.setTimeout(() => {
        late = true;
        child.kill('SIGKILL');
      }, TOOL_MS);
      job.stop = () => child.kill('SIGKILL');
      if (job.unwanted) job.stop();
      const { code } = await child.exited.catch(() => ({ code: null }));
      clock.clearTimeout(timer);
      job.stop = null;
      if (job.unwanted) throw stopped();
      if (late) throw new BufferError('unavailable', SAY.late, FINAL);
      if (code !== 0) throw new BufferError('bad_file', SAY.broken, FINAL);
    }

    // ---- 队 ----
    /** 下一件：还在等的人里谁最早就是谁的；全是 `last` 的排在别的后面。 */
    function pick() {
      const rank = ({ waiters }) => [waiters.every((one) => one.last) ? 1 : 0, Math.min(...waiters.map((one) => one.turn))];
      const [first] = waiting.map((job) => [job, ...rank(job)]).sort((a, b) => a[1] - b[1] || a[2] - b[2]);
      return waiting.splice(waiting.indexOf(first[0]), 1)[0];
    }
    async function next() {
      if (now || waiting.length === 0) return;
      const job = now = pick();
      let settle;
      try {
        fit(job.blame); // 排着的时候，一样的另一件可能刚弄死过进程
        const value = await job.work({ talk: (message, ms) => talk(job, message, ms), tool: (command, args) => tool(job, command, args) });
        settle = (one) => one.resolve(value);
      } catch (error) {
        settle = (one) => one.reject(closed ? closing() : error);
      }
      now = null;
      job.waiters.forEach(settle);
      job.left?.reject(closed ? closing() : stopped());
      next();
    }

    /** 不要了。还在排的直接拿走；在做的，别处也在等就只走这一个，不然喊停，等进程放手了再回话（在那以前它还可能写 `to`）。 */
    function leave(job, one, error) {
      job.waiters.splice(job.waiters.indexOf(one), 1);
      if (job.waiters.length > 0) return one.reject(error);
      if (job !== now) {
        waiting.splice(waiting.indexOf(job), 1);
        return one.reject(error);
      }
      job.unwanted = true;
      job.left = one;
      job.stop?.();
    }

    /** 排一件。`spec`：{ key, blame, work, store?, progress?, ready? }。`key` 一样的合成一件；`blame`：进程死了记在谁头上，照内容编，不分是哪份文件要的。`ready()` 现成有就回回答，不用排。 */
    async function ask(spec, { signal, slot, last = false } = {}) {
      if (!spec.blame) throw new TypeError('这一件没说弄死进程记在谁头上');
      let turn = ++turns;
      if (slot !== undefined) newest.set(slot, turn);
      const mine = turn;
      try {
        if (closed) throw closing();
        if (signal?.aborted) throw stopped();
        const ready = await spec.ready?.();
        if (closed) throw closing();
        if (signal?.aborted) throw stopped();
        if (slot !== undefined && newest.get(slot) !== mine) throw replaced();
        // 同一格里排着的旧的先请走，一模一样的也是，再说这一份是现成就有、不再试了，还是要排：不然旧的照样做完、照样交回去。
        if (slot !== undefined) {
          for (const old of [...waiting]) {
            for (const one of old.waiters.filter((one) => one.slot === slot)) {
              turn = Math.min(turn, one.turn); // 接它自己的位置，不是那一件的：那一件可能是别处先要的
              leave(old, one, replaced());
            }
          }
        }
        if (ready) return ready;
        fit(spec.blame);
        return await new Promise((resolve, reject) => {
          const one = { slot, last, turn, resolve, reject };
          let job = [now, ...waiting].find((other) => other && !other.unwanted && other.key === spec.key);
          if (job) job.waiters.push(one);
          else {
            job = { ...spec, waiters: [one], unwanted: false, stop: null, left: null };
            waiting.push(job);
          }
          const gone = () => job.waiters.includes(one) && leave(job, one, stopped());
          signal?.addEventListener('abort', gone, { once: true });
          one.resolve = (value) => {
            signal?.removeEventListener('abort', gone);
            resolve(value);
          };
          one.reject = (error) => {
            signal?.removeEventListener('abort', gone);
            reject(error);
          };
          next();
        });
      } finally {
        if (newest.get(slot) === mine) newest.delete(slot);
      }
    }

    /** 关：排着的都回了，进程停掉。 */
    async function close() {
      for (const job of waiting.splice(0)) for (const one of job.waiters) one.reject(closing());
      if (now) now.unwanted = true;
      now?.stop?.();
      coming?.drop(closing());
      if (!proc) return;
      quit(proc);
      await proc.gone;
    }
    const busy = (store) => [now, ...waiting].some((job) => job && job.store?.dir === store.dir);
    return { ask, close, busy };
  }

  /** 照内容编的号 → 放进这一格的那一件。 */
  const jobIn = (store, blame) => ({ key: `${store.dir} ${blame}`, blame, store });

  /** 算出来放进 `store` 的一件：`recipes` 每份一个 { how, from }；`make(缺的是第几份, 临时文件, 手)` 派活，回每份的回答。 */
  function kept(store, recipes, make) {
    const keys = recipes.map((recipe) => madeKey({ ...recipe, by: by() })), here = async (key) => answers.has(key) && await store.has(key) && answers.get(key);
    const all = (found) => found.map((answer, i) => ({ key: keys[i], ...answer }));
    return {
      ...jobIn(store, keys.join()),
      async ready() {
        const found = await Promise.all(keys.map(here));
        return found.every(Boolean) && all(found);
      },
      // 轮到了再看一眼：排着的时候前面那件可能已经算出来了几份。
      async work(hand) {
        const found = await Promise.all(keys.map(here)), lacking = found.flatMap((answer, i) => (answer ? [] : [i]));
        if (lacking.length > 0) {
          const made = await store.take(lacking.map((i) => keys[i]), (paths) => make(lacking, paths, hand));
          lacking.forEach((i, k) => {
            found[i] = made[k];
            remember(answers, keys[i], made[k]);
          });
        }
        return all(found);
      },
    };
  }

  return {
    /**
     * 要一条队：`kind` 定内存上限，也告诉进程自己是哪一种；`file` 不给就是名单上的脚本。→ { ask, close, busy }。
     * `ask(件, { signal, slot, last })`：件由 `kept`、`jobIn` 编，或照上面 ask 的写法自己给；做的时候拿到 { talk(话, 最多多久没动静), tool(程序, 参数) }。
     */
    lane(kind, file) {
      const one = laneFor(kind, file);
      lanes.push(one);
      return one;
    },
    jobIn,
    kept,
    /** 记着的回答：只记在内存里、不放进 store 的那几样也记在这儿。 */
    answers,
    /** 有没有在算、在排要放进这一格的。 */
    busy: (store) => lanes.some((lane) => lane.busy(store)),
    async close() {
      closed = true;
      await Promise.all(lanes.map((lane) => lane.close()));
    },
  };
}
