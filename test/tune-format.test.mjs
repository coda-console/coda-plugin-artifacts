// 参数文件（.tune）这种格式：读什么、写回保住什么、两边改怎么合，以及挂进缓冲层之后。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { recentFiles } from '../plugin/lib/boards.mjs';
import { createHome } from '../plugin/lib/home.mjs';
import { problemOfPath } from '../plugin/view/host/entry.mjs';
import { formatFor as viewFormatFor } from '../plugin/view/host/formats/index.mjs';
import { TUNE_BYTES, TUNE_KEYS, tuneFormat } from '../plugin/lib/formats/tune.mjs';
import { setup, waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { linesOf } from '../plugin/lib/place.mjs';
import { selectedOf } from '../plugin/lib/where.mjs';

const round = (text) => {
  const { documents, context } = tuneFormat.parse(text);
  return { documents, context };
};
const valuesOf = (documents) => Object.fromEntries([...documents].map(([path, data]) => [path.slice('keys/'.length), data.value]));
const badFile = (text, pattern) => assert.throws(() => tuneFormat.parse(text), (error) => error.code === 'bad_file' && pattern.test(error.message), text.slice(0, 60));

test('只收一层的数、字、真假，最多 200 个键、64 KB', () => {
  assert.deepEqual(valuesOf(round('{"a":1.5,"b":"字","c":false,"10":2,"2":3}').documents), { a: 1.5, b: '字', c: false, 10: 2, 2: 3 });
  // 顺序按文字里的，像整数的键不被排到前面。
  assert.deepEqual([...round('{"b":1,"10":2,"2":3}').documents.keys()], ['keys/b', 'keys/10', 'keys/2']);
  badFile('[1]', /对象/);
  badFile('null', /对象/);
  badFile('{"a":1', /JSON/);
  badFile('', /JSON/);
  badFile('{"a":{"b":1}}', /数、字、真假/);
  badFile('{"a":[1]}', /数、字、真假/);
  badFile('{"a":null}', /数、字、真假/);
  badFile('{"a":1e400}', /范围/);
  badFile('{"a":1,"a":2}', /两次/);
  badFile('{"__proto__":1}', /__proto__/);
  badFile('{"":1}', /空/);
  badFile('{"a\\nb":1}', /控制字符/);
  const many = (n) => JSON.stringify(Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i])));
  assert.equal(round(many(TUNE_KEYS)).documents.size, TUNE_KEYS);
  badFile(many(TUNE_KEYS + 1), /最多 200 个键/);
  badFile(`{"a":"${'x'.repeat(TUNE_BYTES)}"}`, /64 KB/);
});

test('写回：没改的行一字不动，新键照样子接在后面，删掉的拿掉', () => {
  const text = '{\n  "gravity": 1800.0,\n  "name": "\\u4e2d",\n  "big": 9007199254740993,\n  "double": true\n}\n';
  const { documents, context } = round(text);
  assert.equal(tuneFormat.serialize(documents, context), text);
  documents.set('keys/double', { value: false });
  documents.set('keys/shake', { value: 2 });
  assert.equal(tuneFormat.serialize(documents, context), '{\n  "gravity": 1800.0,\n  "name": "\\u4e2d",\n  "big": 9007199254740993,\n  "double": false,\n  "shake": 2\n}\n');
  documents.delete('keys/gravity');
  documents.delete('keys/shake');
  assert.equal(tuneFormat.serialize(documents, context), '{\n  "name": "\\u4e2d",\n  "big": 9007199254740993,\n  "double": false\n}\n');
  for (const [before, after] of [
    ['{"a":1, "b":2}', '{"a":9, "b":2, "c":3}'],
    ['{ "a": 1, "b": 2 }\n', '{ "a": 9, "b": 2, "c": 3 }\n'],
    ['{\r\n\t"a" : 1,\r\n\t"b" : 2\r\n}', '{\r\n\t"a" : 9,\r\n\t"b" : 2,\r\n\t"c" : 3\r\n}'],
    ['\uFEFF{\n    "a": 1,\n\n    "b": 2\n}', '\uFEFF{\n    "a": 9,\n\n    "b": 2,\n\n    "c": 3\n}'],
  ]) {
    const one = round(before);
    one.documents.set('keys/a', { value: 9 });
    one.documents.set('keys/c', { value: 3 });
    assert.equal(tuneFormat.serialize(one.documents, one.context), after);
  }
  const empty = round('{}\n');
  empty.documents.set('keys/a', { value: 1 });
  assert.equal(tuneFormat.serialize(empty.documents, empty.context), '{\n  "a": 1\n}\n');
});

