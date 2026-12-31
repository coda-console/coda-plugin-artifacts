// 批注说的那段删掉了，还是改写了（plugin/lib/text/drift.mjs）：删掉就是没了，不挂到隔壁；改写、挪走、拆开跟过去；
// 一版里几样一起来、只看两份文字分不清的，要么说没了，要么标着「推的」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { spotAfter } from '../plugin/lib/focus.mjs';
import { linesOf } from '../plugin/lib/place.mjs';
import { TEXT_PATH, markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { locate, makeAnchor } from '../plugin/lib/text/anchor.mjs';
import { changeOf, drift, placeOf } from '../plugin/lib/text/drift.mjs';
import { spansOf } from '../plugin/lib/text/spans.mjs';
import { applyEdits } from '../plugin/lib/text/edits.mjs';
import { random } from './support/random.mjs';

const SAY = ['登录以后先看首页有没有红点。', '每周五下午把这周的数字填进表里。', '遇到报错先重启一次，再把日志发给值班的人。', '预算在三万以内，不用再单独批。', '客户的名字不要写进公开的文档。', '改完要跑一遍检查，没问题再发。'];
const NEW = ['出差的票由行政统一订。', '库存低于五十件时要提醒采购。'];
const half = (line) => line.replace('。', '，记得留个记录。');
const few = (line) => line.replace('先', '要').replace('再', '然后').replace('。', '哦。');
// 五段（五条、一段里的五句、表格的五行），指着中间那一处。
const FORMS = {
  段落: (list) => list.map((one) => `${one}\n\n`).join(''),
  列表项: (list) => list.map((one) => `- ${one}\n`).join(''),
  一段里的句子: (list) => `${list.join('')}\n`,
  表格: (list) => list.map((one) => `| ${one.slice(0, 3)}组 | ${one} | 每周 |\n`).join(''),
};
const doc = (form, list) => `# 说明\n\n开头一段。\n\n${FORMS[form](list)}\n收尾一段。\n`;
const on = (text, quote, from = 0) => makeAnchor(text, text.indexOf(quote, from), text.indexOf(quote, from) + quote.length);
/** 走一版之后的锚。`edits`：助手逐处改的那几处，说得准换了哪里。 */
const moved = (before, after, quote, { edits, from } = {}) => {
  const done = edits && applyEdits(before, edits);
  if (edits) assert.equal(done.text, after);
  return drift(on(before, quote, from), changeOf(before, after, done && { s: spansOf(done.pieces), actor: 'agent' })).anchor;
};
const says = (text, anchor) => {
  const at = placeOf(text, anchor);
  return at && text.slice(at.start, at.end);
};
const goes = (before, after, ...how) => says(after, moved(before, after, ...how));
/** 文档的批注跟着两版之间走一步。 */
const went = (location, before, after) => markdownFormat.follow(location, { path: TEXT_PATH, before, after });

test('删掉那一处，挨着的又补了半句、改了几个字：说没了，不跟到添的字上', () => {
  const [a, b, c, d, e] = SAY;
  for (const form of Object.keys(FORMS)) {
    const before = doc(form, [a, b, c, d, e]);
    for (const [name, list] of Object.entries({ 只删: [a, b, d, e], 前一处补: [a, half(b), d, e], 后一处补: [a, b, half(d), e], 前后都补: [a, half(b), half(d), e], 前一处改几个字: [a, few(b), d, e] })) {
      assert.equal(goes(before, doc(form, list), c), null, `${form}，${name}`);
    }
  }
});

test('整句改写、改几个字、挪走、并进前一段、拆开：照旧跟过去', () => {
  const [a, b, c, d, e] = SAY;
  const [f, g] = NEW;
  for (const form of ['段落', '列表项', '表格']) {
    const before = doc(form, [a, b, c, d, e]);
    const says = (list, quote = c) => goes(before, doc(form, list), quote);
    // 表格的行名跟着字变，整行一起换：只要还在那一行里。
    const same = (got, wanted, name) => (form === '表格' ? assert.ok(got?.includes(wanted.slice(3, -1)), `${name}：${got}`) : assert.equal(got?.replace(/。$/, ''), wanted.replace(/。$/, ''), `${form}，${name}`));
    same(says([a, b, f, d, e]), f, '整句改写');
    same(says([a, half(b), f, d, e]), f, '整句改写，前一处补半句');
    if (form !== '列表项') same(says([a, g, f, d, e]), f, '前一处也改写了');
    same(says([a, b, few(c), d, e]), few(c), '改几个字');
    same(says([a, few(c), d, e]), few(c), '改几个字，前一处删了');
    same(says([a, b, d, e, c]), c, '挪走');
  }
  const before = doc('段落', [a, b, c, d, e]);
  assert.equal(goes(before, doc('段落', [a, b.replace('。', '，') + c, d, e]), c), c, '并进前一段');
  assert.equal(goes(before, doc('段落', [a, b, '遇到报错先重启一次。', '再把日志发给值班的人。', d, e]), c), '遇到报错先重启一次。\n\n再把日志发给值班的人。', '拆成两段');
  // 一段拆开，留在原处的那半里有很像的一句：另一半里的还是它。
  const quote = '会议纪要当天发出来。';
  for (const alike of ['请会议纪要当天发出来。', '会议纪都当天发出来。']) {
    assert.equal(goes(`${a}${alike}${quote}${d}\n`, `${a}${alike}\n\n${quote}${d}\n`, quote, { from: a.length + alike.length }), quote, alike);
  }
});

test('两段并成一段、同时删掉一句：不挂到另一段并进来的句子上；没动过的那句还在，旁边有很像的也认得', () => {
  const [a, b, c, d] = SAY;
  const goesTo = (before, after, quote) => goes(`${before.map((one) => one.join('')).join('\n\n')}\n`, `${after.join('')}\n`, quote);
  assert.equal(goesTo([[a, b], [c, d]], [a, b, d], c), null);
  assert.equal(goesTo([[a, b, c], [d]], [a, b, d], c), null, '后一段顶到了它的位置上');
  assert.equal(goesTo([[a, c.replace('先', '都'), b], [c, d]], [a, c.replace('先', '都'), b, c, d], c), c, '前一段有一句很像的');
});

test('挨着的两处，一处删了、一处整句换新：整份重写分不清，就算没了；逐处改的照改的人指明的跟', () => {
  const [a, b, c, d] = SAY;
  const before = doc('段落', [a, b, c, d]);
  const after = doc('段落', [a, NEW[0], d]);
  assert.equal(goes(before, after, b), null);
  assert.equal(goes(before, after, c), null);
  const edits = [{ old: `${b}\n\n`, new: '' }, { old: c, new: NEW[0] }];
  assert.equal(goes(before, after, c, { edits }), NEW[0]);
  assert.equal(goes(before, after, b, { edits }), null);
});

const TABLE = '| 名字 | 价钱 | 说明 |\n| --- | --- | --- |\n| 个人版 | 免费 | 一个人用 |\n| 团队版 | 每人每月 30 元 | 按年付款，随时能退，开正式发票 |\n| 企业版 | 每人每月 30 元 | 按年付款，随时能退，开正式发票 |\n';
const TEAM = '| 团队版 | 每人每月 30 元 | 按年付款，随时能退，开正式发票 |\n';

test('表格几行同一格的字一样：那一行删了不认隔壁那一格，改了那一格也留在自己那一行', () => {
  const quote = '每人每月 30 元';
  const after = TABLE.replace(TEAM, '');
  assert.equal(goes(TABLE, after, quote), null);
  assert.equal(placeOf(after, on(TABLE, quote)), null, '只有新文字时也不认');
  const changed = TABLE.replace(quote, '每人每月 25 元');
  assert.equal(goes(TABLE, changed, quote), '每人每月 25 元');
  assert.equal(goes(TABLE, changed, quote, { edits: [{ old: '| 团队版 | 每人每月 30 元', new: '| 团队版 | 每人每月 25 元' }] }), '每人每月 25 元');
  // 几行同名：删了一行、隔壁那行又补了几个字，也不认过去。
  const same = (...rows) => `| 周几 | 做什么 | 谁 |\n| --- | --- | --- |\n${rows.map((one) => `| 周一 | ${one} |\n`).join('')}`;
  assert.equal(goes(same('收上周的数字 | 甲', '开例会 | 乙', '发周报 | 丙'), same('收上周的数字 | 甲', '发周报，抄送大家 | 丙'), '开例会'), null);
  assert.equal(goes(same('收上周的数字 | 甲', '开例会 | 乙', '发周报 | 丙'), same('收上周的数字 | 甲', '开个短会 | 乙', '发周报，抄送大家 | 丙'), '开例会'), '开个短会');
  // 删的是另一行：指着的还在原处，旁边改过字也认得出。
  const second = on(TABLE, quote, TABLE.indexOf('企业版'));
  for (const text of [after, `先看这里。\n\n${after}`]) assert.equal(placeOf(text, second)?.start, text.indexOf(quote));
  // 后来才照着抄出来的一行：建锚的时候只有一处，也不认过去。
  const once = TABLE.replace('| 企业版 | 每人每月 30 元 |', '| 企业版 | 面议 |');
  const at = on(once, quote);
  assert.equal(at.twins, undefined);
  assert.equal(drift(at, changeOf(TABLE, after)).anchor.lost, true);
});

test('长得像的隔壁：改之前的文字在手上就知道是删了；只有新文字时才猜，信里写明是猜的；走过这一版的说没了、原话是什么', () => {
  const near = '五个人以内，共用一份账单，随时能退。';
  const quote = '十个人以内，共用一份账单，随时能退。';
  const [before, after] = [`# 价钱\n\n${quote}\n\n${near}\n`, `# 价钱\n\n${near}\n`];
  assert.equal(goes(before, after, quote), null);
  const letter = (location) => linesOf(markdownFormat, { id: 't-1', location }, { file: '价钱.md', v: 2, documents: new Map([[TEXT_PATH, { text: after }]]) });
  const guess = `说不准，可能是「${near}」；第 3 行`;
  assert.deepEqual(letter({ text: on(before, quote) }), [{ at: 't-1:1', note: `${guess}；原来说的是「${quote}」`, sure: 'guess' }], '没记过原话的，引文就是原话');
  assert.deepEqual(letter({ text: { ...on(before, quote), said: '十个人' } }), [{ at: 't-1:1', note: `${guess}；原来说的是「十个人」`, sure: 'guess' }]);
  assert.deepEqual(letter(went({ text: on(before, quote) }, { text: before }, { text: after }).location), [{ note: `原来说的是「${quote}」`, gone: true }]);
});

test('一版一版跟着走：自己删掉以后，别人改了长得像的隔壁不算碰到它；原样回来了才算', () => {
  const quote = '十个人以内，共用一份账单，随时能退。';
  const near = '五个人以内，共用一份账单，随时能退。';
  const text = (...list) => ({ text: `# 价钱\n\n${list.join('\n\n')}\n` });
  const location = { text: on(text(quote, near).text, quote) };
  const gone = went(location, text(quote, near), text(near));
  assert.equal(gone.touched, true);
  const other = went(gone.location, text(near), text(near.replace('随时', '七天内')));
  assert.equal(other.touched, false);
  assert.equal(went(gone.location, text(near), text(quote, near)).touched, true);
});

test('一样的话有两份，换掉一份的跟到换成的那句', () => {
  const [a, b, c, d] = SAY;
  const [fresh] = NEW;
  for (const form of ['段落', '列表项', '一段里的句子']) {
    assert.equal(goes(doc(form, [a, b, c, c, d]), doc(form, [a, b, fresh, c, d]), c)?.replace(/。$/, ''), fresh.replace(/。$/, ''), form);
  }
});

test('只看两份文字分不清的（同一版里又挪又改又原处补写、并成一段又改）：要么说没了，要么标着「推的」，不当成准的', () => {
  const [a, b, c, d, e] = SAY;
  const [f, g] = NEW;
  const unsure = (before, after, quote, how) => {
    const { lost, at } = moved(before, after, quote, how);
    assert.ok(lost || at?.soft, `${before}\n→\n${after}\n「${quote}」→「${goes(before, after, quote, how)}」`);
  };
  unsure(`${a}\n\n${b}\n\n${c}\n`, `${half(a)}\n\n${c}\n`, b, { edits: [{ old: `${a}\n\n${b}`, new: half(a) }] });
  for (const form of ['段落', '列表项', '一段里的句子']) {
    for (const [was, now, from] of [
      [[a, b, c, d, e], [a, b, d, e, few(c)]], // 挪走又改几个字
      [[a, b, d, c], [few(c), a, b, d, f]], // 挪走又改几个字，原处换成新的一句
      [[a, c, b, d], [a, f, b, d, few(c)]],
      [[a, b, c, c, d], [c, a, b, c, f, d], doc(form, [a, b, c, c, d]).lastIndexOf(c)],
      [[a, b, c, c, d, e], [a, b, f, c, g, e]],
    ]) unsure(doc(form, was), doc(form, now), c, { from });
  }
  const paras = (list) => `${list.map((one) => one.join('')).join('\n\n')}\n`;
  unsure(doc('段落', [a, b, c, d, e]), doc('段落', [a, b.replace('。', '，') + c, d, e]), b);
  unsure(doc('段落', [a, b, c, d, e]), doc('段落', [a, b, c.replace('。', '，') + d, e]), c);
  unsure(paras([[a], [`请${a}`, c, d]]), paras([[a, g, c, d]]), `请${a}`);
  unsure(paras([[a, c, a], [d, c]]), paras([[a, a, d, c]]), c);
  const page = (rows) => `# 说明\n\n| 名字 | 说明 | 频率 |\n| --- | --- | --- |\n${rows.map(([name, say]) => `| ${name} | ${say} | 每周 |\n`).join('')}\n收尾。\n`;
  const [price, near, fresh] = ['每人每月 30 元', '每人每月 50 元', '打电话问'];
  for (const [was, now] of [
    [[['甲组', near], ['乙组', a], ['丙组', price], ['丁组', b]], [['乙组', a], ['丙组', fresh], ['甲组', near]]],
    [[['丙组', price], ['乙组', a], ['甲组', near]], [['甲组', near], ['丙组', fresh], ['乙组', a]]],
  ]) unsure(page(was), page(now), price);
});

test('改写过、又删了的：别处有一样的原话也不认过去；那一版恢复了、记着的那一句原样回来了才认回来', () => {
  const row = (name, price) => `| ${name} | 每个月底付一次，逾期另外补收 | ${price} | 按年付款，随时能退，开正式发票，合同自己下载 |\n`;
  const [price, next] = ['每人每月 30 元', '面议'];
  const walk = (anchor, ...texts) => texts.slice(1).reduce((one, text, n) => drift(one, changeOf(texts[n], text)).anchor, anchor);
  const both = row('团队版', price) + row('企业版', price);
  const changed = row('团队版', next) + row('企业版', price);
  assert.equal(says(row('企业版', price), walk(on(both, price), both, changed, row('企业版', price))), null);
  const text = '先看首页。有人请假要提前两天说。检查完再发。\n';
  const quote = '有人请假要提前两天说';
  const rewritten = text.replace(quote, '休假走线上申请');
  const cut = text.replace(`${quote}。`, '');
  assert.equal(says(text, walk(on(text, quote), text, rewritten, cut, text)), quote, '恢复到最初那一版');
  assert.equal(says(text, walk(on(text, quote), text, text.replace(quote, '有人请假'), text)), quote, '改短成一截、又恢复');
  const back = `又一段。\n${rewritten}`;
  assert.equal(says(back, walk(on(text, quote), text, rewritten, cut, back)), '休假走线上申请', '改写成的那句贴了回来');
  // 改写成的那句还好好的，旧的一段又放回到旁边：还指着改写成的，不跳回去。
  const beside = `${text}\n${rewritten}`;
  assert.equal(says(beside, walk(on(text, quote), text, rewritten, beside)), '休假走线上申请');
});

test('表格：第一格是序号、是／否的说不准是哪一行，不凭它压过后面几格', () => {
  const page = (rows) => `| 名字 | 说明 | 频率 |\n| --- | --- | --- |\n${rows.map(([name, say]) => `| ${name} | ${say} | 每周 |\n`).join('')}`;
  const [a, b, c, d] = SAY.map((one) => one.slice(0, -1));
  const [fresh] = NEW;
  // 删掉第一条，后面的重新编号，顺手改写一条、挪一条。
  const numbered = (list) => page(list.map((one, n) => [n + 1, one]));
  for (const [after, quote, wanted] of [[[b, c, d], b, b], [[b, c, d], a, null], [[c, fresh, d], c, c], [[d, b, fresh], b, b]]) {
    assert.equal(goes(numbered([a, b, c, d]), numbered(after), quote), wanted, `${quote} → ${after}`);
  }
  // 是／否：指着的那行换成别的说法、挪到前面，剩下的「是」不是它。
  assert.equal(goes(page([['是', a], ['否', b], ['是', c]]), page([['否', b], ['是', c]]), a), null);
});

test('只差一个字的两处换了位置、中间隔着别的：原话都一字不差还在，各跟着自己那一句', () => {
  const [near, far, b, c] = ['预算在三万以内。', '预算在五万以内。', SAY[0], SAY[1]];
  for (const form of Object.keys(FORMS)) {
    for (const [was, now] of [[[near, b, c, far], [far, b, c, near]], [[near, b, far, c], [far, c, near, b]]]) {
      const [before, after] = [doc(form, was), doc(form, now)];
      for (const one of [near, far]) assert.equal(goes(before, after, one), one, form);
    }
  }
  // 一句正好改成了另一句原来的样子，那一句自己又改了：各还是自己。
  const [ask, say] = ['服务器每周重启一次吗。', '服务器每周重启一次。'];
  for (const form of ['段落', '列表项', '一段里的句子']) assert.equal(goes(doc(form, [ask, b, c, say]), doc(form, [say, b, c, '服务器每周重启一次哦。']), ask)?.replace(/。$/, ''), '服务器每周重启一次', form);
});

test('一次删掉那几个字、又把两行并成一行：没了，不挂到并进来的旧字上；原处换上了新字、那句挪走了的照旧跟过去', () => {
  // 指着「甲」：上一行留下的字不是它改写成的。
  const [up, own] = ['- 重复行🌱\n', '列表甲：这里有一句。下一句也在。\n'];
  const before = up + own;
  assert.equal(goes(before, '- 重复行这里有一句。下一句也在。\n', '甲'), null);
  assert.equal(goes(before, '- 重复行这里有一句。下一句也在。\n', '甲', { edits: [{ old: '🌱\n列表甲：', new: '' }] }), null);
  // 指着后一句，下一行并上来；上一行自己也改了几个字。
  assert.equal(goes(`${own}\n| 乙 | 相同 |\n`, '列表甲：这里有一句。| 乙 | 相同 |\n', '下一句'), null);
  // 删的那句和接成一行的地方分开：同一行里原有的、长得像的一句也不是它。
  const [ask, say] = ['新来的同事先读一遍说明吗。', '新来的同事先读一遍说明。'];
  for (const [was, now] of [[`${say}${ask}${SAY[0]}\n\n${SAY[1]}\n`, `${say}${SAY[0]}${SAY[1]}\n`], [`${SAY[0]}${ask}${SAY[2]}\n\n${say}\n`, `${SAY[0]}${SAY[2]}${say}\n`], [`${ask}${SAY[2]}\n${say}\n`, `${SAY[2].replace('。', '，')}${say}\n`]]) assert.equal(goes(was, now, ask), null);
  // 两行一模一样，删掉一份、并成一行：剩下的是另一份。
  const row = '| 乙 | 相同 |\n';
  assert.equal(goes(row + row, '| 乙  乙 | 相同 |\n', '相同'), null);
  // 原处换上了新字：是改写。
  const says = goes(before, '- 重复行，表格丙：这里有一句。下一句也在。\n', '甲');
  assert.ok(says?.includes('丙'), says);
  // 原话搬到了别处：跟过去。
  assert.equal(goes(`${up}先确认预算再开工：这里有一句。\n收尾。\n`, '- 重复行这里有一句。\n收尾。\n先确认预算再开工\n', '先确认预算再开工'), '先确认预算再开工');
});

test('随机：删掉一处、别处随便补半句或改几个字，从不挂到别的话上；没删的都还在自己那一处', () => {
  const { next, int: pick } = random(20);
  for (let round = 0; round < 600; round += 1) {
    const form = Object.keys(FORMS)[round % 4];
    const list = [...SAY].sort(() => next() - 0.5).slice(0, 5);
    const drop = pick(5);
    const rows = list.map((one, n) => (n === drop ? null : [one, one, half(one), few(one)][pick(4)]));
    // 一段里的句子没有行名，几处连着变、字又少的不在这里比。
    const [before, after] = [doc(form, list), doc(form, rows.filter((one) => one !== null))];
    list.forEach((one, n) => {
      const got = goes(before, after, one);
      const say = `第 ${round} 轮，${form}\n${before}\n${after}\n「${one}」→「${got}」`;
      if (n === drop) assert.equal(got, null, say);
      else assert.ok(got !== null && (rows[n].includes(got) || got.includes(rows[n].slice(0, -1))), say);
    });
  }
});

test('助手指着的一处：那句被删了当场收掉，隔壁有一句很像的也不留；只在别处加字、早就没了只改了隔壁的，不算碰到', () => {
  const [one, near] = ['会议纪要当天发出来。', '会议纪要隔天发出来。'];
  const page = `# 约定\n\n- ${one}\n- ${near}\n- 服务器每周重启一次。\n`;
  const documents = (text) => new Map([[TEXT_PATH, { text }]]);
  const { anchor, location } = markdownFormat.readPlace([{ short: one }], documents(page));
  const spot = { anchor, location };
  const change = (before, after) => [{ path: TEXT_PATH, before: { text: before }, after: { text: after } }];
  const added = `${page}\n又一段。\n`;
  const kept = spotAfter(markdownFormat, spot, change(page, added));
  assert.ok(kept, '只在末尾加了一段，还亮着');
  for (const gone of [added.replace(`- ${one}\n`, ''), added.replace(`- ${one}\n- ${near}\n`, `- ${near}\n`), added.replace(one, '')]) {
    assert.equal(spotAfter(markdownFormat, { ...spot, location: kept }, change(added, gone)), null, gone);
    assert.equal(spotAfter(markdownFormat, spot, [...change(page, added), ...change(added, gone)]), null, '一批里走了两版也一样');
  }
  // 历史里一版一版地走：删的那一版算碰到；早就没了、这一版只改了隔壁相像的一句，不算。
  const gone = page.replace(`- ${one}\n`, '');
  const deleted = went(location, { text: page }, { text: gone });
  assert.equal(deleted.touched, true);
  assert.equal(went(deleted.location, { text: gone }, { text: gone.replace('隔天', '隔两天') }).touched, false);
  // 后来在同一行抄了一句更长的，再把原来那句删掉：差异里删的是中间几个字，剩下的头几个字又和原话一样。
  const [v1, v2, v3] = ['可以发布了。', '可以发布了。可以发布了吗。', '可以发布了吗。'].map((line) => `# 发布\n\n${line}\n`);
  const point = markdownFormat.readPlace([{ short: '可以发布了' }], documents(v1));
  const there = spotAfter(markdownFormat, point, change(v1, v2));
  assert.equal(there.text.start, v1.indexOf('可以'));
  assert.equal(spotAfter(markdownFormat, { ...point, location: there }, change(v2, v3)), null);
  // 说的那句早没了、只是凭相近的字猜到这一句上：猜的这句后来删了，不是它被删。
  const [was, now] = ['会议纪要当天发出啦。会议纪要当天发出啦吗。', '会议纪要当天发出啦吗。'].map((line) => ({ text: `# 题\n\n${line}\n尾巴\n` }));
  const guess = markdownFormat.readPlace([{ short: '会议纪要当天发出来' }], documents('# 题\n\n会议纪要当天发出来。\n尾巴\n'));
  assert.equal(locate(was.text, guess.location.text).how, 'fuzzy');
  assert.equal(went(guess.location, was, now).touched, false);
});
