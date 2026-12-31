// 算图台面（plugin/lib/image/desk.mjs）的随机先后：假的进程、假的时钟，随便挑下一步是谁动。
// 平台会不给回音、会晚给；进程会答、会慢、会听或不听喊停、会答两遍、会说胡话、会半路死、会超内存、会在刚派活时走掉；要的人会要一样的、会不要、会换新的。
// 每一步都核对：一条队只有一个进程、一件活；答的是问的；没人要了才喊停；先来先做；同一件不做两遍；死过两次不再试；怎么说、要不要再试。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as flush } from 'node:timers/promises';
import { random } from './random.mjs';

const SRC = 'a'.repeat(64);
const CANVAS = { v: 1, w: 3000, h: 2000, src: SRC, kind: 'jpeg', space: 'srgb' };
const START = 12_000; // 起进程的时限
const LIMIT = { out: 60_000, text: 20_000, level: 20_000, tiles: 20_000, look: 20_000 };
/** 一个词 → 该答的宽：答错了一眼看得出。 */
const widthOf = (unit) => 1 + [...unit].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 9973, 7);

export function clockOf() {
  const timers = new Map();
  let now = 0, serial = 0;
  return {
    get now() { return now; },
    timers,
    setTimeout: (run, ms) => timers.set(++serial, { at: now + ms, run }) && serial,
    clearTimeout: (id) => void timers.delete(id),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const [id, first] = [...timers].filter(([, { at }]) => at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0] ?? [];
        if (!first) break;
        now = first.at;
        timers.delete(id);
        first.run();
        await flush();
      }
      now = end;
    },
  };
}

