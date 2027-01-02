// 「请助手做」三维的每个词一道考题：照技能 three-d 的 references/asks.md 里那一行写法，经技能自带的脚本算、经真的工具写进去，量文件里的数。
// 词表（editor-kit/src/ask/model.ts）、做法（asks.md）、考题三处对得上，少一处就红。眼下有没有用（lib/three-d/useful.mjs）也在这里。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createAsks, MODEL_ASKS } from '../plugin/lib/oa/asks.mjs';
import { threeDFormatOn } from '../plugin/lib/formats/three-d.mjs';
import { hsl } from '../plugin/lib/proposal/kits/color.mjs';
import { threeDKit } from '../plugin/lib/proposal/kits/three-d.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { deskFor } from '../plugin/lib/three-d/desk.mjs';
import { kindOf, useful } from '../plugin/lib/three-d/useful.mjs';
import { filled, judge, measure, sections } from './support/three-d-asks.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';
import { partNamed } from './support/three-d-bench.mjs';
import { skip } from './support/three-d-draw.mjs';
import { env } from './support/three-d-env.mjs';
import { vases } from './support/three-d-vases.mjs';

const run = promisify(execFile), SCRIPT = fileURLToPath(new URL('../plugin/skills/three-d/scripts/kit.mjs', import.meta.url));
const { all } = createAsks(MODEL_ASKS), byId = new Map(all.map((one) => [one.id, one])), ROW = ['花瓶 甲', '花瓶 乙', '花瓶 丙'];
// 等待排在头一条测试前面：登记过测试以后再等，跑完头一条就收场了。
const file = 'a.glb', desk = deskFor(mockCoda({ state: await tempDir() }).host), format = threeDFormatOn(desk);
after(() => desk.close());
/** 每个词说着哪几件；`before`：开考前先弄成那样。 */
const EXAMS = {
  'color.match': { on: ROW }, 'color.darker': { on: ['花瓶 甲'] }, 'color.lighter': { on: ['花瓶 乙'] }, 'color.vivid': { on: ROW }, 'color.muted': { on: ['花瓶 乙'] }, 'color.pick': { on: ['花瓶 丙'], values: { color: '#3f6b4f' } },
  'finish.metal': { on: ['花瓶 甲'] }, 'finish.gloss': { on: ['花瓶 乙'] }, 'finish.matte': { on: ['杯子'] },
  'size.bigger': { on: ['花瓶 乙'] }, 'size.smaller': { on: ['花瓶 乙', '碗'] },
  'place.upright': { on: ['花瓶 丙'], before: { rotate: [0, 0, 24] } }, 'place.settle': { on: ['杯子'] },
  'place.row': { on: ROW }, 'place.closer': { on: ROW }, 'place.apart': { on: ROW },
};

test('词表、做法、考题对得上：每个词有一段做法、一道考题，反过来也是；要留旋钮的写了旋钮', () => {
  assert.deepEqual(Object.keys(EXAMS).sort(), all.map(({ id }) => id).sort());
  for (const one of all) {
    const recipe = sections.get(one.rowTitle)?.get(one.title);
    assert.ok(recipe?.code, `${one.id} 没有做法`);
    assert.equal(Boolean(recipe.knob), one.back === 'dial', `${one.id} 的旋钮`);
  }
  assert.deepEqual([...sections].flatMap(([row, parts]) => [...parts.keys()].map((title) => `${row}·${title}`)).sort(), all.map((one) => `${one.rowTitle}·${one.title}`).sort());
});

/** 摆好一道题：→ { e, paths, from, ref, read() }。 */
async function open(t, { on, before }) {
  const e = await env(t, { [file]: vases() }, { format });
  await e.open(file);
  const ref = await measure(await e.disk(file)), paths = on.map((name) => partNamed(ref.table, name));
  const read = () => e.call('read', { file, ids: paths });
  const disk = async () => { await e.buffer.flush(e.id(file)); return measure(await e.disk(file)); };
  const write = async (writes) => { const done = await e.call('write', { file, writes }); assert.equal(done.written, true, JSON.stringify(done)); };
  if (before) await write((await read()).parts.map(({ hash }, n) => ({ op: 'update', path: paths[n], patch: before, ifMatch: hash })));
  return { e, paths, ref, from: await disk(), read, disk, write };
}
const { code: SETTLE } = sections.get('摆放').get('放稳');
async function exam(t, id, change = (code) => code) {
  const stage = await open(t, EXAMS[id]), { paths, ref, from, read, disk, write } = stage, { rowTitle, title } = byId.get(id), { code, knob } = sections.get(rowTitle).get(title);
  const { trial, parts } = await read(), gap = code === SETTLE ? parts[0].under.gap : undefined, values = EXAMS[id].values;
  const line = filled(change(code), paths, { gap }).replaceAll('inputs.color', JSON.stringify(values?.color));
  const { stdout } = await run(process.execPath, [SCRIPT, trial, line]);
  await write(JSON.parse(stdout.split('\n', 1)[0]));
  const to = await disk();
  return { ...stage, to, knob, wrong: judge(id, { paths, from, to, given: { ref } }) };
}

