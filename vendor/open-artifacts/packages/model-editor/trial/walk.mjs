// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
// 走查：真鼠标、真手指，对着页面里的数看。node trial/walk.mjs <哪几段，逗号隔开> [mac|ios] [宽] [高] [截图目录]；要先打包过（serve.mjs 的 build）。
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../../../scripts/cdp.mjs';
import { serve } from './serve.mjs';

const [which = 'pick,time,talk,swap,old,many,point,crowd,bad,lost,stop', platform = 'mac', W = platform === 'ios' ? 390 : 1180, H = platform === 'ios' ? 760 : 812, out] = process.argv.slice(2);
const ios = platform === 'ios';
const nap = (ms) => new Promise((done) => setTimeout(done, ms));
let [seen, wrong] = [0, 0];
const ok = (what, good, more = '') => {
  seen += 1;
  if (!good) wrong += 1;
  if (!good || process.env.ALL) console.log(good ? '✓' : '✗', what, good ? '' : more);
  return good;
};
const site = await serve({ dist: process.env.DIST ?? fileURLToPath(new URL('../../../../../.cache/model-trial/dist', import.meta.url)) });
const browser = await launch({ scale: 2 });

const M = 'window.__codaArtifacts.model';
async function open(file, more = '', { wait = true } = {}) {
  const page = await browser.page({ newWindow: true, width: +W, height: +H, ...(ios ? { mobile: true } : {}) });
  await page.goto(`${site.url}/?file=${file}&platform=${platform}${more}`);
  const js = (code) => page.evaluate(code);
  const json = async (code) => JSON.parse((await js(`JSON.stringify(${code}) ?? 'null'`)) ?? 'null');
  await js(`window.find = (q, all) => { const got = [], walk = (n) => { for (const e of n.querySelectorAll('*')) { if (e.shadowRoot) walk(e.shadowRoot); if (e.matches(q)) got.push(e); } }; walk(document); const on = got.filter((e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0'; }); return all ? on : on[0]; };
    window.named = (t, root) => find('button', true).filter((e) => !root || e.closest(root)).find((e) => e.textContent.trim() === t || e.getAttribute('aria-label') === t);
    window.middle = (e) => { if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    window.words = () => find('*', true).flatMap((e) => [...e.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data)).join('|');
    /** 眼前点得到哪几件、各点哪儿：撒一张网，挑离边远的那一点。 */
    window.visible = () => { const m = ${M}, w = m.stage.world(), hit = new Map(), STEP = innerWidth > 600 ? 36 : 22; for (let y = 52; y < innerHeight - 60; y += STEP) for (let x = 10; x < innerWidth - 10; x += STEP) { if (!document.elementFromPoint(x, y)?.closest('.td-stage')) continue; const h = m.stage.hitAt([x, y]); if (!h) continue; const p = w.partOf(h.object).path; (hit.get(p) ?? hit.set(p, new Map()).get(p)).set(x + ',' + y, [x, y]); } return new Map([...hit].map(([p, all]) => [p, [...all.values()].sort((a, b) => near(all, b) - near(all, a))[0]])); function near(all, [x, y]) { let n = 0; for (const dx of [-STEP, 0, STEP]) for (const dy of [-STEP, 0, STEP]) if (all.has((x + dx) + ',' + (y + dy))) n++; return n; } };
    /** 撒网没撒着的小件：照它自己的点一处处试。 */
    window.partAt = (label) => { const had = visible().get(label); if (had) return had; const m = ${M}, w = m.stage.world(), part = w.leaves.find((one) => one.path === label), b = part && m.stage.frame(part); if (!b) return null; const c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; for (const k of [0, .5, .9]) for (const q of w.points(part).map((v) => m.stage.onScreen(v))) { const at = [q[0] * k + c[0] * (1 - k), q[1] * k + c[1] * (1 - k)]; if (!document.elementFromPoint(...at)?.closest('.td-stage')) continue; const h = m.stage.hitAt(at); if (h && w.partOf(h.object) === part) return at; if (k === 0) break; } return null; };`);
  if (wait) for (let n = 0; n < 400 && !(await js(`!!${M}?.now()`)); n += 1) await nap(60);
  await nap(250);
  const mouse = (type, x, y, more2 = {}) => page.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...more2 });
  const fingers = (type, points) => page.call('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const click = async (at, wait2 = 300) => {
    if (ios) {
      await fingers('touchStart', [at]);
      await fingers('touchEnd', []);
    } else {
      await mouse('mouseMoved', ...at, { button: 'none' });
      await mouse('mousePressed', ...at);
      await mouse('mouseReleased', ...at);
    }
    await nap(wait2);
  };
  const drag = async (a, z, { button = 'left', during } = {}) => {
    if (ios) await fingers('touchStart', [a]);
    else {
      await mouse('mouseMoved', ...a, { button: 'none' });
      await mouse('mousePressed', ...a, { button });
    }
    for (let k = 1; k <= 8; k += 1) {
      const at = [a[0] + ((z[0] - a[0]) * k) / 8, a[1] + ((z[1] - a[1]) * k) / 8];
      if (ios) await fingers('touchMove', [at]);
      else await mouse('mouseMoved', ...at, { button, buttons: button === 'right' ? 2 : 1 });
      await nap(16);
    }
    if (during) {
      await nap(200);
      await during();
    }
    if (ios) await fingers('touchEnd', []);
    else await mouse('mouseReleased', ...z, { button });
    await nap(300);
  };
  const key = async (name, code = name) => {
    const vk = { Escape: 27, ' ': 32 }[name];
    await page.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk });
    await page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk });
    await nap(250);
  };
  const press = async (label, root = '', wait2) => {
    const at = await json(`middle(named(${JSON.stringify(label)}, ${JSON.stringify(root)}))`);
    if (ok(`找得到「${label}」`, at, await js('words()'))) await click(at, wait2);
  };
  const part = async (label) => {
    const at = await json(`partAt(${JSON.stringify(label)})`);
    if (ok(`点得到 ${label}`, at)) await click(at);
    return at;
  };
  return {
    page, js, json, mouse, fingers, click, drag, key, press, part,
    turn: () => json(`${M}.stage.eye.now()`), picked: () => js(`${M}.picked()`),
    still: async () => {
      for (let n = 0; n < 40 && (await js(`${M}.stage.gliding()`)); n += 1) await nap(40);
      await nap(150);
    },
    type: async (text) => {
      await page.insert(text);
      await nap(150);
    },
    shot: async (name) => {
      if (out) writeFileSync(`${out}/${platform}-${W}-${name}.png`, await page.screenshot());
    },
    end: async () => {
      const said = [...page.problems.filter((one) => !/GPU stall|ReadPixels|Unknown extension/.test(one)), ...(await json('window.trial.errors'))];
      ok('没有报错', said.length === 0, said.join(' | ').slice(0, 900));
      await page.close();
    },
  };
}
const add = async (one, words) => {
  await one.type(words);
  const at = await one.json(`middle(find('[data-cds-part="submit"], [data-comment-submit], button[aria-label*="发"]') ?? named('发送'))`);
  if (at) await one.click(at, 400);
  else await one.key('Enter');
};

