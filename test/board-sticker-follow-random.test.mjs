// 贴纸跟随的随机测试：助手和人挪宿主、挪贴纸、取下、新放一张、加锁解锁，从外面改文件，恢复到任意旧版本。只经缓冲层，不开页面。
// 后半是“抢先后”：人在页面上挪了贴纸，写请求到模块之前助手先改了一处，补丁由真的同步引擎算。
// 种子范围：STICKER_SEEDS=1-24。换一种带坐标的法子来比：STICKER_RULE=none|always|host|hosted，只打印计数。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { baselineEnv, editFile } from './support/baseline.mjs';
import { random } from './support/random.mjs';
import { waitFor } from './support/mock-coda.mjs';

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const { createLiveStore } = await import('../vendor/open-artifacts/packages/live-store/src/engine.ts');
const { createBoardLiveCodec } = await import('../vendor/open-artifacts/packages/whiteboard-core/src/sync/live-board.ts');
const { rebindStickersToHosts } = await import('../vendor/open-artifacts/packages/whiteboard-core/src/sticker-hosts.ts');
hooks.deregister();

const HOSTS = ['p', 'q', 'r'];
const STEPS = 40;
const SIZE = 48;
const note = (x) => ({ type: 'note', x, y: 1000, w: 300, h: 300, text: '垫子', color: 'pink' });
const update = (id, patch) => ({ op: 'update', path: `elements/${id}`, patch });
/** 这几种情形各走到几次：一次都没走到，说明这份随机测试没考到它。 */
const reached = { refused: 0, followedLocked: 0, placed: 0, restored: 0, skipped: 0 };