for (const { id, rowTitle, title, back } of all) {
  test(`${rowTitle}·${title}`, { skip }, async (t) => {
    const { wrong, knob, paths, e } = await exam(t, id);
    assert.deepEqual(wrong, []);
    if (back !== 'dial') return;
    // 旋钮停着什么都不变；拖到两头各是一个样，说着的几件以外一件不动。
    const docs = await e.documents(file), kit = threeDKit({ docs, boxes: (await measure(await e.disk(file))) && await boxesOf(e, paths) });
    const at = (value) => kit.settle(new Function('kit', 'inputs', `return (${filled(knob.code, paths)}\n);`)(kit, { [knob.id]: value }));
    assert.deepEqual(at(knob.value), [], '停着就改了');
    const [low, high] = [at(knob.min), at(knob.max)];
    assert.ok(low.length > 0 && high.length > 0);
    assert.notDeepEqual(low, high);
  });
}
/** 页面喂给旋钮的外形：和助手读到的 `trial` 是同一份。 */
async function boxesOf(e, paths) {
  const { readFile } = await import('node:fs/promises'), { trial } = await e.call('read', { file, ids: paths });
  return JSON.parse(await readFile(JSON.parse(await readFile(trial, 'utf8')).boxes, 'utf8'));
}

test('亮面一点：换得了的每一种料都照做，自带质感图的也一样（数是乘在图上的）', async () => {
  const { table: made } = await measure(vases()), path = partNamed(made, '杯子'), plain = made.get(path).looks[0], docs = new Map([...made, [path, { ...made.get(path), looks: [plain, { ...plain, pic: 'x', metal: 1 }] }]]);
  const { code, knob } = sections.get('质感').get('亮面一点'), kit = threeDKit({ docs, boxes: {} });
  const touched = (line, inputs) => kit.settle(new Function('kit', 'inputs', `return (${filled(line, [path])}\n);`)(kit, inputs)).map(({ patch }) => Object.keys(patch.paint));
  assert.deepEqual([touched(code), touched(knob.code, { rough: knob.min }), touched(knob.code, { rough: knob.max })], [[['0', '1']], [['0', '1']], [['0', '1']]]);
});

test('更素：每种料各看各的，本来就淡的少减一点', async () => {
  const { table: made } = await measure(vases()), path = partNamed(made, '杯子'), plain = made.get(path).looks[0], [body, rim] = ['#1f6fd1', '#b89b5e'];
  const docs = new Map([...made, [path, { ...made.get(path), looks: [body, rim].map((color) => ({ ...plain, color })) }]]), kit = threeDKit({ docs, boxes: {} });
  const [{ patch }] = kit.settle(new Function('kit', `return (${filled(sections.get('颜色').get('更素').code, [path])}\n);`)(kit)), less = (from, k) => hsl(from).s - hsl(patch.paint[k].color).s;
  assert.ok(Math.abs(less(body, 0) - 0.35) < 0.02 && Math.abs(less(rim, 1) - 0.2) < 0.02, JSON.stringify(patch));
});

test('说的是整个模型：带 ids 读 model 也有 trial，那一行先原样交给 look 看、再原样写，灰的、带花纹的不碰', { skip }, async (t) => {
  const e = await env(t, { [file]: vases() }, { format });
  await e.open(file);
  const from = await measure(await e.disk(file)), read = await e.call('read', { file, ids: ['model'] });
  assert.deepEqual([read.missing, read.parts, typeof read.trial], [undefined, [], 'string']);
  const { stdout } = await run(process.execPath, [SCRIPT, read.trial, filled(sections.get('颜色').get('更鲜').code, ['model'])]);
  const [line] = stdout.split('\n', 1), look = async (more) => Buffer.from(await (await e.mock.openStream(ARTIFACT_KIND, 'look', { file, ...more }, 's1')).arrayBuffer());
  assert.ok(!(await look({ writes: line })).equals(await look({})));
  assert.equal((await e.call('write', { file, writes: JSON.parse(line) })).written, true);
  await e.buffer.flush(e.id(file));
  assert.deepEqual(judge('color.vivid', { paths: ['model'], from, to: await measure(await e.disk(file)) }), []);
});

