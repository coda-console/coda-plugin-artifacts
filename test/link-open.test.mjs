// 去哪开（view/host/capabilities/links.mjs）和返回那一串（view/host/trail.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLinks, fileAddress } from '../plugin/view/host/capabilities/links.mjs';
import { createTrail } from '../plugin/view/host/trail.mjs';
import { random } from './support/random.mjs';

const THREAD = 'coda://threads/00000000-0000-4000-8000-000000000001';

// 桥和模块的替身：记下交给它们的是什么。
function world(t, files = {}) {
  const calls = { open: [], copy: [], follow: [], asked: [] };
  const before = { window: globalThis.window, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, before));
  globalThis.window = { coda: { open: async (url) => void calls.open.push(url), copy: async (text) => void calls.copy.push(text) } };
  globalThis.fetch = async (url, init) => {
    const { path, from } = JSON.parse(init.body);
    calls.asked.push([url, path, ...(from === undefined ? [] : [from])]);
    const found = files[path];
    return found
      ? new Response(JSON.stringify(found), { status: 200 })
      : new Response(JSON.stringify({ error: { code: 'not_found', message: `没有这个文件：${path}` } }), { status: 404 });
  };
  const links = createLinks({ session: 's1', id: 'f1', path: 'docs/a.md', follow: (path, fragment, made) => void calls.follow.push([path, fragment, ...(made ? ['刚建好的'] : [])]), arrival: '二' });
  return { calls, links };
}

test('自己刚建好的一份：不先问在不在，直接去看，说明它是刚建好的', async (t) => {
  const { calls, links } = world(t);
  assert.deepEqual(await links.open({ kind: 'made', path: '照片 2.png' }), {});
  assert.deepEqual([calls.asked, calls.follow], [[], [['照片 2.png', undefined, '刚建好的']]]);
});

test('网页、Coda 地址交给桥，邮箱只复制', async (t) => {
  const { calls, links } = world(t);
  assert.deepEqual(await links.open({ kind: 'web', url: 'https://example.com/' }), {});
  assert.deepEqual(await links.open({ kind: 'coda', url: THREAD }), {});
  assert.deepEqual(await links.open({ kind: 'mail', url: 'mailto:a@example.com', address: 'a@example.com' }), { notice: '已复制邮箱' });
  assert.deepEqual(calls.open, ['https://example.com/', THREAD]);
  assert.deepEqual(calls.copy, ['a@example.com']);
  assert.deepEqual(calls.asked, []);
});

test('文件：打得开的在本页换，别的交给打开方式，就在开着的这个里只回那一处', async (t) => {
  const { calls, links } = world(t, {
    'docs/b.md': { path: 'docs/b.md', absolute: '/ws/docs/b.md', format: 'markdown' },
    'docs/a.md': { path: 'docs/a.md', absolute: '/ws/docs/a.md', format: 'markdown' },
    'docs/计 划#1.pdf': { path: 'docs/计 划#1.pdf', absolute: '/ws/docs/计 划#1.pdf', format: null },
  });
  assert.deepEqual(await links.open({ kind: 'file', path: 'docs/b.md', fragment: 'L3' }), {});
  assert.deepEqual(await links.open({ kind: 'file', path: 'docs/a.md', fragment: '二' }), { here: '二' });
  assert.deepEqual(await links.open({ kind: 'file', path: 'docs/a.md' }), {});
  assert.deepEqual(await links.open({ kind: 'file', path: 'docs/计 划#1.pdf', fragment: 'L12' }), {});
  assert.deepEqual(calls.follow, [['docs/b.md', 'L3']]);
  assert.deepEqual(calls.open, ['file:///ws/docs/%E8%AE%A1%20%E5%88%92%231.pdf#L12']);
  assert.equal(calls.asked[0][0], 'coda-view://service/boards/link');
  await assert.rejects(links.open({ kind: 'file', path: 'docs/none.md' }), /没有这个文件：docs\/none\.md/);
  await assert.rejects(links.open(undefined), /只能打开网页地址/);
});

test('绝对路径（上传目录里的文档拼出来的）另带「从哪份点的」，相对路径不带', async (t) => {
  const { calls, links } = world(t, { '/up/b.md': { path: '/up/b.md', absolute: '/up/b.md', format: 'markdown' }, 'docs/b.md': { path: 'docs/b.md', absolute: '/ws/docs/b.md', format: 'markdown' } });
  await links.open({ kind: 'file', path: '/up/b.md' });
  await links.open({ kind: 'file', path: 'docs/b.md' });
  assert.deepEqual(calls.asked.map(([, ...rest]) => rest), [['/up/b.md', 'f1'], ['docs/b.md']]);
  assert.deepEqual(calls.follow, [['/up/b.md', undefined], ['docs/b.md', undefined]]);
});

