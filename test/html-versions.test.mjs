// 看网页的旧版本：和现在比（lib/html/compare.mjs）、恢复这一样（lib/html/put-back.mjs）。随机的那几个和只按记号跟踪的笨办法（support/html-model.mjs）比。
import assert from 'node:assert/strict';
import test from 'node:test';
import { compare } from '../plugin/lib/html/compare.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { tie } from '../plugin/lib/html/tie.mjs';
import { putBack } from '../plugin/lib/html/put-back.mjs';
import { CHANGES, all, change, judge, modelOf, write } from './support/html-model.mjs';
import { random } from './support/random.mjs';

const ROUNDS = Number(process.env.ROUNDS ?? 250);
const SEED = Number(process.env.SEED ?? 1);

const page = (body, head = '<title>题</title><style>\n.a { color: red }\n.b { color: blue }\n</style>') => `<!doctype html>\n<html><head>${head}</head><body>\n${body}\n<script>\nlet n = 1;\ndraw(n);\n</script>\n</body></html>\n`;
const CARDS = page('<h1>露营</h1>\n<div class="cards"><article><h3>轻装</h3><p>两天一夜，自己带水。</p></article><article><h3>家庭</h3><p>营地有热水和厨房。</p></article></div>\n<p>先到<b>先得</b>。</p>');
const at = (text, needle) => pageOf(text).elements.find((one) => one.start === text.indexOf(needle)).n;
const shown = (before, after) => {
  const { parts, ...rest } = compare(before, after);
  const page = pageOf(before);
  return { parts: parts.map((n) => before.slice(page.elements[n].start, page.elements[n].end)), ...Object.fromEntries(Object.entries(rest).filter(([, n]) => n > 0)) };
};

test('和现在比：描的是最里面说得清的一样；一段话里只改了加粗的字也算这一段', () => {
  assert.deepEqual(shown(CARDS, CARDS), { parts: [] });
  assert.deepEqual(shown(CARDS, CARDS.replace('自己带水', '有水')), { parts: ['<p>两天一夜，自己带水。</p>'] });
  assert.deepEqual(shown(CARDS, CARDS.replace('先得', '有位')), { parts: ['<p>先到<b>先得</b>。</p>'] });
  assert.deepEqual(shown(CARDS, CARDS.replace('<article><h3>家庭', '<article class="on"><h3>家庭')), { parts: ['<article><h3>家庭</h3><p>营地有热水和厨房。</p></article>'] });
  assert.deepEqual(shown(CARDS, CARDS.replace('<h1>', '<h1 >\n').replace('<div class="cards">', '<div class="cards">\n  ')), { parts: [], others: 1 }, '只动了空白：画面上没有哪一样变了，也不说成一样');
});

test('和现在比：现在没了的描出来，现在才有的数个数；看不见的各数各的，挨着的几行算一处', () => {
  assert.deepEqual(shown(CARDS, CARDS.replace(/<article><h3>轻装.*?<\/article>/, '')), { parts: ['<article><h3>轻装</h3><p>两天一夜，自己带水。</p></article>'] });
  assert.deepEqual(shown(CARDS, CARDS.replace('<p>先到', '<h2>报名</h2><p>先到')), { parts: [], added: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('red', 'green').replace('blue', 'black')), { parts: [], styles: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('red', 'green').replace('let n = 1', 'let n = 2')), { parts: [], styles: 1, scripts: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('let n = 1;', 'let n = 1;\nlet m = 2;').replace('draw(n);', 'draw(n);\ndraw(m);')), { parts: [], scripts: 2 });
  assert.deepEqual(shown(CARDS, CARDS.replace('<title>题', '<title>新题')), { parts: [], others: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('<body>', '<body class="dark">')), { parts: [], others: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('<style>', '<link rel="stylesheet" href="a.css"><style>')), { parts: [], styles: 1 });
  assert.deepEqual(shown(CARDS, CARDS.replace('<script>', '<!-- 记一句 --><script>')), { parts: [], others: 1 });
  assert.deepEqual(shown('没有标签的一段字', '没有标签的一句话'), { parts: [], others: 1 });
  assert.deepEqual(shown('', '<p>新的</p>'), { parts: [], added: 1 });
});

