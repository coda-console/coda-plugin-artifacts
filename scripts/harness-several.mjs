// 同一个会话里多开的测试台：真的模块、真的页面，浏览器里一次开几页（台子在 several-rig.mjs）。
//   node scripts/harness-several.mjs                 全部
//   node scripts/harness-several.mjs --only=位置      只跑名字以它开头的
//   node scripts/harness-several.mjs --mac | --ios    只跑一种大小
//   node scripts/harness-several.mjs --only=随机 --seeds=1-8 --rounds=60   随机混着来，换种子、换轮数
// 截图在 .cache/harness-several/，没过的叫 fail-….png。
import assert from 'node:assert/strict';
import { appendFile, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { picture } from '../test/support/image-fake.mjs';
import { samplePage } from './html-sample.mjs';
import { ALL, createRig, sleep, until } from './several-rig.mjs';
import { itemsIn } from './start-rig.mjs';

const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7) ?? '';
const PHONES = process.argv.includes('--mac') ? [false] : process.argv.includes('--ios') ? [true] : [false, true];
const BOARD = await readFile(new URL('../plugin/fixtures/sample.board.json', import.meta.url), 'utf8');
const long = (name, last = '') => `# ${name}\n\n${Array.from({ length: 120 }, (_, i) => `第 ${i} 段，${name}里说一点事情，凑够一行的长度，再长一点。\n`).join('\n')}${last}`;
const PHOTO = picture(900, 600);
const DESK = 'window.__codaArtifacts.desk';
const near = (a, b, by) => Math.abs(a - b) <= by;

/** 滚一下、放大一下：真的滚轮；手机上滚轮也管用，这里只考停在哪，不考手势。 */
const wheel = (p, deltaY, more = {}) => p.page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: p.phone ? 190 : 500, y: 380, deltaX: 0, deltaY, ...more });

/** 一种格式怎么看停在哪：`file`、`text`；`move(p)` 人看到别处；`at(p)` 现在停在哪（数），`by` 差多少算一样；`ready(p)` 画面稳了；`edit(rig)` 助手改一处，好有旧版本。 */
const KINDS = {
  文档: {
    file: '甲.md', text: long('甲'), by: 3,
    async move(p) {
      if (!p.phone) await p.mode('编辑');
      await wheel(p, 1500);
    },
    at: (p) => p.ev(`(() => {
      const sheet = [...document.querySelectorAll('.md-old .cm-scroller, .md-old .md-preview, .md-old .md-body, .md-page > .md-source .cm-scroller, .md-page > .md-preview')].find((one) => one.getClientRects().length > 0 && one.scrollHeight > one.clientHeight + 50);
      const line = [...(sheet ?? document).querySelectorAll('.cm-line, p')].find((one) => one.getClientRects().length > 0 && /^第 \\d+ 段/.test(one.textContent) && one.getBoundingClientRect().top > 100);
      return line && [Number(/\\d+/.exec(line.textContent)[0]), line.getBoundingClientRect().top];
    })()`),
    ready: async () => {},
    how: (p) => p.ev(`document.querySelector('.md-page > .md-source').hidden ? '预览' : '编辑'`),
    edit: (rig) => rig.agent('甲.md', '第 3 段，', '第 3 段（改过），'),
    old: (p) => p.ev(`Boolean(document.querySelector('.md-old:not([data-unread])'))`),
  },
  白板: {
    file: '乙.board.json', text: BOARD, by: 2,
    async move(p) {
      for (let i = 0; i < 4; i += 1) await wheel(p, -120, { modifiers: 4 });
      await wheel(p, 160);
    },
    at: (p) => p.ev(`(() => { const r = document.querySelector('#root [data-wb-id="e4"]')?.getBoundingClientRect(); return r && [r.width, r.x, r.y]; })()`),
    ready: async () => {},
    edit: async (rig) => {
      await rig.artifact('read', { file: '乙.board.json', ids: ['e8'] });
      const put = (hash) => rig.artifact('write', { file: '乙.board.json', writes: [{ op: 'update', path: 'elements/e8', patch: { text: '助手改的' }, ifMatch: hash }] });
      const { conflicts } = await put('0'.repeat(64));
      assert.ok((await put(conflicts[0].hash)).written);
    },
    old: (p) => p.ev(`!document.querySelector('#root [data-wb-id="e8"]')?.textContent.includes('助手改的')`),
  },
  网页: {
    file: '丙.html', text: samplePage(), by: 4,
    // 换回来头几秒编辑器还在替人摆回原处，只有人动了手才停：先真的滚一下，再滚到准的地方。滚的那一下可能正赶上路上的一次摆，所以看它站住了没有。
    async move(p) {
      await wheel(p, 60);
      await until('滚过去了', async () => {
        const to = await p.inside('scrollTo({ top: 420, behavior: "instant" }), scrollY'); // 窗口高的滚不到 420，到底为止
        await sleep(250);
        return to > 0 && near(await p.inside('scrollY'), to, 2);
      });
    },
    at: async (p) => [await p.inside('scrollY')],
    ready: (p) => until('网页在跑', async () => (await p.ev('window.__codaArtifacts.desk?.page?.state?.()'))?.how === 'running', 25_000),
    edit: (rig) => rig.agent('丙.html', '离城一个小时', '离城半个小时'),
    old: async (p) => (await p.inside('document.body.innerText')).includes('离城一个小时'),
  },
  图片: {
    file: '丁.png', text: PHOTO, by: 1.5,
    async move(p) {
      for (let i = 0; i < 4; i += 1) await wheel(p, -120, { modifiers: 4 });
      await wheel(p, 160);
    },
    // 图有多宽、内容那一块正中离图的左上角多远：边上那一块开了、关了，正中对着的还是那一点。
    at: (p) => p.ev(`(() => { const r = document.querySelector('.im-paper')?.getBoundingClientRect(), c = document.querySelector('.im-stage')?.parentElement.getBoundingClientRect(); return r && r.width > 0 && [r.width, c.x + c.width / 2 - r.x, c.y + c.height / 2 - r.y]; })()`),
    ready: (p) => until('图画好了', () => p.ev(`Boolean(${DESK}?.stage?.settled()) || document.documentElement.hasAttribute('data-ca-away')`), 25_000), // 藏着的那一页本来就不画
    edit: async (rig) => assert.ok((await rig.artifact('write', { file: '丁.png', writes: [{ op: 'set', path: 'layers/title', data: { kind: 'text', name: '标题', at: [450, 500], text: { t: '助手加的', size: 60, weight: 700, color: '#fff6e6', align: 'center', line: 1.2 } } }] })).written),
    old: (p) => p.ev(`!${DESK}.docs().has('layers/title')`),
  },
};
const same = (kind, a, b) => Array.isArray(a) && Array.isArray(b) && a.every((one, i) => near(one, b[i], KINDS[kind].by));
const still = async (p, kind) => {
  await until('停稳', async () => {
    const [one, two] = [await KINDS[kind].at(p), (await sleep(200), await KINDS[kind].at(p))];
    return one && JSON.stringify(one) === JSON.stringify(two);
  });
  return KINDS[kind].at(p);
};
const stands = (p, kind, was, what) => until(what, async () => same(kind, await KINDS[kind].at(p), was), 8000).catch(async () => assert.fail(`${what}：原来 ${JSON.stringify(was)}，现在 ${JSON.stringify(await KINDS[kind].at(p))}`));
/** 页面里换到首页，再点一份。 */
const browse = async (p) => {
  await p.click('.ca-chrome .cc-tl [data-opens="name"]');
  await p.click('.ca-chrome [data-layer="name"] [data-id="browse"]');
  await until('到首页', p.home);
};
const pickAtHome = async (p, name) => {
  await p.click('#ca-entry button, #ca-entry [role="button"], #ca-entry a', name);
  await until(`打开 ${name}`, async () => (await p.path())?.endsWith(name) && p.done());
};
/** 看最早那一版。 */
const lookBack = async (p) => {
  await p.click('.ca-chrome .cc-tl [data-opens="name"]');
  const rows = '.ca-chrome [data-layer="name"] .cc-versions button';
  await until('有两版', async () => (await p.each(rows)).length >= 2);
  const ids = await p.each(rows, '(node) => node.dataset.id');
  await p.click(`${rows}[data-id="${ids.at(-1)}"]`);
};

const steps = [];
const step = (name, run) => steps.push([name, run]);

for (const kind of Object.keys(KINDS)) {
  const one = KINDS[kind];
  step(`位置：${kind}看到一处，被丢掉重来、在本页换走再回来，都停在原处，看法也在`, async (rig, phone) => {
    await rig.put(one.file, one.text);
    await rig.put('别的.md', long('别的'));
    const a = await rig.open(one.file, { phone });
    await one.ready(a);
    const first = await still(a, kind);
    await one.move(a);
    const was = await still(a, kind);
    assert.ok(!same(kind, first, was), '挪开了');
    await sleep(1200); // 停手 300 毫秒报，路上再走一会儿
    const how = await one.how?.(a);
    let b = await rig.again(a);
    await one.ready(b);
    await stands(b, kind, was, '重来停在原处');
    assert.equal(await one.how?.(b), how);
    if (kind === '文档' && !phone) {
      // 再丢两回也不漂：上面有大字的标题。
      for (let n = 0; n < 2; n += 1) {
        b = await rig.again(b);
        await stands(b, kind, was, `又重来 ${n + 1} 回`);
        await sleep(1200);
      }
    }
    // 滚完当场就走，不等它停手
    await one.move(b);
    const next = await one.at(b);
    b.go('别的.md');
    await until('换到别的', async () => (await b.path()) === '别的.md' && b.done());
    b.go(one.file);
    await until('换回来', async () => (await b.path()) === one.file && b.done());
    await one.ready(b);
    if (['网页', '图片'].includes(kind)) await stands(b, kind, next, '换回来停在原处');
    else {
      const now = await still(b, kind);
      assert.ok(!same(kind, now, first), '换回来不在开头');
    }
    assert.equal(await one.how?.(b), how);
    assert.deepEqual(await b.errors(), []);
  });
  step(`旧版本：${kind}看着旧的一版，重来还是那一版、那个位置；回到现在以后重来就是现在的`, async (rig, phone) => {
    await rig.put(one.file, one.text);
    const a = await rig.open(one.file, { phone });
    await one.ready(a);
    await one.edit(rig);
    await until('页面跟上', async () => !await one.old(a));
    await lookBack(a);
    await until('看着旧的', () => one.old(a));
    await one.ready(a);
    await one.move(a).catch(() => wheel(a, 900));
    const was = await still(a, kind);
    await sleep(1200);
    const b = await rig.again(a);
    await one.ready(b);
    await until('重来还是那一版', () => one.old(b));
    await stands(b, kind, was, '旧的一版里停在原处');
    await b.shot(`旧版本-${kind}-${phone ? 'ios' : 'mac'}`);
    await b.click('.ca-chrome .cc-bar button', '看现在的');
    await until('回到现在', async () => !await one.old(b));
    await sleep(1200);
    const c = await rig.again(b);
    await one.ready(c);
    await sleep(600);
    assert.ok(!await one.old(c), '还是现在的');
    assert.deepEqual(await c.errors(), []);
    if (kind !== '网页') return;
    // 重来以后旧的一版一出来就点「看现在的」，不等它摆稳：之后照样记着停在哪。
    await lookBack(c);
    await until('又看着旧的', () => one.old(c));
    await one.ready(c);
    await one.move(c);
    await still(c, kind);
    await sleep(1200);
    const d = await rig.again(c, { wait: false });
    await until('旧的一版出来了', () => d.has('.ca-chrome .cc-bar button', '看现在的'), 25_000);
    await d.click('.ca-chrome .cc-bar button', '看现在的');
    await until('回到现在', async () => !await one.old(d));
    await one.ready(d);
    await d.inside('void scrollTo({ top: 300, behavior: "instant" })');
    const there = await still(d, kind);
    await sleep(1200);
    const e = await rig.again(d);
    await one.ready(e);
    await sleep(600);
    assert.ok(!await one.old(e), '没摆稳就回到现在，重来也是现在的');
    await stands(e, kind, there, '重来停在后来那里');
    assert.deepEqual([...await d.errors(), ...await e.errors()], []);
  });
}

// ---- 开着的几份 ----

const NAME = '.ca-chrome .cc-tl [data-opens="name"]';
const LAYER = '.ca-chrome [data-layer="name"]';
const files = (rig) => Promise.all(Object.values(KINDS).map((one) => rig.put(one.file, one.text)));
const at = async (p, name) => {
  await until(`到 ${name}`, async () => (await p.path()) === name && p.done());
  for (const one of Object.values(KINDS)) if (one.file === name) await one.ready(p);
};
/** 名单那一层开着、关着。 */
const layer = async (p, open = true) => {
  if ((await p.each(LAYER)).length > 0 !== open) await p.click(NAME);
  await until(open ? '名字那一层开了' : '名字那一层收了', async () => (await p.each(LAYER)).length > 0 === open);
};
const listed = async (p) => {
  await layer(p);
  await sleep(150);
  return p.each(`${LAYER} [data-id="opened"]`, '(node) => node.dataset.path + (node.getAttribute("aria-current") ? " ←" : "") + (node.querySelector(".cc-dot") ? " ●" : "")');
};
const turn = async (p, name) => {
  await layer(p);
  await p.click(`${LAYER} [data-id="opened"][data-path="${name}"]`);
  await at(p, name);
};
const takeOff = async (p, name) => {
  await layer(p);
  await p.click(`${LAYER} [data-id="off"][data-path="${name}"]`);
};
const nameDot = async (p) => (await p.each('.ca-chrome .cc-name .cc-dot')).length > 0;
const lit = (p) => p.has('.ca-point-say', '看这里');
/** 圈要画满一会儿才算看过：等模块听到这一页说看过了，再换走。 */
const heard = (rig, p, name) => until('模块听到看过了', () => rig.heard(p, name));
/** 从「全部文件」里换过去。要考重来的用它，不用 go：宿主就地换过参数的，重来认不出自己，开的是带来的那份。 */
const into = async (p, name) => {
  await browse(p);
  await p.click(`#ca-entry button[data-path="${name}"]`);
  await at(p, name);
};
const homeRows = (p) => p.each('.ca-files-opens button[data-opened]', '(node) => node.dataset.path + (node.querySelector(".ca-files-dot") ? " ●" : "")');
/** 事件流接着。 */
const live = (p) => [...p.streams.values()].some((route) => route.endsWith('/events'));
step('位置：断着网滚走，断久了再连上，马上被丢掉，回来停在后来那里', async (rig, phone) => {
  await files(rig);
  const { move, file } = KINDS.文档;
  const a = await rig.open(file, { phone });
  await at(a, file);
  await sleep(900);
  a.cut(true);
  await move(a);
  const was = await still(a, '文档');
  await sleep(4600); // 补报的间隔越试越长：0.25、0.5、1、2 秒都试过了，下一次在 5 秒以后
  a.cut(false);
  await until('又连上了', () => live(a), 12_000);
  await sleep(300);
  const b = await rig.again(a);
  await at(b, file);
  await stands(b, '文档', was, '回来停在后来那里');
});

/** 各种格式里指哪一处：在人停着的地方看不见的。 */
const SPOT = { 文档: '第 90 段', 白板: 'e8', 网页: '离城一个小时', 图片: 'title' };

step('名单：窗口矮、那一层要滚，滚下去以后来了个小点，不跳回顶上', async (rig, phone) => {
  await files(rig);
  const a = await rig.open('乙.board.json', { phone });
  await at(a, '乙.board.json');
  for (const name of ['丙.html', '甲.md']) {
    a.go(name);
    await at(a, name);
  }
  await sleep(600);
  await a.page.call('Emulation.setDeviceMetricsOverride', { width: phone ? 390 : 1000, height: phone ? 300 : 200, deviceScaleFactor: 0, mobile: phone });
  await layer(a);
  await sleep(600);
  const scrolled = () => a.ev(`document.querySelector('${LAYER}').scrollTop`);
  await a.ev(`document.querySelector('${LAYER} [data-id="browse"]').scrollIntoView({ block: 'nearest' })`);
  const was = await scrolled();
  assert.ok(was > 40, `这一步没摆成：只滚了 ${was}`);
  await rig.artifact('point', { file: '乙.board.json', at: SPOT.白板, say: '看这里' });
  await until('那一行亮了点', async () => (await a.each(`${LAYER} [data-path="乙.board.json"] .cc-dot`)).length > 0);
  assert.equal(await scrolled(), was);
  await a.click(`${LAYER} [data-id="browse"]`);
  await until('到首页', a.home);
});

