// 看旧版本的控制器用的假宿主和假编辑器：版本记录是一串完整的内容（笨办法），每次请求的回答由用例放行。
import assert from 'node:assert/strict';
import { ArtifactError } from '../../plugin/view/host/errors.mjs';

/** 让已经能走的都走完。 */
export const settle = () => new Promise((resolve) => setImmediate(resolve));

const WHO = {
  owner: { kind: 'person', id: 'owner', name: '我' },
  other: { kind: 'person', id: 'person:s2', name: '你（别的会话）' },
  agent: { kind: 'agent', id: 'agent:s1', name: '助手' },
  external: { kind: 'agent', id: 'external', name: '别处' },
  system: { kind: 'system', id: 'system', name: '初始版本' },
};
const START = Date.UTC(2026, 11, 24);
const differing = (one, other) => [...new Set([...Object.keys(one), ...Object.keys(other)])].sort().filter((key) => one[key] !== other[key]);

/** 假外框：只收列表和底边那一条。 */
export function fakeChrome() {
  const watchers = new Set();
  let state = { layer: null };
  const chrome = {
    bar: null,
    list: null,
    hands: 0,
    review(bar) { chrome.bar = bar; chrome.hands += 1; },
    versions(list) { chrome.list = list; chrome.hands += 1; },
    state: {
      get: () => state,
      subscribe(watcher) {
        watchers.add(watcher);
        return () => watchers.delete(watcher);
      },
    },
    open(layer) {
      state = { layer };
      for (const watcher of [...watchers]) watcher(state);
    },
    listening: () => watchers.size,
  };
  return chrome;
}

