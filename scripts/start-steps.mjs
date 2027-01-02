// 按 ↑，助手当场开始：交出去写什么、助手来读了变「在做」、做完、撤回、点现成答法，没交成的三种各写什么。
// 白板（harness.mjs）、文档（harness-markdown.mjs）、网页（harness-html.mjs）、图片（harness-image.mjs）走的是同一套，各自交来一个 `a`：
//   open()             新开一份，回答文件名
//   compose(n, words)  在第 n 处开留话框写上这句，不发
//   card(id)           把这条的气泡开着（发完自己会开的就等它开）；回答是不是它自己开的
//   staysClosed        写完气泡不会自己开（网页：还在指东西）
//   strips             交出去以后画面上另有一小条说着（图片）：不弹提示
//   away()             气泡、列表收起来
//   ask(file)          助手在第 0 处问一句、给两个现成答法，回答 point 工具的回答
//   write(file, item)  助手带着条目编号改第 1 处
//   reopen(file, id)   人把关掉的这一条重新打开
//   comment(file, body) 照这个写一条，不发（回给别的会话的，画面上没有现成的写法）；OTHER 是另一个会话
//   ev、click(选择器, 字)、shot、until、sleep、artifact(操作, 入参)、queue(文件, 动作, 入参)、starts（start-rig.mjs）、SESSION
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';

const DEEP = '((selector) => { const out = []; const walk = (root) => { out.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll(\'*\')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return out.filter((node) => node.getClientRects().length > 0); })';
/** 开着的气泡：里面的字、最后一句底下那一行、那一行的按钮、现成答法和它底下那句。 */
const CARD = `(() => {
  const line = ${DEEP}('[data-comment-card] [data-comment-status]')[0];
  return {
    text: ${DEEP}('[data-comment-card]').map((node) => node.innerText).join('\\n'),
    line: line?.querySelector('span')?.innerText ?? '', button: line?.querySelector('button')?.innerText ?? '',
    choices: ${DEEP}('[data-comment-choice]').map((node) => ({ text: node.textContent, off: node.disabled })), note: ${DEEP}('.cds-talk-choices-note').map((node) => node.innerText).join(),
  };
})()`;
const TOP = `(() => { const box = ${DEEP}('.ca-chrome .cc-problem')[0]; return box?.querySelector('.cc-what')?.textContent ?? ''; })()`;
const TOAST = `${DEEP}('[data-toast]').map((node) => node.innerText).join('\\n')`;

/** 逐帧记着：气泡那一行的每个节点先后写过什么，弹过哪些提示。 */
const WATCH = `(() => {
  const now = window.__startWatch = { nodes: new Map(), toasts: new Set() };
  const look = () => {
    if (window.__startWatch !== now) return;
    for (const node of ${DEEP}('[data-comment-card] [data-comment-status] [role=status]')) {
      const said = now.nodes.get(node) ?? [];
      if (said.at(-1) !== node.textContent) now.nodes.set(node, [...said, node.textContent]);
    }
    for (const node of ${DEEP}('[data-toast]')) now.toasts.add(node.innerText);
    requestAnimationFrame(look);
  };
  look();
})()`;
const WATCHED = `(() => { const now = window.__startWatch; return { lines: [...now.nodes.values()], toasts: [...now.toasts] }; })()`;

export const START_CHECKS = ['start-now', 'start-withdraw', 'start-choice', 'start-refused', 'start-silent', 'start-parts', 'start-again', 'start-panel', 'start-archived', 'start-asleep'];

const must = (ok, what, seen) => {
  if (!ok) throw new Error(`${what}${seen === undefined ? '' : `：${JSON.stringify(seen)}`}`);
};