for (const kind of Object.keys(KINDS)) {
  const one = KINDS[kind];
  const all = Object.values(KINDS), from = all.indexOf(one);
  const others = [1, 2].map((n) => all[(from + n) % all.length].file); // 轮着来：每种都当过别的那一份
  step(`名单：${kind}和另外两份开着，来回换停在原处；助手指着没在眼前的亮小点，点过去看得到；去掉`, async (rig, phone) => {
    await files(rig);
    if (kind === '图片') await one.edit(rig); // 指的是一层：先有这一层
    const tag = `${kind}-${phone ? 'ios' : 'mac'}`;
    const a = await rig.open(one.file, { phone });
    await at(a, one.file);
    await layer(a);
    assert.deepEqual(await listed(a), [], '只开着一份不列');
    await layer(a, false);
    await one.move(a);
    const was = await still(a, kind);
    for (const name of others) {
      a.go(name);
      await at(a, name);
    }
    assert.deepEqual(await listed(a), [one.file, others[0], `${others[1]} ←`]);
    await a.shot(`名单-${tag}`);
    assert.ok((await a.each(`${LAYER} .cc-opened button`, '(node) => { const r = node.getBoundingClientRect(); return [r.width, r.height]; }')).every(([w, h]) => w >= (phone ? 44 : 24) && h >= (phone ? 44 : 24)), '每颗都够大');
    await turn(a, one.file);
    if (['网页', '图片'].includes(kind)) await stands(a, kind, was, '换回来停在原处');
    else assert.ok(near((await still(a, kind))[0], was[0], kind === '文档' ? 1 : one.by), `换回来还在那儿：${JSON.stringify([was, await one.at(a)])}`);
    assert.equal((await a.each(LAYER)).length, 0, '点过就收起');
    // 指着没在眼前的
    await turn(a, others[0]);
    await sleep(800);
    const answer = await rig.artifact('point', { file: one.file, at: SPOT[kind], say: '看这里' });
    assert.deepEqual([answer.shown, answer.message], [false, '人开过它，这会儿没在眼前，已经给它亮了个点：点过去就到你指的那一处。']);
    await until('名字旁亮点', () => nameDot(a));
    assert.deepEqual(await listed(a), [`${one.file} ●`, `${others[0]} ←`, others[1]]);
    await a.shot(`小点-${tag}`);
    await turn(a, one.file);
    await until('亮着、看得见', () => lit(a), 15_000);
    if (kind === '图片') assert.ok(!same(kind, await still(a, kind), was), '到指着的那一处，不回上次停的地方');
    await a.shot(`点过去-${tag}`);
    await heard(rig, a, one.file);
    assert.deepEqual(await listed(a), [`${one.file} ←`, ...others]);
    await turn(a, others[1]);
    await sleep(600);
    assert.ok(!await nameDot(a), '看过的不再亮');
    // 去掉：别的一份；眼前这份换到后一份、前一份；重来还是这几份
    await takeOff(a, others[0]);
    await until('少了一份', async () => (await listed(a)).length === 2);
    assert.deepEqual(await listed(a), [one.file, `${others[1]} ←`]);
    a.go(others[0]);
    await at(a, others[0]);
    await turn(a, others[1]);
    await takeOff(a, others[1]);
    await at(a, others[0]);
    assert.deepEqual(await listed(a), [one.file, `${others[0]} ←`], '换到后一份');
    await sleep(500);
    const b = await rig.again(a);
    await at(b, others[0]);
    assert.deepEqual(await listed(b), [one.file, `${others[0]} ←`], '重来还是这几份');
    await takeOff(b, others[0]);
    await at(b, one.file);
    assert.deepEqual(await listed(b), [], '后面没有就前一份；只剩一份不列');
    assert.deepEqual(await b.errors(), []);
  });
}

step('首页：第一段是开着的几份，带个数；搜索也过滤，不和下面重复列；小点、去掉；都去掉就停在首页', async (rig, phone) => {
  await files(rig);
  for (const n of [1, 2, 3, 4]) await rig.put(`闲${n}.md`, long(`闲${n}`));
  const a = await rig.open('甲.md', { phone });
  await at(a, '甲.md');
  await into(a, '乙.board.json');
  await layer(a);
  assert.ok(!(await a.each(`${LAYER} [data-id="open"]`, '(node) => node.title')).some((path) => ['甲.md', '乙.board.json'].includes(path)), '「最近改过的」不重复列');
  await layer(a, false);
  await browse(a);
  await until('两份', async () => (await homeRows(a)).length === 2);
  assert.deepEqual(await a.each('.ca-files-opens h2'), ['开着的几份2']);
  assert.deepEqual(await homeRows(a), ['甲.md', '乙.board.json']);
  await until('列出来了', () => a.has('#ca-entry button[data-path]', '闲4'));
  await a.shot(`首页-${phone ? 'ios' : 'mac'}`);
  assert.ok((await a.each('.ca-files-open button', '(node) => node.getBoundingClientRect().height')).every((h) => h >= (phone ? 44 : 24)));
  await a.click('.ca-files-search input, #ca-entry input');
  await a.page.insert('甲');
  await until('只剩一份', async () => (await homeRows(a)).length === 1);
  assert.equal((await a.each('#ca-entry button[data-path]', '(node) => node.dataset.path')).filter((path) => path === '甲.md').length, 1, '不列两遍');
  await a.shot(`首页-搜索-${phone ? 'ios' : 'mac'}`);
  for (let n = 0; n < 3; n += 1) await a.page.key('Backspace');
  await until('又是两份', async () => (await homeRows(a)).length === 2);
  assert.match((await rig.artifact('point', { file: '甲.md', at: '第 90 段', say: '看这里' })).message, /亮了个点/);
  await until('首页也亮', async () => (await homeRows(a)).includes('甲.md ●'), 8000);
  await a.shot(`首页-小点-${phone ? 'ios' : 'mac'}`);
  await a.click('.ca-files-opens button[data-opened][data-path="甲.md"]');
  await at(a, '甲.md');
  await until('亮着、看得见', () => lit(a), 15_000);
  await heard(rig, a, '甲.md');
  await browse(a);
  await until('点灭了', async () => !(await homeRows(a)).some((row) => row.includes('●')));
  for (const left of [1, 0]) {
    await a.click('.ca-files-opens button[data-off]');
    await until(`剩 ${left} 份`, async () => (await homeRows(a)).length === left);
  }
  await sleep(500);
  const b = await rig.again(a);
  assert.deepEqual([await b.home(), await homeRows(b)], [true, []], '重来还停在首页');
  assert.deepEqual(await b.errors(), []);
});

step('同名：会话换了工作目录，点名单里的一份不会开成新目录里的同名文件；留在名单里，换回去又打得开', async (rig, phone) => {
  await rig.put('甲.md', '# 甲\n\n原目录的甲。\n');
  await rig.put('乙.md', '# 乙\n\n原目录的乙。\n');
  const a = await rig.open('甲.md', { phone });
  await at(a, '甲.md');
  a.go('乙.md');
  await at(a, '乙.md');
  await rig.moveTo('新目录', { '甲.md': '# 甲\n\n新目录的甲。\n' });
  await layer(a);
  await a.click(`${LAYER} [data-id="opened"][data-path="甲.md"]`);
  const said = '它在会话原来的目录里，现在打不开';
  await until('说清楚', () => a.has('#ca-leave', said));
  await a.shot(`同名-${phone ? 'ios' : 'mac'}`);
  await a.click('#ca-leave [data-action="stay"]');
  assert.equal(await a.path(), '乙.md');
  assert.deepEqual(await listed(a), ['甲.md', '乙.md ←'], '留在名单里');
  await layer(a, false);
  // 首页也一样；新目录里同名的那一份照样列着、打得开
  await browse(a);
  await a.click('.ca-files-opens button[data-opened][data-path="甲.md"]');
  await until('首页上也说', () => a.has('#ca-entry .ca-files-fault', said));
  assert.deepEqual(await homeRows(a), ['甲.md', '乙.md']);
  await a.click('.ca-files-body button[data-path="甲.md"]');
  await at(a, '甲.md');
  await a.mode('编辑');
  assert.match(await a.text(), /新目录的甲/);
  // 眼前是新目录里的「甲」，点原来目录里的「甲」：同一个名字，不当成就是眼前这份
  await layer(a);
  assert.deepEqual(await listed(a), ['甲.md', '乙.md', '甲.md ←']);
  await a.click(`${LAYER} [data-id="opened"][data-path="甲.md"]:not([aria-current])`);
  await until('还是打不开', () => a.has('#ca-leave', said));
  await a.click('#ca-leave [data-action="stay"]');
  await rig.moveTo();
  await layer(a);
  await a.click(`${LAYER} [data-id="opened"][data-path="甲.md"]:not([aria-current])`);
  await until('换回原来的目录就打得开', async () => (await a.text()).includes('原目录的甲'));
  assert.deepEqual([await rig.disk('甲.md'), (await a.errors()).filter((one) => !one.includes('status of 409'))], ['# 甲\n\n原目录的甲。\n', []]);
});

step('换走：交给助手的时候换到另一份，换回来写着正在交；没交成的在眼前这一页上说，带上是哪一份的，左上「再试一次」也是', async (rig, phone) => {
  await files(rig);
  const a = await rig.open('乙.board.json', { phone });
  await at(a, '乙.board.json');
  a.go('甲.md');
  await at(a, '甲.md');
  await a.mode('编辑');
  let gate = Promise.withResolvers();
  rig.rig.tell = () => gate.promise;
  await a.remark('第 2 段', '这里说清楚一点');
  await a.click('.cds-talk-message button', '发给助手');
  await until('在交了', () => rig.told.length === 1);
  await turn(a, '乙.board.json');
  await turn(a, '甲.md');
  const line = '正在交给它…';
  await a.click('button[data-mark]');
  await until('换回来写着正在交', () => a.has('.cds-talk-message', line));
  await a.shot(`换走-正在交-${phone ? 'ios' : 'mac'}`);
  assert.ok(!await a.has('.cds-talk-message', '还没发给助手'));
  await turn(a, '乙.board.json');
  gate.resolve({ told: false });
  await until('在白板上说', () => a.has('#ca-notice .ca-notice-text', '「甲」里有话没交出去'));
  assert.equal(await a.path(), '乙.board.json');
  await a.shot(`换走-没交成-${phone ? 'ios' : 'mac'}`);
  // 左上的「再试一次」也一样：按了就换走，回来的下场在白板上说
  await turn(a, '甲.md');
  await until('左上写着没送到', () => a.has('.ca-chrome .cc-problem .cc-text', '没送到 1 条'));
  gate = Promise.withResolvers();
  await a.click('.ca-chrome .cc-problem .cc-b:not(.cc-what)');
  await until('又在交了', () => rig.told.length === 2);
  await turn(a, '乙.board.json');
  assert.ok(!await a.has('#ca-notice .ca-notice-text', '「甲」里有 1 条没交出去'), '还没有下场');
  gate.resolve({ told: false });
  await until('在白板上说', () => a.has('#ca-notice .ca-notice-text', '「甲」里有 1 条没交出去：这个会话归档了，换一个'));
  await a.shot(`换走-再试没交成-${phone ? 'ios' : 'mac'}`);
  assert.deepEqual((await a.errors()).filter((one) => !one.includes('status of 503')), []);
});

// ---- 图片手上的东西 ----

const [PICTURE, STORE] = ['丁.png', `${DESK}.remarks.comments.store.getState()`];
/** 画布上的一点此刻在页面的哪儿。 */
const onPage = (p, [x, y]) => p.ev(`(() => { const box = document.querySelector('.im-stage').getBoundingClientRect(), at = ${DESK}.camera.toScreen([${x}, ${y}]); return [box.x + at[0], box.y + at[1]]; })()`);
/** 标题里有笔画的一处。 */
const onTitle = async (p) => onPage(p, await p.ev(`(() => { const layer = ${DESK}.layer('title'), { n, block: { w, h, at, data } } = ${DESK}.pieces.held(layer); let best = null, far = Infinity; for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (data[(y * w + x) * 4 + 3] > 200) { const d = Math.hypot(x - w / 2, y - h / 2); if (d < far) [best, far] = [[x, y], d]; } return [layer.at[0] + (at[0] + best[0]) * n, layer.at[1] + (at[1] + best[1]) * n]; })()`));
const mouse = (p, type, [x, y], more = {}) => p.page.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...more });
/** 按下、挪过去；`up` 是假的就按着不放。 */
const pull = async (p, from, to, up = true) => {
  await mouse(p, 'mouseMoved', from, { button: 'none' });
  await mouse(p, 'mousePressed', from);
  for (let i = 1; i <= 6; i += 1) await mouse(p, 'mouseMoved', from.map((v, n) => v + ((to[n] - v) * i) / 6), { buttons: 1 });
  if (up) await mouse(p, 'mouseReleased', to);
};
/** 底边的一颗；手机上在 ＋ 里，「请助手做」在左下。 */
const bar = async (p, id) => {
  if (!p.phone) return p.click(`.ca-chrome .cc-bar [data-id="${id}"]`);
  if (id === 'ask') return p.click('.ca-chrome .cc-ask [data-id="ask"]');
  if (!(await p.each('.ca-chrome [data-layer="add"]')).length) await p.click('.ca-chrome .cc-plus button');
  await p.click(`.ca-chrome [data-layer="add"] [data-id="${id}"]`);
};
const titled = async (rig, phone) => {
  await files(rig);
  await KINDS.图片.edit(rig);
  const a = await rig.open(PICTURE, { phone });
  await at(a, PICTURE);
  await until('标题在手上', () => a.ev(`Boolean(${DESK}.pieces.held(${DESK}.layer('title')))`));
  return a;
};
const title = async (rig) => { const { id } = await rig.plugin.buffer.open({ session: rig.SESSION, path: PICTURE }); return (await rig.plugin.buffer.snapshot(id)).documents.find(({ path }) => path === 'layers/title').data.text; };
const awayAndBack = async (p) => {
  p.go('甲.md');
  await at(p, '甲.md');
  await turn(p, PICTURE);
};
const CARD = '.ask[data-size=full]';

