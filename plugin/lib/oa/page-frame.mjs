// 由 scripts/build-board-core.mjs 从 vendor/open-artifacts/ 打包，不要手改。源码起点是 Open Artifacts 0.26.3（提交 d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954），
// 之后由 Coda Artifacts 直接修改，改动见同目录的 CHANGES.md。Open Artifacts 以 Apache-2.0 许可发布（Copyright 2026 Jim Liu 宝玉），见同目录的 LICENSE、NOTICE。
const LONG = 4e3;
const WHOLE = 2e6;
const PLACES = 5e3;
const DEEP = 2e3;
const about$1 = (data) => typeof data === "object" && data !== null ? data : {};
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isText$1 = (value, most = LONG) => typeof value === "string" && value.length <= most;
const isWhole = (value) => isText$1(value, WHOLE);
const listOf = (value, good, most = 200) => Array.isArray(value) && value.length <= most && value.every((one) => good(one));
const isRect = (data) => ["x", "y", "width", "height"].every((key) => isNumber(about$1(data)[key]));
const isSpot$1 = (data) => isNumber(about$1(data).x) && isNumber(about$1(data).y) && typeof about$1(data).taken === "boolean";
const isPlaced = (data) => isRect(data) && (about$1(data).spot === void 0 || about$1(data).spot === null || isSpot$1(about$1(data).spot)) && maybe(about$1(data).out, (out) => ["up", "down", "left", "right"].includes(out));
const isPlace = (data) => isText$1(about$1(data).id) && (about$1(data).rect === null || isPlaced(about$1(data).rect));
const isPair = (data) => Array.isArray(data) && data.length === 2 && data.every(isNumber);
const isStep = (data) => Array.isArray(data) && data.length === 3 && isText$1(data[0]) && isNumber(data[1]) && isNumber(data[2]);
function isDescribed(data) {
  const { n, words, tag, drawn, rect, trail, copy, near, size, wide, spot, empty, beside } = about$1(data);
  return isNumber(n) && isText$1(words) && isText$1(tag) && typeof drawn === "boolean" && isRect(rect) && isPair(size) && isNumber(wide) && (spot === void 0 || isPair(spot)) && (empty === void 0 || empty === true && spot !== void 0) && (beside === void 0 || isText$1(about$1(beside).words) && isText$1(about$1(beside).tag)) && (trail === void 0 || listOf(trail, isStep, DEEP)) && (copy === void 0 || isPair(copy)) && (near === void 0 || Array.isArray(near) && isNumber(near[0]) && isText$1(near[1]));
}
const isShort = (value) => isText$1(value);
const maybe = (value, good) => value === void 0 || good(value);
const isRule = (data) => Array.isArray(data) && data.length === 2 && isNumber(data[0]) && listOf(data[1], isNumber, 50);
function isSource(data) {
  const it = about$1(data);
  const reach = about$1(it.reach);
  return ["sheet", "file", "tag", "attr", "script"].includes(it.in) && [it.prop, it.value].every(isShort) && Array.isArray(it.long) && it.long.length === 2 && it.long.every(isShort) && maybe(it.n, isNumber) && maybe(it.rule, isRule) && [it.href, it.selector, it.whole].every((one) => maybe(one, isWhole)) && maybe(it.when, (when) => listOf(when, isShort)) && maybe(it.reach, () => isNumber(reach.blocks) && isNumber(reach.seen) && listOf(reach.names, isShort, 10));
}
const isLater = (data) => listOf(about$1(data).when, isShort) && isSource(about$1(data).by);
function isVar(data, deep = 0) {
  const it = about$1(data);
  return deep < 20 && isShort(it.name) && isShort(it.value) && (it.by === null || isSource(it.by)) && listOf(it.later, isLater) && listOf(it.vars, (one) => isVar(one, deep + 1));
}
function isFound(data) {
  const it = about$1(data);
  return isShort(it.prop) && isShort(it.now) && isNumber(it.up) && (it.by === null || isSource(it.by)) && listOf(it.vars, (one) => isVar(one)) && listOf(it.later, isLater) && (it.rest === void 0 || it.rest === null || isSource(it.rest)) && maybe(it.failed, isSource);
}
function readInside(data) {
  const it = about$1(data);
  const good = (() => {
    switch (it.kind) {
      case "ready":
      case "point-end":
      case "escape":
      case "down":
      case "swiped":
      case "rolled":
      case "tuck":
        return true;
      case "pressed":
        return maybe(it.at, isPair) && (it.on === void 0 || it.on === "empty" || it.on === "unsure");
      case "shift":
        return typeof it.on === "boolean";
      case "seen":
        return listOf(it.at, isNumber) && maybe(it.first, (first) => isNumber(about$1(first).n) && isNumber(about$1(first).y));
      case "pointed":
        return isDescribed(it.at) && maybe(it.add, (add) => typeof add === "boolean") && maybe(it.on, (on) => listOf(on, isText$1));
      case "area":
        return listOf(it.at, isDescribed) && isNumber(it.near) && maybe(it.add, (add) => typeof add === "boolean");
      case "ring":
        return (it.at === null || isDescribed(it.at)) && isNumber(it.up) && typeof it.more === "boolean";
      case "mark":
        return isText$1(it.id) && isRect(it.rect);
      case "where":
        return (it.select === null || isPlaced(it.select)) && listOf(it.places, isPlace, PLACES);
      case "words":
        return (it.at === null || isDescribed(it.at)) && isText$1(it.text) && isText$1(it.before) && isText$1(it.after);
      case "patched":
      case "revealed":
        return isNumber(it.id) && typeof it.ok === "boolean";
      case "added":
        return isText$1(it.name) && typeof it.ok === "boolean";
      case "why":
        return isNumber(it.id) && (it.found === null || listOf(it.found, isFound)) && listOf(it.unread, isShort);
      case "tune":
        return isNumber(it.id) && (it.said === null || listOf(it.said, (one) => listOf(one, isNumber, PLACES)));
      default:
        return false;
    }
  })();
  return good ? data : void 0;
}
function pageKey(html) {
  const hash = (seed) => {
    let a = 3735928559 ^ seed;
    let b = 1103547991 ^ seed;
    for (let i = 0; i < html.length; i += 1) {
      const code = html.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909);
    b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, "0");
  };
  return hash(1) + hash(2);
}
const wholeKey = (file, html) => pageKey(`${file}
${html}`);
const FLOOD_LIMIT = 2e3;
function createFloodGuard(limit = FLOOD_LIMIT, windowMs = 1e3) {
  let start = -Infinity;
  let count = 0;
  return {
    hit(now = Date.now()) {
      if (now - start >= windowMs) {
        start = now;
        count = 0;
      }
      count += 1;
      return count > limit;
    }
  };
}
const OPEN_GAP_MS = 1e3;
function createOpenGate(acted = () => navigator.userActivation?.isActive === true, gap = OPEN_GAP_MS) {
  let last = -Infinity;
  return {
    pass(now = performance.now()) {
      if (!acted() || now - last < gap) return false;
      last = now;
      return true;
    }
  };
}
const HEARTBEAT_MS = 1e3;
const MISSES_TO_SILENCE = 5;
const MISSES_TO_STOP = 60;
function createHeartbeat(missesToSilence = MISSES_TO_SILENCE, missesToStop = MISSES_TO_STOP) {
  let sent = 0;
  let answered = true;
  let misses = 0;
  let silent = false;
  return {
    beat() {
      let verdict = "ok";
      if (answered) misses = 0;
      else {
        misses += 1;
        if (misses >= missesToStop) verdict = "stop";
        else if (misses >= missesToSilence && !silent) {
          silent = true;
          verdict = "silent";
        }
      }
      answered = false;
      sent += 1;
      return { verdict, ping: sent };
    },
    echo(n) {
      if (n !== sent) return false;
      answered = true;
      misses = 0;
      if (!silent) return false;
      silent = false;
      return true;
    },
    rest() {
      answered = true;
    },
    get silent() {
      return silent;
    }
  };
}
const LEFT_MS = HEARTBEAT_MS * MISSES_TO_SILENCE;
function createLeaving({ ask, left, ms = LEFT_MS }) {
  let asked = 0;
  let timer;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => typeof document !== "undefined" && document.visibilityState === "hidden" ? wait() : left(), ms);
  };
  return {
    loaded() {
      ask(--asked);
      if (timer === void 0) wait();
    },
    echo(n) {
      if (n !== asked) return;
      clearTimeout(timer);
      timer = void 0;
    },
    close: () => clearTimeout(timer)
  };
}
const POLL_MS = 100;
const PRESS_MAX_AGE_MS = 1e3;
const EXCUSE_MS = 500;
const JUST_ALLOWED_MS = 250;
const FOCUS_SETTLE_MS = 50;
const TAKE_BACKS_TO_STOP = 3;
function createKeyboardGuard() {
  let owner = false;
  let allowedAt = -Infinity;
  let excusedUntil = -Infinity;
  let takeBacks = 0;
  const allow = (now) => {
    owner = true;
    allowedAt = now;
    excusedUntil = -Infinity;
    takeBacks = 0;
  };
  return {
    get owner() {
      return owner;
    },
    pressed(age, accepted, now) {
      if (accepted && age <= PRESS_MAX_AGE_MS) {
        allow(now);
        return true;
      }
      excusedUntil = now + EXCUSE_MS;
      return false;
    },
    allow,
    release() {
      owner = false;
    },
    left(now) {
      if (now - allowedAt > JUST_ALLOWED_MS) owner = false;
    },
    settle(now) {
      if (owner) return "keep";
      if (now <= excusedUntil) {
        excusedUntil = -Infinity;
        return "excused";
      }
      takeBacks += 1;
      if (takeBacks < TAKE_BACKS_TO_STOP) return "take-back";
      takeBacks = 0;
      return "stop";
    }
  };
}
function wireKeyboard(node, host, { enter, stop }) {
  const guard = createKeyboardGuard();
  let byKey = false;
  let looking;
  let inView = document.hasFocus();
  let lastFocusOut = null;
  let closed = false;
  const holds = () => document.activeElement === node;
  const isOurs = (target) => (target instanceof HTMLElement || target instanceof SVGElement) && target.tagName !== "IFRAME";
  const takeBack = (previous, wasInView) => {
    if (!holds()) return;
    if (!wasInView && window.top !== window) {
      try {
        window.top?.focus();
      } catch {
      }
      if (holds()) node.blur();
      return;
    }
    if (previous?.isConnected) previous.focus({ preventScroll: true });
    if (holds()) host.home();
    if (holds()) node.blur();
  };
  const look = () => {
    if (looking !== void 0) return;
    const previous = lastFocusOut;
    const wasInView = inView;
    looking = setTimeout(() => {
      looking = void 0;
      const verdict = guard.settle(performance.now());
      if (verdict === "keep") return;
      takeBack(previous, wasInView);
      if (verdict === "stop") stop();
    }, FOCUS_SETTLE_MS);
  };
  const check = () => {
    if (closed) return;
    if (holds()) {
      if (!guard.owner) look();
    } else {
      if (document.hasFocus()) guard.left(performance.now());
      inView = document.hasFocus();
    }
    lastFocusOut = null;
  };
  const out = () => {
    guard.release();
    enter(false);
  };
  const onWindowBlur = () => void setTimeout(check, 0);
  const onPress = () => {
    out();
    byKey = false;
    if (holds()) host.home();
  };
  const onFocusIn = ({ target }) => {
    if (!isOurs(target)) return;
    out();
    byKey = false;
  };
  const onFocusOut = ({ target }) => {
    lastFocusOut = isOurs(target) ? target : null;
  };
  const poll = setInterval(check, POLL_MS);
  const unregister = host.register(() => {
    if (closed) return;
    guard.allow(performance.now());
    enter(true);
    byKey = true;
    if (isOurs(document.activeElement)) document.activeElement.blur();
    node.contentWindow?.focus();
    if (!holds()) node.focus();
  });
  window.addEventListener("blur", onWindowBlur);
  window.addEventListener("pointerdown", onPress, true);
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("focusout", onFocusOut, true);
  return {
    pressed(age) {
      if (guard.pressed(age, host.live(), performance.now())) byKey = false;
    },
    escaped() {
      out();
      host.left(byKey);
      byKey = false;
      host.home();
    },
    release() {
      out();
      if (holds()) host.home();
    },
    close() {
      closed = true;
      unregister();
      clearInterval(poll);
      clearTimeout(looking);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
    }
  };
}
const SPEAK_MS = 1500;
const WATCH_MS = 5e3;
const LOAD_MS = 4e3;
const ASK_MS = 1e4;
const QUIET_MS = 2e3;
const PULSE_MS = 700;
const RETRY_MS = [1e3, 3e3, 1e4, 3e4];
const CHANGED_MS = [250, 500, 1e3, 2e3, 5e3];
const CHANGED_SAY = 4;
const EMPTY_MS = [300, 2e3];
const nth = (list, n) => list[Math.min(n, list.length - 1)];
function createStarter({ host: hostOf, tell, clock, run }) {
  const wants = /* @__PURE__ */ new Map();
  const watching = /* @__PURE__ */ new Map();
  let line = [];
  let starting = null;
  let count = 0;
  let turn = 0;
  let unsaid = false;
  let quietUntil = -Infinity;
  let last = Promise.resolve();
  let beating = false;
  let release = null;
  let ended = false;
  const keys = () => [...new Set([...watching.values()].map(({ key }) => key))];
  const watch = (host, list) => host.watch({ run, turn: ++turn, watching: list });
  const say = (what, lost = () => {
  }) => {
    const said = last.then(hostOf).then((host) => host ? what(host) : null);
    last = new Promise((done) => {
      const timer = clock.setTimeout(() => {
        done();
        lost();
      }, ASK_MS);
      const heard = () => {
        clock.clearTimeout(timer);
        done();
      };
      said.then(heard, heard);
    });
    return said;
  };
  const letGo = () => {
    release?.();
    release = null;
  };
  const beat = async () => {
    if (beating) return;
    beating = true;
    const host = await hostOf().catch(() => null);
    if (ended) return;
    const again = () => {
      if (starting === null && watching.size === 0) {
        beating = false;
        void last.finally(() => {
          if (!beating) letGo();
        });
        return;
      }
      host?.pulse({ run }).catch(() => {
      });
      if (!ended) clock.setTimeout(again, PULSE_MS);
    };
    if (host) release ??= host.hold(run);
    again();
  };
  const report = () => {
    unsaid = starting !== null || clock.now() < quietUntil;
    if (unsaid) return;
    void say((host) => watch(host, keys())).catch(() => {
    });
  };
  const settle = () => {
    starting = null;
    unsaid = true;
    if (line.length === 0) report();
    next();
  };
  const failed = () => {
    if (unsaid) report();
    next();
  };
  const strike = () => {
    if (ended) return void say((host) => watch(host, [])).catch(() => {
    });
    unsaid = true;
    const quiet = quietUntil - clock.now();
    if (quiet > 0) clock.setTimeout(strike, quiet);
    else report();
  };
  const later = (id, want, ms) => void clock.setTimeout(() => {
    if (wants.get(id) !== want || line.includes(id) || starting?.id === id) return;
    line.push(id);
    next();
  }, ms);
  function next() {
    if (starting || ended) return;
    const quiet = quietUntil - clock.now();
    if (quiet > 0) {
      if (line.length > 0) clock.setTimeout(next, quiet);
      return;
    }
    const id = line.shift();
    if (id === void 0) return;
    const want = wants.get(id);
    const { key } = want;
    const mine = { id, key, went: false };
    starting = mine;
    const asked = clock.now();
    void beat();
    let over = false;
    const offline = () => {
      if (starting !== mine) return;
      starting = null;
      unsaid = true;
      tell(id, { key, how: "offline" });
      later(id, want, nth(RETRY_MS, want.tries++));
      failed();
    };
    const ask = async (host) => over ? null : host.start({ ...want.at(), run, turn: ++turn, key, watching: keys(), ...want.force ? { force: true } : {} }, () => over);
    say(ask, () => {
      over = true;
      offline();
    }).then((answer) => {
      if (over) {
        if (answer?.go) strike();
        return;
      }
      if (starting !== mine || answer === null) return;
      if (quietUntil > asked) {
        starting = null;
        later(id, want, quietUntil - clock.now());
      } else if (answer.go) {
        mine.went = true;
        unsaid = false;
        Object.assign(want, { force: false, held: false, tries: 0, changed: 0 });
        waitFor(mine, clock.now() + LOAD_MS);
        tell(id, { key, how: "go", url: answer.url, n: ++count, ...want.late ? { late: true } : {} });
      } else {
        starting = null;
        if (answer.changed) {
          later(id, want, nth(CHANGED_MS, want.changed++));
          if (want.changed === CHANGED_SAY) tell(id, { key, how: "unsaved" });
        } else if (answer.wait !== void 0) later(id, want, answer.wait + 50);
        else {
          want.held = true;
          tell(id, { key, how: "held" });
        }
        failed();
      }
    }, offline);
  }
  function waitFor(mine, until) {
    mine.timer = clock.setTimeout(() => {
      if (clock.now() - until > LOAD_MS / 4) return waitFor(mine, clock.now() + LOAD_MS / 4);
      const { id, key } = mine, want = wants.get(id);
      if (want.late) return loaded(id);
      want.late = true;
      gone(id);
      tell(id, { key, how: "empty" });
      later(id, want, EMPTY_MS[0]);
    }, until - clock.now());
  }
  function loaded(id) {
    if (starting?.id !== id || !starting.went) return;
    const { key, timer } = starting;
    clock.clearTimeout(timer);
    if (clock.now() >= quietUntil) {
      watching.set(id, {
        key,
        timer: clock.setTimeout(() => {
          watching.delete(id);
          report();
        }, WATCH_MS)
      });
    }
    settle();
  }
  const gone = (id) => {
    line = line.filter((one) => one !== id);
    const seen = watching.get(id);
    if (seen) {
      clock.clearTimeout(seen.timer);
      watching.delete(id);
    }
    if (starting?.id === id) {
      clock.clearTimeout(starting.timer);
      settle();
    } else if (seen) report();
  };
  function empty(id) {
    const want = wants.get(id);
    if (!want || ended) return;
    gone(id);
    const wait = EMPTY_MS[want.empty++];
    tell(id, wait === void 0 ? { key: want.key, how: "empty" } : null);
    if (wait !== void 0) later(id, want, wait);
  }
  return {
    want(id, key, at, force = false) {
      if (ended) return;
      gone(id);
      const want = { key, at, force, held: false, tries: 0, changed: 0, empty: 0, late: false };
      wants.set(id, want);
      hostOf().catch(() => null).then((host) => {
        if (ended || wants.get(id) !== want) return;
        if (host?.here !== "yes") return tell(id, { key, how: host?.here ?? "no" });
        line.push(id);
        next();
      });
    },
    force(id) {
      const want = wants.get(id);
      if (!want || ended || starting?.id === id) return;
      want.force = true;
      const same = [...wants].filter(([other, one]) => other !== id && one.held && one.key === want.key).map(([other]) => other);
      line = [id, ...line.filter((one) => one !== id && !same.includes(one)), ...same];
      next();
    },
    loaded,
    empty,
    drop(id) {
      if (ended || !wants.delete(id)) return;
      gone(id);
      tell(id, null);
    },
    leave() {
      quietUntil = clock.now() + QUIET_MS;
      for (const { timer } of watching.values()) clock.clearTimeout(timer);
      const nothing = watching.size === 0 && !starting;
      watching.clear();
      if (nothing) return;
      void hostOf().then((host) => host && watch(host, [])).catch(() => {
      });
    },
    end() {
      ended = true;
      clock.clearTimeout(starting?.timer);
      for (const { timer } of watching.values()) clock.clearTimeout(timer);
      const nothing = watching.size === 0 && !starting;
      watching.clear();
      wants.clear();
      starting = null;
      line = [];
      if (!nothing) void say((host) => watch(host, [])).catch(() => {
      });
      void last.finally(letGo);
    }
  };
}
const pageClock = { now: () => performance.now(), setTimeout: (callback, ms) => setTimeout(callback, ms), clearTimeout: (timer) => clearTimeout(timer) };
const newRun = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
const about = (data) => typeof data === "object" && data !== null ? data : {};
const isSpot = (one) => Array.isArray(one) && one.length === 3 && [one[1], one[2]].every((at) => typeof at === "number" && Number.isFinite(at)) && Array.isArray(one[0]) && one[0].length < 200 && one[0].every((step) => typeof step === "number" || typeof step === "string");
const isText = (one) => typeof one === "string";
const isItem = (one) => Array.isArray(one) && one.length === 2 && one.every(isText);
const isPortOffer = (data, n) => about(data).boardEmbed === "port" && about(data).n === n;
const isSaveMessage = (data) => about(data).boardEmbed === "save" && typeof about(data).state === "string";
function readPortMessage(data) {
  if ("inside" in about(data)) return { kind: "inside", message: about(data).inside };
  const { kind, age, key, n, url, href } = about(data);
  if (kind === "press") return { kind, age: typeof age === "number" && Number.isFinite(age) ? age : Infinity };
  if (kind === "key" && key === "Escape") return { kind, key };
  if (kind === "echo" && typeof n === "number") return { kind, n };
  if (kind === "open" && typeof url === "string" && /^https?:\/\//i.test(url)) return { kind, url };
  if (kind === "link" && typeof href === "string" && href !== "" && href.length <= 4096) return { kind, href };
  if (kind === "missing") return { kind, n: typeof n === "number" && n > 0 ? n : 1 };
  if (kind === "spots" && typeof n === "number") return { kind, n, spots: Array.isArray(about(data).spots) ? about(data).spots.filter(isSpot).slice(0, 20) : [] };
  if (kind === "kept" && typeof n === "number") {
    const { over, set, drop } = about(data);
    if (over === true) return { kind, n, over };
    if (Array.isArray(set) && set.every(isItem) && Array.isArray(drop) && drop.every(isText)) return { kind, n, set, drop };
  }
  return void 0;
}
const PORT_MS = 500;
const SPOTS_MS = 200;
const opening = createOpenGate();
const giftFor = ({ n, state, keyboard, spots, kept, room }) => {
  const gift = { n, state: state?.value ?? null, max: state?.max ?? 0, keys: keyboard === true, ...spots ? { spots } : {}, ...kept ? { kept, room: room ?? 0 } : {} };
  return JSON.stringify(gift);
};
function runFrame(frame, { n, on, state = () => void 0, keyboard: keys, hand = () => void 0 }) {
  const flood = createFloodGuard();
  const heartbeat = createHeartbeat();
  let port = null;
  let given = state()?.value;
  let loads = 0;
  let ended = false;
  let closeHand;
  let heardKept = 0;
  let asked = 0;
  let answer = null;
  let waiting = setTimeout(on.quiet, SPEAK_MS);
  const up = () => {
    clearTimeout(waiting);
    if (!ended) on.up();
  };
  const tell = (message) => {
    if (!ended) port?.postMessage(message);
  };
  const stop = (reason) => {
    if (ended) return;
    keyboard?.release();
    ended = true;
    on.stop(reason);
  };
  const keyboard = keys && wireKeyboard(frame, keys, { enter: (yes) => tell({ enter: yes }), stop: () => stop("keyboard") });
  const leaving = createLeaving({ ask: (ping) => tell({ ping }), left: () => stop("navigated") });
  const tellState = () => {
    const now = state();
    if (!now || port === null || now.value === given || now.isOwn(now.value)) return;
    given = now.value;
    const message = { boardEmbed: "state", state: now.value ?? null };
    frame.contentWindow?.postMessage(message, "*");
  };
  const onPortMessage = (event) => {
    if (ended) return;
    if (flood.hit()) return stop("flooded");
    const message = readPortMessage(event.data);
    if (message === void 0) return;
    if (message.kind === "press") keyboard?.pressed(message.age);
    else if (message.kind === "key") keyboard?.escaped();
    else if (message.kind === "open") void (opening.pass() && on.open(message.url));
    else if (message.kind === "link") void (opening.pass() && on.link?.(message.href));
    else if (message.kind === "missing") on.missing(message.n);
    else if (message.kind === "inside") hand()?.hear(message.message);
    else if (message.kind === "kept") {
      heardKept = message.n;
      on.kept?.(message);
    } else if (message.kind === "spots") {
      if (message.n === asked) answer?.(message.spots);
    } else if (message.n < 0) leaving.echo(message.n);
    else if (heartbeat.echo(message.n)) on.silent(false);
  };
  const onMessage = (event) => {
    if (ended || event.source !== frame.contentWindow) return;
    if (flood.hit()) return stop("flooded");
    if (isPortOffer(event.data, n)) {
      const offered = event.ports[0];
      if (port !== null || offered === void 0) return;
      port = offered;
      offered.onmessage = onPortMessage;
      tellState();
      closeHand = hand()?.open((message) => tell({ inside: message }));
      clearTimeout(waiting);
      if (loads > 0) up();
      else waiting = setTimeout(up, SPEAK_MS);
      return;
    }
    const kept = isSaveMessage(event.data) ? state() : void 0;
    if (!kept) return;
    const was = given;
    given = event.data.state;
    if (!kept.save(event.data.state)) given = was;
  };
  const onLoad = () => {
    loads += 1;
    if (port !== null) return loads > 1 ? leaving.loaded() : up();
    clearTimeout(waiting);
    waiting = setTimeout(on.empty, PORT_MS);
  };
  const beats = setInterval(() => {
    if (ended || port === null) return;
    if (document.visibilityState === "hidden") return heartbeat.rest();
    const { verdict, ping } = heartbeat.beat();
    if (verdict === "stop") return stop("silent");
    if (verdict === "silent") {
      on.silent(true);
      keyboard?.release();
    }
    tell({ ping });
  }, HEARTBEAT_MS);
  const flush = () => state()?.flush();
  frame.addEventListener("load", onLoad);
  window.addEventListener("message", onMessage);
  window.addEventListener("pagehide", flush);
  let closed = false;
  return {
    tellState,
    tellKept: ({ set, drop }) => tell({ kept: { set, drop }, seen: heardKept }),
    spots(ms = SPOTS_MS) {
      if (ended || port === null) return Promise.resolve([]);
      answer?.([]);
      asked += 1;
      return new Promise((done) => {
        const timer = setTimeout(() => answer?.([]), ms);
        answer = (spots) => {
          clearTimeout(timer);
          answer = null;
          done(spots);
        };
        tell({ spots: asked });
      });
    },
    close() {
      if (closed) return;
      closed = true;
      ended = true;
      clearTimeout(waiting);
      clearInterval(beats);
      answer?.([]);
      leaving.close();
      keyboard?.close();
      closeHand?.();
      if (port !== null) {
        port.onmessage = null;
        port.close();
        port = null;
      }
      frame.removeEventListener("load", onLoad);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", flush);
      flush();
    }
  };
}
const SETTLE_MS = 50;
const FRESH_MS = 500;
const TAKES = 5;
const WITHIN_MS = 1e4;
function createWriting() {
  let mine = null;
  let pressedAt = -Infinity;
  let tabbedAt = -Infinity;
  let since = null;
  let backs = [];
  return {
    get field() {
      return mine;
    },
    look({ field, taken, over }, now) {
      if (field !== null) {
        const began = mine === null;
        [mine, since] = [field, null];
        if (began) pressedAt = tabbedAt = -Infinity;
        return began ? "begin" : "none";
      }
      if (mine === null) return "none";
      if (!taken || now - tabbedAt < FRESH_MS || over && now - pressedAt < FRESH_MS) {
        [mine, since] = [null, null];
        return "end";
      }
      since ??= now;
      if (over && now - since < SETTLE_MS) return "none";
      since = null;
      backs = backs.filter((at) => now - at < WITHIN_MS);
      if (backs.length >= TAKES) {
        backs = [];
        return "stop";
      }
      backs.push(now);
      return "back";
    },
    pressed(now) {
      pressedAt = now;
    },
    tabbed(now) {
      tabbedAt = now;
    },
    gone() {
      mine = null;
      backs.pop();
    }
  };
}
const NOT_TYPED = /^(?:button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/;
function focused() {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
}
function guardWriting(place, { tell, stop }) {
  const writing = createWriting();
  const coarse = matchMedia("(pointer: coarse)");
  let frame = 0;
  const look = () => {
    frame = 0;
    const at = focused();
    const inside = at !== null && place.contains(at);
    const typed = !inside && (at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement && !NOT_TYPED.test(at.type) || at instanceof HTMLElement && at.isContentEditable);
    const taken = inside && at instanceof HTMLIFrameElement;
    const step = writing.look({ field: typed ? at : null, taken, over: taken && (coarse.matches || at.matches(":hover")) }, performance.now());
    if (step === "begin") tell(true);
    else if (step === "end") tell(false);
    else if (step !== "none") {
      const field = writing.field;
      field.focus({ preventScroll: true });
      if (focused() !== field) {
        writing.gone();
        tell(false);
      } else if (step === "stop") stop();
      else tell(true);
    }
    if (writing.field !== null) frame = requestAnimationFrame(look);
  };
  const onFocus = () => {
    if (frame === 0) look();
  };
  const onKey = ({ key }) => {
    if (key === "Tab") writing.tabbed(performance.now());
  };
  document.addEventListener("focusin", onFocus, true);
  document.addEventListener("keydown", onKey, true);
  return {
    pressed: () => writing.pressed(performance.now()),
    close() {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", onFocus, true);
      document.removeEventListener("keydown", onKey, true);
    }
  };
}
export {
  createStarter,
  giftFor,
  guardWriting,
  newRun,
  pageClock,
  readInside,
  runFrame,
  wholeKey
};
