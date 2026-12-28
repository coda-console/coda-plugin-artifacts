// 换着试（lib/proposal/probe.mjs）：哪个控件管着哪几处、这会儿起不起作用、被谁挡着、两个控件抢不抢同一处。
import assert from 'node:assert/strict';
import test from 'node:test';
import { contested, governs, overruled, reaching } from '../plugin/lib/proposal/probe.mjs';
import { defaultInputs } from '../plugin/lib/proposal/schema.mjs';
import { valuesOf } from '../plugin/lib/proposal/tryout.mjs';
import { equal } from '../plugin/lib/proposal/values.mjs';

const slider = (id, value, max = 4) => ({ id, kind: 'slider', label: id, min: 0, max, step: 1, value });
const choice = (id, value, options) => ({ id, kind: 'choice', label: id, value, options: options.map((one) => ({ value: one, label: one })) });
const toggle = (id, value = false) => ({ id, kind: 'toggle', label: id, value });
const DOCS = { 'elements/a': { type: 'note', x: 0, w: 10 }, 'elements/b': { type: 'note', x: 50, w: 10 } };

/** `write(取值)` 回答 { 元素: { 字段: 值 } 或 null }；和原来一样的不算改动，跟真的一样。 */
function panel(controls, write) {
  const proposal = { controls, presets: [] };
  let calls = 0;
  const ask = async (inputs) => {
    calls += 1;
    const out = {};
    for (const [id, patch] of Object.entries(write(inputs))) {
      const path = `elements/${id}`;
      const next = patch === null ? null : { ...DOCS[path], ...patch };
      if (!equal(next ?? undefined, DOCS[path])) out[path] = next;
    }
    return out;
  };
  return { proposal, ask, rest: defaultInputs(proposal), calls: () => calls };
}
const over = ({ proposal, ask, rest }, inputs) => overruled(proposal, { inputs: { ...rest, ...inputs }, rest }, ask);
const fights = async ({ proposal, ask }) => (await contested(proposal, { docs: DOCS, ask })).found.map(({ loser, winner, value, places }) => ({ loser: loser.id, winner: winner.id, value, places: places.map(({ keys }) => keys.join('.')) }));

const DENSE = { loose: 30, normal: null, tight: 4 };
/** 「密度」和「间距」都写宽，密度后写、挑了「照原样」以外的就盖掉间距。 */
const dense = () => panel([slider('gap', 0), choice('dense', 'normal', Object.keys(DENSE))], ({ gap, dense: at }) => ({ a: { w: DENSE[at] ?? 10 + gap } }));

test('两个都拨过、后写的盖掉先写的：说出谁挡着谁；放回挡着的那个就没事', async () => {
  assert.deepEqual(await over(dense(), { gap: 3, dense: 'tight' }), { gap: 'dense' });
  assert.deepEqual(await over(dense(), { gap: 3 }), {}, '「密度」在原处');
  assert.deepEqual(await over(dense(), { gap: 0, dense: 'tight' }), {}, '拨过又拨回原值的不算拨着');
});

test('被别的控件关掉的（没写 when，两个也不写同一处）：同样说出是谁挡着', async () => {
  const shut = panel([toggle('a'), toggle('b')], ({ a, b }) => ({ a: { w: a && !b ? 20 : 10 }, b: { w: b ? 30 : 10 } }));
  assert.deepEqual(await over(shut, { a: true, b: true }), { a: 'b' });
  assert.deepEqual(await fights(shut), [], '没抢同一处');
});

test('合起来算的（间距乘整体缩放）谁也没挡着谁', async () => {
  const both = panel([slider('gap', 1), slider('zoom', 1)], ({ gap, zoom }) => ({ a: { x: gap * zoom + gap }, b: { x: 50 + gap * zoom } }));
  assert.deepEqual(await over(both, { gap: 3, zoom: 2 }), {});
  assert.deepEqual(await fights(both), []);
});

