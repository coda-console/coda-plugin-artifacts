// 走查的走法和判法，和页面长什么样无关。一步：按种子从看得见、点得到的东西里挑一样做掉，等画面静下来，查这一刻的样子和
// 这一步该有的结果。页面由接法（target）给：开一页、装脚本、读内容指纹、换尺寸、来一块新面板这几样。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installer } from './walk-page.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 可重放的随机数。 */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (n) => Math.floor(next() * n);
  next.pick = (list) => list[next.int(list.length)];
  next.weighted = (list, weight) => {
    const weights = list.map(weight);
    let at = next() * weights.reduce((sum, one) => sum + one, 0);
    return list[Math.max(0, weights.findIndex((one) => (at -= one) < 0))];
  };
  return next;
}

/** 隔几步来一件点不出来的事。 */
export const EVERY = { resize: 37, newPanel: 29, agentEdit: 41, deleteThread: 53, resetFile: 67 };
const WORDS = ['松一点', '这里', '短一点', '好', '试试 ✨'];
const NARROW = 640;

export function newReport() {
  return { steps: 0, states: new Set(), counts: {}, reds: new Map() };
}
const count = (report, name) => (report.counts[name] = (report.counts[name] ?? 0) + 1);

/**
 * 一次走查的一页。`session` 是接法开出来的：{ top, frame, config, fingerprint(), events, resize(size), size, close() }。
 */