/** `scope`：列表只列本会话（'session'）、全部（'all'），或宿主没有这个开关（null）。`first`：第一版是谁的；`origin`：编辑器管第一版叫什么。 */
export function versionsWorld(createVersionViewer, { scope = 'all', first = 'system', origin } = {}) {
  const log = [{ n: 1, by: first, files: {}, joins: false }]; // 每一批之后的整份内容
  const lost = new Set();
  const requests = [];
  const listeners = new Set();
  const nowListeners = new Set();
  const said = [];
  let current; // 宿主以为人看到的最新版本
  let draft = {}; // 编辑器里还没存的
  let shown = { on: 'now', hides: 0 };
  let word = 0;
  const counts = { restored: 0, parts: 0, refused: 0, viewed: 0 };
  const file = () => log.at(-1).files;
  const live = () => ({ ...file(), ...draft });

  /** `run` 是宿主做的那一下，`arrive` 是回答到的时候。`world.slow` 时分两次放行：做完了，回答还可以晚到。 */
  const request = (kind, run, arrive = (value) => value) => new Promise((resolve, reject) => {
    let answer = null;
    const one = {
      kind,
      go() {
        const fresh = answer === null;
        try { answer ??= { value: run() }; } catch (error) { answer = { error }; }
        if (fresh && world.slow) return;
        requests.splice(requests.indexOf(one), 1);
        if ('error' in answer) reject(answer.error);
        else resolve(arrive(answer.value));
      },
    };
    requests.push(one);
  });
  const heard = () => {
    for (const listener of [...nowListeners]) listener();
  };
  const tell = () => {
    for (const listener of [...listeners]) listener({ n: null });
  };
  const add = (one) => {
    log.push({ n: log.length + 1, joins: false, ...one });
    heard();
    if (!world.quiet) tell();
    return log.length;
  };
  /** 连着的几批并成一条的，只列最后一批。 */
  const grouped = () => log.filter((one, k) => !log[k + 1]?.joins).map(({ n, by, restoredFrom }) => ({
    n, first: new Date(START + n * 60_000).toISOString(), at: new Date(START + n * 60_000).toISOString(), author: WHO[by], files: [], ...(restoredFrom ? { restoredFrom } : {}),
  })).reverse();
  const history = {
    list: () => request('list', () => ({ head: log.length, versions: grouped() }), ({ head, versions }) => {
      current = head;
      return { versions: versions.filter(({ author }) => scope !== 'session' || author.id === 'owner'), notices: [], canRestore: true };
    }),
    ...(scope === null ? {} : { scope: () => scope, versionsAfter: (n) => request('list', () => grouped().filter((one) => one.n > n)) }),
    read: (n) => request('read', () => {
      if (lost.has(n) || !log[n - 1]) throw new ArtifactError('not_found', `没有版本 ${n}`);
      return { ...log[n - 1].files };
    }),
    restore: (n, paths) => {
      const sent = current;
      return request('restore', () => {
        world.beforeRestore?.();
        if (sent !== log.length) throw new ArtifactError('conflict', '版本变了');
        const old = log[n - 1].files;
        const next = paths ? { ...file() } : { ...old };
        for (const path of paths ?? []) {
          if (Object.hasOwn(old, path)) next[path] = old[path];
          else delete next[path];
        }
        const changed = differing(file(), next);
        if (changed.length === 0) return { version: null, changed };
        world.restores.push({ n, paths, before: log.length });
        return { version: (current = add({ by: 'owner', files: next, restoredFrom: n })), changed };
      });
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  const viewer = createVersionViewer({
    ...(origin === undefined ? {} : { origin }),
    load: (capability, n) => capability.read(n, ''),
    show(content, n) { shown = { ...shown, on: content === null ? 'none' : n }; },
    hide() {
      assert.notEqual(shown.on, 'now', '没显示过就不该收');
      shown = { on: 'now', hides: shown.hides + 1 };
    },
    differences: (content) => differing(content, live()),
    onNow(listener) {
      nowListeners.add(listener);
      return () => nowListeners.delete(listener);
    },
    async settle() {
      if (Object.keys(draft).length === 0) return;
      await request('save', () => {
        if (world.stuck) throw new Error(world.stuck);
        const files = live();
        draft = {};
        add({ by: 'owner', files });
      });
    },
    async restorePart(paths, { restore }) {
      const { changed } = await restore(paths);
      return `恢复了 ${changed.length} 处`;
    },
    notify: (one) => said.push(one),
    noun: '文档',
  });

  /** 随机操作里，最后点的那一下该停在哪；`undefined`：说不准（看着的那一版自己成了最新的）。 */
  let target = null;
  let last = null;
  /** 点的是当时最新的那一版：列表读回来说它就是最新的，那就是现在，之后再来新的也不往回跳。 */
  const follow = () => {
    const { versions, viewing } = viewer.store.getState();
    if (!viewing && versions[0]?.n === target && last === target) target = null;
    last = viewing?.n ?? null;
  };
  const world = {
    viewer,
    history,
    quiet: false, // 别处改了先不通知
    slow: false, // 回答和宿主做的那一下隔开
    stuck: null, // 存不进去时的话
    beforeRestore: null,
    restores: [],
    counts,
    state: () => viewer.store.getState(),
    screen: () => shown.on,
    file,
    log: () => log,
    said: () => said,
    listening: () => listeners.size + nowListeners.size,
    waiting: (kind) => requests.filter((one) => one.kind === kind),
    commit: (by, change, { joins = false } = {}) => add({ by, files: { ...file(), ...change }, joins }),
    type(change) {
      draft = { ...draft, ...change };
      heard();
    },
    lose: (n) => lost.add(n),
    async idle() {
      await settle();
      while (requests.length > 0) {
        requests[0].go();
        await settle();
        follow();
      }
    },
    async open() {
      viewer.start(history);
      await world.idle();
    },
    /** 做一件事，等它的请求都有回答。 */
    async did(run) {
      const done = run();
      await world.idle();
      return done;
    },
    somewhere: (rng) => ({ [rng.pick(['a', 'b', 'c'])]: rng.next() < 0.3 ? '一样' : `字${(word += 1)}` }),

    async random(rng) {
      const go = (kind, run) => {
        const { versions, viewing } = world.state();
        const listed = versions.map(({ n }) => n);
        if (kind === 'now') target = null;
        else if (listed.length > 0) {
          const next = kind === 'older' ? (viewing ? listed.find((n) => n < viewing.n) : listed[1]) : kind === 'newer' ? (viewing ? listed.findLast((n) => n > viewing.n) : undefined) : kind;
          if (next !== undefined) target = next === listed[0] && kind === 'newer' ? null : next;
        }
        void run();
        return `${kind} → ${target}`;
      };
      const roll = rng.next();
      if (roll < 0.35) {
        const one = requests.length > 0 ? rng.pick(requests) : null;
        one?.go();
        return `放行 ${one?.kind ?? '无'}`;
      }
      if (roll < 0.47) return go('older', viewer.older);
      if (roll < 0.55) return go('newer', viewer.newer);
      if (roll < 0.62) return go(1 + rng.int(log.length), () => viewer.show(target));
      if (roll < 0.65) return go('now', viewer.now);
      if (roll < 0.69) return viewer.compare(), '比';
      if (roll < 0.76) return world.type(world.somewhere(rng)), '打字';
      if (roll < 0.87) {
        const by = rng.pick(['agent', 'agent', 'other', 'external', 'owner']);
        world.quiet = rng.next() < 0.5;
        world.commit(by, world.somewhere(rng), { joins: by === log.at(-1).by && by !== 'agent' && !log.at(-1).restoredFrom && rng.next() < 0.5 });
        if (world.quiet) requests.push({ kind: '通知', go() { requests.splice(requests.indexOf(this), 1); tell(); } });
        world.quiet = false;
        return `${by} 改`;
      }
      const { viewing, versions, content } = world.state();
      const seen = versions[0]?.n;
      const paths = rng.next() < 0.5 ? null : [rng.pick(['a', 'b', 'c'])];
      const aim = target;
      const clean = world.state().canRestore;
      const spoke = said.length;
      const busy = world.state().restoring;
      const before = world.restores.length;
      const turn = {};
      world.turn = turn;
      void (paths ? viewer.restorePart(paths) : viewer.restore()).then((done) => {
        // 看着旧版本点了、又没做成：要么说了为什么，要么点的时候前一次还在写（那一条上看得见）。
        if (!done && viewing && !busy && said.length === spoke) world.wrong = '点了没做成，也没说为什么';
        if (!clean) return assert.equal(done, false, '不能恢复的时候点了，不该算成');
        const made = world.restores.slice(before).find((one) => !one.met);
        if (!done) return void (counts.refused += 1, made && (world.wrong = '写了却说没成'));
        counts[paths ? 'parts' : 'restored'] += 1;
        if (made) {
          made.met = true;
          // 笨办法：写之前那一份里，点到的换成那一版的，别的照旧；点的时候没看到的，只能是自己的。
          const old = log[viewing.n - 1].files;
          const was = log[made.before - 1].files;
          const expected = Object.fromEntries([...new Set([...Object.keys(old), ...Object.keys(was)])].map((key) => [key, (paths ? paths.includes(key) : true) ? old[key] : was[key]]).filter(([, value]) => value !== undefined));
          try {
            assert.equal(made.n, viewing.n);
            assert.deepEqual(old, content);
            assert.deepEqual(log[made.before].files, expected);
            assert.ok(log.slice(seen, made.before).every((one) => one.by === 'owner'), '盖掉了人没看到的改动');
          } catch (error) {
            world.wrong = error.message;
          }
        }
        // 整版恢复成了就回到现在，除非等的时候又去看别的了。
        if (!paths && target === aim && world.state().viewing === null) target = null;
      });
      return paths ? `恢复 ${paths}` : '回到这一版';
    },

    /** 状态说得通；`quiet`：没有还在路上的了，画面就该是最后点的那一版。 */
    check({ quiet = false } = {}) {
      const { versions, viewing, content, loading, error, hasOlder, hasNewer, comparing, differences, canRestore, restoring } = world.state();
      if (world.wrong) assert.fail(world.wrong);
      assert.ok(listeners.size === 1 && nowListeners.size <= 1);
      follow();
      if (!viewing) {
        assert.deepEqual([shown.on, content, loading, error, comparing, differences, canRestore, hasNewer, nowListeners.size], ['now', null, false, null, false, [], false, false, 0]);
        assert.equal(hasOlder, versions.length > 1);
      } else {
        assert.ok(loading || viewing.n !== versions[0]?.n, '最新那一版就是现在');
        assert.deepEqual([hasOlder, hasNewer], [versions.some(({ n }) => n < viewing.n), versions.some(({ n }) => n > viewing.n)]);
        if (!loading) {
          counts.viewed += 1;
          assert.deepEqual([shown.on, content], [viewing.n, log[viewing.n - 1].files], '画面、内容、写着的是同一版');
          assert.deepEqual(differences, differing(content, live()));
          assert.equal(canRestore, !restoring);
        } else assert.equal(canRestore, false);
      }
      if (!quiet) return;
      assert.deepEqual([loading, restoring, requests.length], [false, false, 0]);
      assert.equal(versions[0].n, grouped()[0].n, '列表是最新的');
      if (target === log.length) target = null;
      if (viewing || target !== null) assert.equal(viewing?.n ?? null, target, '停在最后点的那一版');
    },
  };
  return world;
}
