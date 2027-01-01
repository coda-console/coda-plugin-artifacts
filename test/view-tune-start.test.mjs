// 带 start 的面板，在文字上从头接到尾（真的模块、视图能力、面板和编辑器的撤销重做）：没拨过的控件跟着内容走，
// 人没动过的控件不会让任何一处手改的内容变回去；撤掉的采纳当没采纳过。随机的那条拿一个按行记账的笨办法核对。
import assert from 'node:assert/strict';
import test from 'node:test';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { format, tunePage } from './support/tune-page.mjs';

// 一行一样东西：甲乙丙各归一个控件，和归两个，备注谁也不归。
const NAMES = { a: '甲', b: '乙', c: '丙' };
const SUM = '合';
const COMPUTE = `(inputs, artifact) => {
  const text = artifact.docs['text/body'].text;
  const next = text
    .replace(/^甲：.*$/m, '甲：' + inputs.a)
    .replace(/^乙：.*$/m, '乙：' + inputs.b)
    .replace(/^丙：.*$/m, '丙：' + inputs.c)
    .replace(/^合：.*$/m, '合：' + inputs.a + '＋' + inputs.b);
  return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
}`;
// 量得出来才答：手写了别的话的那一行量不出来。
const START = `(artifact) => {
  const text = artifact.docs['text/body'].text;
  const values = {};
  for (const [id, name] of [['a', '甲'], ['b', '乙'], ['c', '丙']]) {
    const found = new RegExp('^' + name + '：(\\\\d+)$', 'm').exec(text);
    if (found) values[id] = Number(found[1]);
  }
  return values;
}`;
// value 是交面板那时写死的数，和内容对不上：照它算就会改回去。
const controls = Object.entries(NAMES).map(([id, label]) => ({ id, kind: 'slider', label, min: 0, max: 99, value: 1 }));
const DOC = '# 题 🎈\n\n甲：10\n\n乙：20\n\n丙：30\n\n合：10＋20\n\n备注：原样。\n';

const lineOf = (text, name) => new RegExp(`^${name}：(.*)$`, 'm').exec(text)?.[1];
const withLine = (text, name, value) => text.replace(new RegExp(`^${name}：.*$`, 'm'), () => `${name}：${value}`);
const numberOf = (text, name) => (/^\d+$/.test(lineOf(text, name) ?? '') ? Number(lineOf(text, name)) : null);

const setup = (t, { content = DOC } = {}) => tunePage(t, { content, compute: COMPUTE, start: START, anchor: '备注', controls, real: true });

/** 这一页安静下来、画着的是 `wanted`。 */
async function shows(page, wanted, what) {
  await waitFor(() => page.sandbox.started === page.sandbox.finished && page.effect() === wanted, what).catch(() => assert.equal(page.effect(), wanted, what));
}
const inputs = (page) => page.panel.state().inputs;

test('打开时控件停在内容现在的地方，什么都不画；内容换了，没拨过的跟过去，拨过的不动、效果照新内容重算', async (t) => {
  const { open, person, onDisk } = await setup(t);
  const page = await open();
  await waitFor(() => inputs(page).a === 10, '控件照内容');
  assert.deepEqual(inputs(page), { a: 10, b: 20, c: 30 });
  assert.deepEqual([page.effect(), page.panel.state().ready, page.panel.state().dirty], [null, false, false]);
  page.panel.set({ b: 25 });
  await shows(page, withLine(withLine(DOC, '乙', 25), '合', '10＋25'), '只改乙和合');
  // 别人手改甲和丙：甲跟过去，合按新的甲算；丙那一行量不出来，留着。
  const next = withLine(withLine(DOC, '甲', 77), '丙', '手写的');
  await person(next);
  await onDisk(next);
  await shows(page, withLine(withLine(next, '乙', 25), '合', '77＋25'), '按新内容重算');
  assert.deepEqual([inputs(page).a, inputs(page).b], [77, 25]);
  await waitFor(() => page.panel.state().ready, '可以采纳');
  await page.panel.adopt();
  await onDisk(withLine(withLine(next, '乙', 25), '合', '77＋25'));
  assert.equal(page.panel.state().problem, null);
});

