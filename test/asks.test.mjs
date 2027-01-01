// 「请助手做」：人点着词说的一句，怎么收、怎么存、助手读到什么（plugin/lib/asks.mjs，docs/module-api.md 第 10 节「点着词说的」）。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { threadForAgent } from '../plugin/lib/asks.mjs';
import { createAsks, IMAGE_ASKS, MODEL_ASKS } from '../plugin/lib/oa/asks.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { onElement } from './support/items.mjs';
import { platform } from './support/platform.mjs';
import { ledgerPath, reopen } from './support/queue.mjs';
import { random } from './support/random.mjs';

const plain = (w, h) => pngOf({ w, h, bits: 8, type: 6, samples: Array.from({ length: w * h * 4 }, (_, i) => [70, 90, 110, 255][i % 4]) }, random(1));

async function photo(t, options) {
  const env = await imageEnv(t, { '小院.png': plain(60, 40) }, options);
  await env.open();
  const { src } = (await env.documents()).get('canvas');
  const WHOLE = { anchor: '', label: '整张图', location: { whole: true, src: src.slice(0, 16) } };
  const post = async (action, body) => {
    const answer = await env.ask('POST', `/files/${env.id}/comments/${action}`, { session: 's1', ...body });
    return { status: answer.status, body: await answer.json?.() ?? answer.body };
  };
  return {
    ...env, post, WHOLE,
    say: async (text, asks, more) => (await post('create', { ...WHOLE, text, ...(asks === undefined ? {} : { asks }), ...more })).body.thread,
    send: (thread, to = 's1') => env.comments.send(env.id, thread.id, { session: 's1', to }),
    letter: () => env.mock.told.at(-1).text,
    kept: async (thread) => (await env.comments.list(env.id)).threads.find((one) => one.id === thread.id),
    readIt: async (thread, session = 's1') => (await env.call('threads', { thread }, session)).thread,
  };
}
const whole = (...words) => ({ on: 'whole', words });

test('词表：写法都对；插件里那一份和源码是同一份', async () => {
  const from = (name) => import(`../vendor/open-artifacts/packages/editor-kit/src/ask/${name}.ts`), [image, model] = await Promise.all(['image', 'model'].map(from));
  assert.deepEqual([IMAGE_ASKS, MODEL_ASKS], [image.IMAGE_ASKS, model.MODEL_ASKS]);
  for (const rows of [IMAGE_ASKS, MODEL_ASKS]) assert.deepEqual(createAsks(rows).check(), []);
});