test('只在原处和现在这一档上碰巧一样的，照样起作用', async () => {
  // 间距 0 和 3 都写 13：光放回原处看不出来。
  const tricky = panel([slider('gap', 0), toggle('wide')], ({ gap, wide }) => ({ a: { x: gap === 3 ? 0 : gap }, b: { w: wide ? 20 : 10 } }));
  assert.deepEqual(await over(tricky, { gap: 3, wide: true }), {});
});

test('放回哪一个都不管用的，只说不起作用；被 when 关着的不说', async () => {
  // 两个开关各自都能盖掉间距：放回一个，另一个还盖着。
  const two = panel([slider('gap', 0), toggle('one'), toggle('two')], ({ gap, one, two: other }) => ({ a: { w: one || other ? 99 : 10 + gap }, b: { w: 10 + Number(one) + 2 * Number(other) } }));
  assert.deepEqual(await over(two, { gap: 2, one: true, two: true }), { gap: null });
  const gated = panel([{ ...slider('gap', 0), when: { id: 'free', is: [true] } }, toggle('free', true)], ({ gap, free }) => ({ a: { w: free ? 10 + gap : 99 } }));
  assert.deepEqual(await over(gated, { gap: 2, free: false }), {});
});

test('有一档算不出来的，不说它不起作用；让给更新的一次就整轮不算', async () => {
  const one = dense();
  const ask = async (inputs) => {
    if (inputs.gap === 1) throw Object.assign(new Error('坏'), { code: 'error' });
    return one.ask(inputs);
  };
  assert.deepEqual(await over({ ...one, ask }, { gap: 3, dense: 'tight' }), {});
  const gone = async () => {
    throw Object.assign(new Error('有新的'), { code: 'superseded' });
  };
  await assert.rejects(over({ ...one, ask: gone }, { gap: 3, dense: 'tight' }), { code: 'superseded' });
});

test('说「不起作用」之前每一档都试过：只在没抽到的那一档上起作用的，不说它', async () => {
  const narrow = panel([slider('gap', 0, 100), toggle('compact')], ({ gap, compact }) => ({ a: { x: compact ? Math.max(0, 10 - Math.abs(gap - 37)) : gap } }));
  assert.deepEqual(await over(narrow, { gap: 10, compact: true }), {});
  assert.deepEqual(await fights(narrow), []);
  // 真压住的照样报。
  const held = panel([slider('gap', 0, 100), toggle('compact')], ({ gap, compact }) => ({ a: { x: compact ? 8 : gap } }));
  assert.deepEqual(await over(held, { gap: 10, compact: true }), { gap: 'compact' });
  assert.deepEqual(await fights(held), [{ loser: 'gap', winner: 'compact', value: true, places: ['elements/a.x'] }]);
});

test('列不全档的（换一版）、有一档算不出来的：面板不说，试跑只说看着像、没试全', async () => {
  const seed = { id: 'turn', kind: 'seed', label: 'turn', value: 0 };
  const unlisted = panel([seed, toggle('fixed')], ({ turn, fixed }) => ({ a: { x: fixed ? 8 : turn + 1 } }));
  assert.deepEqual(await over(unlisted, { turn: 3, fixed: true }), {});
  const looked = await contested(unlisted.proposal, { docs: DOCS, ask: unlisted.ask });
  assert.deepEqual(looked.found, []);
  assert.deepEqual(looked.unsure.map(({ loser, winner }) => [loser.id, winner.id]), [['turn', 'fixed']]);
  const held = panel([slider('gap', 0, 100), toggle('compact')], ({ gap, compact }) => ({ a: { x: compact ? 8 : gap } }));
  const ask = async (inputs) => {
    if (inputs.gap === 37) throw Object.assign(new Error('坏'), { code: 'error' });
    return held.ask(inputs);
  };
  assert.deepEqual(await over({ ...held, ask }, { gap: 10, compact: true }), {});
  const part = await contested(held.proposal, { docs: DOCS, ask });
  assert.deepEqual([part.found, part.unsure.map(({ loser, winner, value }) => [loser.id, winner.id, value])], [[], [['gap', 'compact', true]]]);
});