const back = (old, now, needle) => putBack(old, now, at(old, needle));

test('恢复这一样：只换那一段，别处一个字节不动；现在的换行写法照旧', () => {
  const now = CARDS.replace('两天一夜，自己带水。', '两天一夜，水管够。').replace('<h1>露营', '<h1>秋天露营');
  assert.deepEqual(back(CARDS, now, '<p>两天'), { how: 'write', text: CARDS.replace('<h1>露营', '<h1>秋天露营'), was: '<p>两天一夜，水管够。</p>' });
  assert.equal(back(CARDS, now, '<p>营地').how, 'same');
  const long = CARDS.replace('<p>两天', '<p>\n两天');
  assert.equal(back(long, now.replaceAll('\n', '\r\n'), '<p>\n两天').text, long.replace('<h1>露营', '<h1>秋天露营').replaceAll('\n', '\r\n'));
});

test('恢复这一样：整页、body 不给；没了的、猜的不换；没写结束标签、换上去会吃进后面的不换', () => {
  assert.equal(back(CARDS, CARDS.replace('露营', '出海'), '<body>').how, 'whole');
  assert.equal(back(CARDS, CARDS.replace('露营', '出海'), '<html>').how, 'whole');
  assert.equal(back(CARDS, CARDS.replace(/<div class="cards">.*?<\/div>/, ''), '<p>两天').how, 'gone');
  assert.equal(putBack(CARDS, CARDS, 9999).how, 'unsure');
  const open = '<!doctype html><body><p id="a">第一段原来的字在这里<div>隔开</div></body>';
  const next = '<!doctype html><body><p id="a">第一段改过的字在这里</p>后面还有字<div>隔开</div></body>';
  assert.equal(back(open, next, '<p id="a">').how, 'tangled', '没有结束标签的那一段会把后面的字也吃进去');
  const nested = '<!doctype html><body><a href="1"><h3 id="a"><a href="2">原来的字</h3><p>末尾</p></body>';
  assert.equal(back(nested, nested.replace('<a href="2">原来', '现在'), '<h3').how, 'tangled', '链接里套着链接：换上去，外面那一个就提前结束了');
});

const cards = (list) => page(`<div class="row">${list.map(([title, words, id]) => `<section class="plan"${id ? ` id="${id}"` : ''}><h3>${title}</h3><p>${words}</p><button>立即购买</button></section>`).join('\n')}</div>`);
const [ONE, TEAM, FIRM] = [['个人版', '一个人用，随时能退'], ['团队版', '十个人用，随时能退'], ['企业版', '人数不限，随时能退']];

test('恢复这一样：原来那张删了，旁边很像的不碰，说没了；隔壁那张改得像它也一样', () => {
  const old = cards([ONE, TEAM, FIRM]);
  const team = (now) => putBack(old, now, at(old, '<section class="plan"><h3>团队版')).how;
  assert.equal(team(cards([ONE, FIRM])), 'gone');
  assert.equal(team(cards([['个人版', '十个人用，随时能退'], FIRM])), 'unsure', '剩下的这张是谁改成的，说不准');
  assert.equal(team(cards([ONE, ['团队版', '二十个人用，随时能退'], FIRM])), 'write');
  assert.equal(team(cards([ONE])), 'gone');
  assert.equal(team(page('<div class="row"></div>')), 'gone');
  assert.equal(team(page('<p>整页换掉了</p>')), 'gone');
});

