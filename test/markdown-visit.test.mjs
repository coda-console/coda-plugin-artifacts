import assert from 'node:assert/strict';
import test from 'node:test';
import { createBorrow } from '../vendor/open-artifacts/packages/markdown-editor/src/borrow.ts';
import { editorSource } from './support/editor.mjs';

const { createVisit } = await editorSource()('markdown-editor/src/visit');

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
  /** 块里画着的就是它。 */
  const bring = (by = 50, id = '甲') => {
    visit.drawn(id);
    visit.bring(id, () => void (state.scroll += by));
  };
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

test('人滚过以后换到另一块：照样带，收起回到人滚到的那处；还是这一块（换了停的地方）就不带', () => {
  for (const id of ['乙', '甲']) {
    const { state, visit, settle, bring } = world();
    visit.show(true);
    bring();
    settle();
    state.scroll += 7;
    bring(50, id);
    settle();
    assert.equal(state.scroll, id === '乙' ? 207 : 157);
    visit.show(false);
    settle();
    assert.equal(state.scroll, 157);
  }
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
    bring(30, '乙');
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

test('随机开合、滚动、打字、带过去：人动过就不带，换一块从头算；开着的全收完，回到人自己最后停的那处', () => {
  let returned = 0;
  let stayed = 0;
  let refused = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const next = random(seed);
    const it = world();
    const { state, visit, borrow } = it;
    /** 笨办法记的账：人自己最后停在哪；`lent` 是这之后程序挪过、还没送回去。 */
    let person = state.scroll;
    let lent = false;
    let panel = false;
    let bubble = false;
    /** 开着哪一块；从打开它起人动过没有。 */
    let id = null;
    let acted = false;
    const bring = (to, step) => {
      if (to !== id) [id, acted] = [to, false];
      const from = state.scroll;
      const by = 10 + next(90);
      it.bring(by, to);
      return () => {
        assert.equal(state.scroll - from, acted ? 0 : by, `种子 ${seed} 第 ${step} 步：${acted ? '人动过还带' : '该带没带'}`);
        if (acted) refused += 1;
        else lent = true;
      };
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
      if (op === 2 || op === 3 || op === 6 || (op === 5 && !bubble)) acted = true;
      if (op === 0 && !panel) {
        panel = true;
        visit.show(true);
        const done = bring('甲', step);
        it.settle();
        done();
      } else if (op === 1 && panel) {
        [panel, id] = [false, null];
        visit.show(false);
        it.settle();
        closed(at, step);
      } else if (op === 2) {
        state.scroll += 1 + next(9);
        lent = false;
      } else if (op === 3) {
        visit.drop();
        lent = false;
      } else if (op === 4 && panel) {
        const done = bring('甲乙'[next(2)], step);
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
  assert.ok(returned > 100 && stayed > 100 && refused > 100, `几种结局都要走到：回去 ${returned}，停住 ${stayed}，不带 ${refused}`);
});

/* ---- 块里的内容晚画 ---- */

const QUOTE = 600;
const TITLE = 600;
/**
 * 正文高 720，停在底下的块先只有标题（剩 600），内容画出来再占（剩 480）；让位和真的一样：画完的下一帧才量到，再下一帧排在别人后面改。
 * 说的那段字高 20，在正文 600 处；`reveal` 和 `tune.tsx` 一样，露着的不动。
 */
function late({ scroll = 100, full = 480 } = {}) {
  const it = world();
  const { state, visit } = it;
  let after = [];
  const room = (height) => void (state.size = String(height));
  state.scroll = scroll;
  const looks = [];
  const reveal = (id = '甲', quote = QUOTE) => visit.bring(id, () => {
    const [top, height] = [quote - state.scroll, Number(state.size)];
    looks.push(id);
    if (top < 0 || top + 20 > height) state.scroll = quote - height * 0.3;
  });
  const frame = (n = 1) => {
    for (; n > 0; n -= 1) {
      it.frame();
      after = after.filter((task) => (task.frames -= 1) > 0 || void task.run());
    }
  };
  return {
    ...it, frame, reveal, room, looks,
    seen: (quote = QUOTE) => quote >= state.scroll && quote + 20 <= state.scroll + Number(state.size),
    open: (id = '甲') => {
      visit.show(true);
      room(TITLE);
      reveal(id);
    },
    draw: (id = '甲') => {
      after.push({ frames: 2, run: () => room(full) });
      visit.drawn(id);
    },
    shut: () => {
      visit.show(false);
      visit.drawn(null);
      room(720);
    },
  };
}

test('内容晚画多少帧都带到：画出来以前不看，画出来、让好地方以后只办一回，收起回到打开前', () => {
  for (let wait = 0; wait <= 40; wait += 1) {
    const it = late();
    it.open();
    it.frame(wait);
    assert.deepEqual([it.state.scroll, it.looks.length], [100, 0], `晚 ${wait} 帧：还没画出来就办了`);
    it.draw();
    it.frame(12);
    assert.ok(it.seen(), `晚 ${wait} 帧：字还盖着`);
    assert.equal(it.looks.length, 1, `晚 ${wait} 帧`);
    it.shut();
    it.frame(8);
    assert.equal(it.state.scroll, 100, `晚 ${wait} 帧：收起没回到打开前`);
  }
});

test('内容画出来以后字还露着：不动', () => {
  const it = late({ scroll: 300 });
  it.open();
  it.draw();
  it.frame(12);
  assert.equal(it.state.scroll, 300);
  assert.equal(it.looks.length, 1, '看过才算数');
});

const HEARD = {
  滚轮: ({ state, visit }) => ((state.scroll -= 9), visit.drop()),
  滚轮动过一点没挪: ({ visit }) => visit.drop(),
  打字: ({ visit }) => visit.drop(),
  在正文上按了一下: ({ visit }) => visit.pressed(),
  收起: ({ visit }) => visit.show(false),
  收起又开了没说字的一块: ({ visit }) => (visit.show(false), visit.show(true)),
};
const UNHEARD = {
  拖滚动条: ({ state }) => (state.scroll -= 9),
  换了看法: ({ state, borrow }) => ((state.kind = 1), borrow.drop()),
  '换了看法，没人说': ({ state }) => (state.kind = 1),
  点开气泡: ({ borrow }) => borrow.open('bubble'),
  '去了助手指的一处，正好就在眼前': ({ borrow }) => borrow.drop(),
};
test('还没带人就动过：头一回也不带', () => {
  for (const [name, act] of Object.entries(HEARD)) {
    for (const when of ['画出来之前', '画出来以后、再办之前']) {
      const it = late();
      it.open();
      it.frame(8);
      if (when === '画出来之前') act(it), it.draw();
      else it.draw(), act(it);
      it.frame(12);
      assert.deepEqual(it.looks, [], `${name}，${when}：带了`);
    }
  }
});
for (const scroll of [100, 300]) {
  test(`带过一回以后人动过，再换停的地方也不带了（头一回${scroll === 300 ? '没挪' : '挪过'}）`, () => {
    for (const [name, act] of Object.entries({ ...HEARD, ...UNHEARD })) {
      if (name.startsWith('收起')) continue;
      for (const when of ['换之前', '换了以后、再办之前']) {
        const it = late({ scroll });
        it.open();
        it.draw();
        it.frame(12);
        assert.equal(it.state.scroll !== scroll, scroll !== 300);
        if (when === '换之前') act(it);
        it.room(200);
        it.reveal();
        if (when !== '换之前') act(it);
        it.frame(12);
        assert.equal(it.looks.length, 1, `${name}，${when}：又去带了`);
      }
    }
  });
}

test('带过一回，人没动，换了停的地方：再带，收起回到打开前', () => {
  const it = late();
  it.open();
  it.draw();
  it.frame(12);
  it.room(200);
  it.reveal();
  it.frame(12);
  assert.equal(it.looks.length, 2);
  assert.ok(it.seen());
  it.shut();
  it.frame(8);
  assert.equal(it.state.scroll, 100);
});

test('先开着的气泡不算人动过', () => {
  const it = late();
  it.borrow.open('bubble');
  it.open();
  it.frame(8);
  it.draw();
  it.frame(12);
  assert.ok(it.seen());
});

test('换了一块：先前那块画出来不算数，等的是后来这块；人在先前那块上动过的也不算', () => {
  const it = late();
  it.open('甲');
  it.frame(8);
  it.visit.pressed();
  it.reveal('乙', 650);
  it.draw('甲');
  it.frame(12);
  assert.deepEqual(it.looks, []);
  it.visit.drawn(null);
  it.room(TITLE);
  it.draw('乙');
  it.frame(12);
  assert.deepEqual(it.looks, ['乙']);
  assert.ok(it.seen(650));
  it.shut();
  it.frame(8);
  assert.equal(it.state.scroll, 100);
});

test('只办一回：窗口拉宽拉窄、同一块重画都不再带', () => {
  const it = late();
  it.open();
  // 还没画出来时人拉窗口：不算画出来了。
  it.room(300);
  it.frame(12);
  assert.equal(it.looks.length, 0);
  it.room(TITLE);
  it.draw();
  it.frame(12);
  assert.equal(it.looks.length, 1);
  const at = it.state.scroll;
  it.room(60);
  it.frame(12);
  it.visit.drawn(null);
  it.visit.drawn('甲');
  it.frame(12);
  assert.equal(it.looks.length, 1);
  assert.equal(it.state.scroll, at);
});

test('别人在上面插了字：不是人动的，换了停的地方照样带', () => {
  for (const scroll of [100, 300]) {
    const it = late({ scroll });
    it.open();
    it.draw();
    it.frame(12);
    it.state.scroll += 5;
    it.borrow.map({ by: 5 });
    it.room(200);
    it.reveal();
    it.frame(12);
    assert.equal(it.looks.length, 2);
  }
});
