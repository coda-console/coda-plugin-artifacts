// 收起、换文件，都回到人自己最后停的那个地方（vendor/…/markdown-editor/src 的 borrow.ts、visit.ts、whereabouts.ts、block-mark.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBorrow } from '../vendor/open-artifacts/packages/markdown-editor/src/borrow.ts';
import { editorSource } from './support/editor.mjs';
import { blockMark } from '../vendor/open-artifacts/packages/markdown-editor/src/block-mark.ts';
import { topSpot } from '../vendor/open-artifacts/packages/markdown-editor/src/steady.ts';
import { arrive, createWhereabouts, depart } from '../vendor/open-artifacts/packages/markdown-editor/src/whereabouts.ts';

const { createVisit } = await editorSource()('markdown-editor/src/visit');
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
    reading: () => (scroller.scrollTop <= 1 ? 1 : 1 + scroller.scrollTop / HIGH),
    box: ({ from }) => ({ top: rowOf(from) * HIGH - scroller.scrollTop }),
    put: (pos, y) => void (scroller.scrollTop += rowOf(pos) * HIGH - scroller.scrollTop - y),
  };
  const later = (frames, run) => queue.push({ frames, run });
  const borrow = createBorrow({ sheet: () => sheet, later });
  const resting = () => (scroller.scrollTop <= 1 ? topSpot(scroller) : hold());
  const visit = createVisit({ borrow, resting, size: () => 'a', looking: () => false, later });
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
    visit.drawn('甲');
    visit.bring('甲', () => void (scroller.scrollTop = line * HIGH));
    if (wait) settle();
  };
  /** 点开一条批注：气泡把它说的那一行带到眼前。 */
  const bubble = (line, wait = true) => {
    borrow.open('bubble');
    borrow.move('bubble', () => void (scroller.scrollTop = line * HIGH));
    if (wait) settle();
  };
  const close = (who) => {
    if (who === 'panel') visit.show(false);
    else borrow.close('bubble');
    settle();
  };
  const scroll = (top) => void (scroller.scrollTop = top);
  /** 在最前面插几行（别人改的）：眼前的字不动（停在顶上的还在顶上）。 */
  const insert = (count) => {
    const added = Array.from({ length: count }, (_, n) => `插的 ${n}\n`).join('');
    text = added + text;
    borrow.map({ shift: (pos) => pos + added.length });
    if (scroller.scrollTop > 0) scroller.scrollTop += count * HIGH;
  };
  const places = createWhereabouts();
  /** 换到别的文件。离开这一下不许滚。 */
  const leave = () => {
    const before = scroller.scrollTop;
    depart(places, '甲', text, sheet, borrow.home());
    settle();
    assert.equal(scroller.scrollTop, before, '离开时不滚');
  };
  /** 换回来：新开的正文从头上起，照记下的摆。回答停在哪。 */
  const back = () => {
    scroller.scrollTop = 0;
    arrive(places, '甲', text, sheet);
    return scroller.scrollTop;
  };
  return { scroller, state, sheet, visit, borrow, places, frame, settle, panel, bubble, close, scroll, insert, leave, back, text: () => text };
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

test('带过去之后人自己又滚过：收起、换文件都停在现在的', () => {
  for (const open of ['panel', 'bubble']) {
    const it = world();
    it[open](100);
    it.scroll(2100);
    assert.equal(after(it), 2100, open);
    const closed = world();
    closed[open](100);
    closed.scroll(2100);
    closed.close(open);
    assert.equal(closed.scroller.scrollTop, 2100, `收起：${open}`);
  }
});

test('差 8 像素以内算没动，面板、气泡一样', () => {
  for (const open of ['panel', 'bubble']) {
    for (const [top, expected] of [[2005, 400], [2010, 2010]]) {
      const it = world();
      it[open](100);
      it.scroll(top);
      assert.equal(after(it), expected, `${open} ${top}`);
    }
  }
});

test('带过去、人滚走、又点开一条：收起、换文件都回到人滚到的那处', () => {
  const it = world();
  it.bubble(100);
  it.scroll(2400);
  it.bubble(150);
  assert.equal(after(it), 2400);
  it.scroll(3000);
  it.close('bubble');
  const closed = world();
  closed.bubble(100);
  closed.scroll(2400);
  closed.bubble(150);
  closed.close('bubble');
  assert.equal(closed.scroller.scrollTop, 2400);
});