test('恢复这一样：带编号的 id 顺延了，不照编号换；不带编号的 id 算线索', () => {
  const old = cards([[...ONE, 'plan-1'], [...TEAM, 'plan-2'], [...FIRM, 'plan-3']]);
  const now = cards([['学生版', '在校就能用', 'plan-1'], [...ONE, 'plan-2'], [...TEAM, 'plan-3'], [...FIRM, 'plan-4']]);
  for (const id of ['plan-1', 'plan-2', 'plan-3']) assert.notEqual(putBack(old, now, at(old, `<section class="plan" id="${id}"`)).how, 'write', id);
  // 前一张删了，后一张顶了它的号、又改了字：照编号认就是「它还在」。
  const [a, b] = [pageOf(cards([[...ONE, 'plan-1'], [...TEAM, 'plan-2']])), pageOf(cards([['团队版', '二十个人用，随时能退', 'plan-1']]))];
  assert.equal(tie(a, b)(a.byTag.get('section')[0]), 'unsure');
  const named = (list) => cards(list.map(([title, words], i) => [title, words, ['solo', 'team', 'firm'][i]]));
  const before = named([ONE, TEAM, FIRM]);
  const after = before.replace(/<section class="plan" id="solo">.*?<\/section>/, '').replace('十个人用', '二十个人用');
  assert.equal(putBack(before, after, at(before, '<section class="plan" id="team"')).text, before.replace(/<section class="plan" id="solo">.*?<\/section>/, ''));
  assert.equal(putBack(before, after, at(before, '<section class="plan" id="solo"')).how, 'gone');
});

test('恢复这一样：多包、少包一层的，里面有一样挪到外面去的，标签没写完套乱了的，都说分不清', () => {
  const inner = '<h3>轻装上阵的一天</h3><p>两天一夜，自己带水。</p>';
  const old = page(`<div class="card">${inner}</div>`);
  const how = (now, from = old) => putBack(from, page(now), at(from, '<div class="card">')).how;
  assert.equal(how(`<div><section class="card">${inner.replace('自己', '不用')}</section></div>`), 'unsure');
  assert.equal(how(`<div class="card"><div class="card">${inner.replace('自己', '不用')}</div></div>`), 'unsure');
  const more = '<p>先到先得，满了为止，不等人。</p>';
  const lines = ['营地里有热水和厨房，自己做饭。', '晚上八点以后请小声一点说话。', '走之前把垃圾带到山下去扔掉。'].map((words) => `<p>${words}</p>`).join('');
  const full = page(`<div class="card">${inner}${lines}${more}</div>`);
  assert.equal(how(`<div class="card">${inner}${lines}</div>`, full), 'write', '那一句删了：放得回');
  assert.equal(how(`<div class="card">${inner}${lines}</div>\n<footer>${more}</footer>`, full), 'unsure', '那一句挪到外面去了：放回去就有两份');
  const lists = (left, right) => page([['box', left], ['todo', right]].map(([name, items]) => `<ul class="${name}">${items.map((item) => `<li>${item}</li>`).join('')}</ul>`).join('\n'));
  const [bring, sleep, eat] = ['带上水和防风外套', '帐篷和睡袋各一份', '晚饭在营地自己做'];
  const before = lists([bring, sleep, eat], ['先报名']);
  assert.equal(putBack(before, lists([bring, sleep], ['先报名']), at(before, '<ul class="box">')).how, 'write');
  assert.equal(putBack(before, lists([bring, sleep], ['先报名', eat]), at(before, '<ul class="box">')).how, 'unsure', '挪到旁边那张单子里去了');
  const messy = page('<h3>价格<span class="a">甲组<p>第一段字</span><span class="b">乙组<b>另一段很长很长的字</b></span></h3>');
  const now = page('<h3>价格<span class="b">乙组<b>另一段很长很长的字</b>，改过</span></h3>');
  assert.notEqual(putBack(messy, now, at(messy, '<span class="a">')).how, 'write', '里面的 <p> 没写完，外面那个一直到别人的 </span> 才完');
  // 按钮里套按钮：浏览器见到里面那个就把外面的提前结束，本来在里面的都挤到外一层来，这时照先后数会数到另一个头上。
  const nested = (words) => `<button>${words}<button class="card">个人版<section class="x">随时能退</section><li class="card">个人版十个人以内</li><div class="x">随时能退</div></button></button>\n`;
  const crowded = `${nested('随时能退')}<button>随时能退<li>随时能退了解更多<span class="x">专人服务</span><section class="card">专人服务</section></li></button>`;
  const second = pageOf(crowded).starts.get(crowded.lastIndexOf('<button>')).n;
  assert.equal(putBack(crowded, `${nested('随时能退了解更多')}<button>随时能退</button>`, second).how, 'unsure');
});