export async function walker({ session, report, seed, out, log = () => {} }) {
  const { top, frame, config } = session;
  const random = rng(seed);
  const used = new Map();
  const path = [];
  const places = new Map(); // 尺寸 → 四个地方第一次在哪
  const opened = new Map(); // 标记 → 点它开出来过的层、块
  let size = session.size;
  let seenProblems = 0;
  let tapped = false; // 文档里点正文把界面收起来过：那是人要的，不是没回来
  let step = 0;

  const ev = (code) => frame.evaluate(code);
  const install = () => ev(installer(config));
  const settle = () => ev('window.__walk.quiet()');
  const scan = () => ev('window.__walk.scan()');
  const sizeName = () => `${size.width}×${size.height}`;

  async function red(rule, what, more) {
    const key = `${rule}｜${what.replace(/\d+(\.\d+)?/g, 'N')}`;
    const found = report.reds.get(key);
    if (found) return void (found.count += 1);
    const one = { rule, what, ...(more && { more }), count: 1, seed, step, size: sizeName(), path: [...path], shot: null };
    report.reds.set(key, one);
    if (out) {
      one.shot = join(out, `red-${report.reds.size}.png`);
      await writeFile(one.shot, await top.screenshot());
    }
    log(`✗ ${rule}：${what}（种子 ${seed} 第 ${step} 步，${sizeName()}）`);
  }

  /** 这一刻本身对不对。`settled`：手没按着、也不在打字。 */
  async function look(state, settled = true) {
    for (const { rule, what, more } of state.problems) await red(rule, what, more);
    const { page } = state;
    for (const [name, at] of Object.entries(state.places)) {
      if (!at || state.hidden.hidden > 0) continue;
      // 各认贴着的那两条边：宽随名字、数字变，不算挪了。停右边的块开着时右边的几个贴着让出来以后的页面，底边那条在剩下的地方里居中。
      const left = at.x - page.x, right = page.x + page.w - at.x - at.w, top = at.y - page.y, bottom = page.y + page.h - at.y - at.h;
      const edges = name === 'file' ? [left, top] : name === 'help' ? [right - state.dock, top] : name === 'plus' ? [right - state.dock, bottom] : [left + at.w / 2 - (page.w - state.dock) / 2, bottom];
      const id = `${sizeName()} ${name}`;
      const before = places.get(id);
      if (!before) places.set(id, edges);
      else if (edges.some((v, i) => Math.abs(v - before[i]) > (name === 'tools' && i === 0 ? 2 : 1))) await red('位置动了', `${name}：${before.map(Math.round)} → ${edges.map(Math.round)}`);
    }
    if (state.hidden.hidden === 0) tapped = false;
    // 文档往下滚了就一直藏着（到顶、到底才出）；白板抬手就该回来。
    const doc = config.touch && state.hidden.hidden > 0 ? await ev('window.__walk.scrolled()') : null;
    const midway = doc !== null && doc.y > 4 && doc.y < doc.max - 4;
    if (config.touch && settled && state.hidden.hidden > 0 && !midway && !tapped) {
      await sleep(900);
      const now = await ev('window.__walk.fading()');
      if (now.hidden > 0) await red('抬手没回来', `手没按着，还藏着 ${now.hidden} 样：${now.what}`);
    }
    for (const problem of top.problems.slice(seenProblems).filter((one) => !session.ignore?.test(one))) await red('页面报错', problem.split('\n')[0].slice(0, 120));
    seenProblems = top.problems.length;
    report.states.add(JSON.stringify([state.width < NARROW, config.touch, state.layers.map((one) => one.key), state.blocks.map((one) => one.key), [...new Set(state.cands.map((one) => `${one.key}${one.disabled ? '-' : ''}`))].sort()]));
  }

  const tap = async (x, y) => frame.click(Math.round(x), Math.round(y));
  const touch = (type, points = []) => frame.call('Input.dispatchTouchEvent', { type, touchPoints: points });
  async function mouse(type, x, y, button = 'left', buttons = 0) {
    await frame.call('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: 1 });
  }
  /** 手机上：没按着也没在让开时做的事，做完不该让开（跳过去、别人改了内容，都是程序自己在动）。 */
  const hiddenNow = async () => (config.touch ? (await ev('window.__walk.fading()')).hidden : 0);

  async function drag(x0, y0, x1, y1, during) {
    if (config.touch) await touch('touchStart', [{ x: x0, y: y0 }]);
    else await mouse('mousePressed', x0, y0, 'left', 1);
    for (let i = 1; i <= 6; i += 1) {
      const x = x0 + ((x1 - x0) * i) / 6, y = y0 + ((y1 - y0) * i) / 6;
      if (config.touch) await touch('touchMove', [{ x, y }]);
      else await mouse('mouseMoved', x, y, 'left', 1);
      await sleep(16);
    }
    await during?.();
    if (config.touch) await touch('touchEnd');
    else await mouse('mouseReleased', x1, y1);
  }

  /** 挑这一步做什么。回 `null`：没有可做的。 */
  async function choose(state) {
    const points = await ev(`window.__walk.content(${JSON.stringify(Array.from({ length: 40 }, () => Math.round(random() * 1000) / 1000))})`);
    const items = points.filter((one) => one.item), blanks = points.filter((one) => !one.item);
    const live = state.cands.filter((one) => !one.disabled);
    const focus = await ev('window.__walk.focus()');
    const typing = /TEXTAREA|INPUT/.test(focus) && state.cands.some((one) => one.kind === 'field');
    const kinds = [
      live.length && { kind: 'ui', weight: 72 },
      items.length && { kind: 'item', weight: 8 },
      blanks.length && { kind: 'blank', weight: 7 },
      { kind: 'esc', weight: 5 },
      typing && { kind: 'type', weight: 14 },
      blanks.length && { kind: 'menu', weight: 3 },
      config.touch && blanks.length && { kind: 'swipe', weight: 7 },
    ].filter(Boolean);
    const { kind } = random.weighted(kinds, (one) => one.weight);
    if (kind === 'ui') {
      // 点得少的先点：同一个名字点过几次，分量就打几折。
      const one = random.weighted(live, (c) => 1 / (1 + (used.get(c.key) ?? 0)) ** 1.5);
      used.set(one.key, (used.get(one.key) ?? 0) + 1);
      return { kind: one.kind === 'slider' ? 'slide' : 'click', target: one, focus };
    }
    if (kind === 'item') return { kind, at: random.pick(items), focus };
    if (kind === 'blank' || kind === 'menu') return { kind, at: random.pick(blanks), focus };
    if (kind === 'swipe') return { kind, at: random.pick(blanks), dy: random.pick([-90, -40, 40, 90]), focus };
    if (kind === 'type') return { kind, text: random.pick(WORDS), enter: random() < 0.6, focus };
    return { kind, focus };
  }

  const describe = (action) => {
    const t = action.target;
    if (t) return `${action.kind === 'slide' ? '拖' : '点'} ${t.key}${t.key.endsWith(`|${t.name}`) ? '' : `「${t.name}」`}（${t.kind}${t.shadow ? '，影子根里' : ''}）`;
    if (action.at) return `${{ item: '点内容上一样东西', blank: '点空白处', menu: config.touch ? '长按空白处' : '右键空白处', swipe: `滑动 ${action.dy}` }[action.kind]} @${Math.round(action.at.x)},${Math.round(action.at.y)}`;
    return action.kind === 'type' ? `打字「${action.text}」${action.enter ? '并回车' : ''}` : '按 Esc';
  };

  async function perform(action, before) {
    const { kind, target, at } = action;
    if (kind === 'click') return tap(target.x, target.y);
    if (kind === 'slide') {
      const { x, y, w } = target.rect;
      return drag(x + w * 0.3, y + target.rect.h / 2, x + w * (0.3 + 0.5 * random()), y + target.rect.h / 2);
    }
    if (kind === 'item' || kind === 'blank') return tap(at.x, at.y);
    if (kind === 'menu') {
      if (!config.touch) {
        await mouse('mousePressed', at.x, at.y, 'right', 2);
        return mouse('mouseReleased', at.x, at.y, 'right');
      }
      await touch('touchStart', [{ x: at.x, y: at.y }]);
      await sleep(650);
      return touch('touchEnd');
    }
    if (kind === 'swipe') {
      const kept = await ev('window.__walk.keeps()');
      // 正在改字时滑动不要求让开（打字要用的那些得留着）。
      const typing = (await session.writing()) || /TEXTAREA|INPUT/.test(action.focus);
      const from = await ev('window.__walk.scrolled()');
      return drag(at.x, at.y, at.x, at.y + action.dy, async () => {
        await sleep(250);
        const now = await ev('window.__walk.fading()');
        const to = await ev('window.__walk.scrolled()');
        const gone = (await ev('window.__walk.keeps()')).gone.filter((sig) => kept.seen.includes(sig));
        if (gone.length) await red('不该藏的藏了', `滑动时 ${gone[0]}`);
        // 开着层、块时滑的是它们下面的内容，藏不藏不在这一条里查。
        if (before.layers.length || before.blocks.length || !now.all) return;
        if (typing) return;
        // 每一支走到过几次记下来：一次都没走到的检查等于没查。
        const down = from && to ? to.y - from.y : 0;
        if (!from) count(report, '滑动查·白板');
        else if (down >= 16) count(report, '滑动查·文档往下');
        else if (down <= -32) count(report, '滑动查·文档往回');
        if (from && to) {
          // 文档看正文往哪边滚了多少：往下才藏，往回就出；到顶、到底也出。
          const d = to.y - from.y, end = to.y <= 0 || to.y >= to.max - 1;
          if (d >= 16 && !end && now.hidden === 0) await red('手指按着没藏', `正文往下滚了 ${Math.round(d)}，${now.all} 样都还在`);
          if (d <= -32 && now.hidden > 0) await red('往回滑了没回来', `正文往回滚了 ${Math.round(-d)}，还藏着 ${now.hidden} 样`);
        } else if (now.hidden === 0) await red('手指按着没藏', `滑了 ${action.dy}，${now.all} 样都还在`);
      });
    }
    if (kind === 'type') {
      await frame.insert(action.text);
      if (action.enter) await frame.key('Enter');
      return undefined;
    }
    return frame.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      .then(() => frame.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }));
  }

  /** 做一步、判结果。 */
  async function act(action, before) {
    const { kind, target } = action;
    // Esc、滑动、长按平时只是看；手里拿着工具、正在改字时它们会动内容（画一笔、落下打的字）。
    // 就地改着一处字时，点别处会顺手把它落下（空的就收掉），不算「只是看」。文档的编辑模式照查。
    const armed = await session.armed(), inplace = await session.inplace(), tool = await session.tool();
    const viewing = target ? target.view && !inplace : ['esc', 'swipe', 'menu', 'blank', 'item'].includes(kind) && !armed && !/TEXTAREA|INPUT/.test(action.focus);
    const calm = target?.kind === 'goto' && (await hiddenNow()) === 0;
    const selected = kind === 'esc' ? ((await session.selected?.()) ?? 0) : 0;
    // 有反应没有只对「点一颗按钮」查：停在原地的（选中着的页签、当前工具）和点进输入框的另算。
    // 这颗标记自己开出来的那一层、那一块还开着时，再点它可以什么都不变。
    const held = (state) => [...state.layers, ...state.blocks].map((one) => one.sig);
    const already = target?.kind === 'pin' && (target.shown || (opened.get(target.pin) ?? []).some((sig) => held(before).includes(sig)));
    const expects = kind === 'click' && !target.selected && target.kind !== 'field' && !already;
    const printed = viewing || expects ? await session.fingerprint() : null;
    const picture = expects ? await top.screenshot() : null;
    path.push(`${step} ${describe(action)}`);
    await perform(action, before);
    if (calm) {
      await sleep(120);
      const early = await hiddenNow();
      await settle();
      const late = Math.max(early, await hiddenNow());
      if (late > 0) await red('程序动了就让开', `${target.key} 之后藏了 ${late} 样`);
    } else await settle();
    let after = await scan();
    if (target?.kind === 'pin') {
      const fresh = held(after).filter((sig) => !held(before).includes(sig));
      if (fresh.length) opened.set(target.pin, fresh);
    }

    if (viewing && (await session.fingerprint()) !== printed) await red('只是看却改了内容', describe(action));
    const stays = (list, was) => was.filter((one) => list.some((now) => now.sig === one.sig));
    // 二级里的一样只能当场生效、或者去内容上：点完冒出另一种层就是又开了一层。
    if (kind === 'click' && target.kind !== 'goto' && (target.zone === 'layer' || target.zone === 'block')) {
      for (const one of after.layers.filter((now) => !before.layers.some((was) => was.key === now.key))) await red('再开一层', `点 ${target.key} 冒出 ${one.key} 这一层`);
    }
    if (target?.kind === 'goto') {
      // 气泡是去到那一条批注的落脚处，开着是对的。
      for (const one of stays(after.layers, before.layers).filter((layer) => !layer.lands)) await red('去内容上没收层', `${target.key} 之后 ${one.key} 那一层还开着`);
      if (before.width < NARROW && !target.opens) {
        for (const one of before.blocks.filter((b) => after.blocks.some((now) => now.key === b.key))) await red('窄的时候没收块', `${target.key} 之后 ${one.key} 那一块还开着`);
      }
    }
    if (kind === 'esc' && !/TEXTAREA|INPUT/.test(action.focus)) {
      const topmost = before.layers.at(-1) ?? before.blocks.at(-1);
      // 这一下用在了放下工具、落下就地改的字上（真的放下了才算），层、块留到下一下。
      // 画布上选中的东西自己先用掉这一下（它可能正被底下的块盖着，看不见）。
      const spent = (inplace && !(await session.inplace())) || (tool && !before.layers.length && !(await session.tool())) || (selected > 0 && (await session.selected?.()) === 0);
      if (topmost && !spent && stays([...after.layers, ...after.blocks], [topmost]).length) await red('Esc 没收掉最上面的', topmost.key);
    }
    // 文档预览时点一下正文或空白：藏着的要叫出来，再点收起。开着层时这一下先收层。
    if (config.touch && ['blank', 'item', 'menu'].includes(kind) && (await ev('window.__walk.scrolled()')) !== null) {
      if (kind !== 'menu' && !before.layers.length && !after.layers.length && !/TEXTAREA|INPUT/.test(action.focus) && !(await session.writing())
        && before.hidden.hidden > 0 && after.hidden.hidden > 0) await red('点正文没叫出来', `点了${kind === 'item' ? '正文' : '空白处'}，还藏着 ${after.hidden.hidden} 样`);
      // 按住超过半秒不算点：长按不许把藏着的叫出来，也不许把露着的收起。
      if (kind === 'menu' && !before.layers.length && !after.layers.length && (before.hidden.hidden === 0) !== (after.hidden.hidden === 0)) await red('长按算成了点', before.hidden.hidden === 0 ? '长按之后藏起来了' : '长按之后叫出来了');
      // 点收起的是人，不算没回来。
      if (before.hidden.hidden === 0 && after.hidden.hidden > 0) tapped = true;
    }
    if (kind === 'blank' && before.layers.length) {
      for (const one of stays(after.layers, before.layers)) await red('点旁边没收层', one.key);
    }
    // 什么都没开着时点一枚标记，总得打开它那一层或那一块。
    const dud = target?.kind === 'pin' && kind === 'click' && !before.layers.length && !before.blocks.length && !after.layers.length && !after.blocks.length;
    if (dud) await red('点标记没打开', `${target.key}${armed ? '（手里拿着工具或正在改字）' : ''}`);
    if (expects && !dud) {
      // 按钮自己拿到焦点不算反应；焦点进了能打字的地方才算。
      const focus = await ev('window.__walk.focus()');
      const moved = !(await top.screenshot()).equals(picture) || (focus !== action.focus && /TEXTAREA|INPUT/.test(focus)) || (await session.fingerprint()) !== printed;
      if (!moved) await red('点了没反应', target.key);
    }
    return after;
  }

  async function event(name) {
    const calm = (await hiddenNow()) === 0;
    const run = name === 'resize' ? null : session.events[name];
    if (name === 'resize') {
      const others = session.sizes.filter((one) => one.width !== size.width || one.height !== size.height);
      if (!others.length) return;
      size = random.pick(others);
      await session.resize(size);
    } else if (!run) return;
    else if ((await run(random)) === false) return;
    count(report, `事件 ${name}`);
    path.push(`${step} 事件 ${name}${name === 'resize' ? ` ${sizeName()}` : ''}`);
    await install();
    await settle();
    // 来了新面板、助手改了一处，是程序自己在动，不该让开。
    if (calm && (name === 'newPanel' || name === 'agentEdit')) {
      const late = await hiddenNow();
      if (late > 0) await red('程序动了就让开', `事件 ${name} 之后藏了 ${late} 样`);
    }
  }

  await install();
  await settle();
  await look(await scan());

  return {
    path,
    look,
    act,
    scan,
    red,
    async run(steps, until = () => false) {
      let state = await scan();
      for (step = 1; step <= steps && !until(); step += 1) {
        const due = Object.entries(EVERY).find(([, every]) => step % every === 0)?.[0];
        if (due) {
          await event(due);
          state = await scan();
          await look(state);
        }
        const action = await choose(state);
        if (!action) continue;
        state = await act(action, state);
        await look(state, action.kind !== 'type');
        report.steps += 1;
        count(report, `做 ${action.kind}`);
        if (action.target) {
          count(report, `点 ${action.target.kind}`);
          count(report, `点在 ${action.target.zone}`);
          if (action.target.shadow) count(report, '点在影子根里');
        }
      }
    },
  };
}
