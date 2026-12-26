// 网页里「采纳」写哪几处：按声明、按属性认，不按整行（plugin/lib/proposal/reach.mjs，切法 plugin/lib/html/pieces.mjs）。
// 试算用网页现成的算法真算一遍，预期是整份逐字的样子。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pieces } from '../plugin/lib/html/pieces.mjs';
import { htmlKit } from '../plugin/lib/proposal/kits/html.mjs';
import { onlyReached, pulledIn } from '../plugin/lib/proposal/reach.mjs';
import { html } from '../plugin/view/host/formats/html.mjs';
import { random } from './support/random.mjs';

const PATH = 'text/body';
const docs = (text) => ({ [PATH]: { text } });
const kitOf = (text) => htmlKit({ docs: docs(text) });
const textOf = (changes) => changes[PATH]?.text;
const { pieces: given } = await html.proposal();
/**
 * 「采纳」写下去以后的整份，和视图一样两步：按段归（onlyReached），再核对拨动了的都在里面（pulledIn）。`own` 是拨到的取值
 * 算出来的，`probes` 是拨过的控件换了值算出来的几份，头一份是放回原处的。`missed` 收到没写进去时要说的控件名。
 */
function adopted(now, own, probes, missed = []) {
  const kept = onlyReached(docs(now), docs(own), probes.map(docs), { pieces });
  const after = pulledIn(docs(now), kept, docs(own), docs(probes[0]), [['拨的', probes.map(docs)]], { pieces });
  missed.push(...after.missed);
  return textOf(after.changes) ?? now;
}

test('网页的格式说明给了切法；切出来的段拼回去一个字不差', () => {
  assert.equal(given, pieces);
  const { split } = pieces;
  const { next, pick } = random(1);
  const bits = ['a', ' ', ';', '{', '}', '<', '>', '/*', '*/', '"', "'", '=', ':', '\r', '\t', '中', '🎈', '(', ')', ' x=', '  data-y ='];
  for (let i = 0; i < 2000; i += 1) {
    let text = '';
    while (next() < 0.95) text += pick(bits);
    assert.equal(split(text).join(''), text);
    assert.ok(text === '' || split(text).every((piece) => piece !== ''), JSON.stringify(text));
  }
});

// 两个控件：「留白」把内边距乘二（人拨了），「间距」把外边距乘一点五（人没拨）。写下去的只能是内边距。
test('随机网页：一条一行、一条规则一行、整份一行，没拨的一个字节都不写', () => {
  const LAYOUTS = ['一条一行', '一条规则一行', '整份一行'];
  // 字符串、注释、data: 地址、style 属性、脚本里都放上 ; { } 和像声明的字。
  const EXTRAS = ['content: "甲;乙}{丙"', '/* ; padding: 3px } */ color: red', 'background: url(data:image/png;base64,iVBO;Rw==)', "font-family: 'x>y<z', serif", 'width: calc(100% - 2px)'];
  const OTHERS = [
    () => '<script>var s = "<p style=\\"padding:9px\\">"; if (1 < 2) { go(); }</script>',
    () => '<!-- padding: 5px; } <style> -->',
    () => '<p>正文里写着 padding: 7px; { } </p>',
    (pad, gap) => `<div data-x="a;b}" class="q" style="padding: ${pad}px; margin: ${gap}px">框</div>`,
    (pad, gap) => `<i title='margin:1px;>' style="margin:${gap}px;padding:${pad}px">斜</i>`,
  ];
  for (let seed = 1; seed <= 240; seed += 1) {
    const { int, pick, next } = random(seed);
    const layout = LAYOUTS[seed % 3];
    const px = () => pick([4, 6, 8, 10, 12, 16, 20, 24, 32]);
    const rules = Array.from({ length: 1 + int(5) }, (_, i) => ({ name: `.c${i}`, pad: px(), gap: px(), extra: next() < 0.6 ? pick(EXTRAS) : null }));
    const others = Array.from({ length: int(4) }, () => ({ make: pick(OTHERS), pad: px(), gap: px() }));
    const [bom, eol, tail] = [next() < 0.2 ? '\uFEFF' : '', next() < 0.3 ? '\r\n' : '\n', next() < 0.5];
    const page = (double) => {
      const rule = ({ name, pad, gap, extra }) => {
        const all = [`margin: ${gap}px`, ...(extra ? [extra] : []), `padding: ${pad * double}px`];
        if (layout === '一条一行') return `${name} {\n${all.map((one) => `  ${one};\n`).join('')}}`;
        return layout === '一条规则一行' ? `${name} { ${all.join('; ')} }` : `${name}{${all.join(';')}}`;
      };
      const parts = ['<!doctype html>', `<style>${rules.map(rule).join(layout === '整份一行' ? '' : '\n')}</style>`, ...others.map((one) => one.make(one.pad * double, one.gap))];
      return `${bom}${parts.join(layout === '整份一行' ? '' : '\n')}${tail ? '\n' : ''}`.replaceAll('\n', eol);
    };
    const now = page(1);
    const kit = kitOf(now);
    const [pad, gap] = [kit.scale('padding', 2), kit.scale('margin', 1.5)];
    assert.equal(adopted(now, kit.merge(pad, gap)[0].patch.text, [gap[0].patch.text]), page(2), `种子 ${seed}（${layout}）：${JSON.stringify(now)}`);
  }
});