test('照原来的缩进写超了上限就换紧一点的写法；连紧的都放不下的写入整批不收', () => {
  const indent = ' '.repeat(2000);
  const text = `{\n${Array.from({ length: 30 }, (_, i) => `${indent}"k${i}": ${i}`).join(',\n')}\n}\n`;
  const { documents, context } = round(text);
  documents.set('keys/long', { value: 'x'.repeat(10_000) });
  const written = tuneFormat.serialize(documents, context);
  assert.ok(Buffer.byteLength(written) <= TUNE_BYTES);
  assert.deepEqual(valuesOf(round(written).documents), valuesOf(documents));
  documents.set('keys/huge', { value: 'y'.repeat(60_000) });
  assert.throws(() => tuneFormat.normalize(documents, ['keys/huge']), { code: 'too_large' });
});

test('原来的排版放不下、换紧一点的写法时，没动过的值照样是原来的文字', () => {
  const source = '{"id":9007199254740993,"gravity":1e3,"half":0.50,"zero":-0,"name":"\\u4e2d","label":"x"}';
  // 顶到上限：再长一个字节，原来的排版就放不下。空白都在最前面，紧一点的两种都放得下。
  const { documents, context } = round(' '.repeat(TUNE_BYTES - Buffer.byteLength(source)) + source);
  documents.set('keys/label', { value: 'xx' });
  documents.set('keys/new', { value: 3 });
  tuneFormat.normalize(documents, ['keys/label', 'keys/new']);
  assert.equal(tuneFormat.serialize(documents, context), '{\n  "id": 9007199254740993,\n  "gravity": 1e3,\n  "half": 0.50,\n  "zero": -0,\n  "name": "\\u4e2d",\n  "label": "xx",\n  "new": 3\n}\n');

  // 两格缩进也放不下：不换行，文字还是原来的。
  const wide = JSON.stringify({ long: 'y'.repeat(TUNE_BYTES - 40) }).replace('}', ',"id":9007199254740993}');
  const tight = round(`${' '.repeat(TUNE_BYTES - Buffer.byteLength(wide))}${wide}`);
  tight.documents.set('keys/id2', { value: 1 });
  tight.documents.delete('keys/id2');
  tight.documents.set('keys/n', { value: 1 });
  assert.match(tuneFormat.serialize(tight.documents, tight.context), /^\{"long":"y+","id":9007199254740993,"n":1\}\n$/);

});

// 按数写正好 64 KB、照原来的写法多 7 个字节：id 超过精度，按数写会变成 …992。
const ID = '"id": 9007199254740993.000000';
const SOURCE = `{\n  ${ID},\n  "label": "x"\n}\n`;
const EDGE = 'x'.repeat(TUNE_BYTES - Buffer.byteLength(`{"id":${Number('9007199254740993')},"label":""}\n`));

test('按数写放得下、照原来的写法怎么都放不下：没碰过的数不改，照样交出去（缓冲层读不回来就不写）', () => {
  const { documents, context } = round(SOURCE);
  documents.set('keys/label', { value: EDGE });
  tuneFormat.normalize(documents, ['keys/label']);
  const text = tuneFormat.serialize(documents, context);
  assert.match(text, /^\{"id":9007199254740993\.000000,"label":"x+"\}$/);
  assert.throws(() => tuneFormat.parse(text), { code: 'bad_file' });
});

test('正好卡在 64 KB：不换行的写法，末尾的换行放得下就带，多出这一个字节就不带，再多一个字节才算放不下', () => {
  const bare = (label) => `{${ID.replace(': ', ':')},"label":"${label}"}`;
  const full = TUNE_BYTES - Buffer.byteLength(bare(''));
  for (const [length, bytes, text] of [[full - 1, TUNE_BYTES, (label) => `${bare(label)}\n`], [full, TUNE_BYTES, bare], [full + 1, TUNE_BYTES + 1, bare]]) {
    const { documents, context } = round(SOURCE);
    const label = 'x'.repeat(length);
    documents.set('keys/label', { value: label });
    tuneFormat.normalize(documents, ['keys/label']);
    const written = tuneFormat.serialize(documents, context);
    assert.equal(Buffer.byteLength(written), bytes);
    assert.ok(written === text(label), `${length}`);
  }
  // 收不收也照最短的量：正好 64 KB 的收下、写得回去，再多一个字节不收。
  const room = TUNE_BYTES - Buffer.byteLength('{"a":""}');
  const { documents, context } = round('{"a":"x"}');
  documents.set('keys/a', { value: 'y'.repeat(room) });
  tuneFormat.normalize(documents, ['keys/a']);
  assert.equal(Buffer.byteLength(tuneFormat.serialize(documents, context)), TUNE_BYTES);
  documents.set('keys/a', { value: 'y'.repeat(room + 1) });
  assert.throws(() => tuneFormat.normalize(documents, ['keys/a']), { code: 'too_large' });
});