export function startSteps(a) {
  const { until, starts } = a;
  const { world } = starts;
  const card = () => a.ev(CARD);
  const seen = (what, holds) => until(what, async () => { const now = await card(); return holds(now) && now; })
    .catch(async (error) => { throw new Error(`${error.message}；气泡现在是 ${JSON.stringify(await card())}`); });
  const line = (words, button = '') => seen(`那一行写「${words}」`, (now) => now.line === words && now.button === button);
  /** 左上名字旁的那一句；没有是空的。 */
  const topLeft = (words) => {
    let now;
    return until(`左上写「${words}」`, async () => (now = await a.ev(TOP)) === words).catch((error) => { throw new Error(`${error.message}；现在是「${now}」`); });
  };
  const threads = async (file) => (await a.artifact('threads', { file, status: 'all' })).threads;
  /** 在第 n 处说一句、按 ↑：回答新的那条的编号。 */
  const say = async (file, n, words) => {
    const before = new Set((await threads(file)).map((one) => one.id));
    await a.compose(n, words);
    await a.click('[data-cds-part=send]');
    return until('多了一条', async () => (await threads(file)).find((one) => !before.has(one.id))?.id);
  };
  /** 聊天里那条只有三样：在哪份哪一处、人的话、编号，末尾一句先读再动手。 */
  const plainly = (message, file, words, item) => {
    const [head, number, gap, ending, ...more] = message.split('\n');
    must(head.startsWith(`用户在〔${file} · `) && head.endsWith(`〕${words}`) && number === `[Coda Artifacts 批注 ${item}]` && gap === '' && ending.startsWith('（先用 ') && more.length === 0, '聊天里那条不只是三样加一句先读', message);
  };
  /** 一步：走完不管过没过，会话那头都放回平常的样子。 */
  const step = (id, title, run) => [id, title, async () => {
    try {
      const counts = () => ({ calls: world.calls.length, taken: world.taken.length });
      const from = counts();
      return await run(await a.open(), () => { const now = counts(); return { calls: now.calls - from.calls, taken: now.taken - from.taken }; });
    } finally {
      await a.away().catch(() => {});
      starts.reset();
    }
  }];
  const equal = (now, want, what) => must(JSON.stringify(now) === JSON.stringify(want), what, now);

  return [
    step('start-now', '按 ↑ 当场交给助手：气泡写「交给它了」，助手拿编号来读变「在做」，报了结果那一行收掉', async (file, counts) => {
      await a.ev(WATCH);
      const id = await say(file, 0, '这里短一点');
      const item = `${id}#1`;
      await until('叫到了', () => counts().taken === 1);
      equal(counts(), { calls: 1, taken: 1 }, '应该只叫一次');
      const { session, message } = world.taken.at(-1);
      must(session === a.SESSION, '交错了会话', session);
      plainly(message, file, '说：这里短一点', item);
      // 气泡不会自己开的，先等到提示再去开：回答还在路上就开了的，产品照规矩不弹。
      if (a.staysClosed) await until('气泡没开，弹了提示', async () => (await a.ev(WATCHED)).toasts.some((each) => each.includes('交给它了')));
      const own = await a.card(id) === true;
      await line('交给它了');
      const words = (node) => node.length > 1 && node.at(-1) === '交给它了';
      await until('逐帧记着的那份也看到了', async () => (await a.ev(WATCHED)).lines.some((node) => node.at(-1) === '交给它了'));
      const { lines, toasts } = await a.ev(WATCHED);
      // 气泡自己开着的，那一行写了就不另弹；气泡没开的才弹。
      equal(toasts.filter((each) => each.includes('交给它了')).length, own || a.strips ? 0 : 1, own || a.strips ? '画面上写着，又弹了一条一样的' : '气泡没开，也没弹提示');
      // 读屏只念先在那儿、后来变了字的：同一个节点，前面写的是别的。
      must(lines.some(words), '那一行是带着字新冒出来的，读屏念不出', lines);
      await a.shot('交出去');
      const { thread } = await a.artifact('threads', { file, thread: item });
      const note = thread.messages.at(-1).pluginNote ?? '';
      must(thread.messages.at(-1).text === '这里短一点' && note.startsWith('插件附注（Coda Artifacts 写的，不是用户的话）') && note.includes(item), '附注不对', thread.messages);
      const doing = await line('在做');
      must(!doing.text.includes('附注'), '附注给人看见了', doing);
      await a.shot('在做');
      await a.artifact('reply', { file, thread: item, text: '改好了。', result: 'done' });
      await seen('助手回了，那一行收掉', (now) => now.text.includes('改好了。') && now.line === '');
      equal(counts(), { calls: 1, taken: 1 }, '做完以后又叫了');
      return message.replaceAll('\n', ' ⏎ ');
    }),
    step('start-withdraw', '交出去又撤回：气泡回到「先记下了」，助手来读、来写都知道不用做；再交是新的一轮', async (file, counts) => {
      const id = await say(file, 1, '这句先别动');
      await a.card(id);
      await line('交给它了');
      await a.queue(file, 'withdraw', { item: `${id}#1`, session: a.SESSION });
      await line('先记下了，还没发给助手', '发给助手');
      const { thread } = await a.artifact('threads', { file, thread: `${id}#1` });
      must(thread.messages.at(-1).pluginNote?.includes('已经被用户收回了，不用做'), '来读时没说收回了', thread.messages);
      const wrote = await a.write(file, `${id}#1`).then((answer) => JSON.stringify(answer), (error) => error.message);
      must(/撤回|收回/.test(wrote), '撤回了的还写得进去', wrote);
      await a.click('[data-comment-card] [data-comment-status] button');
      await line('交给它了');
      plainly(world.taken.at(-1).message, file, '说：这句先别动', `${id}#2`);
      equal(counts(), { calls: 2, taken: 2 }, '应该各叫一次');
    }),
    step('start-choice', '点助手给的现成答法：当场交给它，聊天里写明是选的', async (file, counts) => {
      const { thread: id } = await a.ask(file);
      await a.card(id);
      const asked = await seen('答法出来', (now) => now.choices.length === 2);
      must(asked.note === '点一个或打字就交给提问的会话。', '叫得动时底下那句不对', asked.note);
      await a.click('[data-comment-choice]', '删掉');
      const said = await line('已交给提问的会话');
      must(said.choices.every((one) => one.off), '答过了答法还能点', said);
      plainly(world.taken.at(-1).message, file, '选了它给的：「删掉」', `${id}#1`);
      equal(counts(), { calls: 1, taken: 1 }, '应该只叫一次');
    }),
    step('start-refused', '平台当场挡下的两种：没给这组权限，说现在做不了；都写明没送到和原因，能再试一次；没收的换一个编号再叫', async (file, counts) => {
      world.answers = () => 'forbidden';
      const id = await say(file, 0, '平台不让时说的');
      await a.card(id);
      await line('没送到：插件没有做这件事的权限', '再试一次');
      await topLeft('没送到 1 条');
      equal(counts(), { calls: 1, taken: 0 }, '没有权限时应该叫一次');
      await a.shot('没给权限');
      world.answers = () => 'refuse';
      await a.click('[data-comment-card] [data-comment-status] button');
      await line('没送到：现在做不了', '再试一次');
      equal(counts(), { calls: 2, taken: 0 }, '再试应该又叫一次');
      world.answers = () => 'ok';
      await a.click('[data-comment-card] [data-comment-status] button');
      await line('交给它了');
      await topLeft('');
      equal(counts(), { calls: 3, taken: 1 }, '能收了应该叫到');
      await a.shot('后来交到了');
    }),
    step('start-silent', '一直没有回音：等着时写「正在交给它…」；只叫一次、不自己再叫，气泡和左上都写「没听到回音，先记下了」，弹的标题是「没听到回音」；关掉了左上不再数；点「再试一次」还是那一份', async (file, counts) => {
      let answer;
      world.answers = () => new Promise((resolve) => { answer = () => resolve('mute'); });
      const id = await say(file, 0, '没回音时说的');
      await a.card(id);
      await line('正在交给它…');
      await a.shot('等着');
      world.answers = () => 'mute';
      answer();
      await line('没听到回音，先记下了', '再试一次');
      await topLeft('没听到回音，先记下了');
      equal(counts(), { calls: 1, taken: 1 }, '应该只叫一次');
      const toast = await a.ev(TOAST);
      must(toast.startsWith('没听到回音') && toast.includes('它可能已经收到了。再试一次不会多出一条；换一个会话再交，两边可能都会做。') && !toast.includes('没有交给'), '弹的那句不对', toast);
      await a.shot('没有回音');
      await a.artifact('resolve', { file, thread: id });
      await topLeft('');
      await a.shot('关掉了');
      must(counts().calls === 1, '关掉以后又叫了', counts());
      await a.reopen(file, id);
      await topLeft('没听到回音，先记下了');
      await a.card(id);
      world.answers = () => 'ok';
      await a.click('[data-comment-card] [data-comment-status] button');
      await line('交给它了');
      const same = new Set(world.calls.slice(-2).map(({ id: call, message }) => `${call} ${message}`));
      equal([counts(), same.size], [{ calls: 2, taken: 1 }, 1], '再试一次应该还是那一份');
    }),
    step('start-panel', '「调整」里写一句要块能调的：正在交写「正在发…」；没有回音写「没听到回音，先记下了」，不写还没送到；再发一次还是那一份', async (file, counts) => {
      let answer;
      world.answers = () => new Promise((resolve) => { answer = () => resolve('mute'); });
      const says = () => a.ev(`${DEEP}('.cds-tune-ask ~ .cds-tune-told, .cds-tune-block-scroll .cds-tune-told').map((node) => node.innerText.replace(/\\s+/g, ' ').trim()).at(-1) ?? ''`);
      const said = (words) => until(`「调整」里写「${words}」`, async () => (await says()) === words).catch(async (error) => { throw new Error(`${error.message}；现在是「${await says()}」`); });
      await a.click('.ca-chrome .cc-tr [data-id="tune"]');
      await until('写一句的框', () => a.ev(`${DEEP}('.cds-tune-ask textarea').length === 1`));
      await a.ev(`(() => { const box = ${DEEP}('.cds-tune-ask textarea')[0]; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, '给我一块能调疏密的'); box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await a.click('.cds-tune-ask button', '发送');
      await said('正在发…');
      await until('叫了', () => answer);
      world.answers = () => 'mute';
      answer();
      await said('没听到回音，先记下了 再发一次');
      equal(counts(), { calls: 1, taken: 1 }, '应该只叫一次');
      await a.shot('调整里没有回音');
      world.answers = () => 'ok';
      await a.click('.cds-tune-told button', '再发一次');
      await said('交给它了');
      equal([counts(), new Set(world.calls.slice(-2).map((one) => one.id)).size], [{ calls: 2, taken: 1 }, 1], '再发一次应该还是那一份');
      await a.shot('调整里交给它了');
    }),
    step('start-parts', '「全部发给助手」分给两个会话：一个归档、一个没有回音，提示和左上都各数各的；只剩没有回音的写「有 1 条没听到回音」，不写没送到；再点一次还是那一份', async (file, counts) => {
      world.answers = (n, { session }) => (session === a.OTHER ? 'mute' : starts.archived.has(session) ? 'archived' : 'ok');
      const { thread: mine } = await a.comment(file, { text: '这条给自己的会话' });
      const { thread: other } = await a.comment(file, { text: '这条回给另一个会话', mark: { id: 'm-parts', session: a.OTHER, say: '我在改这儿' } });
      const button = '[data-comments-send-all]';
      const label = () => a.ev(`${DEEP}('${button}')[0]?.innerText ?? ''`);
      await a.click('.ca-chrome .cc-tr [data-id="comments"]');
      await until('按钮上写着两条', async () => (await label()).includes('（2）'));
      starts.archived.add(a.SESSION);
      await a.click(button);
      const mixed = await until('弹了提示', () => a.ev(TOAST));
      must(mixed.startsWith('有 1 条没送到，1 条没听到回音') && mixed.includes('没送到的原因：会话已归档。没听到回音的，它可能已经收到了。'), '两样都有时弹的那句不对', mixed);
      await topLeft('没送到 1 条，1 条没听到回音');
      equal(counts(), { calls: 2, taken: 1 }, '两个会话各叫一次');
      await a.shot('两样都有');
      starts.archived.clear();
      await a.click(button);
      const toast = await until('换了一条提示', async () => { const now = await a.ev(TOAST); return now.includes('有 1 条没听到回音') && now; });
      must(toast.includes('它可能已经收到了，可以再点一次，不会多出一条。') && toast.includes('其余 1 条已发给'), '弹的那句不对', toast);
      equal(counts(), { calls: 4, taken: 2 }, '两个会话又各叫一次');
      await topLeft('没听到回音，先记下了');
      await a.shot('有一条没听到回音');
      world.answers = () => 'ok';
      await until('按钮上只剩一条', async () => (await label()).includes('（1）'));
      await a.click(button);
      await topLeft('');
      const same = new Set(world.calls.filter(({ session }) => session === a.OTHER).slice(-3).map(({ id, message }) => `${id} ${message}`));
      equal([counts(), same.size], [{ calls: 5, taken: 2 }, 1], '再点一次应该还是那一份');
      must([mine, other].every(Boolean) && mine.id !== other.id, '两条没写成', [mine, other]);
      if (await a.ev(`${DEEP}('[data-comments-panel]').length > 0`)) await a.closeList();
      return `${mixed}；${toast}`.replaceAll('\n', ' ⏎ ');
    }),
    step('start-again', '两条一封没听到回音：弹的那句写明几条一起再交、单挑一条各会怎样；点左上的「再试一次」照原来那封再交，只叫一次、还是原来那一份', async (file, counts) => {
      world.answers = () => 'mute';
      for (const text of ['一起交的头一条', '一起交的第二条']) await a.comment(file, { text });
      const button = '[data-comments-send-all]';
      await a.click('.ca-chrome .cc-tr [data-id="comments"]');
      await until('按钮上写着两条', async () => (await a.ev(`${DEEP}('${button}')[0]?.innerText ?? ''`)).includes('（2）'));
      await a.click(button);
      await topLeft('没听到回音，先记下了');
      const toast = await until('弹了提示', () => a.ev(TOAST));
      must(toast.startsWith('没听到回音') && toast.includes('几条一起再交一次不会多出一条，单挑一条再试可能会；换一个会话再交，两边可能都会做。'), '弹的那句不对', toast);
      equal(counts(), { calls: 1, taken: 1 }, '两条应该是一封，叫一次');
      await a.shot('两条一封没有回音');
      if (await a.ev(`${DEEP}('[data-comments-panel]').length > 0`)) await a.closeList();
      world.answers = () => 'ok';
      await a.click('.ca-chrome .cc-problem .cc-b:not(.cc-what)');
      await topLeft('');
      const same = new Set(world.calls.slice(-2).map(({ id, message }) => `${id} ${message}`));
      equal([counts(), same.size], [{ calls: 2, taken: 1 }, 1], '左上再试一次应该只叫一次、还是那一份');
      return toast.replaceAll('\n', ' ⏎ ');
    }),
    step('start-archived', '会话归档了：不开始，写「这个会话归档了，换一个」', async (file, counts) => {
      starts.archived.add(a.SESSION);
      const id = await say(file, 1, '归档以后说的');
      await a.card(id);
      await line('这个会话归档了，换一个', '再试一次');
      equal(counts(), { calls: 1, taken: 0 }, '归档了的应该只问一次');
      await a.shot('归档了');
    }),
    step('start-asleep', '升级以前就开着的会话收下、不开始：先写「交给它了」，过一会儿气泡和左上都写「还没开始」和要怎么办、没有再试一次；它一开始就换回来', async (file, counts) => {
      starts.turns.rest();
      world.old.add(a.SESSION);
      const id = await say(file, 0, '还没开始时说的');
      await a.card(id);
      const asleep = await seen('气泡写了还没开始', (now) => /^「.+」还没开始。在会话里发一句话，它就会接着做$/.test(now.line) && now.button === '');
      await topLeft(asleep.line);
      equal(counts(), { calls: 1, taken: 1 }, '应该只叫一次');
      must(!(await a.ev(`${DEEP}('.ca-chrome .cc-problem .cc-b:not(.cc-what)').length > 0`)), '左上不该有再试一次');
      await a.shot('还没开始');
      world.old.clear();
      starts.turns.end();
      await line('交给它了');
      await topLeft('');
      return asleep.line;
    }),
  ];
}

/* ---- 白板 ---- */

const BOARD = 'start.board.json';
const NOTES = ['这一张写得太长了，读起来费劲', '这一张先别动'].map((text, i) => ({ id: `n${i}`, type: 'note', x: 0, y: i * 220, w: 240, h: 160, color: 'yellow', text, tilt: 0 }));

/** 没交成的三步，在小卡片上看。编号和通用的那三步一样，顶替它们。 */
function smallCardSteps(a, { ui }) {
  const { until, starts } = a;
  const { world } = starts;
  const SMALL = '.ask[data-size=small]';
  const text = (selector) => a.ev(`${DEEP}(${JSON.stringify(selector)})[0]?.textContent ?? ''`);
  const words = () => a.ev(`${DEEP}(${JSON.stringify(`${SMALL} textarea`)})[0]?.value ?? null`);
  const says = (what, selector, want) => until(what, async () => want(await text(selector))).catch(async (error) => { throw new Error(`${error.message}；现在是「${await text(selector)}」`); });
  const wrong = (want) => says(`小卡片上写「${want}」`, `${SMALL} [data-wrong]`, (now) => now === want);
  const top = (want) => says(`左上写「${want}」`, '.ca-chrome .cc-problem .cc-what', (now) => now === want);
  const press = () => a.click(`${SMALL} [data-cds-part=send]`);
  const threads = async (file) => (await a.artifact('threads', { file, status: 'all' })).threads;
  const same = (now, want, what) => must(JSON.stringify(now) === JSON.stringify(want), what, now);
  const handed = async (said) => {
    await until('交到了，小卡片收了', async () => (await words()) === null);
    await says('小条写着交给它了', '.ask-strip .ask-say', (now) => now === `交给它了：${said}`);
  };
  const step = (id, title, run) => [id, title, async () => {
    const [calls, taken] = [world.calls.length, world.taken.length];
    try {
      return await run(await a.open(), () => [world.calls.length - calls, world.taken.length - taken]);
    } finally {
      await a.away().catch(() => {});
      starts.reset();
    }
  }];
  return [
    step('start-refused', '平台当场挡下的两种：没给这组权限，说现在做不了；那条收回来，小卡片上写明没交成和原因，话还在框里；能收了再点就好', async (file, counts) => {
      const said = '平台不让时说的';
      world.answers = () => 'forbidden';
      await a.compose(0, said);
      await press();
      await says('写明没有权限', `${SMALL} [data-wrong]`, (now) => now.startsWith('没交成。') && now.includes('插件没有做这件事的权限'));
      same([await words(), (await threads(file)).length, counts()], [said, 0, [1, 0]], '没权限时话要留着、那条收回来、只叫一次');
      await a.shot('没给权限');
      world.answers = () => 'refuse';
      await press();
      await says('写明现在做不了', `${SMALL} [data-wrong]`, (now) => now.startsWith('没交成。') && now.includes('现在做不了'));
      same([await words(), (await threads(file)).length, counts()], [said, 0, [2, 0]], '没收时话要留着、那条收回来、又叫一次');
      world.answers = () => 'ok';
      await press();
      await handed(said);
      same([(await threads(file)).length, counts()], [1, [3, 1]], '能收了应该叫到、只有一条');
      await a.shot('后来交到了');
    }),
    step('start-silent', '一直没有回音：等着时写「正在交给它…」；只叫一次、不自己再叫，小卡片和左上都写没听到回音，话和那条都留着；关掉了左上不再数；从气泡里再试一次还是那一份，到了小卡片里的话也清掉', async (file, counts) => {
      const said = '没回音时说的';
      let answer;
      world.answers = () => new Promise((resolve) => { answer = () => resolve('mute'); });
      await a.compose(0, said);
      await press();
      await says('写着正在交', `${SMALL} [data-cds-part=sending-to]`, (now) => now === '正在交给它…');
      await until('叫出去了', () => answer);
      await a.shot('等着');
      world.answers = () => 'mute';
      answer();
      await wrong('没听到回音。它可能已经收到了。再试一次不会多出一条；换一个会话再交，两边可能都会做。');
      await top('没听到回音，先记下了');
      const [{ id }, ...more] = await threads(file);
      same([await words(), more.length, counts()], [said, 0, [1, 1]], '话和那条都该留着，只叫一次');
      await a.shot('没有回音');
      await a.artifact('resolve', { file, thread: id });
      await top('');
      same(counts(), [1, 1], '关掉以后又叫了');
      await a.reopen(file, id);
      await top('没听到回音，先记下了');
      await ui.escape();
      await until('小卡片收了', async () => (await words()) === null);
      // 没写完的那句也在这儿留了个标记，盖在那条的上面：从「全部批注」里点开它。
      await ui.comments();
      await a.click(`[data-comment-row="${id}"]`);
      await says('气泡里写着没听到回音', '[data-comment-card] [data-comment-status] span', (now) => now === '没听到回音，先记下了');
      world.answers = () => 'ok';
      await a.click('[data-comment-card] [data-comment-status] button');
      await says('气泡里写着交给它了', '[data-comment-card] [data-comment-status] span', (now) => now === '交给它了');
      const letters = new Set(world.calls.slice(-2).map(({ id: call, message }) => `${call} ${message}`));
      same([counts(), letters.size, (await threads(file)).length], [[2, 1], 1, 1], '再试一次应该还是那一份、那一条');
      await a.away();
      await a.compose(0, '');
      same(await words(), '', '交到了，小卡片里的话没清掉');
    }),
    step('start-archived', '会话归档了：不开始，那条收回来，小卡片上写「没交成。这个会话归档了，换一个。」，话还在；能交了再点就好', async (file, counts) => {
      const said = '归档以后说的';
      starts.archived.add(a.SESSION);
      await a.compose(1, said);
      await press();
      await wrong('没交成。这个会话归档了，换一个。');
      same([await words(), (await threads(file)).length, counts()], [said, 0, [1, 0]], '归档了话要留着、那条收回来、只问一次');
      await a.shot('归档了');
      starts.archived.clear();
      await press();
      await handed(said);
      same([(await threads(file)).length, counts()], [1, [2, 1]], '能交了应该叫到、只有一条');
    }),
  ];
}

export async function startBoardChecks(h) {
  const { until } = h;
  const { shot, settled, go } = boardPages(h);
  const ui = toolHands(h);
  const { ev } = ui;
  let made = 0;
  let fileId = null;
  const a = {
    strips: true, ev, until, starts: h.starts, SESSION: h.SESSION,
    shot: (name) => shot(`白板-${h.IOS ? 'iPhone' : 'Mac'}-${name}`),
    artifact: h.tool,
    click: async (selector, words = '') => h.clickDeep(selector, words),
    async open() {
      const file = `${made += 1}-${BOARD}`;
      await writeFile(join(h.WORKSPACE, file), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '当场开始', items: NOTES }, null, 2));
      await go(file);
      fileId = (await h.buffer.open({ session: h.SESSION, path: file })).id;
      return file;
    },
    async compose(n, words) {
      await h.mouseClick(await h.center(`#root .wb-surface [data-wb-id="n${n}"]`));
      await ui.pop('say');
      await until('留话框里有光标', () => ev(`${h.DEEP}('[data-cds="CommentComposer"] textarea').length > 0`));
      await h.cdp.send('Input.insertText', { text: words }, h.viewInput());
    },
    async card(id) {
      // 交出去的由小条说着，标记这时不画；没有小条的（没送到、助手问的）点标记；正在交的两样都没有，从「全部批注」里点。
      const [strip, pin, row] = [`.ask-strip[data-thread="${id}"] .ask-say`, `[data-comment-pin="${id}"]`, `[data-comment-row="${id}"]`];
      const from = await until('小条或标记出来', async () => ((await h.deepHas(strip)) ? strip : (await h.deepHas(pin)) ? pin : null), 1500).catch(() => null);
      if (!from) await ui.comments();
      await h.mouseClick(await h.deepCenter(from ?? row));
      await until('气泡开了', () => ev(`${h.DEEP}('[data-comment-card]').some((node) => node.getClientRects().length > 0 && !node.querySelector('.ask'))`));
      await settled();
    },
    async away() {
      await until('气泡收掉', async () => {
        await ui.escape();
        return !(await h.deepHas('[data-comment-card]'));
      });
    },
    ask: (file) => h.tool('point', { file, at: ['n0'], say: '这一张还要留着吗？', choices: ['留着', '删掉'] }),
    write: (file, item) => h.tool('write', { file, item, writes: [{ op: 'update', path: 'elements/n1', patch: { text: '不该写进去的' } }] }),
    queue: (_file, action, body) => h.files(`files/${fileId}/queue/${action}`, body),
    reopen: (_file, id) => h.files(`files/${fileId}/comments/resolve`, { thread: id, resolved: false, session: h.SESSION }),
    comment: (_file, body) => h.files(`files/${fileId}/comments/create`, { anchor: '', label: 'Whole board', location: {}, session: h.SESSION, ...body }),
    OTHER: h.OTHER, closeList: () => ui.comments(),
  };
  // 没听到回音、归档、没收：别的格式写在气泡里，白板写在「说一句」那张小卡片上，没交成的那条收回来、话留在框里。
  const own = new Map(smallCardSteps(a, { ...h, ui }).map(([id, title, run]) => [id, [id, title, run]]));
  for (const step of startSteps(a)) await h.step(...(own.get(step[0]) ?? step));
  // 后面的步骤接着用示例白板。
  await go('sample.board.json');
}
