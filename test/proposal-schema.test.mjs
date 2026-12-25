// 方案的核对和补全（plugin/lib/proposal/schema.mjs）。重点：compute 只核对大小和语法，从不执行。
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { LIMITS, checkProposal, checkWrites, coerceInputs, defaultInputs, isEnabled, otherValues, readInputs } from '../plugin/lib/proposal/schema.mjs';
import { PLUGIN } from './support/mock-coda.mjs';

const slider = { id: 'gap', kind: 'slider', label: '间距', min: 0, max: 80, value: 18 };
const COMPUTE = 'function (inputs, artifact, kit) { return []; }';
const make = (more = {}) => ({ title: '标题', controls: [slider], compute: COMPUTE, ...more });
const refused = (input, message) => assert.throws(() => checkProposal(input), { code: 'invalid', message });

const ALL = [
  slider,
  { id: 'feel', kind: 'pad', label: '版面', x: { ends: ['紧', '松'] }, y: { ends: ['齐', '散'] }, value: { x: 0.5, y: 0 } },
  { id: 'how', kind: 'choice', label: '排法', look: 'cards', options: [{ value: 'a', label: '甲', note: '说明' }, { value: 'b', label: '乙' }], value: 'a' },
  { id: 'on', kind: 'toggle', label: '开关' },
  { id: 'n', kind: 'stepper', label: '列数', min: 1, max: 5, value: 3 },
  { id: 'c', kind: 'color', label: '颜色', swatches: [{ value: 'blue', label: '蓝' }, { value: 'pink', label: '粉' }], value: 'blue' },
  { id: 'words', kind: 'text', label: '标题文字', maxLength: 4 },
  { id: 'again', kind: 'seed', label: '换一版' },
];

test('补全默认值；核对过的再核对一遍不变', () => {
  const checked = checkProposal(make({ controls: ALL }));
  const byId = Object.fromEntries(checked.controls.map((control) => [control.id, control]));
  assert.equal(byId.gap.step, 0.8);
  assert.equal(byId.on.value, false);
  assert.equal(byId.n.step, 1);
  assert.equal(byId.words.value, '');
  assert.equal(byId.again.value, 0);
  assert.deepEqual(checked.presets, []);
  assert.deepEqual(checkProposal(checked), checked);
  assert.deepEqual(defaultInputs(checked), { gap: 18, feel: { x: 0.5, y: 0 }, how: 'a', on: false, n: 3, c: 'blue', words: '', again: 0 });
});

test('报错写明哪一处', () => {
  refused(make({ controls: [slider, { ...slider, id: 'b', min: 9, max: 9 }] }), 'controls[1]：min 要小于 max');
  refused(make({ controls: [slider, slider] }), /^controls\[1\]\.id：和前面的控件重复/);
  refused(make({ controls: [] }), /^controls：应有 1 到 8 项/);
  refused(make({ controls: Array.from({ length: 9 }, (_, i) => ({ ...slider, id: `s${i}` })) }), /^controls：应有 1 到 8 项/);
  refused(make({ controls: [{ ...slider, kind: 'knob' }] }), /^controls\[0\]\.kind：/);
  refused(make({ controls: [{ ...slider, value: 81 }] }), /^controls\[0\]：value 81 要在/);
  refused(make({ controls: [{ ...slider, mn: 1 }] }), /^controls\[0\]：不认识的字段 mn/);
  refused(make({ controls: [{ ...slider, step: 0 }] }), /^controls\[0\]\.step：/);
  refused(make({ controls: [{ ...slider, min: NaN }] }), /^controls\[0\]\.min：应为有限的数/);
  refused(make({ controls: [{ ...ALL[1], value: { x: 2, y: 0 } }] }), /^controls\[0\]\.value\.x：要在 0 到 1/);
  refused(make({ controls: [{ ...ALL[2], value: 'z' }] }), /^controls\[0\]\.value：/);
  refused(make({ controls: [{ ...ALL[4], value: 1.5 }] }), /^controls\[0\]\.value：应为整数/);
  refused(make({ presets: Array(5).fill({ label: 'x', inputs: {} }) }), /^presets：应有 0 到 4 项/);
  refused(make({ file: 'a.board.json' }), /^方案：不认识的字段 file/);
  refused(make({ title: ' ' }), /^title：/);
});

