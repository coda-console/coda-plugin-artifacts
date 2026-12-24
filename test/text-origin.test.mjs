// 文字面板采纳之后再调从哪里算起（lib/text/origin.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { whole, wordwise } from '../plugin/lib/text/diff.mjs';
import { adoptionOf, standing, stands, startOf, takeBack } from '../plugin/lib/text/origin.mjs';
import { originRounds } from './support/origin-rounds.mjs';
import { rng } from './support/rounds.mjs';
import { parse, tuneModel } from './support/tune-model.mjs';

const doc = (...paragraphs) => `# 通知\n\n${paragraphs.join('\n\n')}\n`;
const FIRST = '各部门：';
const LONG = '近期前台反映，访客高峰时段排队时间较长。同时纸质登记簿不便查询。接待人应当提前提交访客信息。';
const LAST = '本通知自发布之日起执行。';
const before = doc(FIRST, LONG, LAST);
// 采纳：删掉开头称呼和中间一句，末段换个说法。
const after = doc('近期前台反映，访客高峰时段排队时间较长。接待人应当提前提交访客信息。', '本通知即日起执行。');
const adopted = adoptionOf({ version: 3, inputs: { brief: 1 } }, before, after);

const back = (text, adoption = adopted) => {
  assert.ok(stands(adoption, text), `应当还立着：${text}`);
  return startOf(adoption, text);
};

test('什么都没改：起点就是采纳前', () => {
  assert.equal(back(after), before);
  assert.equal(adopted.before, before);
});

test('别处后来改过的留着，删掉的句子回得来：另一段、同一段的另一句、末尾新加一段', () => {
  assert.equal(back(after.replace('# 通知', '# 访客通知')), before.replace('# 通知', '# 访客通知'));
  assert.equal(back(after.replace('接待人应当提前提交访客信息。', '接待人应当提前一天提交访客信息。')), before.replace('接待人应当提前提交访客信息。', '接待人应当提前一天提交访客信息。'));
  assert.equal(back(`${after}\n分机 8012。\n`), `${before}\n分机 8012。\n`);
});

test('一行里整句换掉，接在同一行后面的字认得出还在；删掉结尾那节之后在文末另加内容，不算改过那一处', () => {
  const tail = adoptionOf({ version: 2, inputs: {} }, '段1：先讲结论。\n', '段1：先讲结论。附又又又。\n');
  assert.equal(back('段1：数字是 1.5 倍改。附又又又。\n', tail), '段1：数字是 1.5 倍改。\n');
  const cut = adoptionOf({ version: 2, inputs: {} }, '甲段。\n\n乙段在结尾。\n', '甲段。\n');
  assert.equal(back('甲段。\n\n丙段是后来加的。\n', cut), '甲段。\n\n乙段在结尾。\n\n丙段是后来加的。\n');
  // 贴回来的就是删掉的那段：算改过。
  assert.equal(stands(cut, '甲段。\n\n乙段在结尾。\n'), false);
});

test('那几处自己又被改过就不立了：改了换过的说法、删处插了别的、撤销', () => {
  for (const text of [after.replace('即日起执行', '下周起执行'), after.replace('# 通知\n\n', '# 通知\n\n全体同事：\n\n'), before]) {
    assert.equal(stands(adopted, text), false, text);
    assert.equal(standing([adopted], text), undefined);
  }
});

test('撤销过采纳的不会把删掉的句子再补一遍：只删的采纳、列表项、段内一句', () => {
  const list = '- 甲\n- 乙\n- 丙\n';
  const cut = adoptionOf({ version: 2, inputs: {} }, list, '- 甲\n- 丙\n');
  assert.equal(stands(cut, list), false);
  assert.equal(back('- 甲\n- 丙\n- 丁\n', cut), '- 甲\n- 乙\n- 丙\n- 丁\n');
  const sentence = adoptionOf({ version: 2, inputs: {} }, '甲句。乙句。丙句。\n', '甲句。丙句。\n');
  assert.equal(stands(sentence, '甲句。乙句。丙句。\n'), false);
  assert.equal(back('甲句改了。丙句。\n', sentence), '甲句改了。乙句。丙句。\n');
});

