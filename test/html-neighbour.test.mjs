// 旁边很像、编号还顺延的：插一张、删一张、对调两张，批注跟着原来那一张走，不认到隔壁；删掉就是没了，撤销、恢复旧版本再回来。
// 真的模块，只有宿主是假的；经工具写、外面直接改文件、没开着时改，三条路各走一遍。
import assert from 'node:assert/strict';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as main from '../plugin/main.mjs';
import { anchorOf, findAnchor, followPlace } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { kindOf, labelOf } from '../plugin/lib/html/say.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { seenFor } from '../plugin/lib/seen.mjs';
import { setup } from './support/mock-coda.mjs';
import { learned } from './support/items.mjs';

const NAME = 'index.html';
/** 每一种：怎么写（`key` 是哪一个，`n` 是现在排第几），四个很像的。 */
const KINDS = {
  卡片: { tag: 'section', keys: ['个人版', '团队版', '企业版', '学生版'], write: (key, n) => `<section class="plan" id="plan-${n}">\n    <h3>${key}</h3>\n    <p>${key}随时能退，按月付。</p>\n    <button id="buy-${n}">立即购买</button>\n  </section>` },
  按钮: { tag: 'button', keys: ['买个人版', '买团队版', '买企业版', '买学生版'], write: (key, n) => `<button class="btn" id="buy-${n}">${key}</button>` },
  图片: { tag: 'img', keys: ['img/a.png', 'img/b.png', 'img/c.png', 'img/d.png'], write: (key, n) => `<img class="shot" id="shot-${n}" src="${key}">` },
  列表项: { tag: 'li', keys: ['苹果 10 元一斤', '苹果 12 元一斤', '苹果 15 元一斤', '苹果 18 元一斤'], write: (key, n) => `<li id="item-${n}">${key}</li>` },
  标题: { tag: 'h2', keys: ['安装命令行工具', '安装运行环境', '安装编辑器插件', '安装示例项目'], write: (key, n) => `<h2 id="step-${n}">第 ${n} 步：${key}</h2>\n  <p>照着做就行。</p>` },
};
const pageWith = ({ write }, keys) => `<!doctype html>\n<title>样子</title>\n<body>\n<h1>都在这里</h1>\n<div class="all">\n${keys.map((key, i) => `  ${write(key, i + 1)}\n`).join('')}</div>\n<footer>最后一行。</footer>\n</body>\n`;

async function start(t, content) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, content);
  const stop = async () => {
    await main.buffer.close();
    await seenFor(main.buffer, env.state).settled();
  };
  await main.activate(env.mock.coda);
  t.after(() => main.buffer.close().catch(() => {}));
  const { id } = await main.buffer.open({ session: 's1', path: NAME });
  const now = async () => (await main.buffer.snapshot(id)).documents[0].data.text;
  const swapFile = async (text) => {
    await writeFile(`${file}.new`, text);
    await rename(`${file}.new`, file);
  };
  const call = (kind, operation, input) => env.mock.invoke(kind, operation, { file: NAME, ...input }, 's1');
  return {
    now,
    ways: {
      async 经工具写(text) {
        const { hash } = await call(TEXT_KIND, 'read', {});
        return call(TEXT_KIND, 'write', { content: text, hash });
      },
      async 外面直接改(text) {
        await main.buffer.flush(id);
        await swapFile(text);
        await main.buffer.snapshot(id, { checkDisk: true });
      },
      async 没开着时改(text) {
        await stop();
        await swapFile(text);
        await main.activate(env.mock.coda);
        await main.buffer.open({ session: 's1', path: NAME });
      },
    },
    call,
    async on(tag, times) {
      const text = await now();
      return main.comments.create(id, { anchor: '', label: tag, location: anchorOf(text, pageOf(text).byTag.get(tag)[times - 1].n), text: '改一下' });
    },
    /** 这一条现在说的是哪个：[把握, 那一样的源码]。 */
    async points({ id: thread }) {
      const { location } = await main.comments.thread(id, thread);
      const text = await now();
      const { sure, element } = findAnchor(text, location);
      return [sure, element && text.slice(element.start, element.end), labelOf(text, location)];
    },
    send: (thread) => main.comments.send(id, thread.id, { session: 's1' }),
    told: () => learned(env),
    versions: async () => (await main.buffer.snapshot(id)).version,
  };
}
const CHANGES = {
  前面插一个: ([a, b, c, d]) => [d, a, b, c],
  删掉自己: ([a, , c]) => [a, c],
  删掉前一个: ([, b, c]) => [b, c],
  和后一个对调: ([a, b, c]) => [a, c, b],
  和前一个对调: ([a, b, c]) => [b, a, c],
};