test('没有 compute：恰好一个 choice、每项带 writes；有 compute 时选项不带 writes', () => {
  const choice = { id: 'how', kind: 'choice', label: '要哪个', value: 'now', options: [{ value: 'now', label: '现在', writes: [] }, { value: 'b', label: '乙', writes: [{ op: 'delete', path: 'elements/a' }] }] };
  const checked = checkProposal({ title: 't', controls: [choice] });
  assert.equal('compute' in checked, false);
  refused({ title: 't', controls: [slider] }, /没有 compute 时，控件要恰好是一个 choice/);
  refused({ title: 't', controls: [choice, slider] }, /恰好是一个 choice/);
  refused({ title: 't', controls: [{ ...choice, options: [choice.options[0], { value: 'b', label: '乙' }] }] }, /^controls\[0\]\.options\[1\]：没有 compute 时，每个选项都要带 writes/);
  refused(make({ controls: [choice] }), /有 compute 时选项不带 writes/);
});

test('改动的写法：不带 ifMatch，只认 set、update、delete，数要有限，最多 200 条', () => {
  const update = { op: 'update', path: 'elements/a', patch: { x: 1, y: undefined, z: null } };
  assert.deepEqual(checkWrites([update]), [{ op: 'update', path: 'elements/a', patch: { x: 1, z: null } }]);
  const bad = (write, message) => assert.throws(() => checkWrites([write]), { code: 'invalid', message });
  bad({ ...update, ifMatch: null }, /writes\[0\]：不认识的字段 ifMatch/);
  bad({ op: 'put', path: 'a' }, /op 应为/);
  bad({ op: 'set', path: 'a' }, /set 要带对象 data/);
  bad({ op: 'delete', path: '' }, /path 应为非空字符串/);
  bad({ op: 'update', path: 'a', patch: { x: NaN } }, /writes\[0\]\.patch\.x：应为有限的数/);
  bad({ op: 'update', path: 'a', patch: { x: new Map() } }, /不是能写进文件的值/);
  assert.equal(checkWrites(Array(200).fill(update)).length, 200);
  assert.throws(() => checkWrites(Array(201).fill(update)), /最多 200 条/);
});

test('compute 只核对语法，任何写法都不执行', () => {
  globalThis.__ran = 0;
  const harmless = [
    'function () { globalThis.__ran += 1; }',
    'function (a = (globalThis.__ran += 1)) { return []; }',
    '(() => { globalThis.__ran += 1; })()',
    // 括号逃逸：在 Worker 里求值时会执行，这里只编译。
    'function () {}), (globalThis.__ran += 1), (function () {}',
    'class { static { globalThis.__ran += 1; } }',
  ];
  for (const compute of harmless) checkProposal(make({ compute }));
  // 想闭掉外层函数跑到外面去的，是语法错。
  refused(make({ compute: '}); globalThis.__ran += 1; ({' }), /^compute：语法错误/);
  assert.equal(globalThis.__ran, 0);
  delete globalThis.__ran;
});

test('compute 的语法错、async、大小；末尾分号照收', () => {
  refused(make({ compute: 'function ( {' }), /^compute：语法错误/);
  refused(make({ compute: 'async function () { return []; }' }), /不能是 async/);
  refused(make({ compute: '' }), /^compute：/);
  refused(make({ compute: 42 }), /^compute：/);
  assert.equal(checkProposal(make({ compute: `${COMPUTE};\n` })).compute, COMPUTE);
  const sized = (bytes) => `function () {/*${'a'.repeat(bytes - 'function () {/**/}'.length)}*/}`;
  checkProposal(make({ compute: sized(LIMITS.computeBytes) }));
  refused(make({ compute: sized(LIMITS.computeBytes + 1) }), /^compute：最大/);
  // 按字节算，不按字符。
  refused(make({ compute: `function () {/*${'汉'.repeat(17000)}*/}` }), /^compute：最大/);
});