test('名字管着哪几样：挑一个的每一档都看，滑杆找到不一样的就够，怎么拨都不变的一份也没有', async () => {
  const each = panel([choice('look', 'none', ['none', 'left', 'right'])], ({ look }) => (look === 'left' ? { a: { w: 20 } } : look === 'right' ? { b: { w: 20 } } : {}));
  const found = await governs(each.proposal, 'look', { inputs: each.rest, rest: each.rest }, each.ask);
  assert.deepEqual(found.map((one) => Object.keys(one)), [['elements/a'], ['elements/b']]);
  const long = panel([slider('gap', 0, 20)], ({ gap }) => ({ a: { w: 10 + gap } }));
  assert.equal((await governs(long.proposal, 'gap', { inputs: long.rest, rest: long.rest }, long.ask)).length, 1);
  assert.ok(long.calls() <= 3, `一共算了 ${long.calls()} 次`);
  const idle = dense();
  assert.deepEqual(await governs(idle.proposal, 'gap', { inputs: { gap: 3, dense: 'tight' }, rest: idle.rest }, idle.ask), []);
});

test('归拨过的控件要的几份：先放回原处（报得出毛病），再一个个换', async () => {
  const one = dense();
  const asked = [];
  const ask = async (inputs, { quiet }) => {
    asked.push([inputs.gap, inputs.dense, quiet]);
    if (inputs.gap === 4) throw Object.assign(new Error('坏'), { code: 'error' });
    return one.ask(inputs);
  };
  const { still, by, untold, probes } = await reaching(one.proposal, { moved: ['gap', 'dense'], inputs: { gap: 1, dense: 'tight' }, rest: one.rest }, ask);
  assert.deepEqual(asked, [[0, 'normal', false], [0, 'tight', true], [4, 'tight', true], [1, 'normal', true], [1, 'loose', true]]);
  assert.deepEqual([still, untold, by.map(([id, own]) => [id, own.length]), probes.length], [{}, true, [['gap', 1], ['dense', 2]], 4]);
});

test('抢同一处：说出写哪两个、哪一处、拨到哪一档、听谁的', async () => {
  assert.deepEqual(await fights(dense()), [{ loser: 'gap', winner: 'dense', value: 'loose', places: ['elements/a.w'] }]);
  // 只压住一部分的也要说：间距另外还管着乙的位置。
  const part = panel([slider('gap', 0), toggle('auto')], ({ gap, auto }) => ({ a: { w: auto ? 40 : 10 + gap }, b: { x: 50 + gap } }));
  assert.deepEqual(await fights(part), [{ loser: 'gap', winner: 'auto', value: true, places: ['elements/a.w'] }]);
  assert.deepEqual(await over(part, { gap: 2, auto: true }), {}, '还有别处起作用，面板上不说');
});

test('不算抢的：那样东西整个拿走了、那一档下被 when 关着、滑杆拨到 0 才没用', async () => {
  const drop = panel([slider('gap', 0), toggle('hide')], ({ gap, hide }) => ({ a: hide ? null : { w: 10 + gap } }));
  assert.deepEqual(await fights(drop), []);
  const gated = panel([{ ...slider('gap', 0), when: { id: 'free', is: [true] } }, toggle('free', true)], ({ gap, free }) => ({ a: { w: free ? 10 + gap : 99 } }));
  assert.deepEqual(await fights(gated), []);
  const zoom = panel([slider('gap', 1), slider('zoom', 2)], ({ gap, zoom: by }) => ({ a: { x: gap * by - 2 } }));
  assert.deepEqual(await fights(zoom), []);
});