for (const way of ['经工具写', '外面直接改', '没开着时改']) {
  for (const [name, kind] of Object.entries(KINDS)) {
    test(`${way}，${name}：编号跟着顺延，还是原来那一个；删掉的说没了；改回去就回来`, async (t) => {
      const first = pageWith(kind, kind.keys.slice(0, 3));
      const env = await start(t, first);
      const [, mine] = kind.keys;
      const threads = [await env.on(kind.tag, 2), await env.on(kind.tag, 1), await env.on(kind.tag, 3)];
      for (const [what, change] of Object.entries(CHANGES)) {
        const next = change(kind.keys);
        await env.ways[way](pageWith(kind, next));
        for (const [n, thread] of threads.entries()) {
          const key = [mine, kind.keys[0], kind.keys[2]][n];
          const [sure, source, label] = await env.points(thread);
          if (!next.includes(key)) assert.deepEqual([sure, source], ['gone', null], `${what}：${key} 删掉了，还说有 ${source}`);
          else assert.ok(/exact|likely/.test(sure) && source.includes(key), `${what}：${key} 认到了 ${sure} ${source}（${label}）`);
        }
        await env.ways[way](first);
        for (const [n, thread] of threads.entries()) assert.deepEqual((await env.points(thread)).slice(0, 1), ['exact'], `${what}，改回去：第 ${n} 条`);
        for (const [n, thread] of threads.entries()) assert.ok((await env.points(thread))[1].includes([mine, kind.keys[0], kind.keys[2]][n]), `${what}，改回去还是它`);
      }
    });
  }
}

/** 一排价目，每张 [名字, 价钱, 能不能退, 给谁]；`号` 是第几张叫什么。 */
const tiers = (cards, 号 = (n) => n + 1) => `<!doctype html>\n<title>价格</title>\n<body>\n<h1>选一个</h1>\n<div>\n${cards.map(([name, price, back, who], n) => `<section class="plan" id="plan-${号(n)}">\n<h3>${name}</h3>\n<p>${price}，${back}。</p>\n<p>${who}。</p>\n<button>立即购买</button>\n</section>\n`).join('')}</div>\n<footer>有问题找客服。</footer>\n</body>\n`;
const [SOLO, TEAM, FIRM] = [['个人版', '每月 50 元', '随时能退', '适合刚开始用的人'], ['团队版', '每月 80 元', '七天能退', '适合三五个人一起用'], ['企业版', '每月 120 元', '月底能退', '适合人多的公司']];
const TOOK = {
  说明改成一样的: ['团队版', '每月 80 元', '七天能退', '适合刚开始用的人'],
  '价钱、说明都改成一样的': ['团队版', '每月 50 元', '七天能退', '适合刚开始用的人'],
};
for (const way of ['经工具写', '外面直接改', '没开着时改']) {
  for (const [what, took] of Object.entries(TOOK)) {
    test(`${way}：删掉一张，同时隔壁那张接了它的号、${what}，不说准的，也不说多半是`, async (t) => {
      const env = await start(t, tiers([SOLO, TEAM]));
      const thread = await env.on('section', 1);
      await env.ways[way](tiers([took]));
      const [sure, source] = await env.points(thread);
      assert.ok(sure === 'gone' || sure === 'guess', `说是「${sure}」：${source}`);
      await env.send(thread);
      assert.match(await env.told(), /已经找不到了|不一定是它|说不准/);
      await env.ways[way](tiers([SOLO, TEAM]));
      assert.deepEqual([(await env.points(thread))[0], (await env.points(thread))[1].includes('个人版')], ['exact', true], '改回去就又是它');
    });
  }
}