step('手上：图片里正打着的字、正拨着的，换走再回来都在，各是一步', async (rig, phone) => {
  const a = await titled(rig, phone);
  const spot = await onTitle(a);
  for (let n = 0; n < 2; n += 1) await a.page.click(...spot);
  await until('输入框开了', () => a.ev(`document.querySelector('.im-edit:not([data-done])') !== null`));
  await a.page.insert('〔打着〕');
  await awayAndBack(a);
  assert.equal((await title(rig)).t.split('〔打着〕').length, 2, (await title(rig)).t);
  const steps = () => a.ev(`${DESK}.layers.steps().undo?.say ?? null`);
  const typed = await steps();
  await a.page.click(...await onTitle(a));
  await until('选中了', () => a.has('.ca-chrome .cc-pop:not([hidden]) button', ''));
  if (phone || !(await a.each('[data-tune-panel]')).length) await a.click('.ca-chrome .cc-pop [data-id="props"]');
  const [x, y, w, from] = await until('有「大小」', async () => (await a.each('[data-tune-panel] .cds-tune-slider', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(), one = node.querySelector(".cds-tune-slider-thumb").getBoundingClientRect(); return [x, y + height / 2, width, one.x + one.width / 2]; }'))[0]);
  await sleep(400);
  const was = (await title(rig)).size;
  await pull(a, [from, y], [x + w * 0.4, y], false);
  const held = await until('跟着变', async () => { const size = await a.ev(`${DESK}.docs().get('layers/title').text.size`); return size !== was && size; });
  a.go('甲.md'); // 手还按着
  await at(a, '甲.md');
  await mouse(a, 'mouseReleased', [x + w * 0.4, y]);
  await turn(a, PICTURE);
  assert.equal((await title(rig)).size, held);
  assert.deepEqual([typed, await steps()].map(Boolean), [true, true]);
  await a.ev(`(${DESK}.undo(), null)`);
  await until('退一步只退大小', async () => (await title(rig)).size === was && (await title(rig)).t.includes('〔打着〕'));
  assert.deepEqual(await a.errors(), []);
});

step('手上：图片里撤销还在路上就按重做、重做还在路上就按撤销，一下都不丢', async (rig, phone) => {
  if (phone) return; // 手机上没有这两个键，点的是同一处
  const a = await titled(rig, phone);
  const has = async () => (await words(rig)).includes('添的字');
  await a.ev(`(void ${DESK}.act({ do: 'add', layer: 'added', data: { kind: 'text', name: '字', at: [200, 200], text: { t: '添的字', size: 40, weight: 700, color: '#fff6e6', align: 'left', line: 1.2 } } }), null)`);
  await until('加上了', has);
  await until('记下能撤了', () => a.ev(`${DESK}.layers.steps().undo !== null`));
  for (const [first, second, left] of [['undo', 'redo', true], ['undo', null, false], ['redo', 'undo', false]]) {
    const gate = Promise.withResolvers();
    a.hold = { part: /\/act$/, gate: gate.promise };
    await a[first]();
    if (second) await a[second]();
    await sleep(300);
    a.hold = null;
    gate.resolve();
    await sleep(700);
    assert.equal(await has(), left, `${first}${second ? `，马上 ${second}` : ''}`);
  }
  assert.deepEqual(await a.errors(), []);
});

step('手上：图片里圈了一块、话写到一半，「请助手做」写到一半，换走再回来都在', async (rig, phone) => {
  const a = await titled(rig, phone);
  await bar(a, 'area');
  await until('拿着圈', () => a.ev(`${DESK}.hand.get().tool === 'area'`));
  await sleep(300);
  await pull(a, await onPage(a, [300, 120]), await onPage(a, [560, 300]));
  await a.click(`.ca-chrome ${phone ? '.cc-beside' : '.cc-pop'} button`, '说一句');
  const field = `(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return node?.tagName === 'TEXTAREA' ? node.value : null; })()`;
  await until('光标在里面', async () => (await a.ev(field)) === '');
  await a.page.insert('这一块太');
  await until('写进去了', async () => (await a.ev(field)) === '这一块太');
  const where = await a.ev(`${STORE}.draft`);
  await awayAndBack(a);
  assert.deepEqual(await a.ev(`${STORE}.drafts.map((one) => [one.anchor, one.text])`), [[where, '这一块太']]);
  await until('没写完的那条在图上有标记', async () => (await a.each('[data-comment-parked]')).length === 1);
  await a.shot(`手上-没写完的-${phone ? 'ios' : 'mac'}`);
  await a.click('[data-comment-parked]');
  await until('点开还是那几个字', async () => (await a.each('.ask textarea, [data-comment-card] textarea', '(node) => node.value')).includes('这一块太'));
  await a.ev(`(${STORE}.setDraft(null), ${DESK}.hold({}), null)`);
  await bar(a, 'ask');
  await a.click(`${CARD} [data-word="light.lift"]`);
  const words = await until('写进去了', async () => (await a.each(`${CARD} textarea`, '(node) => node.value'))[0]);
  await awayAndBack(a);
  await bar(a, 'ask');
  await until('话还在', async () => (await a.each(`${CARD} textarea`, '(node) => node.value'))[0] === words);
  assert.deepEqual(await a.errors(), []);
});

for (const heard of [false, true]) step(`换走：图片「请助手做」正在交就换到另一份，${heard ? '交成了：不多说，回来小条照实写，卡片里不留那句' : '没交成：在眼前那一份上说一次，写明是哪份；回来那条批注在，点左上「再试一次」就换走也一样，再交就到'}`, async (rig, phone) => {
  const a = await titled(rig, phone);
  a.go('乙.board.json');
  await at(a, '乙.board.json');
  await turn(a, PICTURE);
  const gate = Promise.withResolvers();
  rig.rig.tell = () => gate.promise;
  // 说的是标题那一层：回来以后那条批注在图上有标记。
  await a.page.click(...await onTitle(a));
  await until('选中了', () => a.ev(`${DESK}.hand.get().picked?.id === 'title'`));
  await bar(a, 'ask');
  await until('说的是标题', async () => (await a.ev(`${DESK}.ask.store.getState().full?.kind`)) === 'text');
  await a.click(`${CARD} textarea`);
  await a.page.insert('这行字再大一点');
  await a.click(`${CARD} [data-cds-part=send]`);
  await until('在交了', () => rig.told.length === 1);
  await a.ev(`(() => { window.__heard = []; new MutationObserver(() => { const text = document.querySelector('#ca-notice:not([hidden]) .ca-notice-text')?.textContent ?? ''; if (text !== window.__last && text) window.__heard.push(text); window.__last = text; }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); })()`);
  await turn(a, '乙.board.json');
  gate.resolve({ told: heard });
  const heardOf = () => a.ev('window.__heard');
  if (!heard) {
    await until('在白板上说', async () => (await heardOf()).length > 0);
    await a.shot(`换走-图片没交成-${phone ? 'ios' : 'mac'}`);
  }
  await sleep(700);
  rig.rig.tell = () => ({ told: true });
  await turn(a, PICTURE);
  await sleep(500);
  const all = await heardOf();
  assert.equal(all.length, heard ? 0 : 1, JSON.stringify(all));
  if (!heard) assert.match(all[0], /^「丁」里有话没交出去/);
  assert.deepEqual(await a.ev(`[${STORE}.drafts.length, ${STORE}.threads.length]`), [0, 1], '那句话只有一份，在批注里');
  const strip = () => a.has('.ask-strip', '交给它了');
  if (!heard) {
    assert.ok(!await strip());
    await a.click('[data-comment-pin]');
    await until('气泡照实写', () => a.has('[data-comment-status]', '再试一次'));
    await a.shot(`换走-图片回来-${phone ? 'ios' : 'mac'}`);
    await a.ev(`(${STORE}.setActive(null), null)`);
    // 左上的「再试一次」也一样：按了就换走，回来的下场在白板上说，那条还是那一条
    await until('左上写着没送到', () => a.has('.ca-chrome .cc-problem .cc-text', '没送到 1 条'));
    const again = Promise.withResolvers();
    rig.rig.tell = () => again.promise;
    await a.click('.ca-chrome .cc-problem .cc-b:not(.cc-what)');
    await until('又在交了', () => rig.told.length === 2);
    await turn(a, '乙.board.json');
    assert.ok(!await a.has('#ca-notice .ca-notice-text', '「丁」里有 1 条没交出去'), '还没有下场');
    again.resolve({ told: false });
    await until('在白板上说', () => a.has('#ca-notice .ca-notice-text', '「丁」里有 1 条没交出去：这个会话归档了，换一个'));
    await a.shot(`换走-图片再试没交成-${phone ? 'ios' : 'mac'}`);
    rig.rig.tell = () => ({ told: true });
    await turn(a, PICTURE);
    await until('左上还写着没送到', () => a.has('.ca-chrome .cc-problem .cc-text', '没送到 1 条'));
    assert.equal(new Set(rig.told.map(([, words]) => itemsIn(words)[0])).size, 1, '两次说的是同一条');
    assert.deepEqual(await a.ev(`[${STORE}.drafts.length, ${STORE}.threads.length]`), [0, 1], '没有多出一条');
    await a.click('[data-comment-pin]');
    await until('气泡里也能再试', () => a.has('[data-comment-status]', '再试一次'));
    await a.click('[data-comment-status] button', '再试一次');
    await until('再交到了', () => rig.told.length === 3);
    await a.ev(`(${STORE}.setActive(null), null)`);
  }
  await until('小条照实写', strip);
  assert.deepEqual((await a.errors()).filter((one) => !one.includes('status of 503')), []);
});

step('位置：图片回来还没画好就又换走，停着的地方不丢；来回十几次一点不漂；整张放着的不算停在哪', async (rig, phone) => {
  await files(rig);
  const a = await rig.open(PICTURE, { phone });
  await at(a, PICTURE);
  const camera = () => a.ev(`(({ x, y, zoom, fitted }) => [x, y, zoom, fitted])(${DESK}.camera.get())`);
  await awayAndBack(a);
  assert.equal((await camera())[3], true, '没动过的，回来还是整张放着');
  await KINDS.图片.move(a);
  await still(a, '图片');
  const was = await camera();
  for (let n = 0; n < 8; n += 1) {
    a.go('甲.md');
    await at(a, '甲.md');
    a.go(PICTURE);
    await until('挂上了', () => a.ev(`Boolean(${DESK}?.camera)`)); // 图还没画好
    a.go('乙.board.json');
    await at(a, '乙.board.json');
    await turn(a, PICTURE);
  }
  await still(a, '图片');
  const now = await camera();
  assert.ok(was.every((one, n) => near(Number(one), Number(now[n]), 1e-4)), JSON.stringify([was, now]));
  // 回到整张放着：上次停的那一处不算数了
  await bar(a, 'fit').catch(() => a.ev(`(${DESK}.camera.fit(), null)`));
  await sleep(600);
  await awayAndBack(a);
  assert.equal((await camera())[3], true);
});

step('位置：图片的「图层」关掉了，换走再回来、重来都还关着；又开了就开着；没动过的照旧自己开', async (rig, phone) => {
  let a = await titled(rig, phone);
  const shown = (p) => p.ev(`document.querySelector('.im-row') !== null`);
  const home = !phone; // 手机上从不自己开
  await into(a, '甲.md'); // 要考重来，不用 go 换
  await turn(a, PICTURE);
  const back = async () => { await turn(a, '甲.md'); await turn(a, PICTURE); };
  assert.equal(await shown(a), home, '叠了几层的一打开就开着');
  await back();
  assert.equal(await shown(a), home, '没动过的照旧');
  if (phone) return;
  await bar(a, 'layers');
  await until('关上了', async () => !await shown(a));
  await back();
  await sleep(500);
  assert.equal(await shown(a), false, '换走再回来还关着');
  a.go(PICTURE); // 宿主那边换回这一份：重来听参数里的
  await sleep(800);
  a = await rig.again(a);
  await until('画好了', () => a.ev(`Boolean(${DESK}?.stage?.settled())`), 25_000);
  await sleep(500);
  assert.equal(await shown(a), false, '重来还关着');
  await bar(a, 'layers');
  await until('开了', () => shown(a));
  await back();
  assert.equal(await shown(a), true, '又开了就开着');
});

step('旧版本：图片那一版和现在的不一样大，还没读出来页面就又没了，再来还是那一版、那个位置；回到现在是整张放着', async (rig, phone) => {
  await rig.put(PICTURE, PHOTO);
  const a = await rig.open(PICTURE, { phone });
  await at(a, PICTURE);
  const old = async (p) => (await p.ev(`${DESK}.paper().w`)) === 900;
  await KINDS.图片.edit(rig); // 改过一次才有旧版可看
  await until('改的到了', async () => !await KINDS.图片.old(a));
  await rig.put(PICTURE, picture(500, 800)); // 外面换了一张
  await until('页面跟上', async () => !await old(a));
  await lookBack(a);
  await until('看着旧的', () => old(a));
  await KINDS.图片.move(a);
  const was = await still(a, '图片');
  await sleep(1200);
  const { args, device, opening } = a;
  await a.close();
  const b = await rig.open(null, { args, phone, device, opening, wait: false, hold: { part: /history/, gate: new Promise(() => {}) } }); // 旧的那一版一直读不到
  await until('现在的先画着', () => b.ev(`Boolean(${DESK}?.stage?.settled())`), 25_000);
  assert.equal(await old(b), false, '旧的那一版没读到');
  await b.ev(`(${DESK}.stage.resize(), window.dispatchEvent(new Event('resize')), null)`);
  await sleep(1200);
  const c = await rig.again(b);
  await until('还是那一版', () => old(c));
  await stands(c, '图片', was, '还是那个位置');
  assert.equal(typeof (await rig.spotOf(PICTURE))?.old, 'number', '记着的是旧版本');
  await c.click('.ca-chrome .cc-bar button', '看现在的');
  await until('现在的整张放着', async () => !await old(c) && c.ev(`${DESK}.camera.get().fitted`));
  // 等模块记下已经回到现在，再关。关页面时会当场补报一次停在哪；可上一次报要是还在路上，补的那次排在它后面，页面一没就发不出去，记着的还是旧版本。
  // 证实过：把上一次报扣住，不等就关每次都红，等了就绿。
  await until('记下了回到现在', async () => (await rig.spotOf(PICTURE))?.old === undefined);
  // 点了旧版本、还没读出来页面就没了：没看到过那一版，再来还是现在的
  const d = await rig.again(c);
  await until('画好了', () => d.ev(`Boolean(${DESK}?.stage?.settled())`), 25_000);
  d.hold = { part: /history\/\d/, gate: new Promise(() => {}) };
  await lookBack(d);
  await sleep(1200);
  d.hold = null;
  const e = await rig.again(d);
  await until('画好了', () => e.ev(`Boolean(${DESK}?.stage?.settled())`), 25_000);
  await sleep(600);
  assert.equal(await old(e), false, '没读出来的不算停在那一版');
});

step('文件：开着的照片，在白板的「文件」里挑得到，首页「开着的几份」里也有', async (rig, phone) => {
  await files(rig);
  const a = await rig.open(PICTURE, { phone });
  await at(a, PICTURE);
  a.go('乙.board.json');
  await at(a, '乙.board.json');
  if (phone) await a.click('.ca-chrome .cc-plus button');
  await a.click('.ca-chrome [data-opens="files"]');
  await until('列着照片', async () => (await a.each('.ca-chrome [data-layer="files"] .cc-recent[data-path]', '(node) => node.dataset.path')).includes(PICTURE));
  // 首页：「开着的几份」里有它，带扩展名，图标是图片自己的；下面图片那一段里也有，同一个名字
  await a.page.key('Escape');
  await sleep(300);
  await browse(a);
  await until('首页列着', async () => (await homeRows(a)).length === 2);
  assert.deepEqual(await homeRows(a), [PICTURE, '乙.board.json']);
  await until('下面的列出来了', () => a.has('#ca-entry button[data-path]:not([data-opened])', ''));
  assert.deepEqual(await a.each('[data-section="image"] .ca-files-name', '(node) => node.textContent'), [PICTURE]);
  const rows = await a.each('.ca-files-opens button[data-opened]', '(node) => [node.querySelector(".ca-files-name").textContent, node.querySelector("path").getAttribute("d")]');
  assert.equal(rows[0][0], PICTURE);
  assert.ok(rows[0][1] && rows[0][1] !== rows[1][1], '图标是图片的');
  await until('小图画好了', () => a.has('[data-section="image"] .ca-files-pic:not(.ca-files-wait) img', ''), 30_000);
  await a.shot(`首页-图片-${phone ? 'ios' : 'mac'}`);
});

step('左上：返回、长名字、小点、「没送到 1 条，1 条没听到回音」都在时，窄的也不盖别的，各颗都点得到', async (rig, phone) => {
  const LONG = '下半年各地门店改造的安排和预算（第三次修改稿）.md';
  await files(rig);
  await rig.put('甲.md', `# 甲\n\n[去看那份安排](<${LONG}>)\n`);
  await rig.put(LONG, long(LONG.slice(0, -3)));
  const a = await rig.open('乙.board.json', { phone });
  await at(a, '乙.board.json');
  a.go('甲.md');
  await at(a, '甲.md');
  await a.mode('预览');
  await a.click('.md-preview a', '去看那份安排');
  await at(a, LONG);
  for (const nth of ['第 1 段', '第 2 段', '第 3 段']) {
    // 前两句写下以后，账上补两行没交成的：一句没送到、一句没听到回音；第三句写下时页面重取。
    if (nth === '第 3 段') {
      const [home] = (await readdir(join(rig.root, 'state/files'), { recursive: true })).filter((one) => one.endsWith('comments.json'));
      const dir = join(rig.root, 'state/files', dirname(home));
      const { threads } = JSON.parse(await readFile(join(rig.root, 'state/files', home), 'utf8'));
      assert.equal(threads.length, 2);
      const row = (thread, more) => `${JSON.stringify({ at: new Date().toISOString(), file: basename(dir), id: `d-${thread}`, by: { actor: 'person', session: rig.SESSION }, to: rig.SESSION, kind: 'comment', thread, chars: 9, ...more })}\n`;
      await appendFile(join(dir, 'deliveries.jsonl'), row(threads[0].id, { result: 'failed', message: '暂时不通' }) + row(threads[1].id, { result: 'unknown', message: '没有回音' }));
    }
    await a.remark(nth, '说清楚一点', { within: '.md-preview' });
    await a.page.key('Escape');
  }
  await rig.artifact('point', { file: '乙.board.json', at: SPOT['白板'], say: '看这里' });
  await until('小点和那句都在', async () => await nameDot(a) && await a.has('.ca-chrome .cc-problem .cc-text', '没送到 1 条，1 条没听到回音'));
  const seen = [];
  for (const width of phone ? [390, 320] : [1000, 640, 480]) {
    await a.page.call('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: phone ? 2 : 1, mobile: phone });
    await sleep(500);
    const now = await a.ev(`(() => {
      const box = (node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return [left, top, right, bottom].map(Math.round); };
      const one = (selector) => ${ALL}('.ca-chrome ' + selector).find((node) => node.getClientRects().length > 0);
      const top = (node) => { const r = node.getBoundingClientRect(); const hit = one('.cc-tl').getRootNode().elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return node === hit || node.contains(hit); };
      const parts = [...one('.cc-tl').querySelectorAll('button')].filter((node) => node.getClientRects().length > 0);
      return { tl: box(one('.cc-tl')), tr: box(one('.cc-tr')), dot: box(one('.cc-name .cc-dot')), name: box(one('.cc-name')), parts: parts.map((node) => ({ says: node.textContent, box: box(node), free: top(node) })), right: [...one('.cc-tr').querySelectorAll('button')].filter((node) => node.getClientRects().length > 0).every(top) };
    })()`);
    seen.push({ width, ...now });
    await a.shot(`左上-${phone ? 'ios' : 'mac'}-${width}`);
  }
  for (const { width, tl, tr, dot, name, parts, right } of seen) {
    const why = JSON.stringify({ width, tl, tr, dot, name, parts });
    assert.ok(tl[0] >= 0 && (tl[2] <= tr[0] || tl[3] <= tr[1]) && tr[2] <= width && right, `左上、右上各占各的：${why}`);
    assert.ok(dot[0] >= name[0] && dot[2] <= name[2] && dot[2] > dot[0], `小点露在名字里：${why}`);
    assert.equal(parts.length, phone ? 3 : 4, `返回（iPhone 走系统的，没有）、名字、那句、再试一次：${why}`);
    parts.forEach((one, i) => assert.ok(one.free && one.box[2] - one.box[0] >= 20 && one.box[2] <= tl[2] + 1 && (i === 0 || one.box[0] >= parts[i - 1].box[2] - 1), `「${one.says}」点得到、不叠着：${why}`));
  }
});

step('首页：打全了名字按回车，开的是一模一样的那一份，不是名单里沾边的', async (rig, phone) => {
  await rig.put('data.md', long('data'));
  await rig.put('a.md', long('a'));
  const a = await rig.open('data.md', { phone });
  await at(a, 'data.md');
  await browse(a);
  await until('列出来了', () => a.has('#ca-entry .ca-files-body button[data-path]'));
  await a.click('#ca-entry input');
  await a.page.insert('a.md');
  await until('搜到了', async () => (await a.each('.ca-files-body button[data-path="a.md"] mark')).length > 0 && (await homeRows(a)).length === 1);
  await a.page.key('Enter');
  await at(a, 'a.md');
  await browse(a);
  await a.click('#ca-entry input');
  await a.page.insert('dat');
  await until('只剩名单里那份', async () => (await homeRows(a)).join() === 'data.md');
  await a.page.key('Enter');
  await at(a, 'data.md');
});

step('网页：停在最底下，在更高的窗口里重来：滚轮一动就听人的，不再替他摆', async (rig, phone) => {
  const tall = `<!doctype html><meta charset=utf-8><title>丙</title><body>${Array.from({ length: 90 }, (_, i) => `<p>第 ${i} 段，说一点事情。</p>`).join('\n')}<script>addEventListener('message', ({ data, source }) => { if (data?.run) source.postMessage({ ran: data.run, value: eval(data.code) }, '*'); });</script></body>`;
  await rig.put('丙.html', tall);
  // 编辑器最多替人摆 3 秒，机器忙时网页还没画出来就过了：放长，保证滚的时候它正在摆。
  const at = 'view/editor-html/assets/';
  let long = 0;
  for (const name of await readdir(new URL(`../plugin/${at}`, import.meta.url))) {
    const code = name.endsWith('.js') ? await readFile(new URL(`../plugin/${at}${name}`, import.meta.url), 'utf8') : '';
    const next = code.replace(/(>=[\w$]+\|\|Date\.now\(\)-[\w$]+>)[\w$]+/g, (_, head) => ((long += 1), `${head}20e3`));
    if (next !== code) rig.instead.set(`${at}${name}`, next);
  }
  assert.ok(long > 0, '这一步没摆成：时限改了写法');
  const { ready } = KINDS.网页;
  const a = await rig.open('丙.html', { phone });
  await ready(a);
  await a.inside('void scrollTo({ top: 1e6, behavior: "instant" })');
  await sleep(1500);
  const b = await rig.again(a, { wait: false });
  await b.page.call('Emulation.setDeviceMetricsOverride', { width: phone ? 390 : 1000, height: 1100, deviceScaleFactor: 1, mobile: phone });
  await ready(b);
  const from = await b.inside('scrollY');
  // 头一下可能正赶上路上的一次摆，第二下起就得是人说了算。
  const seen = [];
  for (let n = 0; n < 5; n += 1) {
    await wheel(b, -60);
    await sleep(200);
    seen.push(await b.inside('scrollY'));
  }
  assert.ok(seen.every((y, n) => n === 0 || y < seen[n - 1] - 20), `又被摆回去了：从 ${from} 起 ${seen}`);
});

for (const kind of Object.keys(KINDS)) {
  const one = KINDS[kind];
  const other = kind === '文档' ? KINDS.白板.file : KINDS.文档.file;
  /** 文档在这一页里切过编辑就还是编辑，两种看法头一行差几个像素：只比第几段。 */
  const alike = (a, b) => (kind === '文档' ? near(a[0], b[0], 1) : same(kind, a, b));
  step(`去掉：${kind}看到一半点 ×，换过去第二次没打开，退回来：名单里还是那几份、停在原处，重来也是；再点一次才真去掉`, async (rig, phone) => {
    await files(rig);
    const a = await rig.open(one.file, { phone });
    await at(a, one.file);
    await into(a, other);
    await turn(a, one.file);
    await one.ready(a);
    const first = await still(a, kind);
    await one.move(a);
    const was = await still(a, kind);
    assert.ok(!same(kind, first, was), '挪开了');
    await sleep(900);
    // 先问打不打得开的那一次放行，真换过去时取不到
    let asked = null, times = 0;
    a.block = { test: (route) => {
      const id = /^files\/([^/]+)\/snapshot/.exec(route)?.[1];
      return Boolean(id) && id === (asked ??= id) && (times += 1) > 1;
    } };
    await takeOff(a, one.file);
    await until('说没换成', () => a.has('#ca-notice', `没能换到 ${other}`), 15_000);
    assert.ok(times > 1, '头一次放行了，第二次才拦');
    a.block = null;
    await at(a, one.file);
    await stands(a, kind, was, '退回来停在原处');
    assert.deepEqual(await listed(a), [`${one.file} ←`, other], '名单里还是那几份');
    await a.shot(`没换成-${kind}-${phone ? 'ios' : 'mac'}`);
    await sleep(900);
    const b = await rig.again(a);
    await at(b, one.file);
    await stands(b, kind, was, '重来也停在原处');
    assert.deepEqual(await listed(b), [`${one.file} ←`, other]);
    await takeOff(b, one.file);
    await at(b, other);
    assert.deepEqual(await listed(b), [], '真换走了才去掉');
  });
  step(`位置：${kind}看到一半，换走、从名单去掉、再打开：停在开头，和整页重来以后再打开一样`, async (rig, phone) => {
    await files(rig);
    const a = await rig.open(one.file, { phone });
    await at(a, one.file);
    const first = await still(a, kind);
    const leave = async (p) => {
      await one.move(p);
      assert.ok(!alike(await still(p, kind), first), '挪开了');
      p.go(other);
      await at(p, other);
      await takeOff(p, one.file);
      await until('去掉了', async () => (await listed(p)).length === 0);
      await sleep(600);
    };
    await leave(a);
    a.go(one.file);
    await at(a, one.file);
    const here = await still(a, kind);
    assert.ok(alike(here, first), `同一页里再打开：${JSON.stringify([first, here])}`);
    await leave(a);
    const b = await rig.again(a);
    await at(b, other);
    b.go(one.file);
    await at(b, one.file);
    const there = await still(b, kind);
    assert.ok(alike(there, first), `整页重来以后再打开：${JSON.stringify([first, there])}`);
  });
}

/** 扣住路上的请求：`part.test(route, search)` 的都等着，`open()` 放行。 */
const held = (part) => {
  let open;
  const gate = new Promise((done) => { open = done; });
  return { hold: { part, gate }, open };
};
const ENTER = /^enter$/;
const asking = (p) => until('正问着自己是谁', () => [...p.streams.values()].includes('enter'));
/** 这一页请模块打开过几次文件。 */
const tried = (rig, p) => rig.net.log.filter((one) => one.page === p.n && one.route === 'open').length;

for (const kind of Object.keys(KINDS)) {
  const one = KINDS[kind];
  const other = kind === '文档' ? KINDS.白板.file : KINDS.文档.file;
  step(`小点：助手指着眼前的${kind}，那一处还没取到人就换走了：名单里亮着，换回来看得到；画出来了再换走，不亮`, async (rig, phone) => {
    await files(rig);
    if (kind === '图片') await one.edit(rig); // 指的是一层：先有这一层
    const a = await rig.open(one.file, { phone });
    await at(a, one.file);
    a.go(other);
    await at(a, other);
    await turn(a, one.file);
    await sleep(800);
    let id = null;
    const { hold, open } = held({ test: (route, search) => {
      const asked = search && /^files\/([^/]+)\/focus$/.exec(route)?.[1];
      return Boolean(asked) && asked === (id ??= asked);
    } });
    a.hold = hold;
    assert.equal((await rig.artifact('point', { file: one.file, at: SPOT[kind], say: '看这里' })).shown, true);
    await until('去取了', () => id !== null);
    await turn(a, other);
    await until('名字旁亮点', () => nameDot(a));
    await sleep(600);
    assert.deepEqual(await listed(a), [`${one.file} ●`, `${other} ←`]);
    a.hold = null;
    open();
    await turn(a, one.file);
    await until('亮着、看得见', () => lit(a), 15_000);
    await heard(rig, a, one.file);
    await turn(a, other);
    await sleep(600);
    assert.ok(!await nameDot(a), '看过的不再亮');
    assert.deepEqual(await a.errors(), []);
  });
}

step('小点：图片换过来了，像素还没到就又走了，不算看过；助手来指也知道图还没画出来；画出来了才灭', async (rig, phone) => {
  await files(rig);
  await KINDS.图片.edit(rig);
  const [PIC, DOC] = [KINDS.图片.file, KINDS.文档.file];
  const a = await rig.open(PIC, { phone });
  await at(a, PIC);
  a.go(DOC);
  await at(a, DOC);
  await sleep(800);
  const point = (say = '看这里') => rig.artifact('point', { file: PIC, at: 'photo', say }); // 照片多大先知道：没画出来也圈得出框
  assert.equal((await point()).shown, false);
  await until('名字旁亮点', () => nameDot(a));
  const { hold, open } = held({ test: (route) => /^files\/[^/]+\/(?:pieces|made|tile|pixels)/.test(route) });
  a.hold = hold;
  await layer(a);
  await a.click(`${LAYER} [data-id="opened"][data-path="${PIC}"]:not([aria-current])`);
  const painted = () => a.ev(`${DESK}?.stage?.painted?.() ?? null`);
  await until('图层到了，像素没到', async () => (await painted()) === false && await a.ev(`${DESK}.docs().has('layers/title')`));
  await sleep(1500);
  assert.equal(await painted(), false);
  await a.shot(`小点-没画出来-${phone ? 'ios' : 'mac'}`);
  const told = await point();
  assert.deepEqual([told.shown, /图还没画出来/.test(told.message)], [false, true], JSON.stringify(told));
  await until('取到了指的那一处', () => lit(a));
  await sleep(800);
  await layer(a);
  await a.click(`${LAYER} [data-id="opened"][data-path="${DOC}"]:not([aria-current])`);
  await at(a, DOC);
  await until('名字旁还亮着', () => nameDot(a));
  await sleep(800);
  assert.ok(await nameDot(a), '没画出来就走了，点还在');
  a.hold = null;
  open();
  await turn(a, PIC);
  await until('亮着、看得见', () => lit(a), 15_000);
  await heard(rig, a, PIC);
  assert.equal((await point('再看这里')).shown, true);
  await heard(rig, a, PIC);
  await turn(a, DOC);
  await sleep(600);
  assert.ok(!await nameDot(a), '看过的不再亮');
  assert.deepEqual(await a.errors(), []);
});

for (const both of [false, true]) step(`小点：图片上刚加的字，像素还没到，助手就指着它${both ? '和照片' : ''}，人走了：不算看过；换回来看得到才灭`, async (rig, phone) => {
  await files(rig);
  const [PIC, DOC] = [KINDS.图片.file, KINDS.文档.file];
  const a = await rig.open(PIC, { phone });
  await at(a, PIC);
  a.go(DOC);
  await at(a, DOC);
  await turn(a, PIC);
  await sleep(800);
  const { hold, open } = held({ test: (route) => /^files\/[^/]+\/made/.test(route) });
  a.hold = hold;
  await KINDS.图片.edit(rig);
  await until('那一层到了', () => a.ev(`${DESK}.docs().has('layers/title')`));
  await rig.artifact('point', { file: PIC, at: both ? ['photo', SPOT.图片] : SPOT.图片, say: '看这里' });
  await sleep(1200);
  assert.deepEqual([await a.ev(`${DESK}.stage.painted()`), await lit(a)], [true, both], '照片画着，字圈不出来');
  await turn(a, DOC);
  await until('名字旁亮点', () => nameDot(a));
  await sleep(800);
  assert.ok(await nameDot(a), '没圈全就走了，点还在');
  a.hold = null;
  open();
  await turn(a, PIC);
  await until('亮着、看得见', () => lit(a), 15_000);
  await heard(rig, a, PIC);
  await turn(a, DOC);
  await sleep(600);
  assert.ok(!await nameDot(a), '看过的不再亮');
  assert.deepEqual(await a.errors(), []);
});

for (const how of ['看着旧的一版', '试着面板的效果']) step(`小点：图片${how}，助手来指，人走了：没画出来，不算看过；换回来圈上了才灭`, async (rig, phone) => {
  await files(rig);
  const [PIC, DOC] = [KINDS.图片.file, KINDS.文档.file];
  const a = await rig.open(PIC, { phone });
  await at(a, PIC);
  a.go(DOC);
  await at(a, DOC);
  await turn(a, PIC);
  await KINDS.图片.edit(rig);
  await until('那一层到了', async () => !await KINDS.图片.old(a));
  await KINDS.图片.ready(a);
  if (how === '看着旧的一版') {
    await lookBack(a);
    await until('看着旧的', () => KINDS.图片.old(a));
  } else {
    const { proposal } = await rig.artifact('propose', {
      file: PIC, at: 'title', say: '大小你自己挑', title: '标题的大小', controls: [{ id: 'size', kind: 'slider', label: '字号', min: 20, max: 200, step: 1, value: 60 }],
      presets: [{ label: '大一号', inputs: { size: 90 } }], compute: "(inputs, artifact, kit) => kit.set('title', { 'text.size': inputs.size })",
    });
    await until('面板到了', () => a.ev(`${DESK}.tune.about('title') === ${JSON.stringify(proposal)}`));
    await a.ev(`(${DESK}.tune.open(${JSON.stringify(proposal)}), null)`);
    await a.click('button', '大一号');
    await until('效果画上了', () => a.ev(`${DESK}.tune.panels.trying() !== null && ${DESK}.layer('title').text.size === 90`));
  }
  await KINDS.图片.ready(a);
  await until('这会儿画不出来，助手知道', async () => (await rig.artifact('point', { file: PIC, at: 'photo', say: '看这里' })).shown === false);
  await sleep(1200);
  assert.ok(!await lit(a), '现在别画');
  a.go(DOC); // 从外面换走：在名单里点，面板会先收起，圈跟着闪一下
  await at(a, DOC);
  await until('名字旁亮点', () => nameDot(a));
  await sleep(800);
  assert.ok(await nameDot(a), '没画就走了，点还在');
  await turn(a, PIC);
  await until('亮着、看得见', () => lit(a), 15_000);
  await heard(rig, a, PIC);
  await turn(a, DOC);
  await sleep(600);
  assert.ok(!await nameDot(a), '看过的不再亮');
  assert.deepEqual(await a.errors(), []);
});

for (const kind of ['白板', '图片']) step(`小点：${kind}试着面板的效果，助手来指，人从名单里换走：圈只闪一下，不算看过，点还亮着；换回来停住了才灭`, async (rig, phone) => {
  await files(rig);
  const [{ file, edit }, DOC] = [KINDS[kind], KINDS.文档.file];
  if (kind === '图片') await edit(rig);
  const a = await rig.open(file, { phone });
  await at(a, file);
  a.go(DOC);
  await at(a, DOC);
  await turn(a, file);
  const compute = kind === '图片' ? "(inputs, artifact, kit) => kit.set('title', { 'text.size': inputs.size })" : "(inputs) => [{ op: 'update', path: 'elements/e8', patch: { w: inputs.size } }]";
  await rig.artifact('propose', { file, at: SPOT[kind], say: '大小你自己挑', title: '大小', controls: [{ id: 'size', kind: 'slider', label: '多大', min: 60, max: 320, step: 1, value: 160 }], presets: [{ label: '小一号', inputs: { size: 90 } }], compute });
  const button = '.ca-chrome .cc-tr [data-id="tune"]';
  await until('面板到了', () => a.has(button, '1'));
  await a.click(button);
  await until('面板开了', async () => (await a.each('[data-tune-panel]')).length > 0);
  await a.click('button', '小一号');
  await until('套着效果，助手知道', async () => (await rig.artifact('point', { file, at: SPOT[kind], say: '看这里' })).views.some((one) => one.trying));
  await sleep(1200); // 指的那一处取到了
  assert.ok(!await lit(a), '套着效果不画');
  await turn(a, DOC);
  await until('名字旁亮点', () => nameDot(a));
  await sleep(800);
  assert.ok(await nameDot(a), '点还在');
  await turn(a, file);
  await until('亮着、看得见', () => lit(a), 15_000);
  await heard(rig, a, file);
  await turn(a, DOC);
  await sleep(600);
  assert.ok(!await nameDot(a), '看过的不再亮');
  assert.deepEqual(await a.errors(), []);
});

step('小点：网页忙着，助手指的那一处取到了、还没圈上，人就换走了：名单里照旧亮着；换回来圈上了才灭', async (rig, phone) => {
  await files(rig);
  const [{ file }, other] = [KINDS.网页, KINDS.文档.file];
  const a = await rig.open(file, { phone });
  await at(a, file);
  a.go(other);
  await at(a, other);
  await turn(a, file);
  await sleep(6000); // 刚起来那几秒里没声了再被关掉的，会当成卡死，回来先不跑
  await a.inside('setTimeout(() => { const end = Date.now() + 20_000; while (Date.now() < end); }, 0)');
  await sleep(100);
  assert.equal((await rig.artifact('point', { file, at: SPOT.网页, say: '看这里' })).shown, true);
  await until('取到了', async () => await a.ev(`document.querySelectorAll('.ca-pointed').length`) > 0);
  await sleep(600);
  assert.ok(!await lit(a), '还没圈上');
  await turn(a, other);
  await until('名字旁亮点', () => nameDot(a));
  await sleep(600);
  assert.deepEqual(await listed(a), [`${file} ●`, `${other} ←`]);
  await layer(a);
  await a.click(`${LAYER} [data-id="opened"][data-path="${file}"]`);
  await until('亮着、看得见', () => lit(a), 45_000); // 新起的框和忙着的那个可能在同一个进程里
  await heard(rig, a, file);
  await turn(a, other);
  await sleep(600);
  assert.ok(!await nameDot(a), '看过的不再亮');
  assert.deepEqual(await a.errors(), []);
});

step('问自己：一直没有回答，带着文件的到点就开它，只开一次；放行以后名单并进来，眼前不动', async (rig, phone) => {
  await files(rig);
  const a = await rig.open('甲.md', { phone });
  await at(a, '甲.md');
  a.go('乙.board.json');
  await at(a, '乙.board.json');
  await turn(a, '甲.md');
  await sleep(600);
  const { hold, open } = held(ENTER);
  rig.net.watch = /^open$/;
  const b = await rig.again(a, { hold, wait: false });
  await asking(b);
  const from = Date.now();
  await until('到点开了带来的那一份', async () => (await b.path()) === '乙.board.json' && b.done(), 15_000);
  assert.ok(Date.now() - from > 5000, `等过了：${Date.now() - from} 毫秒`);
  await sleep(600);
  assert.deepEqual(await listed(b), []);
  open();
  await until('名单并进来了', async () => (await listed(b)).length === 2);
  assert.deepEqual((await listed(b)).toSorted(), ['乙.board.json ←', '甲.md']);
  await sleep(600);
  assert.deepEqual([await b.path(), tried(rig, b)], ['乙.board.json', 1]);
  assert.deepEqual(await b.errors(), []);
});

step('问自己：到点了，带来的那一份又不在了，停在首页；放行以后开着的几份列出来，叫得出标题、点得开，重来不算回过首页', async (rig, phone) => {
  await files(rig);
  await rig.put('甲.md', long('甲乙丙丁'));
  const a = await rig.open('乙.board.json', { phone });
  await at(a, '乙.board.json');
  await into(a, '甲.md');
  await sleep(600);
  await rm(rig.at('乙.board.json'));
  const { hold, open } = held(ENTER);
  const b = await rig.again(a, { hold, wait: false });
  await asking(b);
  await until('停在首页', b.home, 15_000);
  await sleep(600);
  assert.deepEqual(await homeRows(b), []);
  open();
  await until('名单出来了', async () => (await homeRows(b)).includes('甲.md'));
  await until('有标题', () => b.has('.ca-files-opens button[data-opened]', '甲乙丙丁'));
  await sleep(600);
  assert.ok(await b.home(), '眼前不动');
  await b.shot(`问自己-首页-${phone ? 'ios' : 'mac'}`);
  const c = await rig.again(b);
  await at(c, '甲.md');
  c.go('丁.md');
  await until('打不开，在首页', c.home);
  await c.click('.ca-files-opens button[data-opened]', '甲乙丙丁');
  await at(c, '甲.md');
  assert.deepEqual([...await b.errors(), ...await c.errors()], []);
});

step('问自己：没带文件的一直等，人又点一次也等着，放行以后回上次那一份', async (rig, phone) => {
  await files(rig);
  const a = await rig.open(null, { phone });
  await until('首页', a.home);
  await pickAtHome(a, '甲.md');
  await sleep(600);
  const { hold, open } = held(ENTER);
  rig.net.watch = /^open$/;
  const b = await rig.again(a, { hold, wait: false });
  await asking(b);
  await sleep(9000);
  b.go(null);
  await sleep(600);
  assert.deepEqual([await b.path() || null, await b.home()], [null, false], '还在等');
  open();
  await at(b, '甲.md');
  assert.deepEqual(await b.errors(), []);
});

step('重来：还没问完自己是谁，人又点了宿主带着的那一份：开的是它、到那一行，放行以后也不去上次那份', async (rig, phone) => {
  await files(rig);
  const a = await rig.open('乙.board.json', { phone });
  await at(a, '乙.board.json');
  a.go('甲.md');
  await at(a, '甲.md');
  await turn(a, '乙.board.json');
  await sleep(600);
  const { hold, open } = held(ENTER);
  rig.net.watch = /^open$/;
  const b = await rig.again(a, { hold, wait: false });
  await asking(b);
  b.go('甲.md', { opening: b.opening }); // 宿主把同一次点开又发一遍：不算
  await sleep(600);
  assert.equal(tried(rig, b), 0);
  b.go('甲.md', { args: { file: { path: '甲.md', line: 83 } } }); // 第 40 段
  await at(b, '甲.md');
  const [line] = await still(b, '文档');
  assert.ok(near(line, 40, 3), `到那一行：第 ${line} 段`);
  open();
  await until('名单并进来了', async () => (await listed(b)).length === 2);
  assert.deepEqual((await listed(b)).toSorted(), ['乙.board.json', '甲.md ←']);
  await sleep(600);
  assert.deepEqual([await b.path(), tried(rig, b)], ['甲.md', 1]);
  const c = await rig.again(b);
  await at(c, '甲.md');
  assert.deepEqual([...await b.errors(), ...await c.errors()], []);
});

step('去掉：眼前这份有没存上的改动，先问；取消了名单不变，放弃了才去掉', async (rig, phone) => {
  await files(rig);
  const a = await rig.open('乙.board.json', { phone });
  await at(a, '乙.board.json');
  a.go('甲.md');
  await at(a, '甲.md');
  await a.write('第 0 段，', '【存着】');
  await until('存上', async () => (await rig.disk('甲.md')).includes('【存着】'));
  a.block = /\/(write|commit|ops)$/;
  await a.write('第 1 段，', '【存不上】');
  await sleep(1500);
  await takeOff(a, '甲.md');
  await until('问一声', () => a.has('#ca-leave [data-action="stay"]'));
  assert.equal(await a.path(), '甲.md');
  await a.shot(`去掉-问一声-${phone ? 'ios' : 'mac'}`);
  await a.click('#ca-leave [data-action="stay"]');
  assert.deepEqual(await listed(a), ['乙.board.json', '甲.md ←'], '没走成，名单不变');
  await takeOff(a, '甲.md');
  await a.click('#ca-leave [data-action="discard"]');
  await at(a, '乙.board.json');
  assert.deepEqual(await listed(a), [], '走成了才去掉');
  assert.ok(!(await rig.disk('甲.md')).includes('【存不上】'));
});

step('键盘：名单里的行、× 都能走到，去掉一份以后键盘还在那儿', async (rig, phone) => {
  await files(rig);
  const a = await rig.open('甲.md');
  for (const name of ['乙.board.json', '丙.html']) {
    a.go(name);
    await at(a, name);
  }
  const on = () => a.ev(`(() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return e && [e.dataset?.id ?? '', e.dataset?.path ?? '', e.getAttribute('aria-label') ?? '']; })()`);
  await a.ev(`document.querySelector(${JSON.stringify(NAME)}).focus()`);
  await a.page.key('Enter');
  await until('开了', async () => (await a.each(LAYER)).length > 0);
  for (let n = 0; n < 12 && (await on())?.[1] !== '乙.board.json'; n += 1) await a.page.key('Tab');
  assert.deepEqual((await on()).slice(0, 2), ['opened', '乙.board.json']);
  await a.page.key('Tab');
  assert.deepEqual(await on(), ['off', '乙.board.json', '从名单里去掉「Coda Artifacts 示例白板」']);
  await a.page.key('Enter');
  await until('去掉了', async () => (await a.each(`${LAYER} [data-id="opened"]`)).length === 2);
  assert.equal((await on())?.[0], 'off', `键盘还在名单上：${JSON.stringify(await on())}`);
  await layer(a, false);
  await browse(a);
  await a.ev(`document.querySelector('.ca-files-opens button[data-off]').focus()`);
  await a.page.key('Enter');
  await until('首页也去掉了', async () => (await homeRows(a)).length === 1);
  assert.equal(await a.ev(`Boolean(document.activeElement.closest('.ca-files-opens'))`), true);
});

step('口子：页面里看另一份文件都经同一个函数，去掉眼前这份、换到旁边那份的不算', async (rig, phone) => {
  await files(rig);
  await rig.put('链.md', '# 链\n\n去看[甲](甲.md)。\n');
  // 只顶替这两个，别的照真的来：页面从这份里还取了别的，少给一样就起不来
  const source = await readFile(new URL('../plugin/view/host/turn-to.mjs', import.meta.url), 'utf8');
  const others = source.replace('export function pageKind(', 'function pageKindFor(').replace('export function createTurn(', 'function createTurnFor(');
  assert.ok(!/export function (pageKind|createTurn)\(/.test(others));
  rig.instead.set('view/host/turn-to.mjs', `${others}
export const pageKind = () => ({ one: false, apart: false });
export const createTurn = () => ({ one: false, to: (target, here) => ((window.__turned ??= []).push(target.path), here(target)) });
`);
  const a = await rig.open('链.md', { phone });
  await at(a, '链.md');
  await a.click('.md-preview a', '甲');
  await at(a, '甲.md');
  await browse(a);
  await pickAtHome(a, '乙.board.json');
  await takeOff(a, '乙.board.json');
  await at(a, '甲.md');
  await layer(a);
  await a.click(`${LAYER} .cc-recent:not([data-id="opened"])`, 'Coda Artifacts 示例白板');
  await at(a, '乙.board.json');
  await turn(a, '链.md');
  await browse(a);
  await a.click('.ca-files-opens button[data-opened][data-path="甲.md"]');
  await at(a, '甲.md');
  assert.deepEqual(await a.ev('window.__turned'), ['甲.md', '乙.board.json', '乙.board.json', '链.md', '甲.md']);
});

// ---- 一份文件一个标签（tabs-rig.mjs 的假宿主） ----

const WEEK = '周报.md', PLAN = '计划.md', BOOK = '账本.md';
/** 三份文档：周报最上面有一个指到计划「第三季度」的链接，那一节在计划第 60 段后面。 */
async function three(rig) {
  const plan = long('计划').split('\n\n');
  await rig.put(WEEK, long('周报').replace('\n\n', '\n\n[去看计划](计划.md#第三季度)\n\n'));
  await rig.put(PLAN, [...plan.slice(0, 61), '## 第三季度', ...plan.slice(61)].join('\n\n'));
  await rig.put(BOOK, long('账本'));
}
const tabsOf = (side) => side.tabs.map((file) => (file === null ? '空' : basename(file)));
/** 等宿主做完，露着的那一页打开了 `name`（null 是停在首页）。回答这一页。 */
async function front(side, name) {
  await side.settled();
  const p = side.page;
  await p.ready();
  if (name === null) await until('停在首页', p.home);
  else await at(p, name);
  return p;
}
const notice = (p) => p.ev(`(() => { const n = document.getElementById('ca-notice'); return n.hidden ? null : n.querySelector('.ca-notice-text').textContent; })()`);
const link = (p) => p.click('.md-preview a', '去看计划');
const inList = (p, name) => p.click(`#ca-entry button[data-path="${name}"]`);
const opensOf = (p) => p.calls.filter(([method, params]) => method === 'open' && params.target?.args).length;
/** 没有出过错。409 不算：补交前拿写入编号问模块写没写进去过，没写进去的就是这么答的；断着网取不到的也不算。 */
const faults = async (p) => (await p.errors()).filter((one) => !/status of 409|net::ERR_/.test(one));
const clean = async (rig) => { for (const p of rig.pages.values()) if (!p.gone) assert.deepEqual(await faults(p), [], `第 ${p.n} 页`); };

for (const [how, options] of [['', {}], ['，宿主先答话、后给参数', { answer: 'first' }], ['，没跟上的旧客户端：一个标签里换着看', { old: true }]]) {
  step(`标签：首页挑周报，点链接到计划，聊天里点周报，各在各的标签${how}`, async (rig, phone) => {
    await three(rig);
    const side = rig.side({ phone, old: options.old });
    side.answer = options.answer ?? null;
    await side.blank();
    await inList(await front(side, null), WEEK);
    await until('周报开了', async () => (await side.page.path()) === WEEK);
    const week = await front(side, WEEK);
    await link(week);
    await until('计划开了', async () => (await side.page.path()) === PLAN);
    const plan = await front(side, PLAN);
    const [line] = await still(plan, '文档');
    assert.ok(near(line, 61, 2), `停在第三季度：第 ${line} 段`);
    if (options.old) assert.deepEqual([tabsOf(side).length, plan === week], [1, true]);
    else assert.deepEqual([tabsOf(side), await week.path(), await week.home()], [[WEEK, PLAN], WEEK, false], '周报那页没动');
    await side.chat(WEEK);
    const back = await front(side, WEEK);
    assert.equal(back, week, '原来那一页');
    if (!options.old) assert.deepEqual([tabsOf(side), await plan.path()], [[WEEK, PLAN], PLAN]);
    await clean(rig);
  });
}

step('标签：点链接到那个标题；滚开、收掉再回来不再跳；人又点了一次才跳', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  await link(week);
  await until('计划开了', async () => tabsOf(side).length === 2);
  const plan = await front(side, PLAN);
  const jumped = await still(plan, '文档');
  await wheel(plan, 1500);
  await until('滚开了', async () => (await KINDS.文档.at(plan))[0] > jumped[0] + 5);
  const there = await still(plan, '文档');
  await sleep(900);
  await side.pick(WEEK);
  await side.pressure();
  await side.pick(PLAN);
  const again = await front(side, PLAN);
  assert.notEqual(again, plan);
  await stands(again, '文档', there, '收掉再回来停在后来那里');
  await side.pick(WEEK);
  await link(await front(side, WEEK));
  await until('又到计划', async () => side.page === again);
  await until('跳到第三季度', async () => near((await KINDS.文档.at(again))[0], jumped[0], 2));
  assert.deepEqual(tabsOf(side), [WEEK, PLAN]);
  await clean(rig);
});

step('标签：先问在哪没有回音：写着正在打开，到点说连不上；放行以后也不再开出来', async (rig, phone) => {
  await three(rig);
  const source = await readFile(new URL('../plugin/view/host/turn-to.mjs', import.meta.url), 'utf8');
  assert.match(source, /WHERE_MS = 8000;/);
  rig.instead.set('view/host/turn-to.mjs', source.replace('WHERE_MS = 8000;', 'WHERE_MS = 1500;'));
  const side = rig.side({ phone });
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  const { hold, open } = held(/^where$/);
  week.hold = hold;
  await link(week);
  await until('写着正在打开', async () => (await notice(week)) === '正在打开 计划…');
  await until('到点了', async () => (await notice(week)) === '没能打开「计划」：连不上');
  week.hold = null;
  open();
  await sleep(800);
  await side.settled();
  assert.deepEqual([tabsOf(side), await week.path(), opensOf(week)], [[WEEK], WEEK, 0]);
  await link(week);
  await until('再点就开了', async () => tabsOf(side).length === 2);
  await front(side, PLAN);
  await clean(rig);
});

step('标签：同一下连点两次、开的途中又点了另一份：各开各的，没有多的；停在列表上的回到参数里那一份', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  let gate = held(/^where$/);
  week.hold = gate.hold;
  await link(week);
  await link(week);
  await until('都问着', async () => [...week.streams.values()].filter((route) => route === 'where').length === 2);
  gate.open();
  await until('计划开了', async () => opensOf(week) === 2);
  await front(side, PLAN);
  assert.deepEqual([tabsOf(side), await week.path()], [[WEEK, PLAN], WEEK]);
  await side.close(PLAN);
  await front(side, WEEK);
  await browse(week);
  gate = held(/^where$/);
  week.hold = gate.hold;
  await inList(week, PLAN);
  await inList(week, BOOK);
  await until('都问着', async () => [...week.streams.values()].filter((route) => route === 'where').length === 2);
  await until('各写在各的那一行上', async () => (await week.each('#ca-entry .ca-files-body [aria-busy="true"]')).filter((text) => text.includes('正在打开…')).length === 2);
  gate.open();
  await until('都开了', async () => tabsOf(side).length === 3);
  await at(week, WEEK);
  await side.settled();
  assert.deepEqual([tabsOf(side).toSorted(), opensOf(week)], [[BOOK, WEEK, PLAN].toSorted(), 4]);
  await clean(rig);
});

step('标签：「全部文件」在这一页里换成列表，有一行回得去；停在列表上被收掉，回来是那一份、原来那里', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  await wheel(week, 1500);
  const there = await still(week, '文档');
  await sleep(900);
  await browse(week);
  assert.deepEqual(await week.each('.ca-files-back'), ['‹ 回到「周报」']);
  assert.deepEqual(await homeRows(week), [], '单份页没有「开着的几份」');
  await week.shot(`back-${phone ? 'ios' : 'mac'}`);
  await week.click('.ca-files-back');
  await at(week, WEEK);
  await stands(week, '文档', there, '回到原来那里');
  await layer(week);
  assert.deepEqual(await week.each(`${LAYER} [data-id="opened"], ${LAYER} [data-id="off"]`), []);
  await layer(week, false);
  await browse(week);
  await sleep(600);
  await side.crash();
  await stands(await front(side, WEEK), '文档', there, '重来停在原来那里');
  // 点的正是参数里那一份：回到它，不多开
  const now = side.page;
  await browse(now);
  await inList(now, WEEK);
  await front(side, WEEK);
  assert.deepEqual([tabsOf(side), side.page === now], [[WEEK], true]);
  // 没带文件的，没有那一行
  await side.blank();
  const blank = await front(side, null);
  assert.deepEqual(await blank.each('.ca-files-back'), []);
  await clean(rig);
});

step('标签：宿主不让开：在原处照它的话说，自己不换；新建的说清文件已经建好', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  side.refuse = '主窗口已关闭';
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  await link(week);
  await until('说了', async () => (await notice(week)) === '没能打开「计划」：主窗口已关闭');
  assert.equal(await week.path(), WEEK);
  await week.shot(`refuse-${phone ? 'ios' : 'mac'}`);
  await browse(week);
  await inList(week, PLAN);
  await until('写在列表的提示行里', async () => (await week.each('.ca-files-fault'))[0] === '没能打开「计划」：主窗口已关闭');
  assert.equal(await week.home(), true);
  await week.click('.ca-files-find');
  await week.page.insert('季度总结');
  await until('给新建', () => week.has('.ca-files-do', '季度总结'));
  await week.click('.ca-files-do', '新建文档');
  await until('说建好了', async () => (await week.each('.ca-files-fault'))[0] === '「季度总结」已经建好，没能打开：主窗口已关闭');
  assert.equal(typeof await rig.disk('季度总结.md'), 'string');
  await until('列表里有', () => week.has('#ca-entry button[data-path="季度总结.md"]'));
  side.refuse = null;
  await inList(week, '季度总结.md');
  await until('开了', async () => tabsOf(side).length === 2);
  await front(side, '季度总结.md');
  assert.equal(await week.path(), WEEK);
  await clean(rig);
});

