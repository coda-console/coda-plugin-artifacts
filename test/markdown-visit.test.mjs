import assert from 'node:assert/strict';
import test from 'node:test';
import { createBorrow } from '../vendor/open-artifacts/packages/markdown-editor/src/borrow.ts';
import { createVisit } from '../vendor/open-artifacts/packages/markdown-editor/src/visit.ts';

/** 一个假的正文：滚到哪是一个数，帧自己推。 */
function world() {
  const state = { scroll: 100, size: 'a', looking: false, kind: 0 };
  const queue = [];
  const scroller = { get scrollTop() { return state.scroll; }, set scrollTop(value) { state.scroll = value; } };
  const sheets = [0, 1].map(() => ({
    scroller,
    hold: () => {
      let was = state.scroll;
      return Object.assign(() => void (state.scroll = was), { still: () => state.scroll === was, map: ({ by }) => void (was += by) });
    },
  }));
  const later = (frames, run) => queue.push({ frames, run });
  const borrow = createBorrow({ sheet: () => sheets[state.kind], later });
  const visit = createVisit({
    borrow,
    resting: () => sheets[state.kind].hold(),
    size: () => state.size,
    looking: () => state.looking,
    later,
  });
  const frame = () => {
    for (const task of [...queue]) {
      if (--task.frames > 0) continue;
      queue.splice(queue.indexOf(task), 1);
      task.run();
    }
  };
  const settle = () => {
    for (let n = 0; queue.length; n += 1) {
      assert.ok(n < 200, '一直停不下来');
      frame();
    }
  };
  const bring = (by = 50) => visit.bring(() => void (state.scroll += by));
  return { state, borrow, visit, frame, settle, bring };
}

test('带过去又收起：回到打开前', () => {
  const { state, visit, settle, bring } = world();
  visit.show(true);
  bring();
  settle();
  assert.equal(state.scroll, 150);
  visit.show(true);
  visit.show(false);
  settle();
  assert.equal(state.scroll, 100);
});

test('开着时人滚过、打过字、从面板去了别处、别处要定位置、换了看法：停在原地', () => {
  const cases = {
    滚: ({ state }) => (state.scroll += 7),
    打字: ({ visit }) => visit.drop(),
    气泡开着: ({ borrow }) => borrow.open('bubble'),
    在看旧版本: ({ state }) => (state.looking = true),
    换了看法: ({ state }) => (state.kind = 1),
  };
  for (const [name, act] of Object.entries(cases)) {
    const it = world();
    it.visit.show(true);
    it.bring();
    it.settle();
    act(it);
    const at = it.state.scroll;
    it.visit.show(false);
    it.settle();
    assert.equal(it.state.scroll, at, name);
  }
});

test('人滚过以后又带了一次：收起回到人滚到的那处', () => {
  const { state, visit, settle, bring } = world();
  visit.show(true);
  bring();
  settle();
  state.scroll += 7;
  bring();
  settle();
  visit.show(false);
  settle();
  assert.equal(state.scroll, 157);
});

test('打开后、带过去之前人就滚了：回到滚到的那处，不是打开时那处', () => {
  const { state, visit, settle, bring } = world();
  visit.show(true);
  state.scroll += 7;
  bring();
  settle();
  visit.show(false);
  settle();
  assert.equal(state.scroll, 107);
});

test('等尺寸稳了才带过去', () => {
  const { state, visit, frame, settle, bring } = world();
  visit.show(true);
  bring();
  for (let n = 0; n < 8; n += 1) {
    state.size = `b${n}`;
    frame();
    assert.equal(state.scroll, 100);
  }
  settle();
  assert.equal(state.scroll, 150);
});

test('尺寸一直在变也会办', () => {
  const { state, visit, frame, bring } = world();
  visit.show(true);
  bring();
  for (let n = 0; n < 60; n += 1) {
    state.size = `b${n}`;
    frame();
  }
  assert.equal(state.scroll, 150);
});

