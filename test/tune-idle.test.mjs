// 「这会儿不起作用，被「紧凑」挡着」（editor-kit/src/proposals.ts 的 consider、tune/body.ts 的 idle）：两个控件都写同一处、
// 后写的赢时，拨了却没用的那一个底下写一句；放回一个就没。算的是 plugin/lib/proposal/probe.mjs 那一份，它自己的用例在 proposal-probe.test.mjs。
// 白板、文档、网页各从头接到尾（真的模块、视图能力、面板、沙盒）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, panel as proposals } from './support/adopt-page.mjs';
import { editorSource } from './support/editor.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { opening } from './support/real-panel.mjs';
import { tunePage } from './support/tune-page.mjs';
import { webPage } from './support/tune-web.mjs';

const { useProposals } = proposals;
const { panelBody } = await editorSource()('editor-kit/src/tune/body');
/** 装在面板上，回答「停手以后该说的说完了」的等法：最后那一轮 `consider` 做完了，或者没有画着的、没什么可说。装好以后再拨。 */
const heeded = (panel) => {
  for (const field of ['consider', 'pondering', 'shown']) assert.ok(field in panel, `没有 ${field}：拿到的不是面板本身，这么等当场就过`);
  let done = panel.pondering;
  const { consider } = panel;
  panel.consider = async (...given) => {
    const mine = panel.pondering;
    await consider.apply(panel, given);
    done = mine;
  };
  return () => waitFor(() => !panel.shown || done === panel.pondering, '该说的说完了');
};

const GAP = { id: 'gap', kind: 'slider', label: '间距', min: 180, max: 400, step: 20, value: 200 };
const DENSITY = { id: 'density', kind: 'choice', label: '密度', options: [{ value: 'free', label: '不管' }, { value: 'tight', label: '紧凑' }, { value: 'loose', label: '宽松' }], value: 'free' };
const PAINT = { id: 'paint', kind: 'toggle', label: '标蓝', value: false };
const note = (x, text) => ({ type: 'note', x, y: 0, w: 160, h: 120, text, color: 'yellow' });

/** 间距先写，密度不是「不管」时再写一遍盖掉它。 */
const fighting = {
  elements: { 'elements/a': note(0, '甲'), 'elements/b': note(200, '乙') },
  controls: [GAP, DENSITY, PAINT],
  compute: `(inputs, artifact) => {
    let x = artifact.docs['elements/a'].x + inputs.gap;
    if (inputs.density !== 'free') x = artifact.docs['elements/a'].x + { tight: 180, loose: 300 }[inputs.density];
    const now = artifact.docs['elements/b'];
    const patch = { ...(now.x !== x ? { x } : {}), ...(inputs.paint && now.color !== 'blue' ? { color: 'blue' } : {}) };
    return Object.keys(patch).length ? [{ op: 'update', path: 'elements/b', patch }] : [];
  }`,
};
const START = `(artifact) => ({ gap: artifact.docs['elements/b'].x - artifact.docs['elements/a'].x, density: 'free', paint: artifact.docs['elements/b'].color === 'blue' })`;
/** 两个加在一起：谁都没被压过。 */
const adding = { ...fighting, compute: `(inputs, artifact) => {
  const x = artifact.docs['elements/a'].x + inputs.gap + { free: 0, tight: -40, loose: 40 }[inputs.density];
  return x === artifact.docs['elements/b'].x ? [] : [{ op: 'update', path: 'elements/b', patch: { x } }];
}` };

const words = (panel) => {
  const { proposal, state, asides } = panel;
  const body = panelBody({ proposal, thread: { id: 't', messages: [] }, state, asides, stands: false, restChanges: false, version: 1, redo: { kind: 'ask' }, canEdit: true, unsure: '', enabled: (id, inputs) => {
    const { when } = proposal.controls.find((one) => one.id === id);
    return !when || when.is.includes(inputs[when.id]);
  } });
  return Object.fromEntries(proposal.controls.map(({ id }) => [id, body.idle(id)]).filter(([, said]) => said !== null));
};
const onBoard = async (t, given) => {
  const env = await adoptPage(t, given);
  const page = await env.open();
  await waitFor(() => page.idle() && (!given.start || page.state().measured), '歇下来');
  const calm = heeded(page.panel());
  return { ...env, page, calm, said: () => words(page.panel()), move: async (inputs) => (page.move(inputs), waitFor(() => page.idle() && (page.state().ready || !page.effect() || Object.keys(page.effect()).length === 0), '算完')) };
};
const TIGHT = '这会儿不起作用，被「紧凑」挡着';