// 每一行故意写坏一处，考题要红：不然是尺子没在量。
const BAD = [
  ['color.darker', '只动了一点', (code) => code.replace('0.3', '0.02')],
  ['color.darker', '压成一团黑', (code) => code.replace('0.3', '0.9')],
  ['color.lighter', '反了', (code) => code.replace('0.12', '-0.12')],
  ['color.vivid', '顺手动了明暗', (code) => code.replace('{ s: 0.25 }', '{ s: 0.25, l: 0.2 }')],
  ['color.muted', '成灰的了', (code) => code.replace('-0.35', '-1')],
  ['color.match', '换成了一种谁都不是的颜色', () => "kit.dress([12, 13, 14], () => ({ color: '#123456', rough: 0.5, metal: 0 }))"],
  ['color.match', '瓶口也抹成了瓶身的颜色', () => "kit.dress([13, 14], () => ({ color: kit.get(FIRST, 'looks.0.color'), rough: kit.get(FIRST, 'looks.0.rough'), metal: 0 }))"],
  ['finish.metal', '没提亮面，像铅', (code) => code.replace('Math.min(look.rough, 0.35)', '0.9')],
  ['finish.gloss', '顺手改了颜色', (code) => code.replace('{ rough', "{ color: '#ffffff', rough")],
  ['finish.matte', '反了', (code) => code.replace('+ 0.45', '- 0.3')],
  ['size.bigger', '没管底，陷进桌子里', () => 'kit.set(12, { scale: 1.15 })'],
  ['size.smaller', '放大了', (code) => code.replace('0.87', '1.2')],
  ['place.upright', '转过了头', () => "kit.turn(12, 'z', -48)"],
  ['place.upright', '底照歪着时那么高，陷进桌子里', (code) => `[...${code}, ...kit.move(12, [0, -0.02, 0])]`],
  ['place.settle', '反了，更高了', (code) => code.replace('-0.05', '0.05')],
  ['place.row', '只对齐没匀开', (code) => code.replace(/, \.\.\.kit\.gather\(.+?\)\]/, ']')],
  ['place.closer', '叠在一起了', (code) => code.replace(/kit\.gap\(.+?\) \* 0\.3/, '-0.05')],
  ['place.apart', '几乎没动', (code) => code.replace('* 2', '* 1.05')],
  ['place.apart', '连桌子一起挪了', (code) => `[...${code}, ...kit.move(TABLE, [0.1, 0, 0])]`],
];
for (const [id, why, change] of BAD) {
  test(`写坏了考得出来：${id}，${why}`, { skip }, async (t) => {
    const { table: made } = await measure(vases()), table = partNamed(made, '桌子').slice(6), first = partNamed(made, '花瓶 甲').slice(6);
    assert.notDeepEqual((await exam(t, id, (code) => { const bad = change(code).replace('TABLE', table).replaceAll('FIRST', first); assert.notEqual(bad, code); return bad; })).wrong, []);
  });
}
test('每一行都有一道写坏的', () => assert.deepEqual([...new Set(BAD.map(([id]) => id.split('.')[0]))].sort(), MODEL_ASKS.map(({ name }) => name).sort()));

// ---- 眼下有没有用 ----
/** 一张零件表：整个模型底下几件，`up` 是归哪一件。 */
const table = (parts, model = {}) => new Map([['model', { at: 0, up: null, ...model }], ...parts.map((one, n) => [`parts/${n}`, { name: `件 ${n}`, at: n, up: null, looks: [], ...one }])]);
const look = (color, more = {}) => ({ looks: [{ color, rough: 0.5, metal: 0, ...more }] });
const LOOK_IDS = ['color.darker', 'color.lighter', 'color.vivid', 'color.muted', 'color.pick', 'finish.metal', 'finish.gloss', 'finish.matte'];
const usefulOf = (parts, paths, ids = LOOK_IDS, model) => ids.filter((id) => useful(id, paths, table(parts, model)));