step('标签：关了再开、退出 App 再开，都停在上次那儿；别的标签看着的不串', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  await side.chat(PLAN);
  const plan = await front(side, PLAN);
  await wheel(plan, 900);
  const other = await still(plan, '文档');
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  await wheel(week, 1800);
  const there = await still(week, '文档');
  await sleep(900);
  await side.close(WEEK);
  await side.chat(WEEK);
  await stands(await front(side, WEEK), '文档', there, '关了再开');
  await side.restart();
  if (phone) assert.deepEqual(tabsOf(side), []);
  await side.chat(PLAN);
  await stands(await front(side, PLAN), '文档', other, '重开 App，计划');
  await side.chat(WEEK);
  await stands(await front(side, WEEK), '文档', there, '重开 App，周报');
  await clean(rig);
});

/** 名字那一层最上面、首页搜索框下面，助手指着的别的几份。 */
const leads = async (p) => {
  await layer(p);
  return p.each(`${LAYER} [data-id="pointed"]`);
};
/** 从页面里点开的，宿主过一拍才换：等 `name` 到眼前，回答那一页。 */
const goes = async (side, name) => {
  await until(`${name} 到眼前`, async () => { await side.settled(); return side.page?.args?.file && basename(side.page.args.file.path) === name; });
  return front(side, name);
};
const homeLeads = (p) => p.each('.ca-files-lead');
const pointAt = (rig, name, at, say) => rig.artifact('point', { file: name, at, ...(say ? { say } : {}) });
/** 第 `n` 段在画面里。 */
const inSight = (p, n) => p.ev(`[...document.querySelectorAll('.md-page > .md-source .cm-line, .md-page > .md-preview p')].some((one) => one.getClientRects().length > 0 && one.textContent.startsWith('第 ${n} 段，') && one.getBoundingClientRect().top > 0 && one.getBoundingClientRect().bottom < innerHeight)`);