test('整个方案不超过 64 KB', () => {
  const writes = (n) => Array.from({ length: n }, (_, i) => ({ op: 'update', path: `elements/a${i}`, patch: { text: '字'.repeat(200) } }));
  const choice = (n) => ({ title: 't', controls: [{ id: 'c', kind: 'choice', label: '选', value: 'a', options: [{ value: 'a', label: '甲', writes: [] }, { value: 'b', label: '乙', writes: writes(n) }] }] });
  checkProposal(choice(20));
  refused(choice(120), /^方案：一共 \d+ 字节/);
});

test('coerceInputs：越界收进范围，类型不对用默认值，不认识的键丢掉', () => {
  const proposal = checkProposal(make({ controls: ALL }));
  assert.deepEqual(coerceInputs(proposal, { gap: 999, feel: { x: -1 }, how: 'z', on: 'yes', n: 2.6, c: 'pink', words: '一二三四五', again: -3, other: 1 }), {
    gap: 80, feel: { x: 0, y: 0 }, how: 'a', on: false, n: 3, c: 'pink', words: '一二三四', again: 0,
  });
  assert.deepEqual(coerceInputs(proposal, null), defaultInputs(proposal));
  assert.equal(coerceInputs(proposal, { words: 'abc😀' }).words, 'abc', '不把一个字符切成两半');
  assert.equal(coerceInputs(proposal, { gap: NaN }).gap, 18);
  // 预设用同一个函数核对。
  const preset = checkProposal(make({ presets: [{ label: '宽', inputs: { gap: 500, nothing: 1 } }] })).presets[0];
  assert.deepEqual(preset, { label: '宽', inputs: { gap: 80 } });
});

