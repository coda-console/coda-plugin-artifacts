// 一条批注说着几处的随机场地：同样几处，合成一条、又各开成单独的一条，走同一串改动。每一步，第 n 处都要和单开的那条一字不差。
// 认位置对不对不在这里判（各格式自己的随机测试管），这里只管「几处」没有漏跟、没有多跟、没有串位。
// 旧版来回：把账上 places、placedAt 两个键换个名字再起现在的代码。它不认识这两个键，只挪头一处、照样把 followed 往前推，别的原样带着，
// 和已发布的版本一样；换回来以前把名字换回去。
import assert from 'node:assert/strict';
import fs, { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { fileIdOf } from '../../plugin/lib/files.mjs';
import { anchorOf } from '../../plugin/lib/html/anchor.mjs';
import { pageOf } from '../../plugin/lib/html/page.mjs';
import { createLost } from '../../plugin/lib/lost.mjs';
import { createNotices } from '../../plugin/lib/notice.mjs';
import { makeAnchor, saying } from '../../plugin/lib/text/anchor.mjs';
import { createTextTools } from '../../plugin/lib/text-tools.mjs';
import { mockCoda, tempDir, workspaceOf } from './mock-coda.mjs';
import { random } from './random.mjs';

// 写不成的批注账：几轮同时跑，各记各的路径。
const broken = new Set();
const { rename } = fs;
fs.rename = (from, to) => (broken.has(to) ? Promise.reject(Object.assign(new Error('模拟：批注账写不成'), { code: 'EACCES' })) : rename(from, to));
syncBuiltinESMExports();

// 一模一样的话故意多：只凭前后的字分不出是哪一句。
const WORLDS = {
  md: {
    name: 'notes.md',
    blocks: ['- 验收：待定', '- 验收：待定', '- 负责人：待定', '营地、晚餐和篝火。', '午餐和一段步道。', '## 安排', '帐篷、手工和星星。'],
    render: (blocks) => `# 清单\n\n${blocks.map((one) => `${one}\n`).join('')}完。\n`,
    place(text, r) {
      const starts = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)].slice(0, -1);
      const start = r.pick(starts);
      const line = text.indexOf('\n', start);
      const [from, to] = r.int(3) === 0 ? [start, r.int(3) === 0 ? text.length - 1 : line] : [start + r.int(3), Math.min(line, start + 4 + r.int(6))];
      return from < to ? { text: saying(makeAnchor(text, from, to), text.slice(from, to)) } : null;
    },
  },
  html: {
    name: 'index.html',
    blocks: ['<div class="card"><h3>待定</h3><p>营地和晚餐</p></div>', '<div class="card"><h3>待定</h3><p>营地和晚餐</p></div>', '<div class="card"><h3>带上孩子</h3><p>帐篷、手工和星星</p></div>', '<img src="camp.png" alt="">', '<p>营地和晚餐</p>', '<div id="list"></div>'],
    render: (blocks) => `<!doctype html>\n<html><head><title>露营</title></head>\n<body>\n<h1>周末去露营</h1>\n${blocks.map((one) => `${one}\n`).join('')}<footer>松果营地</footer>\n</body></html>\n`,
    place(text, r) {
      const { byTag } = pageOf(text);
      const tag = r.pick(['div', 'div', 'h3', 'p', 'p', 'img', 'body']);
      const all = byTag.get(tag) ?? [];
      if (all.length === 0) return null;
      const one = r.pick(all);
      const view = { wide: 1200, of: [900, 400], at: [0.8, 0.2] };
      if (tag === 'body') return anchorOf(text, one.n, { view: { ...view, empty: true, beside: { tag: 'h3', words: '待定' } } });
      const how = tag === 'p' && r.int(2) === 0 ? { from: one.tagEnd, to: one.tagEnd + 2 } : tag === 'div' && r.int(4) === 0 ? { seen: { words: '还剩 3 个名额', trail: [['p', 0, 1]] } } : r.int(3) === 0 ? { view } : {};
      return anchorOf(text, one.n, how);
    },
  },
};
const WEIGHTS = { add: 9, drop: 7, back: 6, edit: 8, move: 5, undo: 3, say: 4, drag: 3, close: 2, reply: 2, fail: 5, crash: 4, reopen: 3, old: 7, carry: 2, found: 1, hand: 9, done: 2 };
const KINDS = Object.entries(WEIGHTS).flatMap(([kind, n]) => Array(n).fill(kind));
const OLD = { places: '旧版不认识的 places', placedAt: '旧版不认识的 placedAt' };

