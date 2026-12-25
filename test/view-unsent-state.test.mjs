// 随机核对「页面走了、下次打开补交」：真的模块、真的 db.mjs、真的白板同步文档。
// 判定只看状态：页面走的那一刻人看到的样子、模块每次写前后的样子、每一处最后是谁写的。
// 默认只跑几个种子；UNSENT_STATE_SEEDS=1-400 多跑。
import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual as same } from 'node:util';
import { boardFormat as format } from '../plugin/lib/formats/board.mjs';
import { decomposeBoard, desk, sleep, waitFor } from './support/replay-desk.mjs';
import { removeTempDirs } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { slot } from './support/kept.mjs';

const range = (fallback) => (process.env.UNSENT_STATE_SEEDS ?? fallback).split('-').map(Number);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const leaves = (value, at = '') => (isObject(value) && Object.keys(value).length ? Object.entries(value).flatMap(([name, one]) => leaves(one, `${at}.${name}`)) : [[at, JSON.stringify(value)]]);
const onBoard = (path) => path === 'board/meta' || path.startsWith('elements/');
/** 「文档#一处」→ 值；`文档#` 是「这个文档在」。 */
const flat = (docs) => new Map([...docs].filter(([path]) => onBoard(path)).flatMap(([path, data]) => (data == null ? [] : [[`${path}#`, 'here'], ...leaves(data).map(([at, one]) => [`${path}#${at}`, one])])));
/** 用模块自己的规整，把人看到的整块白板换成写进文件的样子。 */
function asFile(docs) {
  const all = new Map([...docs].filter(([path]) => onBoard(path)).map(([path, data]) => [path, structuredClone(data)]));
  for (const [path, data] of format.normalize(all, [...all.keys()])) data === null ? all.delete(path) : all.set(path, data);
  return all;
}
const pathOf = (leaf) => leaf.split('#')[0];
const COLORS = ['pink', 'green', 'blue', 'yellow', 'purple', 'orange'];