test('开着的这一份又被点到某一处：编辑器订上了就交给它，还没订上就当作打开时要到的', (t) => {
  const early = world(t).links;
  early.arrive('L9');
  assert.equal(early.arrival(), 'L9', '盖过打开时记下的那一处');
  const { links } = world(t);
  const got = [];
  const off = links.onArrival((at) => got.push(at));
  links.arrive('L3');
  links.arrive('L3');
  off();
  links.arrive('L4');
  assert.deepEqual(got, ['L3', 'L3']);
});

test('file:// 地址逐段编码', () => {
  assert.equal(fileAddress('/a b/c?.md', undefined), 'file:///a%20b/c%3F.md');
  assert.equal(fileAddress('/x.txt', 'L2-4'), 'file:///x.txt#L2-4');
  assert.equal(fileAddress('/x.txt', '二 三'), 'file:///x.txt#%E4%BA%8C%20%E4%B8%89');
});

test('要到的那一处只给一次', (t) => {
  const { links } = world(t);
  assert.equal(links.path, 'docs/a.md');
  assert.equal(links.arrival(), '二');
  assert.equal(links.arrival(), undefined);
});

test('返回那一串：真换过去才记，退回原来的、人自己换的照规矩来', () => {
  const trail = createTrail();
  const follow = (from, fragment) => ({ kind: 'follow', from: { path: from, name: from }, fragment });
  assert.equal(trail.arrived('a', undefined, undefined), undefined);
  assert.equal(trail.arrived('b', follow('a', 'x'), 'b'), 'x');
  assert.equal(trail.arrived('b', follow('b'), 'gone'), undefined); // 打不开退回 b：不记
  assert.equal(trail.arrived('c', follow('b'), 'c'), undefined);
  assert.equal(trail.arrived('a', follow('c'), 'a'), undefined);
  assert.equal(trail.arrived('b', follow('a'), 'b'), undefined);
  assert.deepEqual(trail.list().map((one) => one.path), ['a', 'b', 'c', 'a']);
  const two = trail.back(2);
  assert.deepEqual(two, { path: 'c', via: { kind: 'back', length: 2 } });
  assert.equal(trail.list().length, 4, '换成了才动');
  trail.arrived('c', two.via, 'c');
  assert.deepEqual(trail.list().map((one) => one.path), ['a', 'b']);
  trail.arrived('c', undefined, 'gone'); // 人从名字那一层换，没换成：照旧
  assert.equal(trail.list().length, 2);
  trail.arrived('z', undefined, 'z');
  assert.deepEqual(trail.list(), []);
  assert.equal(trail.back(), null);
});

test('返回那一串：随机操作和笨办法比', () => {
  const { int, pick, next } = random(1225);
  for (let round = 0; round < 500; round++) {
    const trail = createTrail();
    let model = []; // 走过来的那几个
    let open = 'a';
    for (let step = 0; step < 60; step++) {
      const to = pick(['a', 'b', 'c', 'd']);
      const works = next() < 0.75;
      const act = pick(['follow', 'follow', 'follow', 'back', 'back', 'pick', 'stay']);
      if (act === 'follow' && to !== open) {
        if (works) model = [...model, open];
        const fragment = next() < 0.5 ? 'f' : undefined;
        assert.equal(trail.arrived(works ? to : open, { kind: 'follow', from: { path: open, name: open }, fragment }, to), works ? fragment : undefined);
        if (works) open = to;
      } else if (act === 'back') {
        const steps = 1 + int(3);
        const back = trail.back(steps);
        assert.equal(back === null, model.length === 0);
        if (!back) continue;
        let target;
        const keep = [...model];
        for (let n = 0; n < steps && keep.length; n++) target = keep.pop();
        assert.equal(back.path, target);
        model = keep;
        const opened = works ? back.path : open;
        trail.arrived(opened, back.via, back.path);
        open = opened;
      } else if (act === 'pick' && to !== open) {
        if (works) [model, open] = [[], to];
        trail.arrived(open, undefined, to);
      } // stay：人选了「留在这里」，什么都没换
      assert.deepEqual(trail.list().map((one) => one.path), model, `第 ${round} 轮第 ${step} 步`);
    }
  }
});
