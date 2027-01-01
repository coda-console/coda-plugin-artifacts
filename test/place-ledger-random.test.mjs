// 五种格式都经真的工具走：批注留下以后随机地改、删、恢复、关了再开、换旧版，每一步都核——
// 两条路一个答案：拿「当初」那一行地址（firstAt）再指一次，走到的和账上跟着的是同一处；`t-…:第几处` 也是它。`first` 自始至终一字不变，人自己拖过才换。
// 先后不变：第 n 项始终是第 n 处，没了的占着位。看是看：threads、point 前后，文件、版本记录、账、读过的依据一个字节不变。
// 没查到不说没有：记录缺了一版的在后半份，那里写着规矩。
// 种子区间可以用环境变量换：PLACE_FROM、PLACE_ROUNDS。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { anchorOf } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { placeHistory } from '../plugin/lib/place-history.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { makeAnchor, saying } from '../plugin/lib/text/anchor.mjs';
import { spanAt } from '../plugin/lib/text/spans.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { mockCoda, setup, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const FROM = Number(process.env.PLACE_FROM ?? 1);
const ROUNDS = Number(process.env.PLACE_ROUNDS ?? 6);
const seeds = Array.from({ length: ROUNDS }, (_, n) => FROM + n);
const TEXT = 'text/body';

/** 第 `nth` 个 `wanted`（从 1 数）的锚，像人选中的那样。 */
const words = (text, wanted, nth = 1) => {
  let at = -1;
  for (let n = 0; n < nth; n += 1) at = text.indexOf(wanted, at + 1);
  assert.ok(at >= 0, wanted);
  return saying(makeAnchor(text, at, at + wanted.length), wanted);
};
const set = (path, data) => ({ op: 'set', path, data });
/** 整份文字换一回：写的人说得出换了哪几处的，有时说。 */
const retext = (r, documents, text) => [{ ...set(TEXT, { text }), ...(r.int(2) ? { s: [spanAt(documents.get(TEXT).text, text)] } : {}) }];
const LONG = '垫'.repeat(1500); // 四千多字节：版本记录里只放引用

// ---- 五种文件：开头什么样、说着哪几处（有几处一起的）、改一步 ----