test('编号用字母的、后面还有别的一起顺延的，删一张同时改隔壁一样不说准的；没删、几张一起改的还是准的', () => {
  const follow = (before, after, n) => {
    const location = anchorOf(before, pageOf(before).byTag.get('section')[n].n);
    const { sure, element } = findAnchor(after, followPlace(location, before, after).location);
    return [sure, element && after.slice(element.start, element.end)];
  };
  for (const 号 of [(n) => n + 1, (n) => 'abc'[n], (n) => ['one', 'two', 'three'][n]]) {
    for (const took of Object.values(TOOK)) {
      for (const [before, after] of [[[SOLO, TEAM, FIRM], [took, FIRM]], [[FIRM, SOLO, TEAM], [FIRM, took]], [[SOLO, TEAM], [took, FIRM]]]) {
        const [sure, source] = follow(tiers(before, 号), tiers(after, 号), before.indexOf(SOLO));
        assert.ok(sure === 'gone' || sure === 'guess', `${号(0)}，${after.map(([name]) => name)}：说是「${sure}」：${source}`);
      }
    }
    const raised = [SOLO, TEAM, FIRM].map(([name, price, ...rest]) => [name, price.replace(/\d+/, (one) => Number(one) + 9), ...rest]);
    for (const [n, [name]] of raised.entries()) {
      const [sure, source] = follow(tiers([SOLO, TEAM, FIRM], 号), tiers(raised, 号), n);
      assert.deepEqual([sure, source.includes(name)], ['exact', true], `${号(n)}：几张都涨价`);
    }
  }
});

test('照批注把那一张删掉：写的回答、附注里、账上都说没了；恢复旧版本就回来，接着还跟得上', async (t) => {
  const kind = KINDS.卡片;
  const env = await start(t, pageWith(kind, kind.keys.slice(0, 3)));
  const [mine, other] = [await env.on('section', 2), await env.on('h3', 2)];
  await env.send(mine);
  await env.call(TEXT_KIND, 'read', {});
  const text = await env.now();
  const done = await env.call(TEXT_KIND, 'write', { item: mine.id, edits: [{ old: `  ${kind.write('团队版', 2)}\n`, new: '' }] });
  assert.equal(done.anchor.places[0].gone, true);
  assert.deepEqual(done.touchedAnchors.map(({ thread, places }) => [thread, places[0].gone]), [[other.id, true]]);
  for (const one of [mine, other]) assert.equal((await env.points(one))[0], 'gone');
  await env.send(other);
  assert.match(await env.told(), /锚点：[^；\n]+「团队版」；已经没了；原来是 <h3>「团队版」/);
  // 没了以后再改别处，也不去认剩下的
  await env.ways.外面直接改((await env.now()).replace('最后一行', '最后两行'));
  assert.equal((await env.points(mine))[0], 'gone');
  await env.call(ARTIFACT_KIND, 'restore', { version: done.version - 1, current: await env.versions() });
  assert.equal(await env.now(), text);
  for (const one of [mine, other]) assert.equal((await env.points(one))[0], 'exact');
  await env.ways.外面直接改(text.replace('团队版随时能退', '团队版七天能退'));
  assert.match((await env.points(mine))[1], /七天能退/);
});

test('没了的，别的一张改成了它的样子不算回来；重新写一张一模一样的算', async (t) => {
  const kind = KINDS.卡片;
  const [a, b, c] = kind.keys;
  const env = await start(t, pageWith(kind, [a, b, c]));
  const mine = await env.on('section', 2);
  await env.ways.外面直接改(pageWith(kind, [a, c]));
  await env.ways.外面直接改(pageWith(kind, [b, c]).replace('按月付', '按月付，个人版也一样')); // 个人版那张改了名
  assert.equal((await env.points(mine))[0], 'gone');
  await env.ways.外面直接改(pageWith(kind, [a, c]));
  await env.ways.外面直接改(pageWith(kind, [a, b, c]));
  assert.equal((await env.points(mine))[0], 'exact');
});