const parts = {
  /** 转、平移、放大、点、大一圈小一圈、视角、双击、看全部。 */
  async pick() {
    const one = await open('tokyo');
    await one.shot('东京-刚打开');
    const from = await one.turn();
    const middle = [W / 2, H / 2 - 40];
    const body = await one.json(`(() => { const w = ${M}.stage.world(); return [w.leaves.filter((p) => p.up?.up).find((p) => partAt(p.path))].filter(Boolean).map((p) => [p.id, p.path, p.up.id, (() => { let n = 0; for (let u = p.up; u; u = u.up) n++; return n; })()])[0]; })()`);
    ok('找得到一件底下的件', body);
    await one.part(body[1]);
    ok('点中的就是那一件', (await one.picked()) === body[0], await one.picked());
    ok('条上有名字和这几颗', /大一圈/.test(await one.js('words()')) && /说一句/.test(await one.js('words()')) && (await one.js('words()')).includes(body[1]), await one.js('words()'));
    ok('没有后面才做的钮', !/请助手做|颜色|挪|撤销|调整/.test(await one.js('words()')), await one.js('words()'));
    await one.shot('东京-点中');
    await one.press('大一圈');
    ok('到了上一层', (await one.picked()) === body[2], await one.picked());
    for (let n = 1; n < body[3]; n += 1) await one.press('大一圈');
    ok('再往上是整个模型', (await one.picked()) === 'model', await one.picked());
    ok('到顶就没有大一圈', !(await one.js(`!!named('大一圈')`)));
    for (let n = 0; n < body[3]; n += 1) await one.press('小一圈');
    ok('退回那一件', (await one.picked()) === body[0]);
    ok('到底就没有小一圈', !(await one.js(`!!named('小一圈')`)));
    await one.drag(middle, [middle[0] + 60, middle[1] + 20], { during: async () => {
      ok('转着看时选中条让开', (await one.js(`getComputedStyle(document.querySelector('.cc-pop')).opacity`)) === '0');
      if (ios) ok('转着看时底下几条让开', !(await one.js(`!!find('.td-time')`)));
      await one.shot('东京-转着');
    } });
    const now = await one.turn();
    ok('拖是转着看', Math.abs(now.yaw - from.yaw) > 0.1 && now.pitch > from.pitch && Math.abs(now.dist - from.dist) < 1e-9, JSON.stringify([from, now]));
    ok('转完还选着，条也回来', (await one.picked()) === body[0] && (await one.js(`!!named('说一句')`)));
    if (ios) {
      await one.fingers('touchStart', [[100, 300], [200, 300]]);
      for (let k = 1; k <= 5; k += 1) await one.fingers('touchMove', [[100 - k * 8, 300 + k * 4], [200 + k * 8, 300 + k * 4]]);
      await one.fingers('touchEnd', []);
      await nap(300);
    } else {
      await one.drag([300, 200], [340, 230], { button: 'right' });
      const moved = await one.turn();
      ok('右键拖是平移', moved.yaw === now.yaw && moved.target.some((v, n) => Math.abs(v - now.target[n]) > 1e-3));
      await one.page.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 400, y: 300, deltaX: 0, deltaY: -120 });
      await nap(400);
    }
    ok('放大了', (await one.turn()).dist < now.dist, JSON.stringify(await one.turn()));
    if (ios) await one.click(await one.json(`middle(find('.cc-plus button'))`));
    await one.press('视角');
    ok('视角一层是那几个', /刚打开时.*正面.*背面.*左面.*右面.*顶上.*底下/s.test(await one.js('words()')), await one.js('words()'));
    await one.shot('东京-视角');
    await one.press('背面');
    await one.still();
    const back = await one.turn();
    ok('转到背面', Math.abs(Math.abs(Math.atan2(Math.sin(back.yaw), Math.cos(back.yaw))) - Math.PI) < 1e-6 && Math.abs(back.pitch - 0.08) < 1e-6, JSON.stringify(back));
    const near = await one.json(`(() => { const w = ${M}.stage.world(); const size = (p) => { const b = ${M}.stage.frame(p); return Math.max(b[2] - b[0], b[3] - b[1]); }; const on = visible(); const small = w.leaves.filter((p) => on.has(p.path)).sort((a, b) => size(a) - size(b))[0]; return [small.path, on.get(small.path)]; })()`);
    await one.click(near[1], 60);
    await one.click(near[1], 60);
    await one.still();
    ok('双击凑近', (await one.turn()).dist < back.dist * 0.8, JSON.stringify([back.dist, (await one.turn()).dist]));
    if (ios) await one.click(await one.json(`middle(find('.cc-plus button'))`));
    await one.press('看全部');
    await one.still();
    ok('看全部：角度不变、都放得下', (await one.turn()).yaw === back.yaw && (await one.json(`(() => { const s = ${M}.stage, b = s.frame(s.world().top); return b[0] >= 0 && b[1] >= 40 && b[2] <= innerWidth && b[3] <= innerHeight - 50; })()`)));
    if (!ios) {
      await one.key('Escape');
      ok('Esc 放掉', (await one.picked()) === null);
    }
    await one.end();
  },
  /** 播、停、点着停住、时间条、换一段。 */
  async time() {
    const one = await open('robot');
    await one.press('播', '', 700);
    ok('在播', await one.js(`${M}.stage.playing() && ${M}.stage.time() > 0.2`));
    const at = await one.json(`partAt('Torso')`);
    await one.click(at);
    ok('点着就停住、选中', (await one.js(`${M}.stage.playing()`)) === false && (await one.picked()) !== null, await one.picked());
    const t = await one.js(`${M}.stage.time()`);
    await nap(200);
    ok('停在那一刻不走了', (await one.js(`${M}.stage.time()`)) === t);
    await one.shot('机器人-播着点停');
    const rail = await one.json(`(() => { const r = find('.td-rail').getBoundingClientRect(); return [r.x + 8 + (r.width - 16) / 2, r.y + r.height / 2]; })()`);
    await one.click(rail);
    ok('点杆到一半', Math.abs((await one.js(`${M}.stage.time() / ${M}.stage.world().model.clips[0].long`)) - 0.5) < 0.05, await one.js(`${M}.stage.time()`));
    if (!ios) {
      await one.click([30, 400]);
      await one.key(' ', 'Space');
      ok('空格播', await one.js(`${M}.stage.playing()`));
      await one.key(' ', 'Space');
      ok('空格停', !(await one.js(`${M}.stage.playing()`)));
    }
    const small = +W < 351;
    if (small) await one.click(await one.json(`middle(find('.cc-plus button'))`));
    await one.click(await one.json(small ? `middle(find('.cc-layer [data-id="clip"]'))` : `middle(find('.td-clip'))`));
    ok('十四段原名全列', await one.js(`['Dance','Death','Idle','Jump','No','Punch','Running','Sitting','Standing','ThumbsUp','Walking','WalkJump','Wave','Yes'].every((n) => words().includes(n))`), await one.js('words()'));
    await one.shot('机器人-换一段');
    await one.press('Walking');
    ok('换到走路、从头', await one.js(`${M}.stage.clip() === 10 && ${M}.stage.time() === 0`), await one.js(`${M}.stage.clip()`));
    await one.end();
  },
  /** 停在一刻说一句、去掉时刻、转到背面、点回去、时间条的小点。 */
  async talk() {
    const one = await open('robot');
    await one.js(`(() => { const s = ${M}.stage; s.choose(10); s.seek(0.6); })()`);
    await nap(150);
    const hand = await one.json(`[...visible().keys()]`);
    const label = hand.find((name) => /Hand/.test(name)) ?? hand[0];
    const where = await one.part(label);
    await one.press('说一句', '', 500);
    ok('卡片上有那一刻', /Walking 0\.6 秒/.test(await one.js('words()')) && (await one.js('words()')).includes(label), await one.js('words()'));
    ok('说着的那件描着线', (await one.js(`${M}.remarks.talking()?.part`)) !== undefined);
    await one.shot('机器人-说一句');
    const said = await one.turn();
    await add(one, '这只手抬高一点');
    const [thread] = await one.json('window.trial.threads()');
    const place = ok('存上了', thread) ? JSON.parse(thread.anchor) : {};
    ok('位置是定好的那几样', place.part?.startsWith('parts/') && place.point.length === 3 && place.normal.length === 3 && Math.abs(place.turn.yaw - said.yaw) < 1e-5 && place.clip === 'Walking' && place.time === 0.6, thread?.anchor);
    await one.js(`${M}.remarks.putAway()`); // iPhone 上卡片从底下升起，画面让过
    await nap(300);
    const pin = await one.json(`(() => { const m = ${M}; m.stage.world().pose(m.stage.time()); return m.stage.onScreen(m.stage.world().at(m.parse(window.trial.threads()[0].anchor))); })()`);
    ok('标记就在刚才点的地方', Math.hypot(pin[0] - where[0], pin[1] - where[1]) < 3, JSON.stringify([pin, where]));
    await one.key('Escape');
    await one.js(`${M}.remarks.putAway()`);
    await nap(300);
    ok('朝着人是整颗', (await one.js(`!!find('[data-comment-pin]')`)) && !(await one.js(`!!find('.td-ghost')`)));
    ok('时间条上有小点', await one.js(`!!find('.td-dot')`));
    await one.shot('机器人-有标记');
    await one.js(`${M}.stage.lookFrom(${said.yaw} + Math.PI, 0.1)`);
    await one.still();
    ok('转到背面变空心点', (await one.js(`!!find('.td-ghost')`)) && !(await one.js(`!!find('[data-comment-pin]')`)));
    await one.shot('机器人-在背面');
    await one.js(`(() => { const s = ${M}.stage; s.choose(0); s.seek(0.2); })()`);
    await nap(200);
    await one.shot('机器人-换一刻');
    const away = await one.json(`middle(find('.td-ghost') ?? find('[data-comment-pin]'))`);
    await one.click(away, 600);
    await one.still();
    const back = await one.turn();
    ok('点它：段、时刻一起回去', await one.js(`${M}.stage.clip() === 10 && Math.abs(${M}.stage.time() - 0.6) < 0.02`), await one.json(`[${M}.stage.clip(), ${M}.stage.time()]`));
    ok('角度回去', Math.abs(Math.sin(back.yaw - said.yaw)) < 1e-3 && Math.cos(back.yaw - said.yaw) > 0, JSON.stringify([back, said]));
    ok('卡片开了，能回刚才的视角', (await one.js('words()')).includes('这只手抬高一点') && (await one.js('words()')).includes('回刚才的视角'), await one.js('words()'));
    await one.shot('机器人-转回来');
    if (ios) await one.js(`${M}.remarks.putAway()`); // 手机上那一句先压在卡片底下，收了卡片才点得着
    await nap(200);
    await one.press('回刚才的视角', '', 500);
    await one.still();
    ok('回到刚才的视角', Math.cos((await one.turn()).yaw - said.yaw) < -0.99, JSON.stringify(await one.turn()));
    await one.js(`(${M}.remarks.putAway(), ${M}.stage.choose(10), ${M}.stage.lookFrom(${said.yaw}, ${said.pitch}))`);
    await one.still();
    await one.click(await one.json(`middle(find('.td-dot'))`), 500);
    ok('点小点开那一条', (await one.js('words()')).includes('这只手抬高一点') && (await one.js(`Math.abs(${M}.stage.time() - 0.6) < 0.02`)));
    await one.js(`${M}.remarks.putAway()`);
    await nap(200);
    await one.part(label);
    await one.press('说一句', '', 400);
    await one.type('整段都这样');
    await one.click(await one.json(`middle(find('[data-when]'))`), 400);
    await one.shot('机器人-去掉时刻');
    ok('去掉时刻，字还在', !(await one.js(`!!find('[data-when]')`)) && (await one.js(`find('textarea')?.value`)) === '整段都这样', await one.js(`find('textarea')?.value`));
    await add(one, '');
    ok('存的那条不带时刻', JSON.parse((await one.json('window.trial.threads()'))[1]?.anchor ?? '{}').time === undefined && (await one.json('window.trial.threads()')).length === 2, JSON.stringify(await one.json('window.trial.threads()')));
    await one.end();
  },
  /** 外面换掉文件：画面换新、角度不变、批注还在；说不准的标出来。翻旧版本再回来。 */
  async swap() {
    site.more.set('made-b', renamed('robot'));
    const one = await open('robot');
    await one.js(`${M}.stage.lookFrom(0.9, 0.3)`);
    await one.still();
    await one.part('Torso');
    await one.press('说一句', '', 400);
    await add(one, '肚子');
    await one.js(`${M}.remarks.putAway()`);
    const from = await one.turn();
    await one.js(`window.trial.put('made-b')`);
    await nap(900);
    ok('换成新的了', await one.js(`${M}.now().model.src === window.trial.table().get('model').src && ${M}.stage.world() === ${M}.now()`));
    const now = await one.turn();
    ok('角度不变', now.yaw === from.yaw && now.pitch === from.pitch);
    ok('批注还在画面上', await one.js(`!!find('[data-comment-pin], .td-ghost')`));
    await one.js(`window.trial.put('instancing')`);
    await nap(900);
    ok('整份换掉：标记不画，列表里说得出', !(await one.js(`!!find('[data-comment-pin], .td-ghost')`)));
    await one.press('批注', '', 500);
    ok('全部批注里标着说不准', /说不准是哪件了/.test(await one.js('words()')), await one.js('words()'));
    await one.shot('换文件-说不准');
    await one.end();
  },
  async old() {
    const one = await open('robot');
    const first = await one.js(`${M}.now().model.src`);
    await one.js(`window.trial.put('cube-visibility')`);
    await nap(700);
    await one.click(await one.json(`middle(find('.cc-tl button'))`), 400);
    await one.shot('旧版本-列表');
    ok('列着两版', await one.js(`find('.cc-layer [data-version], .cc-layer button', true).length >= 2`), await one.js('words()'));
    await one.click(await one.json(`middle(find('.cc-layer button', true).findLast((n) => /打开时的版本/.test(n.textContent)))`), 900);
    ok('看着旧的那一版', await one.js(`${M}.versions.viewing() && ${M}.stage.world().model.src === ${JSON.stringify(first)}`));
    ok('底边换成旧版本那条，有比、没有回到', /看现在的/.test(await one.js('words()')) && (await one.js(`!!named('和现在比') && !named('回到这一版')`)), await one.js('words()'));
    await one.press('和现在比', '', 400);
    ok('整份换过的，旧画面上描出来了', await one.js(`${M}.marked().length > 0`), await one.js('words()'));
    await one.shot('旧版本-和现在比');
    await one.shot('旧版本-看着');
    const from = await one.turn();
    await one.drag([W / 2, H / 2 - 60], [W / 2 + 50, H / 2 - 60]);
    ok('旧版本也能转着看', (await one.turn()).yaw !== from.yaw);
    await one.press('看现在的', '', 600);
    ok('回到现在的', await one.js(`!${M}.versions.viewing() && ${M}.stage.world() === ${M}.now() && ${M}.old() === null`));
    await one.end();
  },
  /** 每片看得见的网格恰好归一件；画不准的底边说一句；助手指一件。 */
  async many() {
    const files = JSON.parse(await (await fetch(`${site.url}/files`)).text());
    for (const file of files.filter((name) => !name.startsWith('made') && (!process.env.FILES || process.env.FILES.split(',').includes(name)))) {
      const one = await open(file);
      const [meshes, owned, blank, over] = await one.json(`(() => { const w = ${M}.stage.world(); if (!w) return [0, 1, document.querySelector('.td-blank').textContent, false]; let n = 0; w.root.traverse((o) => { if (o.isMesh) n++; }); return [n, w.leaves.reduce((sum, p) => sum + p.own.length, 0), null, !!w.model.over]; })()`);
      ok(`${file}：每片网格恰好归一件`, meshes > 0 && meshes === owned, JSON.stringify([meshes, owned, blank]));
      // 对着零件表：表里每件都有自己的几片，三角形数对得上；没有落在外面的。
      const off = await one.json(`(() => { const w = ${M}.stage.world(), out = []; if (!w) return ['没画出来']; if (w.model.over) return out; const tri = (list) => list.reduce((sum, m) => sum + (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3, 0), rest = [...window.trial.table()].filter(([id, d]) => id !== 'model' && d.up === null); if (!w.model.count) { const own = w.model.tris - rest.reduce((sum, [, d]) => sum + d.tris, 0); if (tri(w.top.own) !== own) out.push('直接在整个模型上的 ' + tri(w.top.own) + ' 对 ' + own); } for (const [id, data] of window.trial.table()) { if (id === 'model') continue; const p = w.part(id); if (!p?.all.length) { out.push(id + ' 空的'); continue; } const n = p.all.reduce((sum, m) => sum + (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3, 0); if (!data.count && n !== data.tris) out.push(id + ' ' + n + ' 对 ' + data.tris); } return out; })()`);
      ok(`${file}：和零件表一件件对得上`, off.length === 0, off.slice(0, 6).join('；'));
      const lacks = await one.json(`${M}.stage.world()?.leaves.filter((p) => p.lacks.length).length ?? 0`);
      ok(`${file}：画不准的说得出`, over || lacks > 0 === /这里画得不太准/.test(await one.js('words()')), `${lacks} ${await one.js('words()')}`);
      // 四位有效数字舍入以后，标记在说话的那个角度看得见。
      const [tried, hidden, away] = await one.json(`(() => { const m = ${M}, s = m.stage, w = s.world(); if (!w) return [0, 1]; let [n, bad, far] = [0, 0, 0]; for (let x = 0.1; x < 1; x += 0.08) for (let y = 0.1; y < 1; y += 0.08) { const at = [innerWidth * x, innerHeight * y], h = s.hitAt(at); if (!h) continue; n++; const spot = w.spot(w.partOf(h.object), h); if (s.sight(spot, 'k' + n) !== 'front') bad++; const p = s.onScreen(w.at(spot)); far = Math.max(far, Math.hypot(p[0] - at[0], p[1] - at[1])); } return [n, bad, far]; })()`);
      ok(`${file}：点一下写下来再画，还在原处、看得见（${tried} 点）`, tried > 5 && hidden === 0 && away < 2, `看不见 ${hidden}，最远 ${away}`);
      await one.shot(`样本-${file}`);
      await one.end();
    }
  },
  async point() {
    const one = await open('tokyo');
    const [front, back] = await one.json(`(() => { const s = ${M}.stage, w = s.world(), on = visible(), all = w.leaves.map((p) => ({ p, at: on.get(p.path) })); const f = all.find((o) => o.at); const h = s.hitAt(f.at); const spot = (o) => ({ part: o.p.id, point: o.p.obj.worldToLocal(w.points(o.p)[0].clone()).toArray(), normal: [0, 0, 1] }); const hid = all.find((o) => !o.at && s.sight(spot(o), o.p.id) !== 'front'); /* 撒点没撒中的不一定看不见：手机上模型小，小零件会漏 */ return [w.spot(f.p, h), spot(hid)]; })()`);
    await one.js(`window.trial.point([${JSON.stringify(front)}], '这一件')`);
    await nap(400);
    ok('描着紫线、贴着那句话', (await one.js(`${M}.focus().lit().length`)) > 0 && /这一件/.test(await one.js('words()')));
    await one.shot('助手指着');
    await one.js(`window.trial.point([${JSON.stringify(back)}], '背面那件')`);
    await nap(400);
    ok('在背面：一颗空心点', await one.js(`!!find('.td-ghost[data-pointed]')`));
    await one.shot('助手指着-背面');
    ok('焦点说得出从哪看', (await one.json('window.trial.look()')).seeing.turn.dist > 0);
    await one.end();
  },
  /** 件太多：只能指整个模型；在上限里的照样点得动。 */
  async crowd() {
    site.more.set('made-over', crowded(2100));
    site.more.set('made-full', crowded(1900));
    const over = await open('made-over');
    ok('底边说一句', /零件太多，这里只能指着整个模型说/.test(await over.js('words()')), await over.js('words()'));
    const at = await over.json(`[...visible()][0]`);
    await over.click(at[1]);
    ok('点哪都是整个模型', (await over.picked()) === 'model' && !(await over.js(`!!named('大一圈')`)), await over.picked());
    await over.shot('件太多');
    await over.end();
    const full = await open('made-full');
    const cost = await full.json(`(() => { const s = ${M}.stage; const t = performance.now(); for (let k = 0; k < 5; k++) s.hitAt([innerWidth / 2 + k, innerHeight / 2]); const a = (performance.now() - t) / 5; s.pose; const u = performance.now(); for (let k = 0; k < 5; k++) s.frame(s.world().top); return [a, (performance.now() - u) / 5, s.world().leaves.length]; })()`);
    ok('一千九百件都认得', cost[2] === 1900, JSON.stringify(cost));
    console.log(`  1900 件：点一下 ${cost[0].toFixed(1)} 毫秒，量整个占多大 ${cost[1].toFixed(1)} 毫秒`);
    await full.end();
  },
  /** 坏文件、取不到：说一句，不白屏。 */
  async bad() {
    const robot = Buffer.from(await (await fetch(`${site.url}/files/robot.glb`)).arrayBuffer());
    site.more.set('made-cut', robot.subarray(0, robot.length >> 1));
    const one = await open('robot');
    await one.js(`(() => { const m = ${M}; window.__fetch = window.fetch; window.fetch = (u, o) => String(u).includes('cube') && o?.signal ? Promise.resolve(new Response(null, { status: 404 })) : window.__fetch(u, o); window.trial.put('cube-visibility'); })()`);
    await nap(800);
    ok('取不到：说一句', /那一版的模型没留着/.test(await one.js(`find('.td-blank')?.textContent ?? ''`)), await one.js('words()'));
    await one.js(`(window.fetch = window.__fetch, window.trial.put('instancing'))`);
    await nap(800);
    ok('接着换成好的，画面回来', await one.js(`!find('.td-blank') && !!${M}.stage.world()`));
    await one.end();
    const other = await open('made-cut', '', { wait: false });
    ok('半截文件：宿主说得出', /./.test((await other.json('window.trial.errors')).join()));
    await other.page.close();
  },
  /** 藏起来：不画，显卡里的放掉；露回来画得和原来一样。 */
  async away() {
    for (const file of ['robot', 'tokyo']) {
      const one = await open(file);
      await one.js(`${M}.stage.seek(0.7)`);
      await one.key(' ', 'Space');
      await nap(250);
      const stay = `${M}.stage.play(false), ${M}.stage.seek(0.7)`;
      await one.js(`(${stay})`);
      await nap(300);
      const before = await one.page.screenshot();
      const memory = () => one.json(`(({ geometries, textures }) => [geometries, textures])(${M}.stage.paint.gl.info.memory)`);
      const had = await memory();
      await one.js(`(${M}.stage.play(true), document.documentElement.setAttribute('data-ca-away', ''), window.dispatchEvent(new Event('openartifacts:away')), 1)`);
      await nap(300);
      const hid = await memory();
      const frame = await one.js(`${M}.stage.paint.gl.info.render.frame`);
      await one.js(`window.trial.said('', '藏着的时候来了一条')`);
      await nap(400);
      ok(`${file}：藏着不再出帧`, frame === (await one.js(`${M}.stage.paint.gl.info.render.frame`)));
      ok(`${file}：藏着时显卡里的放掉了`, had[0] > 1 && hid[0] === 0 && hid[1] <= 1, JSON.stringify([had, hid]));
      await one.js(`(document.documentElement.removeAttribute('data-ca-away'), window.dispatchEvent(new Event('openartifacts:away')), ${stay}, window.trial.threads().forEach((t) => 0), 1)`);
      await nap(700);
      const after = await one.page.screenshot();
      if (out) for (const [name, bytes] of [['藏之前', before], ['露回来', after]]) writeFileSync(`${out}/${platform}-${W}-${file}-${name}.png`, bytes);
      ok(`${file}：露回来又传回去了`, (await memory()).join() === had.join(), JSON.stringify([had, await memory()]));
      await one.end();
    }
  },
  /** 画面被收走：重画一次；再收就说一句。 */
  async lost() {
    const one = await open('robot');
    const lose = `(() => { const c = document.querySelector('.td-canvas'); (c.getContext('webgl2')).getExtension('WEBGL_lose_context').loseContext(); return true; })()`;
    await one.js(`window.before = document.querySelector('.td-canvas')`);
    await one.js(lose);
    await nap(600);
    ok('重开了一张', await one.js(`document.querySelectorAll('.td-canvas').length === 1 && document.querySelector('.td-canvas') !== window.before && !find('.td-blank')`));
    ok('照样点得到', await one.json(`partAt('Torso')`));
    await one.shot('重画以后');
    await one.js(lose);
    await nap(400);
    ok('再收走：说一句', /画面被系统收走了/.test(await one.js(`find('.td-blank')?.textContent ?? ''`)));
    await one.page.close();
  },
  /** 开关十次：显存、监听、节点都收干净。 */
  async stop() {
    for (const file of (process.env.FILES ?? 'robot,tokyo,chess').split(',')) await parts.stopped(file);
  },
  async stopped(file) {
    const one = await open(file);
    await one.js(`(() => { window.threads = [0, 0]; const Real = Worker; window.Worker = class extends Real { constructor(...a) { super(...a); window.threads[0]++; } terminate() { window.threads[1]++; super.terminate(); } }; window.shut = 0; const close = ImageBitmap.prototype.close; ImageBitmap.prototype.close = function () { window.shut++; close.call(this); }; })()`);
    await one.js(`(() => { window.live = 0; for (const [target, name] of [[EventTarget.prototype, 'a']]) { const add = target.addEventListener, off = target.removeEventListener; const map = new WeakMap(); target.addEventListener = function (t, f, o) { if (f && (this === window || this === document || this instanceof MediaQueryList)) { const k = map.get(f) ?? map.set(f, new Set()).get(f); const id = t + (this === window ? 'w' : this === document ? 'd' : 'm') + !!(o === true || o?.capture); if (!k.has(id)) { k.add(id); window.live++; (window.names ??= []).push(id); } } return add.call(this, t, f, o); }; target.removeEventListener = function (t, f, o) { const k = f && map.get(f), id = t + (this === window ? 'w' : this === document ? 'd' : 'm') + !!(o === true || o?.capture); if (k?.delete(id)) { window.live--; window.names.splice(window.names.indexOf(id), 1); } return off.call(this, t, f, o); }; } })()`);
    const counts = [];
    await one.js('window.trial.stop()');
    await nap(200);
    for (let n = 0; n < (file === 'robot' ? 10 : 4); n += 1) {
      await one.js(`(async () => { window.trial.stop = window.codaModel.mount(document.getElementById('root'), 'again'); for (let k = 0; k < 400 && !${M}?.now(); k++) await new Promise((r) => setTimeout(r, 20)); })()`);
      await nap(150);
      const info = await one.json(`(() => { window.gl = ${M}.stage.paint.gl; const clear = window.gl.dispose; const shared = (() => { let t = null; ${M}.stage.world().root.traverse((o) => { if (o.isMesh) t ??= window.gl.properties.get([o.material].flat()[0]).uniforms?.dfgLUT?.value ?? null; }); return t; })(); window.held = () => shared?._listeners?.dispose?.length ?? 0; window.heldOpen = window.held(); window.gl.dispose = function () { window.left = { ...window.gl.info.memory }; clear.call(this); }; return { ...window.gl.info.memory }; })()`);
      await one.js('window.trial.stop()');
      await nap(60);
      counts.push([info.geometries, info.textures, await one.js('window.left.geometries'), await one.js('window.left.textures'), await one.js('window.live'), await one.js(`document.querySelectorAll('canvas').length`), await one.js(`document.getElementById('root').childNodes.length`)]);
    }
    const last = counts.at(-1);
    // 在渲染器自己清之前数的：只剩描线那张遮罩已经收掉，不许有模型的。
    ok(`${file}：开着时有东西，关掉以后显卡里的几何、贴图都收了`, last[0] > 1 && last[2] === 0 && last[3] <= (file === 'chess' ? 2 : 1), JSON.stringify(counts)); // 剩的是 three 自己的（查表那张，玻璃再加透光那张），随渲染器一起收
    ok(`${file}：没有渲染器挂在共用的贴图上`, (await one.js('window.heldOpen')) === 1 && (await one.js('window.held()')) === 0, await one.json('[window.heldOpen, window.held()]'));
    const [began, ended] = await one.json('window.threads');
    ok(`${file}：起了几个解码的线程就收几个`, began === ended && (file === 'robot' || began > 0), JSON.stringify([began, ended]));
    console.log(`  ${file}：开着 ${last[0]} 份几何、${last[1]} 张贴图，线程 ${began} 起 ${ended} 收，位图关了 ${await one.js('window.shut')} 张`);
    ok('监听不越积越多', last[4] === counts[1][4], JSON.stringify([counts.map((c) => c[4]), await one.json('window.names')]));
    ok('页面上不留东西', last[5] === 0 && last[6] === 0, JSON.stringify(last));
    ok('不碰就不画', await (async () => {
      await one.js(`(async () => { window.trial.stop = window.codaModel.mount(document.getElementById('root'), 'again'); for (let k = 0; k < 100 && !${M}?.now(); k++) await new Promise((r) => setTimeout(r, 20)); })()`);
      await nap(600);
      // 零件清单自己停着时，行头的小图一帧画一张：等画完、帧数稳住了再量。真停不下来的到时限照样红。
      const frame = () => one.js(`${M}.stage.paint.gl.info.render.frame`);
      let n = await frame();
      for (let k = 0; k < 40; k += 1) {
        await nap(500);
        const next = await frame();
        if (next === n) break;
        n = next;
      }
      await nap(500);
      return n === await frame();
    })());
    await one.end();
  },
};
/** 同一份机器人，场景换个名字：字节不一样，件一件不差。 */
function renamed() {
  const bytes = Buffer.from(robotBytes);
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + length));
  json.scenes[0].name = '换过的';
  return packed(json, bytes.subarray(20 + length));
}
/** 描述那段换掉，数据块原样。 */
function packed(json, rest) {
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + rest.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.write('JSON', 16);
  return Buffer.concat([head, text, rest]);
}
/** 一个方块摆成许多件。 */
function crowded(count) {
  const bytes = Buffer.from(cubeBytes);
  const length = bytes.readUInt32LE(12);
  const { extensionsUsed, extensionsRequired, ...json } = JSON.parse(bytes.toString('utf8', 20, 20 + length));
  const side = Math.ceil(Math.cbrt(count));
  json.nodes = Array.from({ length: count }, (_, n) => ({ name: `块${n}`, mesh: 0, translation: [n % side, Math.floor(n / side) % side, Math.floor(n / side / side)].map((v) => v * 4) }));
  json.scenes = [{ nodes: json.nodes.map((_, n) => n) }];
  delete json.animations;
  return packed(json, bytes.subarray(20 + length));
}
const cubeBytes = Buffer.from(await (await fetch(`${site.url}/files/cube-visibility.glb`)).arrayBuffer());
const robotBytes = Buffer.from(await (await fetch(`${site.url}/files/robot.glb`)).arrayBuffer());
for (const name of which.split(',')) {
  const began = Date.now();
  try {
    await parts[name]();
  } catch (error) {
    ok(`${name} 走完`, false, error.stack);
  }
  console.log(`[${name} ${platform} ${W}] ${((Date.now() - began) / 1000).toFixed(1)} 秒`);
}
console.log(`${seen - wrong}/${seen}`);
await browser.close();
await site.stop();
process.exitCode = wrong ? 1 : 0;