/** 一页：人随便改、网络随便坏，页面走了；之后模块可能重启、助手可能再改、补交可能又断几回。 */
async function onePage(seed) {
  const { int, pick } = random(seed * 7919 + 13);
  const trace = [];
  const d = await desk();
  const { net } = d;
  try {
    const last = new Map(); // 一处 → 最后写它的是谁
    const heard = new Set(); // 页面手里出现过的「一处=值」
    const agentTouched = new Set();
    const overwritten = [];
    let page = null;
    const listen = () => {
      if (page) for (const [spot, value] of flat(page.shown())) heard.add(`${spot}=${value}`);
    };
    net.wrote = (who, before, after) => {
      const [a, b] = [flat(before), flat(after)];
      for (const spot of new Set([...a.keys(), ...b.keys()])) {
        if (a.get(spot) === b.get(spot)) continue;
        // 补交改掉的这一处，上一次是助手写的、页面从没见过。
        if (who === 'recover' && last.get(spot) === 'agent' && a.has(spot) && spot !== 'board/meta#.order' && !heard.has(`${spot}=${a.get(spot)}`)) overwritten.push(`${spot}：助手写的 ${a.get(spot)} → ${b.get(spot)}`);
        last.set(spot, who);
        if (who === 'agent') agentTouched.add(pathOf(spot));
      }
    };
    page = await d.open();
    page.db.capability.onChange((event) => {
      for (const [path, data] of Object.entries(event.changes ?? {})) if (data) for (const [spot, one] of flat(new Map([[path, data]]))) heard.add(`${spot}=${one}`);
    });
    listen();

    let n = 0;
    const word = (stem) => `${stem}${(n += 1)}${int(4) === 0 ? ' ' : ''}`;
    const network = () => {
      const how = pick(['ok', 'ok', 'lost', 'deaf', 'deaf']);
      net.write = () => how;
      net.blind = how !== 'ok' && int(3) > 0;
      if (int(3) === 0) net.hush();
      else net.unhush();
      trace.push(`网络 ${how}${net.blind ? ' 取不到快照' : ''}${net.mute ? ' 事件压着' : ''}`);
    };
    const person = () => {
      const elements = page.elements();
      if (!elements.length) return;
      const one = pick(elements.filter((x) => /^e(3|4|6|8|10|11|12)$|^n/.test(x.id)).concat(elements.slice(0, 1)));
      const what = pick(['text', 'text', 'move', 'color', 'add', 'add', 'del', 'row', 'fill', 'fill', 'order', 'label', 'arrow', 'readd', 'unset']);
      const table = page.get('e10');
      if (what === 'text' && 'text' in one) page.edit(one.id, { text: word('人') });
      else if (what === 'move' && 'x' in one) page.edit(one.id, { x: 1000 + (n += 1) });
      else if (what === 'color' && one.color) page.edit(one.id, { color: pick(COLORS) });
      else if (what === 'add') page.add({ id: `n${(n += 1)}`, type: pick(['text', 'note']), x: n, y: 900, ...(int(2) ? { w: 200, h: 200 } : {}), text: word('新') });
      else if (what === 'readd') {
        const key = `n${1 + int(3)}`;
        if (page.get(key)) page.remove(key);
        else page.add({ id: key, type: 'note', x: (n += 1), y: 900, w: 200, h: 200, text: word('再') });
      } else if (what === 'del') {
        page.remove(one.id, ...elements.filter((x) => x.type === 'arrow' && (x.from === one.id || x.to === one.id)).map((x) => x.id));
      } else if (what === 'row' && table?.type === 'table' && Object.keys(table.rows).length > 1) {
        const { [pick(Object.keys(table.rows))]: _, ...rows } = table.rows;
        page.edit('e10', { rows });
      } else if (what === 'fill' && table?.type === 'table') {
        const [row, column, color] = [pick(Object.keys(table.rows)), pick(Object.keys(table.cols)), pick([...COLORS, null])];
        const fills = structuredClone(table.fills ?? {});
        if (color) (fills[row] ??= {})[column] = color;
        else if (fills[row]) {
          delete fills[row][column];
          if (!Object.keys(fills[row]).length) delete fills[row];
        }
        page.edit('e10', { fills: Object.keys(fills).length ? fills : undefined });
      } else if (what === 'order') page.toBack(one.id);
      else if (what === 'label' && page.get('e6')) page.edit('e6', { label: pick([word('标'), undefined, '  ']) });
      else if (what === 'arrow') {
        const boxes = elements.filter((x) => ['shape', 'note'].includes(x.type));
        if (boxes.length < 2) return;
        const from = pick(boxes);
        page.add({ id: `n${(n += 1)}`, type: 'arrow', from: from.id, to: pick(boxes.filter((x) => x !== from)).id, label: pick(['', ' ', '连 ']) });
      } else if (what === 'unset' && one.color && one.type !== 'text') page.edit(one.id, { text: '' });
      else return;
      trace.push(`人 ${what} ${one.id}`);
    };
    const agent = async (when = '') => {
      const now = await d.docs();
      const kept = d.client.entries().flatMap((entry) => entry.steps.map((step) => step.key)).filter((key) => key.startsWith('elements/') && now.has(key));
      const all = [...now.keys()].filter((key) => /elements\/(e3|e4|e6|e8|e10|n)/.test(key));
      const path = kept.length && int(2) ? pick(kept) : pick(all);
      if (!path) return;
      const doc = now.get(path);
      const what = pick(['text', 'text', 'move', 'color', 'del', 'fill', 'again', 'add']);
      const writes = what === 'text' && 'text' in doc ? [{ op: 'update', path, patch: { text: `助${(n += 1)}` } }]
        : what === 'text' && doc.type === 'arrow' ? [{ op: 'update', path, patch: { label: `助${(n += 1)}` } }]
          : what === 'move' && 'x' in doc ? [{ op: 'update', path, patch: { x: 5000 + (n += 1) } }]
            : what === 'color' && doc.color ? [{ op: 'update', path, patch: { color: pick(COLORS) } }]
              : what === 'fill' && doc.type === 'table' ? [{ op: 'update', path, patch: { fills: { [pick(Object.keys(doc.rows))]: { c1: pick(COLORS) } } } }]
                : what === 'del' ? [{ op: 'delete', path }]
                  : what === 'again' && doc.type !== 'arrow' ? [{ op: 'delete', path }, { op: 'set', path, data: { type: 'note', x: 7000 + (n += 1), y: 0, w: 200, h: 200, text: `助${n}` } }]
                    : what === 'add' ? [{ op: 'set', path: `elements/a${(n += 1)}`, data: { type: 'note', x: n, y: 2000, w: 200, h: 200, text: `助${n}` } }] : null;
      if (!writes) return;
      try {
        // 「删了又用同一个编号新建」是两次写。
        if (what === 'again') for (const write of writes) await d.agent([write]);
        else await d.agent(writes);
        trace.push(`${when}助手 ${what} ${path}`);
      } catch (error) {
        trace.push(`${when}助手 ${what} ${path} 被拒 ${error.code}`);
      }
    };

    for (let act = 4 + int(9); act > 0; act -= 1) {
      const which = int(12);
      if (which < 6) person();
      else if (which < 7) await agent();
      else if (which < 9) {
        void page.live.flush();
        trace.push('发');
        await sleep(int(25));
      } else if (which < 10) network();
      else await sleep(int(4) === 0 ? 300 : int(15));
      listen();
    }
    person();
    listen();
    // 走：有时给信号（先发再存），有时只剩平时存的那份。
    net.write = pick([() => 'lost', () => 'lost', () => 'deaf']);
    net.blind = true;
    if (int(3) > 0) page.leave();
    else {
      await sleep(70);
      page.unsent.leave();
    }
    listen();
    const seen = page.shown(); // 人最后看到的
    const parked = page.live.getSnapshot().parked.map((one) => one.path);
    page.die();
    await sleep(60);
    await waitFor(() => net.busy === 0, '写都有了下场');
    await sleep(5);
    trace.push(`关。留底 ${JSON.stringify(d.client.entries().map((entry) => entry.steps.map((step) => [step.key, step.after, step.write.op, step.write.patch])))}`.slice(0, 1500));

    Object.assign(net, { blind: false, write: () => 'ok' });
    net.unhush();
    if (int(2)) {
      await d.restart();
      trace.push('模块重启');
    }
    for (let i = int(3); i > 0; i -= 1) await agent('走后 ');
    const keptKeys = new Set(d.client.entries().flatMap((entry) => entry.steps.map((step) => step.key)));
    const stuck = new Set();
    if (d.client.entries().length) {
      let told = null;
      for (let round = int(3); round >= 0 && !told; round -= 1) {
        net.recover = round === 0 ? () => 'ok' : (step) => {
          const how = int(step === 'ask' ? 25 : 2) === 0 ? pick(['lost', 'deaf']) : 'ok';
          if (how !== 'ok') trace.push(`补交 ${step} ${how}`);
          return how;
        };
        const next = await d.open(round ? { recoverRetryMs: int(2) ? [] : [1] } : { attemptMs: 3000 });
        const since = performance.now();
        if (round && int(4) === 0) await sleep(int(10));
        else await waitFor(() => next.told.length || (round && performance.now() - since > 150), '补交');
        told = next.told[0] ?? null;
        next.die();
        await sleep(3);
        await waitFor(() => net.busy === 0, '写都有了下场');
        if (!told) {
          trace.push('没补完就关');
          if (int(3) === 0) await agent('两次之间 ');
          if (int(3) === 0) {
            await d.restart();
            trace.push('模块重启');
          }
        }
      }
      for (const step of told.stuck?.steps ?? []) stuck.add(step.key);
      trace.push(`补交 ${told.restored}，对不上 ${[...stuck]}`);
    }

    // ---- 核对
    const found = [];
    const report = (kind, what) => found.push({ kind, text: `种子 ${seed} [${kind}] ${what}\n  ${trace.join('\n  ')}` });
    // 删方框连着删掉的箭头、整个元素的删除：不算盖掉。
    if (overwritten.length && !overwritten.every((one) => stuck.has(pathOf(one)) || one.includes('→ undefined'))) report('盖掉助手', overwritten.join('；'));
    const want = flat(asFile(seen));
    const now = flat(await d.docs());
    const wrong = [];
    for (const spot of new Set([...want.keys(), ...now.keys()])) {
      if (spot.endsWith('.order') || want.get(spot) === now.get(spot)) continue;
      const path = pathOf(spot);
      if (stuck.has(path) || parked.includes(path)) continue;
      if (last.get(spot) === 'agent' || last.get(`${path}#`) === 'agent') continue;
      // 箭头连着的方框被助手删了。
      const arrow = seen.get(path);
      if (arrow?.type === 'arrow' && [arrow.from, arrow.to].some((key) => agentTouched.has(`elements/${key}`))) continue;
      if (/"助/.test(now.get(spot) ?? '')) continue;
      wrong.push(`${spot}（留底里${keptKeys.has(path) ? '有' : '没有'}）：人看到 ${want.get(spot)}，文件里 ${now.get(spot)}`);
    }
    if (wrong.length) report('悄悄丢了', wrong.slice(0, 6).join('；'));
    const order = (docs) => docs.get('board/meta')?.order ?? [];
    if (!wrong.length && !stuck.size && !agentTouched.size && !same(order(asFile(seen)), order(await d.docs()))) report('层级丢了', `人看到 ${order(asFile(seen))}，文件里 ${order(await d.docs())}`);
    // 说对不上，那一处得是助手动过的。
    for (const path of stuck) {
      // 先后那一处：助手什么都没动过才算误报（动过别的元素就会误报的，是第 9 节写着的那一种）。
      if (path === 'board/meta' ? agentTouched.size > 0 : agentTouched.has(path)) continue;
      if ([seen.get(path)?.from, seen.get(path)?.to].some((key) => agentTouched.has(`elements/${key}`))) continue;
      report(path === 'board/meta' ? '层级误报' : '误报', path);
    }
    return { found, stuck: stuck.size };
  } finally {
    await d.close();
    await removeTempDirs();
  }
}

/** 两页各留一份、改同一处：没人关过的话后写的赢；补交不能反过来盖掉对方后写进去的。 */
async function twoPages(seed) {
  const { int, pick } = random(seed * 104729 + 7);
  const trace = [];
  const d = await desk();
  try {
    const slots = [slot(), slot()];
    const pages = [await d.open({ on: slots[0] }), await d.open({ on: slots[1] })];
    d.net.hush();
    d.net.blind = true;
    const start = await d.docs();
    const mine = [new Map(), new Map()]; // 各自最后写的
    const landed = new Map(); // 「元素.字段」→ 最后真写进文件的 { who, value }
    const overwritten = [];
    let current = -1;
    d.net.wrote = (who, before, after) => {
      for (const key of ['e3', 'e4', 'e8']) {
        for (const field of ['text', 'x', 'color']) {
          const [a, b] = [before.get(`elements/${key}`)?.[field], after.get(`elements/${key}`)?.[field]];
          if (a === b) continue;
          const spot = `${key}.${field}`;
          const was = landed.get(spot);
          if (who === 'recover' && was && was.who !== current && was.value === a) overwritten.push(`${spot} ${was.who} 写的 ${a} 被 ${current} 换成 ${b}`);
          landed.set(spot, { who: current, value: b });
        }
      }
    };
    let n = 0;
    for (let act = 3 + int(5); act > 0; act -= 1) {
      const who = int(2);
      const page = pages[who];
      const [key, field] = [pick(['e3', 'e4', 'e8']), pick(['text', 'x', 'color'])];
      n += 1;
      const value = field === 'text' ? `人${who}-${n}` : field === 'x' ? 1000 + n : pick(['pink', 'green', 'blue', 'yellow'].filter((color) => color !== page.get(key).color && color !== start.get(`elements/${key}`).color));
      page.edit(key, { [field]: value });
      mine[who].set(`${key}.${field}`, value);
      trace.push(`${who} ${key}.${field}=${value}`);
      if (int(3) === 0) {
        current = who;
        const how = pick(['lost', 'deaf']);
        d.net.write = () => how;
        void page.live.flush();
        await sleep(15);
        trace.push(`${who} 发 ${how}`);
      }
    }
    d.net.write = () => 'lost';
    for (const who of [0, 1]) {
      current = who;
      pages[who].leave();
      pages[who].die();
    }
    await sleep(80);
    await waitFor(() => !d.net.busy, '写都有了下场');
    d.net.blind = false;
    d.net.unhush();
    d.net.write = () => 'ok';
    if (int(2)) await d.restart();
    const stuck = [new Set(), new Set()];
    for (const who of int(2) ? [0, 1] : [1, 0]) {
      if (!slots[who].entries().length) continue;
      current = who;
      const page = await d.open({ on: slots[who], attemptMs: 3000 });
      await d.recovered(page);
      for (const step of page.told[0].stuck?.steps ?? []) stuck[who].add(step.key.slice('elements/'.length));
      page.die();
    }
    const now = await d.docs();
    const found = [];
    const report = (kind, what) => found.push({ kind, text: `种子 ${seed} [${kind}] ${what}\n  ${trace.join('\n  ')}` });
    const lost = [];
    for (const who of [0, 1]) {
      for (const [spot, value] of mine[who]) {
        const [key, field] = spot.split('.');
        const got = now.get(`elements/${key}`)[field];
        if (got !== value && !stuck[who].has(key) && landed.get(spot)?.who !== 1 - who) lost.push(`${who} ${spot}=${value}，文件里 ${got}`);
      }
      for (const key of stuck[who]) if (![...mine[1 - who].keys()].some((spot) => spot.startsWith(`${key}.`))) report('误报', `${who} ${key}`);
    }
    if (overwritten.length) report('盖掉对方', overwritten.join('；'));
    if (lost.length) report('悄悄丢了', lost.join('；'));
    return { found, stuck: stuck[0].size + stuck[1].size };
  } finally {
    await d.close();
    await removeTempDirs();
  }
}

for (const [name, run, fallback] of [['一页', onePage, '1-12'], ['两页各留一份', twoPages, '1-12']]) {
  const [from, to] = range(fallback);
  test(`随机（${name}）：补交不盖掉页面没见过的、不悄悄丢、不乱说对不上`, { timeout: Math.max(60_000, (to - from + 1) * 3000) }, async (t) => {
    const found = [];
    let stuck = 0;
    for (let seed = from; seed <= to; seed += 1) {
      const result = await run(seed);
      found.push(...result.found);
      stuck += result.stuck;
    }
    t.diagnostic(`${to - from + 1} 个种子，说对不上 ${stuck} 处`);
    assert.equal(found.length, 0, `${found.length} 处：${[...new Set(found.map((one) => one.kind))]}\n${found.slice(0, 3).map((one) => one.text).join('\n')}`);
  });
}