test('刚带过去、停在哪还没量好就收起：照样回到打开前', () => {
  const { state, visit, frame, settle, bring } = world();
  visit.show(true);
  bring();
  while (state.scroll === 100) frame();
  visit.show(false);
  settle();
  assert.equal(state.scroll, 100);
});

test('带第二回以后马上收起：前一回停的地方不作数，照样回去；人滚过的回到滚到的那处', () => {
  for (const person of [0, 7]) {
    const { state, visit, frame, settle, bring } = world();
    visit.show(true);
    bring();
    settle();
    state.scroll += person;
    bring(30);
    while (state.scroll === 150 + person) frame();
    visit.show(false);
    settle();
    assert.equal(state.scroll, person ? 157 : 100);
  }
});

test('还没带过去就收起了：不再挪', () => {
  const { state, visit, settle, bring } = world();
  visit.show(true);
  bring();
  visit.show(false);
  settle();
  assert.equal(state.scroll, 100);
});

test('连着带两回只办后一回', () => {
  const { state, visit, settle, bring } = world();
  visit.show(true);
  bring(50);
  bring(30);
  settle();
  assert.equal(state.scroll, 130);
  visit.show(false);
  settle();
  assert.equal(state.scroll, 100);
});

test('别人的改动进了正文：记着的地方跟着走', () => {
  const { state, borrow, visit, settle, bring } = world();
  visit.show(true);
  bring();
  settle();
  state.scroll += 20;
  borrow.map({ by: 20 });
  visit.show(false);
  settle();
  assert.equal(state.scroll, 120);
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

test('随机开合、滚动、打字、带过去：开着的全收完，回到人自己最后停的那处', () => {
  let returned = 0;
  let stayed = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const next = random(seed);
    const it = world();
    const { state, visit, borrow } = it;
    /** 笨办法记的账：人自己最后停在哪；`lent` 是这之后程序挪过、还没送回去。 */
    let person = state.scroll;
    let lent = false;
    let panel = false;
    let bubble = false;
    const bring = () => {
      const from = state.scroll;
      it.bring(10 + next(90));
      return () => (lent = panel ? lent || state.scroll !== from : false);
    };
    const closed = (at, step) => {
      const back = !panel && !bubble && lent;
      assert.equal(state.scroll, back ? person : at, `种子 ${seed} 第 ${step} 步`);
      if (!panel && !bubble) {
        back ? (returned += 1) : (stayed += 1);
        lent = false;
      }
    };
    for (let step = 0; step < 40; step += 1) {
      // 人的手比画面慢：每一下之前，上一下排着的都办完了。
      const op = next(8);
      const at = state.scroll;
      if (op === 0 && !panel) {
        panel = true;
        visit.show(true);
        const done = bring();
        it.settle();
        done();
      } else if (op === 1 && panel) {
        panel = false;
        visit.show(false);
        it.settle();
        closed(at, step);
      } else if (op === 2) {
        state.scroll += 1 + next(9);
        lent = false;
      } else if (op === 3) {
        visit.drop();
        lent = false;
      } else if (op === 4) {
        const done = bring();
        for (let n = next(4); n > 0; n -= 1) {
          state.size = `s${next(1000)}`;
          it.frame();
        }
        it.settle();
        done();
      } else if (op === 5) {
        bubble = !bubble;
        if (bubble) borrow.open('bubble');
        else {
          borrow.close('bubble');
          closed(at, step);
        }
      } else if (op === 6) {
        // 换看法：编辑器那边跟着说一声人动过了。
        state.kind = next(2);
        borrow.drop();
        lent = false;
      } else if (op === 7 && !panel) {
        panel = true;
        visit.show(true);
      }
      if (!lent) person = state.scroll;
    }
  }
  assert.ok(returned > 100 && stayed > 100, `两种结局都要走到：回去 ${returned}，停住 ${stayed}`);
});
