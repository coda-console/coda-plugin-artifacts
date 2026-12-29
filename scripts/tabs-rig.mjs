// 会管标签的台子：一份文件一个标签。页面和模块是多页台子的（several-rig.mjs），这里只管开、换、藏、卸、关。这个台子这么做：
// - 标签照参数里 `file.path` 那个绝对路径找（只去掉多余的 `/` 和 `.`，不解符号链接）。没有就新开；有就切过去，给它新参数、编号加一，不重新载入。
// - 没带文件的是空标签，一个会话一个。它正选着、又是空着手开的，新开的文件就占它的位置，它那一页卸掉。
// - 存底的格子：文件页按会话和文件，和行号无关；空标签按打开参数，同一台设备上各会话共用一格。
// - 切走、切回：`phone` 的什么都不说，页面自己看不出来；不是的，只有网页自己的 visibilityState 变。`tells`：另外各说一声。
// - 藏着的页留 `keep` 页（`phone` 的每个会话各留这么多，不是的各会话合起来），多了先卸最久没看的；`pressure` 全卸。标签都还在，切回来重新载入。
// - 卸之前说一声看不见了，等它把要存的交出来（最多一秒）；从来不说「看得见了」。`crash` 是页面自己没了，没有这一声。
// - `restart`：格子都空。`phone` 的标签不留，编号从头数；不是的，标签和它们的参数、编号留着。
// - `old`：一个会话只有一个标签，开哪一份都是给它换参数；格子照这一页载入时的参数分。
import { isAbsolute } from 'node:path';

const until = async (probe, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 20))) if (await probe()) return true;
  return false;
};
const isEmpty = (args) => args === null || Object.keys(args).length === 0;
export const pageFile = (args) => (typeof args?.file?.path === 'string' && isAbsolute(args.file.path) ? `/${args.file.path.split('/').filter((part) => part && part !== '.').join('/')}` : null);