export async function deskRound(seed, deskFor, { steps = 220, repeats = true } = {}) {
  const r = random(seed), dice = random(seed ^ 0x5eed), lean = random(seed ^ 0x1e4e1), clock = clockOf(), trail = [], say = (what) => trail.push(`${clock.now}ms ${what}`);
  const store = new Map(), procs = [], asks = [], deaths = new Map();
  let calm = false, closing = false, papers = 0, starts = 0, twice = 0;

  // 产品会接住它叫的东西抛的错：在进程这一侧核对出来的先记着，走完这一步再抛。
  let broken = null;
  const claim = (ok, what) => {
    if (!ok) broken ??= new assert.AssertionError({ message: what });
  };

  // ---- 放东西的地方 ----
  const temps = new Map();
  const shelf = {
    dir: '/made', path: (key) => `/made/${key}`, has: async (key) => store.has(key),
    async take(keys, write) {
      const paths = keys.map(() => `/made/t${++papers}`);
      try {
        const answer = await write(paths);
        keys.forEach((key, i) => store.set(key, temps.get(paths[i])));
        return answer;
      } finally {
        for (const path of paths) temps.delete(path);
      }
    },
  };

  // ---- 进程 ----
  const unitsOf = (it) => ({ text: () => [`text:${it.text.t}`], tiles: () => it.tiles.map(({ tile }) => `tile:${tile}`), look: () => [`look:${it.max}`], level: () => [`level:${it.box.tilt}`], out: () => [`out:${it.to}`] })[it.do]();
  const alive = (kind) => procs.filter((proc) => proc.kind === kind && !proc.exited);
  const live = (ask) => ask.outcome === null && !ask.stop.signal.aborted;
  const wants = (ask, units) => units.every((unit) => ask.units.includes(unit));
  class Proc {
    constructor(kind) {
      Object.assign(this, { kind, job: null, old: [], turns: 0, exited: false, dying: false, held: Buffer.alloc(0) });
      this.stdout = Object.assign(new EventEmitter(), { resume() {} });
      this.done = new Promise((resolve) => (this.finish = resolve));
      this.handle = {
        pid: procs.length + 1, stdout: this.stdout, stderr: { resume() {} }, exited: this.done, kill: (signal) => this.kill(signal),
        stdin: { on() {}, end: () => this.exit(0), write: (text) => text.trim().split('\n').forEach((line) => this.hear(JSON.parse(line))) },
      };
    }
    /** 随便断在哪儿：一个汉字也会切成两半。 */
    say(...lines) {
      this.held = Buffer.concat([this.held, ...lines.map((line) => Buffer.from(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`))]);
      while (this.held.length > 0) {
        const n = 1 + r.int(this.held.length);
        this.stdout.emit('data', this.held.subarray(0, n));
        this.held = this.held.subarray(n);
      }
    }
    hear(it) {
      if (this.exited || this.dying) return;
      if (it.cancel !== undefined) {
        claim(it.cancel === this.job?.id, '喊停的不是手上这件');
        if (!this.job) return;
        const { units, since, limit } = this.job, rivals = asks.filter((ask) => ask.outcome === null && ask.joined && wants(ask, units));
        // 几件要的有重叠时分不清说的是哪一件，不比
        if (new Set(rivals.map((ask) => ask.units.join())).size <= 1 && clock.now - since < limit) claim(!rivals.some((ask) => live(ask) && ask.before <= this.job.order), '还有人在等就喊停了');
        this.job.cancelled = true;
        this.job.late = clock.now - since >= limit;
        return;
      }
      claim(this.job === null, '手上还有一件就又派了');
      this.turns++;
      const units = unitsOf(it), waiting = asks.filter((ask) => live(ask) && ask.kind === this.kind && !ask.begun);
      claim(asks.some((ask) => live(ask) && wants(ask, units)), `没人要的也做：${units}`);
      if (it.do !== 'tiles') claim(!asks.some((ask) => live(ask) && ask.fate?.how === 'over' && wants(ask, units)), `干净的进程里都超了，还重做：${units}`);
      for (const unit of units) claim(!(known.has(unit) && store.has(known.get(unit))), `做过的又做：${unit}`);
      const mine = waiting.filter((ask) => wants(ask, units));
      claim(mine.length === 0 || !mine.every((ask) => ask.stale), `同一格里早有更新的一份交回去了，旧的还做：${units}`);
      // 刚才派过、没收到的那件是重派，已经轮到了
      if (missed[this.kind] === 0 && !redo[this.kind] && mine.length > 0 && mine.every((ask) => ask.last)) claim(!waiting.some((ask) => !ask.last && ask.n < freed[this.kind] && !wants(ask, units)), '卡片的抢在别的前面');
      redo[this.kind] = false;
      starts++;
      const count = ++ran[this.kind];
      for (const ask of mine) {
        ask.begun = true;
        if (!ask.last) claim(count - 1 - ask.ranBefore - again[this.kind] + ask.againBefore <= ask.ahead, `前面本来有 ${ask.ahead} 件，做到第 ${count - ask.ranBefore} 件才轮到`);
      }
      const blame = it.do === 'out' ? `out:${it.docs['layers/photo'].name}` : units.join();
      if (it.do !== 'tiles') claim((deaths.get(blame) ?? 0) < 2, '死过两次还做');
      this.job = { id: it.id, it, units, blame, since: clock.now, limit: LIMIT[it.do], order: starts, cancelled: false, late: false };
      say(`${this.kind} 收到 ${it.id} ${units}`);
      // 它正要走，这一件其实没收到
      if (!calm && missed[this.kind] < 3 && r.int(14) === 0) { // 真的顶多碰上一回：新起的进程要闲够了才走
        missed[this.kind]++;
        const { id } = this.job;
        this.job = null;
        for (const ask of mine) ask.begun = false;
        again[this.kind]++;
        queueMicrotask(() => {
          say(`${this.kind} 没收到 ${id}，走了`);
          this.dying = true;
          this.say({ bye: 'idle' });
          if (r.int(2)) this.exit(0);
        });
      } else missed[this.kind] = 0;
    }
    kill(signal) {
      say(`${this.kind} ${signal}`);
      if (!closing && signal === 'SIGTERM') claim(this.exited || this.dying || this.job?.cancelled, '停的不是喊停了还不听的那一件');
      if (signal === 'SIGKILL' || r.int(2)) this.exit(null);
    }
    /** `ends`：手上这件算怎么完的。 */
    end(how) {
      const { job } = this;
      if (!job) return null;
      this.job = null;
      freed[this.kind] = asks.length;
      this.old.push(job);
      job.how = how;
      // 做过活的进程超了，怪前面占着的没还：谁都没有说法，换一个干净的重派
      if (how === 'stale' && !job.cancelled) {
        redo[this.kind] = true;
        again[this.kind]++;
        for (const ask of asks) if (live(ask) && wants(ask, job.units)) ask.begun = false;
        return job;
      }
      for (const ask of asks) if (ask.outcome === null && ask.apart !== job && wants(ask, job.units) && !(job.cancelled && !job.late && live(ask))) ask.fate = { how, late: job.late, blame: job.blame };
      if (!job.cancelled || job.late) fresh.push({ units: job.units, how, late: job.late, blame: job.blame, at: clock.now });
      if ((how === 'died' || how === 'over') && (!job.cancelled || job.late)) deaths.set(job.blame, (deaths.get(job.blame) ?? 0) + 1);
      if (how === 'ok') deaths.delete(job.blame);
      return job;
    }
    exit(code) {
      if (this.exited) return;
      say(`${this.kind} 退了`);
      this.exited = true;
      this.end(!this.over ? 'died' : this.turns > 1 ? 'stale' : 'over');
      this.finish({ code, signal: code === null ? 'SIGKILL' : null });
      if (calm || r.int(3)) this.stdout.emit('end');
    }
    answer() {
      const { it, units } = this.job, w = units.map(widthOf), paths = it.do === 'tiles' ? it.tiles.map(({ to }) => to) : it.do === 'level' ? [] : [it.to];
      const body = it.do === 'tiles' ? { tiles: w.map((v) => ({ w: v, h: 1 })) } : it.do === 'out' ? { hash: String(w[0]), pixels: 'p', bytes: 1 } : it.do === 'level' ? { level: { w: w[0] } } : { w: w[0], h: 1, at: [0, 0], missing: ['缺', '字'] };
      paths.forEach((path, i) => temps.set(path, w[i]));
      const { id } = this.job;
      say(`${this.kind} 做好 ${id}`);
      this.end('ok');
      this.say({ id, ok: true, ...body });
    }
    fail(code) {
      const { id } = this.job;
      say(`${this.kind} ${id} ${code}`);
      this.end(code);
      this.say({ id, ok: false, code, why: '坏了' });
    }
  }
  const ran = { heavy: 0, light: 0 }, again = { heavy: 0, light: 0 }, freed = { heavy: 0, light: 0 }, missed = { heavy: 0, light: 0 }, redo = { heavy: false, light: false }, known = new Map();
  const fresh = []; // 刚完的几件：进程死了还在收尾时来的，接上去一起得那个说法
  const host = {
    async spawn(_, [, kind]) {
      if (!calm && r.int(25) === 0) {
        for (const ask of asks) if (live(ask) && ask.kind === kind) ask.spawnless = true;
        throw Object.assign(new Error('起不了'), { code: 'EAGAIN' });
      }
      claim(alive(kind).length === 0, '旧的还没退就起新的');
      claim(!held.some((one) => one.kind === kind && !one.given && !overdue(one)), '还在起就又起一个');
      if (!calm && r.int(12) === 0) {
        say(`叫了 ${kind}，没回音`);
        return new Promise((give) => held.push({ kind, since: clock.now, given: false, give }));
      }
      return born(kind);
    },
  };
  const held = [], overdue = (one) => clock.now - one.since >= START; // 叫了还没回音的
  function born(kind) {
    const proc = new Proc(kind);
    procs.push(proc);
    say(`起 ${kind}`);
    proc.say({ up: 1 });
    return proc.handle;
  }
  /** 平台这才给回音：没过时限的接着用，过了的一到就得收掉。 */
  async function arrive(one) {
    one.given = true;
    const late = overdue(one);
    one.give(born(one.kind));
    const proc = procs.at(-1);
    await flush();
    if (late) assert.ok(proc.exited, '晚到的没收掉');
  }
  // 单数的种子，轻的那条放不下这张图：切块、自动摆平走重的，和写回、看一眼排在一起。
  const tight = seed % 2 === 1, notes = [], desk = deskFor(host, { clock, note: (what) => notes.push(what), megabytes: { heavy: 2500, light: tight ? 150 : 1000 } });

  // ---- 要的人 ----
  const source = async (key) => `/matter/${key}`;
  function want() {
    const what = r.pick(['text', 'text', 'text', 'tiles', 'tiles', 'look', 'out']), slot = r.int(2) ? `s${r.int(3)}` : undefined;
    let units, run, last = false, to;
    if (what === 'text' && repeats && lean.int(4) === 0) {
      const box = { at: [0, 0], size: [1000, 800], tilt: 1 + r.int(6) };
      return start({ what: 'level', kind: tight ? 'heavy' : 'light', units: [`level:${box.tilt}`], slot, last, run: (common) => desk.level({ ...common, canvas: CANVAS, box }).then(({ level }) => [level]) });
    }
    if (what === 'text') {
      const t = `字${r.int(6)}`;
      units = [`text:${t}`];
      run = (common) => desk.text({ ...common, canvas: CANVAS, n: 1, text: { t } }).then((got) => [got]);
    } else if (what === 'tiles') {
      const tiles = [[[0, 0], [1, 0]], [[1, 0], [2, 0]], [[0, 0]], [[2, 1]]][r.int(4)];
      units = tiles.map((tile) => `tile:${tile}`);
      run = (common) => desk.tiles({ ...common, canvas: CANVAS, n: 1, tiles }).then((got) => got.tiles);
    } else {
      const documents = new Map([['canvas', CANVAS], ['layers/photo', { px: SRC, name: `第${what === 'out' ? r.int(2) : 0}份` }]]);
      if (what === 'look') {
        const max = 100 + r.int(4);
        last = r.int(3) > 0;
        units = [`look:${max}`];
        run = (common) => desk.look({ ...common, last, documents, max }).then((got) => [got]);
      } else {
        to = `/out/${++papers}`;
        units = [`out:${to}`];
        run = ({ source, store, signal }) => desk.out({ source, store, signal, documents, to }).then(({ hash }) => [{ w: Number(hash) }]);
      }
    }
    // 同一格里排着的，再要一份一模一样的。
    const twins = repeats && dice.int(3) === 0 ? asks.filter((ask) => ask.slot && !ask.begun && live(ask)) : [];
    if (twins.length > 0) return start(dice.pick(twins));
    start({ what, kind: what === 'text' || (what === 'tiles' && !tight) ? 'light' : 'heavy', units, slot: what === 'out' ? undefined : slot, last, to, run });
  }
  function start({ what, kind, units, slot, last, to, run }) {
    const stop = new AbortController();
    const others = new Set(asks.filter((ask) => live(ask) && ask.kind === kind && (ask.units.join() !== units.join() || ask.slot)).map((ask) => `${ask.units} ${ask.slot}`)); // 搭在一起的，换了新的就分开了
    const ask = { n: asks.length, what, kind, units, slot, last, to, run, stop, outcome: null, begun: false, joined: false, fate: null, before: starts, ahead: others.size, ranBefore: ran[kind], againBefore: again[kind] };
    // 正好在做的那件接上了，就算轮到了
    if (procs.some((proc) => proc.job && !proc.job.cancelled && proc.job.units.join() === units.join())) ask.begun = true;
    // 正在停的那件已经没人要了，这时来要一样的不接它、另开一件：那一件怎么完的不算这一个的说法。
    const left = procs.find(({ job, exited }) => job?.cancelled && !exited && job.units.join() === units.join())?.job;
    if (left && !asks.some((other) => live(other) && other.apart !== left && wants(other, left.units))) ask.apart = left;
    asks.push(ask);
    say(`要 ${ask.n} ${units}${ask.slot ? ` 位置 ${ask.slot}` : ''}${last ? ' 排最后' : ''}`);
    ask.settled = run({ source, store: shelf, signal: stop.signal, slot }).then((got) => settle(ask, { got }), (error) => settle(ask, { error }));
  }
  function settle(ask, { got, error }) {
    say(`${ask.n} ${got ? '好了' : `${error.name} ${error.code ?? ''} ${error.message}`}`);
    const aborted = ask.stop.signal.aborted;
    ask.outcome = { got, error };
    if (got) {
      assert.deepEqual(got.map(({ w }) => w), ask.units.map(widthOf), '答的不是问的');
      // 这一格更早的几份还排着的，不该再做：手上正做着别的，就一定还没轮到它们。
      const hand = procs.find((proc) => proc.kind === ask.kind && proc.job && !proc.exited)?.job;
      if (ask.slot && hand) for (const old of asks) if (old.n < ask.n && old.slot === ask.slot && old.kind === ask.kind && !old.begun && live(old) && !wants(old, hand.units)) old.stale = true;
      if (ask.what !== 'out') {
        got.forEach(({ key }, i) => {
          known.set(ask.units[i], key);
          assert.ok(!store.has(key) || store.get(key) === widthOf(ask.units[i]), '存的不是问的');
        });
        if (ask.what === 'text') assert.deepEqual(got[0].missing, ['缺', '字']);
      }
      assert.ok(!aborted, '不要了还说好了');
      return;
    }
    if (ask.to) assert.ok(!procs.some((proc) => proc.job?.it.to === ask.to), '还在写就说完了');
    if (aborted) return assert.equal(error.name, 'AbortError');
    assert.notEqual(error.name, 'AbortError', '没说不要却说不要了');
    if (/更新的一份/.test(error.message)) {
      assert.equal(error.code, 'unavailable');
      return assert.ok(ask.slot && asks.some((other) => other.n > ask.n && other.slot === ask.slot && other.kind === ask.kind), '没人顶它');
    }
    if (/还没起来/.test(error.message)) return assert.ok(error.code === 'unavailable' && !error.final && held.some((one) => one.kind === ask.kind && overdue(one)), '没到时限就说没起来');
    if (/起不了/.test(error.message)) return assert.ok(ask.spawnless && error.code === 'unavailable' && !error.final);
    const blame = ask.what === 'tiles' ? null : ask.fate?.blame ?? ask.units.join(), { how, late } = ask.fate ?? fresh.findLast((one) => clock.now - one.at <= 1000 && wants(ask, one.units)) ?? {};
    if (how === undefined || (error.final && error.message === '没做成，原图没动')) return assert.ok(error.final && (blame === null || ask.what === 'out' || deaths.get(blame) >= 2), `没来由的错：${error.message}`);
    const right = how === 'over' || how === 'too_large' ? ['too_large', '这张图太大，没做成，原图没动', true] : late ? ['unavailable', '算得太久，停了，原图没动', true] : how === 'bad_file' ? ['bad_file', '坏了', true] : ['unavailable', '没做成，原图没动', false];
    assert.deepEqual([error.code, error.message, error.final ?? false], right);
  }

  // ---- 一步一步来 ----
  const acts = {
    want, wantMore: want,
    drop: () => {
      const one = r.pick(asks.filter(live));
      if (!one) return;
      say(`${one.n} 不要了`);
      one.stop.abort();
    },
    async time() {
      await clock.advance(r.pick([100, 1000, 2000, 2500, 21_000, 61_000]));
    },
    work() {
      const proc = r.pick(procs.filter(({ job, exited, dying }) => job && !exited && !dying));
      if (!proc) return;
      if (proc.job.cancelled && r.int(3)) return r.int(3) ? proc.fail('stopped') : undefined;
      r.pick([
        () => proc.answer(), () => proc.answer(), () => proc.answer(), () => proc.answer(),
        () => {
          if (!proc.job.cancelled) proc.job.since = clock.now; // 时限从最近一次说话算起
          proc.say({ id: proc.job.id, at: 0.5 });
        },
        () => proc.fail(r.pick(['bad_file', 'failed', 'too_large'])),
        () => proc.exit(null),
        () => {
          proc.over = true;
          say(`${proc.kind} 超内存`);
          proc.say('', { over: 2600 });
          proc.dying = true;
          proc.exit(null);
        },
      ])();
    },
    noise() {
      const proc = r.pick(procs.filter(({ exited, dying }) => !exited && !dying));
      if (!proc) return;
      const old = r.pick([...proc.old, ...procs.flatMap((one) => one.old)]);
      proc.say(r.pick(['{"id":', 'null', '[]', { id: 9999, ok: true, w: 1 }, ...(old ? [{ id: old.id, ok: true, w: 1, h: 1, tiles: [{ w: 1 }, { w: 1 }], hash: '1' }, { id: old.id, ok: true, w: 2, h: 1, tiles: [{ w: 2 }, { w: 2 }], hash: '2' }] : [])]));
    },
    idle() {
      const proc = r.pick(procs.filter(({ job, exited, dying }) => !job && !exited && !dying));
      if (!proc) return;
      say(`${proc.kind} 闲着走了`);
      proc.dying = true;
      proc.say({ bye: 'idle' });
    },
    bury: () => r.pick(procs.filter(({ exited, dying }) => dying && !exited))?.exit(0),
    arrive() {
      const one = r.pick(held.filter(({ given }) => !given));
      if (one) return arrive(one);
    },
    clean: () => {
      const key = r.pick([...store.keys()]);
      if (key) store.delete(key);
    },
  };
  async function check() {
    await flush();
    if (broken) throw broken;
    for (const proc of procs) {
      if (!proc.job || proc.exited) continue;
      const { units, cancelled, since, limit } = proc.job;
      if (!cancelled) assert.ok(asks.some((ask) => live(ask) && wants(ask, units)), '没人要了还不喊停');
      assert.ok(clock.now - since <= limit + 4000, '到点了还没停下');
    }
    // 一格里排着的只留最新的一份，不管一样不一样。手上正做着别的，没轮到的就一定都在排。
    for (const old of asks) {
      const hand = procs.find((proc) => proc.kind === old.kind && proc.job && !proc.exited && !proc.dying)?.job;
      if (!old.slot || old.begun || !live(old) || !hand || wants(old, hand.units)) continue;
      const newer = asks.find((ask) => ask.n > old.n && ask.slot === old.slot && ask.kind === old.kind && live(ask));
      if (newer) assert.fail(`同一格里来了 ${newer.n}，${old.n} 还排着`);
      twice += asks.some((ask) => ask.n < old.n && ask.slot === old.slot && ask.kind === old.kind && ask.units.join() === old.units.join() && /更新的一份/.test(ask.outcome?.error?.message)) ? 1 : 0;
    }
    for (const ask of asks) if (ask.outcome === null) ask.joined = true;
    const failed = asks.find((ask) => ask.crash);
    if (failed) throw failed.crash;
  }
  const guard = (ask) => ask.settled.catch((error) => (ask.crash = error));
  try {
    for (let i = 0, seen = 0; i < steps; i++) {
      await acts[r.pick(['want', 'wantMore', 'want', 'work', 'work', 'work', 'work', 'work', 'drop', 'noise', 'time', 'idle', 'bury', 'bury', 'clean', 'arrive'])]();
      for (; seen < asks.length; seen++) guard(asks[seen]);
      await check();
    }
    // 静下来：进程都老实做，每个人都等到一个说法。
    calm = true;
    for (let i = 0; i < 2000 && asks.some((ask) => ask.outcome === null); i++) {
      const proc = procs.find(({ job, exited, dying }) => !exited && (job || dying));
      if (proc?.dying) proc.exit(0);
      else if (proc) proc.job.cancelled ? proc.fail('stopped') : proc.answer();
      else await clock.advance(1000);
      await check();
    }
    assert.deepEqual(asks.filter((ask) => ask.outcome === null).map(({ n }) => n), [], '有人一直没等到');
    for (const proc of procs) if (proc.dying) proc.exit(0);
    for (const one of held) if (!one.given) await arrive(one);
    await clock.advance(5000);
    assert.equal(clock.timers.size, 0, '还有计时没清');
    assert.equal(temps.size, [...temps.keys()].filter((path) => path.startsWith('/out/')).length, '留下了半截文件');
    // 关：手上的、排着的都有说法，进程都退。
    for (let i = 0; i < 4; i++) want();
    closing = true;
    const late = asks.slice(-4), closed = desk.close();
    const said = Promise.allSettled(late.map((ask) => ask.settled));
    await clock.advance(1000);
    await closed;
    await said;
    if (broken) throw broken;
    assert.ok(late.every(({ outcome: { got, error } }) => got || error.code === 'unavailable'), '关的时候没说清');
    assert.equal(procs.filter(({ exited }) => !exited).length, 0, '关了还有进程');
  } catch (error) {
    error.message = `种子 ${seed}：${error.message}\n  ${trail.slice(-25).join('\n  ')}`;
    throw error;
  }
  return { asks: asks.length, good: asks.filter(({ outcome }) => outcome.got).length, notes: notes.length, starts, held: held.length, twice: twice > 0 ? 1 : 0 };
}