test('撤掉的采纳当没采纳过：清单里的勾和控件回到采纳前，重做又算；只改回一部分仍算', async (t) => {
  const { env, thread, open, person, onDisk } = await setup(t);
  /** 助手读这条批注看到的那块面板。 */
  const told = async () => (await env.call('threads', { file: 'a.md', thread })).panel;
  let page = await open();
  await waitFor(() => page.adopted() === false && inputs(page).a === 10, '清单和取值');
  page.panel.set({ a: 40 });
  const after = withLine(withLine(DOC, '甲', 40), '合', '40＋20');
  await shows(page, after, '画出效果');
  await page.panel.adopt();
  await onDisk(after);
  await waitFor(() => page.adopted() === true, '算采纳过');
  assert.equal((await told()).undone, undefined);
  page.undo();
  await onDisk(DOC);
  await waitFor(() => page.adopted() === false, '撤掉了不算');
  await waitFor(() => inputs(page).a === 10 && page.panel.state().revoked === true, '控件回到采纳前');
  // 记录不删，助手问得到「采纳过、后来撤了」。
  const panel = await told();
  assert.deepEqual([panel.undone, panel.adopted.inputs, panel.start.length > 0], [true, { a: 40, b: 20, c: 30 }, true]);
  page.redo();
  await onDisk(after);
  await waitFor(() => page.adopted() === true && inputs(page).a === 40 && !page.panel.state().revoked, '重做又算');
  // 只把一处改回去：仍算采纳过。
  const part = withLine(after, '甲', 10);
  await person(part);
  await onDisk(part);
  await waitFor(() => inputs(page).a === 10, '控件跟过去');
  assert.equal(page.adopted(), true);
  // 别人把剩下那处也改回去（别处另改一句）：和撤销一样不算了。
  const undone = DOC.replace('原样。', '改过。');
  await person(undone);
  await onDisk(undone);
  await waitFor(() => page.adopted() === false, '全改回去了');
  // 换一台设备打开（什么都重新读）：一样不算，控件照内容。
  page = await open();
  await waitFor(() => page.adopted() === false && inputs(page).a === 10, '重开也不算');
  assert.deepEqual([page.effect(), page.panel.state().ready], [null, false]);
});

test('从现在起再动多少的控件（几倍、挪多少）：start 不答它，采纳后停在采纳的数上，再拨从采纳前算，不越叠越多也不跳回去', async (t) => {
  const times = `(inputs, artifact) => {
    const { text } = artifact.docs['text/body'];
    return [{ op: 'update', path: 'text/body', patch: { text: text.replace(/^甲：(\\d+)$/m, (_, n) => '甲：' + n * inputs.k).replace(/^乙：.*$/m, '乙：' + inputs.b) } }];
  }`;
  const start = `(artifact) => ({ b: Number(/^乙：(\\d+)$/m.exec(artifact.docs['text/body'].text)[1]) })`;
  const knobs = [{ id: 'k', kind: 'slider', label: '几倍', min: 1, max: 9, value: 1 }, { id: 'b', kind: 'slider', label: '乙', min: 0, max: 99, value: 1 }];
  const { open, person, onDisk } = await tunePage(t, { content: DOC, compute: times, start, anchor: '备注', controls: knobs, real: true });
  let page = await open();
  await waitFor(() => inputs(page).b === 20, '控件照内容');
  assert.equal(inputs(page).k, 1);
  page.panel.set({ k: 4 });
  await shows(page, withLine(DOC, '甲', 40), '四倍');
  await page.panel.adopt();
  await onDisk(withLine(DOC, '甲', 40));
  page = await open();
  await waitFor(() => page.panel.state().measured?.b === 20, '问过 start 了');
  assert.equal(inputs(page).k, 4, '停在采纳的数上');
  page.panel.set({ k: 5 });
  await shows(page, withLine(DOC, '甲', 50), '从采纳前的 10 算，比采纳的大一点');
  // 人后来手改过那一处：没有采纳前可回，从现在算，回到 1 倍。
  page = await open();
  await person(withLine(DOC, '甲', 7));
  await onDisk(withLine(DOC, '甲', 7));
  await waitFor(() => inputs(page).k === 1, '回到 1 倍');
  page.panel.set({ k: 2 });
  await shows(page, withLine(DOC, '甲', 14), '从手改的算');
});