test('从面板去了别处、打过字：停在现在的', () => {
  for (const open of ['panel', 'bubble']) {
    const it = world();
    it[open](100);
    it.borrow.drop();
    assert.equal(after(it), 2000, open);
  }
});

test('刚带过去、停在哪还没量好就换文件：记带过去之前', () => {
  for (const open of ['panel', 'bubble']) {
    const it = world();
    it[open](100, false);
    while (it.scroller.scrollTop === 400) it.frame();
    assert.equal(after(it), 400, open);
  }
});

test('气泡刚带到、停在哪还没认好人就滚走：不拉回去', () => {
  for (const settled of [true, false]) {
    const it = world();
    it.bubble(100, false);
    it.scroll(2300);
    if (settled) it.settle();
    it.close('bubble');
    assert.equal(it.scroller.scrollTop, 2300, `${settled}`);
  }
  // 这两帧里气泡让出地方、被夹回一点，不算人滚的。
  const it = world();
  it.bubble(100, false);
  it.borrow.reflow(() => it.scroll(1950));
  it.settle();
  it.close('bubble');
  assert.equal(it.scroller.scrollTop, 400);
});

test('两样都开着，不分先后：换文件记人停的那处', () => {
  for (const order of [['panel', 'bubble'], ['bubble', 'panel'], ['bubble', 'panel', 'bubble']]) {
    const it = world();
    order.forEach((open, n) => it[open](100 + 30 * n));
    assert.equal(after(it), 400, order.join('、'));
  }
});