test('lib/proposal/ 和白板的路径判断浏览器也能载入：import 到的文件里没有 node: 模块、Buffer、process', async () => {
  const lib = new URL('lib/proposal/', new URL(`file://${PLUGIN}`));
  const queue = (await readdir(lib, { recursive: true })).filter((name) => name.endsWith('.mjs')).map((name) => new URL(name, lib));
  queue.push(new URL('../formats/board-paths.mjs', lib)); // 视图和适配器共用的那一份
  const seen = new Set();
  while (queue.length > 0) {
    const url = queue.pop();
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const code = (await readFile(url, 'utf8')).replace(/^\s*(?:\/\/|\/?\*).*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    assert.doesNotMatch(code, /\bBuffer\s*[.(]|\bprocess\s*\.|\brequire\s*\(/, url.pathname);
    for (const [, stated, bare] of code.matchAll(/^(?:import|export)\b[^'\n]*\bfrom\s+'([^']+)'|\bimport[\s(]+'([^']+)'/gm)) {
      const from = stated ?? bare;
      assert.ok(from.startsWith('.'), `${url.pathname} 引了 ${from}`);
      queue.push(new URL(from, url));
    }
  }
  assert.ok(seen.size >= 7, `走到了 ${seen.size} 个文件`);
});

test('when：指着的要是别的 choice 或 toggle、值要取得到、不能绕圈', () => {
  const how = { id: 'how', kind: 'choice', label: '排法', value: 'a', options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }] };
  const on = { id: 'on', kind: 'toggle', label: '开关' };
  const gap = { ...slider, when: { id: 'how', is: ['b'] } };
  // 可以指写在后面的控件；核对过的再核对一遍不变。
  const checked = checkProposal(make({ controls: [gap, how, { ...on, when: { id: 'how', is: ['b'] } }] }));
  assert.deepEqual(checked.controls[0].when, { id: 'how', is: ['b'] });
  assert.deepEqual(checkProposal(checked), checked);
  assert.equal(isEnabled(checked, 'gap', { how: 'a' }), false);
  assert.equal(isEnabled(checked, 'gap', { how: 'b' }), true);
  assert.equal(isEnabled(checked, 'how', {}), true);
  assert.equal(isEnabled(checked, 'nothing', {}), false);
  // 一层套一层：上面那个没用时，下面的也没用。
  const nested = checkProposal(make({ controls: [how, { ...on, when: { id: 'how', is: ['b'] } }, { ...slider, when: { id: 'on', is: [true] } }] }));
  assert.equal(isEnabled(nested, 'gap', { how: 'a', on: true }), false);
  assert.equal(isEnabled(nested, 'gap', { how: 'b', on: true }), true);
  // 置灰的控件取值照留。
  assert.equal(coerceInputs(checked, { gap: 40, how: 'a' }).gap, 40);

  refused(make({ controls: [{ ...slider, when: { id: 'x', is: [1] } }] }), /^controls\[0\]\.when\.id：没有叫 x 的控件/);
  refused(make({ controls: [{ ...slider, when: { id: 'gap', is: [1] } }] }), /不能指自己/);
  refused(make({ controls: [slider, { ...slider, id: 'b', when: { id: 'gap', is: [18] } }] }), /^controls\[1\]\.when\.id：is 只能指 choice 或 toggle，gap 是 slider（指它用 above）/);
  refused(make({ controls: [how, { ...slider, when: { id: 'how', is: ['z'] } }] }), /^controls\[1\]\.when\.is：how 取不到 "z"（可取："a"、"b"）/);
  refused(make({ controls: [on, { ...slider, when: { id: 'on', is: ['true'] } }] }), /on 取不到 "true"/);
  refused(make({ controls: [on, { ...slider, when: { id: 'on', is: [] } }] }), /^controls\[1\]\.when\.is：应为非空数组/);
  refused(make({ controls: [on, { ...slider, when: { id: 'on', value: true } }] }), /^controls\[1\]\.when：不认识的字段 value/);
  refused(make({ controls: [{ ...how, when: { id: 'on', is: [true] } }, { ...on, when: { id: 'how', is: ['a'] } }] }), /绕成了圈/);
});

test('when 的 above：另一个 slider 或 stepper 大于这个数时才有用，和 is 只能给一个', () => {
  const tidy = { id: 'tidy', kind: 'slider', label: '整齐', min: 0, max: 1, step: 0.05, value: 0 };
  const count = { id: 'n', kind: 'stepper', label: '列数', min: 1, max: 6, value: 2 };
  const checked = checkProposal(make({ controls: [tidy, { ...slider, when: { id: 'tidy', above: 0 } }, count, { id: 'on', kind: 'toggle', label: '开', when: { id: 'n', above: 3 } }] }));
  assert.deepEqual(checked.controls[1].when, { id: 'tidy', above: 0 });
  assert.deepEqual(checkProposal(checked), checked);
  assert.equal(isEnabled(checked, 'gap', {}), false);
  assert.equal(isEnabled(checked, 'gap', { tidy: 0.05 }), true);
  assert.equal(isEnabled(checked, 'on', { n: 3 }), false);
  assert.equal(isEnabled(checked, 'on', { n: 4 }), true);
  // 指着的控件自己没用时，这个也没用。
  const nested = checkProposal(make({ controls: [{ id: 'on', kind: 'toggle', label: '开' }, { ...tidy, when: { id: 'on', is: [true] } }, { ...slider, when: { id: 'tidy', above: 0 } }] }));
  assert.equal(isEnabled(nested, 'gap', { on: false, tidy: 1 }), false);
  assert.equal(isEnabled(nested, 'gap', { on: true, tidy: 1 }), true);

  const after = (when, first = tidy) => make({ controls: [first, { ...slider, when }] });
  refused(after({ id: 'tidy' }), /^controls\[1\]\.when：is 和 above 要给一个，也只能给一个/);
  refused(after({ id: 'tidy', is: [1], above: 0 }), /也只能给一个/);
  refused(after({ id: 'tidy', above: '0' }), /^controls\[1\]\.when\.above：应为有限的数/);
  refused(after({ id: 'tidy', above: 1 }), /^controls\[1\]\.when\.above：tidy 最大是 1，永远大不过 1/);
  refused(after({ id: 'on', above: 0 }, { id: 'on', kind: 'toggle', label: '开' }), /^controls\[1\]\.when\.id：above 只能指 slider 或 stepper，on 是 toggle/);
});

test('color 的一项可以是「保持现在的颜色」，最多一项', () => {
  const color = { id: 'c', kind: 'color', label: '颜色', value: 'keep', swatches: [{ value: 'keep', label: '原样', asIs: true }, { value: 'blue', label: '蓝', asIs: false }] };
  const checked = checkProposal(make({ controls: [color] }));
  assert.deepEqual(checked.controls[0].swatches, [{ value: 'keep', label: '原样', asIs: true }, { value: 'blue', label: '蓝' }]);
  assert.deepEqual(checkProposal(checked), checked);
  refused(make({ controls: [{ ...color, swatches: [color.swatches[0], { value: 'blue', label: '蓝', asIs: 'yes' }] }] }), /^controls\[0\]\.swatches\[1\]\.asIs：应为 true 或 false/);
  refused(make({ controls: [{ ...color, swatches: [color.swatches[0], { value: 'blue', label: '蓝', asIs: true }] }] }), /只能有一项/);
});

test('start：和 compute 一样核对，两段大小合着算；没有 compute 也能带', () => {
  const controls = [{ id: 'n', kind: 'slider', label: '数', min: 0, max: 10, value: 1 }];
  const whole = { title: 't', controls, compute: '() => []', start: ' () => ({}); ' };
  assert.equal(checkProposal(whole).start, '() => ({})');
  assert.equal('start' in checkProposal({ title: 't', controls, compute: '() => []' }), false);
  const choice = [{ id: 'k', kind: 'choice', label: '挑', value: 'a', options: [{ value: 'a', label: '甲', writes: [] }, { value: 'b', label: '乙', writes: [] }] }];
  assert.equal(checkProposal({ title: 't', controls: choice, start: '() => ({ k: "b" })' }).start, '() => ({ k: "b" })');
  for (const [start, pattern] of [['', /start.*源码/], ['async () => ({})', /start.*async/], ['() => import("x")', /import/], ['() => {', /start.*语法/]]) {
    assert.throws(() => checkProposal({ ...whole, start }), pattern, start);
  }
  const big = `() => ${JSON.stringify('x'.repeat(30 * 1024))}`;
  assert.throws(() => checkProposal({ ...whole, compute: big, start: big }), /compute 和 start 一共/);
  assert.equal(checkProposal({ ...whole, start: big }).start, big);
});

test('start 交回的值按控件的规矩收：超范围夹进来，不认识的、类型不对的、没这个选项的不要；换一下试试的值都和现在不一样', () => {
  const proposal = checkProposal({
    title: 't',
    compute: '() => []',
    controls: [
      { id: 'n', kind: 'slider', label: '数', min: 0, max: 10, value: 1 },
      { id: 'on', kind: 'toggle', label: '开' },
      { id: 'k', kind: 'choice', label: '挑', value: 'a', options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }] },
      { id: 'p', kind: 'pad', label: '位', x: { ends: ['左', '右'] }, y: { ends: ['上', '下'] }, value: { x: 0, y: 0 } },
      { id: 's', kind: 'text', label: '字', maxLength: 3 },
    ],
  });
  assert.deepEqual(readInputs(proposal, { n: 99, on: true, k: 'b', p: { x: 2, y: 0.5 }, s: '很长很长', junk: 1 }), { n: 10, on: true, k: 'b', p: { x: 1, y: 0.5 }, s: '很长很' });
  assert.deepEqual(readInputs(proposal, { n: '3', on: 1, k: 'c', p: { x: 1 }, s: 2 }), {});
  assert.throws(() => readInputs(proposal, null), /一个对象/);
  const inputs = coerceInputs(proposal, { n: 1, p: { x: 0.2, y: 0.9 } });
  for (const { id } of proposal.controls) {
    const found = otherValues(proposal, id, inputs, inputs);
    assert.ok(found.length >= 1 && found.length <= 2, id);
    for (const value of found) assert.notDeepEqual(value, inputs[id], id);
  }
  assert.deepEqual(otherValues(proposal, 'n', inputs, { ...inputs, n: 4 }), [4, 10]);
});