test('一个数、一个英文词是一个整体：别处接长了就不立了，添单位、汉字、句号还立着', () => {
  const at = (was, now, other) => {
    const adoption = adoptionOf({ version: 2, inputs: {} }, `数是 ${was} 吧。\n`, `数是 ${now} 吧。\n`);
    const text = `数是 ${other} 吧。\n`;
    return stands(adoption, text) ? /^数是 (.*) 吧。\n$/.exec(startOf(adoption, text))[1] : null;
  };
  for (const [was, now, other] of [['40', '9', '96'], ['0.5', '0.7', '0.75'], ['0.5', '0.7', '1.7'], ['12', '9', '9.5'], ['30', '40', '-40'], ['h1', 'h', 'h2'], ['red', 'blue', 'blues'], ['40', '-60', '1-60'], ['-', '-60', '1-60'], ['-xx', '-60', '1-60']]) {
    assert.equal(at(was, now, other), null, `${was}→${now}→${other}`);
  }
  for (const [was, now, other, back] of [['40', '9', '9px', '40px'], ['40', '9', '9%', '40%'], ['0.5', '0.7', '0.7em', '0.5em'], ['红', '蓝', '深蓝', '深红'], ['col-40', 'col-60', 'col-60px', 'col-40px']]) {
    assert.equal(at(was, now, other), back, `${was}→${now}→${other}`);
  }
});

test('改了哪几处按整个数、整个词切：连负号、小数点；单位、连字符、日期里的横线不算进去', () => {
  const cut = (text, from, to, insert) => wordwise(text, [{ from, to, insert }]).map((one) => `${text.slice(one.from, one.to)}→${one.insert}`).join();
  assert.equal(cut('透明 0.5。', 5, 6, '7'), '0.5→0.7');
  assert.equal(cut('偏 -40px', 3, 4, '6'), '-40→-60');
  assert.equal(cut('col-40', 4, 5, '6'), '40→60');
  assert.equal(cut('2026-12-24', 6, 7, '1'), '12→11');
  assert.equal(cut('版 1.2.3', 4, 5, '9'), '1.2.3→1.9.3');
  assert.equal(cut('the red one', 6, 7, 'n'), 'red→ren');
  assert.equal(cut('深红色', 1, 2, '蓝'), '红→蓝');
  assert.equal(cut('宽 40', 2, 2, '-'), '40→-40');
  assert.equal(cut('宽 -40', 2, 2, '1'), '-40→1-40');
  assert.equal(cut('col-40', 0, 3, ''), 'col-40→-40');
  // 两头断不断得开：[文字, 那一段, 断得开]。
  for (const [text, part, free] of [['96', '9', false], ['9px', '9', true], ['9%', '9', true], ['9.', '9', true], ['9.5', '9', false], ['-9', '9', false], ['x-9', '9', true], ['1-9', '-9', false], ['--9', '-9', false], ['h2', 'h', false], ['深蓝', '蓝', true], ['a.5', '.5', false], ['=.5', '.5', true]]) {
    const from = text.indexOf(part);
    assert.equal(whole(text, from, from + part.length), free, `${text} 里的 ${part}`);
  }
});

test('连着采纳几次：每一处取第一次之前的样子；第二次被撤销就退回第一次', () => {
  const second = after.replace('本通知即日起执行。', '即日起执行。').replace('# 通知', '# 访客通知');
  const next = adoptionOf({ version: 5, inputs: { brief: 1, tone: 'b' } }, after, second, standing([adopted], after));
  assert.equal(next.before, before);
  assert.equal(back(second, next), before);
  assert.equal(standing([adopted, next], second), next);
  // 第二次撤销了：第一次的还立着。
  assert.equal(standing([adopted, next], after), adopted);
  assert.equal(standing([adopted, next], before), undefined);
});