test('白板：两个都拨过，被盖掉的那个写着听谁的；放回任一个就没；带 start 的一样', async (t) => {
  for (const start of [undefined, START]) {
    const { page, said, move, calm } = await onBoard(t, { ...fighting, start });
    await move({ gap: 300 });
    await calm();
    assert.deepEqual(said(), {}, '只拨了一个');
    await move({ density: 'tight' });
    await waitFor(() => said().gap === TIGHT, '写了');
    assert.deepEqual(said(), { gap: TIGHT });
    // 不相干的一个再拨，话还在；换了一档，话跟着换。
    await move({ paint: true });
    await calm();
    assert.deepEqual(said(), { gap: TIGHT });
    await move({ density: 'loose' });
    await waitFor(() => said().gap === TIGHT.replace('紧凑', '宽松'), '换了一档');
    // 拨过又拨回原值。
    await move({ density: 'free' });
    await waitFor(() => Object.keys(said()).length === 0, '放回密度');
    await move({ density: 'tight' });
    await waitFor(() => said().gap === TIGHT, '又写了');
    await move({ gap: 200 });
    await waitFor(() => Object.keys(said()).length === 0, '放回间距');
    await calm();
    assert.deepEqual(said(), {});
    // 恢复：马上没。
    await move({ gap: 300 });
    await waitFor(() => said().gap === TIGHT, '再写');
    page.reset();
    assert.deepEqual(said(), {});
  }
});

test('白板：合起来算的不写；拨到同一个结果上的也不写', async (t) => {
  const { said, move, calm } = await onBoard(t, adding);
  await move({ gap: 300 });
  await move({ density: 'tight' });
  await calm();
  assert.deepEqual(said(), {});
  // 正好凑回原样：没有改动，两个照样都起作用。
  await move({ gap: 240 });
  await calm();
  assert.deepEqual(said(), {});
});

test('白板：采纳过再拨也对', async (t) => {
  for (const start of [undefined, START]) {
    const { page, said, move, calm } = await onBoard(t, { ...fighting, start });
    await move({ paint: true });
    await page.adopt();
    await page.quiet();
    assert.deepEqual(said(), {});
    await move({ gap: 300 });
    await move({ density: 'loose' });
    await waitFor(() => said().gap === TIGHT.replace('紧凑', '宽松'), '采纳过再拨');
    // 一采纳就没：控件停到采纳的那一组上，谁都没拨过。
    await page.adopt();
    assert.deepEqual(said(), {});
    await page.quiet();
    await calm();
    assert.deepEqual(said(), {});
  }
});

test('白板：找不出是谁压着的只写半句；被 when 关着的不写', async (t) => {
  // 三个里有两个都压着间距：放回哪一个它都还是不起作用。
  const both = { ...PAINT, id: 'pin', label: '钉住' };
  const compute = `(inputs, artifact) => {
    const x = artifact.docs['elements/a'].x + (inputs.density !== 'free' || inputs.pin ? 300 : inputs.gap);
    return x === artifact.docs['elements/b'].x ? [] : [{ op: 'update', path: 'elements/b', patch: { x } }];
  }`;
  const { said, move } = await onBoard(t, { ...fighting, controls: [GAP, DENSITY, both], compute });
  await move({ gap: 380 });
  await move({ density: 'tight' });
  await move({ pin: true });
  await waitFor(() => said().gap === '这会儿不起作用', '说不出是谁');
  const gated = await onBoard(t, { ...fighting, controls: [{ ...GAP, when: { id: 'density', is: ['free'] } }, DENSITY, PAINT] });
  await gated.move({ gap: 300 });
  await gated.move({ density: 'tight' });
  await gated.calm();
  assert.deepEqual(gated.said(), {});
});

test('白板：算的时候又拨了，那次的话不作数；先看不打断也不改话', async (t) => {
  const { page, said, move, calm } = await onBoard(t, fighting);
  await move({ gap: 300 });
  await move({ density: 'tight' });
  // 刚开始算就拨回去。
  const host = page.panel().deps.host();
  const { tries } = host;
  let gate = Promise.withResolvers();
  let asked = 0;
  host.tries = async (...given) => {
    const own = await tries(...given);
    return { ...own, overruled: async (...rest) => {
      asked += 1;
      const answer = await own.overruled(...rest).catch((error) => error);
      await gate.promise;
      if (answer instanceof Error) throw answer;
      return answer;
    } };
  };
  t.after(() => (host.tries = tries));
  await waitFor(() => asked === 1, '开始算');
  const heard = [];
  const stop = useProposals.subscribe(() => heard.push(said()));
  t.after(stop);
  // （新的一次还没算好时，旧的那次答了。）
  const moved = move({ density: 'free' });
  gate.resolve();
  await moved;
  await calm();
  stop();
  assert.ok(page.state().ready && heard.length > 0);
  assert.deepEqual(heard.filter((one) => Object.keys(one).length > 0), [], '那次的话没写出来');
  // 停在一项上看：话留着，看的不受影响。
  gate = Promise.withResolvers();
  gate.resolve();
  await move({ density: 'tight' });
  await waitFor(() => said().gap === TIGHT, '写了');
  page.panel().peek({ density: 'loose' });
  await waitFor(() => page.drawn().elements.find((one) => one.id === 'b').x === 300, '先看');
  assert.equal(page.state().inputs.density, 'tight');
  page.panel().peek(null);
  await waitFor(() => page.drawn().elements.find((one) => one.id === 'b').x === 180, '回去');
  assert.deepEqual(said(), { gap: TIGHT });
});

