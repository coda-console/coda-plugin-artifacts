// 重新载入之后，「上次采纳还立不立着」要等几样东西到齐才说得清：采纳记录、回执、那几版内容。到齐之前控件先停在上次采纳的取值上。
// 这里把它们到达的先后，和「内容被别处改了」「人拨了一个控件」穿插着排一遍：最后控件停在哪、画出什么，和先后无关。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage } from './support/adopt-page.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';
import { tunePage } from './support/tune-page.mjs';

const note = (x) => ({ type: 'note', x, y: 0, w: 100, h: 100, text: '', color: 'yellow' });
const BOARD = { 'elements/a': note(0), 'elements/b': note(200), 'elements/c': note(400) };
// 两处都是相对的：b 的横坐标乘上倍数，c 往下挪几档。停在旧取值上的控件会在现在的样子上再来一遍。
const BOTH = `(inputs, artifact) => [
  { op: "update", path: "elements/b", patch: { x: artifact.docs["elements/b"].x * inputs.times } },
  { op: "update", path: "elements/c", patch: { y: artifact.docs["elements/c"].y + 10 * inputs.lift } },
]`;
const CONTROLS = [
  { id: 'times', kind: 'slider', label: '几倍', min: 1, max: 9, step: 1, value: 1 },
  { id: 'lift', kind: 'slider', label: '下移', min: 0, max: 9, step: 1, value: 0 },
];
/** 改了什么：`adopted` 动了采纳改过的那处（那次采纳不再立着），`elsewhere` 动了别处（还立着）。 */
const EDITS = {
  adopted: { write: { op: 'update', path: 'elements/b', patch: { x: 500 } }, seen: (docs) => docs['elements/b'].x === 500 },
  elsewhere: { write: { op: 'update', path: 'elements/a', patch: { text: '别处' } }, seen: (docs) => docs['elements/a'].text === '别处' },
};
// 读回来的三段：扣住的回答按这个顺序一段段放。第 0 到 2 段是「问到了、还没回答」，第 3 段是都读完了。
const STAGES = [/\/adoptions$/, /\/operations\/[^/]+$/, /\/history\/\d+$/];

/** `edit`：改哪里；`at`：第几段改（-1 是打开之前）；`move`：第几段拨「几倍」（null 不拨）；`order`：同一段里谁先。 */
async function play(t, { edit, at, move, order = 'edit' }) {
  const env = await adoptPage(t, { compute: BOTH, controls: CONTROLS, elements: BOARD });
  let view = await env.open();
  view.panel().set({ times: 3, lift: 2 });
  await view.quiet();
  await view.adopt();
  await view.quiet();
  assert.deepEqual([(await env.docs())['elements/b'].x, (await env.docs())['elements/c'].y], [600, 20]);

  const change = async () => {
    const { write, seen } = EDITS[edit];
    await env.others(write);
    if (view) await waitFor(() => seen(view.docs()), '改动到了这一页');
  };
  view = null;
  if (edit && at === -1) await change();
  const gates = STAGES.map((stage) => env.hold(stage));
  view = await env.open();
  const turn = async () => view.panel().set({ ...view.state().inputs, times: 5 });
  for (let stage = 0; stage <= STAGES.length; stage += 1) {
    if (stage > 0) gates[stage - 1]();
    if (stage < STAGES.length) await gates[stage].reached;
    else await waitFor(() => !view.panel().learning, '都读到了');
    const here = [edit && at === stage ? change : null, move === stage ? turn : null];
    for (const act of order === 'edit' ? here : here.reverse()) await act?.();
  }
  await view.quiet();
  return { env, view };
}

/** 最后该是什么样，只由改了哪里、拨没拨决定。 */
async function check({ env, view }, { edit, move }, label) {
  const stands = edit !== 'adopted';
  const rest = stands ? { times: 3, lift: 2 } : { times: 1, lift: 0 };
  const inputs = move === null ? rest : { ...rest, times: 5 };
  assert.deepEqual(view.state().inputs, inputs, `${label}：控件停的地方`);
  // 拨过「几倍」：只有 b 动；立着时从采纳之前的 200 算，否则从现在的 500 算。没拨的「下移」不碰 c。
  const effect = view.effect();
  if (move === null) assert.equal(effect, null, `${label}：没拨就不画`);
  else assert.deepEqual([Object.keys(effect), effect['elements/b'].x], [['elements/b'], stands ? 1000 : 2500], `${label}：画出的效果`);
  if (move === null) return;
  await view.adopt();
  await view.quiet();
  const docs = await env.docs();
  assert.deepEqual([docs['elements/b'].x, docs['elements/c'].y], [stands ? 1000 : 2500, 20], `${label}：采纳写进去的`);
}