test('拉回原样的那一次采纳撤销掉：它改到的几处认得出来，退回上一次', () => {
  const undone = adoptionOf({ version: 5, inputs: { brief: 0 } }, after, before, standing([adopted], after));
  assert.equal(undone.before, undone.after, '前后两份一字不差');
  assert.equal(standing([adopted, undone], before), undone);
  assert.equal(standing([adopted, undone], after), adopted);
  // 别处改了的不碍事；它改回来的那一句又被改过，两次都不立。
  assert.equal(standing([adopted, undone], `${before}\n分机 8012。\n`), undone);
  assert.equal(standing([adopted, undone], before.replace('本通知自发布之日起执行。', '下周起执行。')), undefined);
});

test('读回来的历史照样接得上：按每次采纳的前后两版依次建', () => {
  const edited = after.replace(LAST, LAST).replace('接待人应当提前提交访客信息。', '接待人须提前提交访客信息。');
  const third = edited.replace('本通知即日起执行。', '即日起执行。');
  const chain = adoptionOf({ version: 7, inputs: {} }, edited, third, standing([adopted], edited));
  assert.equal(chain.before, before.replace('接待人应当提前提交访客信息。', '接待人须提前提交访客信息。'));
});

test('CRLF、表情、末尾没有换行、空文件', () => {
  const raw = '甲 🎉。\r\n\r\n乙。\r\n\r\n丙。';
  const cut = adoptionOf({ version: 2, inputs: {} }, raw, '甲 🎉。\r\n\r\n丙。');
  assert.equal(back('甲 🎉。\r\n\r\n丙。', cut), raw);
  assert.equal(back('甲 🎉！\r\n\r\n丙。', cut), raw.replace('🎉。', '🎉！'));
  const all = adoptionOf({ version: 2, inputs: {} }, '全部内容\n', '');
  assert.equal(back('', all), '全部内容\n');
  assert.equal(stands(all, '全部内容\n'), false);
});

test('随机：别的段落随便改，起点总是「采纳前加上那些改动」；撤销和改到那几处的一律不立', () => {
  let seed = 7;
  const random = (n) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 2 ** 32 * n) | 0;
  };
  let stood = 0;
  const words = ['甲', '乙', '丙', '。', '，', ' ', 'ab', '🎉'];
  const sentence = () => `${Array.from({ length: 2 + random(6) }, () => words[random(words.length)]).join('')}。`;
  for (let round = 0; round < 300; round += 1) {
    // 段落各带编号，采纳只动单号段（删、改、前面插），后来的改动只动双号段。
    const paragraphs = Array.from({ length: 8 }, (_, i) => `P${i} ${sentence()}${sentence()}`);
    const join = (list) => `${list.filter((one) => one !== null).join('\n\n')}\n`;
    const pre = join(paragraphs);
    const mine = paragraphs.map((one, i) => (i % 2 === 1 ? [null, `P${i} 改过${sentence()}`, one.replace(/P\d /, `P${i} 又，`)][random(3)] : one));
    const post = join(mine);
    const adoption = adoptionOf({ version: 2, inputs: {} }, pre, post);
    const theirs = (list) => list.map((one, i) => (one !== null && i % 2 === 0 && random(2) ? `${one}补${round}。` : one));
    const edited = theirs(mine);
    const now = join(edited);
    const want = join(paragraphs.map((one, i) => (i % 2 === 0 ? edited[i] : one)));
    if (pre !== post) assert.equal(stands(adoption, pre), false, `第 ${round} 轮：撤销过的还立着\n${pre}\n---\n${post}`);
    if (!stands(adoption, now)) continue; // 紧挨着删处的可以保守地不立
    stood += 1;
    assert.equal(startOf(adoption, now), want, `第 ${round} 轮\n${pre}\n---\n${now}`);
  }
  assert.ok(stood > 250, `300 轮里只有 ${stood} 轮立着`);
});

