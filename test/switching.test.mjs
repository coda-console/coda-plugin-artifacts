// 页内换文件（plugin/view/host/reload.mjs 的 switcher）和「上次打开」的先后（inTurn）：点了就有反应；有没保存的改动先存，存不下停在原地说清楚；
// 换到另一个文件时先问打得开、再看有没有没存下的；打不开留在原来的文件；回首页不问后台；连点几次以最后一次为准；慢了写明等了几秒、过了上限记一份诊断。时间用假时钟。
import assert from 'node:assert/strict';
import test from 'node:test';
import { inTurn, pageOrder, SLOW_MS, STUCK_REPORT_MS, switcher } from '../plugin/view/host/reload.mjs';

/** 假时钟：tick(ms) 依次放到点的计时器。 */
function clock() {
  let at = 0;
  let next = 1;
  const timers = new Map();
  return {
    now: () => at,
    setTimer: (run, ms) => (timers.set(next, { due: at + ms, run }), next++),
    clearTimer: (id) => timers.delete(id),
    tick(ms) {
      const end = at + ms;
      for (;;) {
        const due = [...timers].filter(([, one]) => one.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
        if (!due) break;
        timers.delete(due[0]);
        at = due[1].due;
        due[1].run();
      }
      at = end;
    },
    pending: () => timers.size,
  };
}

const settling = { settling: true, lost: 0 };
const turn = () => new Promise((done) => setImmediate(done));

function setup(initial = null) {
  const time = clock();
  const model = { unsaved: initial, status: '保存中' };
  const asked = [];
  const went = [];
  const losses = []; // 和 went 一一对应：换走时是不是带着「放弃改动」
  const checks = [];
  const notes = [];
  const settling = []; // 开始等以前，叫编辑器把手上的算完
  const control = switcher({
    ask: (state) => asked.push(state),
    unsaved: () => model.unsaved,
    check: (path, signal) => new Promise((ok, fail) => checks.push({ path, signal, ok, fail })),
    go: (target, loses = false) => {
      went.push(target);
      losses.push(loses);
    },
    finish: () => {
      settling.push(asked.length);
      model.onFinish?.();
    },
    note: (what) => notes.push(what),
    nameOf: (path) => path.replace(/\.md$/, ''),
    status: () => model.status,
    file: () => '文档',
    ...time,
  });
  const open = () => asked.at(-1) ?? null;
  const text = () => open()?.text ?? '';
  const ids = () => open()?.choices.map((one) => one.id) ?? [];
  const choose = (id) => open().choices.find((one) => one.id === id).run();
  return { time, model, asked, went, losses, checks, notes, settling, control, open, text, ids, choose, stale: [] };
}

test('回首页：当场就换，不问后台', () => {
  const one = setup();
  one.control.to({ home: true });
  assert.deepEqual(one.went, [{ home: true }]);
  assert.deepEqual(one.checks, []);
  assert.equal(one.open(), null);
  assert.equal(one.control.busy(), false);
});

test('换到另一个文件：马上写明在打开什么，打得开才换', async () => {
  const one = setup();
  one.control.to({ path: 'b.md' });
  await turn();
  assert.equal(one.text(), '正在打开 b…');
  assert.deepEqual(one.ids(), ['stay']);
  assert.deepEqual(one.went, []);
  one.checks[0].ok();
  await turn();
  assert.deepEqual(one.went, [{ path: 'b.md' }]);
  assert.equal(one.open(), null);
  assert.equal(one.time.pending(), 0, '计时器都停了');
});

test('打不开：留在原来的文件，说一句、记一份；可以再试', async () => {
  const one = setup();
  one.control.to({ path: 'b.md' });
  await turn();
  one.checks[0].fail(new Error('文件不存在：b.md'));
  await turn();
  assert.equal(one.text(), '没能换到 b：文件不存在：b.md。还在原来的文件。');
  assert.deepEqual(one.ids(), ['stay', 'again']);
  assert.deepEqual(one.went, []);
  assert.deepEqual(one.notes.map((note) => ({ ...note, error: note.error.message })), [{ step: 'switch-open', label: '换文件：打开 b.md', error: '文件不存在：b.md' }]);
  one.choose('again');
  await turn();
  assert.equal(one.checks.length, 2);
  one.checks[1].ok();
  await turn();
  assert.deepEqual(one.went, [{ path: 'b.md' }]);
});

test('打不开后点「知道了」：什么都不做', async () => {
  const one = setup();
  one.control.to({ path: 'b.md' });
  await turn();
  one.checks[0].fail(new Error('读不出'));
  await turn();
  one.choose('stay');
  assert.equal(one.open(), null);
  assert.deepEqual(one.went, []);
});

test('后台慢：3 秒起写明等了几秒、给「再试一次」，10 秒记一份诊断（只记一次）', async () => {
  const one = setup();
  one.control.to({ path: 'b.md' });
  await turn();
  one.time.tick(SLOW_MS - 1000);
  assert.equal(one.text(), '正在打开 b…');
  one.time.tick(1000);
  assert.equal(one.text(), '正在打开 b…插件还没回应，已经等了 3 秒。');
  assert.deepEqual(one.ids(), ['again', 'stay']);
  one.time.tick(STUCK_REPORT_MS - SLOW_MS);
  assert.match(one.text(), /已经等了 10 秒/);
  one.time.tick(5000);
  assert.deepEqual(one.notes, [{ step: 'switch-open', label: '换文件：打开 b.md', waitedMs: 10_000 }]);
  one.choose('again');
  await turn();
  assert.equal(one.checks[0].signal.aborted, true, '上一次的请求作废');
  assert.equal(one.text(), '正在打开 b…', '重新计时');
  one.checks[0].ok();
  await turn();
  assert.deepEqual(one.went, [], '作废的那次回来了不算');
  one.checks[1].ok();
  await turn();
  assert.deepEqual(one.went, [{ path: 'b.md' }]);
});

test('有没保存的改动：先存（不用人选），存好就换', () => {
  const one = setup(settling);
  one.control.to({ home: true });
  assert.equal(one.text(), '正在存下刚写的，存好就去全部文件。');
  assert.deepEqual(one.ids(), ['stay', 'discard']);
  assert.deepEqual(one.went, []);
  one.control.refresh();
  assert.deepEqual(one.went, []);
  one.model.unsaved = null;
  one.control.refresh();
  assert.deepEqual(one.went, [{ home: true }]);
  assert.equal(one.open(), null);
});

test('存以前先叫编辑器把手上的算完，只叫一次；算完就都存好了的当场换；没有没存的不叫', async () => {
  const one = setup(settling);
  one.control.to({ home: true });
  one.control.refresh();
  one.control.refresh();
  assert.equal(one.settling.length, 1);
  const at = setup(settling);
  at.model.onFinish = () => { at.model.unsaved = null; };
  at.control.to({ home: true });
  assert.deepEqual([at.went, at.open()], [[{ home: true }], null]);
  const none = setup();
  none.control.to({ home: true });
  assert.equal(none.settling.length, 0);
});

test('存着的时候点「留在这里」：以后存好了也不换', () => {
  const one = setup(settling);
  one.control.to({ home: true });
  one.choose('stay');
  one.model.unsaved = null;
  one.control.refresh();
  assert.deepEqual(one.went, []);
  assert.equal(one.open(), null);
});

test('存着的时候点「放弃改动，照样换」：马上换', () => {
  const one = setup(settling);
  one.control.to({ home: true });
  one.choose('discard');
  assert.deepEqual(one.went, [{ home: true }]);
  assert.deepEqual(one.losses, [true]);
});

// 放弃只管点的那一刻的那些字：点了到换走之间不能有等待，不然中间写的字也跟着丢。
test('换到另一个文件时有没存下的字：问打不打得开的时候不给「放弃改动」，打得开了才存；点放弃当场换', async () => {
  const one = setup(settling);
  one.control.to({ path: 'b.md' });
  await turn();
  assert.equal(one.text(), '正在打开 b…');
  assert.deepEqual(one.ids(), ['stay']);
  one.control.refresh();
  assert.equal(one.text(), '正在打开 b…');
  one.checks[0].ok();
  await turn();
  assert.equal(one.text(), '正在存下刚写的，存好就换过去。');
  assert.deepEqual(one.ids(), ['stay', 'discard']);
  one.choose('discard');
  assert.deepEqual(one.went, [{ path: 'b.md' }]);
  assert.deepEqual(one.losses, [true]);
  assert.equal(one.open(), null);
  assert.equal(one.time.pending(), 0, '计时器都停了');
});

test('问打不打得开的时候接着写、一直存不下：回来以后停在原地问，不自己换走', async () => {
  const one = setup();
  one.control.to({ path: 'b.md' });
  await turn();
  one.model.unsaved = { settling: false, lost: 1 };
  one.control.refresh();
  one.checks[0].ok();
  await turn();
  assert.match(one.text(), /^没能先存上/);
  assert.deepEqual(one.ids(), ['stay', 'discard']);
  one.time.tick(STUCK_REPORT_MS * 2);
  assert.deepEqual(one.went, []);
});

test('存得慢：写明等了几秒、记诊断；保存状态不停在变也不耽误计时', () => {
  const one = setup(settling);
  one.control.to({ home: true });
  for (let n = 0; n < 30; n++) {
    one.time.tick(400);
    one.control.refresh();
  }
  assert.match(one.text(), /插件还没回应，已经等了 1[12] 秒/);
  assert.equal(one.notes.length, 1);
  assert.equal(one.notes[0].step, 'switch-save');
});

test('存不下：停在原地写明原因，不自动丢；之后存好了也要人点', () => {
  const one = setup({ settling: false, lost: 1 });
  one.model.status = '已保存 · 有 1 处改动存不了，不再重试：太长';
  one.control.to({ home: true });
  assert.equal(one.text(), '没能先存上：有 1 处改动存不了、不会再重试。现在去全部文件，没存上的改动会丢掉（已保存 · 有 1 处改动存不了，不再重试：太长）。');
  assert.deepEqual(one.ids(), ['stay', 'discard']);
  one.time.tick(STUCK_REPORT_MS * 2);
  assert.deepEqual(one.went, []);
  one.model.unsaved = null;
  one.control.refresh();
  assert.equal(one.text(), '改动都保存好了，可以去全部文件。');
  assert.deepEqual(one.went, []);
  one.choose('discard');
  assert.deepEqual(one.went, [{ home: true }]);
});

test('只是没写进文件（模块已收下）：说明不会丢，按钮不叫「放弃」', async () => {
  const one = setup({ settling: false, lost: 0, held: true });
  one.model.status = '文档超过 2 MB，暂时没写进文件；删短就会自己写进去';
  one.control.to({ path: 'b.md' });
  await turn();
  assert.equal(one.text(), '正在打开 b…');
  one.checks[0].ok();
  await turn();
  assert.equal(one.text(), '改动已由插件收下，还没写进文档文件。现在换过去不会丢它们（文档超过 2 MB，暂时没写进文件；删短就会自己写进去）。');
  assert.deepEqual(one.open().choices.map((choice) => choice.label), ['留在这里', '照样换']);
  one.choose('discard');
  assert.deepEqual(one.went, [{ path: 'b.md' }]);
  assert.deepEqual(one.losses, [false]);
});

test('问打不打得开的时候又改了东西：回来后先存，存好就换，不再问第二次', async () => {
  const one = setup();
  one.control.to({ path: 'b.md' });
  await turn();
  one.model.unsaved = settling;
  one.control.refresh();
  one.checks[0].ok();
  await turn();
  assert.match(one.text(), /^正在存下刚写的，存好就换过去/);
  assert.deepEqual(one.went, []);
  one.model.unsaved = null;
  one.control.refresh();
  assert.deepEqual(one.went, [{ path: 'b.md' }]);
  assert.equal(one.checks.length, 1);
});

test('连点几个：以最后一次为准，先前的回答和按钮都不作数', async () => {
  const one = setup();
  one.control.to({ path: 'a.md' });
  await turn();
  const stale = one.open().choices[0].run;
  one.control.to({ path: 'b.md' });
  await turn();
  assert.equal(one.checks[0].signal.aborted, true);
  stale(); // 旧的「留在这里」
  assert.equal(one.text(), '正在打开 b…');
  one.checks[0].ok();
  await turn();
  assert.deepEqual(one.went, []);
  one.checks[1].ok();
  await turn();
  assert.deepEqual(one.went, [{ path: 'b.md' }]);
  one.control.to({ path: 'c.md' });
  await turn();
  one.control.to({ home: true });
  one.checks[2].ok();
  await turn();
  assert.deepEqual(one.went, [{ path: 'b.md' }, { home: true }]);
});

test('这次挂载结束（cancel）：在途的回答回来什么都不做，计时器停掉', async () => {
  const one = setup();
  one.control.to({ path: 'a.md' });
  await turn();
  one.control.cancel();
  one.checks[0].ok();
  await turn();
  assert.deepEqual(one.went, []);
  assert.equal(one.time.pending(), 0);
});

// 随便点、随便存、随便回答、随便按早先出现过的按钮，对照几条一直该成立的事：只换到最后一次点的那个；一次点按最多换一次；
// 换到另一个文件之前，这次点按之后问过的那一次回答了打得开；换走的那一刻，要么没有没保存的改动，要么人就在这一刻点了「放弃改动」「照样换」。
test('随机顺序：只换到最后一次点的、打得开才换、不换两次、不悄悄丢改动', async () => {
  let dropped = 0; // 带着放弃换走的次数：一次都没走到就是随机摆得不对
  for (let seed = 1; seed <= 2000; seed++) {
    let state = seed;
    const random = (n) => ((state = (state * 48271) % 2147483647), state % n);
    const one = setup();
    let latest = null; // 最后一次点的目标；点过「留在这里」或换过去就清掉
    let seen = 0;
    let checksBefore = 0; // 最后一次点按之前问过几次
    const opened = new Set(); // 回答过打得开的那几次（下标）
    const trail = [];
    for (let step = 0; step < 60; step++) {
      const kind = random(8);
      let pressed = false; // 这一步点的是「放弃改动」「照样换」这颗
      if (kind === 0) {
        // 换一次之前把现在这些按钮记下来，之后它们都该是旧的。
        one.stale.push(...(one.open()?.choices.map((choice) => choice.run) ?? []));
        const path = `${random(4)}.md`;
        latest = [{ home: true }, { context: {}, path }, { path }, { path }][random(4)];
        checksBefore = one.checks.length;
        trail.push(`to ${latest.home ? '首页' : `${latest.context ? '另一个会话的 ' : ''}${path}`}`);
        one.control.to(latest);
      } else if (kind === 1) {
        one.model.unsaved = [null, settling, { settling: false, lost: 1 }, { settling: false, lost: 0, held: true }][random(4)];
        trail.push(`unsaved ${JSON.stringify(one.model.unsaved)}`);
        one.control.refresh();
      } else if (kind === 2 && one.checks.length) {
        const index = random(one.checks.length);
        const check = one.checks[index];
        const ok = random(3) > 0;
        trail.push(`${ok ? 'ok' : 'fail'} ${check.path}`);
        if (ok) {
          opened.add(index);
          check.ok();
        } else check.fail(new Error('打不开'));
        await turn();
      } else if (kind === 3 && one.open()) {
        const choices = one.open().choices;
        const choice = choices[random(choices.length)];
        trail.push(`点 ${choice.label}`);
        pressed = choice.id === 'discard';
        if (choice.id === 'stay') latest = null;
        choice.run();
        if (pressed) assert.equal(one.went.length, seen + 1, `种子 ${seed}：点了当场换：${trail.join('；')}`);
      } else if (kind === 7) {
        // 早先出现过、现在已经换掉的按钮又被点到：什么都不该发生。
        const stale = one.stale;
        if (stale.length) {
          trail.push('点旧按钮');
          stale[random(stale.length)]();
        }
      } else if (kind === 4) {
        one.time.tick(random(5000));
        trail.push('等');
      } else await turn();
      if (one.went.length > seen) {
        const where = `种子 ${seed}：${trail.join('；')}`;
        assert.equal(one.went.length, seen + 1, where);
        assert.deepEqual(one.went.at(-1), latest, where);
        const unsaved = one.model.unsaved;
        if (!pressed) assert.equal(unsaved, null, where);
        const loses = pressed && unsaved !== null && (unsaved.settling || unsaved.lost > 0);
        assert.equal(one.losses.at(-1), loses, where);
        if (loses) dropped++;
        if (!latest.home && !latest.context) assert.ok([...opened].some((index) => index >= checksBefore && one.checks[index].path === latest.path), where);
        seen = one.went.length;
        latest = null;
      }
    }
  }
  assert.ok(dropped > 0);
});

test('「上次打开」的记和清：按先后发；前一个没回答过了上限就不再等；失败不挡后面的', async () => {
  const time = clock();
  const send = inTurn({ limit: 3000, ...time });
  const sent = [];
  const gates = [];
  const request = (name) => () => (sent.push(name), new Promise((ok, fail) => gates.push({ ok, fail })));
  const first = send(request('记 A'));
  const second = send(request('记 B'));
  const third = send(request('清'));
  await turn();
  assert.deepEqual(sent, ['记 A']);
  gates[0].fail(new Error('连不上'));
  await assert.rejects(first);
  await turn();
  assert.deepEqual(sent, ['记 A', '记 B'], '前一个失败了照样发下一个');
  time.tick(2999);
  await turn();
  assert.deepEqual(sent, ['记 A', '记 B']);
  time.tick(1);
  await turn();
  assert.deepEqual(sent, ['记 A', '记 B', '清'], '过了上限不再等');
  gates[1].ok('b');
  gates[2].ok('c');
  assert.deepEqual([await second, await third], ['b', 'c']);
});

test('「上次打开」的先后：同一页严格递增，钟往回拨也不倒退；电脑睡过一觉，照墙上的钟走', (t) => {
  let wall = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => wall);
  const next = pageOrder();
  const first = next();
  const second = next();
  assert.ok(second.at > first.at);
  wall -= 5000;
  const third = next();
  assert.ok(third.at > second.at);
  assert.match(first.page, /^[a-z0-9]{1,32}$/);
  assert.equal(third.page, first.page);
  assert.notEqual(pageOrder()().page, first.page);
  wall += 8 * 3_600_000; // 页面自己的计时没走，墙上过了一夜
  assert.equal(next().at, wall);
});