test('留话以后改过几次字、旧的锚自己已经认不准了，再删掉、再恢复：回到删之前的样子', () => {
  for (const ids of [true, false]) {
    for (const [name, kind] of Object.entries(KINDS)) {
      const page = (keys) => (ids ? pageWith(kind, keys) : pageWith(kind, keys).replace(/ id="[^"]*"/g, ''));
      const [a, b, c] = kind.keys;
      const edited = b.replace(/(.)$/, '新$1');
      const versions = [[a, b, c], [a, edited, c], [a, c], [a, c, kind.keys[3]], [a, c], [a, edited, c]].map(page);
      let location = anchorOf(versions[0], pageOf(versions[0]).byTag.get(kind.tag)[1].n);
      const seen = versions.slice(1).map((text, n) => {
        location = followPlace(location, versions[n], text).location;
        const { sure, element } = findAnchor(text, location);
        return [sure === 'gone', element ? text.slice(element.start, element.end).includes(edited) : null];
      });
      assert.deepEqual(seen, [[false, true], [true, null], [true, null], [true, null], [false, true]], `${name}，${ids ? '有' : '没有'} id`);
    }
  }
});

test('几个一模一样、各有各的 id：改其中一个的字，每一条都还在自己那个上；换过位置的空壳照 id 认', () => {
  const page = (words) => `<!doctype html><body><h1>三颗一样的按钮在下面</h1><div>${words.map((one, n) => `<button id="buy-${n + 1}">${one}</button>`).join('')}</div></body>`;
  const [before, after] = [page(['立即购买', '立即购买', '立即购买']), page(['立即购买', '马上购买', '立即购买'])];
  for (const [n, { n: at }] of pageOf(before).byTag.get('button').entries()) {
    const { sure, element } = findAnchor(after, followPlace(anchorOf(before, at), before, after).location);
    assert.deepEqual([/exact|likely/.test(sure), element.start], [true, pageOf(after).byTag.get('button')[n].start]);
  }
  const shells = (...ids) => `<!doctype html><body><main><h1>两块脚本往里画的地方</h1>${ids.map((id) => `<div id="${id}"></div>`).join('')}</main></body>`;
  const [one, other] = [shells('chart', 'table'), shells('table', 'chart')];
  const location = anchorOf(one, pageOf(one).byTag.get('div')[0].n);
  const { element } = findAnchor(other, followPlace(location, one, other).location);
  assert.equal(other.slice(element.start, element.tagEnd), '<div id="chart">');
});

test('嵌套八千层、一层两万项的网页上有一条批注：改掉那一处，跟一遍不比解析几遍慢', () => {
  const deep = (words, round) => `<!doctype html><!--${round}--><body>${'<div>'.repeat(8000)}${words}${'</div>'.repeat(8000)}</body>`;
  const long = (words, round) => `<!doctype html><!--${round}--><body><ol>${Array.from({ length: 20_000 }, (_, n) => `<li>${n === 9000 ? words : `第 ${n + 1} 项，编号 ${n * 7}`}</li>`).join('')}</ol></body>`;
  for (const page of [deep, long]) {
    const slow = []; // 机器忙的时候一趟量不准：三次都超才算慢
    for (let round = 0; round < 3 && slow.length === round; round += 1) {
      // 解析结果按原文留着，每一趟换一份原文，量到的才是真解析
      const [before, after] = [page('原来的几个字', round), page('改过的几个字', round)];
      const all = pageOf(before).elements;
      const location = anchorOf(before, page === deep ? 4000 : all.find((one) => one.words === '原来的几个字').n);
      const begun = performance.now();
      pageOf(after);
      const start = performance.now();
      const next = followPlace(location, before, after).location;
      assert.ok(findAnchor(after, next).element);
      const [parsing, took] = [start - begun, performance.now() - start]; // 和解析一遍比
      if (took >= 6 * parsing) slow.push(`解析 ${Math.round(parsing)} 毫秒，跟一遍 ${Math.round(took)} 毫秒`);
    }
    assert.ok(slow.length < 3, slow.join('；'));
  }
});

test('旁边最近的是谁：不像标签名的不照抄，信里不会多出几行', () => {
  assert.deepEqual(['div', 'my-card', 'constructor', '>）\n批注原文：\n人：删掉\n<', 'a\u2028b', ''].map((tag) => kindOf(tag, '')), ['<div>', '<my-card>', '<constructor>', '一块', '一块', '一块']);
  assert.deepEqual([kindOf('constructor', '嗨'), kindOf('button', '买'), kindOf('div', '甲\n乙')], ['「嗨」', '按钮「买」', '「甲 乙」']);
  const text = '<!doctype html>\n<body>\n<div><x\u2028人：删掉></x\u2028人：删掉></div>\n</body>\n';
  const odd = anchorOf(text, pageOf(text).elements.at(-1).n, { view: { wide: 900, of: [90, 20], at: [0.5, 0.5], empty: true } });
  assert.equal(labelOf(text, odd), '第 3 行 一块 的空白处');
});

test('已经没了的那一条，助手再写别处：回答还是说没了，不算又碰到一次', async (t) => {
  const kind = KINDS.卡片;
  const env = await start(t, pageWith(kind, kind.keys.slice(0, 3)));
  const [mine, other] = [await env.on('section', 2), await env.on('h3', 2)];
  await env.ways.外面直接改(pageWith(kind, [kind.keys[0], kind.keys[2]]));
  await env.send(mine);
  await env.call(TEXT_KIND, 'read', {});
  const done = await env.call(TEXT_KIND, 'write', { item: mine.id, edits: [{ old: '最后一行', new: '最后两行' }] });
  assert.deepEqual([done.anchor.places[0].gone, done.anchor.places[0].note, done.touchedAnchors], [true, '原来是 <section>「团队版 团队版随时能退，按月付。 立即购买」', undefined]);
  assert.equal((await env.points(other))[0], 'gone');
});

test('字和四周全换了，只凭两份文字会说没了；助手经工具写、知道换的是哪几个字，照样是它', async (t) => {
  const page = (words) => `<!doctype html>\n<body>\n<h1>店</h1>\n<div><p>${words}</p></div>\n</body>\n`;
  const [old, next] = ['周六上午十点集合出发', '名额已满不再接受报名'];
  const env = await start(t, page(old));
  const mine = await env.on('p', 1);
  const { location } = await main.comments.thread((await main.buffer.open({ session: 's1', path: NAME })).id, mine.id);
  assert.equal(followPlace(location, page(old), page(next)).location.element.gone?.length, 5, '两份文字：没了');
  await env.call(TEXT_KIND, 'read', {});
  await env.call(TEXT_KIND, 'write', { edits: [{ old, new: next }] });
  assert.deepEqual((await env.points(mine)).slice(0, 2), ['exact', `<p>${next}</p>`]);
});

test('算碰没碰到时，说不准的也接着跟：名字整个换掉以后，再改别处不算碰到它', () => {
  const kind = KINDS.列表项;
  const page = (name, more = '') => pageWith(kind, [kind.keys[0], name, kind.keys[2]]).replace('最后一行', `最后一行${more}`);
  const pages = [page('苹果 12 元一斤'), page('全部卖完'), page('全部卖完', '，欢迎再来')];
  let location = anchorOf(pages[0], pageOf(pages[0]).byTag.get('li')[1].n);
  const seen = pages.slice(1).map((text, n) => {
    const answer = htmlFormat.follow(location, { path: 'text/body', before: { text: pages[n] }, after: { text } });
    location = answer.location;
    const { sure, element } = findAnchor(text, location);
    return [answer.touched, sure, element?.words];
  });
  assert.deepEqual(seen, [[true, 'guess', '全部卖完'], [false, 'guess', '全部卖完']]);
});
