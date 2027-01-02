// 「请助手做」：人点着词说的一句，怎么收、怎么存、助手读到什么（plugin/lib/asks.mjs，docs/module-api.md 第 10 节「点着词说的」）。
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { askedOf, threadForAgent, wantsPoints } from '../plugin/lib/asks.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { filesMade } from '../plugin/lib/made.mjs';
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
- 明暗·救回暗处：做法见技能 image 的 references/asks.md「明暗」；改好，再留旋钮，留几颗照做法里写的
- 颜色·偏暖：做法见 references/asks.md「颜色」；改好，再留旋钮，留几颗照做法里写的
- 颜色·给几个我挑：做法见 references/asks.md「颜色」；给几个差别明显的样子，给几个照做法里写的
从上往下做，每样只动自己那一方面，动到哪为止照做法里写的，做法没写的只动说的那一处，后做的保住前面做好的。旋钮合进同一块面板。`);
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
只动自己那一方面，动到哪为止照做法里写的，做法没写的只动说的那一处。`);
});

test('两颗整的：只看、只摆旋钮', async (t) => {
  const env = await photo(t);
  const see = await env.say('帮我看看哪里能更好。', whole('see'));
  const dials = await env.say('给我几颗旋钮。', whole('dials'), { wants: 'panel' });
  assert.equal((await env.readIt(see.id)).messages[0].pluginNote, '插件附注（插件写的，不是人的原话）：这一条只看，不许改文件。照技能 image「人要的是看法，不是改动」做；指一处时 item 填这条的条目编号。');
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
  // 六种格式都有词表了：造一种没有的来问。
  for (const asks of [whole('light.lift'), 5]) assert.equal(askedOf({ name: '没有词表' }, asks), undefined);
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
  // 存着的词这种格式的表里没有（换过格式，或词表改过）：照常读、照常交，只是没有附注。
  assert.deepEqual((await again.comments.thread(again.id, thread.id)).messages[0].asks, whole('light.lift'));
  assert.doesNotMatch(JSON.stringify(await again.call('threads', { file: FILE, thread: thread.id })), /asks|pluginNote/);
});

// 一张假的词表：五种留下来的东西都有。`order` 照行的次序。
const tableOf = (...words) => createAsks([{ name: 'row', title: '行', description: '行', on: ['whole'], words: words.map(([name, back]) => ({ name, title: name, say: `要${name}`, back })) }], { most: { rows: 9, words: 9 } });
const noteFor = (words) => threadForAgent({ messages: [{ text: '话', asks: whole(...words.map(([name]) => `row.${name}`)) }] }, { asks: tableOf(...words), skill: 'x' }, { notes: true }).messages[0].pluginNote.split('\n');

test('附注：只指出来的、另存一份的各写各的规矩', () => {
  const [, point, copy] = noteFor([['甲', 'point'], ['乙', 'copy']]);
  assert.equal(point, '- 行·甲：做法见技能 x 的 references/asks.md「行」；只指出来，不改文件：一个毛病一次 artifact_point（at 可以是几处），最多五个，没有就说没有');
  assert.equal(copy, '- 行·乙：做法见 references/asks.md「行」；另存成一份新文件，原件一个字不改，artifact_reply 的 text 里带它的链接');
});

test('附注：先给几个样子挑、后面还有要改的，写明先别写；后面没有要改的照旧', () => {
  const held = '「行·挑」后面这几样先别写，每个样子里都一起做好，人挑的就是最后的样子；要留旋钮的放进同一块面板。';
  const last = (...words) => noteFor(words).at(-1);
  for (const back of ['edit', 'dial']) assert.ok(last(['挑', 'pick'], ['改', back]).endsWith(`后做的保住前面做好的。${held}`), back);
  const many = last(['先', 'dial'], ['挑', 'pick'], ['改', 'dial']);
  assert.ok(many.endsWith(held) && !many.includes('旋钮合进同一块面板'), '那一句已经说了放进同一块面板');
  assert.doesNotMatch(last(['改', 'edit'], ['挑', 'pick']), /先别写/, '改在前面，挑在后面');
  assert.doesNotMatch(last(['挑', 'pick'], ['指', 'point']), /先别写/);
  assert.doesNotMatch(last(['挑', 'pick']), /先别写/);
});

test('要它指出来的：「帮我看看」，或点着只指不改的词；只看最近说的几句', () => {
  const format = { asks: tableOf(['指', 'point'], ['改', 'edit']) };
  const person = (...words) => ({ author: { kind: 'person' }, text: '', asks: whole(...words) });
  const agent = { author: { kind: 'agent' }, text: '' };
  const wants = (...messages) => wantsPoints({ messages }, format);
  assert.deepEqual([wants(person('see')), wants(person('row.指')), wants(person('row.改')), wants(person('row.改', 'row.指')), wants(person())], [true, true, false, true, false]);
  assert.deepEqual([wants(person('row.指'), agent, person('row.改')), wants(person('row.指'), person('row.改'))], [false, true]);
  assert.equal(wantsPoints({ messages: [person('see'), { author: { kind: 'person' }, text: '' }] }, {}), true, '没有词表的格式也不出错');
});