const note = (x, text) => ({ type: 'note', x, y: 0, w: 260, h: 220, color: 'yellow', text });
const ROWS = ['一：同意，周三前', '二：同意，周四前', '三：再议'];
const table = (cell) => ({ type: 'table', x: 0, y: 400, head: true, cols: { c1: { at: 1, w: 90 }, c2: { at: 2, w: 90 } }, rows: { r1: { at: 1, c1: '月', c2: '入' }, r2: { at: 2, c1: '三月', c2: cell } } });
const drawing = (sky, land) => ({ type: 'image', x: 0, y: 900, w: 200, h: 100, src: `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><g id="天空"><rect width="${sky}" height="9"/></g><g id="地"><rect width="${land}" height="9"/></g></svg>`).toString('base64')}` });
const STARTS = {
  own: note(0, ROWS.join('\n')), tab: table('十二'), pic: drawing(9, 9), a: note(300, '甲'), b: note(600, '乙'), c: note(900, '乙'),
};
const CARDS = [['两天一夜', '营地'], ['只待一天', '午餐'], ['只待一天', '午餐'], ['带上孩子', '帐篷']];
const cardsOf = (text) => [...text.matchAll(/<h3>(.*?)<\/h3><p>(.*?)<\/p>/g)].map(([, title, body]) => [title, body]);
const pageWith = (cards) => `<!doctype html>\n<h1>周末去露营</h1>\n${cards.map(([title, body]) => `<div class="card"><h3>${title}</h3><p>${body}</p></div>\n`).join('')}<footer>${LONG}</footer>\n`;
/** 几行里随便动一行：加一行一样的、去掉一行、改几个字。 */
function shuffled(r, rows, same, changed, least = 2) {
  const next = [...rows];
  const k = r.int(next.length);
  if (r.int(3) === 0) next.splice(k, 0, same);
  else if (r.int(2) && next.length > least) next.splice(k, 1);
  else next[k] = changed(next[k]);
  return next;
}
const WORLDS = {
  白板: {
    name: '图.board.json', start: JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '图', items: Object.entries(STARTS).map(([id, data]) => ({ id, ...data })) }),
    spots: () => [
      { ids: ['own'], part: 'text', text: words(ROWS.join('\n'), '同意', 2) }, { ids: ['tab'], part: 'rows/r2/c2' }, { ids: ['pic'], part: 'layers/天空' },
      { ids: ['c', 'a', 'own', 'b'], x: 0, y: 0 }, { ids: ['b'] }, { x: 700, y: 20 }, { x: 0, y: 0, w: 900, h: 300, ids: [] }, {},
    ],
    drag: { ids: ['a'] }, onto: 'elements/a',
    step(r, documents, n) {
      const id = r.pick(Object.keys(STARTS));
      const path = `elements/${id}`, now = documents.get(path);
      if (!now) return [set(path, STARTS[id])];
      if (r.int(4) === 0) return [{ op: 'delete', path }];
      if (id === 'own') return [set(path, { ...now, text: [...shuffled(r, now.text.split('\n'), '加的：同意', (row) => row + r.pick(['，好', '？', '，同意'])), ...(r.int(4) ? [] : [LONG])].join('\n') })];
      if (id === 'tab') return [set(path, table(r.pick(['十三', '十四', '十二'])))];
      if (id === 'pic') return [set(path, drawing(r.int(3), r.int(3)))];
      return [set(path, { ...now, x: r.int(900), text: r.pick(['甲', '乙', `改 ${n}`]) })];
    },
  },
  文档: {
    name: '清单.md', start: `# 清单\n\n- 验收：待定\n- 负责人：待定\n- 场地：待定\n- 日子：待定\n${LONG}\n`,
    spots: (documents) => {
      const { text } = documents.get(TEXT);
      return [{ text: words(text, '待定', 2) }, [1, 3, 4].map((nth) => ({ text: words(text, '待定', nth) })), [{ text: words(text, '负责人') }, { text: words(text, '场地') }], { whole: true }];
    },
    drag: null,
    step(r, documents, n) {
      const rows = documents.get(TEXT).text.split('\n');
      return retext(r, documents, [...rows.slice(0, 2), ...shuffled(r, rows.slice(2, -2), `- 第 ${n} 件：待定`, (row) => row + r.pick(['，好', '？', '，待定'])), ...rows.slice(-2)].join('\n'));
    },
  },
  网页: {
    name: '首页.html', start: pageWith(CARDS),
    spots: (documents) => {
      const { text } = documents.get(TEXT), at = (tag, nth) => anchorOf(text, pageOf(text).byTag.get(tag)[nth].n);
      return [at('h3', 1), at('div', 2), [at('p', 0), at('p', 3)], formatOf('首页.html').readPlace([{ short: '帐篷' }], documents).location, { whole: true }];
    },
    drag: null,
    step: (r, documents) => retext(r, documents, pageWith(shuffled(r, cardsOf(documents.get(TEXT).text), ['只待一天', '午餐'], ([title, body]) => [title, `${body}，${r.pick(['好', '？', '改过'])}`]))),
  },
  参数文件: {
    name: '手感.tune', start: '{ "速度": 1, "跳 高/低": 2, "a.b": 3 }\n',
    spots: () => [{ keys: ['跳 高/低'] }, { keys: ['a.b', '速度'] }, {}],
    drag: { keys: ['速度'] }, onto: 'keys/速度',
    step(r, documents, n) {
      const path = r.pick(['keys/速度', 'keys/跳 高\/低', 'keys/a.b']);
      return [documents.has(path) && r.int(3) === 0 ? { op: 'delete', path } : set(path, { value: 10 + n })];
    },
  },
  图片: {
    name: '海边.png', start: pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Uint8Array.from({ length: 60 * 40 * 4 }, (_, i) => (i * 37) % 251) }, random(1)),
    spots: (documents) => {
      const src = documents.get('canvas').src.slice(0, 16), point = (layer, p) => ({ layer, p, at: p, src });
      const area = (points) => ({ ...point('photo', points[1]), area: { type: 'polygon', points } });
      return [point('one', [3, 2]), { layer: 'two', src }, point('photo', [7, 8]), area([[4, 5], [24, 5], [24, 15], [4, 15]]), area([[4, 5], [24, 5], [14, 15]]), {}];
    },
    drag: null,
    before: [['one', '甲', '5'], ['two', '乙', '7']].map(([id, name, ord]) => set(`layers/${id}`, layer(name, ord, [5, 6]))),
    step(r, documents, n) {
      const [id, ord] = r.pick([['one', '5'], ['two', '7']]), path = `layers/${id}`, data = documents.get(path);
      if (!data) return [set(path, layer('又来', ord, [r.int(40), r.int(30)]))];
      return [r.int(3) === 0 ? { op: 'delete', path } : set(path, { ...data, at: [r.int(40), r.int(30)], name: `改名 ${n}` })];
    },
  },
};
function layer(name, ord, at) {
  return { kind: 'text', name, by: 'person', place: { in: null, ord }, at, text: { t: '字', size: 12, weight: 500, color: '#112233', align: 'left', line: 1.2 } };
}

