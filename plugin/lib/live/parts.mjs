// 接着的每张画面自己报过什么：用上了第几次推送、登记了哪些东西、哪些取值没认出；还有「在画面里选」这一次归谁。
// 只有名字和「由哪几个键管」，键是什么意思由调用方认（lib/tuning.mjs）。全在内存里：画面断开就忘掉，不写文件、不进记录。
//
// - 每次接上（断线重连也算）都是新的一代，发一个猜不出的编号；报的时候带着它，没接着的编号一律不收。
// - 画面报的都是它自己说的，当线索用：名字压成一行、截短，个数有上限，收得太勤的回 429 让它过会儿再报。
// - 要选的那一次有个只增不减的号，答的号对不上就丢掉。先答的那张算数。
import { randomBytes } from 'node:crypto';
import { isPlainObject } from '../proposal/values.mjs';
import { plain } from '../text.mjs';

export const REPORT_BYTES = 64 * 1024;
export const LIMITS = Object.freeze({ parts: 100, name: 40, keys: 20, key: 200, missing: 200, failed: 200, hits: 10, perSecond: 20 });
const LATE_MS = 2000; // 推过去这么久没有进展算没跟上
const PICK_MS = 30_000;

const keysOf = (list, max) => {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((one) => typeof one === 'string' && one !== '' && one.length <= LIMITS.key))].slice(0, max);
};

/** 报来的登记表 → [{ name, keys }]。同名的后一个算数，乱写的丢掉。 */
function partsOf(list) {
  if (!Array.isArray(list)) return [];
  const parts = new Map();
  for (const one of list) {
    if (!isPlainObject(one) || typeof one.name !== 'string') continue;
    const name = plain(one.name, LIMITS.name);
    if (name === '') continue;
    if (!parts.has(name) && parts.size >= LIMITS.parts) continue;
    parts.delete(name);
    parts.set(name, { name, keys: keysOf(one.keys, LIMITS.keys) });
  }
  return [...parts.values()];
}