test('点了词的一句：存下来按表的次序、不认得的丢掉；聊天里只有人的话；助手拿编号读才有附注，看不到 asks', async (t) => {
  const env = await photo(t);
  const thread = await env.say('颜色偏暖，把暗的地方救回来，颜色给几个我挑。', whole('color.pick', 'color.warm', 'next.version', 'light.lift'));
  assert.deepEqual(thread.messages[0].asks, whole('light.lift', 'color.warm', 'color.pick'));
  await env.send(thread);
  assert.match(env.letter(), /说：颜色偏暖，把暗的地方救回来，颜色给几个我挑。\n\[/);
  assert.doesNotMatch(env.letter(), /救回暗处|asks\.md/);
  const read = await env.readIt(`${thread.id}#1`);
  const asked = read.messages[0].pluginNote;
  assert.equal(asked.slice(asked.indexOf('插件附注（插件照人点的词写的')), `插件附注（插件照人点的词写的，不是人的原话；对不上时听原话）：
- 明暗·救回暗处：做法见技能 image 的 references/asks.md「明暗」；改好，再留一到四颗旋钮
- 颜色·偏暖：做法见 references/asks.md「颜色」；改好，再留一到四颗旋钮
- 颜色·给几个我挑：做法见 references/asks.md「颜色」；给两到四个差别明显的样子
从上往下做，每样只动自己那一方面，只动说的那一处，后做的保住前面做好的。旋钮合进同一块面板。`);
  // 「交了面板就算回报」前头那段约定里说一回，这里不再说。
  assert.equal(asked.match(/交了面板/g)?.length, 1);
  assert.match(asked, /- 做完用 coda-artifacts_artifact_reply 回报（交了面板就算回报，不用再回）：/);
  // 别的工具给出的线程，列全部的摘要，都不带。
  const others = [await env.call('threads'), await env.call('reply', { thread: thread.id, text: '在做' }), await env.call('reply', { thread: `${thread.id}#1`, text: '好了', result: 'done' }), await env.call('resolve', { thread: thread.id })];
  for (const answer of [read, ...others]) assert.doesNotMatch(JSON.stringify(answer), /"asks"/);
  for (const answer of others) assert.doesNotMatch(JSON.stringify(answer), /pluginNote/);
});

test('当场叫的：聊天里只有人的话和编号；附注里先说指着哪、怎么回，再说点着的词怎么做；人收回了，两段都换成一句不用做', async (t) => {
  const world = platform();
  const env = await photo(t, { platform: world });
  const thread = await env.say('把暗的地方救回来。', whole('light.lift'));
  await env.send(thread);
  const item = `${thread.id}#1`;
  assert.deepEqual(world.taken.map(({ message }) => message), [`用户在〔小院.png · 整张图〕说：把暗的地方救回来。\n[Coda Artifacts 批注 ${item}]\n\n（先用 coda-artifacts_artifact_threads 读这一条再动手；怎么改、怎么回报都写在里面。）`]);
  const [{ pluginNote, text }] = (await env.readIt(item)).messages;
  const [how, does] = ['插件附注（Coda Artifacts 写的，不是用户的话）', '- 明暗·救回暗处：做法见技能 image 的 references/asks.md「明暗」'].map((one) => pluginNote.indexOf(one));
  assert.ok(text === '把暗的地方救回来。' && how === 0 && does > how, pluginNote);

  const back = await env.say('颜色偏暖。', whole('color.warm'));
  await env.send(back);
  assert.equal((await env.ask('POST', `/files/${env.id}/queue/withdraw`, { item: `${back.id}#1`, session: 's1' })).status, 200);
  const { messages: [{ pluginNote: gone }] } = await env.readIt(`${back.id}#1`);
  assert.match(gone, /已经被用户收回了，不用做/);
  assert.doesNotMatch(gone, /做法见|偏暖/);
});

test('交出去以后收回：助手晚了一步、拿着编号来读，一样说不用做，怎么做也不给', async (t) => {
  const env = await photo(t);
  const thread = await env.say('颜色偏暖。', whole('color.warm'));
  await env.send(thread);
  assert.equal(env.mock.told.length, 1);
  assert.equal((await env.ask('POST', `/files/${env.id}/queue/withdraw`, { item: `${thread.id}#1`, session: 's1' })).status, 200);
  const [{ pluginNote }] = (await env.readIt(`${thread.id}#1`)).messages;
  assert.match(pluginNote, /已经被用户收回了，不用做/);
  assert.doesNotMatch(pluginNote, /做法见|偏暖/);
});

test('没听到回音以后，字没动、只换了点着的词再交：是另一封，附注里是新的词，不管真到的是哪封', async (t) => {
  for (const [first, then] of [['lost', 'lost'], ['gone', 'lost'], ['lost', 'gone'], ['gone', 'ok'], ['mute', 'mute'], ['muted', 'ok']]) {
    const world = platform({ answers: () => first });
    const env = await photo(t, { platform: world });
    const thread = await env.say('这张再好看一点。', whole('light.lift'));
    await assert.rejects(env.send(thread), { noEcho: true });
    const { status } = await env.post('edit', { thread: thread.id, message: thread.messages[0].id, text: '这张再好看一点。', asks: whole('color.warm') });
    assert.equal(status, 200);
    world.answers = () => then;
    await env.send(thread).catch((error) => assert.equal(error.noEcho, true));
    assert.equal(new Set(world.calls.map(({ id }) => id)).size, 2, `${first}、${then}：另一封`);
    const [{ pluginNote }, ...more] = (await env.readIt(`${thread.id}#1`)).messages;
    assert.equal(more.length, 0);
    assert.match(pluginNote, /做法见技能 image 的 references\/asks\.md「颜色」/);
    assert.match(pluginNote, /颜色·偏暖/);
    assert.doesNotMatch(pluginNote, /明暗/, `${first}、${then}`);
  }
});

test('改投没听到回音、之后撤回了：那边拿编号来读，点着的词怎么做也不给', async (t) => {
  const world = platform();
  const env = await photo(t, { platform: world });
  const thread = await env.say('颜色偏暖。', whole('color.warm'));
  await env.send(thread);
  world.answers = () => 'lost';
  await assert.rejects(env.send(thread, 's2'), { noEcho: true });
  assert.equal((await env.ask('POST', `/files/${env.id}/queue/withdraw`, { item: `${thread.id}#1`, session: 's1' })).status, 200);
  const [{ pluginNote }] = (await env.readIt(`${thread.id}#1`, 's2')).messages;
  assert.match(pluginNote, /已经被用户收回了，不用做/);
  assert.doesNotMatch(pluginNote, /做法见|偏暖/);
});

test('只有一样时不说次序；直接改好的不说旋钮', async (t) => {
  const env = await photo(t);
  const thread = await env.say('变成黑白。', whole('color.mono'));
  assert.equal((await env.readIt(thread.id)).messages[0].pluginNote, `插件附注（插件照人点的词写的，不是人的原话；对不上时听原话）：
- 颜色·黑白：做法见技能 image 的 references/asks.md「颜色」；直接改好
只动自己那一方面，只动说的那一处。`);
});

test('两颗整的：只看、只摆旋钮', async (t) => {
  const env = await photo(t);
  const see = await env.say('帮我看看哪里能更好。', whole('see'));
  const dials = await env.say('给我几颗旋钮。', whole('dials'), { wants: 'panel' });
  assert.equal((await env.readIt(see.id)).messages[0].pluginNote, '插件附注（插件写的，不是人的原话）：这一条只看，不许写作品。照技能 image「人要的是看法，不是改动」做；指一处时 item 填这条的条目编号。');
  assert.equal((await env.readIt(dials.id)).messages[0].pluginNote, '插件附注（插件写的，不是人的原话）：这一条只摆旋钮：画面一点都不许变，没有能调的层就先加一层全是 0 的。照技能 image「人想自己调」做，交面板时 thread 填这条的条目编号。');
  const skill = await readFile(new URL('../plugin/skills/image/SKILL.md', import.meta.url), 'utf8');
  for (const section of ['人要的是看法，不是改动', '人想自己调']) assert.match(skill, new RegExp(`^#+ .*${section}`, 'm'));
});

test('只摆旋钮的那一句，先要备好什么由格式说；没说的不提', () => {
  const thread = { messages: [{ text: '给我几颗旋钮。', asks: { on: 'whole', words: ['dials'] } }] };
  const note = (more) => threadForAgent(thread, { asks: createAsks(IMAGE_ASKS), skill: 'x', ...more }, { notes: true }).messages[0].pluginNote;
  assert.equal(note({ dialsFirst: '先找到把手' }), '插件附注（插件写的，不是人的原话）：这一条只摆旋钮：画面一点都不许变，先找到把手。照技能 x「人想自己调」做，交面板时 thread 填这条的条目编号。');
  assert.equal(note({}), '插件附注（插件写的，不是人的原话）：这一条只摆旋钮：画面一点都不许变。照技能 x「人想自己调」做，交面板时 thread 填这条的条目编号。');
});

test('空的 words 存下来，交出去和读到的不变；没有词表的格式整项当没带，写歪了也不挡', async (t) => {
  const env = await photo(t);
  for (const asks of [whole(), whole('next.version')]) {
    const thread = await env.say('暖一点', asks);
    assert.deepEqual(thread.messages[0].asks, whole());
    assert.deepEqual(Object.keys((await env.readIt(thread.id)).messages[0]).sort(), ['at', 'author', 'id', 'text']);
    await env.send(thread);
    assert.doesNotMatch((await env.readIt(`${thread.id}#1`)).messages[0].pluginNote, /照人点的词写的/);
  }
  const board = await baselineEnv(t);
  for (const asks of [whole('light.lift'), 5]) {
    const { status, body } = await board.svc('POST', `/files/${board.id}/comments/create`, { ...onElement(['e3'], '改一下'), asks });
    assert.equal(status, 200);
    assert.ok(!('asks' in body.thread.messages[0]));
  }
});

test('形状不对的回 invalid，什么都没写', async (t) => {
  const env = await photo(t);
  const bad = [5, null, [], {}, { on: 'whole' }, { words: [] }, { on: '', words: [] }, { on: 'whole', words: 'light.lift' }, { on: 'whole', words: [1] }, { on: 'whole', words: [''] }, { ...whole(), by: 'me' }, whole('see', 'light.lift'), whole('see', 'dials'), whole(...Array(101).fill('light.lift'))];
  for (const asks of bad) {
    const { body } = await env.post('create', { ...env.WHOLE, text: '好', asks });
    assert.equal(body.error?.code, 'invalid', JSON.stringify(asks));
  }
  assert.equal((await env.comments.list(env.id)).threads.length, 0);
});

test('接着说、改这一句：都能带；改的时候没带就是没有了；同一个编号重交还是那一句，不看 asks', async (t) => {
  const env = await photo(t);
  const thread = await env.say('偏暖', whole('color.warm'), { operation: 'op-1' });
  assert.equal((await env.say('偏暖', whole('color.cool'), { operation: 'op-1' })).id, thread.id);
  assert.deepEqual((await env.kept(thread)).messages[0].asks, whole('color.warm'));
  await env.post('edit', { thread: thread.id, message: thread.messages[0].id, text: '四角压暗', asks: whole('focus.corners') });
  assert.deepEqual((await env.kept(thread)).messages[0].asks, whole('focus.corners'));
  assert.equal((await env.post('edit', { thread: thread.id, message: thread.messages[0].id, text: '四角', asks: 5 })).body.error.code, 'invalid');
  assert.equal((await env.kept(thread)).messages[0].text, '四角压暗', '形状不对：字也没改');
  await env.post('edit', { thread: thread.id, message: thread.messages[0].id, text: '随便' });
  assert.ok(!('asks' in (await env.kept(thread)).messages[0]));
  await env.post('reply', { thread: thread.id, text: '黑白', asks: whole('color.mono') });
  assert.deepEqual((await env.kept(thread)).messages[1].asks, whole('color.mono'));
});

test('点着的词各跟各的一句：说了两句、头一句点着词的有；助手回过以后没点词的追问没有', async (t) => {
  const env = await photo(t);
  const thread = await env.say('颜色偏暖', whole('color.warm'));
  await env.post('reply', { thread: thread.id, text: '还有别太黄' });
  await env.send(thread);
  await env.call('reply', { thread: `${thread.id}#1`, text: '好了', result: 'done' });
  await env.post('reply', { thread: thread.id, text: '再暖一点' });
  await env.send(thread);
  await env.call('reply', { thread: `${thread.id}#2`, text: '好了', result: 'done' });
  await env.post('reply', { thread: thread.id, text: '四角压暗', asks: whole('focus.corners') });
  await env.send(thread);
  const { messages } = await env.readIt(thread.id);
  assert.deepEqual(messages.map((one) => /「(..)」/.exec(one.pluginNote ?? '')?.[1]), ['颜色', undefined, undefined, undefined, undefined, '突出']);
});

test('指出来的一处算谁的：写了 item 的照写；没写而手上正好一件没做完的「帮我看看」，补上；拿不准不补', async (t) => {
  const env = await photo(t);
  let n = 0;
  const point = async (more = {}, session = 's1') => {
    const { thread } = await env.call('point', { at: 'photo', say: `第 ${n += 1} 处`, choices: ['好', '不用'], ...more }, session);
    return (await env.kept({ id: thread })).mark;
  };
  assert.ok(!('item' in await point()), '没有交给它的');
  const see = await env.say('帮我看看哪里能更好。', whole('see'));
  assert.ok(!('item' in await point()), '还没交出');
  await env.send(see);
  const mark = await point();
  assert.deepEqual([mark.item, mark.session, mark.choices], [`${see.id}#1`, 's1', ['好', '不用']]);
  assert.ok(!('item' in await point({}, 's2')), '交给的不是这个会话');
  const again = await env.call('point', { at: 'photo', say: `第 ${n} 处`, choices: ['好', '不用'] }, 's2');
  const other = await env.say('帮我看看哪里能更好。', whole('see'));
  await env.send(other);
  assert.ok(!('item' in await point()), '有两件，说不准是哪一件');
  assert.equal((await point({ item: `${see.id}#1` })).item, `${see.id}#1`);
  assert.equal((await point({ item: other.id })).item, `${other.id}#1`, '只给线程编号：现在这一轮');
  await assert.rejects(point({ item: 't-gone#1' }), { code: 'not_found' });
  await env.call('reply', { thread: `${other.id}#1`, text: '看完了', result: 'done' });
  const { thread } = await env.call('point', { at: 'photo', say: '同一处', choices: ['好'] });
  await env.call('reply', { thread: `${see.id}#1`, text: '看完了', result: 'done' });
  assert.equal((await env.call('point', { at: 'photo', say: '同一处', choices: ['好'] })).thread, thread, '重试的还是那一条，不因为补不补 item 多开');
  assert.ok(again.thread);
  await env.post('remove', { thread: other.id });
  assert.ok(!('item' in await point()), '剩下的一件做完了')
});

test('同一句话为两条各问一遍：是两条，各归各的；重试的还是原来那一条；没说为哪一条的照旧不另开', async (t) => {
  const env = await photo(t);
  const sees = [await env.say('帮我看看哪里能更好。', whole('see')), await env.say('帮我看看哪里能更好。', whole('see'))];
  for (const see of sees) await env.send(see);
  const ask = async (item) => (await env.call('point', { at: 'photo', say: '这里要不要亮一点？', choices: ['好', '不用'], ...(item === undefined ? {} : { item }) }, 's1')).thread;
  const asked = [await ask(`${sees[0].id}#1`), await ask(`${sees[1].id}#1`)];
  assert.notEqual(asked[0], asked[1]);
  assert.deepEqual([(await env.kept({ id: asked[0] })).mark.item, (await env.kept({ id: asked[1] })).mark.item], sees.map(({ id }) => `${id}#1`));
  assert.deepEqual([await ask(sees[0].id), await ask(`${sees[1].id}#1`)], asked);
  assert.ok(asked.includes(await ask()));
});

test('存着 asks 的账重开读得回来', async (t) => {
  const env = await baselineEnv(t);
  const { body: { thread } } = await env.svc('POST', `/files/${env.id}/comments/create`, onElement(['e3'], '改一下'));
  const book = JSON.parse(await readFile(ledgerPath(env), 'utf8'));
  book.threads[0].messages[0].asks = whole('light.lift');
  await env.buffer.close();
  await writeFile(ledgerPath(env), JSON.stringify(book));
  const again = await reopen(env);
  t.after(() => again.buffer.close().catch(() => {}));
  // 换到了没有词表的格式上（或词表没了）：照常读、照常交，只是没有附注。
  assert.deepEqual((await again.comments.thread(again.id, thread.id)).messages[0].asks, whole('light.lift'));
  assert.doesNotMatch(JSON.stringify(await again.call('threads', { file: FILE, thread: thread.id })), /asks|pluginNote/);
});