/** 开着一份：{ call, put, documents, saved, bytes, again }。图片要它自己的画图进程，不关了再开。 */
async function room(t, { name, start, before = [] }, from) {
  const image = name.endsWith('.png');
  let env;
  if (image) {
    env = await imageEnv(t, { [name]: start });
    await env.open();
  } else {
    env = from ?? await setup();
    if (!from) await writeFile(join(env.workspace, name), start);
    const mock = mockCoda({ state: env.state, threads: { s1: workspaceOf(env.workspace), s2: workspaceOf(env.workspace) } });
    const buffer = createBuffer({ host: mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, watchDelayMs: 60_000 });
    t.after(() => buffer.close().catch(() => {}));
    const comments = createComments({ host: mock.host, state: env.state, buffer, pause: async () => {} });
    await registerTools(mock.host, { buffer, comments });
    env = { ...env, mock, buffer, comments, id: (await buffer.open({ session: 's1', path: name })).id };
  }
  const { mock, buffer, comments, id, state } = env;
  const dir = join(state, 'files', id);
  const one = {
    comments, id, dir, image, buffer, state,
    call: (operation, input) => mock.invoke(ARTIFACT_KIND, operation, { file: name, ...input }, 's1'),
    // 参数文件助手直接读，没有「读过」的记录。
    readIt: async () => name.endsWith('.tune') || mock.invoke(/\.(md|html)$/.test(name) ? TEXT_KIND : ARTIFACT_KIND, 'read', { file: name }, 's1'),
    documents: async () => new Map((await buffer.snapshot(id)).documents.map(({ path, data }) => [path, data])),
    put: (writes, actor = 'person') => buffer.write(id, writes, { actor, session: 's2' }),
    saved: async () => JSON.parse(await readFile(join(dir, 'comments.json'), 'utf8')),
    /** 这份文件存着的每一样；画好的图是另一个进程随时在写的，不算。 */
    async bytes() {
      const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && !entry.parentPath.endsWith('/made')).map((entry) => join(entry.parentPath, entry.name)).sort();
      return Object.fromEntries(await Promise.all([...files, join(image ? env.checkout : env.workspace, name)].map(async (path) => [path, createHash('sha256').update(await readFile(path)).digest('hex')])));
    },
    async again(between = () => {}) {
      await comments.list(id);
      await buffer.flush(id);
      await buffer.close();
      await between(one);
      return room(t, { name, start }, env);
    },
  };
  if (!from && before.length > 0) await one.put(before);
  return one;
}
/** 一处里比得的：说明里写着第几行、原话的一截，另算。 */
const plain = ({ at, gone = false, sure }) => ({ at, gone, sure });

