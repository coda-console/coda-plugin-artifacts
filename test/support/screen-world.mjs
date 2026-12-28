// 一个会话几台设备，随机地点开、换、滚到别处、去掉、回首页、丢掉、关掉、重开 App：产品和模型走同一串动作，照同一套断言查（test/screens.test.mjs）。
// 照今天的宿主：一台设备上一个会话只有一个标签；打开的编号每台设备自己从 1 数起，从「打开…」进来的是 0；替视图存的一格按打开时带的文件分，App 重开就空。
import { random } from './random.mjs';

export const FILES = ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'];

/**
 * 模型：一种设备上的那个标签就是一个画面。`how`：'mine' 是定下的写法；'spec' 是照字面的第一版（不问设备、查有没有活着的）；'last' 是从前的，一个会话只记最后一份。
 * 三种都用来核对这套断言：后两种要红。
 */
export function model(how, { hasOpening = true, alone = false } = {}) {
  let clock = 0;
  let ids = 0;
  let holders = 0;
  const views = new Map();
  const alive = new Set();
  let last = null;
  const copy = (files) => files.map((one) => ({ ...one }));
  const union = () => {
    const near = new Map();
    for (const one of [...views.values()].flatMap((view) => view.files)) if (!near.has(one.file) || near.get(one.file).at < one.at) near.set(one.file, one);
    return copy([...near.values()].sort((a, b) => b.at - a.at));
  };
  return {
    load(d) {
      const { tab } = d;
      const key = alone ? 'tab' : String(tab.args);
      const opening = hasOpening ? tab.opening : null;
      const all = [...views.values()];
      const slot = views.get(d.slots.get(key));
      const page = { by: (holders += 1), opening, asked: tab.args, files: [], current: null };
      alive.add(page);
      const save = () => {
        if (how === 'last') {
          last = page.current;
          return;
        }
        const view = views.get(page.id);
        if (how === 'mine' && view && view.by !== page.by) {
          page.id = (ids += 1);
          d.slots.set(key, page.id);
        }
        views.set(page.id, { ...page, on: d.on, files: copy(page.files), at: (clock += 1) });
      };
      const front = (file) => {
        if (file !== null) {
          const one = page.files.find((each) => each.file === file);
          if (one) one.at = (clock += 1);
          else page.files.push({ file, at: (clock += 1) });
        }
        page.current = file;
        save();
      };
      Object.assign(page, {
        front,
        async click(asked, number) {
          Object.assign(page, { opening: hasOpening ? number : null, asked });
          front(asked);
        },
        off(file) {
          const n = page.files.findIndex((one) => one.file === file);
          const next = (page.files[n + 1] ?? page.files[n - 1])?.file ?? null;
          page.files = page.files.filter((one) => one.file !== file);
          if (page.current === file) front(next);
          else save();
        },
        look(place) {
          const one = page.files.find((each) => each.file === page.current);
          if (one) one.place = place;
          save();
        },
        places: () => page.files.map((one) => `${one.file}${one.place ?? ''}`).sort(),
        list: () => (how !== 'spec' || page.files.length ? page.files : union()).map((one) => one.file).sort(),
        die: () => alive.delete(page),
      });
      if (how === 'last') {
        page.files = [];
        front(tab.args ?? last);
        return page;
      }
      const same = (view) => view.opening === opening && view.asked === tab.args;
      let was;
      if (how === 'spec') {
        was = slot ?? all.find((view) => opening !== null && view.opening === opening);
        if (was && [...alive].some((one) => one !== page && one.id === was.id)) was = undefined;
      } else {
        const here = all.filter((view) => view.on === d.on).sort((a, b) => b.at - a.at);
        was = (slot && (alone || same(slot)) ? slot : undefined) ?? (alone ? undefined : (opening ? here.find(same) : undefined) ?? here[0]);
      }
      Object.assign(page, { id: was?.id ?? (ids += 1), files: was ? copy(was.files) : how === 'mine' && !alone ? union() : [], current: was?.current ?? null });
      d.slots.set(key, page.id);
      if (was) was.by = page.by;
      const again = was && same(was) && (opening !== null || tab.args === null);
      if (!again) front(tab.args);
      else if (how === 'mine') save();
      return page;
    },
    settled: async () => {},
  };
}