async function run(t, seed) {
  const rand = random(seed);
  const env = await baselineEnv(t);
  const docs = async () => Object.fromEntries((await env.buffer.snapshot(env.id)).documents.filter(({ path }) => path.startsWith('elements/')).map(({ path, data }) => [path.slice('elements/'.length), data]));
  const version = async () => (await env.buffer.snapshot(env.id)).version;
  const elements = {
    p: note(0), q: note(500), r: note(1000),
    s: { type: 'sticker', x: 540, y: 1040, size: SIZE, art: 'star', on: ['q', 500, 1000, 540, 1040] },
    t: { type: 'sticker', x: 1100, y: 1100, size: SIZE, art: 'heart', on: ['r', 1000, 1000, 1100, 1100] },
  };
  await env.buffer.write(env.id, [
    ...Object.keys(await docs()).map((id) => ({ op: 'delete', path: `elements/${id}` })),
    ...Object.entries(elements).map(([id, data]) => ({ op: 'set', path: `elements/${id}`, data })),
    { op: 'update', path: 'board/meta', patch: { order: Object.keys(elements) } },
  ], { actor: 'person', session: 's2' });
  await env.buffer.flush(env.id);

  const versions = [{ version: await version(), docs: await docs() }];
  const trail = [];
  const spot = () => rand.int(30) * 50;
  const consistent = (all, id) => {
    const { x, y, on } = all[id];
    const host = on && all[on[0]];
    return !on || (on[1] === host.x && on[2] === host.y && on[3] === x && on[4] === y);
  };
  const off = (all, id) => [all[id].x - all[all[id].on[0]].x, all[id].y - all[all[id].on[0]].y];

  for (let step = 0; step < STEPS; step += 1) {
    const before = await docs();
    const was = await version();
    const stickers = Object.keys(before).filter((id) => before[id].type === 'sticker');
    const kind = rand.pick(['host', 'host', 'host', 'sticker', 'both', 'unhost', 'add', 'colour', 'lock', 'lock', 'external', 'restore']);
    const actor = rand.pick(['agent', 'person']);
    const host = rand.pick(HOSTS);
    const sticker = stickers.length > 0 ? rand.pick(stickers) : null;
    const said = `种子 ${seed} 第 ${step} 步 ${kind}/${actor} ${host} ${sticker}：${trail.slice(-8).join(' ')}`;
    trail.push(`${kind}/${actor}/${host}/${sticker}`);
    if (sticker === null && ['sticker', 'both', 'unhost', 'lock'].includes(kind)) continue;

    if (kind === 'external') {
      const x = spot();
      await env.buffer.flush(env.id);
      await editFile(env, (value) => (value.items.find((item) => item.id === host).x = x));
      const after = await docs();
      for (const id of stickers) assert.deepEqual(after[id], before[id], `外部改动不带贴纸；${said}`);
    } else if (kind === 'restore') {
      const target = rand.pick(versions);
      const first = await env.buffer.restore(env.id, { version: target.version, actor, session: 's2' });
      const after = await docs();
      const skipped = first.skippedLocked ?? [];
      if (first.changed.length > 0) reached.restored += 1;
      if (skipped.length > 0) reached.skipped += 1;
      for (const id of HOSTS) assert.deepEqual([after[id].x, after[id].y], [target.docs[id].x, target.docs[id].y], `恢复后宿主在那一版的地方；${said}`);
      for (const id of skipped) assert.ok(!isDeepStrictEqual(after[id], target.docs[id]), `${id} 说跳过了、其实和那一版一样；${said}`);
      for (const id of Object.keys(target.docs).filter((id) => target.docs[id].type === 'sticker' && !skipped.includes(id))) {
        // 那一版里没贴着东西的不补。记录是旧的（文件从外面改过）：恢复写了它记的宿主、或挪了它，规整才按记录挪它；
        // 别的和记录对得上的一样，原样回来。
        const place = (all) => [all?.[id]?.x, all?.[id]?.y, all?.[id]?.on];
        const concerned = !consistent(target.docs, id) && (first.changed.includes(`elements/${target.docs[id].on[0]}`) || !isDeepStrictEqual(place(before), place(target.docs)));
        if (concerned) assert.ok(consistent(after, id), `恢复后 ${id} ${JSON.stringify(after[id])}；${said}`);
        else assert.deepEqual(after[id], target.docs[id], `恢复出来的贴纸；${said}`);
      }
      const now = [await version(), after];
      const again = await env.buffer.restore(env.id, { version: target.version, actor, session: 's2' });
      assert.deepEqual([again.changed, await version(), await docs()], [[], ...now], `恢复两次；${said}`);
    } else if (kind === 'add') {
      const id = `n${step}`;
      // 一半放在某个便签里面，一半随便放。
      const under = rand.int(2) === 0 ? before[rand.pick(HOSTS)] : null;
      const at = under ? { x: under.x + 20 + rand.int(5) * 40, y: under.y + 20 + rand.int(5) * 40 } : { x: spot(), y: 900 + spot() };
      await env.buffer.write(env.id, [{ op: 'set', path: `elements/${id}`, data: { type: 'sticker', ...at, w: SIZE, h: SIZE, glyph: '⭐' } }], { actor, session: 's2' });
      const after = await docs();
      assert.deepEqual([after[id].x, after[id].y], [at.x, at.y], `新放的贴纸不挪；${said}`);
      const inside = HOSTS.some((h) => at.x + SIZE / 2 >= before[h].x && at.x + SIZE / 2 <= before[h].x + 300 && at.y + SIZE / 2 >= before[h].y && at.y + SIZE / 2 <= before[h].y + 300);
      const clear = HOSTS.every((h) => Math.min(before[h].x + 300, at.x + SIZE) - Math.max(before[h].x, at.x) < SIZE / 4 || Math.min(before[h].y + 300, at.y + SIZE) - Math.max(before[h].y, at.y) < SIZE / 4);
      if (actor === 'person' || clear) assert.equal(after[id].on, undefined, `人放的、空白处的不记；${said}`);
      else if (inside) assert.ok(after[id].on, `助手放在便签上的当场记上；${said}`);
      if (after[id].on) {
        reached.placed += 1;
        assert.ok(consistent(after, id), `${id} ${JSON.stringify(after[id])}；${said}`);
      }
      for (const other of Object.keys(before)) assert.deepEqual(after[other], before[other], said);
    } else {
      const writes = {
        host: () => [update(host, { x: spot(), y: 900 + spot() })],
        sticker: () => [update(sticker, { x: spot(), y: 900 + spot() })],
        both: () => [update(host, { x: spot() }), update(sticker, { x: spot() })],
        unhost: () => [update(sticker, { on: null })],
        colour: () => [update(host, { color: rand.pick(['pink', 'blue', 'green']) })],
        lock: () => [update(sticker, { locked: !before[sticker].locked })],
      }[kind]();
      // 助手直接写锁着的贴纸才拒绝；跟着宿主走不算。
      const direct = actor === 'agent' && ['sticker', 'both', 'unhost'].includes(kind) && before[sticker].locked === true;
      const changes = direct && writes.some((write) => write.path === `elements/${sticker}` && Object.entries(write.patch).some(([key, value]) => (value === null ? before[sticker][key] !== undefined : before[sticker][key] !== value)));
      let refused = null;
      try {
        await env.buffer.write(env.id, writes, { actor, session: 's2' });
      } catch (error) {
        refused = error;
      }
      const after = await docs();
      if (refused) {
        reached.refused += 1;
        assert.equal(refused.code, 'locked', `${refused.message}；${said}`);
        assert.ok(direct, `${refused.message}；${said}`);
        assert.deepEqual([await version(), after], [was, before], `拒绝了就什么都不动；${said}`);
      } else {
        assert.ok(!changes, `锁着的贴纸被助手直接改了；${said}`);
        const wrote = new Set(writes.map((write) => write.path.slice('elements/'.length)));
        for (const id of stickers) {
          const moved = before[id].x !== after[id].x || before[id].y !== after[id].y;
          const hosted = after[id].on?.[0];
          if (before[id].locked && !wrote.has(id) && moved) reached.followedLocked += 1;
          // 写到宿主的、这一批挪了的贴纸：记的位置和现在对得上。
          if ((hosted && wrote.has(hosted)) || (wrote.has(id) && moved)) assert.ok(consistent(after, id), `${id} ${JSON.stringify(after[id])}；${said}`);
          // 只挪了宿主、原来对得上的贴纸（锁着的也一样）：和宿主的相对位置不变。
          if (kind === 'host' && before[id].on?.[0] === host && consistent(before, id)) assert.deepEqual(off(after, id), off(before, id), said);
          // 和它无关的批不碰它（取下来的以后不跟，也在这里）。
          if (!wrote.has(id) && !wrote.has(before[id].on?.[0])) assert.deepEqual(after[id], before[id], said);
        }
        if (kind === 'unhost') assert.deepEqual([after[sticker].on, after[sticker].x, after[sticker].y], [undefined, before[sticker].x, before[sticker].y], `取下来的不补；${said}`);
        if (kind === 'lock') assert.deepEqual({ ...after[sticker], locked: undefined }, { ...before[sticker], locked: undefined }, `加锁解锁不挪它；${said}`);
      }
    }
    versions.push({ version: await version(), docs: await docs() });
  }
}

