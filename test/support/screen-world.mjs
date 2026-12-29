// 一个会话几台设备，随机地点开、换、滚到别处、去掉、回首页、丢掉、关掉、重开 App：产品和模型走同一串动作，照同一套断言查（test/screens.test.mjs）。
// 照今天的宿主：一台设备上一个会话只有一个标签；打开的编号每台设备自己从 1 数起，从「打开…」进来的是 0；替视图存的一格按这一页载入时带的文件分，App 重开就空。
// App 重开：iPhone 的标签没了，编号又从 1 数起；Mac 的标签还在，编号接着留下的数，先关掉过就也从 1 数起。
import { random } from './random.mjs';

export const FILES = ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'];

/**
 * 模型：一种设备上的那个标签就是一个画面。`how`：'mine' 是定下的写法；'spec' 是照字面的第一版（不问设备、查有没有活着的）；'last' 是从前的，一个会话只记最后一份。
 * 三种都用来核对这套断言：后两种要红。
 */
export function model(how, { hasOpening = true } = {}) {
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
      const key = String(tab.args);
      const opening = hasOpening ? tab.opening : null;
      const all = [...views.values()];
      const known = d.slots.get(key);
      const slot = views.get(known);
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
        /** 去掉眼前这份，换过去没成又退回来：还是它。 */
        stuck: () => front(page.current),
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
        was = (slot && same(slot) ? slot : undefined) ?? (opening ? here.find(same) : undefined) ?? here[0];
      }
      Object.assign(page, { id: was?.id ?? (ids += 1), files: was ? copy(was.files) : how === 'mine' ? union() : [], current: was?.current ?? null });
      d.slots.set(key, page.id);
      if (was) was.by = page.by;
      // 带着文件的，那一格里记着的要正是它：编号正好一样，也可能是 App 重开以后又点的。
      const again = was && same(was) && (tab.args === null || (opening !== null && known === was.id));
      if (!again) front(tab.args);
      else if (how === 'mine') save();
      return page;
    },
    settled: async () => {},
  };
}

/**
 * 走一趟。`worlds`：几个一起走（头一个用来挑下一步，后面的每一步都要和它一样）；`devices`：[{ on }]；`late(world)`：丢掉的那一下，原来那页是不是还没拆完。
 * `met.same`：App 重开以后点的那一份，编号和文件跟模块记着的正好都一样，眼前那份却不是它，碰到几次。回答不对的几处。
 */
export async function walk(worlds, seed, { devices, hasOpening = true, steps = 60, met = {} }) {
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
      const load = async () => {
        d.built = d.tab.args;
        d.page = await world.load(d);
      };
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
      else if (act === 'in') await p.front(file, { blind: luck < 0.5 }); // 一半是刚打开时登记一时读不出
      else if (act === 'home') await p.front(null);
      else if (act === 'look') await p.look(step);
      else if (act === 'pick') {
        if (!chosen) continue;
        await p.front(chosen);
        kept('点了一份，别的不见了');
      } else if (act === 'off') {
        if (!chosen) continue;
        if (was !== null && before.length > 1 && luck < 0.45) await p.stuck(); // 去掉眼前这份，换过去没成又退回来
        else await p.off(chosen);
      } else if (act === 'restart' && (d.on === 'ios' || roll < 0.5)) {
        const last = d.tab;
        await p.die();
        Object.assign(d, { page: null, tab: null, count: 0 });
        d.slots.clear();
        const again = last.args !== null && luck < 0.6 ? last.args : file; // 多半又点刚才那一份
        if (w === 0 && hasOpening && last.opening === 1 && last.args === again && was !== again) met.same = (met.same ?? 0) + 1;
        await open(again);
        kept('App 重开以后点了一份，原来那几份不见了');
        if (d.page.current !== again) say(step, 'App 重开以后点的那份没到眼前', { w, file: again, now: d.page.current });
      } else if (act === 'drop' || act === 'restart') {
        const { args } = d.tab;
        // 重来认不认得出：没带文件的都当重来；带着文件的，这一格要是它的（没重开过，载入以后宿主也没换过文件）。没有打开编号的旧客户端分不出是不是人刚点的，照它带的。
        const sure = args === null || (hasOpening && act === 'drop' && d.built === args);
        if (act === 'restart') {
          await p.die();
          d.slots.clear();
          d.count = d.tab.opening;
          await load();
        } else await drop(load);
        const [after, now] = [d.page.list(), d.page.current];
        if (before.some((one) => !after.includes(one)) || (sure ? String(before) !== String(after) || now !== was : now !== was && now !== args)) say(step, '重来以后不是那几份、或不是眼前那份', { w, before, was, after, now });
        else if (act === 'restart' && args !== null && now !== args) say(step, 'App 重开以后开的不是标签上那一份', { w, args, now });
        else if (places.some((one) => !d.page.places().includes(one))) say(step, '重来以后不停在原处', { w, places, now: d.page.places() });
      } else if (act === 'dropchat') {
        d.page = null;
        await drop(() => open(file));
        kept('收掉以后点了另一份，原来那几份不见了');
        if (d.page.current !== file) say(step, '点的那份没到眼前', { w, file, now: d.page.current });
      } else if (act === 'close') {
        d.page = null;
        d.tab = null;
        await drop(() => open(null));
        const after = kept('关掉再开，少了');
        if (after.some((one) => !before.includes(one))) say(step, '去掉过的又回来了', { w, before, after });
      }
      if (new Set(d.page.list()).size !== d.page.list().length) say(step, '同一份列了两次', { w });
      seen.push([w, JSON.stringify([d.page.list(), d.page.current, d.page.places()])]);
    }
    for (const [w, one] of seen) if (one !== seen[0][1]) say(step, '和模型不一样', { w, act, model: seen[0][1], product: one });
    if (bad.length > 0) break;
  }
  return bad;
}

