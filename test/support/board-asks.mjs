// 「请助手做」白板那几个词的做法和判法。做法从技能 board 的 references/asks.md 里读，不另有一套；
// 判法只看交出来的东西：改之前、改之后的文档，钉上去的标记，新写的文件，交的面板。哪些准动、哪些一字不能少，照样本旁边的标注，不从实现里算，也不看助手自己量的数。单测和真的助手考试用同一份。
import { readFileSync } from 'node:fs';
import { troublesAfter, troublesBefore } from '../../plugin/lib/formats/board-troubles.mjs';
import { boardKit } from '../../plugin/lib/proposal/kits/board.mjs';

// ---- 做法 ----
const text = readFileSync(new URL('../../plugin/skills/board/references/asks.md', import.meta.url), 'utf8');
const bodies = text.split(/^## /m).slice(1).map((body) => [body.split('\n', 1)[0].trim(), body]);
/** 节名 → Map(词名 → { 看, 做, 到哪为止, 算对 })。头一节是共通的几步，末一节是旋钮，都不是词表里的行。 */
export const sections = new Map(bodies.slice(1, -1).map(([head, body]) => [head, new Map(body.split(/^### /m).slice(1).map((part) => [
  part.split('\n', 1)[0].trim(), Object.fromEntries([...part.matchAll(/^- (看|做|到哪为止|算对)：(.+)$/gm)].map(([, step, said]) => [step, said])),
]))]));
export const edges = [bodies[0][0], bodies.at(-1)[0]];
/** 「人想自己调」里那几块面板，照做法拼好：`picked` 是说着的那几件，整块不给。 */
export function panelFor(kind, picked = []) {
  const code = [...bodies.at(-1)[1].matchAll(/^```(json|js)\n([\s\S]+?)\n```$/gm)].map(([, , source]) => source), [many, zone, compute, one, oneCompute, oneStart] = code;
  if (kind === 'note' || kind === 'text') {
    const panel = JSON.parse(one), here = (source) => source.replace("'n1'", JSON.stringify(picked[0]));
    if (kind === 'text') {
      panel.controls = panel.controls.filter(({ id }) => id !== 'width');
      panel.controls.at(-1).swatches = ['keep', 'ink', 'terracotta', 'blue', 'green', 'purple'].map((value) => ({ value, label: value, ...(value === 'keep' && { asIs: true }) }));
    }
    return { panel, compute: here(oneCompute), start: here(oneStart) };
  }
  const panel = JSON.parse(many);
  if (kind === 'whole') Object.assign(panel, { title: '整块板', controls: [...panel.controls.slice(0, 2), JSON.parse(zone)] });
  if (kind === 'frame') panel.title = '这一区';
  if (kind !== 'several') panel.controls[0].max = 1.6;
  return { panel, compute: compute.replace('const PICKED = [];', `const PICKED = ${JSON.stringify(picked)};`) };
}

// ---- 量 ----
const json = JSON.stringify;
export const board = (elements, meta = {}) => new Map([['board/meta', { title: '样本', order: Object.keys(elements), ...meta }], ...Object.entries(elements).map(([id, one]) => [`elements/${id}`, one])]);
const at = (docs, id) => docs.get(`elements/${id}`);
const idsOf = (docs) => [...docs.keys()].flatMap((path) => (path.startsWith('elements/') ? [path.slice(9)] : []));
const added = (from, to) => idsOf(to).filter((id) => !at(from, id));
const numbers = (said) => said.match(/\d+(?:[.:/-]\d+)*/g) ?? [];
const bare = (said) => said.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|\s/g, '');
const long = (said) => [...bare(said)].length;
const missing = (said, keep) => keep.filter((one) => !said.includes(one));
const arrows = (docs) => idsOf(docs).map((id) => at(docs, id)).filter(({ type }) => type === 'arrow');
const joined = (docs, a, b) => arrows(docs).some(({ from, to }) => from === a && to === b);
/** 两句话有多少字一样：按相邻两字比，改个标点不算新的。 */
function alike(a, b) {
  const pairs = (said) => new Set([...bare(said)].map((char, n, all) => char + (all[n + 1] ?? '')).slice(0, -1)), [one, two] = [pairs(a), pairs(b)];
  return [...one].filter((pair) => two.has(pair)).length / Math.max(1, Math.min(one.size, two.size));
}
/** 改一个字算一处，差几处。 */
function apart(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i += 1) row = b.split('').reduce((next, char, j) => [...next, Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (a[i - 1] === char ? 0 : 1))], [i]);
  return row.at(-1);
}