/** 字从几个短语里挑，彼此很像的一页；`tidy` 时标签都写全、不套错。 */
function lookalikes(rng, tidy) {
  const words = ['个人版', '团队版', '立即购买', '随时能退', '了解更多', '专人服务', '一份账单', '十个人以内'];
  let count = 0;
  const node = (deep) => {
    const tag = rng.pick(tidy ? ['div', 'section', 'article', 'span'] : ['div', 'p', 'li', 'button', 'section', 'span', 'h3']);
    const kids = deep > 0 && tag !== 'p' ? Array.from({ length: 1 + rng.int(3) }, () => node(deep - 1)) : [];
    return { id: ++count, tag, cls: rng.pick(['card', 'x', '']), words: rng.pick(words) + (rng.next() < 0.4 ? rng.pick(words) : ''), kids, closed: tidy || !['li', 'p'].includes(tag) || rng.next() < 0.6, after: rng.pick(['', '\n', '\r\n']) };
  };
  const root = Array.from({ length: 2 + rng.int(3) }, () => node(2));
  const render = () => {
    const spots = new Map();
    let text = '<!doctype html>\n<body>\n';
    const put = (one) => {
      spots.set(one.id, text.length);
      text += `<${one.tag}${one.cls ? ` class="${one.cls}"` : ''}>${one.words}`;
      one.kids.forEach(put);
      text += `${one.closed ? `</${one.tag}>` : ''}${one.after}`;
    };
    root.forEach(put);
    return { text: `${text}</body>\n`, spots };
  };
  const flat = (list) => list.flatMap((one) => [[one, list], ...flat(one.kids)]);
  const edit = () => {
    const found = flat(root);
    if (found.length === 0) return;
    const [one, list] = rng.pick(found);
    const what = rng.int(4);
    if (what < 2) one.words = rng.pick(words) + rng.pick(words);
    else if (what === 2) one.cls = rng.pick(['card', 'x', 'new']);
    else list.splice(list.indexOf(one), 1);
  };
  return { render, edit };
}

test('随机：彼此很像的一页，只改字、换类名、删掉：没有一次换到别的上，删掉的没有一次被换；写得规矩的多半换得成、说得出没了', (t) => {
  for (const tidy of [true, false]) {
    const count = { here: { write: 0, same: 0, gone: 0, unsure: 0, tangled: 0 }, away: { write: 0, same: 0, gone: 0, unsure: 0, tangled: 0 } };
    for (let n = 0; n < 2 * ROUNDS; n += 1) {
      const seed = 300_000_000 + (tidy ? 50_000_000 : 0) + SEED * 100_000 + n;
      const rng = random(seed);
      const made = lookalikes(rng, tidy);
      const before = made.render();
      for (let i = 0; i <= rng.int(3); i += 1) made.edit();
      const after = made.render();
      if (before.text === after.text) continue;
      const old = pageOf(before.text);
      for (const [id, start] of before.spots) {
        const found = putBack(before.text, after.text, old.starts.get(start).n);
        const place = after.spots.get(id);
        count[place === undefined ? 'away' : 'here'][found.how] += 1;
        if (found.how !== 'write') continue;
        const piece = before.text.slice(start, old.starts.get(start).end);
        const right = place !== undefined && after.text.startsWith(found.was, place)
          && found.text.startsWith(after.text.slice(0, place)) && found.text.endsWith(after.text.slice(place + found.was.length));
        assert.ok(right, `种子 ${seed}：换到别处了\n${piece}\n换掉了\n${found.was}\n${before.text}\n→\n${after.text}`);
      }
    }
    t.diagnostic(`${tidy ? '规矩的' : '写得坏的'}：${JSON.stringify(count)}`);
    assert.ok(count.here.write > ROUNDS && count.away.gone > ROUNDS / 2, JSON.stringify(count));
    if (tidy) assert.ok(count.here.unsure < 0.35 * count.here.write && count.away.gone > 0.9 * (count.away.gone + count.away.unsure) && count.here.gone < 0.01 * count.here.write, JSON.stringify(count));
  }
});

