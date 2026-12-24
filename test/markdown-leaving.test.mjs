// 换文件等于收起：离开时记的是哪一处、回来摆回去（vendor/…/markdown-editor/src 的 whereabouts.ts、borrow.ts、visit.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBorrow } from '../vendor/open-artifacts/packages/markdown-editor/src/borrow.ts';
import { createVisit } from '../vendor/open-artifacts/packages/markdown-editor/src/visit.ts';
import { arrive, createWhereabouts, depart } from '../vendor/open-artifacts/packages/markdown-editor/src/whereabouts.ts';

const HIGH = 20;

/** 正文里夹着空行、表情、很长的行：记的是眼前头一个有字的行，高度要按另一行问。 */
const BODY = Array.from({ length: 200 }, (_, n) => (n % 5 < 2 ? '' : n % 7 === 0 ? `😀 第 ${n + 1} 段 👩‍👩‍👧` : n % 11 === 0 ? `第 ${n + 1} 段${'很长'.repeat(200)}` : `第 ${n + 1} 段`)).join('\n');

/**
 * 一个假的正文：每行一样高。记下的一处（`hold`）调它回去要过一拍才动（源码视图就是这样，下一帧才滚），
 * 所以离开时只能问、不能先滚回去再看。
 */
function world({ at = 400, body = BODY } = {}) {
  let text = body;
  const scroller = { scrollTop: at, clientHeight: 300, getBoundingClientRect: () => ({ top: 0 }) };
  const state = { redrawn: false };
  const moves = [];
  const queue = [];
  const rows = () => text.split('\n');
  const rowOf = (pos) => text.slice(0, pos).split('\n').length - 1;
  const startOf = (row) => rows().slice(0, row).reduce((sum, one) => sum + one.length + 1, 0);
  const hold = () => {
    let pos = startOf(Math.floor(scroller.scrollTop / HIGH));
    const was = rowOf(pos) * HIGH - scroller.scrollTop;
    const top = scroller.scrollTop <= 1;
    const now = () => rowOf(pos) * HIGH - scroller.scrollTop;
    return Object.assign(() => void moves.push(() => void (scroller.scrollTop = rowOf(pos) * HIGH - was)), {
      still: () => !state.redrawn && Math.abs(now() - was) <= 8,
      map: ({ shift }) => void (pos = shift(pos)),
      where: () => (state.redrawn ? null : top ? 'top' : { at: pos, height: (p) => was + (rowOf(p) - rowOf(pos)) * HIGH }),
    });
  };
  const sheet = {
    scroller,
    hold,
    spot: hold,
    reading: () => (scroller.scrollTop <= 1 ? 1 : 1 + scroller.scrollTop / HIGH),
    box: ({ from }) => ({ top: rowOf(from) * HIGH - scroller.scrollTop }),
    put: (pos, y) => void (scroller.scrollTop += rowOf(pos) * HIGH - scroller.scrollTop - y),
  };
  const later = (frames, run) => queue.push({ frames, run });
  const visit = createVisit({ sheet: () => sheet, resting: hold, size: () => 'a', busy: () => false, later });
  const borrow = createBorrow((run) => later(1, run));
  const frame = () => {
    for (const move of moves.splice(0)) move();
    for (const task of [...queue]) {
      if (--task.frames > 0) continue;
      queue.splice(queue.indexOf(task), 1);
      task.run();
    }
  };
  const settle = () => {
    for (let n = 0; queue.length || moves.length; n += 1) {
      assert.ok(n < 200, '一直停不下来');
      frame();
    }
  };
  /** 「调整」面板把第 `line` 行附近带到眼前。 */
  const panel = (line, wait = true) => {
    visit.show(true);
    visit.bring(() => void (scroller.scrollTop = line * HIGH));
    if (wait) settle();
  };
  /** 点开一条批注：气泡把它说的那一行带到眼前。 */
  const bubble = (line, wait = true) => {
    borrow.move(sheet, () => void (scroller.scrollTop = line * HIGH));
    if (wait) settle();
  };
  const scroll = (top) => void (scroller.scrollTop = top);
  /** 在最前面插几行（别人改的）：眼前的字不动。 */
  const insert = (count) => {
    const added = Array.from({ length: count }, (_, n) => `插的 ${n}\n`).join('');
    text = added + text;
    const changes = { shift: (pos) => pos + added.length };
    visit.map(changes);
    borrow.map(changes);
    scroller.scrollTop += count * HIGH;
  };
  const places = createWhereabouts();
  /** 换到别的文件。离开这一下不许滚。 */
  const leave = () => {
    const before = scroller.scrollTop;
    depart(places, '甲', text, sheet, [visit.loan(), ...borrow.loans()]);
    settle();
    assert.equal(scroller.scrollTop, before, '离开时不滚');
  };
  /** 换回来：新开的正文从头上起，照记下的摆。回答停在哪。 */
  const back = () => {
    scroller.scrollTop = 0;
    arrive(places, '甲', text, sheet);
    return scroller.scrollTop;
  };
  return { scroller, state, sheet, visit, borrow, places, frame, settle, panel, bubble, scroll, insert, leave, back, text: () => text };
}