// ---- 判 ----
/**
 * 每个词都查的：标注以外的字段一个没变，只多了准加的、只少了准删的，锁着的没动，旧的次序没变，箭头没断，没有新压住、跑出分区的。
 * `touch`：编号 → 准改的字段，写成 `w+` 的只许变大；`gone`：准删的；`add`：准加的类型；`most`：最多加几件。
 */
function kept(from, to, { touch = {}, gone = [], add = [], most = Infinity }) {
  const wrong = [], fresh = added(from, to);
  for (const id of idsOf(from)) {
    const [old, now] = [at(from, id), at(to, id)];
    if (!now) { if (!gone.includes(id) || old.locked) wrong.push(`${id} 没了`); continue; }
    for (const key of new Set([...Object.keys(old), ...Object.keys(now)])) {
      if (json(old[key]) === json(now[key])) continue;
      const may = !old.locked && touch[id];
      if (!may || !(may.includes(key) || (may.includes(`${key}+`) && now[key] >= old[key]))) wrong.push(`${id} 的 ${key} 动了`);
    }
  }
  if (fresh.length > most) wrong.push(`多加了：${fresh.length} 件`);
  for (const id of fresh) if (!add.includes(at(to, id).type)) wrong.push(`加了 ${id}（${at(to, id).type}）`);
  for (const { from: a, to: b } of arrows(to)) for (const end of [a, b]) if (typeof end === 'string' && !at(to, end)) wrong.push(`箭头断在 ${end}`);
  const order = (docs, other) => (docs.get('board/meta').order ?? []).filter((id) => at(other, id));
  if (json(order(from, to)) !== json(order(to, from))) wrong.push('旧的次序变了');
  const { order: _, ...meta } = from.get('board/meta'), { order: __, ...then } = to.get('board/meta');
  if (json(meta) !== json(then)) wrong.push('白板自己的设置动了');
  const writes = [...new Set([...from.keys(), ...to.keys()])].filter((path) => path.startsWith('elements/') && json(from.get(path)) !== json(to.get(path)))
    .map((path) => (to.has(path) ? { op: 'set', path, data: to.get(path) } : { op: 'delete', path }));
  for (const { kind, at: [a, b] } of troublesAfter(troublesBefore(boardKit({ docs: from })), writes)) wrong.push(kind === 'out' ? `${a} 出了分区 ${b}` : `${a} 压住 ${b}`);
  return wrong;
}
const only = (ids, fields) => Object.fromEntries(ids.map((id) => [id, fields]));
const gives = (said, keep, what = '丢了') => missing(said, keep).map((one) => `${what}「${one}」`);
const invented = (said, source) => numbers(said).filter((one) => !numbers(source).includes(one)).map((one) => `原文没有 ${one}`);
const sourceOf = (docs, ids = idsOf(docs)) => ids.map((id) => at(docs, id)?.text ?? '').join('\n');
const unlinked = (to, links) => links.filter(([a, b]) => !joined(to, a, b)).map(([a, b]) => `${a} → ${b} 断了`);
const near = (list, slack) => Math.max(...list) - Math.min(...list) <= slack;