for (const [how, tells] of [['', false], ['（切走、切回各说一声的）', true]]) step(`标签：助手指着${how}别的标签里的一处：名字旁亮点，那一层最上面一行，点了切过去停在那一处，灭；关掉的也一样`, async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone, tells });
  const tag = phone ? 'ios' : 'mac';
  await side.chat(PLAN);
  const plan = await front(side, PLAN);
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  await sleep(600);
  const answer = await pointAt(rig, PLAN, '第 90 段', '数字和周报对不上');
  assert.equal(answer.shown, false);
  await until('名字旁亮点', () => nameDot(week));
  assert.deepEqual(await leads(week), ['助手在「计划」指着：数字和周报对不上']);
  assert.equal(await week.ev(`document.querySelector('.ca-chrome').shadowRoot?.querySelector('[data-layer="name"] .cc-opened') ?? null`), null, '没有「开着的几份」');
  await sleep(250);
  await week.shot(`指着-左上-${tag}`);
  await week.click(`${LAYER} [data-id="pointed"]`);
  assert.equal(await goes(side, PLAN), plan, '切到原来那个标签');
  await until('停在那一处', () => inSight(plan, 90));
  await heard(rig, plan, PLAN);
  await side.pick(WEEK);
  await until('灭了', async () => !await nameDot(week));
  assert.deepEqual(await leads(week), []);
  await layer(week, false);

  // 藏着时又指了一处，人从聊天里点它，不经那一行：也带过去。
  await pointAt(rig, PLAN, '第 20 段');
  await until('又亮了', () => nameDot(week));
  await side.chat(PLAN);
  await front(side, PLAN);
  await until('停在第 20 段', () => inSight(plan, 20));
  await heard(rig, plan, PLAN);

  // 标签关了，会话还记得开过它。
  await side.close(PLAN);
  await front(side, WEEK);
  await until('没亮着', async () => !await nameDot(week));
  await pointAt(rig, PLAN, '第 100 段');
  await until('关了的也亮', () => nameDot(week));
  const [row] = await leads(week);
  assert.match(row, /^助手在「计划」指着：./);
  await week.click(`${LAYER} [data-id="pointed"]`);
  const again = await goes(side, PLAN);
  assert.notEqual(again, plan);
  await until('停在第 100 段，不回上次停的地方', () => inSight(again, 100));
  await heard(rig, again, PLAN);
  assert.deepEqual(tabsOf(side), [WEEK, PLAN]);
  await clean(rig);
});