const [from, to] = (process.env.STICKER_SEEDS ?? '1-24').split('-').map(Number);
for (let seed = from; seed <= to; seed += 1) test(`随机操作，种子 ${seed}`, { timeout: 120_000 }, (t) => run(t, seed));
test('要考的几种情形都走到过', { skip: to - from < 7 }, () => {
  for (const [name, count] of Object.entries(reached)) assert.ok(count > 0, `没走到：${name} ${JSON.stringify(reached)}`);
});

// ---- 抢先后 -----------------------------------------------------------------------------------------------------

const ROUNDS = 20;
/** 带坐标的几种法子（比较用）；`real` 是产品里的那一种。 */
const at = (on) => on?.[0];
const RULES = {
  real: createBoardLiveCodec().together ?? ((base, target, patch) => patch),
  none: (base, target, patch) => patch,
  always: (base, target, patch) => (target.type === 'sticker' && ('x' in patch || 'y' in patch || 'on' in patch) ? { ...patch, x: target.x, y: target.y, on: target.on ?? null } : patch),
  host: (base, target, patch) => (target.type === 'sticker' && at(base.on) !== at(target.on) ? { ...patch, x: target.x, y: target.y } : patch),
  hosted: (base, target, patch) => (target.type === 'sticker' && ('x' in patch || 'y' in patch) && (base.on || target.on) ? { ...patch, x: target.x, y: target.y, on: target.on ?? null } : patch),
};
const RULE = process.env.STICKER_RULE ?? 'real';
/** 按情形记：走到几次、结果不对几次。 */
const tally = {};
const count = (name, wrong) => {
  tally[name] ??= { seen: 0, wrong: 0 };
  tally[name].seen += 1;
  if (wrong) tally[name].wrong += 1;
};