test('采纳插了一段，紧跟它的下一段后来被删掉：插的那段还认得出，再调不叠加', () => {
  const was = '段1：甲。\n\n段2：乙。\n\n段3：丙。\n';
  const added = adoptionOf({ version: 2, inputs: {} }, was, '段1：甲。\n\n段2：乙。\n\n新段：插的。\n\n段3：丙。\n');
  assert.equal(back('段1：甲。\n\n段2：乙。\n\n新段：插的。\n', added), '段1：甲。\n\n段2：乙。\n');
  assert.equal(back('段1：甲。\r\n\r\n新段：插的。\r\n', adoptionOf({ version: 2, inputs: {} }, '段1：甲。\r\n', '段1：甲。\r\n\r\n新段：插的。\r\n')), '段1：甲。\r\n');
});

test('删掉的整段又回到了正文里：旁边的段同时改过、前头又插了别的字，按字比认不出那一段，看整份的字认得出', () => {
  const [a, b, c, d] = ['段甲：说得很细，细到不必要。', '段乙：很长的一句话，读的人得来回找。', '段丙：很长的一句话，读的人得来回翻。', '段丁：留给下周再看。'];
  const doc = (...list) => `${list.join('\n\n')}\n`;
  const one = adoptionOf({ version: 1, inputs: {} }, doc(a, b, c, d), doc(a, c, d));
  const edited = a.replace('：', '改：');
  for (const now of [doc(edited, '别处加的。', b, c, d), doc('别处加的。', edited, b, c, d)]) assert.equal(stands(one, now), false, now);
  // 没回来：加在别处的不碍事，正好加在删掉的位置算改过。
  assert.equal(stands(one, doc(edited, c, '别处加的。', d)), true);
  assert.equal(stands(one, doc(edited, '别处加的。', c, d)), false);
});

/* ---------- 后来的改动认成了哪一段：下面每一条，认错了再调就会在采纳后的样子上再接一遍 ---------- */

const paragraphs = (...list) => `${list.join('\n\n')}\n`;
const cutting = (was, is) => adoptionOf({ version: 2, inputs: {} }, was, is);

test('删掉一段，紧挨着的那一段后来整段重写：是改写，不是在删掉的位置插了字', () => {
  const [a, b, c] = ['好。', '会议室换到三楼。', '记得带电脑。'];
  const one = cutting(paragraphs(a, b, c), paragraphs(b, c));
  assert.equal(back(paragraphs('请从东门进。', c), one), paragraphs(a, '请从东门进。', c));
  // 两段都重写，后一段的说法碰巧有点像原来的前一段：两边段数一样，按先后一段对一段。
  const both = cutting(paragraphs(a, '先带上伞。', c), paragraphs('先带上伞。', c));
  assert.equal(back(paragraphs('请从东门进。', '先带上票。'), both), paragraphs(a, '请从东门进。', '先带上票。'));
  // 前一段重写也一样，删掉的那段回到它原来的先后。
  const middle = cutting(paragraphs(a, b, c), paragraphs(a, c));
  assert.equal(back(paragraphs('请从东门进。', c), middle), paragraphs('请从东门进。', b, c));
});

test('删掉了结尾那段、前一段也改过：后来在文末新加一段是别处，CRLF 也一样', () => {
  for (const eol of ['\n', '\r\n']) {
    const raw = (...list) => paragraphs(...list).replaceAll('\n', eol);
    const [a, b] = ['段3：好4。', '段4：很长的一句话，读的人得来回找。'];
    const one = cutting(raw(a, b), raw('段3：好4。附又又又。'));
    assert.equal(back(raw('段3：留给下周再看。附又又又。', '后来加的一段。'), one), raw('段3：留给下周再看。', b, '后来加的一段。'));
  }
});