test('指出来的没写 item：点着只指不改的词的那一件，照样补上', async (t) => {
  const env = await photo(t);
  const word = formatOf('a.png').asks.all.find(({ id }) => id === 'color.mono');
  const { back } = word;
  t.after(() => { word.back = back; });
  const mine = await env.say('变成黑白。', whole('color.mono'));
  await env.send(mine);
  const point = async (say) => (await env.kept({ id: (await env.call('point', { at: 'photo', say, choices: ['好'] })).thread })).mark.item;
  assert.equal(await point('改的那种不补'), undefined);
  word.back = 'point';
  assert.equal(await point('指的那种补'), `${mine.id}#1`);
});

// ---- 回话里给出的新文件 ----

const [OLD, SINCE, NEW] = ['2026-12-31T00:00:00.000Z', '2027-01-01T00:00:00.000Z', '2027-01-01T00:00:01.000Z'].map(Date.parse);

test('回话里的链接，哪些算这一轮新做的', async (t) => {
  const env = await photo(t);
  await mkdir(join(env.checkout, '稿'), { recursive: true });
  for (const name of ['新 一份.md', '稿/新的.png', '早就有.md', '一.md', '二.md', '三.md', '100%.md']) await writeFile(join(env.checkout, name), 'x');
  const born = async (path) => (path.endsWith('早就有.md') ? OLD : path.includes('/files/') ? 0 : NEW);
  const made = (text, more) => filesMade({ host: env.mock.host, state: env.state, born, ...more }, { id: env.id, session: 's1', text, since: new Date(SINCE).toISOString() });
  for (const [text, want] of [
    ['放好了：[新的](稿/新的.png)', ['稿/新的.png']],
    ['[新的](./稿/新的.png#那里)', ['稿/新的.png']],
    [`[新的](${join(env.checkout, '稿/新的.png')})`, ['稿/新的.png']],
    ['[新的](<新 一份.md>)', ['新 一份.md']],
    ['[新的](新%20一份.md)', ['新 一份.md']],
    ['[新的](100%25.md)', ['100%.md']],
    ['[坏的编码](100%.md)', []],
    ['[早就有](早就有.md)', []],
    ['[自己](小院.png)', []],
    ['[没有](没有.md)', []],
    ['[目录](稿)', []],
    ['[外面](../外面.md)，[外面](/etc/hosts)', []],
    ['[网址](https://example.com/一.md)，https://example.com/二.md，[会话](coda://threads/abc)', []],
    ['提到 `[代码](一.md)` 和 一.md', []],
    ['[一](一.md)，[一](一.md)，[没有](没有.md)，[二](二.md)，[三](三.md)，[新](稿/新的.png)', ['一.md', '二.md', '三.md']],
    ['没有链接', []],
  ]) assert.deepEqual(await made(text), want, text);
  assert.deepEqual(await made('[一](一.md)', { born: async () => 0 }), [], '系统不记建立时间的不算');
  assert.deepEqual(await made('[一](一.md)', { born: async (path) => (path.includes('/files/') ? OLD : NEW) }), [], '整份换掉的老文件，建立时间是新的，登记得早');
  assert.deepEqual(await made('[一](一.md)', { born: async (path) => (path.includes('/files/') ? NEW : SINCE) }), ['一.md'], '同一刻的算');
  assert.deepEqual(await made('[一](一.md)', { host: { ...env.mock.host, workspace: async () => { throw new Error('问不到'); } } }), [], '问不到工作目录不报错');
});

test('回话记下新文件：报结果的、只回一句的都记；没交给过它的不记；给助手看的不带', async (t) => {
  const env = await photo(t);
  await writeFile(join(env.checkout, '新的.md'), 'x');
  const comments = createComments({ host: env.host, state: env.state, buffer: env.buffer, born: async (path) => (path.endsWith('新的.md') ? Infinity : 0) });
  const last = async ({ id }) => (await comments.list(env.id)).threads.find((one) => one.id === id).messages.at(-1);
  const mine = await comments.create(env.id, { ...env.WHOLE, text: '另存一份', asks: whole() });
  await comments.agentReply(env.id, mine.id, '[新的](新的.md)', { session: 's1' });
  assert.ok(!('files' in await last(mine)), '还没交出去，说不上哪一轮');
  await comments.send(env.id, mine.id, { session: 's1', to: 's1' });
  await comments.agentReply(env.id, mine.id, '[新的](新的.md)', { session: 's1' });
  assert.deepEqual((await last(mine)).files, [{ path: '新的.md' }]);
  await comments.agentReport(env.id, mine.id, 1, '好了，[新的](新的.md)', 'done', { session: 's1' });
  const thread = (await comments.list(env.id)).threads.find(({ id }) => id === mine.id);
  assert.deepEqual(thread.messages.at(-1).files, [{ path: '新的.md' }]);
  await comments.agentReport(env.id, mine.id, 1, '好了', 'done', { session: 's1' });
  assert.ok(!('files' in await last(mine)));
  for (const format of [formatOf('a.png'), {}]) assert.doesNotMatch(JSON.stringify(threadForAgent(thread, format)), /"files"/);
});