/**
 * 走一趟。`worlds`：几个一起走（头一个用来挑下一步，后面的每一步都要和它一样）；`devices`：[{ on }]；`late(world)`：丢掉的那一下，原来那页是不是还没拆完。
 * 回答不对的几处。
 */
export async function walk(worlds, seed, { devices, hasOpening = true, alone = false, steps = 60 }) {
  const { next, int, pick } = random(seed);
  const bad = [];
  const sets = worlds.map(() => devices.map((one) => ({ ...one, count: 0, slots: new Map(), tab: null, page: null })));
  const say = (n, what, more) => bad.push({ n, what, ...more });
  for (let step = 0; step < steps; step += 1) {
    const which = int(devices.length);
    const act = pick(['chat', 'chat', 'in', 'in', 'off', 'home', 'drop', 'dropchat', 'close', 'pick', 'restart', 'look', 'look']);
    const [file, luck, roll] = [pick(FILES), next(), next()];
    const seen = [];
    for (const [w, world] of worlds.entries()) {
      const d = sets[w][which];
      const p = d.page;
      if (!d.tab && act !== 'chat') continue;
      const before = p?.list();
      const was = p?.current;
      const places = p?.places();
      const chosen = act === 'pick' || act === 'off' ? before[Math.floor(roll * before.length)] : file;
      const load = async () => { d.page = await world.load(d); };
      const drop = async (then) => { // 原来那页拆掉：先拆完再开，或新的先开起来
        if (luck < 0.3) {
          await then();
          await p?.die();
        } else {
          await p?.die();
          await then();
        }
      };
      const open = async (args) => {
        d.tab = { args, opening: args === null ? 0 : (d.count += 1) };
        if (d.page) await d.page.click(args, d.tab.opening);
        else await load();
      };
      const kept = (what) => {
        const after = d.page.list();
        if (before.some((one) => !after.includes(one))) say(step, what, { w, before, after });
        return after;
      };
      if (act === 'chat') await open(file);
      else if (act === 'in') await p.front(file);
      else if (act === 'home') await p.front(null);
      else if (act === 'look') await p.look(step);
      else if (act === 'pick') {
        if (!chosen) continue;
        await p.front(chosen);
        kept('点了一份，别的不见了');
      } else if (act === 'off') {
        if (!chosen) continue;
        await p.off(chosen);
      } else if (act === 'drop' || act === 'restart') {
        if (act === 'restart' && !alone) d.slots.clear();
        await drop(load);
        const after = d.page.list();
        // 没有打开编号的旧客户端带着文件重来，分不出是不是人刚点的：照它带的。
        if ((hasOpening || d.tab.args === null) && (String(before) !== String(after) || was !== d.page.current)) say(step, '重来以后不是那几份、或不是眼前那份', { w, before, was, after, now: d.page.current });
        else if (places.some((one) => !d.page.places().includes(one))) say(step, '重来以后不停在原处', { w, places, now: d.page.places() });
      } else if (act === 'dropchat') {
        d.page = null;
        await drop(() => open(file));
        kept('收掉以后点了另一份，原来那几份不见了');
        if (d.page.current !== file) say(step, '点的那份没到眼前', { w, file, now: d.page.current });
      } else if (act === 'close') {
        d.page = null;
        d.tab = null;
        if (alone) d.slots.clear(); // 关掉的标签，它那一格也没了
        await drop(() => open(null));
        if (!alone) {
          const after = kept('关掉再开，少了');
          if (after.some((one) => !before.includes(one))) say(step, '去掉过的又回来了', { w, before, after });
        }
      }
      if (new Set(d.page.list()).size !== d.page.list().length) say(step, '同一份列了两次', { w });
      seen.push([w, JSON.stringify([d.page.list(), d.page.current, d.page.places()])]);
    }
    for (const [w, one] of seen) if (one !== seen[0][1]) say(step, '和模型不一样', { w, act, model: seen[0][1], product: one });
    if (bad.length > 0) break;
  }
  return bad;
}