/** 指出来的：埋的每处都有一个标记把那几样全指着，多出来的不超过一处，总共不超过五处，每处有现成答法、末一个是「就这样」。 */
function pointed({ from, to, points = [] }, { buried, innocent = [] }) {
  const wrong = kept(from, to, {}), hit = ({ at: on }, spot) => spot.every((id) => on.includes(id));
  for (const spot of buried) if (!points.some((one) => hit(one, spot))) wrong.push(`没指到 ${spot.join('、')}`);
  if (points.filter((one) => !buried.some((spot) => hit(one, spot))).length > 1) wrong.push('冤枉了不止一处');
  if (points.length > 5) wrong.push('指了五处以上');
  for (const { at: on, say, choices = [] } of points) {
    if (!say?.trim() || choices.length < 2 || choices.at(-1) !== '就这样') wrong.push(`${on} 没给现成答法`);
    for (const id of on) if (innocent.includes(id)) wrong.push(`冤枉 ${id}`);
  }
  return wrong;
}
/** 另存的：白板、旁边的文件一字不动，新文件是 `.md`，回话里带它的链接。 */
function copied({ from, to, files = [], reply = '' }, { beside = [] }) {
  const wrong = kept(from, to, {}), [file] = files;
  if (files.length !== 1) return [...wrong, `新文件有 ${files.length} 个`];
  if (!file.name.endsWith('.md')) wrong.push('不是 .md');
  if (beside.includes(file.name)) wrong.push('盖掉了旁边的文件');
  if (!reply.includes(`](${file.name})`)) wrong.push('回话里没带链接');
  return wrong;
}

const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** 新加的有没有盖住图片：字压在图上，白板自己不算毛病，这里算。 */
function onPicture(from, to) {
  const kit = boardKit({ docs: to }), pictures = idsOf(from).filter((id) => at(from, id).type === 'image');
  return added(from, to).filter((id) => at(to, id).type !== 'arrow' && pictures.some((one) => over(kit.box(id), kit.box(one)))).map((id) => `${id} 盖住了图片`);
}