test('start 报错、超时（函数里、一求值就卡住）：控件照 value，面板照常能拨能采纳，没拨过的控件还是不改手改的；报给模块', async (t) => {
  for (const [start, said] of [[`(artifact) => { throw new Error('量不出来'); }`, /^start：.*量不出来/], [`(artifact) => { while (true) {} }`, /^start：.*超过/], [`(() => { while (true) {} })()`, /^start：.*超过/]]) {
    const { env, thread, open, onDisk } = await tunePage(t, { content: DOC, compute: COMPUTE, start, anchor: '备注', controls, real: true });
    const page = await open();
    await waitFor(async () => said.test((await env.call('threads', { file: 'a.md', thread })).panel.trouble?.message ?? ''), '报给模块');
    assert.deepEqual(inputs(page), { a: 1, b: 1, c: 1 });
    page.panel.set({ b: 25 });
    // 合那一行归甲、乙两个：甲没量出来，照它的 value。
    const wanted = withLine(withLine(DOC, '乙', 25), '合', '1＋25');
    await shows(page, wanted, '照常画');
    await waitFor(() => page.panel.state().ready, '可以采纳');
    await page.panel.adopt();
    await onDisk(wanted);
    // 内容换了一版（重新装入）以后照样能算，start 不再跑。
    page.panel.set({ c: 41 });
    await shows(page, withLine(wanted, '丙', 41), '换版以后照算');
  }
});

test('内容刚变、还没来得及重看，人就还原了或回到了正文：没拨过的控件照样停到新内容上', async (t) => {
  const { open, person } = await setup(t);
  const page = await open();
  await waitFor(() => inputs(page).a === 10, '控件照内容');
  /** 别人改了一行，到了这一页就马上 `act`：重看还等着，没轮到。 */
  const change = async (name, value, act) => {
    const next = withLine(page.value(), name, value);
    await person(next);
    while (page.value() !== next) await new Promise((resolve) => setImmediate(resolve));
    act();
  };
  page.panel.set({ a: 50 });
  await shows(page, withLine(withLine(DOC, '甲', 50), '合', '50＋20'), '拨了甲');
  await change('甲', 77, () => page.panel.reset());
  assert.deepEqual([page.effect(), inputs(page).a], [null, 10], '还没重看');
  await waitFor(() => inputs(page).a === 77, '还原后停到新内容上');
  page.panel.set({ a: 50 });
  await waitFor(() => page.effect() !== null, '又拨了甲');
  await change('乙', 88, () => page.panel.dismiss()); // 点一下正文
  assert.deepEqual([page.effect(), inputs(page).b], [null, 20], '还没重看');
  await waitFor(() => inputs(page).b === 88, '回到正文后，没拨过的停到新内容上');
  assert.deepEqual([page.effect(), inputs(page).a], [null, 50], '拨过的留在原处，效果不回来');
});

/** 换成别的控件和算法：`compute` 是把 `inputs` 变成 { 行名: 写成什么 } 的函数体，内容里各行一样一样地写。 */
const lined = (body) => `(inputs, artifact) => {
  const text = artifact.docs['text/body'].text;
  let next = text;
  for (const [name, value] of Object.entries((() => { ${body} })())) next = next.replace(new RegExp('^' + name + '：.*$', 'm'), name + '：' + value);
  return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
}`;
const still = (values) => `() => (${JSON.stringify(values)})`;
const toggle = (id) => ({ id, kind: 'toggle', label: id, value: false });

test('两个开关管同一处、开哪个都一样：两个都开着，效果还在；关掉一个也还在，都关掉才没有', async (t) => {
  const { open, onDisk } = await tunePage(t, {
    content: DOC,
    compute: lined(`return { 甲: inputs.bold || inputs.loud ? '醒目' : '10', 乙: inputs.other ? '开' : '关' };`),
    start: still({ bold: false, loud: false, other: false }),
    anchor: '备注',
    controls: ['bold', 'loud', 'other'].map(toggle),
    real: true,
  });
  const page = await open();
  await waitFor(() => page.panel.state().measured, '控件照内容');
  const wanted = withLine(DOC, '甲', '醒目');
  page.panel.set({ bold: true });
  await shows(page, wanted, '开一个');
  page.panel.set({ loud: true });
  await shows(page, wanted, '两个都开');
  page.panel.set({ bold: false });
  await shows(page, wanted, '关掉一个');
  page.panel.set({ loud: false });
  await shows(page, null, '都关掉');
  page.panel.set({ bold: true, loud: true });
  await shows(page, wanted, '一起开');
  await waitFor(() => page.panel.state().ready, '可以采纳');
  await page.panel.adopt();
  await onDisk(wanted);
});