test('人在同一行里改过别的：改字的控件只换字，同一个标签上手改的属性留着', () => {
  const now = '<div class="手改的类" data-k="1"><p title="手改的提示">原来的字</p><b style="margin: 40px">别的</b></div>';
  const before = '<div class="原类" data-k="1"><p title="原提示">原来的字</p><b style="margin: 16px">别的</b></div>';
  const own = before.replace('原来的字', '换过的字');
  assert.equal(adopted(now, own, [before]), now.replace('原来的字', '换过的字'));
});

test('人在那一行里删掉、加上过声明：不写出缺胳膊少腿的样式，没拨的照现在的', () => {
  const rule = (gap, pad) => `<style>.a{margin:${gap}px;padding:${pad}px}</style>`;
  const [own, still] = [rule(16, 24), rule(16, 16)];
  // 删掉了拨过的那一条：这一次正拨着它，补回来。
  assert.equal(adopted('<style>.a{margin:40px}</style>', own, [still]), '<style>.a{margin:40px; padding: 24px}</style>');
  // 加了一条别的：拨过的照写，加的那条和改过的外边距留着。
  assert.equal(adopted('<style>.a{margin:40px;color:red;padding:16px}</style>', own, [still]), '<style>.a{margin:40px;color:red;padding:24px}</style>');
  // 加在后面。
  assert.equal(adopted('<style>.a{margin:40px;padding:16px;color:red}</style>', own, [still]), '<style>.a{margin:40px;padding:24px;color:red}</style>');
});

test('人没碰过的那一行照算出来的写：控件新加的声明进得去', () => {
  const [still, own] = ['<style>.a{color:red}</style>', '<style>.a{color:red;padding:24px}</style>'];
  assert.equal(adopted(still, own, [still]), own);
  // 人改过前面的颜色：加得进去就加，颜色不动。
  assert.equal(adopted('<style>.a{color:blue}</style>', own, [still]).includes('color:blue'), true);
});

/** 一大份：`n` 条规则，人没拨的外边距手改过几处。 */
function big(n, layout, seed) {
  const { int } = random(seed);
  const gaps = Array.from({ length: n }, () => (int(20) === 0 ? 40 : 8));
  return (double) => {
    const rules = gaps.map((gap, i) => (layout === '整份一行' ? `.c${i}{margin:${gap}px;padding:${8 * double}px}` : `.c${i} {\n  margin: ${gap}px;\n  padding: ${8 * double}px;\n}\n`));
    return layout === '整份一行' ? `<style>${rules.join('')}</style><p>字</p>` : `<style>\n${rules.join('')}</style>\n<p>字</p>\n`;
  };
}