/**
 * 宿主一份文件给一个标签以后：替视图存的一格按会话加文件分，没带文件的另一格；开另一份是新载入的一页，开着的那份再点一次是原来那页收到新参数；
 * 空的一页正在眼前时，新开的文件占它的位置（也是新载入的）。App 重开，标签和格子都没了。
 * `world.load(d)` 同上，`d` 是一个标签 { on, tab, slots }。每一步都查：每个标签就那一份、停在原处，空的一页停在首页，谁也不带进别人的。
 * 停在哪：格子还在的是自己上次停的那儿；格子空了（重开过 App，或头一次在这台设备上开）的，是同一种设备上最近到过眼前的那一次停的，没有才看别的设备。
 */
export async function walkTabs(world, seed, { devices, steps = 40 }) {
  const { next, int, pick } = random(seed);
  const sets = devices.map(({ on }) => ({ on, count: 0, slots: new Map(), seen: new Map(), tabs: [], front: null }));
  const views = []; // 模块记着的：[{ on, file, at, place }]，和重开 App 无关
  let clock = 0;
  const recall = (d, file) => {
    if (!d.seen.has(file)) {
      const last = views.filter((one) => one.file === file).sort((a, b) => (b.on === d.on) - (a.on === d.on) || b.at - a.at)[0];
      views.push({ on: d.on, file, place: last?.place });
      d.seen.set(file, views.at(-1));
    }
    return Object.assign(d.seen.get(file), { at: (clock += 1) });
  };
  for (let step = 0; step < steps; step += 1) {
    const d = sets[int(sets.length)];
    const act = pick(['chat', 'chat', 'chat', 'in', 'in', 'empty', 'drop', 'drop', 'close', 'look', 'look', 'look', ...(step % 13 === 12 ? ['restart', 'restart', 'restart'] : [])]);
    const [file, luck] = [pick(FILES), next()];
    /** 载入一页；原来那页（有的话）先拆完，或新的先开起来。 */
    const load = async (one, before) => {
      if (luck < 0.5) await before?.die();
      one.page = await world.load(one);
      if (luck >= 0.5) await before?.die();
    };
    const open = async (args) => {
      const there = d.tabs.find((one) => one.tab.args === args);
      if (there) {
        d.front = there;
        there.tab.opening = args === null ? 0 : (d.count += 1);
        if (args !== null) {
          await there.page.click(args, there.tab.opening);
          recall(d, args);
        }
        return;
      }
      const one = { on: d.on, slots: d.slots, tab: { args, opening: args === null ? 0 : (d.count += 1) } };
      const empty = d.front?.tab.args === null ? d.front : null;
      if (empty) d.tabs.splice(d.tabs.indexOf(empty), 1, one);
      else d.tabs.push(one);
      await load(one, empty?.page);
      if (args !== null) one.view = recall(d, args);
      d.front = one;
    };
    if (act === 'chat') await open(file);
    else if (!d.front) continue;
    else if (act === 'in') await open(file); // 页面里换文件也是请宿主开
    else if (act === 'empty') await open(null);
    else if (act === 'drop') {
      await load(d.front, d.front.page);
      if (d.front.tab.args !== null) recall(d, d.front.tab.args);
    }
    else if (act === 'look' && d.front.tab.args !== null) {
      d.front.view.place = step;
      await d.front.page.look(step);
    } else if (act === 'close') {
      const [gone] = d.tabs.splice(d.tabs.indexOf(d.front), 1);
      await gone.page.die();
      d.front = d.tabs.at(-1) ?? null;
    } else if (act === 'restart') {
      for (const one of d.tabs) await one.page.die();
      Object.assign(d, { slots: new Map(), seen: new Map(), tabs: [], front: null });
    }
    for (const { on, tabs } of sets) for (const { tab: { args }, view, page } of tabs) {
      const [now, want] = [[page.current ?? null, page.list(), page.places()], args === null ? [null, [], []] : [args, [args], [`${args}${view.place ?? ''}`]]];
      if (JSON.stringify(now) !== JSON.stringify(want)) return [{ n: step, act, on, now, want }];
    }
  }
  return [];
}