test('控件原来停着的那个取值这回算不出来：分不清动了哪些，不画一部分；写出原因、报给模块，换一份内容算得出来就好了', async (t) => {
  const { env, thread, open, person, onDisk } = await tunePage(t, {
    content: DOC,
    // 二和三的乙一样：只拿二比，看不出乙也变了。
    compute: lined(`if (inputs.look === 'one' && text.includes('原样')) throw new Error('一的样子缺东西'); return { one: { 甲: '一', 乙: '20' }, two: { 甲: '二', 乙: '大' }, three: { 甲: '三', 乙: '大' } }[inputs.look];`),
    start: still({ look: 'one', other: false }),
    anchor: '备注',
    controls: [{ id: 'look', kind: 'choice', label: '样子', value: 'one', options: ['two', 'three', 'one'].map((value) => ({ value, label: value })) }, toggle('other')],
    real: true,
  });
  const page = await open();
  await waitFor(() => page.panel.state().measured, '控件照内容');
  page.panel.set({ look: 'three' });
  await waitFor(() => page.panel.state().problem !== null, '写出原因');
  assert.match(page.panel.state().problem, /一的样子缺东西/);
  assert.deepEqual([page.effect(), page.panel.state().ready], [null, false]);
  await waitFor(async () => /一的样子缺东西/.test((await env.call('threads', { file: 'a.md', thread })).panel.trouble?.message ?? ''), '报给模块');
  const next = withLine(DOC, '备注', '改过。');
  await person(next);
  await onDisk(next);
  await shows(page, withLine(withLine(next, '甲', '三'), '乙', '大'), '换一份内容');
  assert.deepEqual([page.panel.state().problem, page.panel.state().ready], [null, true]);
});

test('没人选的取值算不出来不碍事：不收空字的面板，改了字照常画、照常采纳，不报给模块', async (t) => {
  const { env, thread, open, onDisk } = await tunePage(t, {
    content: DOC,
    compute: lined(`if (inputs.words === '') throw new Error('字不能空'); return { 甲: inputs.words };`),
    start: still({ words: '10', other: false }),
    anchor: '备注',
    controls: [{ id: 'words', kind: 'text', label: '字', maxLength: 20, value: '10' }, toggle('other')],
    real: true,
  });
  const page = await open();
  await waitFor(() => page.panel.state().measured, '控件照内容');
  const wanted = withLine(DOC, '甲', '十个');
  page.panel.set({ words: '十个' });
  await shows(page, wanted, '照常画');
  await waitFor(() => page.panel.state().ready, '可以采纳');
  assert.equal(page.panel.state().problem, null);
  await page.panel.adopt();
  await onDisk(wanted);
  assert.equal((await env.call('threads', { file: 'a.md', thread })).panel.trouble ?? null, null);
});

test('没人选的取值算不出来，有处手改过的因此说不准归不归它：别处照常画，那处不动，说一句；再拨到看得出来就跟着变，不说了', async (t) => {
  const { env, thread, open, onDisk } = await tunePage(t, {
    content: DOC,
    compute: lined(`if (inputs.size === 100) throw new Error('放不下'); return { 甲: inputs.size, 乙: inputs.size < 50 ? '短' : '长' };`),
    start: still({ size: 10, other: false }),
    anchor: '备注',
    controls: [{ id: 'size', kind: 'slider', label: '大小', min: 0, max: 100, value: 10 }, toggle('other')],
    real: true,
  });
  const page = await open();
  await waitFor(() => page.panel.state().measured, '控件照内容');
  // 乙手写成了 20。10 和 20 都算成「短」，能看出乙归不归它的只有最远的 100，偏偏算不出来。
  page.panel.set({ size: 20 });
  await shows(page, withLine(DOC, '甲', 20), '甲照常画，乙不动');
  await waitFor(() => page.panel.state().ready, '可以采纳');
  assert.deepEqual([page.panel.state().vague, page.panel.state().problem], [true, null]);
  page.panel.set({ size: 60 });
  const wanted = withLine(withLine(DOC, '甲', 60), '乙', '长');
  await shows(page, wanted, '乙跟着变');
  await waitFor(() => page.panel.state().ready, '可以采纳');
  assert.equal(page.panel.state().vague, false);
  page.panel.set({ size: 20 });
  await waitFor(() => page.panel.state().vague, '又说不准');
  page.panel.reset();
  assert.equal(page.panel.state().vague, false, '还原了就没有要说的');
  page.panel.set({ size: 60 });
  await shows(page, wanted, '乙跟着变');
  await waitFor(() => page.panel.state().ready, '可以采纳');
  await page.panel.adopt();
  await onDisk(wanted);
  assert.equal((await env.call('threads', { file: 'a.md', thread })).panel.trouble ?? null, null, '没人选过，不报给模块');
});