test('文字按给的切法对：同一行里各写各的声明不算抢，写同一条才算', async () => {
  const page = '.a { gap: 1px; pad: 1px }\n';
  const units = () => ({ from, to }) => [page.lastIndexOf(' ', page.lastIndexOf(':', from)) + 1, page.slice(to).search(/[;}]/) + to];
  const run = async (write) => {
    const proposal = { controls: [slider('gap', 1), toggle('tight')], presets: [] };
    const ask = async (inputs) => {
      const text = write(inputs);
      return text === page ? {} : { 'text/body': { text } };
    };
    return (await contested(proposal, { docs: { 'text/body': { text: page } }, units, ask })).found.map(({ loser, winner, places }) => [loser.id, winner.id, places.map(({ was }) => was.trim())]);
  };
  assert.deepEqual(await run(({ gap, tight }) => page.replace('gap: 1px', `gap: ${gap}px`).replace('pad: 1px', `pad: ${tight ? 9 : 1}px`)), []);
  assert.deepEqual(await run(({ gap, tight }) => page.replace('gap: 1px', `gap: ${tight ? 7 : gap}px`)), [['gap', 'tight', ['gap: 1px']]]);
});

test('时间到了就停，说还差几对', async () => {
  const one = dense();
  const { found, left } = await contested(one.proposal, { docs: DOCS, ask: one.ask, expired: (() => { let n = 0; return () => (n += 1) > 2; })() });
  assert.deepEqual([found, left], [[], 2]);
});

test('每一档试到一半到点了：一个结果都没拿到、只拿到一个也不当成「照样起作用」，算没试全', async () => {
  for (const reached of [0, 1, 5]) {
    const held = panel([slider('gap', 0, 100), toggle('compact')], ({ gap, compact }) => ({ a: { x: compact ? 8 : gap } }));
    // 粗看那一遍最后一档是 100；之后的就是一档一档地试，做完 `reached` 档到点。
    let fine = false;
    let done = 0;
    const ask = async (inputs) => {
      const result = await held.ask(inputs);
      if (fine) done += 1;
      if (inputs.compact && inputs.gap === 100) fine = true;
      return result;
    };
    const { found, unsure } = await contested(held.proposal, { docs: DOCS, ask, expired: () => fine && done >= reached });
    assert.deepEqual([found, unsure.map(({ loser, winner, value }) => [loser.id, winner.id, value])], [[], [['gap', 'compact', true]]], `做完 ${reached} 档到点`);
  }
});

/* ---- 随机：和笨办法（每个取值都换一遍）对 ---- */

function randomPanel(seed) {
  let state = (seed * 2654435761 + 12345) >>> 0;
  const next = (n) => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return (state >>> 8) % n;
  };
  const controls = Array.from({ length: 2 + next(3) }, (_, n) => {
    const id = `c${n}`;
    const kind = next(3);
    return kind === 0 ? slider(id, next(3), 3) : kind === 1 ? choice(id, 'p', ['p', 'q', 'r']) : toggle(id, next(2) === 1);
  });
  const number = (control, value) => (typeof value === 'number' ? value : typeof value === 'boolean' ? Number(value) : 'pqr'.indexOf(value));
  // 每条写法：谁、写哪一处、相加还是盖掉、离了哪一档才写。
  const rules = Array.from({ length: 2 + next(5) }, () => ({ by: next(controls.length), at: ['a.x', 'a.w', 'b.x', 'b.w'][next(4)], how: ['add', 'set', 'set-off', 'times', 'drop'][next(20) === 0 ? 4 : next(4)], k: 1 + next(4) }));
  const write = (inputs) => {
    const out = { a: { x: 0, w: 10 }, b: { x: 50, w: 10 } };
    for (const { by, at, how, k } of rules) {
      const control = controls[by];
      const n = number(control, inputs[control.id]);
      const [id, field] = at.split('.');
      if (out[id] === null) continue;
      if (how === 'add') out[id][field] += n * k;
      else if (how === 'times') out[id][field] *= n;
      else if (how === 'set') out[id][field] = 100 + n * k;
      else if (how === 'set-off' && !equal(inputs[control.id], control.value)) out[id][field] = 200 + (n % 2) * k;
      else if (how === 'drop' && n === 1) out[id] = null;
    }
    return out;
  };
  const inputs = Object.fromEntries(controls.map((control) => [control.id, valuesOf(control)[next(valuesOf(control).length)]]));
  return { ...panel(controls, write), inputs, rules };
}