for (const layout of ['一条一行', '整份一行']) {
  test(`几千条声明的网页（${layout}）：拨过的一处不漏，没拨的一处不写`, () => {
    const page = big(1500, layout, 7);
    const now = page(1);
    const kit = kitOf(now);
    const [pad, gap] = [kit.scale('padding', 2), kit.scale('margin', 1.5)];
    assert.equal(adopted(now, kit.merge(pad, gap)[0].patch.text, [gap[0].patch.text]), page(2));
  });
}

test('上千行连着都要改、里面有人手改过的字：不多出一行', () => {
  const page = (margin, color, edit) => `<i>\n${Array.from({ length: 1500 }, (_, i) => `<p style="margin:${margin}px">${i === 5 && edit ? '手改的字' : `段${i}`}</p>\n`).join('')}</i>\n<b style="color:${color}">尾</b>\n`;
  assert.equal(adopted(page(8, 'red', true), page(16, 'blue', false), [page(8, 'blue', false)]), page(16, 'red', true));
});

// 人在同一行里增删改过声明、添删过规则以后：控件照现在的内容算，写下去的就是「人改过的那一份，内边距乘二」，逐字。
test('随机：人在同一行里增删改过声明和规则，只有内边距变', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const { int, pick, next } = random(seed);
    let value = 3;
    const px = () => (value += 1 + int(3));
    const rules = Array.from({ length: 1 + int(4) }, (_, i) => ({ name: `.c${i}`, decls: [['margin', px()], ['color', 'red'], ['padding', px()], ['top', px()]].filter(([name]) => name === 'padding' || next() < 0.7) }));
    const layout = pick(['一条规则一行', '整份一行', '紧凑一行']);
    const [semi, eol] = [next() < 0.3 ? ';' : '', next() < 0.3 ? '\r\n' : '\n'];
    const tags = Array.from({ length: int(5) }, px);
    for (let edits = 1 + int(3); edits > 0; edits -= 1) {
      const rule = pick(rules);
      const kind = pick(['margin', 'color', 'add', 'drop', 'addRule', 'dropRule', 'dropTag', 'addTag']);
      if (kind === 'margin') rule.decls.filter(([name]) => name === 'margin').forEach((one) => { one[1] = 90 + int(9); });
      else if (kind === 'color') rule.decls.filter(([name]) => name === 'color').forEach((one) => { one[1] = 'blue'; });
      else if (kind === 'add') rule.decls.splice(int(rule.decls.length + 1), 0, ['left', 2]);
      else if (kind === 'drop' && rule.decls.length > 1) rule.decls.splice(int(rule.decls.length), 1);
      else if (kind === 'addRule') rules.splice(int(rules.length + 1), 0, { name: '.mine', decls: [['left', 1]] });
      else if (kind === 'dropRule' && rules.length > 1) rules.splice(int(rules.length), 1);
      else if (kind === 'dropTag') tags.splice(int(tags.length), 1);
      else if (kind === 'addTag') tags.splice(int(tags.length + 1), 0, 80 + int(9));
    }
    const page = (double) => {
      const tight = layout === '紧凑一行';
      const decl = ([name, v]) => `${name}:${tight ? '' : ' '}${typeof v === 'number' ? `${v * (name === 'padding' ? double : 1)}px` : v}`;
      const rule = ({ name, decls }) => (tight ? `${name}{${decls.map(decl).join(';')}${semi}}` : `${name} { ${decls.map(decl).join('; ')}${semi} }`);
      const join = layout === '一条规则一行' ? '\n' : '';
      return `<style>${rules.map(rule).join(join)}</style>${join}${tags.map((pad) => `<i style="${decl(['padding', pad])}"></i>`).join('')}<p>字</p>\n`.replaceAll('\n', eol);
    };
    const now = page(1);
    const kit = kitOf(now);
    const [pad, gap] = [kit.scale('padding', 2), kit.scale('margin', 1.5)];
    const own = kit.merge(pad, gap)[0]?.patch.text ?? now;
    assert.equal(adopted(now, own, [gap[0]?.patch.text ?? now]), page(2), `种子 ${seed}（${layout}）：${JSON.stringify(now)}`);
  }
});

