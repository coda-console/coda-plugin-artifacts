// 图片测试台里按 ↑、助手当场开始的几步（harness-image.mjs 跑，名字都以 start- 开头）。
// 气泡里的和另外几种格式同一套（start-steps.mjs）；没听到回音、会话归档时图片写在卡片底下，另走几步。
import assert from 'node:assert/strict';
import { startSteps } from './start-steps.mjs';

export function imageStartSteps(h) {
  const { IOS, WEBKIT, store, run, until, sleep, has, each, click, bar, shot, type, tapPaper, inkOf, layered, visit, tool, service, starts, pins } = h;
  const { world } = starts;
  const CARD = '.ask[data-size=full]';
  const OTHER = 'harness-sibling';
  let id = null;
  const open = async () => {
    starts.others = [{ id: OTHER, spec: { project: 'harness', parent: null }, status: { title: '另一个会话', archived: false } }];
    const one = await layered();
    id = one.id;
    await visit(one.name);
    return one.name;
  };
  const a = {
    strips: true, ev: run, until, sleep, starts, SESSION: h.SESSION, artifact: tool,
    click: async (selector, words) => click(selector, words),
    shot: (name) => shot(`当场-${name}`),
    open,
    async compose(n, words) {
      await tapPaper(await inkOf(['title', 'logo'][n]));
      await click('.ca-chrome .cc-pop button', '说一句');
      await until('留话框里有光标', () => has('.ask[data-size=small] textarea'));
      await type(words);
    },
    async card(one) {
      await until('留话框收了', async () => !(await has('.ask[data-size=small]')) || (await run(`${store}.writing.includes('new')`)));
      await run(`(${store}.setActive(${JSON.stringify(one)}), null)`);
      // 刚开的那一下要让开说的那一层，会挪一次。
      let last = '', still = 0;
      await until('气泡开了、停稳了', async () => {
        const now = await run(`(() => { const { x, y } = ${h.ALL}('[data-comment-card]')[0].getBoundingClientRect(); return x + ' ' + y; })()`);
        still = now === last ? still + 1 : 0;
        last = now;
        return still >= 4;
      });
    },
    away: () => run(`(${store}.setActive(null), null)`),
    ask: (file) => tool('point', { file, at: ['title'], say: '这行字还要留着吗？', choices: ['留着', '删掉'] }),
    write: (file, item) => tool('write', { file, item, writes: [{ op: 'set', path: 'layers/up', data: { kind: 'adjust', name: '不该写进去的', adjust: { type: 'tone', light: 30, contrast: 0, warm: 0, saturation: 0 } } }] }),
    queue: (_file, action, body) => service('POST', `/files/${id}/queue/${action}`, body),
    comment: (_file, body) => service('POST', `/files/${id}/comments/create`, { anchor: '', label: '整张图', location: {}, session: h.SESSION, ...body }),
    OTHER, closeList: () => click('.ca-chrome [data-id="close-block"]'),
  };

  const line = () => each(`${CARD} [data-cds-part=sending-to]`).then(([one]) => one);
  const wrong = () => each(`${CARD} [data-wrong]`).then(([one]) => one);
  const top = () => each('.ca-chrome .cc-problem .cc-what').then(([one]) => one ?? '');
  const strips = () => run(`${h.ALL}('.ask-strip').filter((node) => getComputedStyle(node).visibility !== 'hidden').map((node) => [node.dataset.state, node.querySelector('.ask-say').textContent].join(' '))`);
  const strip = async (state, words) => {
    let now;
    await until(`小条写「${words}」`, async () => { now = await strips(); return now.join() === `${state} ${words}`; }).catch((error) => { throw new Error(`${error.message}；现在是 ${JSON.stringify(now)}`); });
  };
  const threads = async (file) => (await tool('threads', { file, status: 'all' })).threads;
  const press = () => click(`${CARD} [data-cds-part=send]`);
  const card = async (word) => {
    await bar('ask');
    await until('卡片开了', () => has(CARD));
    await click(`${CARD} [data-word="${word}"]`);
  };
  const step = (name, title, walk) => ({ id: name, title, async run() {
    const from = world.calls.length;
    try {
      return await walk(await open(), () => world.calls.length - from);
    } finally {
      await a.away().catch(() => {});
      starts.reset();
    }
  } });

  return [
    // 没听到回音、归档、没收：别的格式写在气泡里，图片写在卡片底下，见下面几步。
    ...startSteps(a).filter(([name]) => !['start-silent', 'start-archived', 'start-refused'].includes(name)).map(([name, title, walk]) => ({ id: name, title, run: walk })),
    step('start-card', '卡片：等着时写「正在交给它…」、不摆「先记下」；没听到回音，卡片不收、写明再试一次不会多出一条，那条留着；再点一次还是那一份，小条写「交给它了」；在气泡里补的那句没听到回音，小条让给气泡说', async (file, counts) => {
      let answer;
      world.answers = () => new Promise((resolve) => { answer = resolve; });
      await card('light.lift');
      const to = await line();
      assert.match(to, /^发给 /);
      await press();
      await until('写着正在交', async () => (await line()) === '正在交给它…');
      assert.deepEqual([await has(`${CARD} [data-cds-part=keep]`), await each(`${CARD} textarea`, '(node) => node.value'), await pins(), await strips()], [false, ['把暗的地方救回来。'], [], []]);
      await until('叫出去了', () => answer);
      await shot('当场-卡片等着');
      world.answers = () => 'mute';
      answer('mute');
      await until('写明没听到回音', async () => (await wrong()) === '没听到回音。它可能已经收到了。再试一次不会多出一条；换一个会话再交，两边可能都会做。');
      await until('左上也写着', async () => (await top()) === '没听到回音，先记下了');
      const [only, ...more] = await threads(file);
      assert.deepEqual([more.length, counts(), await line(), await has(`${CARD} [data-cds-part=keep]`)], [0, 1, to, true]);
      await shot('当场-卡片没回音');
      world.answers = () => 'ok';
      await press();
      await until('听到了就收', async () => !(await has(CARD)));
      await strip('waits', '交给它了：把暗的地方救回来。');
      await until('左上那句没了', async () => (await top()) === '');
      const calls = world.calls.slice(-counts());
      assert.deepEqual([calls.length, new Set(calls.map(({ id: call, message }) => `${call} ${message}`)).size, (await threads(file)).length], [2, 1, 1]);
      assert.ok(calls[0].message.startsWith(`用户在〔${file} · 整张图〕说：把暗的地方救回来。\n[Coda Artifacts 批注 ${only.id}#1]\n`), calls[0].message);
      await shot('当场-小条');
      await tool('threads', { file, thread: `${only.id}#1` });
      await strip('doing', '在做：把暗的地方救回来。');

      // 它做着的时候人在气泡里补一句，这回没听到回音：不再说「在做」，由气泡说。
      await a.card(only.id);
      world.answers = () => 'mute';
      await click('[data-comment-card] textarea');
      if (WEBKIT && IOS) await run(`(${h.ALL}('[data-comment-card] textarea')[0].focus(), null)`);
      await type('再暖一点');
      await click('[data-comment-card] [data-cds-part=send]');
      await until('左上写着', async () => (await top()) === '没听到回音，先记下了');
      assert.deepEqual(await strips(), []);
      await until('气泡里写着、能再试', async () => (await each('[data-comment-card] [data-comment-status] button')).join() === '再试一次');
      await shot('当场-补的那句没回音');
      world.answers = () => 'ok';
      await click('[data-comment-card] [data-comment-status] button');
      await until('又交到了', async () => (await top()) === '' && (await each('[data-comment-card] [data-comment-status] button')).length === 0);
    }),
    step('start-card-top', '卡片没听到回音，点左上的「再试一次」：照原来那封再交，还是没有回音就还写着；交到了卡片自己收、框里的话清掉，小条写「交给它了」，从头到尾一条批注、一封信', async (file, counts) => {
      world.answers = () => 'mute';
      await card('light.lift');
      await press();
      await until('写明没听到回音', async () => (await wrong())?.startsWith('没听到回音。'));
      await until('左上也写着', async () => (await top()) === '没听到回音，先记下了');
      const [only] = await threads(file);
      // 前一次还没回来时点它不算（不重复发），而那句话一直写着，看不出回来没有：没叫出去就再点。
      const again = (calls) => until(`叫到第 ${calls} 次`, async () => {
        if (counts() < calls) await click('.ca-chrome .cc-problem .cc-b:not(.cc-what)');
        return counts() >= calls;
      });
      await again(2);
      await until('左上还写着', async () => (await top()) === '没听到回音，先记下了');
      assert.deepEqual([await has(CARD), await each(`${CARD} textarea`, '(node) => node.value'), (await threads(file)).map((one) => one.id)], [true, ['把暗的地方救回来。'], [only.id]]);
      await shot('当场-左上再试还没回音');
      world.answers = () => 'ok';
      await again(3);
      await until('左上那句没了', async () => (await top()) === '');
      await until('卡片自己收了', async () => !(await has(CARD)));
      await strip('waits', '交给它了：把暗的地方救回来。');
      const calls = world.calls.slice(-counts());
      assert.deepEqual([counts(), new Set(calls.map(({ id: call, message }) => `${call} ${message}`)).size, (await threads(file)).map((one) => one.id)], [3, 1, [only.id]]);
      await shot('当场-左上再试交到了');
      await bar('ask');
      await until('再开是空的', async () => (await each(`${CARD} textarea`, '(node) => node.value')).join() === '');
    }),
    step('start-gone', '会话归档了：不开始，那条收回来，卡片底下写「没交成。这个会话归档了，换一个。」，话还在；能交了再点就好', async (file, counts) => {
      starts.archived.add(h.SESSION);
      await card('light.lift');
      await press();
      await until('写明归档了', async () => (await wrong()) === '没交成。这个会话归档了，换一个。');
      assert.deepEqual([await each(`${CARD} textarea`, '(node) => node.value'), (await threads(file)).length, counts()], [['把暗的地方救回来。'], 0, 1]);
      await shot('当场-归档了');
      starts.archived.clear();
      await press();
      await until('交到了就收', async () => !(await has(CARD)));
      assert.deepEqual([(await threads(file)).length, counts()], [1, 2]);
    }),
    step('start-no', '平台当场挡下：那条收回来，卡片底下写原因，话还在；能交了再点就好', async (file, counts) => {
      world.answers = () => 'forbidden';
      await card('light.lift');
      await press();
      const said = await until('写明为什么', async () => (await wrong())?.includes('插件没有做这件事的权限') && wrong());
      assert.match(said, /^没交成。/);
      assert.deepEqual([await each(`${CARD} textarea`, '(node) => node.value'), (await threads(file)).length, counts()], [['把暗的地方救回来。'], 0, 1]);
      await shot('当场-没收');
      world.answers = () => 'ok';
      await press();
      await until('交到了就收', async () => !(await has(CARD)));
      assert.deepEqual([(await threads(file)).length, counts()], [1, 2]);
      return said;
    }),
  ];
}