test('随机 600 块面板：谁不起作用、被谁挡着、抢不抢同一处，和笨办法一样', async () => {
  const seen = { off: 0, held: 0, alone: 0, fights: 0 };
  for (let seed = 1; seed <= 600; seed += 1) {
    const one = randomPanel(seed);
    const { proposal, ask, rest, inputs } = one;
    const constant = async (id, at) => {
      const list = [];
      for (const value of valuesOf(proposal.controls.find((control) => control.id === id))) list.push(JSON.stringify(Object.entries(await ask({ ...at, [id]: value })).sort()));
      return new Set(list).size === 1;
    };
    const want = {};
    const moved = proposal.controls.map(({ id }) => id).filter((id) => inputs[id] !== rest[id]);
    if (moved.length >= 2) {
      for (const id of moved) {
        if (!(await constant(id, inputs))) continue;
        want[id] = null;
        for (const other of moved) {
          if (other === id || (await constant(id, { ...inputs, [other]: rest[other] }))) continue;
          want[id] = other;
          break;
        }
      }
    }
    assert.deepEqual(await over(one, inputs), want, `种子 ${seed}：${JSON.stringify({ rules: one.rules, inputs })}`);
    for (const by of Object.values(want)) by === null ? (seen.alone += 1) : (seen.held += 1);

    // 抢同一处：每个字段分开比。
    const at = async (given, path, key) => {
      const changes = await ask(given);
      const doc = path in changes ? changes[path] : DOCS[path];
      return doc === null ? 'gone' : doc[key];
    };
    const wanted = [];
    for (const loser of proposal.controls) {
      for (const winner of proposal.controls) {
        if (loser === winner) continue;
        const pressed = new Map(); // 拨到的档 → 压住的几处
        const live = new Map(); // 拨到的档 → 两个都起作用的有几处
        const off = valuesOf(winner).filter((value) => value !== winner.value);
        for (const path of Object.keys(DOCS)) {
          for (const key of ['x', 'w']) {
            const swept = async (base, control) => {
              const list = [];
              for (const value of valuesOf(control)) list.push(await at({ ...base, [control.id]: value }, path, key));
              return list;
            };
            if (new Set(await swept(rest, loser)).size === 1 || new Set(await swept(rest, winner)).size === 1) continue;
            for (const value of off) {
              const list = await swept({ ...rest, [winner.id]: value }, loser);
              if (list[0] === 'gone' || (await at({ ...rest, [winner.id]: value }, path, key)) === (await at(rest, path, key))) continue;
              if (new Set(list).size === 1) pressed.set(value, [...(pressed.get(value) ?? []), `${path}.${key}`]);
              else live.set(value, (live.get(value) ?? 0) + 1);
            }
          }
        }
        for (const value of [...pressed.keys()]) if ((live.get(value) ?? 0) > pressed.get(value).length) pressed.delete(value);
        if (winner.kind === 'slider' ? pressed.size === off.length && off.length > 0 : pressed.size > 0) {
          const value = off.find((one) => pressed.has(one));
          wanted.push({ loser: loser.id, winner: winner.id, value, places: pressed.get(value).sort() });
        }
      }
    }
    assert.deepEqual((await fights(one)).map((found) => ({ ...found, places: found.places.sort() })), wanted, `种子 ${seed}：${JSON.stringify({ rules: one.rules, rest })}`);
    seen.fights += wanted.length;
  }
  for (const [name, count] of Object.entries(seen)) if (name !== 'off') assert.ok(count > 20, `${name} 只碰到 ${count} 次`);
});