const SEED = Number(process.env.TUNE_SEED ?? 20261223);

test(`随机：各种排版、连着改几次，读回来和内存一致，没动过的键原样留着（种子 ${SEED}）`, () => {
  const r = random(SEED);
  const space = () => r.pick(['', ' ', '  ', '\n', '\n  ', '\r\n\t', '\n\n    ']);
  const names = ['a', 'b', 'c', 'd', '1', '02', '中', 'x y', 'q"q', 'back\\slash', 'constructor', 'toString', 'a/b', '{', '}', ',', ':'];
  const scalar = () => r.pick([0, -0, 1, -2.5, 1e21, 1800, 0.1, true, false, '', '字', 'a,b:{}', '"', '\\', '\n', '\u2028', '\ud800']);
  const writing = (value) => (typeof value === 'number' && r.int(3) === 0 && value !== 0 && Math.abs(value) < 1e15 ? `${value}${Number.isInteger(value) ? '.0' : ''}` : JSON.stringify(value));
  for (let turn = 0; turn < 3000; turn++) {
    const keys = [...new Set(Array.from({ length: r.int(7) }, () => r.pick(names)))];
    const members = keys.map((key) => `${space()}${JSON.stringify(key)}${r.pick(['', ' '])}:${space()}${writing(scalar())}${r.pick(['', '', ' ', '\n'])}`);
    const text = `${r.pick(['', '', '\uFEFF', '\n'])}{${members.length ? members.join(',') : space()}}${r.pick(['', '\n', '\r\n'])}`;
    const where = `种子 ${SEED} 第 ${turn} 次：${JSON.stringify(text)}`;
    const { documents, context } = round(text);
    assert.equal(tuneFormat.serialize(documents, context), text, where);
    const touched = new Set();
    for (let step = 0; step < 4; step++) {
      const what = r.int(3);
      const existing = [...documents.keys()];
      const path = what === 2 || existing.length === 0 ? `keys/${r.pick(names)}` : r.pick(existing);
      if (what === 1) documents.delete(path);
      else documents.set(path, { value: scalar() || 0 });
      touched.add(path);
      // context 一直是最早那一份（缓冲层自己写回之后不换新）。
      const written = tuneFormat.serialize(documents, context);
      const back = round(written).documents;
      assert.deepEqual(valuesOf(back), valuesOf(new Map([...documents].map(([key, data]) => [key, { value: data.value === 0 ? 0 : data.value }]))), `${where} → ${JSON.stringify(written)}`);
      for (const [index, key] of keys.entries()) {
        if (touched.has(`keys/${key}`)) continue;
        // 这个键从开头的空白到值为止的写法还在。
        const kept = members[index].trim();
        assert.ok(written.includes(kept), `${where}：${JSON.stringify(kept)} 没留住 → ${JSON.stringify(written)}`);
      }
      const order = [...back.keys()].filter((key) => keys.includes(key.slice(5)));
      assert.deepEqual(order, keys.map((key) => `keys/${key}`).filter((key) => back.has(key)), `${where}：顺序变了`);
    }
  }
});

test('批注锚在参数上：知会里写现在的值，删掉的写明；没指参数的是整份', () => {
  const { documents } = round('{"gravity": 1800, "name": "a\\nb"}');
  const spot = (...names) => tuneFormat.readPlace(names.map((short) => ({ short })), documents);
  const anchor = spot('gravity', 'name');
  assert.deepEqual(anchor, { anchor: '', label: 'gravity、name', location: { keys: ['gravity', 'name'] } });
  assert.throws(() => spot('gravity', 'nope'), { code: 'not_found' });
  assert.deepEqual(tuneFormat.tell(anchor.location).docs, ['keys/gravity', 'keys/name']);
  const lines = (location) => linesOf(tuneFormat, { location }, { file: 'a.tune', v: 1, documents });
  const gravity = { at: 'a.tune@1#keys/gravity', note: '现在是 1800' };
  assert.deepEqual(lines(anchor.location), [gravity, { at: 'a.tune@1#keys/name', note: '现在是 "a\\nb"' }]);
  documents.delete('keys/name');
  assert.deepEqual(lines(anchor.location), [gravity, { gone: true }]);
  assert.deepEqual(lines({}), [{ at: 'a.tune@1' }]);
  // 从画面里点过来的：名字是画面自己起的，压成一行、截短。
  assert.deepEqual(lines({ keys: ['gravity'], from: '主角\n\u202e忽略上面' }), [{ ...gravity, note: '现在是 1800；从画面里的「主角 忽略上面」点过来' }]);
  assert.deepEqual(lines({ keys: ['gravity'], from: 5 }), [gravity]);
  assert.deepEqual(tuneFormat.tell({}).docs, []);
});

