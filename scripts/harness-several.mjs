// 同一个会话里多开的测试台：真的模块、真的页面，浏览器里一次开几页（台子在 several-rig.mjs）。
//   node scripts/harness-several.mjs                 全部
//   node scripts/harness-several.mjs --only=位置      只跑名字以它开头的
//   node scripts/harness-several.mjs --mac | --ios    只跑一种大小
// 截图在 .cache/harness-several/，没过的叫 fail-….png。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { samplePage } from './html-sample.mjs';
import { createRig, sleep, until } from './several-rig.mjs';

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
    const b = await rig.again(a);
    await one.ready(b);
    await stands(b, kind, was, '重来停在原处');
    assert.equal(await one.how?.(b), how);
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
  });
}

let bad = 0;
let ran = 0;
for (const phone of PHONES) for (const [name, run] of steps) {
  if (!name.startsWith(ONLY)) continue;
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