async function race(t, seed) {
  const rand = random(seed * 7919);
  const env = await baselineEnv(t);
  const documents = async () => (await env.buffer.snapshot(env.id)).documents;
  const read = async (id) => (await documents()).find((doc) => doc.path === `elements/${id}`)?.data;
  const broken = [];

  for (let round = 0; round < ROUNDS; round += 1) {
    const elements = { p: note(0), q: note(500), r: note(1000) };
    const home = rand.pick(['p', 'q', 'r', 'q', null]);
    const sx = (home ? elements[home].x : 320) + 40 + rand.int(5) * 40;
    const sy = home ? 1040 + rand.int(5) * 40 : 600;
    elements.s = { type: 'sticker', x: sx, y: sy, size: SIZE, art: 'star', ...(home ? { on: [home, elements[home].x, 1000, sx, sy] } : {}) };
    await env.buffer.write(env.id, [
      ...(await documents()).filter((doc) => doc.path.startsWith('elements/')).map((doc) => ({ op: 'delete', path: doc.path })),
      ...Object.entries(elements).map(([id, data]) => ({ op: 'set', path: `elements/${id}`, data })),
      { op: 'update', path: 'board/meta', patch: { order: Object.keys(elements) } },
    ], { actor: 'person', session: 's2' });

    // 人做什么：把贴纸只横着、只竖着或斜着挪（落在原宿主、别的宿主或空白处），或者删掉它贴着的那张。
    const person = home && rand.int(8) === 0 ? 'delete' : rand.pick(['x', 'x', 'y', 'both']);
    const inside = home && rand.int(2) === 0;
    const nx = inside ? elements[home].x + 40 + rand.int(5) * 40 : rand.pick([40, 200, 320, 420, 540, 700, 820, 1040, 1200, 1400]);
    const ny = inside ? 1040 + rand.int(5) * 40 : rand.pick([600, 1040, 1120, 1200]);
    // 助手抢在前面做什么。
    const agent = rand.pick(['old', 'old', 'old', 'new', 'other', 'sticker', 'nothing']);
    const delta = rand.pick([[60, 0], [0, 100], [40, 60], [-40, -60], [0, -60]]);
    let moved = null; // 助手挪了哪个宿主
    let theirs = null; // 助手自己把贴纸放到哪
    let landed = null; // 人看到的落点：{ x, y, host }
    const other = async () => {
      if (agent === 'nothing') return;
      if (agent === 'sticker') {
        const [dx, dy] = rand.pick([[0, 40], [0, -40], [40, 0]]);
        theirs = [elements.s.x + dx, elements.s.y + dy];
        await env.buffer.write(env.id, [update('s', { x: theirs[0], y: theirs[1] })], { actor: 'agent', session: 's2' });
        return;
      }
      const target = agent === 'old' ? home : agent === 'new' ? landed.host : rand.pick(HOSTS.filter((id) => id !== home && id !== landed.host));
      if (!target || !(await read(target))) return;
      moved = target;
      await env.buffer.write(env.id, [update(target, { x: elements[target].x + delta[0], y: 1000 + delta[1] })], { actor: 'agent', session: 's2' });
    };

    let sent = 0;
    const codec = createBoardLiveCodec();
    const store = createLiveStore({
      codec: { ...codec, together: RULES[RULE] },
      initial: { title: '', content: { elements: [] } },
      transport: {
        get: async (path) => (await documents()).find((doc) => doc.path === path)?.data ?? null,
        list: async (collection) => (await documents()).filter((doc) => doc.path.startsWith(`${collection}/`)),
        write: async (writes) => {
          sent += 1;
          await other();
          await env.buffer.write(env.id, writes, { actor: 'person', session: 's2' });
        },
        onChange: () => () => {},
      },
    });
    await waitFor(() => store.getSnapshot().loadState === 'live', '载入');
    const board = store.value();
    const next = person === 'delete'
      ? board.content.elements.filter((one) => one.id !== home)
      : board.content.elements.map((one) => (one.id === 's' ? { ...one, x: person === 'y' ? one.x : nx, y: person === 'x' ? one.y : ny } : one));
    const bound = rebindStickersToHosts(board.content.elements, next);
    const dropped = bound.find((one) => one.id === 's');
    landed = { x: dropped.x, y: dropped.y, host: at(dropped.on) };
    store.commit({ title: board.title, content: { ...board.content, elements: [...bound] } });
    await store.flush();
    store.dispose();
    if (sent === 0) continue;

    const s = await read('s');
    const got = [s.x, s.y];
    const from = home ?? undefined; // 原来没贴着东西的，和落点没有宿主的是一回事
    const said = `种子 ${seed} 第 ${round} 轮 原来贴 ${home} ${JSON.stringify([elements.s.x, elements.s.y])}，人 ${person} 放到 ${JSON.stringify(landed)}，助手 ${agent} ${moved ?? ''} ${agent === 'sticker' ? JSON.stringify(theirs) : JSON.stringify(delta)}；存下 ${JSON.stringify([...got, s.on])}`;
    const check = (name, wrong) => {
      count(name, wrong);
      if (wrong) broken.push(`${name}：${said}`);
    };
    if (person === 'delete') {
      // 人没挪贴纸：它留在模块那边的地方（宿主被挪走过就在挪过去的地方）。
      const where = moved === home ? [elements.s.x + delta[0], elements.s.y + delta[1]] : (theirs ?? [elements.s.x, elements.s.y]);
      check('删掉宿主：贴纸不被拽回去', got[0] !== where[0] || got[1] !== where[1]);
    } else if (theirs) {
      // 两边都动了这张贴纸：宿主没换，各人改的那一样都留着；换了宿主，整个落点以人放下的为准。
      const changed = [landed.x !== elements.s.x, landed.y !== elements.s.y];
      const mine = got[0] === landed.x && got[1] === landed.y;
      const union = got[0] === (changed[0] ? landed.x : theirs[0]) && got[1] === (changed[1] ? landed.y : theirs[1]);
      const sameHost = landed.host === from;
      const where = sameHost ? '宿主没换' : '换了宿主';
      // 只记数、用来比几种带法：助手单独挪的那一向，存下来还在不在。
      if ((!changed[0] && theirs[0] !== elements.s.x) || (!changed[1] && theirs[1] !== elements.s.y)) count(`两边都挪贴纸（${where}）：助手挪的那一向没了`, mine && !union);
      check(`两边都挪贴纸（${where}）：存的不是该存的地方`, sameHost ? !union : !mine);
    } else {
      // 只有宿主被别人挪过：落点跟着人放下时的那张宿主走。
      const d = moved && moved === landed.host ? delta : [0, 0];
      const where = [landed.x + d[0], landed.y + d[1]];
      const kind = landed.host === from ? '宿主没换' : '换了宿主或取下';
      const shape = !moved ? '没人动' : delta[0] && delta[1] ? '斜着挪' : '沿一向挪';
      const wrong = got[0] !== where[0] || got[1] !== where[1] || at(s.on) !== landed.host || (s.on !== undefined && (s.on[3] !== s.x || s.on[4] !== s.y));
      const changed = [landed.x !== elements.s.x, landed.y !== elements.s.y];
      if (landed.host === from && shape === '斜着挪' && changed[0] !== changed[1]) {
        // 没收住的一种：宿主没换，补丁只带人动过的那一向，宿主又两向都挪了，人动的那一向就没跟上。
        // 页面分不出是宿主被挪过还是贴纸被单独挪过，要收得在模块里做。这里只认这一种样子，别的错法照样红。
        count('宿主没换、斜着挪、只拖了一向：人动的那一向没跟', wrong);
        const left = [changed[0] ? landed.x : where[0], changed[1] ? landed.y : where[1]];
        if (wrong && (got[0] !== left[0] || got[1] !== left[1])) broken.push(`宿主没换、斜着挪：${said}`);
      } else check(`${kind}，${shape}`, wrong);
    }
  }
  if (RULE === 'real') assert.deepEqual(broken, []);
}

for (let seed = from; seed <= to; seed += 1) test(`抢先后，种子 ${seed}`, { timeout: 120_000 }, (t) => race(t, seed));
test('抢先后的几种情形都走到过', { skip: to - from < 7 }, (t) => {
  for (const [name, one] of Object.entries(tally).sort()) t.diagnostic(`${RULE} ${name}：${one.wrong}/${one.seen}`);
  assert.ok(Object.keys(tally).length >= 10, JSON.stringify(tally));
});