test('料的词：看得出来的才有用；带花纹的染不鲜，灰的调不了浓淡，本来就是金属的做不成金属，玻璃、反光、换不了色的都没用', () => {
  const on = ['parts/0'];
  assert.deepEqual(usefulOf([look('#3366aa')], on), LOOK_IDS);
  assert.deepEqual(usefulOf([look('#3366aa', { pic: 'x' })], on), ['color.darker', 'color.lighter', 'finish.metal', 'finish.gloss', 'finish.matte']);
  assert.deepEqual(usefulOf([look('#ffffff', { pic: 'x', rough: 1, metal: 1 })], on), ['color.darker', 'finish.gloss'], '自带质感图的多半是这样：数是乘在图上的，往亮拨看得出，已经是金属');
  assert.deepEqual(usefulOf([look('#808080')], on).filter((id) => id.startsWith('color')), ['color.darker', 'color.lighter', 'color.pick']);
  assert.deepEqual(usefulOf([look('#0a0a0a', { rough: 0.1, metal: 1 })], on), ['color.lighter', 'color.pick', 'finish.matte']);
  for (const off of [{ ...look('#3366aa', { fixed: 'x' }) }, { ...look('#3366aa'), lacks: ['glass'] }, {}]) assert.deepEqual(usefulOf([off], on), []);
});

test('一半以上的料看得出才算；选一组连底下的一起看；没选就是整个模型', () => {
  const white = look('#ffffff'), blue = look('#3366aa');
  assert.equal(useful('color.lighter', [], table([white, white, blue])), false);
  assert.equal(useful('color.lighter', ['model'], table([white, blue])), true);
  assert.equal(useful('color.lighter', ['parts/0'], table([{}, { ...blue, up: 0 }, white, white])), true);
  assert.deepEqual([kindOf([]), kindOf(['model']), kindOf(['parts/0']), kindOf(['parts/0', 'parts/1'])], ['whole', 'whole', 'part', 'parts']);
});

test('大小、摆放：单挪不了的没用；成排的三件起，谁在谁底下的不算；配套要彼此不一样', () => {
  const blue = look('#3366aa'), red = look('#aa3333'), two = ['parts/0', 'parts/1'], three = [...two, 'parts/2'], places = ['size.bigger', 'size.smaller', 'place.upright', 'place.settle', 'place.row', 'place.closer', 'place.apart'];
  assert.deepEqual(usefulOf([blue, red, blue], ['parts/0'], places), ['size.bigger', 'size.smaller', 'place.settle']);
  assert.deepEqual(usefulOf([blue, red, blue], two, places), ['size.bigger', 'size.smaller', 'place.settle', 'place.closer', 'place.apart']);
  assert.ok(useful('place.row', three, table([blue, red, blue])));
  assert.deepEqual(usefulOf([blue, { ...red, up: 0 }, blue], three, places), ['size.bigger', 'size.smaller', 'place.settle']);
  assert.deepEqual(usefulOf([{ ...blue, carrier: 'x' }], ['parts/0'], places), []);
  assert.equal(useful('color.match', two, table([blue, red])), true);
  assert.equal(useful('color.match', two, table([blue, blue])), false);
  assert.equal(useful('color.match', two, table([blue, look('#aa3333', { pic: 'x' })])), false);
});

test('照人改过的算：转歪了才摆得正，改成最糙的没法更哑', async () => {
  const { table: made } = await measure(vases()), cup = partNamed(made, '杯子'), edited = (edits) => new Map([...made, [cup, { ...made.get(cup), ...edits }]]);
  const both = (docs) => ['place.upright', 'finish.matte'].map((id) => useful(id, [cup], docs));
  assert.deepEqual(both(made), [false, true]);
  assert.deepEqual(both(edited({ rotate: [0, 0, 10], paint: { 0: { rough: 1 } } })), [true, false]);
});

test('件数太多的一个词都没用；选着的件没了也是；不认识的词不拦', () => {
  const ids = all.map(({ id }) => id);
  assert.deepEqual(usefulOf([look('#3366aa')], ['parts/0'], ids, { over: true }), []);
  assert.deepEqual(usefulOf([look('#3366aa')], ['parts/9'], ids), []);
  for (const id of ['see', 'dials']) assert.equal(useful(id, ['parts/9'], table([look('#3366aa')], { over: true })), true, '两颗整的一直用得上');
  assert.equal(useful('color.later', ['parts/0'], table([look('#3366aa')])), true);
});