// 采纳过一次以后，算的底是「把那次采纳退掉」的那一份：挨着几个一样样子的元素、人删掉或复制过一个时，不能把值串到隔壁。
test('一行里挨着几个一样样子的元素：删掉、复制过一个也不串位', () => {
  const page = (values, double = 1) => `${values.map((v) => `<i style="padding:${v * double}px"></i>`).join('')}\n`;
  const base = [8, 12, 20, 28];
  for (const values of [[12, 20, 28], [8, 20, 28], [8, 12, 20]]) {
    assert.equal(adopted(page(values), page(base, 2), [page(base), page(base, 3)]), page(values, 2), String(values));
  }
  // 人复制出来的那一个，算的底里没有：它可以照原样留着，别的照写。
  for (const [values, doubled] of [[[8, 8, 12, 20, 28], [16, 8, 24, 40, 56]], [[8, 12, 20, 12, 28], [16, 24, 40, 12, 56]]]) {
    assert.equal(adopted(page(values), page(base, 2), [page(base), page(base, 3)]), page(doubled), String(values));
  }
});

test('几 MB 挤成一行的网页：大段换掉也不报错，认得的写上，别的不动', () => {
  const rule = (i, pad) => `.c${i}{margin:8px;color:red;padding:${pad}px}`;
  const page = (pad, swapped) => `<style>${Array.from({ length: 60_000 }, (_, i) => (swapped && i > 10_000 && i < 50_000 ? `.z${i}{top:${i}px}` : rule(i, pad))).join('')}</style>`;
  // 这里算的底故意和现在的对不上，只看一段段归那一步扛不扛得住。
  const merged = onlyReached(docs(page(8, true)), docs(page(16, false)), [page(8, false), page(24, false)].map(docs), { pieces });
  assert.equal(textOf(merged), page(16, true));
});

// 采纳过一次（内边距乘二、有时给第一条规则添一条声明），人接着手改；这时算的底是「把那次采纳退掉」的现在这一份，
// 和现在的不是同一份。没添声明的逐字比；添了的，声明摆哪、空格分号可以有出入，值一处不许错。
test('随机：采纳过、人又手改过，再采纳一次', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const { int, pick, next } = random(seed);
    let value = 3;
    const px = () => (value += 1 + int(3));
    const rules = Array.from({ length: 1 + int(4) }, (_, i) => ({ name: `.c${i}`, decls: [['margin', px()], ['padding', px()]] }));
    const tags = Array.from({ length: int(5) }, px);
    const layout = pick(['一条规则一行', '整份一行', '紧凑一行']);
    const gap = next() < 0.5 ? 9 : 0;
    for (let edits = 1 + int(3); edits > 0; edits -= 1) {
      const rule = pick(rules);
      const kind = pick(['margin', 'add', 'addRule', 'dropRule', 'dropTag', 'addTag']);
      if (kind === 'margin') rule.decls.filter(([name]) => name === 'margin').forEach((one) => { one[1] = 90 + int(9); });
      else if (kind === 'add') rule.decls.splice(int(rule.decls.length + 1), 0, ['left', 2]);
      else if (kind === 'addRule') rules.splice(int(rules.length + 1), 0, { name: '.mine', decls: [['left', 1]] });
      else if (kind === 'dropRule' && rules.length > 1) rules.splice(int(rules.length), 1);
      else if (kind === 'dropTag') tags.splice(int(tags.length), 1);
      else if (kind === 'addTag') tags.splice(int(tags.length + 1), 0, 80 + int(9));
    }
    const page = (double, extra) => {
      const tight = layout === '紧凑一行';
      const decl = ([name, v]) => `${name}:${tight ? '' : ' '}${v * (name === 'padding' ? double : 1)}px`;
      const rule = ({ name, decls }) => {
        const all = extra && name === '.c0' ? [...decls, ['gap', extra]] : decls;
        return tight ? `${name}{${all.map(decl).join(';')}}` : `${name} { ${all.map(decl).join('; ')} }`;
      };
      const join = layout === '一条规则一行' ? '\n' : '';
      return `<style>${rules.map(rule).join(join)}</style>${join}${tags.map((pad) => `<i style="${decl(['padding', pad])}"></i>`).join('')}<p>字</p>\n`;
    };
    const [now, base] = [page(2, gap), page(1, 0)];
    const added = gap && rules.some((rule) => rule.name === '.c0') ? 11 : 0;
    const at = (pad, extra) => {
      const kit = kitOf(base);
      const more = extra ? kit.set('.c0', 'gap', `${extra}px`) : [];
      return kit.merge(kit.scale('padding', pad), kit.scale('margin', 1.5), more)[0]?.patch.text ?? base;
    };
    // 拨过的：内边距、添的那条声明。没拨的外边距。
    const got = adopted(now, at(3, added), [at(2, gap && added ? 9 : 0), at(4, added)]);
    const want = page(3, added);
    const loose = (text) => text.replace(/[ ;]+/g, '');
    const note = `种子 ${seed}（${layout}，${added ? '添了声明' : '没添'}）：${JSON.stringify(now)}`;
    if (added) assert.equal(loose(got), loose(want), note);
    else assert.equal(got, want, note);
  }
});