test('两样都开着，不管先收哪个：全收完回到人停的那处', () => {
  for (const order of [['panel', 'bubble'], ['bubble', 'panel']]) {
    for (const first of ['panel', 'bubble']) {
      const it = world();
      it[order[0]](100);
      it[order[1]](150);
      it.close(first);
      const halfway = it.scroller.scrollTop;
      // 先收后挪的气泡：退回面板那一处；别的情形不动。
      assert.equal(halfway, first === 'bubble' && order[1] === 'bubble' ? 2000 : 3000, `${order} 先收 ${first}`);
      assert.equal((it.leave(), it.scroller.scrollTop), halfway);
      assert.equal(it.back(), 400, `${order} 先收 ${first} 就换文件`);
      it.scroll(halfway);
      it.close(first === 'panel' ? 'bubble' : 'panel');
      assert.equal(it.scroller.scrollTop, 400, `${order} 先收 ${first}`);
    }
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

test('带过去之前停在顶上：下次也在顶上，原来记的那一处不留', () => {
  for (const open of ['panel', 'bubble']) {
    const it = world({ at: 400 });
    it.leave();
    it.scroll(0);
    it[open](100);
    it.insert(3);
    assert.equal(after(it), 0, open);
    it.close(open);
    assert.equal(it.scroller.scrollTop, 0, open);
  }
});

test('记下的那一处认不出了：停在眼前', () => {
  const it = world();
  it.bubble(100);
  it.state.redrawn = true;
  assert.equal(after(it), 2000);
});

test('带过去以后别人在上面插了几行：收起、换文件都回到原来那几个字', () => {
  for (const open of ['panel', 'bubble']) {
    const it = world();
    it[open](100);
    it.insert(3);
    assert.equal(after(it), 400 + 3 * HIGH, open);
    const closed = world();
    closed[open](100);
    closed.insert(3);
    closed.close(open);
    assert.equal(closed.scroller.scrollTop, 400 + 3 * HIGH, `收起：${open}`);
  }
});

test('正文自己挪了位置（气泡让出地方、预览重画）不算人动的', () => {
  for (const shift of [-50, 60]) {
    const it = world();
    it.bubble(100);
    it.borrow.reflow(() => it.scroll(2000 + shift));
    it.close('bubble');
    assert.equal(it.scroller.scrollTop, 400, `${shift}`);
  }
  // 人滚过以后的重排不把账接回来。
  const it = world();
  it.bubble(100);
  it.scroll(2400);
  it.borrow.reflow(() => it.scroll(2350));
  it.close('bubble');
  assert.equal(it.scroller.scrollTop, 2350);
});

test('预览里记着的一块：重画掉了、这一处跟过正文改动，按正文位置认新画的', () => {
  const block = (from) => ({ from, element: { isConnected: true, from } });
  let drawn = [block(0), block(10), block(20)];
  const blockAt = (at) => drawn.findLast((one) => one.from <= at);
  const [followed, still] = [blockMark(drawn[1], blockAt), blockMark(drawn[1], blockAt)];
  followed.map({ length: 100, mapPos: (pos) => pos + 5 });
  assert.equal(followed.element().from, 10, '还画着原来那个就认它');
  for (const one of drawn) one.element.isConnected = false;
  drawn = [block(0), block(5), block(15), block(25)];
  assert.equal(followed.element().from, 15);
  assert.equal(followed.from(), 15);
  assert.equal(still.element(), undefined, '没跟过改动的照旧只认原来那一个');
  assert.equal(blockMark(undefined, blockAt).element(), undefined);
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

test('气泡自己收起：人没动过回原处，动过停在原地', () => {
  for (const [name, act, expected] of [
    ['没动', () => {}, 400],
    ['滚过', (it) => it.scroll(2100), 2100],
    ['夹回一点', (it) => it.borrow.reflow(() => it.scroll(1950)), 400],
    ['没带动', (it) => it.borrow.move('bubble', () => {}), 400],
    ['又带了一回', (it) => it.bubble(150), 400],
    ['滚过以后又带了一回', (it) => (it.scroll(2400), it.bubble(150)), 2400],
    ['换了看法', (it) => it.borrow.drop(), 2000],
  ]) {
    const it = world();
    it.bubble(100);
    act(it);
    it.close('bubble');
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

/**
 * 照种子乱开、乱收、乱滚、乱插行。笨办法的账就是那一条规矩：`person` 是人自己最后停在哪，
 * `lent` 是这之后程序挪过、还没送回去。开着的全收完，眼前得是 `person`。
 */
function play(seed) {
  const next = random(seed);
  const it = world({ at: next(3) === 0 ? 0 : 100 + HIGH * next(20) });
  const open = new Set();
  let person = it.scroller.scrollTop;
  let lent = false;
  const line = () => 10 + next(150);
  const program = (run) => {
    const from = it.scroller.scrollTop;
    run();
    it.settle();
    lent ||= it.scroller.scrollTop !== from;
  };
  const close = (who, step) => {
    if (!open.delete(who)) return;
    it.close(who);
    if (open.size > 0) return;
    if (lent) assert.equal(it.scroller.scrollTop, person, `种子 ${seed} 第 ${step} 步收起`);
    lent = false;
  };
  for (let step = 0; step < 14; step += 1) {
    const op = next(8);
    if (op === 0) {
      open.add('panel');
      program(() => it.panel(line()));
    } else if (op === 1) {
      open.add('bubble');
      program(() => it.bubble(line()));
    } else if (op === 2) {
      // 程序带到的都是整行；人滚到的地方每一步各不相同，撞不上。得真的挪了才算滚过。
      const to = 3210 + HIGH * step;
      it.scroll(Math.abs(to - it.scroller.scrollTop) > 8 ? to : to + 100);
      lent = false;
    } else if (op === 3) {
      it.borrow.drop();
      lent = false;
    } else if (op === 4) close('panel', step);
    else if (op === 5) close('bubble', step);
    else if (op === 6) {
      const count = 1 + next(3);
      it.insert(count);
      if (lent && person > 0) person += count * HIGH;
    } else if (it.scroller.scrollTop > 100) it.borrow.reflow(() => it.scroll(it.scroller.scrollTop - 37));
    it.settle();
    if (!lent) person = it.scroller.scrollTop;
  }
  return { it, open, person: () => person, lent, close };
}

test('随机开合、滚动、插行：离开时记的就是人自己最后停的那处', () => {
  let back = 0;
  let here = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const { it, person } = play(seed);
    const current = it.scroller.scrollTop;
    assert.equal(after(it), person(), `种子 ${seed}`);
    person() === current ? (here += 1) : (back += 1);
  }
  assert.ok(back > 300 && here > 300, `两种结局都要走到：记之前 ${back}，记眼前 ${here}`);
});

test('随机开合、滚动、插行：离开时记的，和把开着的一样样真收起再看眼前是同一处', () => {
  for (let seed = 1; seed <= 3000; seed += 1) {
    const got = after(play(seed).it);
    // 同一局重来一遍，把开着的收掉（先收哪个按种子轮着来），收完了眼前是哪。
    const { it, open, close } = play(seed);
    for (const name of seed % 2 ? [...open] : [...open].reverse()) close(name, '末');
    assert.equal(got, it.scroller.scrollTop, `种子 ${seed}`);
  }
});