/** `changed(编号)`：这个编号的 of() 或 picking() 变了。 */
export function createParts({ changed = () => {}, lateMs = LATE_MS, pickMs = PICK_MS, now = Date.now } = {}) {
  const screens = new Map(); // 这一代的编号 → 画面
  const picks = new Map(); // 文件编号 → { n, by, answer, timer }
  let count = 0;

  const on = (file) => [...screens.values()].filter((one) => one.file === file);

  const calm = (screen) => {
    clearTimeout(screen.timer);
    screen.timer = null;
  };
  const watchLate = (screen) => {
    if (screen.timer) return;
    screen.timer = setTimeout(() => {
      screen.timer = null;
      if (screen.late || !screen.heard || screen.hidden) return;
      screen.late = true;
      changed(screen.file);
    }, lateMs);
    screen.timer.unref();
  };

  function endPick(file, but = null) {
    const pick = picks.get(file);
    if (!pick) return null;
    clearTimeout(pick.timer);
    picks.delete(file);
    for (const screen of on(file)) if (screen !== but) screen.send('unpick', { n: pick.n });
    return pick;
  }

  /** 一次报告里「点到了谁」那一段：{ n, names } 或 { n, stop: true }。 */
  function answered(screen, hit) {
    const pick = picks.get(screen.file);
    if (!isPlainObject(hit) || !pick || pick.n !== hit.n) return;
    if (hit.stop !== true && !Array.isArray(hit.names)) return;
    endPick(screen.file, screen);
    changed(screen.file);
    if (hit.stop === true) return;
    // 名字对回这一代登记过的；由哪几个键管只看登记，不看答的时候带来的。
    const names = new Set(hit.names.filter((one) => typeof one === 'string').map((one) => plain(one, LIMITS.name)));
    const parts = new Map(screen.parts.map((one) => [one.name, one]));
    pick.answer([...names].map((name) => parts.get(name)).filter(Boolean).slice(0, LIMITS.hits));
  }

  return {
    /** 一张画面接上了：发给它这一代的编号，回答编号。`send(事件, 内容)` 写到它的事件流。 */
    join(file, send) {
      const key = randomBytes(16).toString('hex');
      screens.set(key, { file, send, heard: false, hidden: false, tuned: false, applied: null, wanted: null, late: false, timer: null, failed: null, missing: [], parts: [], since: 0, taken: 0 });
      send('screen', { key });
      return key;
    },
    /** 取值发过之后叫：正等着选的，补发给新接上的这一张。 */
    welcome(key) {
      const screen = screens.get(key);
      const pick = screen && picks.get(screen.file);
      if (pick) screen.send('pick', { n: pick.n });
    },
    /** 这一代走了：报过的全忘掉。 */
    leave(key) {
      const screen = screens.get(key);
      if (!screen) return;
      calm(screen);
      screens.delete(key);
    },
    /** 第 `seq` 次推送发给了这个编号的画面（`only`：只发给了这一张）。 */
    pushed(file, seq, only) {
      for (const screen of only ? [screens.get(only)] : on(file)) {
        screen.wanted = seq;
        watchLate(screen);
      }
    },
    has: (key) => screens.has(key),
    /** 收一次报告。回答 HTTP 状态：204 收了，404 没接着的编号，429 太勤，400 乱写。 */
    report(key, body) {
      const screen = screens.get(key);
      if (!screen) return 404;
      const at = now();
      if (at - screen.since >= 1000) {
        screen.since = at;
        screen.taken = 0;
      }
      if (screen.taken >= LIMITS.perSecond) return 429;
      screen.taken += 1;
      if (!isPlainObject(body)) return 400;
      const before = screen.applied;
      screen.heard = true;
      screen.hidden = body.hidden === true;
      screen.tuned = body.tuned === true;
      // 报没发过的号不算数。
      if (Number.isInteger(body.applied) && screen.wanted !== null && body.applied <= screen.wanted && body.applied > (before ?? -1)) screen.applied = body.applied;
      screen.failed = typeof body.failed === 'string' ? plain(body.failed, LIMITS.failed) || '出错了' : null;
      screen.missing = screen.tuned ? keysOf(body.missing, LIMITS.missing) : [];
      if (body.parts !== undefined) screen.parts = partsOf(body.parts);
      if (screen.applied === screen.wanted || screen.applied !== before || screen.hidden) {
        screen.late = false;
        calm(screen);
        if (screen.applied !== screen.wanted && !screen.hidden) watchLate(screen);
      } else if (!screen.late) {
        watchLate(screen);
      }
      changed(screen.file);
      if (body.hit !== undefined) answered(screen, body.hit);
      return 204;
    },
    /**
     * 这个编号的每张画面：
     * { applied（用上的是第几次推送，还没报过为 null）, late（推了没用上）, failed（套用时出的错）, tuned（调过 window.tune 没有）, missing, parts }。
     */
    of: (file) => on(file).map(({ applied, late, failed, tuned, missing, parts }) => ({ applied, late, failed, tuned, missing, parts })),
    /** 谁正在选（pick 时给的 by），没人为 null。 */
    picking: (file) => picks.get(file)?.by ?? null,
    /** 要选了：接着的每张画面都等人点一下，先点到的算数，`answer([{ name, keys }])` 从上到下。别处正在选的归这一次。 */
    pick(file, by, answer) {
      endPick(file);
      const n = (count += 1);
      const timer = setTimeout(() => {
        endPick(file);
        changed(file);
      }, pickMs);
      timer.unref();
      picks.set(file, { n, by, answer, timer });
      for (const screen of on(file)) screen.send('pick', { n });
      changed(file);
    },
    /** 不选了。`by` 对不上（别处后来又选了）就不动。回答取消了没有。 */
    unpick(file, by) {
      if (picks.get(file)?.by !== by) return false;
      endPick(file);
      changed(file);
      return true;
    },
    close() {
      for (const screen of screens.values()) calm(screen);
      for (const pick of picks.values()) clearTimeout(pick.timer);
      screens.clear();
      picks.clear();
    },
  };
}