for (const [kind, world] of Object.entries(WORLDS)) {
  test(`${kind}：拿当初的地址再指一次，和账上跟着的是同一处；first 一字不变，先后不变，看是看`, async (t) => {
    const seen = { 对上: 0, 没了: 0, 说不准: 0 };
    for (const seed of seeds) {
      const r = random(seed * 1009 + kind.length);
      let env = await room(t, world);
      const made = new Map();
      const spots = world.spots(await env.documents()).map((one) => [one].flat());
      const firsts = async (id) => JSON.stringify((await env.saved()).threads.find((one) => one.id === id).first);
      const read = async (id) => (await env.call('threads', { thread: id })).thread.places;
      const mark = async (id) => made.set(id, { first: await firsts(id), at: (await read(id)).map((one) => one.firstAt) });
      for (const [location, ...places] of spots) await mark((await env.comments.create(env.id, { anchor: '', label: '一处', location, ...(places.length > 0 ? { places } : {}), text: '看看' })).id);
      await env.readIt(); // 有「读过」的依据在，才核得到看一眼动没动它
      const versions = [(await env.buffer.snapshot(env.id)).version];
      const steps = [];
      for (let n = 0; n < 10; n += 1) {
        const what = r.int(12);
        const { version } = await env.buffer.snapshot(env.id);
        if (what === 0 && !env.image) {
          steps.push('关了再开');
          env = await env.again();
        } else if (what === 1) {
          const back = r.pick(versions);
          steps.push(`换回第 ${back} 版`);
          await env.call('restore', { version: back, current: version });
        } else if (what === 2 && world.drag && (await env.documents()).has(world.onto)) {
          steps.push('人拖走一处');
          const id = r.pick([...made.keys()]);
          if ((await env.comments.thread(env.id, id)).places === undefined) {
            await env.comments.move(env.id, id, '', world.drag);
            await mark(id);
          }
        } else {
          const writes = world.step(r, await env.documents(), n), actor = r.pick(['person', 'agent']);
          steps.push(`${actor} ${writes.map(({ op, path, s }) => `${op} ${path}${s ? ' 说了哪几处' : ''}`)}`);
          await env.put(writes, actor);
        }
        versions.push((await env.buffer.snapshot(env.id)).version);
        const how = `${kind} 种子 ${seed}：${steps.join('；')}`;
        await env.comments.list(env.id);
        await env.buffer.flush(env.id);
        const before = await env.bytes();
        assert.ok(kind === '参数文件' || before[join(env.dir, 'runtime.json')], how);
        for (const [id, { first, at }] of made) {
          assert.equal(await firsts(id), first, `first 变了。${how}`);
          const places = await read(id);
          assert.deepEqual(places.map((one) => one.firstAt), at, how);
          for (const [k, place] of places.entries()) {
            const { firstAt, ...line } = place;
            if (firstAt !== undefined && !/#./.test(firstAt)) continue; // 整份圈不出来
            const { places: [byNth] } = await env.call('point', { at: `${id}:${k + 1}` });
            assert.deepEqual(byNth, line, `第 ${k + 1} 处。${how}`);
            if (firstAt === undefined) continue;
            const { places: [again] } = await env.call('point', { at: firstAt });
            // 说不准的不给地址：批注里的写第几处，凭地址来的什么都不写。
            const want = place.sure === 'guess' ? { ...plain(line), at: undefined } : plain(line);
            assert.deepEqual(plain(again), want, `${firstAt} 第 ${k + 1} 处。${how}`);
            seen[line.gone ? '没了' : line.sure === 'guess' ? '说不准' : '对上'] += 1;
          }
        }
        assert.deepEqual(await env.bytes(), before, `看了一眼就写了盘。${how}`);
      }
      await env.buffer.flush(env.id);
    }
    assert.ok(seen.对上 > 0 && seen.没了 > 0, JSON.stringify(seen));
    t.diagnostic(`${kind} ${JSON.stringify(seen)}`);
  });
}

// 同一个缺口，两条路说一种话。批注留下以前先改几步，缺的那一版前后都轮得到。三种来法：账停在旧的一版（旧版本写的、没存上）；同样停着又没有 first；账一直跟着、记录后来才坏。
// 从留话到现在缺过一版的：照内容跟的，账上读的、`t-…:第几处`、当初的地址，三样都说不知道、都说缺这一版；照编号认的三样都照常答，和没缺时一样。
// 缺口在留话以前的，当没有这回事。往后再改、关了再开，不知道的不会又变成准的；缺了以后新拿的地址照常能用。
const bare = (at) => at?.replace(/@\d+(?=#|$)/, '');
const bareLine = ({ at, gone = false, sure }) => ({ at: bare(at), gone, sure });
const byWords = (kind, n) => kind === '文档' || kind === '网页' || (kind === '白板' && n < 3); // 白板前三条说着元素里头的一处：几个字、一格、一层
for (const [kind, world] of Object.entries(WORLDS).filter(([, { name }]) => !name.endsWith('.png'))) {
  test(`${kind}：中间一版的记录缺了，账上读的、第几处、当初的地址说一种话；再改、再开也不变`, async (t) => {
    const seen = { 都说缺哪一版: 0, 都照常答: 0, 新地址能用: 0 };
    const wrong = [];
    for (const seed of seeds) {
      const r = random(seed * 2003 + kind.length);
      let env = await room(t, world);
      const steps = [];
      const change = async (n) => {
        const writes = world.step(r, await env.documents(), n);
        steps.push(writes.map(({ op, path }) => `${op} ${path}`).join());
        await env.put(writes);
      };
      const versionOf = async () => (await env.buffer.snapshot(env.id)).version;
      const spots = world.spots(await env.documents()).map((one) => [one].flat());
      const start = await versionOf();
      for (let n = 0; n < 2; n += 1) await env.put([set(...earlier(kind, await env.documents(), n))]);
      const ids = [];
      await ticked();
      for (const [location, ...places] of spots) ids.push((await env.comments.create(env.id, { anchor: '', label: '一处', location, ...(places.length > 0 ? { places } : {}), text: '看看' })).id);
      const [from, old] = [await versionOf(), await env.saved()];
      await ticked();
      for (let n = 0; n < 6; n += 1) await change(n);
      const read = async (id) => (await env.call('threads', { thread: id })).thread.places;
      const right = new Map(await Promise.all(ids.map(async (id) => [id, await read(id)])));
      const head = await versionOf(); // 写了和没写一样的不另记一版
      if (head < from + 3) continue;
      const lost = r.int(3) === 0 ? start + 1 + r.int(from - start - 1) : from + r.int(head - from); // 留话以前的、留话那一版自己、往后的都轮得到；不是最后一版
      const way = r.pick(['停着', '停着，没有 first', '一直跟着']);
      env = await env.again(async ({ dir, saved }) => {
        if (way !== '一直跟着') await writeFile(join(dir, 'comments.json'), JSON.stringify({ ...(await saved()), followed: old.followed, threads: way === '停着' ? old.threads : old.threads.map(({ first: _first, ...thread }) => thread) }));
        const log = (await readFile(join(dir, 'ops.jsonl'), 'utf8')).split('\n');
        const left = log.filter((line) => line === '' || JSON.parse(line).v !== lost);
        assert.ok(left.length < log.length, '真去掉了一版');
        await writeFile(join(dir, 'ops.jsonl'), left.join('\n'));
      });
      const point = async (at) => {
        try {
          return (await env.call('point', { at })).places[0];
        } catch (error) {
          assert.equal(error.code, 'not_found', error.stack);
          return { lost: Number(/第 (\d+) 版的记录已经不在了/.exec(error.message)?.[1]) || error.message };
        }
      };
      const agree = async (when) => {
        for (const [n, id] of ids.entries()) for (const [k, { firstAt: _firstAt, ...place }] of (await read(id)).entries()) {
          const want = right.get(id)[k];
          const { firstAt } = want; // 没有 first 的，拿没缺时交出去过的那一行来问
          if (firstAt !== undefined && !/#./.test(firstAt)) continue; // 整份圈不出来
          const how = `${kind} 种子 ${seed}，${way}，第 ${from} 版留话，缺第 ${lost} 版，${when}：第 ${n + 1} 条第 ${k + 1} 处 ${firstAt}。${steps.join('；')}`;
          const unknown = place.at === undefined && !place.gone && place.sure !== 'guess';
          const said = unknown ? { lost: Number(/^第 (\d+) 版的记录已经不在了/.exec(place.note)?.[1]) || place.note } : bareLine(place);
          const should = byWords(kind, n) && lost >= from ? { lost } : when === '刚缺' ? { ...bareLine(want), ...(place.gone && !place.at ? { at: undefined } : {}) } : said;
          const nth = await point(`${id}:${k + 1}`);
          const again = firstAt === undefined ? null : await point(firstAt);
          const plainly = (one) => (one.lost === undefined ? { ...bareLine(one), ...(place.gone && !place.at ? { at: undefined } : {}) } : one); // 没有 first 又没了的，账上说不出地址
          const guess = place.sure === 'guess' ? { ...bareLine(place), at: undefined } : said;
          if (![[said, should], [plainly(nth), said], ...(again ? [[plainly(again), guess]] : [])].every(([a, b]) => isDeepStrictEqual(a, b))) wrong.push({ how, 账: said, 该: should, 第几处: plainly(nth), 当初: again && plainly(again) });
          seen[unknown ? '都说缺哪一版' : '都照常答'] += 1;
          if (unknown || place.gone || place.sure || !/#./.test(place.at) || place.at.startsWith(id)) continue;
          const fresh = await point(place.at);
          if (!isDeepStrictEqual(plainly(fresh), said)) wrong.push({ how, 新地址: place.at, 答: plainly(fresh) });
          seen.新地址能用 += 1;
        }
      };
      await agree('刚缺');
      for (let n = 0; n < 4; n += 1) {
        if (n === 2) env = await env.again();
        else await change(10 + n);
        await agree(n === 2 ? '又关了再开' : `又改了 ${n + 1} 回`);
      }
      await env.buffer.flush(env.id);
    }
    t.diagnostic(`${kind} ${JSON.stringify(seen)}`);
    assert.equal(wrong.length, 0, `${wrong.length} 处说得不一样，头几处：${JSON.stringify(wrong.slice(0, 3), null, 1)}`);
    assert.ok(seen.都照常答 > 0 && (kind === '参数文件' || seen.都说缺哪一版 > 0), JSON.stringify(seen));
  });
}
test('缺了一版：每一版照样拼得出，缺口以后的从现在的内容退回去，和没缺时的一样', async (t) => {
  const sorted = (_, value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value); // 键的先后不算
  // 白板打开时补的一份空颜色表，记录里没有，不比。
  const print = ({ ...documents }) => {
    if (isDeepStrictEqual(documents['board/inks'], { colors: {} })) delete documents['board/inks'];
    return createHash('sha256').update(JSON.stringify(documents, sorted)).digest('hex');
  };
  let compared = 0;
  for (const [kind, world] of Object.entries(WORLDS)) for (const seed of seeds) {
    const r = random(seed * 4001 + kind.length), env = await room(t, world);
    for (let n = 0; n < 8; n += 1) {
      const { version } = await env.buffer.snapshot(env.id);
      if (n > 2 && r.int(4) === 0) await env.call('restore', { version: 1 + r.int(version), current: version });
      else await env.put(world.step(r, await env.documents(), n));
    }
    const log = await readHistory(env.state, env.id), now = { v: log.head, documents: await env.documents() };
    const lost = 2 + r.int(log.head - 2);
    const [whole, short] = [await placeHistory(env.state, env.id, log), await placeHistory(env.state, env.id, { ...log, versions: log.versions.filter(({ v }) => v !== lost), snapshots: [] }, now)];
    for (let v = 1; v <= log.head; v += 1) {
      assert.equal(print(Object.fromEntries(await short.at(v))), print(Object.fromEntries(await whole.at(v))), `${kind} 种子 ${seed}：缺第 ${lost} 版，第 ${v} 版`);
      compared += 1;
    }
    await env.buffer.flush(env.id);
  }
  assert.ok(compared > 0);
  t.diagnostic(`比过 ${compared} 版`);
});
test('缺过一版的说不知道，改几回、关了再开都还是；人自己拖走一次，从那时起重新算准', async (t) => {
  let env = await room(t, WORLDS.文档);
  const text = async () => (await env.documents()).get(TEXT).text;
  const put = async (next) => env.put([set(TEXT, { text: next(await text()) })]);
  const ahead = (row) => (was) => was.replace('- 验收', `- ${row}\n- 验收`);
  const { id } = await env.comments.create(env.id, { anchor: '', label: '一处', location: { text: words(await text(), '待定', 2) }, text: '看看' });
  const read = async () => (await env.call('threads', { thread: id })).thread.places[0];
  const { at: early } = await read();
  for (const row of ['一', '二', '三']) await put(ahead(row));
  assert.equal((await read()).sure, undefined);
  env = await env.again(async ({ dir }) => {
    const log = (await readFile(join(dir, 'ops.jsonl'), 'utf8')).split('\n');
    await writeFile(join(dir, 'ops.jsonl'), log.filter((line) => line === '' || JSON.parse(line).v !== 3).join('\n'));
  });
  const unknown = async () => assert.deepEqual(await read(), { note: '第 3 版的记录已经不在了，或者读不出来，不知道它现在在哪；上次记的是「待定」', firstAt: early });
  await unknown();
  for (const row of ['四', '五']) {
    await put(ahead(row));
    await unknown();
    env = await env.again();
    await unknown();
  }
  await env.comments.move(env.id, id, '', { text: words(await text(), '场地') });
  const exact = async () => {
    const { firstAt, ...line } = await read();
    assert.deepEqual([/「场地」$/.test(line.at), line.sure], [true, undefined]);
    assert.deepEqual((await env.call('point', { at: firstAt })).places, [line]);
  };
  await exact();
  await put(ahead('六'));
  await exact();
  await assert.rejects(env.call('point', { at: early }), { code: 'not_found', message: /^第 3 版的记录已经不在了/ });
});
/** 等到钟走过这一刻：没有 `first` 的旧批注照时间算是哪一版留的，留话和改动落在同一毫秒就分不出先后。 */
async function ticked() {
  for (const now = Date.now(); Date.now() <= now;) await new Promise(setImmediate);
}
/** 留话以前先改的一步，不碰批注说着的地方：[路径, 内容]。 */
function earlier(kind, documents, n) {
  if (kind === '网页') return [TEXT, { text: `${documents.get(TEXT).text}<!-- 尾 ${n} -->\n` }];
  if (kind === '文档') return [TEXT, { text: `${documents.get(TEXT).text}尾 ${n}\n` }];
  return kind === '白板' ? ['elements/z', note(1200, `先 ${n}`)] : ['keys/别的', { value: 100 + n }];
}
