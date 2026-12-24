// 文档采纳占位的对照模型（tune-places.mjs、tune-page-rounds.mjs 用）：和实现无关，只照约定推两摞步子。
//
// 一次采纳写成了就是其中普通的一步，放在提交开始的位置；还没查清时占着那个位置：改动可能已经看得见之后停住撤销（记着按了几下，
// 查清了再做），之前撤销越过它；重做先取消等着的；又打了字、又记下一步就不再等。占位置不丢掉能重做的步子；占了以后什么也没做过
// 就查到写成了的，和当时记下一样丢掉。
// 每一步改的都是自己那一行（人打字、别人改、每次采纳各有各的行），所以撤销退的是哪一步，看正文就知道。

/** `values`：每一行现在是什么（模型自己改它）。行号叫 `slot`。 */
export function placesModel(values) {
  let done = [];
  let redo = [];
  /** 占过的位置，按发起的先后。 */
  const places = [];
  /** 提交按着时：{ at（按下时有几步）, typed, back、later（放开后依次做） }。 */
  let holding = null;
  const passable = (one) => one.place && (one.state === 'dropped' || (one.state === 'pending' && !one.visible));
  const blocks = (one) => one.place && one.state === 'pending' && one.visible;
  const filled = (one) => ({ slot: one.slot, from: one.from, to: one.to });
  const stirred = () => places.forEach((one) => (one.quiet = false));
  const set = (step, to) => {
    const from = to === step.to ? step.from : step.to;
    if (values[step.slot] === from) values[step.slot] = to;
  };
  /** 添了一步（`add`），重做那一摞空了：还没查清的没了；撤着的时候查到写成了的，补在这一步之上（按着时等放开）。 */
  const added = (add) => {
    const late = redo.length > 0 ? places.filter((one) => one.state === 'parked') : [];
    redo = [];
    add();
    for (const one of late) one.state = 'back';
    const back = () => late.forEach((one) => done.push(filled(one)));
    // 按着时：提交那一步一放进去它们就补上，在按着时挂起的那几个占位之前。
    if (holding) holding.back.push(back);
    else back();
  };
  const undo = () => {
    if (holding) return;
    for (;;) {
      const top = done.at(-1);
      if (!top) return;
      if (blocks(top)) {
        top.owed = Math.min(top.owed + 1, done.filter((one) => !passable(one)).length);
        return;
      }
      done.pop();
      redo.push(top);
      stirred();
      if (!passable(top)) return set(top, top.from);
    }
  };
  /** 查清了欠着的撤销。 */
  const owe = (one) => {
    let left = one.owed;
    one.owed = 0;
    for (; left > 0; left -= 1) undo();
  };
  const written = (one) => {
    const index = done.indexOf(one);
    if (index >= 0) {
      one.state = 'filled';
      // 占了以后什么也没做过：和当时就记下一样，能重做的没了。
      if (one.quiet) added(() => (done[index] = filled(one)));
      else done[index] = filled(one);
    } else if (redo.includes(one)) one.state = 'parked';
    // 按着时已经补回去过的不再补。
    else if (one.state !== 'back') {
      done.push(filled(one));
      one.state = 'filled';
    }
    for (const other of places.slice(0, places.indexOf(one))) other.owed = 0;
    for (const other of places) if (other !== one) other.quiet = false;
    owe(one);
  };
  const place = (step) => {
    const one = { ...step, place: true, state: 'pending', visible: false, owed: 0, quiet: true };
    places.push(one);
    return one;
  };
  const release = () => {
    const held = holding;
    holding = null;
    return held;
  };

  return {
    values,
    get holding() {
      return Boolean(holding);
    },
    /** 能撤销、重做吗（和外壳的按钮比）。 */
    can: () => (holding ? { undo: false, redo: false } : { undo: done.some((one) => !passable(one)), redo: redo.some((one) => !one.place) || places.some((one) => one.owed > 0) }),
    waitingOnTop: () => done.length > 0 && blocks(done.at(-1)),
    canRedoSteps: () => redo.some((one) => !one.place),
    pending: () => places.filter((one) => one.state === 'pending' && !one.resolved),
    undo,
    redo() {
      if (holding) return;
      const waiting = places.findLast((one) => one.owed > 0);
      if (waiting) return void (waiting.owed -= 1);
      let did = false;
      while (redo.length > 0 && (!did || redo.at(-1).place)) {
        const top = redo.pop();
        stirred();
        // 撤着的时候查到写成了的：重做到它什么也不会做，往后是平常的一步。
        if (top.place && top.state === 'parked') {
          top.state = 'back';
          done.push(filled(top));
          continue;
        }
        done.push(top);
        if (!top.place) {
          set(top, top.to);
          did = true;
        }
      }
    },
    /** 人把第 `slot` 行改成 `to`。 */
    typed(slot, to) {
      const step = { slot, from: values[slot], to };
      values[slot] = to;
      added(() => done.push(step));
      places.forEach((one) => ([one.owed, one.quiet] = [0, false]));
      if (holding) holding.typed += 1;
    },
    /** 提交开始。 */
    hold() {
      holding = { at: done.length, typed: 0, back: [], later: [] };
    },
    /** 提交回来了、什么也没写（被拒）。 */
    released() {
      const held = release();
      for (const run of [...held.back, ...held.later]) run();
    },
    /** 回执到了、改动也在：`step` 记在提交开始处。 */
    landed(step) {
      const held = release();
      values[step.slot] = step.to;
      if (held.typed === 0) added(() => done.push(step));
      else done.splice(held.at, 0, step);
      places.forEach((one) => ([one.owed, one.quiet] = [0, false]));
      for (const run of [...held.back, ...held.later]) run();
    },
    /** 回答丢了（或回执先到）：占在提交开始处。回答占的那一个。 */
    lost(step) {
      const held = release();
      const one = place(step);
      one.quiet = held.typed === 0;
      done.splice(held.typed > 0 ? held.at : done.length, 0, one);
      for (const run of [...held.back, ...held.later]) run();
      return one;
    },
    /** 正文越过了依据，最上面再占一步（按着时等放开）。回答占的那一个。 */
    again(step) {
      const one = place(step);
      one.visible = true;
      one.queued = Boolean(holding);
      const put = () => {
        one.queued = false;
        done.push(one);
      };
      if (holding) holding.later.push(put);
      else put();
      return one;
    },
    /** 改动可能看得见了；`arrives`：字也到了。 */
    show(one, arrives) {
      one.visible = true;
      if (arrives) {
        one.seen = true;
        values[one.slot] = one.to;
      }
    },
    /** 查清写成了（改动已经在正文里）。 */
    written(one) {
      one.resolved = true;
      if (!holding) return written(one);
      // 撤着的、挤出历史的：当场就算写成了，按着的那一步清掉重做时它跟着补回来。
      if (!one.queued && !done.includes(one)) one.state = 'parked';
      holding.later.push(() => written(one));
    },
    /** 查清没写成：当场不再停住撤销；欠着的等按着的放开了做。 */
    dropped(one) {
      one.resolved = true;
      one.state = 'dropped';
      if (holding) holding.later.push(() => owe(one));
      else owe(one);
    },
  };
}