/** `rig`：several-rig.mjs 的；`tells`：切走、切回各说一声，见开头；`refuse`：给一句话，页面叫 open 就照它拒绝；`answer`：'first' 是先答 open 再给新参数，不给是反过来。 */
export function createSide(rig, { phone = false, old = false, tells = false, keep = phone ? 3 : 10, device = phone ? 'phone' : 'mac', session = rig.SESSION } = {}) {
  let tabs = []; // { session, file, args, opening, page, key, used }，照标签的先后
  let chosen = new Map(); // 会话 → 选着的那个标签
  let here = session;
  let openings = 0, uses = 0;
  let line = Promise.resolve(); // 一次只动一样
  const log = []; // 开、换参数、让位、卸：给测试核对
  const slotOf = (tab) => (tab.file && !old ? `${device}|${tab.session}|${tab.file}` : `${device}|${JSON.stringify(tab.args)}`);
  const inOrder = (run) => (line = line.then(run, run));

  /** 切走、切回，见开头。 */
  async function turn(tab, yes) {
    tab.hidden = !yes;
    if (!phone) await tab.page.seen(yes);
    if (tells) await tab.page.visible(yes);
  }
  async function drop(tab, why) {
    const { page } = tab;
    if (!page) return;
    // 几页共用一格时，最后卸的那一页最后存。
    tab.hidden = true;
    await page.visible(false);
    // 存底是它听到看不见以后自己交的：两眼之间没有新的调用就是交完了。
    let calls = -1;
    await until(() => { const same = page.calls.length === calls; calls = page.calls.length; return same; }, 1000);
    tab.page = null;
    log.push([why, tab.file]);
    await page.close();
  }
  async function trim() {
    const hidden = tabs.filter((tab) => tab.page && tab !== chosen.get(here));
    const groups = phone ? Map.groupBy(hidden, (tab) => tab.session).values() : [hidden];
    for (const group of groups) for (const tab of group.toSorted((a, b) => b.used - a.used).slice(keep)) await drop(tab, '卸');
  }
  /** 露出 `tab`：没有页面的载入一页，别的藏起来。 */
  async function show(tab) {
    chosen.set(tab.session, tab);
    if (tab.session !== here) return;
    for (const other of tabs) if (other !== tab && other.page && !other.hidden) await turn(other, false);
    tab.used = (uses += 1);
    if (tab.page) {
      if (tab.hidden) await turn(tab, true);
    } else {
      tab.hidden = false;
      tab.page = await rig.open(null, { args: tab.args, phone, device, session: tab.session, opening: tab.opening, key: slotOf(tab), wait: false, frames: 'yes', opens: (target) => fromPage(tab, target) });
      log.push(['载入', tab.file]);
    }
    await trim();
  }
  /** 带着 `args` 开：见开头。 */
  async function open(args, of) {
    const file = old ? null : pageFile(args);
    const was = tabs.find((tab) => tab.session === of && (old || tab.file === file));
    const top = chosen.get(of);
    const bare = file && top && !top.file && isEmpty(top.args) && top !== was ? top : null;
    openings += 1;
    if (was) {
      Object.assign(was, { args, opening: openings });
      if (bare) await yieldTo(bare);
      log.push(['换参数', file]);
      if (was.page) await was.page.tell(args, openings);
      return show(was);
    }
    const tab = { session: of, file, args, opening: openings, page: null, hidden: true, used: 0 };
    tabs = bare ? tabs.map((one) => (one === bare ? tab : one)) : [...tabs, tab];
    chosen.set(of, tab);
    if (bare) await drop(bare, '让位');
    return show(tab);
  }
  async function yieldTo(bare) {
    tabs = tabs.filter((one) => one !== bare);
    await drop(bare, '让位');
  }
  /** 页面叫了 coda.open。带文件的开在它自己那个会话旁边，不带的开在眼前这个会话旁边。 */
  function fromPage(tab, target) {
    if (side.refuse) throw new Error(side.refuse);
    if (!target?.view) return undefined; // 地址：交给系统
    const done = inOrder(async () => {
      if (side.answer === 'first') await new Promise((next) => setTimeout(next, 100));
      const of = pageFile(target.args) ? tab.session : here;
      if (of !== here) await go(of);
      await open(target.args ?? null, of);
    });
    return side.answer === 'first' ? undefined : done;
  }
  async function go(to) {
    // `phone` 的换会话，那边的页都卸掉。
    for (const tab of tabs.filter((one) => one.session === here)) if (phone) await drop(tab, '卸'); else if (tab.page && !tab.hidden) await turn(tab, false);
    here = to;
    if (chosen.has(to)) await show(chosen.get(to));
  }

  const side = {
    refuse: null,
    answer: null,
    log,
    phone,
    device,
    /** 眼前这个会话的标签：文件的绝对路径，空标签是 null。 */
    get tabs() { return tabs.filter((tab) => tab.session === here).map((tab) => tab.file); },
    /** 现在露着的那一页。 */
    get page() { return chosen.get(here)?.page ?? null; },
    get session() { return here; },
    /** 开着页面的有哪几个标签（卸掉的不算）。 */
    get mounted() { return tabs.filter((tab) => tab.page).map((tab) => tab.file); },
    pageOf: (name, of = here) => tabs.find((tab) => tab.session === of && tab.file === rig.at(name))?.page ?? null,
    /** 从聊天、文件菜单里点一份。 */
    chat: (name, { line: at, session: of = here } = {}) => inOrder(() => open({ action: 'open-artifact', file: { name: name.split('/').at(-1), ...(at ? { line: at } : {}), path: isAbsolute(name) ? name : rig.at(name), writable: true } }, of)),
    /** 从「打开…」进来：空标签。 */
    blank: () => inOrder(() => open(null, here)),
    /** 点标签。 */
    pick: (name) => inOrder(() => show(tabs.find((tab) => tab.session === here && tab.file === (name === null ? null : rig.at(name))))),
    /** 关标签：接着露出同一个位置上的，`phone` 的露出最后打开的那份文件。 */
    close: (name) => inOrder(async () => {
      const mine = tabs.filter((tab) => tab.session === here);
      const at = mine.findIndex((tab) => tab.file === (name === null ? null : rig.at(name)));
      const [gone] = mine.splice(at, 1);
      tabs = tabs.filter((tab) => tab !== gone);
      const was = chosen.get(here) === gone;
      await drop(gone, '关');
      if (!was) return;
      chosen.delete(here);
      const next = phone ? mine.filter((tab) => tab.file).toSorted((a, b) => b.opening - a.opening)[0] : mine[Math.min(at, mine.length - 1)];
      if (next) await show(next);
    }),
    /** 换到另一个会话。 */
    go: (to) => inOrder(() => go(to)),
    /** 藏着的全卸。 */
    pressure: () => inOrder(async () => { for (const tab of tabs) if (tab !== chosen.get(here)) await drop(tab, '卸'); }),
    /** 眼前这一页自己没了：没有「看不见了」那一声，当场重来。 */
    crash: () => inOrder(async () => {
      const tab = chosen.get(here), { page } = tab;
      tab.page = null;
      await page.close();
      await show(tab);
    }),
    /** 整个重来。没有「看不见了」那一声；`then`：格子空了以后、页面载入以前做的事。 */
    restart: () => inOrder(async () => {
      for (const tab of tabs) {
        await tab.page?.close();
        Object.assign(tab, { page: null, hidden: true });
      }
      for (const key of [...rig.slots.keys()]) if (key.startsWith(`${device}|`)) rig.slots.delete(key);
      if (phone) [tabs, chosen, openings] = [[], new Map(), 0];
      else openings = Math.max(0, ...tabs.map((tab) => tab.opening));
      if (chosen.has(here)) await show(chosen.get(here));
    }),
    /** 该做的都做完了（页面自己叫的也算）。 */
    settled: async () => { for (let last; last !== line;) await (last = line); },
  };
  return side;
}