const when = (stage) => (stage === null ? '不拨' : stage === -1 ? '打开前' : stage === 3 ? '读完后' : `第 ${stage} 段`);
const cases = [];
for (const edit of [null, 'adopted', 'elsewhere']) {
  for (const at of edit ? [-1, 0, 1, 2, 3] : [null]) {
    for (const move of [null, 0, 1, 2, 3]) {
      cases.push({ edit, at, move });
      if (edit && at === move) cases.push({ edit, at, move, order: 'move' });
    }
  }
}

for (const edit of [null, 'adopted', 'elsewhere']) {
  const own = cases.filter((one) => one.edit === edit);
  const names = { adopted: '采纳改过的那处后来被改了', elsewhere: '别处被改了', null: '内容没变' };
  test(`重新载入后到达的先后排一遍（${names[edit]}，${own.length} 种）：控件停在哪、画出什么都一样`, async (t) => {
    for (const one of own) {
      const label = `改在${edit ? when(one.at) : '无'}、拨在${when(one.move)}${one.order ? '（同一段先拨后改）' : ''}`;
      await t.test(label, async (tt) => check(await play(tt, one), one, label));
    }
  });
}

/** 采纳过一次、关掉页面，`edit` 在关着的时候发生。 */
async function left(t, edit) {
  const env = await adoptPage(t, { compute: BOTH, controls: CONTROLS, elements: BOARD });
  const view = await env.open();
  view.panel().set({ times: 3, lift: 2 });
  await view.quiet();
  await view.adopt();
  await view.quiet();
  if (edit) await env.others(EDITS[edit].write);
  return env;
}
const move = (view) => view.panel().set({ ...view.state().inputs, times: 5 });

for (const edit of [null, 'adopted']) {
  for (const moved of [false, true]) {
    const label = `${edit ? '那处后来被改了' : '内容没变'}、${moved ? '等的时候拨过' : '没拨'}`;
    test(`回执晚过面板肯等的时限才到（${label}）：到了照样改判`, async (t) => {
      const env = await left(t, edit);
      const release = env.hold(STAGES[1]);
      const view = await env.open();
      await release.reached;
      if (moved) {
        move(view);
        // 面板等够了、说还没读到：时限确实过了。
        await waitFor(() => view.state().problem !== null, '过了时限', 8000);
      } else await sleep(1700); // 只要过了面板肯等的 1.5 秒：多睡不影响结果。
      release();
      await waitFor(() => !view.panel().learning, '都读到了');
      await view.quiet();
      await check({ env, view }, { edit, move: moved ? 0 : null }, label);
    });

    for (const order of ['记录先到', '内容先到']) {
      if (order === '内容先到' && !moved) continue; // 就是上面排过的那些。
      test(`内容还没读进来就开了面板（${label}、${order}）：都到齐以后停的地方一样`, async (t) => {
        const env = await left(t, edit);
        const release = order === '内容先到' ? env.hold(STAGES[1]) : null;
        const view = await env.open({ unloaded: true });
        if (release) await release.reached;
        else await waitFor(() => !view.panel().learning, '记录读到了');
        if (moved) move(view);
        await view.load();
        release?.();
        await waitFor(() => !view.panel().learning, '都读到了');
        await view.quiet();
        await check({ env, view }, { edit, move: moved ? 0 : null }, `${label}、${order}`);
      });
    }
  }
}