for (const [how, tells] of [['', false], ['（切走、切回各说一声的）', true]]) step(`标签：停在首页${how}，助手指着的那几份列在搜索框下面，搜着就收起；点了打开、停在那一处，那一行没了`, async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone, tells });
  for (const name of [PLAN, WEEK]) {
    await side.chat(name);
    await front(side, name);
  }
  await side.blank();
  const home = await front(side, null);
  assert.deepEqual(await homeLeads(home), []);
  await pointAt(rig, PLAN, '第 90 段', '数字和周报对不上');
  await until('首页有那一行', async () => (await homeLeads(home)).length === 1, 8000);
  assert.deepEqual([await homeLeads(home), await homeRows(home)], [['助手在「计划」指着：数字和周报对不上'], []]);
  await sleep(250);
  await home.shot(`指着-首页-${phone ? 'ios' : 'mac'}`);
  await home.click('.ca-files-find input');
  await home.page.insert('账本');
  await until('搜着就收起', async () => (await homeLeads(home)).length === 0);
  await home.click('.ca-files-find button');
  await until('不搜了又列出来', async () => (await homeLeads(home)).length === 1);
  await home.click('.ca-files-lead');
  const plan = await goes(side, PLAN);
  await until('停在那一处', () => inSight(plan, 90));
  await heard(rig, plan, PLAN);
  await side.blank();
  const again = await front(side, null);
  await until('列表出来了', async () => (await again.each('.ca-files-body button[data-path]')).length > 0);
  await sleep(300);
  assert.deepEqual(await homeLeads(again), [], '看过了');
  await clean(rig);
});

const seenRows = (p) => p.each('.ca-files-seen button[data-viewed]');
step('标签：退出 App 再进来，iPhone 首页有「上次看过的」，开一份少一颗，都开了就没有；Mac 上没有这一行', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  for (const name of [PLAN, WEEK, BOOK]) {
    await side.chat(name);
    await front(side, name);
    await sleep(500);
  }
  await side.restart();
  await side.blank();
  const home = await front(side, null);
  if (!phone) {
    await until('列表出来了', async () => (await home.each('.ca-files-body button[data-path]')).length > 0);
    await sleep(500);
    assert.deepEqual(await seenRows(home), []);
    return clean(rig);
  }
  // 一进来就列着：等过一会儿再问（12 秒）才冒出来，会把底下的列表顶下去。
  await until('三份都列着', async () => (await seenRows(home)).length === 3, 5000);
  assert.deepEqual(await seenRows(home), ['账本', '周报', '计划'], '近的在前');
  await sleep(250);
  await home.shot('上次看过的-ios');
  await home.click('.ca-files-seen button', '周报');
  await goes(side, WEEK);
  await sleep(500); // 新开的首页一来就问：刚打开的那一页先报到，不然头一回还列着它，要过一会儿再问才少
  await side.blank();
  let page = await front(side, null);
  await until('少一颗', async () => (await seenRows(page)).join() === '账本,计划', 20_000);
  for (const [name, left] of [['账本', '计划'], ['计划', '']]) {
    await page.click('.ca-files-seen button', name);
    await goes(side, `${name}.md`);
    await sleep(500);
    await side.blank();
    page = await front(side, null);
    await until('列表出来了', async () => (await page.each('.ca-files-body button[data-path]')).length > 0);
    await sleep(400);
    assert.equal((await seenRows(page)).join(), left);
  }
  await clean(rig);
});

for (const [kind, file, spot] of [['白板', '乙.board.json', 'element=e4'], ['网页', '丙.html', 'join']]) {
  step(`标签：${kind}开着，人看到了别处，又点一次带「#」的链接：滚回那一处`, async (rig, phone) => {
    await files(rig);
    await rig.put(WEEK, long('周报').replace('\n\n', `\n\n[去看计划](${file}#${spot})\n\n`));
    const side = rig.side({ phone });
    await side.chat(WEEK);
    const week = await front(side, WEEK);
    await link(week);
    const there = await goes(side, file);
    const one = KINDS[kind];
    const sees = kind === '白板'
      ? () => there.ev(`(() => { const r = document.querySelector('#root [data-wb-id="e4"]').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`)
      : () => there.inside(`(() => { const r = document.getElementById('join').getBoundingClientRect(); return scrollY > 0 && r.top >= -2 && r.top < innerHeight - 40; })()`);
    await until('到了那一处', sees);
    const seen = await still(there, kind);
    if (kind === '白板') for (let i = 0; i < 4; i += 1) await wheel(there, 900);
    else await there.inside('void scrollTo({ top: 0, behavior: "instant" })');
    await until('挪开了', async () => !await sees() && !same(kind, await still(there, kind), seen));
    await side.pick(WEEK);
    await link(week);
    assert.equal(await goes(side, file), there, '还是那个标签');
    await until('滚回去了', sees);
    if (kind === '网页') await stands(there, kind, seen, '和头一次到的是同一处');
    await clean(rig);
  });
}

// ---- 选着几处、写到一半，去别的标签 ----

/** 各格式：`gather(p)` 点两处，停在一处一处加减；`more(p)` 再加一处；`parked(p)` 点写了一半的那条的标记。 */
const MANY = {
  白板: {
    async gather(p) {
      await bar(p, 'many');
      await sleep(450); // 那一条刚换上来的 0.4 秒里不认点按
      for (const id of ['e3', 'e4']) await p.click(`#root .wb-surface [data-wb-id="${id}"]`);
    },
    more: (p) => p.click('#root .wb-surface [data-wb-id="e8"]'),
  },
  文档: {
    async gather(p) {
      await p.mode('预览');
      await p.pick('第 1 段', '.md-preview');
      await p.click('.ca-chrome :is(.cc-pop, .cc-bar):not([hidden]) [data-id="again"]');
      await sleep(450);
      await KEY.文档(p, 2);
    },
    more: (p) => KEY.文档(p, 3),
  },
  网页: {
    async gather(p) {
      if (await p.has('.ca-chrome [data-id="point"]')) await p.click('.ca-chrome [data-id="point"]');
      else await bar(p, 'point');
      await KEY.网页(p, 0);
      await p.click('.ca-chrome .cc-pop:not([hidden]) [data-id="again"]');
      await sleep(450);
      await KEY.网页(p, 1);
    },
    more: (p) => KEY.网页(p, 2),
    // 网页平时不画标记，有得看时右上有眼睛；标记画在网页的框里，头一张卡片的右上角；离边太近会点到滚动条。
    async parked(p) {
      await p.click('.ca-chrome button', '显示批注标记');
      await KEY.网页(p, 0, `(({ right, top }) => ({ x: Math.min(right + 17, innerWidth - 24), y: top + 2 }))(node.closest('.card').getBoundingClientRect())`);
    },
  },
};
const KEY = {
  文档: async (p, n) => { await sleep(350); await p.click('.md-preview p', `第 ${n} 段`); },
  网页: async (p, n, spot = '(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(node.getBoundingClientRect())') => {
    await sleep(350);
    const card = `document.querySelectorAll('.card h3')[${n}]`;
    await p.inside(`void ${card}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await sleep(200);
    const r = await p.inside(`((node) => ${spot})(${card})`);
    const at = await p.ev(`(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())`);
    if (!p.phone) await p.page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x + r.x, y: at.y + r.y });
    await sleep(100);
    await p.page.click(at.x + r.x, at.y + r.y);
  },
};
const PICKBAR = '.ca-chrome .cc-bar[data-mode="pick"]';
const says = (p, n, what) => until(`${what}：底下写着 ${n} 处`, async () => (await p.each(`${PICKBAR} [data-id="picked"]`)).some((text) => text.includes(`已选 ${n} 处`)));
const lines = async (p) => {
  await p.ev(`void ${ALL}('[data-place-more][aria-expanded="false"]')[0]?.click()`);
  return (await p.each('[data-place-go]')).length;
};
const typed = async (p) => (await p.each('[data-comment-card] textarea, [data-cds="CommentComposer"] textarea', '(node) => node.value'))[0] ?? null;

for (const kind of Object.keys(MANY)) step(`标签：${kind}里选着几处、话写到一半，去开另一份再切回来，几处和字都还在；被收掉再来，写了一半的那条连同几处找得回来`, async (rig, phone) => {
  const { file, text, ready } = KINDS[kind];
  await three(rig);
  await rig.put(file, text);
  const side = rig.side({ phone });
  await side.chat(file);
  const a = await front(side, file);
  await ready(a);
  const awayAndHome = async () => {
    await side.chat(WEEK);
    await front(side, WEEK);
    await sleep(300);
    await side.pick(file);
    assert.equal(await front(side, file), a, '还是原来那一页');
    await sleep(300);
  };
  await MANY[kind].gather(a);
  await says(a, 2, '点了两处');
  await awayAndHome();
  await says(a, 2, '切回来');
  await a.click(`${PICKBAR} [data-id="pick-say"]`);
  await until('卡片上两行', async () => await lines(a) === 2);
  await until('光标在里面', async () => await typed(a) === '');
  await a.page.insert('这几处一起');
  await until('写进去了', async () => await typed(a) === '这几处一起');
  await awayAndHome();
  assert.deepEqual([await typed(a), await lines(a)], ['这几处一起', 2], '切回来，写着的还开着');
  await a.click('[data-place-add]');
  await sleep(450);
  await MANY[kind].more(a);
  await says(a, 3, '又加一处');
  await awayAndHome();
  await says(a, 3, '加到一半切回来');
  await a.shot(`many-${file.split('.')[0]}-${phone ? 'ios' : 'mac'}`);
  await side.pick(WEEK);
  await front(side, WEEK);
  await side.pressure();
  await side.pick(file);
  const b = await front(side, file);
  assert.notEqual(b, a, '收掉了，重来的一页');
  await ready(b);
  if (await typed(b) === null) await (MANY[kind].parked ?? ((p) => p.click('[data-comment-parked], [data-mark="parked"]')))(b);
  await until('找回来还是三处和那句话', async () => await typed(b) === '这几处一起' && await lines(b) === 3);
  await b.shot(`many-back-${file.split('.')[0]}-${phone ? 'ios' : 'mac'}`);
  await b.click('[data-cds-part=keep]');
  const { id } = await rig.plugin.buffer.open({ session: rig.SESSION, path: file });
  const thread = await until('记下了', async () => (await rig.plugin.comments.list(id)).threads[0]);
  assert.equal(thread.messages[0].text, '这几处一起');
  assert.deepEqual([await faults(a).catch(() => []), await faults(b)], [[], []]);
});

/** 看到别处去：卡片开着也滚得动。 */
const away = async (p, kind) => {
  if (kind === '网页') await p.inside('void scrollTo({ top: 0, behavior: "instant" })');
  else if (kind === '白板') await wheel(p, 200);
  else await p.ev(`void (document.querySelector('.md-page > .md-preview').scrollTop = 0)`);
};

for (const [kind, spot] of [['白板', 'element=e4'], ['文档', '尾巴'], ['网页', 'join']]) step(`标签：${kind}里选着几处、写着一句，又点一次带「#」的链接：滚到那一处，几处、字、光标所在的卡片都不动；Esc 只退一层`, async (rig, phone) => {
  const { file, text, ready, at: spotAt } = KINDS[kind];
  await three(rig);
  await rig.put(file, kind === '文档' ? text.replace('第 90 段', '## 尾巴\n\n第 90 段') : text);
  await rig.put(WEEK, long('周报').replace('\n\n', `\n\n[去看计划](${file}#${spot})\n\n`));
  const side = rig.side({ phone });
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  await side.chat(file);
  const there = await front(side, file);
  await ready(there);
  await MANY[kind].gather(there);
  await says(there, 2, '点了两处');
  /** 先看着别处，再从周报那条链接过来。 */
  const again = async (what) => {
    await away(there, kind);
    await sleep(300);
    const was = await spotAt(there);
    await side.pick(WEEK);
    await front(side, WEEK);
    await link(week);
    assert.equal(await goes(side, file), there, '还是那个标签');
    await until(`${what}：滚到了那一处`, async () => JSON.stringify(await spotAt(there)) !== JSON.stringify(was));
    await sleep(300);
  };
  await again('选着两处');
  await says(there, 2, '跳过来以后');
  await there.click(`${PICKBAR} [data-id="pick-say"]`);
  await until('卡片上两行', async () => await lines(there) === 2);
  await until('光标在里面', async () => await typed(there) === '');
  await there.page.insert('这两处一起');
  await again('写着一句');
  assert.deepEqual([await typed(there), await lines(there)], ['这两处一起', 2], '写着的还开着');
  await there.click('[data-place-add]');
  await sleep(450);
  await says(there, 2, '给那句话加减');
  await again('加减着');
  await says(there, 2, '还在给那句话加减');
  if (!phone) {
    await there.page.key('Escape');
    await until('退出加减', async () => !await there.has(PICKBAR));
    await until('卡片又画出来', async () => await typed(there) !== null);
    await sleep(300); // 要是一下退了两层，这时已经收了
    assert.deepEqual([await typed(there), await lines(there)], ['这两处一起', 2], 'Esc 只退出加减，那句话还开着');
  }
  await there.shot(`many-arrive-${file.split('.')[0]}-${phone ? 'ios' : 'mac'}`);
  assert.deepEqual([await faults(week), await faults(there)], [[], []]);
});

step('标签：访客的页面还是一页里换着看，从不请宿主开文件，也看不到主人开过哪几份', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  await side.chat(BOOK);
  await front(side, BOOK);
  await sleep(600);
  const asked = [];
  const guest = await rig.open(null, { phone, device: 'guest', frames: 'no', opens: (target) => void asked.push(target) });
  assert.deepEqual(await homeRows(guest), []);
  await inList(guest, WEEK);
  await at(guest, WEEK);
  await link(guest);
  await at(guest, PLAN);
  assert.deepEqual(await listed(guest), [WEEK, `${PLAN} ←`]);
  await turn(guest, WEEK);
  assert.deepEqual([asked, tabsOf(side)], [[], [BOOK]]);
  await clean(rig);
});