for (const result of [undefined, 'done']) for (const over of [false, true]) test(`第一轮迟到的回话${result ? '（带结果）' : '（只回一句）'}：第二轮${over ? '做完了' : '还没做完'}，记着是答第一轮的，也照第一轮认新文件`, async (t) => {
  const times = new Map(), born = async (path) => times.get(path.split('/').at(-1)) ?? 0;
  const env = await photo(t, { born });
  for (const name of ['甲.md', '乙.md']) await writeFile(join(env.checkout, name), 'x');
  const sent = async (n) => Date.parse((await env.comments.items(env.id)).items.find(({ round }) => round === n).sentAt);
  const mine = await env.say('另存一份', whole());
  await env.send(mine);
  times.set('甲.md', await sent(1));
  await env.call('reply', { thread: `${mine.id}#1`, text: '好了', result: 'done' });
  await env.post('reply', { thread: mine.id, text: '再存一份', asks: whole() });
  await env.send(mine);
  times.set('乙.md', await sent(2));
  if (over) await env.call('reply', { thread: `${mine.id}#2`, text: '[乙](乙.md)', result: 'done' });
  await env.call('reply', { thread: `${mine.id}#1`, text: '补一句：[甲](甲.md)，[没有](没有.md)', ...(result ? { result } : {}) });
  await env.call('reply', { thread: mine.id, text: '没写哪一轮：[甲](甲.md)，[乙](乙.md)' });
  const said = (await env.kept(mine)).messages.filter(({ author }) => author.kind === 'agent').map(({ item, files }) => [item, files?.map(({ path }) => path)]);
  assert.deepEqual(said, [[`${mine.id}#1`, undefined], ...(over ? [[`${mine.id}#2`, ['乙.md']]] : []), [`${mine.id}#1`, ['甲.md']], [`${mine.id}#2`, ['乙.md']]]);
  assert.deepEqual((await env.readIt(mine.id)).messages.filter((one) => 'item' in one || 'files' in one), [], '给助手看的不带');
});

for (const result of [undefined, 'done']) test(`第一轮还在做，第二轮就交出去了，第一轮的东西这才做好${result ? '（带结果）' : '（只回一句）'}：算第一轮新做的`, async (t) => {
  const times = new Map();
  const env = await photo(t, { born: async (path) => times.get(path.split('/').at(-1)) ?? 0 });
  await writeFile(join(env.checkout, '甲.md'), 'x');
  const mine = await env.say('下面留白，另存一份', whole());
  await env.send(mine);
  await env.call('write', { item: `${mine.id}#1`, writes: [{ op: 'set', path: 'frame', data: { pad: [0, 0, 20, 0] } }] });
  await env.post('reply', { thread: mine.id, text: '再存一份', asks: whole() });
  await env.send(mine);
  times.set('甲.md', Date.parse((await env.comments.items(env.id)).items.find(({ round }) => round === 2).sentAt) + 1000);
  await env.call('reply', { thread: `${mine.id}#1`, text: '放在[甲](甲.md)里了', ...(result ? { result } : {}) });
  const { item, files } = (await env.kept(mine)).messages.at(-1);
  assert.deepEqual({ item, files }, { item: `${mine.id}#1`, files: [{ path: '甲.md' }] });
});

test('回话答的是哪一轮：没交给过它的不记；没有那一轮的不收，只回一句也一样；交面板的那一句也记', async (t) => {
  const env = await photo(t);
  const mine = await env.say('颜色偏暖。', whole('color.warm'));
  await env.call('reply', { thread: mine.id, text: '先说一句' });
  assert.ok(!('item' in (await env.kept(mine)).messages.at(-1)));
  await env.send(mine);
  for (const more of [{}, { result: 'done' }]) await assert.rejects(env.call('reply', { thread: `${mine.id}#9`, text: '抄错了', ...more }), { code: 'not_found' });
  assert.equal((await env.kept(mine)).messages.length, 2);
  await env.comments.agentReport(env.id, mine.id, 1, '给你几颗旋钮', 'done', { session: 's1', attach: async () => ({ id: 'p', keep: async () => {}, drop: async () => {} }) });
  assert.equal((await env.kept(mine)).messages.at(-1).item, `${mine.id}#1`);
});