/** 离开再回来停在哪。 */
const after = (it) => (it.leave(), it.back());

test('什么都没开：记眼前', () => {
  assert.equal(after(world()), 400);
});

test('「调整」把正文带过去了就换文件：记带过去之前', () => {
  const it = world();
  it.panel(100);
  assert.equal(it.scroller.scrollTop, 2000);
  assert.equal(after(it), 400);
});

test('点开批注把正文带过去了就换文件：记带过去之前', () => {
  const it = world();
  it.bubble(100);
  assert.equal(after(it), 400);
});

test('带过去之后人自己又滚过：记现在的', () => {
  for (const open of ['panel', 'bubble']) {
    const it = world();
    it[open](100);
    it.scroll(2100);
    assert.equal(after(it), 2100, open);
  }
});

test('气泡带过去以后只滚了几个像素，也算滚过（和气泡收起时一样）', () => {
  const it = world();
  it.bubble(100);
  it.scroll(2005);
  assert.equal(after(it), 2005);
  const other = world();
  other.bubble(100);
  other.scroll(2005);
  other.panel(150);
  assert.equal(after(other), 2005, '面板接着又带过一回：退到人滚到的那一处为止');
});

test('气泡带过去、人滚走、又点开一条：记人滚到的那一处', () => {
  const it = world();
  it.bubble(100);
  it.scroll(2400);
  it.bubble(150);
  assert.equal(after(it), 2400);
});

test('气泡、面板、气泡挨着带，人没滚过：记头一回带过去之前', () => {
  const it = world();
  it.bubble(100);
  it.panel(150);
  it.bubble(170);
  assert.equal(after(it), 400);
});

test('从面板去了别处、打过字：记现在的', () => {
  const it = world();
  it.panel(100);
  it.visit.drop();
  assert.equal(after(it), 2000);
});

test('刚带过去、停在哪还没量好就换文件：记带过去之前', () => {
  for (const open of ['panel', 'bubble']) {
    const it = world();
    it[open](100, false);
    while (it.scroller.scrollTop === 400) it.frame();
    assert.equal(after(it), 400, open);
  }
});

test('两样都开着，不分先后：记头一回带过去之前', () => {
  for (const order of [['panel', 'bubble'], ['bubble', 'panel']]) {
    const it = world();
    it[order[0]](100);
    it[order[1]](150);
    assert.equal(after(it), 400, order.join('、'));
  }
});

test('两样之间人滚过：记人滚到的那一处', () => {
  for (const order of [['panel', 'bubble'], ['bubble', 'panel']]) {
    const it = world();
    it[order[0]](100);
    it.scroll(2400);
    it[order[1]](150);
    assert.equal(after(it), 2400, order.join('、'));
  }
});

test('气泡开着时面板收起不回去；这时换文件，气泡也算收起', () => {
  const it = world();
  it.panel(100);
  it.bubble(150);
  it.visit.show(false);
  it.settle();
  assert.equal(after(it), 2000, '面板已经收起了，气泡收起回到它带过去之前');
});

test('带过去之前停在顶上：下次也在顶上，原来记的那一处不留', () => {
  for (const open of ['panel', 'bubble']) {
    const it = world({ at: 400 });
    it.leave();
    it.scroll(0);
    it[open](100);
    assert.equal(after(it), 0, open);
  }
});

test('记下的那一处认不出了（预览重画过）：记眼前', () => {
  const it = world();
  it.bubble(100);
  it.state.redrawn = true;
  assert.equal(after(it), 2000);
});

test('带过去以后别人在上面插了几行：和各自收起时一样——面板认字，回到原来那几个字；气泡认像素，停在原地', () => {
  for (const [open, expected] of [['panel', 400], ['bubble', 2000]]) {
    const it = world();
    it[open](100);
    it.insert(3);
    assert.equal(after(it), expected + 3 * HIGH, open);
    const closed = world();
    closed[open](100);
    closed.insert(3);
    if (open === 'panel') closed.visit.show(false);
    else closed.borrow.giveBack();
    closed.settle();
    assert.equal(closed.scroller.scrollTop, expected + 3 * HIGH, `收起：${open}`);
  }
});

test('空文件、只有换行、只有一行：开着东西换走也不出错，回来在顶上', () => {
  for (const body of ['', '\n\n\n', '一行']) {
    for (const open of ['panel', 'bubble']) {
      const it = world({ at: 0, body });
      it[open](2);
      assert.equal(after(it), 0, JSON.stringify([body, open]));
    }
  }
});

test('收着的（没有高）不记，也不冲掉原来记的', () => {
  const it = world();
  it.leave();
  it.scroll(900);
  it.scroller.clientHeight = 0;
  it.leave();
  it.scroller.clientHeight = 300;
  assert.equal(it.back(), 400);
});