/** 采纳过 `{ times: 3, lift: 2 }` 的一页。 */
async function adopted(t) {
  const env = await adoptPage(t, { compute: BOTH, controls: CONTROLS, elements: BOARD });
  const view = await env.open();
  view.panel().set({ times: 3, lift: 2 });
  await view.quiet();
  await view.adopt();
  await view.quiet();
  return { env, view };
}
/** 采纳改过的那处被别处改了：控件停在哪。 */
async function changedUnder({ env, view }) {
  await env.others(EDITS.adopted.write);
  await waitFor(() => EDITS.adopted.seen(view.docs()), '改动到了这一页');
  await view.quiet();
  await waitFor(() => view.state().adopted === null, '那次采纳不再立着');
  return view.state().inputs;
}

test('「还原」之后，还原前拨过的控件又跟着走', async (t) => {
  const page = await adopted(t);
  page.view.panel().set({ times: 3, lift: 5 });
  page.view.panel().reset();
  page.view.panel().set({ ...page.view.state().inputs, times: 4 });
  await page.view.quiet();
  assert.deepEqual(await changedUnder(page), { times: 4, lift: 0 });
});

test('采纳进去之后，采纳前拨过的控件又跟着走', async (t) => {
  const page = await adopted(t);
  page.view.panel().set({ ...page.view.state().inputs, times: 4 });
  await page.view.quiet();
  assert.deepEqual(await changedUnder(page), { times: 4, lift: 0 });
});

test('读回来之前点的那一下，和停着的数一样也算拨过（预设点到的就停在预设上）', async (t) => {
  const env = await adoptPage(t, { compute: BOTH, controls: CONTROLS, elements: BOARD });
  let view = await env.open();
  view.panel().set({ times: 3, lift: 2 });
  await view.quiet();
  await view.adopt();
  await view.quiet();
  await env.others(EDITS.adopted.write);
  const release = env.hold(/\/adoptions$/);
  view = await env.open();
  await release.reached;
  // 预设：两个控件都点到了，「几倍」的数和这会儿停着的一样。
  view.panel().touch(['times', 'lift']);
  view.panel().set({ times: 3, lift: 5 });
  release();
  await view.quiet();
  assert.deepEqual(view.state().inputs, { times: 3, lift: 5 });
});

// 文档面板走同一套；这里走编辑器接给「调整」那一块的 set（预设和单个控件都经它）。
const LONG = '第二段说得很细，细到不必要。';
const DOC = `# 题\n\n第一段。\n\n${LONG}\n\n第三段。\n`;

async function reloadedText(t) {
  const env = await tunePage(t, {
    content: DOC,
    anchor: '第一段。',
    controls: [
      { id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 },
      { id: 'last', kind: 'toggle', label: '第三段也改', value: false },
    ],
    compute: `(inputs, artifact, kit) => [
      ...(inputs.brief > 0.5 && kit.count(${JSON.stringify(LONG)}) ? kit.replace(${JSON.stringify(LONG)}, '第二段。') : []),
      ...(inputs.last && kit.count('第三段') ? kit.replace('第三段', '三') : []),
    ]`,
  });
  let page = await env.open();
  page.panel.set({ brief: 0.6, last: true });
  await waitFor(() => page.panel.state().ready, '效果画出来');
  await page.panel.adopt();
  await env.onDisk(DOC.replace(LONG, '第二段。').replace('第三段', '三'));
  await env.agent('三。', '第三段后来改了。');
  const release = env.net.hold('/adoptions');
  page = await env.open();
  assert.deepEqual(page.panel.state().inputs, { brief: 0.6, last: true }, '读回来之前停在上次采纳的取值上');
  return { env, page, release };
}

test('文档：读回来之前只拨一个控件，另一个跟着改判走', async (t) => {
  const { page, release } = await reloadedText(t);
  page.panel.set({ brief: 0.9 });
  release();
  await waitFor(() => page.panel.state().adopted === null && !page.panel.state().busy, '改判', 5000);
  assert.deepEqual(page.panel.state().inputs, { brief: 0.9, last: false });
});

test('文档：读回来之前点的预设，和停着的数一样的那一项也停在预设上', async (t) => {
  const { page, release } = await reloadedText(t);
  page.panel.set({ brief: 0.6, last: false });
  release();
  await waitFor(() => page.panel.state().adopted === null, '改判', 5000);
  assert.deepEqual(page.panel.state().inputs, { brief: 0.6, last: false });
});
