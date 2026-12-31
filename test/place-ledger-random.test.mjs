// 五种格式都经真的工具走：批注留下以后随机地改、删、恢复、关了再开、换旧版，每一步都核——
// 两条路一个答案：拿「当初」那一行地址（firstAt）再指一次，走到的和账上跟着的是同一处；`t-…:第几处` 也是它。`first` 自始至终一字不变，人自己拖过才换。
// 先后不变：第 n 项始终是第 n 处，没了的占着位。看是看：threads、point 前后，文件、版本记录、账、读过的依据一个字节不变。
// 没查到不说没有：记录缺了一版、账又停在旧的一版，现在找不到的不说没了，说不知道、缺哪一版；拿当初的地址来，经过缺的那一版的不收。
// 找得着的，是账跨过缺的那一版照内容重新认的（comments.mjs 的 catchUp），可能认到一样的另一句上：一律标推的，说出缺哪一版。没有 first 的旧批注也一样（双数的种子）。
// 种子区间可以用环境变量换：PLACE_FROM、PLACE_ROUNDS。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { anchorOf } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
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
    comments, id, dir, image, buffer,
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

/** 只比是哪一处，不比第几版：缺了记录，再打开时可能另记一版外面的改动。 */
const rowOf = ({ note = '' }) => /第 [\d–]+ 行/.exec(note)?.[0];
const bare = (at) => at?.replace(/@\d+(?=#|$)/, '');
for (const [kind, world] of Object.entries(WORLDS).filter(([, { name }]) => !name.endsWith('.png'))) {
  test(`${kind}：账停在旧的一版、中间一版的记录又缺了：认得出的标推的，认不出的说不知道，都说缺哪一版`, async (t) => {
    const unsure = [];
    const seen = { 说缺了哪一版: 0, 说不准: 0, 说得出: 0, 认到别的行: 0, 认错还说得准: 0 };
    for (const seed of seeds) {
      const r = random(seed * 2003 + kind.length);
      const env = await room(t, world);
      const ids = [];
      for (const [location, ...places] of world.spots(await env.documents()).map((one) => [one].flat())) ids.push((await env.comments.create(env.id, { anchor: '', label: '一处', location, ...(places.length > 0 ? { places } : {}), text: '看看' })).id);
      const [{ version: from }, old] = [await env.buffer.snapshot(env.id), await env.saved()];
      const steps = [];
      for (let n = 0; n < 6; n += 1) {
        const writes = world.step(r, await env.documents(), n);
        steps.push(writes.map(({ op, path }) => `${op} ${path}`).join());
        await env.put(writes);
      }
      const read = async (one, id) => (await one.call('threads', { thread: id })).thread.places;
      const right = new Map(await Promise.all(ids.map(async (id) => [id, await read(env, id)])));
      const { version: head } = await env.buffer.snapshot(env.id); // 写了和没写一样的不另记一版
      if (head < from + 3) continue;
      const lost = from + 1 + r.int(head - from - 1); // 中间的一版，不是最后一版
      const next = await env.again(async ({ dir }) => {
        await writeFile(join(dir, 'comments.json'), JSON.stringify({ ...(await env.saved()), followed: old.followed, threads: seed % 2 ? old.threads : old.threads.map(({ first: _first, ...thread }) => thread) }));
        const log = (await readFile(join(dir, 'ops.jsonl'), 'utf8')).split('\n');
        const left = log.filter((line) => line === '' || JSON.parse(line).v !== lost);
        assert.ok(left.length < log.length, '真去掉了一版');
        await writeFile(join(dir, 'ops.jsonl'), left.join('\n'));
      });
      const how = `${kind} 种子 ${seed}：缺第 ${lost} 版；${steps.join('；')}`;
      for (const id of ids) for (const [k, place] of (await read(next, id)).entries()) {
        const want = right.get(id)[k];
        // 照编号认的（白板的元素、参数的键）不在就是不在；照内容跟的缺了一版，谁也说不准。
        const byWords = kind === '文档' || kind === '网页' || (kind === '白板' && id === ids[0]);
        if (place.gone) assert.deepEqual([want.gone, byWords], [true, false], `第 ${k + 1} 处说没了。${how}`);
        const known = place.at !== undefined && !place.at.startsWith(id) && !place.gone;
        if (known) seen.说得出 += 1;
        else if (place.sure === 'guess') seen.说不准 += 1;
        else if (!place.gone && place.note.startsWith(`第 ${lost} 版的记录没有了`)) seen.说缺了哪一版 += 1;
        const wrong = known && rowOf(place) !== rowOf(want);
        if (wrong) seen.认到别的行 += 1;
        if (wrong && !place.sure) seen.认错还说得准 += 1;
        // 整份的不会挪，别的照内容跟的都不许说得像准的。
        if (known && byWords && /#./.test(place.at)) unsure.push([place.sure === undefined || (place.sure === 'likely' && !place.note.includes(`第 ${lost} 版的记录没有了`)), `第 ${k + 1} 处 ${JSON.stringify(place)}。${how}`]);
        if (place.at === undefined && !place.gone && k === 0) await assert.rejects(next.call('point', { at: `${id}:1` }), { code: 'not_found', message: /不知道.*一处都没亮/ }, how);
        if (!/#./.test(place.firstAt ?? '')) continue;
        const again = await next.call('point', { at: place.firstAt }).catch((error) => error);
        if (again instanceof Error) assert.match(again.message, new RegExp(`第 ${lost} 版.*一处都没亮`), how);
        else {
          const [{ at, gone = false }] = again.places;
          assert.deepEqual([bare(at), gone], [want.sure === 'guess' ? undefined : bare(want.at), want.gone ?? false], `${place.firstAt}。${how}`);
        }
      }
    }
    t.diagnostic(`${kind} ${JSON.stringify(seen)}`);
    assert.ok(seen.说得出 > 0, JSON.stringify(seen));
    const bad = unsure.filter(([is]) => is);
    assert.equal(bad.length, 0, `${bad.length}/${unsure.length} 处说得像准的，头一处：${bad[0]?.[1]}`);
  });
}