/** 最快的一次要多久：机器忙的时候别冤枉它。 */
function quickest(run) {
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const from = performance.now();
    run();
    best = Math.min(best, performance.now() - from);
  }
  return best;
}

test('写得很坏的也比得完、不慢：套一万层、四万层，模板套模板，输入框里一长串没闭合的注释', () => {
  const nest = (tag, n) => `<${tag}>`.repeat(n) + '甲' + `</${tag}>`.repeat(n);
  const pairs = { 套一万层: nest('div', 10_000), 套四万层: nest('div', 40_000), 模板套一万层: nest('template', 10_000), 没闭合的注释: `<textarea>甲${'<!-- '.repeat(60_000)}</textarea>`, 注释一长串: `<p>甲${'<!-- '.repeat(60_000)}` };
  for (const [name, old] of Object.entries(pairs)) {
    const now = old.replace('甲', '乙');
    const [a, b] = [pageOf(old), pageOf(now)];
    const took = quickest(() => compare(old, now));
    assert.ok(took < 2500, `${name}：比较 ${took} 毫秒`);
    const last = a.elements.at(-1);
    const placed = quickest(() => tie(a, b)(last));
    assert.ok(placed < 2500, `${name}：照位置认 ${placed} 毫秒`);
  }
  assert.deepEqual(compare(pairs.套一万层, pairs.套一万层.replace('甲', '乙')).parts, [9999], '停在最里面那一层');
});

test('写得不规矩的网页也答得出，不抛错：表格里直接写表单的、注释没写完的', () => {
  const table = '<!doctype html><body><table><form action="/a"><tr><td id="a">两天一夜</td></tr></form></table></body>';
  const next = table.replace('/a', '/b').replace('两天', '三天');
  for (const one of pageOf(table).elements) {
    assert.ok(one.end >= one.tagEnd, one.tag);
    putBack(table, next, one.n);
  }
  assert.equal(back(table, next, '<td').text, table.replace('/a', '/b'));
  for (const one of pageOf('<!doctype html><body><template><p><!--').elements) assert.equal(putBack('<!doctype html><body><template><p><!--', CARDS, one.n).how === 'write', false);
});

/** 一轮：造一页，改一处或几处。 */
function* rounds(kind, count) {
  for (let n = 0; n < ROUNDS; n += 1) {
    const seed = kind * 100_000_000 + SEED * 100_000 + n;
    const rng = random(seed);
    const model = modelOf(rng);
    const style = { pretty: rng.next() < 0.6, crlf: rng.next() < 0.2, quote: rng.next() < 0.8 ? '"' : "'" };
    const before = write(model.page, style);
    const parents = new Map(all(model.page).map(({ node, parent }) => [node.mark, parent?.mark ?? null]));
    const did = [];
    for (let i = 0; i < count(rng); i += 1) {
      const name = rng.pick(CHANGES);
      const made = change(model, name);
      if (made) did.push({ ...made, name });
    }
    const after = write(model.page, style);
    if (did.length > 0) yield { seed, before, after, did, parents };
  }
}