test('文档：被别的开关关掉的（两个不写同一处），说的是被谁挡着', async (t) => {
  const flip = (id, label) => ({ id, kind: 'toggle', label, value: false });
  const { open } = await tunePage(t, { content: '标题：短\n\n正文：松\n', anchor: '正文', controls: [flip('long', '长标题'), flip('tight', '紧凑')], compute: `(inputs, artifact) => {
    const text = artifact.docs['text/body'].text;
    let next = text;
    if (inputs.long && !inputs.tight) next = next.replace('标题：短', '标题：长');
    if (inputs.tight) next = next.replace('正文：松', '正文：紧');
    return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
  }` });
  const page = await open();
  const said = () => words({ proposal: page.panel.proposal(), state: page.panel.state(), asides: page.panel.asides() });
  page.panel.set({ long: true });
  await waitFor(() => page.panel.state().ready, '拨了');
  page.panel.set({ tight: true });
  await waitFor(() => said().long !== undefined, '写了');
  assert.deepEqual(said(), { long: '这会儿不起作用，被「紧凑」挡着' });
  page.panel.set({ tight: false });
  await waitFor(() => Object.keys(said()).length === 0, '放回去就又起作用');
});

test('文档：后写的赢，那句对；别人改了文档照样在', async (t) => {
  const DOC = '# 题 🎈\n\n语气：平\n\n尾巴\n';
  const pick = (id, label, values) => ({ id, kind: 'choice', label, options: values.map((value) => ({ value, label: value })), value: values[0] });
  const { open, person } = await tunePage(t, { content: DOC, anchor: '语气', controls: [pick('tone', '语气', ['平', '热', '冷']), pick('mode', '场合', ['随意', '正式'])], compute: `(inputs, artifact) => {
    const text = artifact.docs['text/body'].text;
    let next = text.replace(/^语气：.*$/m, '语气：' + inputs.tone);
    if (inputs.mode === '正式') next = next.replace(/^语气：.*$/m, '语气：郑重');
    return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
  }` });
  const page = await open();
  const said = () => words({ proposal: page.panel.proposal(), state: page.panel.state(), asides: page.panel.asides() });
  const [, inside] = opening(() => page.reopen());
  const calm = heeded(inside);
  page.panel.set({ tone: '热' });
  await waitFor(() => page.panel.state().ready, '拨了');
  page.panel.set({ mode: '正式' });
  await waitFor(() => said().tone === '这会儿不起作用，被「正式」挡着', '写了');
  await person(DOC.replace('尾巴', '新尾巴'));
  await waitFor(() => page.effect()?.includes('新尾巴'), '照新的重画');
  await calm();
  assert.deepEqual(said(), { tone: '这会儿不起作用，被「正式」挡着' });
  page.panel.set({ mode: '随意' });
  await waitFor(() => Object.keys(said()).length === 0, '放回去');
});

test('网页：后写的赢，那句对', async (t) => {
  const PAGE = '<!doctype html>\n<meta charset="utf-8">\n<style>\n  .card { padding: 20px; color: red; }\n</style>\n<div class="card">内容</div>\n';
  const env = await webPage(t, { content: PAGE, panels: [{ at: '内容', controls: [{ ...GAP, id: 'pad', label: '留白', min: 8, max: 40, step: 4, value: 20 }, DENSITY], compute: `(inputs, artifact) => {
    const text = artifact.docs['text/body'].text;
    const pad = { free: inputs.pad, tight: 8, loose: 32 }[inputs.density];
    const next = text.replace(/padding: \\d+px/, 'padding: ' + pad + 'px');
    return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
  }` }], frame: { patchMs: 30 } });
  const page = await env.open();
  const panel = page.panel();
  const said = () => panel.asides().idle;
  panel.set('pad', 36);
  await waitFor(() => panel.state().ready, '拨了');
  panel.set('density', 'tight');
  await waitFor(() => said().pad === 'density', '写了');
  panel.set('density', 'free');
  await waitFor(() => Object.keys(said()).length === 0, '放回去');
});
