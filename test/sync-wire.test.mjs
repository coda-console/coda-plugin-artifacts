// 页面和真的模块之间，走「跟上」的几样（批注、在哪一站、送达、方案、焦点、版本列表）和保存状态随机跑：丢请求、丢回答、晚到、不回答、模块说现在不行、
// 平台挡下、事件流断开、写盘失败、模块重启、页面重载。停下来以后，页面手里的和模块现在答的一样；人写的话不多、说成了的不少。
// 件自己的规矩见 keep-up.test.mjs，这里核对接得对不对。只有网和画面是假的。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { focusFor } from '../plugin/lib/focus.mjs';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectFocus } from '../plugin/view/host/capabilities/focus.mjs';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { connectProposals } from '../plugin/view/host/capabilities/proposals.mjs';
import { board } from '../plugin/view/host/formats/board.mjs';
import { markdown } from '../plugin/view/host/formats/markdown.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { failAppend, failRename } from './support/faults.mjs';
import { sleep, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { viaModule } from './support/view-host.mjs';
import { wireGate } from './support/wire-gate.mjs';

const lib = await loadLib();
const LIMIT = 60;
const KINDS = {
  board: { file: FILE, format: board, at: ['e3', 'e4', 'e5'], seeing: { x: 0, y: 0, w: 800, h: 600, zoom: 1, ids: [] }, selected: (n) => ({ ids: [['e3', 'e4', 'e5'][n % 3]] }), edit: (n) => ({ op: 'update', path: 'elements/e3', patch: { text: `改${n}` } }) },
  markdown: { file: 'notes.md', format: markdown, at: ['## 甲', '## 乙', '## 丙'], seeing: { from: 1, to: 3 }, selected: (n) => ({ from: 1, to: 1 + (n % 5) }), edit: (n) => ({ op: 'set', path: 'text/body', data: { text: `# 题${n}\n\n## 甲\n\n一\n\n## 乙\n\n二\n\n## 丙\n\n三\n` } }) },
};
const quiet = (run) => Promise.resolve().then(run).then(() => true, () => false);

async function round(t, kind, seed) {
  const { next, int, pick } = random(seed);
  const { file, format, at, seeing, selected, edit } = KINDS[kind];
  const proposal = await format.proposal();
  const first = await baselineEnv(t, { open: false });
  const { workspace, state } = first;
  await writeFile(join(workspace, 'notes.md'), '# 题\n\n## 甲\n\n一\n\n## 乙\n\n二\n\n## 丙\n\n三\n');
  const world = { env: first };
  const { id } = await first.buffer.open({ session: 's1', path: file });
  // 模块重启：旧的手里的做完（含写盘）、新的才起来，中间到的请求等着；两个进程不会同时开着一份文件。
  let up = Promise.resolve();
  const busy = new Set();
  viaModule(t, { handler: async (...args) => {
    await up;
    const one = Promise.resolve(world.env.handler(...args));
    busy.add(one);
    return one.finally(() => busy.delete(one));
  } });
  const gate = wireGate({ gives: /^(?!snapshot$)/ }); // 打开时取不到快照归启动管
  const undone = [];
  const mend = () => { for (const undo of undone.splice(0).reverse()) undo(); };

  const open = async () => {
    const link = createLink();
    const halt = new AbortController();
    const view = `v-${seed}-${(world.views = (world.views ?? 0) + 1)}`;
    const comments = connectComments({ id, session: 's1', link, limit: LIMIT });
    const proposals = connectProposals({ id, session: 's1', link, format: proposal, limits: { attempt: LIMIT, commit: LIMIT } });
    const focus = connectFocus({ id, view, session: 's1', link, page: { visibilityState: 'visible', hasFocus: () => true }, coda: undefined, limit: LIMIT });
    const history = connectHistory({ id, session: 's1', link, limit: LIMIT });
    const bar = saveState();
    const page = { view, history, bar, comments, focus, picked: int(9), shown: null, letters: null };
    comments.capability.onChange((threads) => (page.shown = threads));
    comments.watchDeliveries((answer) => (page.letters = answer));
    const sight = focus.capability.watch(() => ({ at: null, seeing, selected: selected(page.picked) }));
    page.pick = () => {
      page.picked = int(9);
      sight.moved();
    };
    page.close = () => {
      halt.abort();
      for (const one of [comments, history, proposals, focus]) one.close();
    };
    page.panels = () => proposals.capability.list().map((one) => one.id);
    const parts = [comments, history, proposals, focus];
    page.db = await connectDb({
      id, session: 's1', view, link, signal: halt.signal, readMs: LIMIT * 4, attemptMs: LIMIT, limitMs: LIMIT * 3,
      report(event) {
        for (const part of parts) part.take(event);
        link.take(event).forEach(bar.take);
      },
    });
    return page;
  };
  let page = await open();
  t.after(() => page.close());

  const story = [];
  const wrote = []; // [话, 说成了没有]
  const ask = (method, route) => world.env.svc(method, `/files/${id}/${route}`).then(({ body }) => body);
  const pending = [];
  for (let step = 0; step < 22; step += 1) {
    const what = next();
    const threads = (await ask('GET', 'comments')).threads ?? [];
    if (what < 0.3) {
      const how = pick(['断', '晚到', '平台忙', '模块忙', '丢回答', '不回答']);
      story.push(how);
      if (how === '丢回答') gate.loseNextReceipt();
      else if (how === '不回答') {
        gate.start();
        setTimeout(gate.open, LIMIT * 1.5);
      } else gate.refuse(how);
    } else if (what < 0.42) {
      const text = `话${step}`;
      story.push(text);
      const input = { anchor: '', label: '整份', text, operation: `op-${seed}-${step}` };
      pending.push(quiet(() => page.comments.capability.create(input)).then((ok) => wrote.push([text, ok])));
    } else if (what < 0.5 && threads.length) {
      story.push('发给助手');
      pending.push(quiet(() => (next() < 0.5 ? page.comments.capability.handout.send() : page.comments.capability.sendToAgent(pick(threads).id))));
    } else if (what < 0.56 && threads.length) {
      story.push('助手回话');
      await quiet(() => world.env.comments.agentReply(id, pick(threads).id, `答${step}`));
    } else if (what < 0.63) {
      story.push('给面板');
      await quiet(() => world.env.call('propose', { file, at: [pick(at)], title: `面板${step}`, compute: '() => []', controls: [{ id: 'gap', label: '间距', kind: 'slider', min: 0, max: 80, value: 24 }] }));
    } else if (what < 0.7) {
      story.push('指一处');
      await quiet(() => world.env.call('point', { file, at: [pick(at)], say: `看${step}` }));
    } else if (what < 0.75) {
      const lit = page.focus.capability.point();
      story.push(`收掉 ${lit?.id}`);
      if (lit) page.focus.capability.clear(lit.id);
    } else if (what < 0.79) {
      story.push('人改');
      pending.push(quiet(() => page.db.capability.write([edit(step)])));
    } else if (what < 0.81) {
      story.push('列版本');
      pending.push(quiet(() => page.history.capability.list({ scope: pick(['session', 'all']) })));
    } else if (what < 0.85) {
      story.push('换选中');
      page.pick();
    } else if (what < 0.88) {
      story.push('断流');
      gate.cut();
    } else if (what < 0.91) {
      story.push('写盘失败');
      const dir = join(state, 'files', id);
      undone.push(pick([() => failRename(join(dir, 'comments.json')), () => failRename(join(dir, 'proposals.json')), () => failAppend(join(dir, 'deliveries.jsonl'))])());
      if (next() < 0.5) setTimeout(mend, 20);
    } else if (what < 0.95) {
      story.push('模块重启');
      mend();
      let started;
      up = new Promise((done) => (started = done));
      await Promise.allSettled(busy);
      await world.env.buffer.close().catch(() => {});
      world.env = await startEnv({ lib, workspace, state, threads: { s1: workspaceOf(workspace) }, open: false });
      await world.env.buffer.open({ session: 's1', path: file });
      started();
      const { buffer } = world.env;
      t.after(() => buffer.close().catch(() => {}));
    } else {
      story.push('页面重载');
      page.close();
      gate.open();
      page = await open();
    }
    await gate.deliver();
    await sleep(next() * 12);
  }
  mend();
  await Promise.all(pending);
  while (gate.refusals()) await quiet(() => fetch(`coda-view://service/files/files/${id}/queue`));
  gate.open();
  await gate.deliver();

  page.bar.take({ type: 'editor-sync', pending: 0, parked: [] }); // 没成的那几处编辑器撤了，不再送

  // 停下来：页面手里的和模块现在答的一样。
  const now = async () => {
    await world.env.buffer.flush(id); // 测试里停手很久才写回，这里催一下
    const [{ threads }, { threads: stations }, letters, { proposals }, { point }] = await Promise.all(['comments', 'queue', 'deliveries', 'proposals', 'focus'].map((route) => ask('GET', route)));
    const views = focusFor(world.env.buffer).list().find((one) => one.id === id)?.views ?? [];
    const { capability } = page.comments;
    const { current, versions } = await world.env.svc('POST', `/files/${id}/history`, { session: 's1', scope: 'all' }).then(({ body }) => body);
    const listed = await page.history.capability.list({ scope: 'all' }).catch(() => ({}));
    return {
      批注: [page.shown ?? [], threads],
      可交: [capability.handout.ready(), threads.filter((one) => one.status === 'open' && one.messages.at(-1).author.kind === 'person' && ['draft', 'queued'].includes(stations[one.id]?.state)).map((one) => one.id)],
      送达: [page.letters, letters],
      版本: [[listed.current, listed.versions?.map((one) => one.n)], [current, versions.map((one) => one.version)]],
      保存: [page.bar.text(), '已保存'],
      方案: [page.panels(), proposals.map((one) => one.id)],
      指着: [page.focus.capability.point()?.id ?? null, point?.id ?? null],
      看着: [views.filter((one) => !one.away).map((one) => one.selected), [selected(page.picked)]],
    };
  };
  const off = (all) => Object.entries(all).filter(([, [mine, theirs]]) => JSON.stringify(mine) !== JSON.stringify(theirs));
  let left;
  for (let tries = 0; tries < 400; tries += 1) {
    left = off(await now());
    if (left.length === 0) break;
    await sleep(15);
  }
  const say = `${kind} 种子 ${seed}：${story.join('；')}`;
  assert.deepEqual(left, [], say);
  const texts = (await ask('GET', 'comments')).threads.map((one) => one.messages[0].text);
  for (const [text, ok] of wrote) {
    const times = texts.filter((one) => one === text).length;
    assert.ok(ok ? times === 1 : times <= 1, `${say}\n「${text}」${ok ? '说成了' : '没说成'}，有 ${times} 条`);
  }
  page.close();
  gate.restore();
  await world.env.buffer.close();
}

for (const kind of Object.keys(KINDS)) {
  test(`随机：真的模块，${kind}`, async (t) => {
    const from = Number(process.env.WIRE_FROM ?? 1);
    for (let seed = from; seed < from + Number(process.env.WIRE_SEEDS ?? 3); seed += 1) await round(t, kind, seed);
  });
}