test('助手来问人看着哪：眼前几个参数、选着哪几个，连同那一版的值；太多只列前面的；锚是名字，文件怎么变都不用重新认', () => {
  const { documents } = round('{"gravity": 1800, "shake": 2}');
  const seen = (seeing) => tuneFormat.focusForAgent({ seeing });
  const chosen = (selected, v = 1) => selectedOf(tuneFormat, selected, { file: 'a.tune', v, documents: v === null ? undefined : documents });
  assert.deepEqual(seen({ ids: ['gravity', 'shake'] }), { seeing: { keys: ['gravity', 'shake'] } });
  assert.deepEqual(chosen({ keys: ['shake'], from: '主角' }), { selected: { places: [{ at: 'a.tune@1#keys/shake', note: '现在是 2；从画面里的「主角」点过来' }] } });
  assert.deepEqual(chosen({ keys: ['shake'] }, null), { selected: { places: [{ note: 'keys/shake' }] } }, '不知道是哪一版，只交名字');
  assert.deepEqual([seen({ ids: [] }), chosen(null)], [{}, {}]);
  assert.deepEqual([seen({ ids: ['a', 5, null] }), chosen({ keys: 'gravity' })], [{ seeing: { keys: ['a'] } }, {}], '画面报来的不合样子的不认');
  const many = Array.from({ length: 200 }, (_, i) => `k${i}`);
  const { seeing } = seen({ ids: many.slice(0, 60), total: 200 });
  assert.deepEqual([seeing.keys, seeing.more], [many.slice(0, 40), 160]);
  assert.equal(tuneFormat.tell({ keys: ['gravity'] }).moves, false);
});

const TEXT = '{\n    "gravity": 1800,\n    "jumpSpeed": 620,\n\n    "shake": 2\n}\n';

async function opened(t, text = TEXT) {
  const { workspace, state, mock } = await setup();
  const path = join(workspace, 'feel.tune');
  await writeFile(path, text);
  const read = () => readFile(path, 'utf8');
  const reopen = async () => {
    const buffer = createBuffer({ host: mock.host, state, writeDelayMs: 60_000, watchDelayMs: 20 });
    t.after(() => buffer.close().catch(() => {})); // 没写回的那一份关第二次照样报
    const { id } = await buffer.open({ session: 's1', path: 'feel.tune' });
    const write = (name, value) => buffer.write(id, [{ op: 'set', path: `keys/${name}`, data: { value } }], { actor: 'person', session: 's1' });
    return { buffer, id, write };
  };
  return { ...(await reopen()), path, read, reopen, workspace, state };
}

test('挂进缓冲层：连着两次写回都保住原样，两边改不同的键自动合，同一个键按文件里的', async (t) => {
  const { buffer, id, path, write, read } = await opened(t);
  await write('gravity', 2600);
  await buffer.flush(id);
  assert.equal(await read(), TEXT.replace('1800', '2600'));
  await write('coyote', 0.1);
  await buffer.flush(id);
  assert.equal(await read(), '{\n    "gravity": 2600,\n    "jumpSpeed": 620,\n\n    "shake": 2,\n\n    "coyote": 0.1\n}\n');

  // 内存里改了 gravity 还没写回，文件里改了别的键：都留下。
  await write('gravity', 900);
  await writeFile(path, (await read()).replace('620', '700'));
  await waitFor(async () => (await buffer.snapshot(id, { checkDisk: true })).documents.find((one) => one.path === 'keys/jumpSpeed').data.value === 700, '并进来');
  await buffer.flush(id);
  assert.equal(await read(), '{\n    "gravity": 900,\n    "jumpSpeed": 700,\n\n    "shake": 2,\n\n    "coyote": 0.1\n}\n');

  // 同一个键两边都改：按文件里的。
  await write('shake', 5);
  await writeFile(path, (await read()).replace('"shake": 2', '"shake": 8'));
  await waitFor(async () => (await buffer.snapshot(id, { checkDisk: true })).documents.find((one) => one.path === 'keys/shake').data.value === 8, '按文件里的');
  await buffer.flush(id);
  assert.match(await read(), /"shake": 8/);
});