test('没记过就不挪', () => {
  const it = world();
  it.scroll(0);
  arrive(createWhereabouts(), '甲', it.text(), it.sheet);
  assert.equal(it.scroller.scrollTop, 0);
});

test('气泡自己收起：和原来一样——人没滚过回原处，滚过不动，让出的地方变了照夹完的算', () => {
  for (const [name, act, expected] of [
    ['没动', () => {}, 400],
    ['滚过', (it) => it.scroll(2100), 2100],
    ['夹回一点', (it) => it.borrow.resize(() => it.scroll(1950)), 400],
    ['没带动', (it) => it.borrow.move(it.sheet, () => {}), 400],
    ['又带了一回', (it) => it.bubble(150), 400],
    ['换了看法', (it) => it.borrow.forget(), 2000],
  ]) {
    const it = world();
    it.bubble(100);
    act(it);
    it.borrow.giveBack();
    it.settle();
    assert.equal(it.scroller.scrollTop, expected, name);
  }
});

const random = (seed) => {
  let s = seed >>> 0 || 1;
  return (n) => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s % n;
  };
};

/** 照种子乱开、乱收、乱滚。回答这一局和还开着的几样（后挪过正文的在后）。 */
function play(seed) {
  const next = random(seed);
  /** 笨办法的账：还没收起的每一下「从哪挪到哪」，后挪的在后。 */
  let log = [];
  let gone = false;
  /** 气泡开着时人滚过、又带了一次：这种它自己收起时回最早那处，和换文件时记的不是一回事。 */
  let split = false;
  const move = (who, run) => {
    const from = it.scroller.scrollTop;
    const mine = log.filter((one) => one.who === who);
    const scrolled = mine.length > 0 && Math.abs(from - mine.at(-1).to) > (who === 'panel' ? 8 : 1);
    if (who === 'bubble' && scrolled) split = true;
    run();
    // 「调整」这一趟里人滚过又带了一次：整趟不回去了。
    if (who === 'panel' && scrolled) gone = true;
    const to = it.scroller.scrollTop;
    if (who === 'bubble' && to === from) return;
    // 人没动过接着带，算同一笔：原处认头一回的。
    const last = mine.at(-1);
    if (last && !scrolled) last.to = to;
    else log.push({ who, from, to });
  };
  const drop = (who) => void (log = log.filter((one) => one.who !== who));
  const it = world({ at: next(3) === 0 ? 0 : 100 + HIGH * next(20) });
  let open = [];
  const moved = (name) => void (open = [...open.filter((one) => one !== name), name]);
  const line = () => 10 + next(150);
  for (let step = 0; step < 14; step += 1) {
    const op = next(8);
    if (op === 0) {
      move('panel', () => it.panel(line()));
      moved('panel');
    } else if (op === 1) {
      move('bubble', () => it.bubble(line()));
      moved('bubble');
    } else if (op === 2) it.scroll(100 + HIGH * next(150));
    else if (op === 3) {
      it.visit.drop();
      if (open.includes('panel')) gone = true;
    } else if (op === 4) {
      it.visit.show(false);
      open = open.filter((one) => one !== 'panel');
      drop('panel');
      gone = false;
    } else if (op === 5) {
      it.borrow.giveBack();
      open = open.filter((one) => one !== 'bubble');
      drop('bubble');
    } else if (op === 6) it.scroll(it.scroller.scrollTop + 3 + next(6));
    it.settle();
  }
  /** 照账往回退：后挪到眼前这儿的先退。 */
  const naive = () => {
    const left = log.filter((one) => !(gone && one.who === 'panel'));
    let at = it.scroller.scrollTop;
    for (;;) {
      const n = left.findLastIndex((one) => Math.abs(one.to - at) <= (one.who === 'panel' ? 8 : 1));
      if (n < 0) return at;
      at = left.splice(n, 1)[0].from;
    }
  };
  return { it, open, naive, split };
}

test('随机开合、滚动：离开时记的，和照账一笔笔往回退是同一处', () => {
  let back = 0;
  let here = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const { it, naive } = play(seed);
    const current = it.scroller.scrollTop;
    const expected = naive();
    assert.equal(after(it), expected, `种子 ${seed}`);
    expected === current ? (here += 1) : (back += 1);
  }
  assert.ok(back > 300 && here > 300, `两种结局都要走到：记之前 ${back}，记眼前 ${here}`);
});

test('随机开合、滚动：离开时记的，和把开着的一样样真收起再看眼前是同一处', () => {
  let tried = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    if (play(seed).split) continue;
    tried += 1;
    const got = after(play(seed).it);
    // 同一局重来一遍，后挪过正文的先收起（气泡真滚回去，面板也是），收完了眼前是哪。
    const { it, open } = play(seed);
    for (const name of [...open].reverse()) {
      if (name === 'panel') it.visit.show(false);
      else it.borrow.giveBack();
      it.settle();
    }
    assert.equal(got, it.scroller.scrollTop, `种子 ${seed}`);
  }
  assert.ok(tried > 2000, `只比了 ${tried} 局`);
});