/** 随机走一遍。回答走到过的几种情形。 */
async function walk(t, seed, seen) {
  const rand = random(seed);
  const { open, person, onDisk, stored } = await setup(t);
  let page = await open();
  let text = DOC;
  const chosen = {}; // 拨过、还没落定的控件 → 值
  let hidden = false; // 撤销、重做以后效果收着，再拨才画
  const adoptions = []; // { before, after }：采纳写进去的
  const stack = []; // 能撤销的、能重做的：[{ before, after }]
  const redo = [];
  let rewritten = []; // 上回采纳以后别处改过哪几行
  const log = [];
  /** 不看实现：拨过的控件管的行按拨的值写，别的行照旧。合那一行两个控件管，没拨过的那个照内容（量不出来的按停着的）。 */
  const expected = () => {
    let next = text;
    for (const [id, value] of Object.entries(chosen)) next = withLine(next, NAMES[id], value);
    if ('a' in chosen || 'b' in chosen) next = withLine(next, SUM, `${chosen.a ?? numberOf(text, '甲') ?? inputs(page).a}＋${chosen.b ?? numberOf(text, '乙') ?? inputs(page).b}`);
    return next;
  };
  const settle = async (what) => {
    for (const [id, name] of Object.entries(NAMES)) {
      const wanted = chosen[id] ?? numberOf(text, name);
      if (wanted !== null) await waitFor(() => inputs(page)[id] === wanted, `${what}：控件 ${id}`).catch(() => assert.equal(inputs(page)[id], wanted, `${what}：控件 ${id}`));
    }
    // 量不出来的控件停在哪要等这份内容量完：每看一眼重算一次。
    const drawn = () => (hidden || Object.keys(chosen).length === 0 || expected() === text ? null : expected());
    await waitFor(() => page.sandbox.started === page.sandbox.finished && page.effect() === drawn(), what).catch(() => assert.equal(page.effect(), drawn(), what));
    // 清单里的勾：采纳改过的行都回到头一次采纳前，才算没采纳过。
    const first = new Map();
    for (const { before, after } of adoptions) {
      for (const name of [...Object.values(NAMES), SUM]) if (lineOf(before, name) !== lineOf(after, name) && !first.has(name)) first.set(name, lineOf(before, name));
    }
    const back = first.size > 0 && [...first].every(([name, was]) => lineOf(text, name) === was);
    const ticked = adoptions.length > 0 && !back;
    await waitFor(() => page.adopted() === ticked, `${what}：勾`).catch(() => assert.equal(page.adopted(), ticked, `${what}：勾`));
    if (back) seen.add('撤回');
  };
  const write = async (next, what) => {
    if (next === text) return;
    text = next;
    await person(next);
    await onDisk(next);
    await waitFor(() => page.value() === next, `${what}：到了编辑器`);
  };
  await settle('打开');
  for (let step = 0; step < 14; step += 1) {
    const kind = rand.pick(['turn', 'turn', 'turn', 'hand', 'hand', 'adopt', 'adopt', 'adopt', 'undo', 'undo', 'redo', 'redo', 'reset', 'reopen']);
    const what = `种子 ${seed} 第 ${step} 步 ${kind}（${log.join('，')}）`;
    if (kind === 'turn') {
      const id = rand.pick(Object.keys(NAMES));
      const value = rand.int(100);
      log.push(`拨${id}=${value}`);
      chosen[id] = value;
      hidden = false;
      page.panel.set({ [id]: value });
    } else if (kind === 'hand') {
      const name = rand.pick([...Object.values(NAMES), '备注']);
      const value = rand.pick([String(rand.int(100)), '手写的话 😀', `${rand.int(100)}，还有一句`, '']);
      log.push(`手改${name}=${value}`);
      const edited = withLine(text, name, value);
      if (Object.keys(chosen).some((id) => NAMES[id] !== name)) seen.add('拨过以后手改别处');
      await write(edited, what);
      rewritten.push(name);
    } else if (kind === 'adopt') {
      if (hidden || Object.keys(chosen).length === 0 || expected() === text) continue;
      await settle(`${what}：之前`);
      await waitFor(() => page.panel.state().ready, `${what}：可以采纳`);
      const wanted = expected();
      // 甲、乙还管着合那一行：改了一个，拨着另一个，合那一行要写成的就变了。
      const written = new Set(Object.keys(chosen).flatMap((id) => (id === 'c' ? [NAMES.c] : [NAMES.a, NAMES.b])));
      log.push('采纳');
      await page.panel.adopt();
      // 要写的那一行刚被别处改过、效果还没重画就点了：一个字不写，说一句，照新的重画了再点一次。
      if (page.panel.state().news === format.words.stale) {
        assert.ok(rewritten.some((name) => written.has(name)), `${what}：没人改过要写的，却没写`);
        assert.equal(await stored(), text, `${what}：说了再看一眼，却写了`);
        await waitFor(() => page.panel.state().ready, `${what}：再点一次`);
        seen.add('再点一次');
        await page.panel.adopt();
      }
      assert.deepEqual([page.panel.state().problem, page.panel.state().news], [null, null], what);
      if (Object.keys(chosen).length < 3) seen.add('部分采纳');
      adoptions.push({ before: text, after: wanted });
      stack.push({ before: text, after: wanted });
      redo.length = 0;
      text = wanted;
      for (const id of Object.keys(chosen)) delete chosen[id];
      rewritten = [];
      await onDisk(wanted, what);
    } else if (kind === 'undo' || kind === 'redo') {
      const [from, to] = kind === 'undo' ? [stack, redo] : [redo, stack];
      const last = from.at(-1);
      // 采纳的那几行后来被人改过的，编辑器怎么退这里不猜。
      if (!last || text !== (kind === 'undo' ? last.after : last.before)) continue;
      log.push(kind === 'undo' ? '撤销' : '重做');
      to.push(from.pop());
      text = kind === 'undo' ? last.before : last.after;
      if (Object.keys(chosen).length > 0) hidden = true;
      seen.add(kind);
      page[kind]();
      await onDisk(text, what);
    } else if (kind === 'reset') {
      log.push('还原');
      for (const id of Object.keys(chosen)) delete chosen[id];
      hidden = false;
      page.panel.reset();
    } else {
      log.push('关掉重开');
      // 关掉不丢手上拨的。
      page.reopen();
    }
    await settle(what);
    assert.equal(await stored(), text, what);
  }
}

test('随机：拨控件、手改、采纳、撤销、重做、还原、重开——没拨过的控件管的行从不被改回去，勾和内容对得上', async (t) => {
  const seen = new Set();
  for (const seed of Array.from({ length: 24 }, (_, i) => i + 1)) await t.test(`种子 ${seed}`, (t) => walk(t, seed, seen));
  for (const kind of ['拨过以后手改别处', '部分采纳', 'undo', 'redo', '撤回']) assert.ok(seen.has(kind), `没走到：${kind}`);
});

test('点了采纳马上又拨：控件锁着，写进文件的是点的那一档', async (t) => {
  const { open, onDisk } = await setup(t);
  const page = await open();
  await waitFor(() => inputs(page).a === 10, '控件照内容');
  page.panel.set({ b: 25 });
  await waitFor(() => page.panel.state().ready, '可以采纳');
  const going = page.panel.adopt();
  page.panel.set({ b: 27 });
  assert.deepEqual([page.panel.state().busy, inputs(page).b], [true, 25]);
  await going;
  await onDisk(withLine(withLine(DOC, '乙', 25), '合', '10＋25'));
});