// ---- 这一次拨动了的一定写进去（pulledIn） ----

const rule = (css) => `<style>\n${css}\n</style>\n<p class="card">甲</p>\n`;
const radius = (text, value) => kitOf(text).set('.card', 'border-radius', `${value}px`)[0]?.patch.text ?? text;
/** 只拨了圆角：算出来的是 `value`，放回原处的是 0。 */
const pull = (now, value = 12, missed = []) => adopted(now, radius(now, value), [radius(now, 0), radius(now, 30)], missed);

test('拨动了的那条声明现在这一份里没有：补上，写法和现成算法一样', () => {
  const cases = [
    '.card { color: #333; font-size: 16px }',
    '.card {\n  color: #333;\n  font-size: 16px;\n}',
    '.card{color:#333}.other{margin:4px}',
    '.card { color: #333 }\n.card { font-size: 16px }',
    '.card { color: #333 }\n@media (max-width:600px) { .card { color: #000 } }',
    '.other { margin: 4px }\n.card { content: "}"; color: red /* ; border-radius: 9px */ }\n.x { top: 1px }',
  ];
  for (const css of cases) assert.equal(pull(rule(css)), radius(rule(css), 12), css);
});

test('写着的换值，不另添一条；人在后面加的、别处的都不动', () => {
  assert.equal(pull(rule('.card { border-radius: 4px; margin: 8px }')), rule('.card { border-radius: 12px; margin: 8px }'));
  assert.equal(pull(rule('.card { margin: 8px; border-radius: 4px }\n.other { border-radius: 4px }')), rule('.card { margin: 8px; border-radius: 12px }\n.other { border-radius: 4px }'));
});

test('没再动过的控件那一条，人删掉了就不补回来', () => {
  const now = rule('.card { color: #333 }');
  // 算出来的和放回原处的都带着它（这一次没拨它）：一样的，不算。
  assert.equal(adopted(now, radius(now, 12), [radius(now, 12), radius(now, 30)]), now);
});

test('行内 style 里补声明：认得准是哪一个就补上，认不准的说出来、不写', () => {
  const page = (style) => `<p class="card" style="${style}">甲</p>\n`;
  const [own, still] = [page('color: red; border-radius: 12px'), page('color: red; border-radius: 0px')];
  const missed = [];
  assert.equal(adopted(page('color: red'), own, [still], missed), page('color: red; border-radius: 12px'));
  assert.deepEqual(missed, []);
  // 空的 style="" 里没有可接的地方。
  assert.equal(adopted(page(''), page('border-radius: 12px'), [page('border-radius: 0px')], missed), page(''));
  assert.deepEqual(missed, ['拨的']);
});