step('标签：没跟上的旧客户端，连着网换来换去，写的字一个不丢', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone, old: true });
  await side.chat(WEEK);
  const p = await front(side, WEEK);
  await p.write('第 1 段，', '甲乙丙');
  await p.mode('预览');
  await link(p);
  await front(side, PLAN);
  assert.deepEqual([tabsOf(side).length, side.page === p], [1, true]);
  await p.write('第 62 段，', '丁戊己');
  await side.chat(WEEK);
  await front(side, WEEK);
  await until('都存上了', async () => (await rig.disk(WEEK)).includes('甲乙丙') && (await rig.disk(PLAN)).includes('丁戊己'));
  await clean(rig);
});

// 旧格子里的字：0.2.14 在一页里换着看留下的。
const kept = (p) => p.ev(`document.querySelector('#ca-strays .ca-unsent-text')?.textContent ?? null`);
const keptRows = (p) => p.each('.ca-files-strays .ca-files-note');
const only = (name) => `「${name}」有没交上的字，只在这一页里找得回来`;
/** 照旧版那样，在 `args` 那一页里换着看：断网在计划里写一句，在账本里写一条批注不发，再被收掉。`key` 是它的那一格。 */
async function before(rig, phone, args, key) {
  const p = await rig.open(null, { args, key, phone });
  const go = (name) => (args ? into(p, name) : inList(p, name).then(() => at(p, name)));
  if (args) await at(p, WEEK);
  await go(BOOK);
  await p.mode('编辑');
  await p.remark('第 1 段，', '账本这里再核一遍', { send: false });
  await sleep(300);
  await into(p, PLAN);
  await p.mode('编辑');
  p.cut(true);
  await p.write('第 1 段，', '断网写的');
  await sleep(300);
  await p.visible(false);
  await sleep(300);
  await p.close();
}
const drafts = (p) => p.each('textarea', '(node) => node.value');

step('标签：旧格子里别的文件的字，开着周报就提；到列表里一份份打开，字都回来，回得到周报；重来还是周报', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  await before(rig, phone, { file: { path: rig.at(WEEK), name: WEEK } }, `${side.device}|${rig.SESSION}|${rig.at(WEEK)}`);
  assert.ok(!(await rig.disk(PLAN)).includes('断网写的'));
  await side.chat(WEEK);
  const week = await front(side, WEEK);
  await until('提了两份', async () => (await kept(week)) === '还有 2 份别的文件有没交上的字，只在这一页里找得回来');
  await week.shot(`strays-bar-${phone ? 'ios' : 'mac'}`);
  // 内容让到这一条下面，整页照旧正好一屏：多出一截的话，网页里滚到某处会带着外层一起滚走，顶上被盖住
  assert.deepEqual(await week.ev(`(() => { const page = document.scrollingElement; page.scrollTo(0, 500); const at = page.scrollTop; page.scrollTo(0, 0); return { over: page.scrollHeight - page.clientHeight, at }; })()`), { over: 0, at: 0 }, '挂着一条时整页不能滚');
  // 这一条一直挂着：别的提示排在它下面，看得到、点得到
  side.refuse = '主窗口已关闭';
  await link(week);
  await until('说了', async () => (await notice(week)) === '没能打开「计划」：主窗口已关闭');
  assert.deepEqual(await week.ev(`['.ca-notice-text', '[data-action="dismiss"]'].map((one) => { const box = document.querySelector('#ca-notice ' + one).getBoundingClientRect(); return Boolean(document.elementFromPoint(box.left + 8, box.top + box.height / 2)?.closest('#ca-notice')); })`), [true, true], '没被那一条盖着');
  await week.shot(`strays-notice-${phone ? 'ios' : 'mac'}`);
  await week.click('#ca-notice [data-action="dismiss"]');
  side.refuse = null;
  await week.click('#ca-strays button', '看一看');
  await until('列表里一份一行', async () => (await keptRows(week)).length === 2);
  assert.deepEqual((await keptRows(week)).sort(), [`${only('计划')}打开`, `${only('账本')}打开`].sort());
  await week.shot(`strays-list-${phone ? 'ios' : 'mac'}`);
  await week.click(`.ca-files-strays .ca-files-note:has(span:first-child):nth-child(${(await keptRows(week)).findIndex((text) => text.includes('计划')) + 1}) button`);
  await at(week, PLAN);
  await until('补交上了', async () => (await rig.disk(PLAN)).includes('断网写的'));
  await until('只剩账本', async () => (await kept(week)) === only('账本'));
  assert.deepEqual([tabsOf(side), opensOf(week)], [[WEEK], 1], '就在这一页里，没再请宿主开（那一次是上面点的链接）');
  await sleep(600);
  await side.crash(); // 重来还是参数里那一份
  const again = await front(side, WEEK);
  await until('还提着账本', async () => (await kept(again)) === only('账本'));
  await again.click('#ca-strays button', '打开');
  await at(again, BOOK);
  await again.click('[data-mark="parked"]');
  await until('批注的字回来了', async () => (await drafts(again)).includes('账本这里再核一遍'));
  assert.equal(await kept(again), null, '开着的这一份自己不提');
  if (phone) await again.ev(`void __rig.event('back', { steps: 1 })`); // iPhone 上由宿主画返回
  else await again.click('.ca-chrome .cc-back');
  await at(again, WEEK);
  await until('没发出去就还提着', async () => (await kept(again)) === only('账本'));
  await clean(rig);
});

step('标签：空标签的格子里留着的字，停在首页就提；补交完那一行没了；真没有了的写明，点「不要了」清掉', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone });
  await before(rig, phone, null, `${side.device}|null`);
  await rm(rig.at(BOOK));
  await side.blank();
  const home = await front(side, null);
  await until('两行', async () => (await keptRows(home)).length === 2);
  assert.deepEqual(await keptRows(home), [`${only('计划')}打开`, '一份打不开的文件有没交上的字：\n账本这里再核一遍不要了']);
  await home.click('.ca-files-strays button', '不要了');
  await until('只剩计划', async () => (await keptRows(home)).length === 1);
  await home.click('.ca-files-strays button', '打开');
  await at(home, PLAN);
  await until('补交上了', async () => (await rig.disk(PLAN)).includes('断网写的'));
  assert.deepEqual([tabsOf(side), await kept(home)], [['空'], null]);
  await sleep(300);
  await browse(home);
  assert.deepEqual(await keptRows(home), []);
  // 看着它的时候别处又开一份：空标签让位，没碰的字还在格子里（这里已经都交上了）
  await side.chat(WEEK);
  await front(side, WEEK);
  assert.deepEqual(tabsOf(side), [WEEK]);
  await clean(rig);
});

step('标签：没跟上的旧客户端断着网写字、被收掉：换了参数的那一格里看不见，周报那一格重新载入以后有一行找得回来', async (rig, phone) => {
  await three(rig);
  const side = rig.side({ phone, old: true });
  await side.chat(WEEK);
  const p = await front(side, WEEK);
  await side.chat(PLAN);
  await front(side, PLAN);
  assert.equal(side.page, p, '同一页里换过去');
  await p.mode('编辑');
  p.cut(true);
  await p.write('第 1 段，', '断网写的');
  await sleep(300);
  await side.crash();
  const other = await front(side, PLAN);
  await sleep(500);
  assert.ok(!(await rig.disk(PLAN)).includes('断网写的') && (await other.ev(`document.body.innerText.includes('断网写的')`)) === false, '换了一格，这里看不见');
  await side.chat(WEEK);
  await front(side, WEEK);
  assert.equal(await kept(other), null);
  await side.crash();
  const week = await front(side, WEEK);
  await until('有一行', async () => (await kept(week)) === only('计划'));
  await week.click('#ca-strays button', '打开');
  await at(week, PLAN);
  await until('字回来了', async () => (await rig.disk(PLAN)).includes('断网写的'));
  await clean(rig);
});

// ---- 重来听谁的 ----

for (const order of ['先甲后乙', '先乙后甲']) step(`重来：两页各开一份，${order}；丢掉再来各是各的，人点了别的听新的`, async (rig, phone) => {
  await files(rig);
  const names = order === '先甲后乙' ? ['甲.md', '乙.board.json'] : ['乙.board.json', '甲.md'];
  const pages = [];
  for (const name of names) {
    const p = await rig.open(name, { phone });
    await at(p, name);
    await into(p, '丙.html');
    pages.push(p);
  }
  await turn(pages[0], names[0]);
  await sleep(600);
  const a = await rig.again(pages[0]);
  await at(a, names[0]);
  await sleep(900); // 它安顿好了，另一页才来：下面接手的是最近用过的那个，得分得出先后
  const b = await rig.again(pages[1]);
  await at(b, '丙.html');
  const list = async (p) => (await listed(p)).map((row) => row.split(' ')[0]);
  assert.deepEqual([await list(a), await list(b)], [[names[0], '丙.html'], [names[0], '丙.html', names[1]]], '后开的那页头一次开，接着前一页的名单');
  // 先开后丢：又开了一页，它接手的是最近用过的那个；甲那页丢了再来还是自己的
  const c = await rig.open(names[1], { phone });
  await at(c, names[1]);
  const d = await rig.again(a);
  await at(d, names[0]);
  await sleep(300);
  assert.equal(await b.path(), '丙.html', '被接手的那一页不动');
  // 先换参数后丢：换了就算数
  d.go(names[1]);
  await at(d, names[1]);
  await sleep(600);
  const e = await rig.again(d);
  await at(e, names[1]);
  // 先丢后换参数：听新的
  await e.close();
  const f = await rig.open('丙.html', { phone });
  await at(f, '丙.html');
  assert.deepEqual((await Promise.all([b, c, f].map((p) => p.errors()))).flat(), []);
});

step('重来：宿主不说第几次打开的，带着文件就听它带的，名单还在；没带文件的到首页，名单也在', async (rig, phone) => {
  await files(rig);
  const a = await rig.open('甲.md', { phone, bare: true });
  await at(a, '甲.md');
  a.go('丙.html');
  await at(a, '丙.html');
  await turn(a, '甲.md');
  await sleep(600);
  const b = await rig.again(a);
  await at(b, '丙.html');
  assert.deepEqual(await listed(b), ['甲.md', '丙.html ←']);
  await turn(b, '甲.md');
  await sleep(600);
  await b.close();
  const c = await rig.open(null, { phone, bare: true });
  assert.deepEqual([await c.home(), await homeRows(c)], [true, ['甲.md', '丙.html']]);
  assert.deepEqual(await c.errors(), []);
});

// ---- 随机混着来 ----

/** 图上写着的字，从模块那边看。 */
const words = async (rig) => {
  const { id } = await rig.plugin.buffer.open({ session: rig.SESSION, path: PICTURE });
  return (await rig.plugin.buffer.snapshot(id)).documents.map(({ data }) => data.text?.t ?? '').join('\n');
};

