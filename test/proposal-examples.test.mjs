// 方案的例子（plugin/fixtures/proposals/）、给助手看的说明（skills/board/references/tweak-panel.md）和试跑脚本。
import assert from 'node:assert/strict';
import { readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { boardKit } from '../plugin/lib/proposal/kits/board.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal, defaultInputs } from '../plugin/lib/proposal/schema.mjs';
import { swayOf } from '../plugin/lib/try-cli.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { PLUGIN, tempDir } from './support/mock-coda.mjs';
import { cornersOf, separation, shapeOf } from './support/geometry.mjs';
import { script } from './support/script.mjs';

const EXAMPLES = join(PLUGIN, 'fixtures', 'proposals');
const BOARD = join(EXAMPLES, 'launch-plan.board.json');
// 例子用哪块白板；没写的用发布计划那块。
const BOARDS = { shapes: 'camping' };
const SKILL_DIR = join(PLUGIN, 'skills', 'board');
const NAMES = (await readdir(EXAMPLES)).filter((name) => name.endsWith('.json') && !name.endsWith('.board.json')).map((name) => name.slice(0, -5)).sort();
const read = async (name) => JSON.parse(await readFile(join(EXAMPLES, `${name}.json`), 'utf8'));
const boardOf = async (name) => boardFormat.parse(await readFile(join(EXAMPLES, `${BOARDS[name] ?? 'launch-plan'}.board.json`), 'utf8')).documents;

// 每个控件取默认值和两端（choice 取每一项），各种组合。
function corners(proposal) {
  const values = (control) => {
    if (control.kind === 'slider' || control.kind === 'stepper') return [control.value, control.min, control.max];
    if (control.kind === 'choice') return control.options.map((option) => option.value);
    if (control.kind === 'pad') return [control.value, ...[0, 1].flatMap((x) => [0, 1].map((y) => ({ x, y })))];
    throw new Error(`例子里用到了 ${control.kind}，这里还没写它的两端`);
  };
  return proposal.controls.reduce((sets, control) => sets.flatMap((set) => values(control).map((value) => ({ ...set, [control.id]: value }))), [{}]);
}

const overlap = (a, b) => separation(a, b) < -0.01;
const TITLE = 28; // 分区标题画在框的上方
const contains = (frame, points) => points.every(([x, y]) => x >= frame.x && y >= frame.y && x <= frame.x + frame.w && y <= frame.y + frame.h);

// 分区之间不叠（标题也算）；分区原来的元素还整个在里面，别的元素不碰它；元素之间不叠。
function assertNoOverlap(documents, docs, label) {
  const before = boardKit({ docs: documents });
  const kit = boardKit({ docs });
  const sections = kit.ids('container');
  const items = kit.ids((element) => element.type !== 'container' && element.type !== 'arrow');
  for (const [index, one] of items.entries()) {
    for (const other of items.slice(index + 1)) assert.ok(!overlap(shapeOf(kit, one), shapeOf(kit, other)), `${label}：${one} 和 ${other} 叠在一起`);
  }
  for (const [index, section] of sections.entries()) {
    const frame = kit.box(section);
    const titled = { ...frame, y: frame.y - TITLE, h: frame.h + TITLE };
    const inner = before.members(section);
    for (const id of items) {
      if (inner.includes(id)) assert.ok(contains(frame, shapeOf(kit, id)), `${label}：${id} 跑出了分区 ${section}`);
      else assert.ok(!overlap(cornersOf(titled), shapeOf(kit, id)), `${label}：${id} 撞上了分区 ${section}`);
    }
    for (const other of sections.slice(index + 1)) assert.ok(!overlap(cornersOf(titled), cornersOf(kit.box(other))), `${label}：分区 ${section} 和 ${other} 叠在一起`);
  }
}

test('示例白板读进来就是规整的，本身没有重叠', async () => {
  for (const name of NAMES) {
    const documents = await boardOf(name);
    assert.equal(boardFormat.normalize(documents, [...documents.keys()]).size, 0);
    assertNoOverlap(documents, documents, `${name} 原样`);
  }
});

test('五种例子都在', () => {
  assert.deepEqual(NAMES, ['feel', 'layout', 'shapes', 'spacing', 'tone']);
});

for (const name of NAMES) {
  test(`例子 ${name}：默认取值没有改动；两端写得进、不重叠；两次结果一样`, async (t) => {
    const proposal = checkProposal(await read(name));
    const documents = await boardOf(name);
    const runners = [1, 2].map(() => createRunner({ spawn: nodeSpawn, kit: boardFormat.kit, timeoutMs: 20_000 }));
    t.after(() => runners.forEach((runner) => runner.close()));
    for (const runner of runners) runner.load({ proposal, artifact: { docs: documents } });
    const run = async (inputs, runner = runners[0]) => {
      const result = await runner.run(inputs);
      assert.equal(result.ok, true, `${JSON.stringify(inputs)}：${result.message}`);
      return result.writes;
    };
    assert.deepEqual(await run(defaultInputs(proposal)), []);
    let moved = 0;
    const sets = [...corners(proposal), ...proposal.presets.map((preset) => preset.inputs)];
    for (const inputs of sets) {
      const label = JSON.stringify(inputs);
      const writes = await run(inputs);
      assert.deepEqual(await run(inputs, runners[1]), writes, `${label}：两次不一样`);
      assert.doesNotMatch(JSON.stringify(writes), /NaN|Infinity/);
      const { changed, problems, skippedLocked } = applyWrites(documents, writes, { isPath: boardFormat.isPath, isLocked: boardFormat.isLocked });
      assert.deepEqual([problems, skippedLocked], [[], []], label);
      const next = new Map(documents);
      for (const [path, data] of changed) {
        assert.equal(boardFormat.validate(path, data), undefined, label);
        next.set(path, data);
      }
      assert.deepEqual([...boardFormat.normalize(next, [...changed.keys()]).keys()], [], `${label}：看到的要就是写进文件的`);
      assertNoOverlap(documents, next, label);
      moved += changed.size;
    }
    assert.ok(moved > 0, '两端总得有点变化');
  });
}

test('说明里的两个完整写法和例子文件一致', async () => {
  const text = await readFile(join(SKILL_DIR, 'references', 'tweak-panel.md'), 'utf8');
  const sections = text.split(/^## 例子/m).slice(1);
  assert.equal(sections.length, 2);
  for (const [index, name] of ['spacing', 'feel'].entries()) {
    const example = await read(name);
    const shown = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(sections[index])[1]);
    const compute = /```js\n([\s\S]*?)\n```/.exec(sections[index])[1];
    assert.deepEqual({ ...shown, compute }, example, name);
  }
});

test('试跑脚本：经符号链接铺开的技能目录里也能跑；出错时退出码非 0', async () => {
  const dir = await tempDir();
  await symlink(SKILL_DIR, join(dir, 'board'));
  const tried = join(dir, 'board', 'scripts', 'try-proposal.mjs');

  const good = await script(tried, join(EXAMPLES, 'spacing.json'), BOARD, '--inputs', '{"gap":200,"nope":1}');
  assert.equal(good.code, 0, good.stderr);
  assert.match(good.stdout, /核对通过/);
  assert.match(good.stdout, /默认取值下没有任何改动/);
  assert.match(good.stdout, /没有叫 nope 的控件/);
  assert.match(good.stdout, /gap 的取值 200 收成了 120/);
  assert.match(good.stdout, /改了 4 个元素，用时 [\d.]+ 毫秒/);
  assert.match(good.stdout, /c2（shape） {2}x: 288 → 360/);

  const fails = async (proposal, message, ...args) => {
    const path = join(dir, 'proposal.json');
    await writeFile(path, JSON.stringify(proposal));
    const result = await script(tried, path, BOARD, ...args);
    assert.notEqual(result.code, 0, result.stdout);
    assert.match(result.stderr, message);
  };
  const spacing = await read('spacing');
  await fails({ ...spacing, controls: [{ ...spacing.controls[0], min: 500 }] }, /controls\[0\]：min 要小于 max/);
  await fails({ ...spacing, compute: 'function (inputs, artifact, kit) { return kit.row(["zz"]); }' }, /没有元素 zz/);
  await fails({ ...spacing, compute: 'function () { return [{ op: "delete", path: "elements/zz" }]; }' }, /删不了/);
  await fails({ ...spacing, compute: 'function () { return [{ op: "update", path: "elements/c1", patch: { x: "left" } }]; }' }, /不是 OA 能读的元素/);
  await fails(spacing, /--inputs 不是合法的 JSON/, '--inputs', '{');
  assert.notEqual((await script(tried)).code, 0);

  // 交方案时一起给的 file、thread 不算写错。
  const path = join(dir, 'proposal.json');
  await writeFile(path, JSON.stringify({ ...spacing, file: 'a.board.json', thread: 't-1' }));
  assert.equal((await script(tried, path, BOARD)).code, 0);
});

// ---- 试跑脚本查什么 ----

const TRY = join(SKILL_DIR, 'scripts', 'try-proposal.mjs');
const slider = (more = {}) => ({ id: 'v', kind: 'slider', label: '量', min: 0, max: 100, step: 10, value: 0, ...more });
const panel = (compute, more = {}) => ({ title: 't', controls: [slider()], compute, ...more });

async function tried(proposal, ...args) {
  const path = join(await tempDir(), 'proposal.json');
  await writeFile(path, JSON.stringify(proposal));
  return script(TRY, path, BOARD, ...args);
}

test('试跑脚本：每个例子都没有要改的地方', async () => {
  for (const name of NAMES) {
    const result = await script(TRY, join(EXAMPLES, `${name}.json`), join(EXAMPLES, `${BOARDS[name] ?? 'launch-plan'}.board.json`));
    assert.equal(result.code, 0, `${name}\n${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /没发现要改的地方/);
    assert.doesNotMatch(result.stdout, /摊得太开|手机上面板/, name);
  }
});

test('试跑脚本：默认取值下有改动算不通过', async () => {
  const result = await tried(panel('function (inputs, artifact, kit) { return kit.moveBy(["n1"], 0, 5 + inputs.v); }'));
  assert.notEqual(result.code, 0);
  assert.match(result.stdout, /默认取值下就改了 1 个元素.*n1 y: 480 → 485/);
});

test('试跑脚本：中间某一档才压上、跑出分区也报得出来，写明哪几个、多少、什么取值', async () => {
  // 只在 v=30 到 60 之间压上：只试两端是看不见的。
  const overlap = await tried(panel('function (inputs, artifact, kit) { return inputs.v >= 30 && inputs.v <= 60 ? kit.moveBy(["n1"], inputs.v, 0) : []; }'));
  assert.notEqual(overlap.code, 0);
  assert.match(overlap.stdout, /n1 × n2 压住了：最深 36px（4 组取值下，如 \{"v":60\}）/);
  const out = await tried(panel('function (inputs, artifact, kit) { return kit.moveBy(["n4"], inputs.v, 0); }'));
  assert.notEqual(out.code, 0);
  assert.match(out.stdout, /n4 跑出了分区 s2：最多出去 76px（\d+ 组取值下，如 \{"v":100\}）/);
  assert.doesNotMatch(out.stdout, /n4 × s2|s2 × n4/, '同一件事不报两遍');
});

test('试跑脚本：完全叠在一起、被长大的分区吞进去也报', async () => {
  const pile = await tried(panel('function (inputs, artifact, kit) { return inputs.v ? kit.moveTo({ n2: { x: 40, y: 480 } }) : []; }'));
  assert.notEqual(pile.code, 0);
  assert.match(pile.stdout, /n1 × n2 压住了：最深 180px/);
  const swallow = await tried(panel('function (inputs, artifact, kit) { return inputs.v ? kit.set("s1", { h: 600 }) : []; }'));
  assert.notEqual(swallow.code, 0);
  assert.match(swallow.stdout, /s1 × s2 压住了/);
});

test('试跑脚本：会被格式丢掉或改掉的字段说清是哪个、这种元素能写什么', async () => {
  const result = await tried(panel('function (inputs, artifact, kit) { return inputs.v ? [...kit.set("t1", { fontSize: 40 }), ...kit.set("n1", { tilt: 20 })] : []; }'));
  assert.notEqual(result.code, 0);
  assert.match(result.stdout, /t1（text）：字段 fontSize 会被丢掉。text 能写的字段：x y text size color wrap textAlign/);
  assert.match(result.stdout, /n1（note）：tilt 写的是 20，存下来是 2/);
});

test('试跑脚本：预设超范围、写了不存在的控件，控件没有效果', async () => {
  const nothing = { id: 'idle', kind: 'toggle', label: '摆设' };
  const result = await tried({ ...panel('function (inputs, artifact, kit) { return kit.moveBy(["t1"], 0, -inputs.v); }', { presets: [{ label: '太大', inputs: { v: 500, zz: 1 } }] }), controls: [slider(), nothing] });
  assert.notEqual(result.code, 0);
  assert.match(result.stdout, /预设「太大」：v 的 500 不在能取的范围里（会收成 100）/);
  assert.match(result.stdout, /预设「太大」：没有叫 zz 的控件/);
  assert.match(result.stdout, /控件「摆设」（idle）怎么调都没有效果/);
});

test('试跑：最慢的一次拖着不跟手，提醒一句，不算要改的地方', async () => {
  const dir = await tempDir();
  const [file, slow] = [join(dir, 'p.json'), join(dir, 'slow.mjs')];
  await writeFile(file, JSON.stringify(panel('() => []')));
  // 一种格式的替身：每次都答「算了这么多毫秒」。
  await writeFile(slow, `import { tryProposal } from ${JSON.stringify(pathToFileURL(join(PLUGIN, 'lib', 'try-cli.mjs')).href)};
    const [ms, ...args] = process.argv.slice(2);
    await tryProposal(args, { panel: { room: 600, wide: 360 }, open: (text) => text, artifact: () => ({ docs: {} }), collector: () => ({ add() {}, todo: () => [], notes: () => [], show() {} }), attempt: async () => ({ errors: [], changed: new Map(), count: 0, ms: Number(ms) }) });`);
  const over = await script(slow, '400', file, file, '--inputs', '{"v":1}');
  assert.match(over.stdout, /注意：最慢的一次算了 400 毫秒，超过 250 毫秒人拖着就不跟手/, over.stderr);
  assert.equal(over.code, 0);
  assert.doesNotMatch((await script(slow, '250', file, file, '--inputs', '{"v":1}')).stdout, /不跟手/);
});

test('试跑：说一个控件「怎么调都没有效果」之前每一档都试过', async () => {
  const fine = { ...slider({ step: 1, max: 40 }) };
  /** `answer(取值)` 是这一组改了什么：字符串，或 null（算不出来）。`ticks`：试几档以后到点。 */
  const sway = async (control, answer, { bases = [{ v: 0 }], ticks = Infinity } = {}) => {
    const asked = [];
    const said = await swayOf({ controls: [control] }, control, {
      bases,
      attemptOf: async (inputs) => {
        const got = answer(inputs);
        asked.push(inputs.v);
        return got === null ? { errors: ['坏了'], changed: new Map() } : { errors: [], changed: new Map(got ? [[got, 1]] : []) };
      },
      expired: () => ticks-- <= 0,
    });
    return { said, asked };
  };
  // 只在一档上动得了：挑几个点试（两端、中间）碰不上它，一档一档试才碰得上。
  assert.equal((await sway(fine, ({ v }) => (v === 7 ? '动了' : ''))).said, 'alone');
  // 有一档算不出来：说不准。
  assert.equal((await sway(fine, ({ v }) => (v === 7 ? null : ''))).said, 'unsure');
  // 到点了没试完：不说没有效果。
  const late = await sway(fine, () => '', { ticks: 5 });
  assert.equal(late.said, 'late');
  assert.equal(late.asked.length, 6, '到点以后还在试');
  // 每一档都试过、真的没有。
  const dead = await sway(fine, () => '');
  assert.equal(dead.said, 'dead');
  assert.equal(new Set(dead.asked).size, 41);
  // 只在别的控件换了以后，才在没挑到的那一档上动得了：只动它确实不行。
  const bases = [{ v: 0, how: 'now' }, { v: 0, how: 'up' }];
  assert.equal((await sway(fine, ({ v, how }) => (how === 'up' && v === 7 ? '动了' : ''), { bases })).said, 'elsewhere');
  // 列不全的（一段文字）：说不准，一档也不试。
  const words = await sway({ id: 'v', kind: 'text', label: '字', value: '甲', maxLength: 20 }, () => '');
  assert.deepEqual(words, { said: 'unsure', asked: [] });
});

test('试跑脚本：置灰的控件连着它要的取值一起试', async () => {
  const how = { id: 'how', kind: 'choice', label: '排法', value: 'now', options: [{ value: 'now', label: '现在' }, { value: 'up', label: '上移' }] };
  const gap = slider({ when: { id: 'how', is: ['up'] } });
  const result = await tried({ ...panel('function (inputs, artifact, kit) { return inputs.how === "up" ? kit.moveBy(["t1"], 0, -inputs.v - 1) : []; }'), controls: [how, gap] });
  assert.equal(result.code, 0, result.stdout);
  assert.match(result.stdout, /单独动「量」：0 改 1 个，50 改 1 个，100 改 1 个/);
});

test('试跑脚本：artifact.boxes 按估算补齐；compute 可以单独写在 .js 里', async () => {
  const dir = await tempDir();
  const compute = join(dir, 'compute.js');
  await writeFile(compute, '// 量出来的宽度\nexport default function (inputs, artifact, kit) {\n  return inputs.v ? kit.set("t2", { wrap: Math.round(artifact.boxes.t2.w) + inputs.v }) : [];\n};\n');
  const { compute: _inline, ...bare } = panel('');
  const result = await tried(bare, '--compute', compute, '--inputs', '{"v":10}');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /t2（text） {2}wrap: （无） → \d+/);
  const twice = await tried(panel('function () { return []; }'), '--compute', compute);
  assert.notEqual(twice.code, 0);
  assert.match(twice.stderr, /已经有 compute/);
});

test('脚本里「能写哪些字段」的表和格式的规整一致', async () => {
  const { FIELDS } = await import('../plugin/skills/board/scripts/try-proposal.mjs');
  const { normalizeElement } = await import('../plugin/lib/oa/board-core.mjs');
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  // 每个字段都给一个合法的非缺省值，规整之后应当都还在。
  const values = {
    x: 1, y: 2, w: 100, h: 90, color: 'blue', text: '字', tilt: 1, size: 'large', ink: 'green', textAlign: 'center', author: '甲', turn: 10, locked: true,
    kind: 'ellipse', stroke: 'blue', hollow: true, solid: true, lay: 'rows', wrap: 200, placeholder: '提示', from: 'a', to: 'b', fromSide: 'left', toSide: 'right',
    jog: 5, bends: ['h', 10], head: 'both', heads: ['circle', 'arrow'], dash: true, flow: true, label: '标', points: [0, 0, 10, 10], width: 6, widths: undefined,
    src: png, crop: { zoom: 2, x: 0.1, y: 0.1 }, video: undefined, href: 'https://example.com/', style: undefined, glyph: '🙂', art: undefined,
    on: ['a', 0, 0, 1, 1], html: '<p></p>', state: '{}', durationMs: 60000, endsAt: undefined, remainingMs: 1000, title: '题',
    cols: { c1: { at: 1, w: 120 } }, rows: { r1: { at: 1, c1: '格' } }, fills: { r1: { c1: 'yellow' } },
  };
  const special = { link: { kind: 'web' }, table: { head: false }, note: { author: '甲' } };
  for (const [type, names] of Object.entries(FIELDS)) {
    const data = Object.fromEntries(names.map((name) => [name, special[type]?.[name] ?? values[name]]).filter(([, value]) => value !== undefined));
    const stored = normalizeElement({ ...data, id: 'z', type });
    assert.ok(stored, type);
    assert.deepEqual(names.filter((name) => data[name] !== undefined && stored[name] === undefined), [], `${type}：这些字段规整后没了`);
  }
  assert.deepEqual(Object.keys(FIELDS).sort(), ['arrow', 'container', 'html', 'image', 'link', 'note', 'shape', 'sticker', 'stroke', 'table', 'text', 'timer']);
});

test('试跑脚本：靠着滑块才有用的控件，写了 when 的 above 就不报「没有效果」', async () => {
  const tidy = { id: 'tidy', kind: 'slider', label: '整齐', min: 0, max: 1, step: 0.25, value: 0 };
  const compute = 'function (inputs, artifact, kit) { return inputs.tidy > 0 ? kit.moveBy(["t1"], 0, -inputs.tidy * (inputs.v + 1)) : []; }';
  const bare = await tried({ ...panel(compute), controls: [tidy, slider()] });
  assert.equal(bare.code, 0, bare.stdout);
  assert.match(bare.stdout, /注意：只动「量」没有效果，要「整齐」先动过：给它写上 "when": \{ "id": "tidy", "above": 0 \}，界面会置灰/);
  const gray = await tried({ ...panel(compute), controls: [tidy, slider({ when: { id: 'tidy', above: 0 } })] });
  assert.equal(gray.code, 0, gray.stdout);
  assert.doesNotMatch(gray.stdout, /注意/);
  assert.match(gray.stdout, /单独动「量」：0 改 1 个，50 改 1 个，100 改 1 个/);
});

test('试跑脚本：靠着开关的给 is；互相靠着的两个不给会绕成圈的 when', async () => {
  const on = { id: 'on', kind: 'toggle', label: '开' };
  const gated = await tried({ ...panel('function (inputs, artifact, kit) { return inputs.on ? kit.moveBy(["t1"], 0, -inputs.v - 1) : []; }'), controls: [on, slider()] });
  assert.match(gated.stdout, /只动「量」没有效果，要「开」先动过：给它写上 "when": \{ "id": "on", "is": \[true\] \}/);
  const each = [slider({ id: 'a', label: '甲' }), slider({ id: 'b', label: '乙' })];
  const both = await tried({ ...panel('function (inputs, artifact, kit) { const by = inputs.a * inputs.b; return by ? kit.moveBy(["t1"], 0, -by / 100) : []; }'), controls: each });
  assert.match(both.stdout, /只动「甲」没有效果，要别的控件先动过（给它写上 when/);
  assert.doesNotMatch(both.stdout, /"when"/);
});

test('试跑脚本：效果摊得太开，说是哪组取值、多大、手机上缩到百分之几', async () => {
  const run = (each) => tried(panel(`function (inputs, artifact, kit) { return inputs.v ? kit.moveBy(["t2"], inputs.v * ${each}, 0) : []; }`));
  const far = await run(100);
  assert.equal(far.code, 0, far.stdout);
  assert.match(far.stdout, /注意：效果摊得太开：\d+ 组取值下，如 \{"v":100\}，外框从 \d+×\d+ 变成 \d{5}×\d+，手机上要缩到约 \d% 才看得全（最小只能缩到 5%）/);
  const near = await run(20);
  assert.doesNotMatch(near.stdout, /摊得太开/);
});

test('试跑脚本：手机上放不下的面板说能省哪里', async () => {
  const names = ['一', '二', '三', '四'];
  const how = (note) => ({ id: 'how', kind: 'choice', label: '版式', look: 'cards', value: '一', options: names.map((value) => ({ value, label: value, ...(note ? { note } : {}) })) });
  const run = (note, presets) => tried({ ...panel('function (inputs, artifact, kit) { return inputs.how === "一" ? [] : kit.moveBy(["t2"], inputs.v + 1, 0); }', { presets }), title: '开放日介绍的版式', controls: [how(note), slider()] });
  const presets = ['现在这样', '紧凑田字格', '舒展左右栏'].map((label) => ({ label, inputs: {} }));
  const tall = await run('说明', presets);
  assert.match(tall.stdout, /注意：手机上面板约高 \d+pt，超过一屏能放的 \d+，要滚。能省的：选项说明（省约 96）、预设（省约 26）$/m);
  const short = await run(undefined, presets);
  assert.doesNotMatch(short.stdout, /手机上面板/);
});

test('试跑脚本：没动过的控件把人改过的字写回旧的，要报', async () => {
  const controls = [{ id: 'big', kind: 'toggle', label: '蓝' }, { id: 'name', kind: 'text', label: '标题', maxLength: 8, value: '离线模式发布计划' }];
  const blue = 'inputs.big ? kit.set("t1", { color: "blue" }) : []';
  const run = (compute) => tried({ ...panel(`function (inputs, artifact, kit) { ${compute} }`), controls });
  const always = await run(`return kit.merge(kit.texts({ t1: inputs.name }), ${blue});`);
  assert.notEqual(always.code, 0);
  assert.match(always.stdout, /人改过的字会被盖回去：把 t1 的 text 改过之后，取值 \{"big":false,[^}]*\} 又写回了旧的 "离线模式发布计划"/);
  // 默认取值下不写，别的控件一动才写回。
  const later = await run(`if (!inputs.big && inputs.name === "离线模式发布计划") return []; return kit.merge(kit.texts({ t1: inputs.name }), ${blue});`);
  assert.notEqual(later.code, 0);
  assert.match(later.stdout, /取值 \{"big":true,[^}]*\} 又写回了旧的/);
  const skip = await run(`return kit.merge(inputs.name === "离线模式发布计划" ? [] : kit.texts({ t1: inputs.name }), ${blue});`);
  assert.equal(skip.code, 0, skip.stdout);
  // 带 start 的面板不用自己守：没拨过的控件由视图保证不写回去。
  const start = 'function (artifact, kit) { return { name: kit.element("t1").text }; }';
  const followed = await tried({ ...panel(`function (inputs, artifact, kit) { return kit.merge(kit.texts({ t1: inputs.name }), ${blue}); }`), controls, start });
  assert.equal(followed.code, 0, followed.stdout);
  assert.doesNotMatch(followed.stdout, /盖回去/);
  const frozen = await tried({ ...panel(`function (inputs, artifact, kit) { return kit.merge(kit.texts({ t1: "离线模式发布计划" }), ${blue}); }`), controls, start });
  assert.match(frozen.stdout, /人改过的字会被盖回去：把 t1 的 text 改过之后/);
});

test('试跑脚本：只换了写法的不当成写丢了，写错的照报', async () => {
  const run = (writes) => tried(panel(`function (inputs, artifact, kit) { return inputs.v ? ${writes} : []; }`));
  const spelled = await run('kit.set("t1", { size: 48, color: "#ABCDEF", turn: 360 })');
  assert.equal(spelled.code, 0, spelled.stdout);
  assert.doesNotMatch(spelled.stdout, /存下来是|会被丢掉/);
  const wrong = await run('[...kit.set("n1", { color: "orange" }), ...kit.set("s1", { turn: 90, size: 40 }), ...kit.set("t2", { size: 5000 })]');
  assert.notEqual(wrong.code, 0);
  assert.match(wrong.stdout, /n1（note）：color 写的是 "orange"，存下来是 "yellow"/);
  assert.match(wrong.stdout, /s1（container）：字段 turn 会被丢掉/);
  assert.match(wrong.stdout, /s1（container）：字段 size 会被丢掉/);
  assert.match(wrong.stdout, /t2（text）：size 写的是 5000，存下来是 "body"/);
});


test('试跑脚本：采纳时整批不收的两种写法先报出来（改白板标题、箭头改去连不存在的元素）', async () => {
  const run = (writes) => tried(panel(`function (inputs, artifact, kit) { return inputs.v ? ${writes} : []; }`));
  const renamed = await run('[{ op: "update", path: "board/meta", patch: { title: "另一个名字" } }]');
  assert.notEqual(renamed.code, 0);
  assert.match(renamed.stdout, /面板改不了白板标题/);
  const dangling = await run('kit.set("a1", { to: "zz" })');
  assert.notEqual(dangling.code, 0);
  assert.match(dangling.stdout, /a1：箭头两端要连着白板上的盒子/);
  // 删掉一端，箭头跟着走，不算毛病。
  const cascaded = await run('[{ op: "delete", path: "elements/c4" }]');
  assert.doesNotMatch(cascaded.stdout, /箭头两端要连着/);
});