test('随机：文件不一样就说得出不一样；动过的那一样，它自己、它外面或里面的一样总有一个被描出来，没动过的不描', () => {
  let [seen, none] = [0, 0];
  for (const { seed, before, after, did } of rounds(1, () => 1)) {
    const found = compare(before.text, after.text);
    const about = `种子 ${seed}，${did[0].name}\n${before.text}\n→\n${after.text}`;
    if (before.text === after.text) {
      assert.deepEqual(found, { parts: [], added: 0, styles: 0, scripts: 0, others: 0 }, about);
      continue;
    }
    const { elements } = pageOf(before.text);
    const told = found.parts.length + found.added + found.styles + found.scripts + found.others;
    assert.ok(told > 0, about);
    const spans = found.parts.map((n) => [elements[n].start, elements[n].end]);
    const squeezed = (from, mark) => from.text.slice(...from.spans.get(mark)).replace(/\s+|<\/(?:li|p|td|tr)>/g, '');
    if (['text', 'attrs'].includes(did[0].name)) {
      const changed = [...before.spans].filter(([mark]) => after.spans.has(mark) && squeezed(before, mark) !== squeezed(after, mark));
      if (changed.length === 0) continue;
      // 真变了的几样一层套一层，最里面的那一样就是改到的。
      const [, [start, end]] = changed.reduce((a, b) => (b[1][1] - b[1][0] < a[1][1] - a[1][0] ? b : a));
      if (found.scripts > 0 && spans.length === 0) { none += 1; continue; } // 改在 <template> 里
      assert.ok(spans.some(([a, b]) => a <= start && b >= end), `改到的没描\n${about}`);
      assert.equal(spans.length, 1, `只改了一处却描了 ${spans.length} 样\n${about}`);
      seen += 1;
    }
    if (did[0].name === 'insert') assert.ok(found.parts.length <= 1 && (found.added > 0 || found.scripts + found.others > 0), about); // 加的也可能是注释、模板
  }
  assert.ok(seen > ROUNDS / 20 && none < seen, `${seen}、${none}`);
});

test('随机：换回去的那一样就是那时的样子，别处一个字节不动；换错地方的极少，拿不准的不换', (t) => {
  const count = { write: 0, wrong: 0, same: 0, unsure: 0, whole: 0, gone: 0, tangled: 0 };
  for (const { seed, before, after, did } of rounds(2, (rng) => 1 + rng.int(3))) {
    if (before.text === after.text) continue;
    const old = pageOf(before.text);
    const placesOf = judge(before, after, did.flatMap((one) => one.copies));
    for (const [mark, start] of before.at) {
      const { n, end, core } = old.starts.get(start);
      const found = putBack(before.text, after.text, n);
      count[found.how] += 1;
      if (found.how !== 'write') continue;
      const about = `种子 ${seed}，${did.map((one) => one.name)}，记号 ${mark}\n${before.text.slice(start, end)}\n→\n${after.text}`;
      // 笨办法：从结果里把那一段拿掉、放回原来的，要一个字节不差就是现在这份。
      const piece = before.text.slice(start, end);
      const spots = [...after.text.matchAll(/</g)].map((one) => one.index).filter((from) => found.text === after.text.slice(0, from) + piece + after.text.slice(from + found.was.length) && after.text.startsWith(found.was, from));
      assert.ok(spots.length > 0, `别处也动了\n${about}`);
      assert.ok(pageOf(found.text).byCore.get(core)?.length > 0, about);
      assert.equal(pageOf(found.text).elements.length, pageOf(after.text).elements.length - pageOf(found.was).elements.filter((one) => one.start < found.was.length).length + pageOf(piece).elements.length, about);
      // 外面多包了一层一模一样的壳：换掉外面那层，和「拆掉多包的那层」写出来一个字不差，不算换错。
      const bare = (text) => text.replace(/\s+/g, '');
      if (!spots.some((from) => placesOf(mark).includes(from)) && !bare(found.was).includes(bare(piece))) count.wrong += 1;
      // 再问一次：已经一样了。
      if (spots.length === 1) assert.ok(['same', 'unsure'].includes(putBack(before.text, found.text, n).how), about);
    }
  }
  t.diagnostic(JSON.stringify(count));
  assert.ok(count.write > 0.8 * ROUNDS && count.gone > 0.2 * ROUNDS && count.wrong <= 0.005 * count.write, '判官按记号算：拆掉一层、外面又正好有一层，和「只去掉了类名」一字不差，这种算它错');
});