test('重写后的说法碰巧像旁边那一段：开头的名目一样就是同一段，头尾没动的也算数', () => {
  const [when, where, who, what] = ['时间：周三下午两点，不要迟到。', '地点：三楼。', '人员：各组组长。', '事项：先看上周的数字，再定下周的安排。'];
  const one = cutting(paragraphs(when, where, who, what), paragraphs(when, who, what));
  const now = paragraphs('时间：待定。', '人员：周三下午两点有空的，不要迟到。', what);
  assert.equal(back(now, one), paragraphs('时间：待定。', where, '人员：周三下午两点有空的，不要迟到。', what));
  // 前一段删了，后一段中间一句换成了和前一段一样的话。
  const long = '很长的一句话，长到手机上要折好几行才放得下，读的人得来回找。';
  const two = cutting(paragraphs(`一是${long}先说到这。`, '二是说得很细，细到不必要。先讲结论。数字是一点五倍。'), paragraphs(`一是${long}先说到这。`, '二是说得很细，细到不必要再再再。先讲结论。数字是一点五倍。'));
  assert.equal(back(paragraphs(`二是说得很细，细到不必要再再再。${long}数字是一点五倍。`), two), paragraphs(`二是说得很细，细到不必要。${long}数字是一点五倍。`));
});

test('接在后面的一句和前一句差不多：改了前一句，接上的那句还认得出', () => {
  const one = cutting('段4：数字。附又又又又又。\n', '段4：数字再再。附又又又又又。附又又又又又又又。\n');
  assert.equal(back('段4：数字再再。很长的一句话改。附又又又又又又又。\n', one), '段4：数字。很长的一句话改。\n');
});

test('一模一样的两份分不清哪份是采纳的：改了其中一份，就认没动过的那份', () => {
  const twice = cutting(paragraphs('甲段。', '插的。', '乙段。'), paragraphs('甲段。', '插的。', '插的。', '乙段。'));
  for (const now of [['改了。', '插的。'], ['插的。', '改了。']]) assert.equal(back(paragraphs('甲段。', ...now, '乙段。'), twice), paragraphs('甲段。', '改了。', '乙段。'));
  const tail = cutting('甲句。附又。\n', '甲句。附又。附又。\n');
  for (const now of ['甲句。改了。附又。\n', '甲句。附又。改了。\n']) assert.equal(back(now, tail), '甲句。改了。\n');
  // 删掉的是两份里的一份，后来在旁边插了字：认另一边的位置。
  const cut = cutting(paragraphs('甲段。', '同样。', '同样。', '乙段。'), paragraphs('甲段。', '同样。', '乙段。'));
  assert.equal(back(paragraphs('甲段。', '新的。', '同样。', '乙段。'), cut), paragraphs('甲段。', '新的。', '同样。', '同样。', '乙段。'));
  // 两份都动过就是动过。
  assert.equal(stands(twice, paragraphs('甲段。', '改了。', '也改了。', '乙段。')), false);
});

test('随机：和面板随机同一个模型，只跑「从哪里算起」', () => {
  const { failed, tags } = originRounds(1, 4000);
  assert.deepEqual(failed.slice(0, 3), []);
  // 三句一字不差的里改了其中一句：退掉没动过的那句也对，模型以前漏了。
  for (const seed of [912985, 932836]) assert.deepEqual(originRounds(seed, 1).failed, []);
  assert.ok(tags.没动过 > 2000 && tags.动过 > 300, JSON.stringify(tags));
});

