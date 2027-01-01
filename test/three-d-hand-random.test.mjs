// 三维页面里人动手的那一半随便来一串：真的模块、页面能力、手上那一笔、真的 three。中间助手插手、外面换文件、断网、回音丢了、手上拖着不松。
// 两样一直成立：手上没东西时，画面量到的就是「原件 ＋ 表上的改动」写出来的样子；手松开、网接上以后，页面、画面、磁盘和模块一样，没有谁停在半路。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as edit from '../plugin/lib/three-d/edit.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { connectParts } from '../plugin/view/host/capabilities/parts.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { ServiceError } from '../plugin/view/host/service.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { createDesk } from '../vendor/open-artifacts/packages/model-editor/src/desk.ts';
import { dyed, dyesOf, typed } from '../vendor/open-artifacts/packages/model-editor/src/numbers.ts';
import { random } from './fixtures/three-d/make.mjs';
import { rewritten } from './support/three-d-edit.mjs';
import { env } from './support/three-d-env.mjs';
import { drawn, loaded, room, unlike, world } from './support/three-d-world.mjs';

const SEEDS = Number(process.env.SEEDS ?? 24), STEPS = 24, FIRST = Number(process.env.FIRST ?? 1);
const turns = async (n = 2) => { for (let i = 0; i < n; i += 1) { await new Promise((done) => setTimeout(done, 3)); await new Promise(setImmediate); } };
const srcOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** 外面的程序照磁盘上那一份改了再存回：只另存、换了一处颜色、节点号整个往后挪一位。 */
function elsewhere(bytes, how, r) {
  const { json } = readGlb(bytes);
  json.asset.generator = `外面第 ${r.int(1e9)} 次`;
  if (how === 'paint') {
    const material = r.pick(json.materials);
    material.pbrMetallicRoughness = { ...material.pbrMetallicRoughness, baseColorFactor: [r.next(), r.next(), r.next(), 1] };
  }
  if (how === 'renumber') {
    json.nodes = [{ name: 'spare' }, ...json.nodes.map((node) => (node.children ? { ...node, children: node.children.map((n) => n + 1) } : node))];
    for (const scene of json.scenes) scene.nodes = scene.nodes.map((n) => n + 1);
  }
  return rewritten(bytes, json);
}

/** 一页：网可以断、回音可以丢；换了原件就像页面那样另载一份，载好以前认不出件。 */
async function open(t, bytes, count) {
  const e = await env(t, { 'a.glb': bytes });
  await e.open('a.glb');
  const id = e.id('a.glb');
  const unsent = createUnsent({ coda: () => null });
  unsent.opened(id, 's1');
  const net = { up: true, lose: 0, busy: 0 };
  const said = [];
  const originals = [bytes];
  const originalOf = (src) => originals.find((one) => srcOf(one).startsWith(src));
  const made = connectParts({
    id, session: 's1', link: createLink(), code: {}, unsent, timing: { retryMs: [2], conflictMs: 2 },
    async call(path, body) {
      if (!net.up) throw Object.assign(new ServiceError('unavailable', '连不上'), { unknown: true });
      net.busy += 1;
      try {
        const answer = await (await e.ask(body === undefined ? 'GET' : 'POST', `/${path.replace(/^files\//, '')}`, body)).json();
        if (path.endsWith('/act') && !answer.error) count('做成了一步');
        if (net.lose > 0 && path.endsWith('/act')) {
          net.lose -= 1;
          throw Object.assign(new ServiceError('unavailable', '回音丢了'), { unknown: true });
        }
        if (answer.error) throw Object.assign(new ServiceError(answer.error.code, answer.error.message), { said: true });
        return answer;
      } finally {
        net.busy -= 1;
      }
    },
  });
  t.after(() => made.close());
  const parts = made.capability;
  const page = { shown: null, src: null };
  const srcNow = () => parts.table().get('model').src;
  async function load() {
    const original = originalOf(srcNow());
    assert.ok(original, `没见过的原件 ${srcNow()}`);
    page.shown = await world(original);
    page.src = page.shown.facts.get('model').src;
    page.original = original;
    count('载原件');
    desk.refresh();
  }
  const current = () => page.shown !== null && srcOf(page.original).startsWith(srcNow());
  const desk = createDesk({
    parts, edit, facts: () => (current() ? page.shown.facts : null), refusal: () => null,
    wear: (table, edits) => page.shown.wear(table, edits), nameOf: (part) => part, say: (text) => said.push(text), sent() {}, changed() {},
  });
  parts.onChange((event) => {
    if (event.said) said.push(event.said);
    if (!current()) desk.drop();
    desk.refresh();
  });
  const snapshot = async () => made.take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
  /** 等这一页和模块都没有在办的事。断着网的只让它转几圈。 */
  async function sync() {
    for (let n = 0, calm = 0; calm < 2 && n < 200; n += 1) {
      await turns(1);
      calm = net.busy === 0 ? calm + 1 : 0;
    }
    if (!net.up) return;
    await snapshot();
    await turns(1);
    if (!current()) await load();
  }
  const online = (up) => {
    net.up = up;
    made.take({ type: 'connection', connected: up });
  };
  made.take({ type: 'connection', connected: true });
  await sync();
  return { e, id, desk, page, parts, net, said, originals, sync, online, current };
}