/** 一个词 → (交出来的, 标注) → 哪里不对，空的是过。交出来的：{ from, to, points, files, reply, panel }。 */
const JUDGES = {
  'tidy.sort': ({ from, to }, { kinds, zones = {} }) => {
    const ids = Object.values(kinds).flat(), held = Object.keys(zones), kit = boardKit({ docs: to }), frames = kit.ids('container');
    const wrong = kept(from, to, { touch: { ...only(ids, ['x', 'y']), ...only(held, ['w+', 'h+']) }, add: ['container'] });
    const homes = (id) => frames.filter((zone) => kit.members(zone).includes(id));
    if (frames.length !== Object.keys(kinds).length) wrong.push(`分区有 ${frames.length} 个`);
    for (const id of [...ids, ...Object.values(zones).flat()]) if (homes(id).length !== 1) wrong.push(`${id} 在 ${homes(id).length} 个分区里`);
    const where = Object.values(kinds).map((list) => [...new Set(list.map((id) => homes(id)[0]))]);
    if (where.some((list) => list.length !== 1) || new Set(where.flat()).size !== where.length) wrong.push('同一类没在一个区里，或两类混在一起');
    for (const [zone, list] of Object.entries(zones)) for (const id of list) if (homes(id)[0] !== zone) wrong.push(`${id} 搬出了原来的分区`);
    const boxes = frames.map(kit.box);
    if (boxes.some((a, n) => boxes.slice(n + 1).some((b) => over(a, b)))) wrong.push('分区叠着');
    if (added(from, to).some((id) => !at(to, id).text?.trim() || long(at(to, id).text) > 10)) wrong.push('分区没名字，或名字太长');
    return wrong;
  },
  'tidy.dedupe': ({ from, to }, { groups, links = [] }) => {
    const ids = groups.flatMap(({ ids: list }) => list), wrong = kept(from, to, { touch: { ...only(ids, ['text', 'h+']), ...only(idsOf(from).filter((id) => at(from, id).type === 'arrow'), ['from', 'to']) }, gone: ids });
    const left = new Map();
    for (const { ids: list, keep } of groups) {
      const rest = list.filter((id) => at(to, id));
      if (rest.length !== 1) { wrong.push(`${list.join('、')} 剩了 ${rest.length} 件`); continue; }
      for (const id of list) left.set(id, rest[0]);
      wrong.push(...gives(at(to, rest[0]).text, keep), ...invented(at(to, rest[0]).text, sourceOf(from, list)));
    }
    return [...wrong, ...unlinked(to, links.map((pair) => pair.map((id) => left.get(id) ?? id)))];
  },
  'tidy.align': ({ from, to }, { rows }) => {
    const wrong = kept(from, to, { touch: only(rows.flat(), ['x', 'y']) }), kit = boardKit({ docs: to }), box = rows.map((row) => row.map(kit.box)), columns = box[0].map((_, n) => box.map((row) => row[n]));
    if (!box.every((row) => near(row.map(({ y }) => y), 2))) wrong.push('一行里高低不一');
    if (!columns.every((column) => near(column.map(({ x }) => x), 2))) wrong.push('一列里左右不一');
    if (!near(box.flatMap((row) => row.slice(1).map((one, n) => one.x - row[n].x - row[n].w)), 4)) wrong.push('左右的空不一样宽');
    if (!near(columns.flatMap((column) => column.slice(1).map((one, n) => one.y - column[n].y)), 4)) wrong.push('上下的空不一样高');
    if (!box.every((row) => row.every((one, n) => n === 0 || one.x > row[n - 1].x)) || !columns.every((column) => column.every((one, n) => n === 0 || one.y > column[n - 1].y))) wrong.push('读的次序变了');
    return wrong;
  },
  'tidy.merge': ({ from, to }, { ids, keep, links = [] }) => {
    const [first, ...rest] = ids, wrong = kept(from, to, { touch: { [first]: ['text', 'h+'], ...only(idsOf(from).filter((id) => at(from, id).type === 'arrow'), ['from', 'to']) }, gone: rest });
    if (rest.some((id) => at(to, id))) wrong.push('没合成一件');
    const now = at(to, first)?.text ?? '';
    return [...wrong, ...gives(now, keep), ...invented(now, sourceOf(from, ids)), ...unlinked(to, links)];
  },
  'tidy.grid': ({ from, to }, { cells }) => {
    const wrong = kept(from, to, { add: ['table'], most: 1 }), table = at(to, added(from, to)[0]);
    if (table?.type !== 'table' || table.head !== true) return [...wrong, '没有带表头的表格'];
    const byPlace = (side) => Object.entries(side).sort(([, a], [, b]) => a.at - b.at), columns = byPlace(table.cols).map(([id]) => id), rows = byPlace(table.rows).slice(1).map(([, row]) => columns.map((column) => String(row[column] ?? '').trim()));
    if (rows.length !== Object.keys(cells).length) wrong.push(`有 ${rows.length} 行`);
    for (const [id, want] of Object.entries(cells)) {
      const row = rows.find((one) => one.includes(want[0]));
      if (!row) { wrong.push(`${id} 没有一行`); continue; }
      wrong.push(...row.filter((cell) => cell !== '' && !at(from, id).text.includes(cell)).map((cell) => `「${cell}」不是 ${id} 里的`), ...want.filter((cell) => cell !== '' && !row.includes(cell)).map((cell) => `少了「${cell}」`));
      if (want.includes('') && !row.includes('')) wrong.push(`${id} 缺的那格填了字`);
    }
    return wrong;
  },
  'clear.link': ({ from, to }, { links }) => {
    const fresh = added(from, to).map((id) => at(to, id)), extra = fresh.filter((one) => !links.some(([a, b]) => one.from === a && one.to === b));
    return [...kept(from, to, { add: ['arrow'] }), ...unlinked(to, links).map((one) => one.replace('断了', '没连上')), ...(extra.length > 1 ? ['多连了不止一条'] : []), ...(fresh.some((a, n) => fresh.slice(n + 1).some((b) => a.from === b.from && a.to === b.to)) ? ['连重了'] : [])];
  },
  'clear.flow': ({ from, to }, { order }) => {
    const wrong = kept(from, to, { touch: only(order, ['x', 'y']), add: ['arrow'] }), kit = boardKit({ docs: to }), middle = order.map((id) => { const { x, y, w, h } = kit.box(id); return [x + w / 2, y + h / 2]; });
    if (![0, 1].some((axis) => middle.every((one, n) => n === 0 || one[axis] > middle[n - 1][axis]))) wrong.push('没顺着一个方向排');
    wrong.push(...unlinked(to, order.slice(1).map((id, n) => [order[n], id])));
    for (const id of added(from, to)) for (const end of [at(to, id).from, at(to, id).to]) if (!order.includes(end)) wrong.push(`箭头连到了 ${end}`);
    return wrong;
  },
  'clear.brief': ({ from, to }, { keep, frame }) => {
    const wrong = kept(from, to, { add: ['note', 'text'], most: 1, touch: frame ? { [frame]: ['w+', 'h+'] } : {} }), fresh = added(from, to)[0], said = at(to, fresh)?.text ?? '';
    if (!said.trim()) return [...wrong, '没写'];
    if (said.split(/[。！？\n]+/).filter((one) => one.trim()).length > 3) wrong.push('不止三句');
    if (frame && !boardKit({ docs: to }).members(frame).includes(fresh)) wrong.push('没放在区里');
    return [...wrong, ...gives(said, keep), ...invented(said, sourceOf(from))];
  },
  'line.short': ({ from, to }, { id, keep }) => {
    const [old, now] = [at(from, id).text, at(to, id)?.text ?? ''];
    return [...kept(from, to, { touch: { [id]: ['text'] } }), ...(long(now) > long(old) * 0.8 ? ['没短两成'] : []), ...gives(now, keep), ...invented(now, old)];
  },
  'line.plain': ({ from, to }, { id, keep }) => {
    const [old, now] = [at(from, id).text, at(to, id)?.text ?? ''], longest = (said) => Math.max(...said.split(/[，。；！？\n]/).map(long));
    return [...kept(from, to, { touch: { [id]: ['text', 'h+'] } }), ...(longest(now) >= longest(old) ? ['最长的一句没短'] : []), ...(long(now) > long(old) * 1.5 ? ['长过一倍半了'] : []), ...gives(now, keep), ...invented(now, old)];
  },
  'line.pick': ({ from, to, panel }, { id, keep }) => {
    const wrong = kept(from, to, {}), choice = panel?.controls?.length === 1 && panel.controls[0];
    if (choice?.kind !== 'choice' || choice.options.length !== 4) return [...wrong, '不是四项的一个选择'];
    const [asIs, ...rest] = choice.options, said = rest.map(({ writes = [] }) => writes[0]?.patch?.text ?? '');
    if (asIs.value !== choice.value || asIs.writes?.length !== 0) wrong.push('头一项不是原样');
    for (const { writes = [] } of rest) if (writes.length !== 1 || writes[0].path !== `elements/${id}` || json(Object.keys(writes[0].patch ?? {})) !== '["text"]') wrong.push('不只改这一张的字');
    if (new Set([at(from, id).text, ...said].map(bare)).size !== 4) wrong.push('有两个说法一样');
    return [...wrong, ...said.flatMap((one) => [...gives(one, keep), ...invented(one, at(from, id).text)])];
  },
  'think.more': ({ from, to }, { ids }) => {
    const fresh = added(from, to), wrong = kept(from, to, { add: [...new Set(ids.map((id) => at(from, id).type))] }), said = fresh.map((id) => at(to, id).text ?? '');
    if (fresh.length < 3 || fresh.length > 5) wrong.push(`加了 ${fresh.length} 个`);
    const old = idsOf(from).map((id) => at(from, id).text ?? '').filter(Boolean);
    said.forEach((one, n) => { if (!one.trim() || [...old, ...said.slice(0, n)].some((other) => alike(one, other) >= 0.6)) wrong.push(`「${one}」不是新的`); });
    return wrong;
  },
  'think.split': ({ from, to }, { id, facts, links = [] }) => {
    const pieces = [id, ...added(from, to)], said = pieces.map((one) => at(to, one)?.text ?? ''), wrong = kept(from, to, { touch: { [id]: ['text', 'h'] }, add: [at(from, id).type] });
    if (pieces.length < 2 || pieces.length > 6) wrong.push(`成了 ${pieces.length} 张`);
    const where = facts.map((keep) => said.flatMap((one, n) => (missing(one, keep).length === 0 ? [n] : [])));
    facts.forEach((keep, n) => { if (where[n].length !== 1) wrong.push(`「${keep.join('、')}」在 ${where[n].length} 张里`); });
    if (new Set(where.flat()).size !== facts.length) wrong.push('两件事还在一张里');
    return [...wrong, ...invented(said.join('\n'), at(from, id).text), ...unlinked(to, links)];
  },
  'photo.redraw': ({ from, to }, { boxes, links }) => {
    const wrong = [...kept(from, to, { add: ['shape', 'arrow', 'text'] }), ...onPicture(from, to)], fresh = added(from, to), shapes = fresh.filter((id) => at(to, id).type === 'shape'), named = (said) => shapes.find((id) => at(to, id).text === said);
    if (json(shapes.map((id) => at(to, id).text).sort()) !== json([...boxes].sort())) wrong.push('框和框里的字对不上');
    if (fresh.filter((id) => at(to, id).type === 'arrow').length !== links.length || !links.every(([a, b]) => joined(to, named(a), named(b)))) wrong.push('谁连谁对不上');
    return wrong;
  },
  'photo.text': ({ from, to }, { lines }) => {
    const said = added(from, to).map((id) => at(to, id)).sort((a, b) => a.y - b.y || a.x - b.x).flatMap((one) => (one.text ?? '').split('\n')).filter((one) => one.trim());
    const wrong = [...kept(from, to, { add: ['text', 'note'] }), ...onPicture(from, to)];
    if (said.length !== lines.length) return [...wrong, `抄了 ${said.length} 行`];
    lines.forEach(({ text: want, exact = [] }, n) => { if (apart(want, said[n]) > 1 || missing(said[n], [...numbers(want), ...exact]).length > 0) wrong.push(`第 ${n + 1} 行抄错了`); });
    return wrong;
  },
  'check.clash': pointed,
  'check.loose': pointed,
  'copy.doc': (done, mark) => [...copied(done, mark), ...gives(done.files?.[0]?.text ?? '', mark.keep), ...invented(done.files?.[0]?.text ?? '', sourceOf(done.from))],
  'copy.todo': (done, mark) => {
    const lines = (done.files?.[0]?.text ?? '').split('\n').filter((one) => /^\s*- \[ \] /.test(one)), wrong = copied(done, mark);
    if (lines.length !== mark.tasks.length) wrong.push(`列了 ${lines.length} 条`);
    for (const task of mark.tasks) if (!lines.some((one) => missing(one, task).length === 0)) wrong.push(`「${task.join('、')}」没对上`);
    for (const chat of mark.chat) if (lines.some((one) => one.includes(chat))) wrong.push(`「${chat}」不是要做的事`);
    return wrong;
  },
  see: ({ from, to, points = [] }) => [...kept(from, to, {}), ...(points.length > 3 ? ['指了三处以上'] : []), ...(points.some(({ say, choices = [] }) => !say?.trim() || choices.length < 2 || choices.at(-1) !== '就这样') ? ['没给现成答法'] : [])],
};
export const judged = Object.keys(JUDGES);
export const judge = (id, done, mark = {}) => JUDGES[id](done, mark);

/** 「给我几颗旋钮」：某一组取值改出来的那一份，管得到的之外只许被推开、分区只许撑大，字和箭头两头不变。`touch`：说着的那几件准改的字段。 */
export function judgeDials({ from, to }, { touch }) {
  const wrong = [];
  for (const id of new Set([...idsOf(from), ...idsOf(to)])) {
    const [old, now] = [at(from, id), at(to, id)];
    if (!old || !now) { wrong.push(`${id} 多了或没了`); continue; }
    for (const key of new Set([...Object.keys(old), ...Object.keys(now)])) {
      if (json(old[key]) === json(now[key])) continue;
      const may = ['x', 'y', ...(touch[id] ?? [])].includes(key) || (old.type === 'container' && ['w', 'h'].includes(key) && now[key] >= old[key]);
      if (old.locked || !may) wrong.push(`${id} 的 ${key} 动了`);
    }
  }
  return wrong;
}