test('只退还认得出的几处（不知道写没写成、后来才补上的那一步撤销时用）：别人后来写的一句不少、不切出半句；没动过的和整个退一样', () => {
  const count = (text) => {
    const found = new Map();
    for (const { sentences } of parse(text).paragraphs) for (const one of sentences) found.set(one, (found.get(one) ?? 0) + 1);
    return found;
  };
  let [partly, took] = [0, 0]; // 只能退一部分的，其中真退了点什么的
  for (let seed = 1; seed <= 3000; seed += 1) {
    const { random, chance, pick } = rng(seed);
    const world = tuneModel({ random, chance, pick });
    const before = world.now;
    const after = world.effectOn(before, 2 + random(6));
    let text = after;
    for (let left = 1 + random(4); left > 0; left -= 1) {
      world.now = text;
      text = world.later().on(text);
    }
    const adoption = { before, after };
    const back = takeBack(adoption, text);
    if (stands(adoption, text)) assert.equal(back, startOf(adoption, text), `种子 ${seed}`);
    else [partly, took] = [partly + 1, took + (back === text ? 0 : 1)];
    const [was, wrote, now, is] = [before, after, text, back].map(count);
    // 挪过的段在新处又被别人改过，原处补回、新处留着，会多出一份：别的都不会。
    const moved = world.plan.some((one) => one.do === 'top');
    for (const [one, times] of now) if (!was.has(one) && !wrote.has(one)) assert.ok((is.get(one) ?? 0) >= times, `种子 ${seed}：别人写的「${one}」少了`);
    for (const [one, times] of is) {
      assert.ok(was.has(one) || wrote.has(one) || now.has(one), `种子 ${seed}：多出半句「${one}」`);
      if (!moved) assert.ok(times <= Math.max(was.get(one) ?? 0, now.get(one) ?? 0), `种子 ${seed}：「${one}」多出一份`);
    }
  }
  assert.ok(partly > 500 && took > partly / 3, `只能退一部分的 ${partly} 轮，真退了的 ${took} 轮`);
});

test('只换认得出的几处（后来补上的那一步撤销用）：被别处动过的、又回到正文里的留着，其余照换', () => {
  const [a, b, c] = ['段甲：说得很细，细到不必要。', '段乙：很长的一句话，读的人得来回找。', '段丙：留给下周再看。'];
  const doc = (...list) => `${list.join('\n\n')}\n`;
  const one = adoptionOf({ version: 1, inputs: {} }, doc(a, b, c), doc('段甲。', b, '段丙。'));
  assert.equal(takeBack(one, doc('段甲。', b, '段丙。')), doc(a, b, c));
  assert.equal(takeBack(one, doc('段甲。', b, '段丙另写。')), doc(a, b, '段丙另写。'));
  assert.equal(takeBack(one, doc('段甲另写。', b, '段丙另写。')), doc('段甲另写。', b, '段丙另写。'));
  assert.equal(stands(one, doc('段甲。', b, '段丙另写。')), false);
  // 删掉的整段已经回到正文里：不再补一份。
  const cut = adoptionOf({ version: 2, inputs: {} }, doc(a, b, c), doc(a, c));
  assert.equal(takeBack(cut, doc(a, c, b)), doc(a, c, b));
});

test('按整个字符认：占两个位置的数字、字母接长了的就算动过；扩展区的汉字、单位不算', () => {
  // [采纳前, 采纳后, 别处改成, 换回之后]
  for (const [before, after, other, back] of [
    ['40', '9', '9𝟞', '9𝟞'], ['40', '9', '𝟞9', '𝟞9'], ['40', '9𝟞', '9𝟟', '9𝟟'], ['red', 'blue', 'blue𝐱', 'blue𝐱'], ['-30', '-40', '𝟞-40', '𝟞-40'],
    ['40', '9', '9𠮷', '40𠮷'], ['𠮷', '蓝', '深蓝', '深𠮷'], ['9𝐱', '40𝐱', '40𝐲', '9𝐲'],
  ]) {
    const line = (one) => `宽度是 ${one}。\n高度是 5。\n`;
    const one = adoptionOf({ version: 1, inputs: {} }, line(before), line(after).replace('5', '7'));
    assert.equal(startOf(one, line(other).replace('5', '7')), other === back ? line(other).replace('5', '7') : line(back), `${before}→${after}，${other}`);
    assert.equal(takeBack(one, line(other).replace('5', '7')), line(back), `${before}→${after}，${other}`);
    assert.equal(stands(one, line(other).replace('5', '7')), other !== back);
  }
});