/** 画面量到的，是不是「原件 ＋ 表上的改动」写出来的样子。 */
async function holds(page, parts, where) {
  const { facts, json, root } = page.shown;
  const table = new Map([...facts].map(([part, data]) => [part, { ...data, ...parts.edits().get(part) }]));
  // 画面先取下来：载那一份要等，等的时候回音到了，画面就换成下一步的了。
  const seen = drawn(root);
  const written = await loaded(rewritten(page.original, edit.put(json, table)));
  assert.equal(unlike(seen, drawn(written.scene), 10), null, where);
}

test(`拖、填、撤、看原来的、助手插手、换文件、断网、丢回音随便来：画面量到的是表上的样子，松手、接上以后和模块、磁盘一样`, async (t) => {
  const did = {};
  const count = (what) => { did[what] = (did[what] ?? 0) + 1; };
  for (let seed = FIRST; seed < FIRST + SEEDS; seed += 1) {
    await t.test(`种子 ${seed}`, async (t) => {
      const r = random(seed);
      const bytes = room().bytes();
      const page = await open(t, bytes, count);
      const { e, id, desk, parts, net, originals, sync, online, current } = page;
      const steps = [];
      let holding = false;
      for (let n = 0; n < STEPS; n += 1) {
        const what = r.pick(['move', 'move', 'turn', 'size', 'dye', 'fill', 'two', 'undo', 'undo', 'redo', 'peek', 'agent', 'swap', 'offline', 'online', 'online', 'lose']);
        steps.push(what);
        count(what);
        const where = () => `种子 ${seed} 第 ${n} 步：${steps.join(' ')}`;
        const known = current() ? [...page.page.shown.facts.keys()] : [];
        const movable = known.filter((part) => part !== 'model');
        const by = (r.next() - 0.5) * 0.6;
        if (movable.length > 0 && desk.mayEdit()) {
          const part = r.pick(known);
          const base = desk.raw();
          if (what === 'move') for (const k of [0.3, 1]) desk.attempt(edit.dragged(base, [part], { move: [by * k, by * (r.int(2) - 0.5), 0] }), base);
          if (what === 'turn') desk.attempt(edit.dragged(base, [part], { rotate: [0, r.int(180) - 90, r.int(3) === 0 ? 20 : 0] }), base);
          if (what === 'size') desk.attempt(edit.dragged(base, [part], { scale: 1 + by }), base);
          if (what === 'two') desk.attempt(edit.dragged(base, [r.pick(movable), r.pick(movable)], { rotate: [0, 90, 0] }), base);
          if (what === 'dye') desk.attempt(dyed(edit, dyesOf(page.page.shown.facts, desk.now(), [part], 0).on, { color: r.pick(['#2f62b5', '#c8372d', '#2f7d57']) }));
          if (what === 'fill') {
            desk.peek(false);
            desk.attempt(typed(edit, desk.raw(), [part], { place: [null, r.int(2) ? 0 : by, null] }, { low: page.page.shown.lowest }));
          }
          if (['move', 'turn', 'size', 'two', 'dye', 'fill'].includes(what)) holding = true;
        }
        if (what === 'undo') desk.undo();
        if (what === 'redo') desk.redo();
        if (what === 'peek') {
          desk.peek(true);
          if (r.chance(0.5) && net.up) await sync();
          desk.peek(false);
          holding = holding && desk.trying();
        }
        if (what === 'agent') {
          const { parts: all } = await e.call('read', { file: 'a.glb' });
          const one = r.pick(all.filter((each) => /#(parts\/\d+)[@「]/.test(each.at)));
          const path = /#(parts\/\d+)/.exec(one.at)[1];
          await e.call('write', { file: 'a.glb', writes: [{ op: 'update', path, patch: { move: [0, by, 0] }, ifMatch: one.hash }] }).catch((error) => { if (!/没有|已经|改过/.test(error.message)) throw error; });
        }
        if (what === 'swap') {
          if (r.chance(0.5)) await e.buffer.flush(id);
          const next = elsewhere(await e.disk('a.glb'), r.pick(['same', 'paint', 'renumber']), r);
          originals.push(next);
          await e.replace('a.glb', next);
        }
        if (what === 'offline') online(false);
        if (what === 'online') online(true);
        if (what === 'lose') net.lose += 1;
        // 手上这一下：多半松手，有时作废，有时接着拿着过几步。
        if (holding && !r.chance(0.25)) {
          if (r.chance(0.2)) desk.drop();
          else desk.settle();
          holding = false;
        }
        if (r.chance(0.6)) await sync();
        if (current() && !desk.trying() && !desk.peeking()) await holds(page.page, parts, where());
      }
      // 手松开、网接上：谁也不停在半路。
      desk.settle();
      net.lose = 0;
      online(true);
      const theirs = async () => edit.editsByPath(await e.documents('a.glb'));
      const same = async () => JSON.stringify([...parts.edits()].sort()) === JSON.stringify([...(await theirs())].sort());
      for (let n = 0; n < 40; n += 1) {
        await sync();
        if (current() && await same()) break;
      }
      const where = `种子 ${seed}：${steps.join(' ')}`;
      assert.ok(current(), `${where}：还摆着旧的那一份`);
      assert.deepEqual([...parts.edits()].sort(), [...(await theirs())].sort(), where);
      await holds(page.page, parts, where);
      await e.buffer.flush(id);
      assert.equal(unlike(drawn(page.page.shown.root), drawn((await loaded(await e.disk('a.glb'))).scene), 10), null, `${where}：磁盘上那一份`);
    });
  }
  t.diagnostic(JSON.stringify(did));
  // 台子要真走到那几处：换过原件、交成过步。
  assert.ok(did['载原件'] > SEEDS * 1.5 && did['做成了一步'] > SEEDS * 3, JSON.stringify(did));
});