/** 跑一轮：`seed` 定全部经过。回答这一轮各样事有几次；对不上的抛出，带着经过。 */
export async function manyRound(kind, seed, { steps = 30 } = {}) {
  const { name, blocks: START, render, place } = WORLDS[kind];
  const r = random(seed);
  const [root, state] = [await tempDir('many-ws-'), await tempDir('many-state-')];
  const main = join(root, 'main');
  await mkdir(join(main, '.git/worktrees'), { recursive: true });
  const threads = { now: workspaceOf(main) };
  const counts = { 几处: 0, 比过: 0, 没了: 0, 旧版来回: 0, 旧版里改过: 0, 账没写成: 0, 没写完就停: 0, 接来: 0, 找回: 0, 助手写: 0, 外面改: 0, 照旧字写的: 0, 挪了后面的: 0, 交出: 0, 旧版里交出: 0, 提示比过: 0, 交出后从空白拖走的: 0, 改到后面的: 0, 只改到后面的: 0 };
  const trail = [];
  let session;
  let id;
  let book;
  let buffer;
  let comments;
  let texts;
  let lost;
  let notices;
  let old = false; // 现在跑的是旧版
  let changedInOld = false;
  let blocks = [...START];
  let bin = [];
  let past = [];
  let groups = []; // { many, singles: [编号], n（几处）, closed, handed（交出过）, head（最近一轮是旧版记的，只记着头一处） }
  let rev = 0; // 这个进程里页面见过的
  let opened = ''; // 这个进程起来时盘上的账
  let tag = 0;

  const boot = async () => {
    const { host } = mockCoda({ state, threads });
    buffer = createBuffer({ host, state, writeDelayMs: 60_000, watchDelayMs: 60_000, idleMs: 60_000, quietMs: 1, quietLimitMs: 40 });
    comments = createComments({ host, state, buffer });
    texts = createTextTools({ host, buffer, comments });
    notices = createNotices({ state, buffer, comments, toolName: () => 'compare' });
    lost = createLost({ host, state, buffer, now: () => Date.now(), git: async () => ({ out: '\n' }) });
  };
  const disk = () => readFile(book, 'utf8').catch(() => '');
  const open = async () => {
    ({ id } = await buffer.open({ session, path: name }));
    book = join(state, 'files', id, 'comments.json');
    opened = await disk();
    rev = 0;
  };
  const file = () => join(threads[session].path, name);
  /** 停下再起。`crash`：最后几次账没写成就停了。`swap`：两次之间做的事。 */
  const again = async (crash, swap = async () => {}) => {
    await comments.list(id);
    await buffer.flush(id);
    if (crash) broken.add(book);
    await buffer.close();
    broken.delete(book);
    await swap();
    await boot();
  };
  const rekey = async (from, to) => {
    const text = await disk();
    if (text === '') return;
    const ledger = JSON.parse(text);
    ledger.threads = ledger.threads.map((one) => Object.fromEntries(Object.entries(one).map(([key, value]) => {
      const at = Object.keys(from).find((which) => from[which] === key);
      return [at ? to[at] : key, value];
    })));
    await writeFile(book, JSON.stringify(ledger));
  };
  const NEW = { places: 'places', placedAt: 'placedAt' };
  const toNew = async (crash) => {
    if (!old) return;
    await again(crash, () => rekey(OLD, NEW));
    old = false;
    await open();
    counts.旧版来回 += 1;
    if (changedInOld) counts.旧版里改过 += 1;
    changedInOld = false;
  };
  const appear = async () => {
    const at = `t${tag += 1}`;
    const [dir, entry] = [join(root, at), join(main, '.git/worktrees', at)];
    await mkdir(entry, { recursive: true });
    await writeFile(join(entry, 'commondir'), '../..\n');
    await mkdir(dir);
    await writeFile(join(dir, '.git'), `gitdir: ${entry}\n`);
    threads[at] = workspaceOf(dir);
    return at;
  };
  /** 现在这个检出收走。 */
  const archive = async () => {
    await rm(threads[session].path, { recursive: true });
    await rm(join(main, '.git/worktrees', session), { recursive: true });
  };

  /** 内容换成 `next`：人写、助手写、外面直接改文件，三种随手来一种。 */
  async function put(next) {
    const text = render(next);
    if (text === render(blocks)) return undefined;
    past.push(blocks);
    blocks = next;
    if (old) changedInOld = true;
    const how = r.int(5);
    if (how < 2) return buffer.write(id, [{ op: 'set', path: 'text/body', data: { text } }], { actor: 'person', session });
    if (how < 4) {
      counts.助手写 += 1;
      const { hash, version } = await texts.read({ file: name }, session);
      const answer = await texts.write({ file: name, content: text, hash }, session);
      assert.ok(answer.version >= version, JSON.stringify(answer).slice(0, 300));
      return undefined;
    }
    counts.外面改 += 1;
    await buffer.flush(id);
    await writeFile(file(), text);
    return buffer.snapshot(id, { checkDisk: true });
  }
  /** 照现在的字挑一处；`from` 是页面手里还是旧的那份字。 */
  const spot = (text) => {
    for (;;) {
      const one = place(text, r);
      if (one) return one;
    }
  };

  const acts = {
    add: () => put(blocks.toSpliced(r.int(blocks.length + 1), 0, ...Array.from({ length: 1 + r.int(2) }, () => r.pick(START)))),
    async drop() {
      if (blocks.length < 3) return;
      const at = r.int(blocks.length);
      bin.push({ at, block: blocks[at] });
      await put(blocks.toSpliced(at, 1));
    },
    /** 删掉的原样放回来。 */
    async back() {
      const one = bin.pop();
      if (one) await put(blocks.toSpliced(Math.min(one.at, blocks.length), 0, one.block));
    },
    async edit() {
      const at = r.int(blocks.length);
      const was = blocks[at];
      const next = r.pick([() => was.replace('待定', '已定'), () => was.replace('晚餐', `第 ${tag += 1} 顿饭`), () => was.replace('和', '，还有'), () => was.replace('card', 'card wide'), () => `${was}<!-- ${tag += 1} -->`])();
      if (next !== was) await put(blocks.with(at, next));
    },
    async move() {
      const [from, size] = [r.int(blocks.length), 1 + r.int(3)];
      const rest = blocks.toSpliced(from, size);
      await put(rest.toSpliced(r.int(rest.length + 1), 0, ...blocks.slice(from, from + size)));
    },
    async undo() {
      if (past.length > 1) await put(past.at(-1 - r.int(Math.min(3, past.length - 1))));
    },
    /** 开一组：几处合成一条，又各开一条。 */
    async say() {
      if (old || groups.length >= 3) return;
      const stale = r.int(4) === 0 && past.length > 0; // 页面手里的字慢了几版
      const text = render(stale ? past.at(-1 - r.int(Math.min(3, past.length))) : blocks);
      if (stale) counts.照旧字写的 += 1;
      const list = Array.from({ length: r.pick([2, 2, 3, 3, 5, 12]) }, () => spot(text));
      if (r.int(5) === 0 && kind === 'html') list[0] = { whole: true, view: { empty: true, at: [0.5, 0.5], of: [800, 600], wide: 800 } }; // 网页空白处的一个点，不跟着内容挪
      const [location, ...places] = list;
      const { id: many } = await comments.create(id, { anchor: '', label: '几处', location, places, text: '一起改' });
      const singles = [];
      for (const one of list) singles.push((await comments.create(id, { anchor: '', label: '一处', location: one, text: '改' })).id);
      groups.push({ many, singles, n: list.length });
      counts.几处 += list.length;
    },
    /** 人把其中一处拖到了别处。 */
    async drag() {
      if (old || groups.length === 0) return;
      const group = r.pick(groups);
      const { many, singles, n } = group;
      const nth = r.int(n);
      const to = spot(render(blocks));
      await comments.move(id, many, '', to, undefined, undefined, nth);
      await comments.move(id, singles[nth], '', to);
      if (group.still?.includes(nth)) group.loose.add(nth);
      if (nth > 0) counts.挪了后面的 += 1;
    },
    async close() {
      if (groups.length === 0) return;
      const group = r.pick(groups);
      const { many, singles } = group;
      const done = r.int(2) === 0;
      group.closed = done;
      for (const one of [many, ...singles]) await comments.setResolved(id, one, done);
    },
    async reply() {
      if (groups.length > 0) await comments.reply(id, r.pick(groups).many, `再说一句 ${tag += 1}`);
    },
    /** 合成的那条、单开的那几条，在同一版上各自交出。 */
    async hand() {
      const group = r.pick(groups.filter((one) => !one.closed).concat(null));
      if (!group) return;
      const rounds = async () => (await comments.items(id)).items.filter((one) => one.thread === group.many).length;
      const before = await rounds();
      for (const one of [group.many, ...group.singles]) await comments.send(id, one, { session });
      if (await rounds() > before) {
        group.head = old;
        // 指着空白的不会挪，单开的那条这一轮不记位置；之后人把它拖到几个字上，单开的照拖过去的算，合成的照交出时的算，两边本来就不同。
        const { location, places = [] } = await comments.thread(id, group.many); // 旧版不给后几处
        group.still = [location, ...places].flatMap((one, n) => (one.whole ? [n] : []));
        group.loose = new Set();
      }
      group.handed = true;
      counts[old ? '旧版里交出' : '交出'] += 1;
    },
    /** 助手报做完了：下次交出是新的一轮。 */
    async done() {
      const group = groups.find((one) => one.handed && !one.closed);
      if (!group) return;
      for (const one of [group.many, ...group.singles]) if (await comments.anchorOf(id, one)) await comments.agentReport(id, one, null, `好了 ${tag += 1}`, 'done', { session });
    },
    /** 往后几步账写不成，直到下一次说「写得成了」或停掉。 */
    async fail() {
      if (broken.has(book)) broken.delete(book);
      else {
        broken.add(book);
        counts.账没写成 += 1;
      }
    },
    async crash() {
      await again(true);
      await open();
      counts.没写完就停 += 1;
    },
    async reopen() {
      await again(false);
      await open();
    },
    async old() {
      if (old) return toNew(r.int(2) === 0);
      await again(r.int(3) === 0, () => rekey(NEW, OLD));
      old = true;
      return open();
    },
    /** 归档了，在另一个检出里接着用。 */
    async carry() {
      if (groups.length === 0) return;
      const text = render(blocks);
      await again(r.int(2) === 0);
      await archive();
      session = await appear();
      await writeFile(file(), text);
      await open();
      counts.接来 += 1;
    },
    /** 归档了，从「找回」放到另一个检出里。 */
    async found() {
      if (groups.length === 0) return;
      const was = id;
      await again(false);
      await archive();
      session = await appear();
      const { path } = await lost.putBack({ session, id: was, rename: false });
      assert.equal(path, name);
      await lost.settled();
      await open();
      counts.找回 += 1;
    },
  };

  async function check() {
    const list = await comments.list(id);
    assert.ok(list.rev >= rev, `rev 退回去了：见过 ${rev}，现在 ${list.rev}`);
    rev = list.rev;
    const byId = new Map(list.threads.map((one) => [one.id, one]));
    assert.equal(byId.size, groups.reduce((sum, { n }) => sum + n + 1, 0), '批注少了');
    if (old) return;
    for (const { many, singles, n } of groups) {
      const one = byId.get(many);
      assert.equal('placedAt' in one, false, 'placedAt 露给页面了');
      const all = [one.location, ...one.places];
      assert.equal(all.length, n, '几处的个数变了');
      for (const [nth, location] of all.entries()) {
        assert.deepEqual(location, byId.get(singles[nth]).location, `第 ${nth} 处和单开的那条不一样`);
        if (location.element ? location.element.gone : location.text?.lost) counts.没了 += 1;
        counts.比过 += 1;
      }
    }
    // 读这一条时的提示：第几处被别人改过，和单开的那几条各自的提示一一对得上。
    for (const { many, singles, handed, head, loose } of groups) {
      if (!handed) continue;
      for (const reader of [session, '别的会话']) {
        const told = async (item) => (await notices.anchorNotice(id, { session: reader, item })).anchorNotice;
        const [all, ...each] = await Promise.all([many, ...singles].map(told));
        const last = (one) => one && [one.changed[0].version, one.changed[0].actor, one.changed[0].session];
        if (head) assert.deepEqual([last(all), all?.places], [last(each[0]), undefined], '旧版记的那一轮只看头一处');
        else {
          const same = ([n]) => !loose.has(n - 1);
          const should = each.flatMap((one, n) => (one ? [[n + 1, ...last(one)]] : [])).filter(same);
          assert.deepEqual((all?.places ?? []).map((one) => [one.place, one.version, one.actor, one.session]).filter(same), should, '提示里说的第几处不对');
          for (const n of loose) if (all) assert.equal(all.places.find((one) => one.place === n + 1)?.rough, true, '交出时指的是空白，文件改过就该说说不准');
          if (loose.size > 0) counts.交出后从空白拖走的 += 1;
          if (should.some(([n]) => n > 1)) counts.改到后面的 += 1;
          if (should.length > 0 && should[0][0] > 1) counts.只改到后面的 += 1;
        }
        counts.提示比过 += 1;
      }
    }
    const now = await disk();
    if (now === opened) return; // 这个进程还没写过
    const ledger = JSON.parse(now);
    for (const one of ledger.threads) if (one.places) assert.equal(one.placedAt, ledger.followed, '盘上几处照的不是账照着的那一版');
  }

  try {
    session = await appear();
    await writeFile(file(), render(blocks));
    await boot();
    await open();
    await acts.say();
    for (let n = 0; n < steps; n += 1) {
      const step = r.pick(KINDS);
      trail.push(step);
      const known = groups.length;
      await acts[step]().catch((error) => {
        // 账写不成的时候，人说的话本来就记不下；没记成的一组不算。
        if (error.code !== 'EACCES' && !/：没有权限$/.test(error.message)) throw error;
        assert.equal(groups.length, known);
        trail.push('（没写成）');
      });
      if (trail.at(-1) === '（没写成）') { // 记下一半的，两边不再一样：从头来一组
        broken.delete(book);
        for (const { id: thread } of (await comments.list(id)).threads) await comments.remove(id, thread);
        groups = [];
        if (!old) await acts.say();
      }
      await check();
    }
    broken.delete(book);
    await toNew(false);
    await check();
    return counts;
  } catch (error) {
    throw new Error(`${kind} 种子 ${seed}，第 ${trail.length} 步：${error.message}\n经过：${trail.join(' ')}`, { cause: error });
  } finally {
    broken.delete(book);
    await buffer.close().catch(() => {});
  }
}