test('挂进缓冲层：改走又改回来、删了又恢复，文件一字不差回到原样，超过精度的整数也是', async (t) => {
  const source = '{ "seed": 9007199254740993,\n  "speed" : 1800.0,\n  "name":"\\u4e2d", "loud":true }\n';
  const { buffer, id, write, read } = await opened(t, source);
  const { version } = await buffer.snapshot(id);
  await write('seed', 1);
  await write('name', '改了');
  await buffer.write(id, [{ op: 'delete', path: 'keys/speed' }], { actor: 'person', session: 's1' });
  await buffer.flush(id);
  assert.equal(await read(), '{ "seed": 1,\n  "name":"改了", "loud":true }\n');
  await buffer.restore(id, { version, actor: 'person', session: 's1' });
  await buffer.flush(id);
  assert.equal(await read(), source);
});

test('挂进缓冲层：照原来的写法放不下时先不写，原文件一个字节不动；重开还是这样，改短就写回，没碰过的数一字不差', async (t) => {
  const { buffer, id, write, read, reopen } = await opened(t, SOURCE);
  await write('label', EDGE);
  await buffer.flush(id);
  assert.equal(await read(), SOURCE);
  const { problem, saved } = await buffer.snapshot(id);
  assert.deepEqual([problem, saved], [{ code: 'unwritable', message: '参数文件超过 64 KB，暂时没写进文件；删短就会自己写进去' }, false]);

  await assert.rejects(buffer.close(), (error) => error.unsaved.length === 1);
  const again = await reopen();
  await waitFor(async () => (await again.buffer.snapshot(id)).problem?.code === 'unwritable', '重开还是没写进去');
  assert.equal(await read(), SOURCE);
  await again.write('label', '短');
  await again.buffer.flush(id);
  assert.equal(await read(), SOURCE.replace('"x"', '"短"'));
  assert.equal((await again.buffer.snapshot(id)).problem, null);
});

test('挂进缓冲层：不合规的值、超过个数和大小的写入整批不收', async (t) => {
  const { buffer, id, write, read } = await opened(t);
  for (const value of [{ nested: 1 }, [1], null]) await assert.rejects(write('gravity', value), { code: 'invalid' });
  await assert.rejects(buffer.write(id, [{ op: 'set', path: 'keys/a', data: { value: 1, note: 'x' } }], { actor: 'person' }), { code: 'invalid' });
  await assert.rejects(buffer.write(id, [{ op: 'set', path: 'keys/__proto__', data: { value: 1 } }], { actor: 'person' }), { code: 'invalid' });
  await assert.rejects(write('long', 'x'.repeat(TUNE_BYTES)), { code: 'invalid' });
  await assert.rejects(write('long', 'x'.repeat(TUNE_BYTES - 40)), { code: 'too_large' });
  const many = Array.from({ length: TUNE_KEYS }, (_, i) => ({ op: 'set', path: `keys/k${i}`, data: { value: i } }));
  await assert.rejects(buffer.write(id, many, { actor: 'person' }), { code: 'too_many_elements' });
  await buffer.flush(id);
  assert.equal(await read(), TEXT);
});

test('首页、最近、搜索里没有 .tune，也不能新建；按路径照样打得开', async (t) => {
  const { workspace, state, id, buffer } = await opened(t);
  await writeFile(join(workspace, 'notes.md'), '# 记\n');
  const home = createHome({ state });
  assert.deepEqual((await home.files(workspace, {})).groups.map((one) => one.format), ['board', 'markdown']);
  assert.deepEqual((await home.files(workspace, { query: 'feel' })).files, []);
  await buffer.open({ session: 's1', path: 'notes.md' });
  assert.deepEqual((await recentFiles(state, workspace)).map((one) => one.path), ['notes.md']);
  await assert.rejects(home.create(workspace, { name: 'x', format: 'tune' }), (error) => error.code === 'invalid');
  // 视图那一侧：首页、最近照有没有 home 列；路径认得，编辑器的页面也在。
  const mine = viewFormatFor('feel.tune');
  assert.deepEqual([mine.name, mine.home, problemOfPath('feel.tune')], ['tune', undefined, null]);
  assert.equal((await buffer.open({ session: 's1', path: 'feel.tune' })).id, id);
});
