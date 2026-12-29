// 同一个会话里多开的测试台：真的模块、真的页面，浏览器里一次开几页（台子在 several-rig.mjs）。
//   node scripts/harness-several.mjs                 全部
//   node scripts/harness-several.mjs --only=位置      只跑名字以它开头的
//   node scripts/harness-several.mjs --mac | --ios    只跑一种大小
//   node scripts/harness-several.mjs --only=随机 --seeds=1-8 --rounds=60   随机混着来，换种子、换轮数
// 截图在 .cache/harness-several/，没过的叫 fail-….png。
import assert from 'node:assert/strict';
import { appendFile, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { samplePage } from './html-sample.mjs';
import { ALL, createRig, sleep, until } from './several-rig.mjs';

const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7) ?? '';
const PHONES = process.argv.includes('--mac') ? [false] : process.argv.includes('--ios') ? [true] : [false, true];
const BOARD = await readFile(new URL('../plugin/fixtures/sample.board.json', import.meta.url), 'utf8');
const long = (name, last = '') => `# ${name}\n\n${Array.from({ length: 120 }, (_, i) => `第 ${i} 段，${name}里说一点事情，凑够一行的长度，再长一点。\n`).join('\n')}${last}`;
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
    move: (p) => p.inside('void scrollTo({ top: 420, behavior: "instant" })'),
    at: async (p) => [await p.inside('scrollY')],
    ready: (p) => until('网页在跑', async () => (await p.ev('window.__codaArtifacts.desk?.page?.state?.()'))?.how === 'running', 25_000),
    edit: (rig) => rig.agent('丙.html', '离城一个小时', '离城半个小时'),
    old: async (p) => (await p.inside('document.body.innerText')).includes('离城一个小时'),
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
    if (kind === '网页') await stands(b, kind, next, '换回来停在原处');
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
const SPOT = { 文档: '第 90 段', 白板: 'e8', 网页: '离城一个小时' };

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
  const others = Object.values(KINDS).filter((other) => other !== one).map((other) => other.file);
  step(`名单：${kind}和另外两份开着，来回换停在原处；助手指着没在眼前的亮小点，点过去看得到；去掉`, async (rig, phone) => {
    await files(rig);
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
    if (kind === '网页') await stands(a, kind, was, '换回来停在原处');
    else assert.ok(near((await still(a, kind))[0], was[0], kind === '文档' ? 1 : one.by), `换回来还在那儿：${JSON.stringify([was, await one.at(a)])}`);
    assert.equal((await a.each(LAYER)).length, 0, '点过就收起');
    // 指着没在眼前的
    await turn(a, others[0]);
    await sleep(800);
    const answer = await rig.artifact('point', { file: one.file, at: SPOT[kind], say: '看这里' });
    assert.deepEqual([answer.shown, answer.message], [false, '人开着它，但没在眼前，已经给它亮了个点：点过去就到你指的那一处。']);
    await until('名字旁亮点', () => nameDot(a));
    assert.deepEqual(await listed(a), [`${one.file} ●`, `${others[0]} ←`, others[1]]);
    await a.shot(`小点-${tag}`);
    await turn(a, one.file);
    await until('亮着、看得见', () => lit(a), 15_000);
    await a.shot(`点过去-${tag}`);
    await until('点灭了', async () => !await nameDot(a));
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
    await until('点灭了', async () => !await nameDot(a));
    await turn(a, other);
    await sleep(600);
    assert.ok(!await nameDot(a), '看过的不再亮');
    assert.deepEqual(await a.errors(), []);
  });
}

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
  await until('点灭了', async () => !await nameDot(a));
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

step('口子：页面里换文件都经同一个函数', async (rig, phone) => {
  await files(rig);
  await rig.put('链.md', '# 链\n\n去看[甲](甲.md)。\n');
  rig.instead.set('view/host/turn-to.mjs', 'export const oneFile = () => false;\nexport const turnTo = (target, here) => ((window.__turned ??= []).push(target.path), here(target));\n');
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
  assert.deepEqual(await a.ev('window.__turned'), ['甲.md', '乙.board.json', '甲.md', '乙.board.json', '链.md', '甲.md']);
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

const [from, to] = (process.argv.find((arg) => arg.startsWith('--seeds='))?.slice(8) ?? '1-2').split('-').map(Number);
const ROUNDS = Number(process.argv.find((arg) => arg.startsWith('--rounds='))?.slice(9) ?? 40);
for (let seed = from; seed <= (to ?? from); seed += 1) step(`随机：三页混着写、换、去掉、丢、藏、断网、撤重、模块重启（种子 ${seed}）`, async (rig, phone) => {
  let state = seed;
  const roll = (n) => (state = (state * 1103515245 + 12345) % 2147483648, Math.floor(state / 65536) % n);
  const names = ['甲.md', '另一份.md', '第三份.md'];
  for (const name of names) await rig.put(name, long(name.slice(0, -3)));
  const pages = [];
  for (const [i, name] of names.entries()) pages.push(await rig.open(name, { device: `mac-${i}` })); // 没交上的字按页分格：那是宿主管的
  // 后开的一页接手同一种设备上最近的画面；先开的那页动一下，就另领一个自己的（没动过就被丢，回来的是合起来的名单）。
  for (const p of pages) {
    await wheel(p, 300);
    await sleep(900);
  }
  const said = [];
  // 已知局限：宿主原地换过参数、断着网写、这时页面被收掉，字留在按旧参数分的那一格里，新开的一页看不到。只有这一种许它没有。
  const stranded = new Set();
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
      if (what === '写') {
        await p.mode('编辑');
        await wheel(p, (roll(5) - 1) * 300);
        await still(p, '文档');
        const line = await p.ev(`[...document.querySelectorAll('.md-page > .md-source .cm-line')].map((one) => [one.textContent, one.getBoundingClientRect().top]).filter(([text, top]) => /^第 \\d+ 段，/.test(text) && top > 140 && top < 600).map(([text]) => /^第 \\d+ 段，/.exec(text)[0])[${roll(4)}]`);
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
        const next = names[roll(3)];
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
        const place = !reached ? null : await still(p, '文档');
        const how = await KINDS.文档.how(p);
        const cell = (args) => JSON.stringify(rig.slots.get(`${p.device}|${JSON.stringify(args)}`) ?? null);
        if (cut.has(i) && p.key !== `${p.device}|${JSON.stringify(p.args)}`) for (const [word] of said) if (JSON.stringify(rig.slots.get(p.key) ?? null).includes(word) && !cell(p.args).includes(word)) stranded.add(word);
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
          await stands(pages[i], '文档', place, '重来停在原处');
          assert.equal(await KINDS.文档.how(pages[i]), how);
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
      const texts = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await rig.disk(name)])));
      const wrong = said.map(([word, name]) => [word, name, ...names.map((one) => texts[one].split(word).length - 1)]).filter(([word, name, ...counts]) => counts.some((count, n) => count !== (names[n] === name ? 1 : 0) && !(count === 0 && stranded.has(word))));
      if (wrong.length > 0) throw new Error(JSON.stringify(wrong));
      return true;
    }, 15_000);
  } catch (error) {
    throw new Error(`${error.message}\n经过：${log.join(' ')}`, { cause: error });
  }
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