const [from, to] = (process.argv.find((arg) => arg.startsWith('--seeds='))?.slice(8) ?? '1-2').split('-').map(Number);
const ROUNDS = Number(process.argv.find((arg) => arg.startsWith('--rounds='))?.slice(9) ?? 40);
for (let seed = from; seed <= (to ?? from); seed += 1) step(`随机：三页混着写、换、去掉、丢、藏、断网、撤重、模块重启（种子 ${seed}）`, async (rig, phone) => {
  let state = seed;
  const roll = (n) => (state = (state * 1103515245 + 12345) % 2147483648, Math.floor(state / 65536) % n);
  const texts = ['甲.md', '另一份.md', '第三份.md'];
  const names = [...texts, PICTURE]; // 混一张小图：每回都要真的切块、合成，大的太慢
  for (const name of texts) await rig.put(name, long(name.slice(0, -3)));
  await rig.put(PICTURE, PHOTO);
  const kindOf = (name) => (name === PICTURE ? '图片' : '文档');
  const pages = [];
  for (const [i, name] of texts.entries()) pages.push(await rig.open(name, { device: `mac-${i}` })); // 没交上的字按页分格：那是宿主管的
  // 后开的一页接手同一种设备上最近的画面；先开的那页动一下，就另领一个自己的（没动过就被丢，回来的是合起来的名单）。
  for (const p of pages) {
    await wheel(p, 300);
    await sleep(900);
  }
  const said = [];
  // 已知局限：宿主原地换过参数、断着网写、这时页面被收掉，字留在按旧参数分的那一格里，新开的一页看不到。只有这一种许它没有。
  const stranded = new Set();
  // 断着网写的，回来补交时和别处改的撞在同一处：不硬写，原话留在这一页的格子里给人看。
  const kept = (key, word) => (rig.slots.get(key)?.unsent ?? []).some(({ stuck }) => stuck?.words.some((one) => one.includes(word)));
  const log = [];
  const cut = new Set();
  const hidden = new Set();
  const paths = async (p) => {
    const rows = (await listed(p)).map((row) => row.split(' ')[0]);
    await layer(p, false);
    return rows;
  };
  const calm = (p) => until('存上', async () => /^已保存/.test(await p.status()), 20_000);
  try {
    for (let k = 0; k < ROUNDS; k += 1) {
      const i = roll(3);
      const p = pages[i];
      const what = ['写', '写', '写', '写', '换', '换', '去掉', '丢', '丢', '断', '连', '藏', '撤重', '重启'][roll(14)];
      const here = await p.path();
      log.push(`${k}${what}@${i}`);
      if (what === '写' && here === PICTURE) {
        // 图上加一行字，再挪开一点看。
        await p.page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 400, y: 380, deltaX: 0, deltaY: -40, modifiers: 4 });
        const word = `〔${k}〕`;
        await p.ev(`(void ${DESK}.act({ do: 'add', layer: ${DESK}.newId('text'), data: { kind: 'text', name: '字', at: [${100 + roll(600)}, ${100 + roll(400)}], text: { t: ${JSON.stringify(word)}, size: 40, weight: 700, color: '#fff6e6', align: 'left', line: 1.2 } } }), null)`);
        said.push([word, here]);
        await sleep(roll(3) * 400);
        if (cut.has(i)) {
          await sleep(1500);
          assert.ok(!/^已保存/.test(await p.status()), '断着网写的，说得出没存上');
        }
      } else if (what === '写') {
        await p.mode('编辑');
        await wheel(p, (roll(5) - 1) * 300);
        await still(p, '文档');
        const line = await p.ev(`[...document.querySelectorAll('.md-page > .md-source .cm-line')].map((one) => [one.textContent, one.getBoundingClientRect().top]).filter(([text, top]) => /^第 \\d\\d? 段，/.test(text) && top > 140 && top < 600).map(([text]) => /^第 \\d+ 段，/.exec(text)[0])[${roll(4)}]`);
        const word = `〔${k}〕`;
        await p.write(line, word);
        said.push([word, here]);
        await sleep(roll(3) * 400);
        if (cut.has(i)) {
          await sleep(1500);
          assert.ok(!/^已保存/.test(await p.status()), '断着网写的，说得出没存上');
        }
      } else if (what === '换' && !cut.has(i)) {
        await calm(p);
        const next = names[roll(4)];
        const mine = await paths(p);
        if (next !== here && mine.includes(next) && roll(2)) await turn(p, next);
        else if (next !== here) p.go(next);
        await at(p, next);
      } else if (what === '去掉' && !cut.has(i)) {
        await calm(p);
        const mine = await paths(p);
        if (mine.length < 2) continue;
        const gone = mine[roll(mine.length)];
        const after = mine.filter((name) => name !== gone);
        await takeOff(p, gone);
        await at(p, gone === here ? mine[mine.indexOf(gone) + 1] ?? after.at(-1) : here);
        assert.deepEqual(await paths(p), after.length > 1 ? after : []);
      } else if (what === '丢') {
        const mine = await paths(p);
        const reached = !cut.has(i) && live(p); // 网刚好、还没重新连上的，停在哪可能没报到
        await sleep(900);
        const kind = kindOf(here);
        const place = !reached ? null : await still(p, kind);
        const how = await KINDS[kind].how?.(p);
        const cell = (args) => JSON.stringify(rig.slots.get(`${p.device}|${JSON.stringify(args)}`) ?? null);
        if (p.key !== `${p.device}|${JSON.stringify(p.args)}`) for (const [word] of said) if ((cut.has(i) || kept(p.key, word)) && JSON.stringify(rig.slots.get(p.key) ?? null).includes(word) && !cell(p.args).includes(word)) stranded.add(word);
        // 宿主原地换过参数的，按新参数分的那一格里没有它的编号：分不清是不是人又点的，开带来的那一份，名单还在。
        const sure = JSON.parse(cell(p.args))?.page;
        const next = sure ? here : p.args.path;
        const rows = mine.length > 0 ? mine : [here];
        const all = rows.includes(next) ? rows : [...rows, next];
        pages[i] = await rig.again(p, { device: p.device });
        cut.delete(i);
        hidden.delete(i);
        await at(pages[i], next);
        assert.deepEqual(await paths(pages[i]), all.length > 1 ? all : [], '重来还是那几份');
        if (place && next === here) {
          await stands(pages[i], kind, place, '重来停在原处');
          assert.equal(await KINDS[kind].how?.(pages[i]), how);
        }
      } else if (what === '断') {
        p.cut(true);
        cut.add(i);
      } else if (what === '连' && cut.has(i)) {
        p.cut(false);
        cut.delete(i);
      } else if (what === '藏') {
        const yes = !hidden.has(i);
        hidden[yes ? 'add' : 'delete'](i);
        await p.ev(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => '${yes ? 'hidden' : 'visible'}' }); document.dispatchEvent(new Event('visibilitychange')); })()`);
        await p.visible(!yes);
      } else if (what === '撤重') {
        await p.undo();
        await p.redo();
      } else if (what === '重启') await rig.restart(400);
    }
    for (const i of cut) pages[i].cut(false);
    for (const p of pages) await calm(p);
    await until('每句恰好一次', async () => {
      const found = Object.fromEntries(await Promise.all(names.map(async (name) => [name, name === PICTURE ? await words(rig) : await rig.disk(name)])));
      const wrong = said.map(([word, name]) => [word, name, ...names.map((one) => found[one].split(word).length - 1)]).filter(([word, name, ...counts]) => counts.some((count, n) => count !== (names[n] === name ? 1 : 0) && !(count === 0 && (stranded.has(word) || pages.some((p) => kept(p.key, word))))));
      if (wrong.length > 0) throw new Error(JSON.stringify(wrong));
      return true;
    }, 15_000);
    // 没进文件的那几句，打开那一份就看得到。
    for (const p of pages) for (const [word, name] of said) {
      if (!kept(p.key, word)) continue;
      if (await p.path() !== name) p.go(name);
      await at(p, name);
      await until(`顶上摆着没合进去的${word}`, () => p.ev(`[...document.querySelectorAll('#ca-unsent')].some((bar) => bar.getClientRects().length > 0 && bar.querySelector('.ca-unsent-words').textContent.includes(${JSON.stringify(word)}))`));
    }
  } catch (error) {
    throw new Error(`${error.message}\n经过：${log.join(' ')}`, { cause: error });
  }
});

/**
 * 会管标签的假宿主上随便走：从各处开、关标签、收掉、重来、App 重启、断网写字、连上、停在列表上、打开旧格子里的字、换会话、访客。每一步后查六条：
 * 写过的字在文件里或在找得回来的格子里（App 重启、两个会话的空标签后存盖前存除外）；一份文件最多一个标签；单份页里始终是参数里那一份（人点了「打开」的除外）；
 * 重来不跳、不换；访客的页面从不请宿主开文件；助手指着没在眼前的那几份，眼前的页一定亮着，助手听到的也是没在眼前，都看过了就不亮。走完连上网，把格子一个个打开、照那几行补交，字都要到文件里。
 */
const met = { 打开旧字: 0, 让位: 0, 盖掉: 0, 重启丢的: 0, 断网写: 0, 补回: 0, 对不上: 0, 指着亮: 0, 指眼前: 0, 指没开过的: 0 };
for (let seed = from; seed <= (to ?? from); seed += 1) step(`标签随机：开、关、收掉、断网、重启、旧格子里的字、换会话（种子 ${seed}）`, async (rig, phone) => {
  let state = seed * 7919;
  const roll = (n) => (state = (state * 1103515245 + 12345) % 2147483648, Math.floor(state / 65536) % n);
  await three(rig);
  const names = [WEEK, PLAN, BOOK];
  const side = rig.side({ phone, keep: 2 });
  const TWO = 'multi-session-2';
  const blankKey = `${side.device}|null`;
  // 旧版留下的：一半种子留在周报那一格，一半留在空标签那一格。
  await before(rig, phone, seed % 2 ? { file: { path: rig.at(WEEK), name: WEEK } } : null, seed % 2 ? `${side.device}|${rig.SESSION}|${rig.at(WEEK)}` : blankKey);
  const said = [['断网写的', PLAN]];
  const lost = new Set(); // 除外的两种
  const guestAsked = [];
  const guest = await rig.open(null, { phone, device: 'guest', frames: 'no', opens: (target) => void guestAsked.push(target) });
  const log = [];
  // 每一页自己记着：visit 点了「打开」看着的，listing 换成了列表
  const cells = () => JSON.stringify([...rig.slots.entries()]);
  const pageName = async (p) => ((await p.home()) ? null : p.path());
  const own = () => { const { page } = side; return page?.args?.file ? basename(page.args.file.path) : null; };
  const missing = async () => {
    const disk = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await rig.disk(name)])));
    const all = cells();
    return said.filter(([word, name]) => !lost.has(word) && !disk[name].includes(word) && !all.includes(word)).map(([word]) => word);
  };
  const ready = async () => { await side.settled(); if (side.page) await until('这一页好了', async () => (await side.page.home()) || (await side.page.done())); };
  const openRow = async (p) => {
    if (!await p.home()) {
      if (await p.has('#ca-strays button', '看一看')) {
        await p.click('#ca-strays button', '看一看');
        await until('到列表', p.home);
        Object.assign(p, { visit: null, listing: true });
        await until('列出来了', async () => (await keptRows(p)).length > 0);
      } else if (await p.has('#ca-strays button', '打开')) await p.click('#ca-strays button', '打开');
      else return false;
    }
    if (await p.home()) {
      if (!await p.has('.ca-files-strays button', '打开')) return false;
      await p.click('.ca-files-strays button', '打开');
    }
    // 正换着的那一瞬名字是空的，不算
    const visit = await until('在这里打开了', async () => { const now = await p.path(); return !(await p.home()) && await p.done() && now !== (p.visit ?? own()) && now; });
    Object.assign(p, { visit, listing: false });
    met.打开旧字 += 1;
    return true;
  };
  const online = (p) => p && !p.offline;
  const ever = new Set(seed % 2 ? names : [PLAN, BOOK]); // 这个会话开过的，旧版那一页里的也算
  const lit = new Set(); // 指着、人一定还没看过的
  const loose = new Set(); // 指着时在眼前、后来到过眼前的：看没看过不去猜
  let guestAt = null;
  let settledBy = Date.now() + 10_500; // 没说一声就没了、断了网的页，十秒以内还算开着
  const passed = (name) => { if (name) ever.add(name); if (lit.delete(name)) loose.add(name); };
  const dotted = async (p) => ((await p.home()) ? (await homeLeads(p)).length > 0 : nameDot(p));
  try {
    for (let k = 0; k < ROUNDS; k += 1) {
      const p = side.page;
      const what = ['开', '开', '开', '链接', '列表', '列表', '写', '写', '写', '写', '断', '连', '关', '点标签', '收掉', '重来', '重来', '旧字', '旧字', '旧字', '空', '换会话', '重启', '访客', '指', '指', '指', '指'][roll(28)];
      const name = names[roll(3)];
      log.push(`${k}${what}${p?.visit ? `（看着${p.visit}）` : ''}`);
      if (what === '重启' && roll(3)) continue;
      const doing = p && !(await p.home());
      if (what === '开' || !p) {
        // 从聊天里点。看着的那一页没存上的字还在，换参数要先问的，不在这里考：断着网的先收掉。
        if (own() === null && p?.visit) met.让位 += 1;
        const there = side.pageOf(name);
        if (there) there.cut(false);
        if (there && await there.done() && !(await there.home())) await until('先存上', async () => /^已保存/.test(await there.status()), 20_000);
        await side.chat(name);
        if (there) Object.assign(there, { visit: null, listing: false });
      } else if (what === '链接' && doing && online(p) && await p.path() === WEEK) {
        await p.mode('预览');
        if (!(await p.each('.md-preview a')).some((text) => text.includes('去看计划'))) continue;
        await link(p);
        const there = side.pageOf(PLAN);
        await until('计划到眼前', async () => { await side.settled(); return own() === PLAN; });
        if (there) Object.assign(there, { visit: null, listing: false });
      } else if (what === '列表' && online(p)) {
        if (doing) {
          if (!/^已保存/.test(await p.status())) continue;
          await browse(p);
          Object.assign(p, { visit: null, listing: true });
        }
        const target = roll(2) ? name : null;
        if (target && target !== own()) {
          const was = own(), there = side.pageOf(target);
          await until('列出来了', async () => (await p.each(`#ca-entry button[data-path="${target}"]`)).length > 0);
          await inList(p, target);
          await until('开到眼前', async () => { await side.settled(); return own() === target; });
          if (was) await until('列表回到自己那一份', async () => p.gone || (await pageName(p)) === was);
          for (const one of [p, there]) if (one) Object.assign(one, { visit: null, listing: false });
        }
      } else if (what === '写' && doing) {
        await p.mode('编辑');
        const here = await p.path();
        const line = await p.ev(`[...document.querySelectorAll('.md-page > .md-source .cm-line')].map((one) => [one.textContent, one.getBoundingClientRect().top]).filter(([text, top]) => /^第 (?!90 )\\d+ 段，/.test(text) && !text.includes('〔') && top > 140 && top < 600).map(([text]) => /^第 \\d+ 段，/.exec(text)[0])[0] ?? null`);
        if (!line) continue;
        const word = `〔${k}〕`;
        if (roll(3) === 0) { p.cut(true); settledBy = Date.now() + 10_500; }
        await p.write(line, word);
        said.push([word, here]);
        if (p.offline) met.断网写 += 1;
        await sleep(200);
        if (!p.offline) await until('存上', async () => /^已保存/.test(await p.status()), 20_000);
      } else if (what === '断' && doing) { p.cut(true); settledBy = Date.now() + 10_500; }
      else if (what === '连') p.cut(false);
      else if (what === '关') {
        await side.close(own());
      } else if (what === '点标签') {
        const [one] = side.tabs.slice(roll(side.tabs.length));
        await side.pick(one === null ? null : basename(one));
        await ready();
        // 手机上从标题菜单切回来的，碰一下才知道人在这一页。
        if (phone) await side.page.ev(`void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }))`);
      } else if (what === '收掉') await side.pressure();
      else if (what === '重来') {
        const place = doing && online(p) && !p.visit ? await still(p, '文档') : null;
        const editing = place && await p.ev(`document.querySelector('.md-preview').hidden`);
        await sleep(700);
        await side.crash();
        settledBy = Date.now() + 10_500;
        await ready();
        if (place && !editing) await stands(side.page, '文档', place, '重来不跳');
      } else if (what === '旧字') {
        if (!p.visit && roll(2)) {
          await (seed % 2 ? side.chat(WEEK) : side.blank()); // 旧字多半留在这一格
          await ready();
          if (seed % 2) { Object.assign(side.page, { visit: null, listing: false }); passed(WEEK); }
          await sleep(400);
        }
        const now = side.page;
        if (online(now) && (await now.home() || /^已保存/.test(await now.status()))) await openRow(now);
      } else if (what === '空') {
        await side.blank();
      } else if (what === '换会话') {
        // 另一个会话的空标签也写一句：两边共用一格，后存的盖掉前面的。
        const mine = side.session;
        const was = cells();
        await side.go(TWO);
        await side.blank();
        await ready();
        const other = side.page;
        if (roll(2)) other.ev(`void window.coda.setState({ unsent: [], words: [{ key: 'ca-drafts:["${TWO}","x"]', text: '别的会话的', at: Date.now() }] })`);
        await sleep(150);
        for (const [word] of said) if (was.includes(word) && !cells().includes(word) && !lost.has(word) && !(await Promise.all(names.map(rig.disk))).some((text) => text.includes(word))) { lost.add(word); met.盖掉 += 1; }
        await side.go(mine);
      } else if (what === '重启') {
        await side.restart();
        settledBy = Date.now() + 10_500;
        for (const word of await missing()) { lost.add(word); met.重启丢的 += 1; }
      } else if (what === '访客') {
        if (await guest.home()) await inList(guest, name);
        else await into(guest, name);
        await at(guest, name);
        guestAt = name;
        passed(name);
      } else if (what === '指' && online(p)) {
        await sleep(Math.max(phone ? 2300 : 700, settledBy - Date.now())); // 刚切过来的那一页先报到
        const front = await pageName(p);
        const { shown, message } = await pointAt(rig, name, '第 90 段', `看 ${k}`);
        if (name === front || name === guestAt) {
          assert.equal(shown, true, `${name} 在眼前：${message}`);
          lit.delete(name);
          loose.add(name);
          met.指眼前 += 1;
        } else {
          assert.equal(shown, false, `${name} 没在眼前，眼前是 ${front}：${message}`);
          assert.equal(message.includes('已经给它亮了个点'), ever.has(name), `${name}：${message}`);
          if (ever.has(name)) { lit.add(name); loose.delete(name); met.指着亮 += 1; } else met.指没开过的 += 1;
        }
      }
      await ready();
      await sleep(120);
      // 6
      if (side.page) {
        const front = await pageName(side.page);
        passed(front);
        if (online(side.page) && (lit.size > 0 || loose.size === 0)) await until(`${lit.size > 0 ? '亮着' : '不亮'}（${[...lit]}）`, async () => (await dotted(side.page)) === lit.size > 0, 9000);
      }
      // 1（模块收下了、正往文件里写的那一会儿两边都没有，等它一下）
      await until('写过的字都找得到', async () => { const none = await missing(); if (none.length > 0) throw new Error(`哪儿都没有：${none}`); return true; }, 3000);
      // 2
      assert.equal(new Set(side.tabs).size, side.tabs.length, `一份多个标签：${side.tabs}`);
      // 3、4
      if (side.page) {
        const now = await pageName(side.page);
        const { visit, listing } = side.page;
        assert.ok(now === null ? listing || (own() === null && !visit) : now === (visit ?? own()), `眼前是 ${now}，参数里是 ${own()}，点了打开的是 ${visit}`);
      }
      // 5
      assert.deepEqual(guestAsked, []);
      assert.deepEqual(side.page ? await faults(side.page) : [], []);
    }
    // 走完：连上网，格子一个个打开，照那几行补交。
    for (const p of rig.pages.values()) if (!p.gone) p.cut(false);
    const left = async () => {
      const disk = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await rig.disk(name)])));
      return said.filter(([word, name]) => !lost.has(word) && !disk[name].includes(word)).map(([word]) => word);
    };
    // 旁边的字后来也改过、对不上的：没写进去，留着给人看原话，也算找得回来。
    const stuck = () => JSON.stringify([...rig.slots.values()].flatMap((one) => one?.unsent ?? []).filter((one) => one.stuck));
    met.补回 += (await left()).length;
    for (const name of [null, ...names]) {
      if (name === null) await side.blank();
      else await side.chat(name);
      if (side.page) Object.assign(side.page, { visit: null, listing: false });
      await ready();
      for (let n = 0; n < 6; n += 1) {
        await sleep(600);
        if (!await openRow(side.page)) break;
        await until('补交停了', async () => /^已保存/.test(await side.page.status()));
      }
    }
    await until('都到了文件里', async () => { const held = stuck(), wrong = (await left()).filter((word) => !held.includes(word)); if (wrong.length > 0) throw new Error(JSON.stringify(wrong)); return true; });
    met.对不上 += (await left()).length;
    const texts = await Promise.all(names.map(rig.disk));
    for (const [word, name] of said) assert.ok(texts.every((text, n) => text.split(word).length - 1 <= (names[n] === name ? 1 : 0)), `「${word}」写了两遍，或写进了别的文件`);
  } catch (error) {
    console.log(`格子：${cells().slice(0, 8000)}`);
    throw new Error(`${error.message}\n经过：${log.join(' ')}`, { cause: error });
  }
  console.log(`  走到过：${JSON.stringify(met)}`);
});

let bad = 0;
let ran = 0;
for (const phone of PHONES) for (const [name, run] of steps) {
  if (!name.startsWith(ONLY) || (phone && /^(键盘|随机)/.test(name))) continue;
  ran += 1;
  const began = Date.now();
  const rig = await createRig();
  const label = `${phone ? 'iPhone' : 'Mac'} ${name}`;
  let timer;
  try {
    await Promise.race([run(rig, phone), new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('这一步超过 120 秒')), 120_000); })]);
    console.log(`✓ ${label}（${Math.round((Date.now() - began) / 1000)} 秒）`);
  } catch (error) {
    bad += 1;
    console.log(`✗ ${label}\n${error.stack}`);
    for (const p of rig.pages.values()) if (!p.gone) await p.shot(`fail-${name.slice(0, 8)}-${phone ? 'ios' : 'mac'}-${p.n}`).catch(() => {});
  }
  clearTimeout(timer);
  await rig.close().catch((error) => console.log('收尾：', error.message));
}
console.log(`${ran - bad} 项通过，${bad} 项不通过`);
process.exit(bad || ran === 0 ? 1 : 0);