test('改的字写不进去时说出来', () => {
  const missed = [];
  const page = (words, extra = '') => `<p>${words}</p>${extra}\n`;
  // 人把那段字删了：没处放。
  assert.equal(adopted('<i></i>\n', page('新的字'), [page('旧的字')], missed), '<i></i>\n');
  assert.deepEqual(missed, ['拨的']);
});

test('要补的规则现在没有了：照现成算法添在最后一个 <style> 末尾', () => {
  const [now, gone] = [rule('.card { color: #333 }\n.other { top: 1px }'), rule('.other { top: 1px }')];
  const own = (value) => radius(now, value);
  const got = adopted(gone, own(12), [own(0)]);
  assert.equal(kitOf(got).value('.card', 'border-radius'), '12px');
  assert.ok(got.includes('.other { top: 1px }'));
});

// 几个控件各管几处，规则里原来多半没有那一条；一部分规则人增删改过。只拨几个，结果和「现成算法在现在这份上只做拨的那几个」
// 读出来一样，别的声明一个不变。
test('随机：拨动了的声明都在，没拨的一处不变', () => {
  const VALUES = { margin: (i) => `${4 + i}px`, padding: (i) => `${8 + i}px`, color: (i) => `#${100 + i}`, 'border-radius': (i) => `${i}px`, 'line-height': (i) => `1.${i}` };
  const PROPS = Object.keys(VALUES);
  for (let seed = 1; seed <= 300; seed += 1) {
    const { int, pick, next } = random(seed);
    const [open, gap, close, colon, join, eol] = pick([[' { ', '; ', ' }', ': ', '\n', '\n'], ['{', ';', '}', ':', '', '\n'], [' {\n  ', ';\n  ', ';\n}', ': ', '\n', '\r\n'], [' { ', '; ', '; }', ': ', '\n', '\n']]);
    const rules = Array.from({ length: 1 + int(4) }, (_, i) => ({ name: `.c${i}`, props: PROPS.filter(() => next() < 0.4) })).map((one) => ({ ...one, props: one.props.length ? one.props : ['margin'] }));
    const css = rules.map(({ name, props }) => `${name}${open}${props.map((prop) => `${prop}${colon}${VALUES[prop](50)}`).join(gap)}${close}`).join(join);
    const now = `<style>${css}</style>\n<p>字</p>\n`.replaceAll('\n', eol);
    const controls = [...PROPS].sort(() => next() - 0.5).slice(0, 3).map((prop) => ({ prop, on: rules.filter(() => next() < 0.6).map((one) => one.name) }));
    for (const one of controls) if (one.on.length === 0) one.on = ['.c0'];
    const moved = controls.slice(0, 1 + int(2));
    const run = (values) => {
      const kit = kitOf(now);
      return kit.merge(...controls.flatMap((one, at) => (values[at] === null ? [] : one.on.map((name) => kit.set(name, one.prop, VALUES[one.prop](values[at]))))))[0]?.patch.text ?? now;
    };
    const value = (turned, other) => controls.map((one) => (moved.includes(one) ? turned : other));
    // 没拨的控件停的地方和页面上写着的不一样（量得不准、人改过）。
    const own = run(value(7, 3));
    const want = run(controls.map((one) => (moved.includes(one) ? 7 : null)));
    const missed = [];
    const got = adopted(now, own, [run(value(1, 3)), run(value(2, 3))], missed);
    const read = (text) => rules.map(({ name }) => PROPS.map((prop) => kitOf(text).value(name, prop)));
    assert.deepEqual([read(got), missed], [read(want), []], `种子 ${seed}：${JSON.stringify(now)} → ${JSON.stringify(got)}`);
  }
});
