// 文档采纳占位整套接到底的随机核对（view-tune-waiting.test.mjs 里跑一组；多跑：node test/support/tune-page-rounds.mjs
// <起始种子> <秒数>）。真的缓冲层、服务、视图的能力和编辑器里的控制器（support/tune-page.mjs）。
// 混着做：打字、撤销、重做、别人改、平常采纳、提交途中打字、回答丢了（写成了、没送到、堵在路上）、回执先到字后到、查回执扣着
// 不放、堵着的提交迟到写成。对照是和实现无关的模型（places-model.mjs）：每个动作之后正文一字不差，撤销、重做能不能按和模型
// 一样，按钮听说的和实际的一样。
import { waitFor } from './mock-coda.mjs';
import { placesModel } from './places-model.mjs';
import { rng, roundsCli, runRounds } from './rounds.mjs';
import { tunePage } from './tune-page.mjs';

const WORDS = ['字', '一句中文', '带个表情 🙂', '家人 👨‍👩‍👧', 'plain words', `很长的一行${'，长到手机上要折好几行才放得下'.repeat(8)}`, '（括号）'];
const PEOPLE = 2;
const ADOPTIONS = 4;
const computeOf = (k) => `(inputs, artifact, kit) => (inputs.brief > 0.5 ? kit.replace('采${k}：原${k}。', '采${k}：改${k}。') : [])`;
const CONTROLS = [{ id: 'brief', kind: 'slider', label: '改不改', min: 0, max: 1, step: 1, value: 0 }];

export async function round(t, seed) {
  const { random, chance, pick } = rng(seed);
  const [log, problems, tags] = [[], [], new Set()];
  let serial = 0;
  const words = () => `${pick(WORDS)}${(serial += 1)}`;
  const eol = chance(25) ? '\r\n' : '\n';
  /** 一段一行：人打字的、别人改的、每次采纳各一段。 */
  const values = [...Array.from({ length: PEOPLE }, (_, i) => `人${i}：${words()}`), `别：${words()}`, ...Array.from({ length: ADOPTIONS }, (_, k) => `采${k}：原${k}。`)];
  const write = (list) => ['# 周报', ...list].join(eol + eol) + eol;
  const view = () => write(values).replace(/\r\n/g, '\n');

  const env = await tunePage(t, { content: write(values), compute: computeOf(0), anchor: '# 周报', real: true, controls: CONTROLS });
  const proposals = [env.proposal];
  for (let k = 1; k < ADOPTIONS; k += 1) proposals.push((await env.env.call('propose', { file: 'a.md', at: '# 周报', title: `第 ${k} 份`, controls: CONTROLS, compute: computeOf(k) })).proposal);
  const page = await env.open();
  const model = placesModel(values);
  const snapshot = async () => (await env.env.buffer.snapshot(env.id)).version;

  /**
   * 没了结的那一次（同时最多一个）：{ kind: 'written' | 'never' | 'late', step, basis, outage, one（模型里占的，没有是查过说没写进去
   * 了）, answer（放行查回执） }。
   */
  let open = null;
  const settled = async (what) => {
    try {
      await waitFor(async () => (await env.stored()) === write(values) && page.value() === view() && page.binding.caughtUp() && page.binding.version() === (await snapshot()), what, 3000);
    } catch {
      problems.push(`${what}：正文是 ${JSON.stringify(page.value())}，文件里是 ${JSON.stringify(await env.stored())}，应该是 ${JSON.stringify(view())}`);
    }
  };
  const same = (what) => {
    const can = model.can();
    const is = page.can();
    const told = page.told();
    if (is.undo !== can.undo || is.redo !== can.redo) problems.push(`${what}：能撤销、重做的是 ${JSON.stringify(is)}，应该是 ${JSON.stringify(can)}`);
    if (told.undo !== is.undo || told.redo !== is.redo) problems.push(`${what}：按钮听说的是 ${JSON.stringify(told)}，实际是 ${JSON.stringify(is)}`);
  };
  /** 版本越过了没了结那次的依据：占着的位置停得住撤销了；说过没写进去的，最上面再占一步。 */
  const passed = async () => {
    if (!open || (await snapshot()) <= open.basis) return;
    if (open.one) return void (open.one.visible || model.show(open.one, false));
    if (open.again) return;
    open.again = true;
    open.one = model.again(open.step);
    tags.add('越过依据再占一步');
    await waitFor(() => page.kept() > open.kept, '又占了一步', 3000).catch(() => problems.push('越过依据没有再占一步'));
  };
  const check = async (what) => {
    await settled(what);
    await passed();
    await settled(what);
    same(what);
  };

  const person = () => {
    const slot = random(PEOPLE);
    const next = `人${slot}：${words()}`;
    log.push(`打字 ${slot}`);
    const whole = (list) => ['# 周报', ...list].join('\n\n') + '\n';
    const to = [...values];
    to[slot] = next;
    model.typed(slot, next);
    page.type(whole(to));
  };
  const others = async () => {
    log.push('别人改');
    values[PEOPLE] = `别：${words()}`;
    await env.person(write(values));
  };
  const undo = () => {
    log.push('撤销');
    if (model.waitingOnTop()) tags.add('撤销停在占位上');
    page.undo();
    model.undo();
  };
  const redo = () => {
    log.push('重做');
    if (model.pending().some((one) => one.owed > 0)) tags.add('重做取消等待');
    page.redo();
    model.redo();
  };

  let adoptions = 0;
  const adopt = async () => {
    if (adoptions >= ADOPTIONS) return;
    const k = adoptions;
    adoptions += 1;
    const slot = PEOPLE + 1 + k;
    const step = { slot, from: values[slot], to: `采${k}：改${k}。` };
    const route = open ? pick(['normal', 'typing']) : pick(['normal', 'typing', 'written', 'written', 'never', 'never', 'late', 'late', 'slow']);
    const typing = route === 'typing' || (!['normal', 'slow'].includes(route) && chance(30));
    log.push(`采纳 ${k}（${route}${typing && route !== 'typing' ? '、途中打字' : ''}）`);
    tags.add(open ? '还有一次没了结时采纳' : `采纳 ${route}`);
    await page.use(proposals[k]);
    const drawn = page.draws();
    page.panel.set({ brief: 1 });
    await waitFor(() => page.draws() > drawn && page.panel.state().ready, '效果画出来');
    const basis = await snapshot();
    const commits = () => env.net.calls.filter((path) => path.endsWith('/commit')).length;
    const before = commits();
    const outage = ['written', 'never', 'late'].includes(route) ? env.net.outage(route) : null;
    const answer = outage ? env.net.holdBefore('/operations/') : null;
    const send = typing ? env.net.holdBefore('/commit') : null;
    if (route === 'slow') page.slow = true;
    const kept = page.kept();
    const adopting = page.panel.adopt();
    await waitFor(() => commits() > before, '交了').catch(() => problems.push(`没交：${JSON.stringify(page.panel.state())}`));
    model.hold();
    if (typing) {
      same('按着时');
      person();
      send();
    }
    if (route === 'slow') {
      // 回执到了、字没到：占住位置，撤销在上面等。这中间只按撤销、重做（打字会把字带过来）。
      await waitFor(() => page.kept() > kept, '占住了', 3000).catch(() => problems.push('回执先到没有占位'));
      const one = model.lost(step);
      model.show(one, false);
      same('回执先到');
      for (let left = random(3); left > 0 && problems.length === 0; left -= 1) {
        if (chance(70)) undo();
        else redo();
        await waitFor(() => page.value() === view(), '撤销、重做', 3000).catch(() => problems.push(`字没到时撤销、重做：正文是 ${JSON.stringify(page.value())}，应该是 ${JSON.stringify(view())}`));
        same('字没到时');
      }
      const ended = page.ended();
      model.show(one, true);
      page.hear();
      await adopting;
      await waitFor(() => page.ended() > ended, '字到了放进去', 3000).catch(() => problems.push('字到了没放进去'));
      model.written(one);
      return;
    }
    await adopting;
    if (!outage) {
      if (page.panel.state().problem || page.panel.state().news) problems.push(`没采纳成：${page.panel.state().problem ?? page.panel.state().news}`);
      // 按着时越过了没了结那次：它的新位置等放开了再占。
      if (open && !open.one && !open.again) {
        open.again = true;
        open.one = model.again(open.step);
        tags.add('按着时越过依据');
      }
      model.landed(step);
      return;
    }
    outage.over();
    const one = model.lost(step);
    open = { kind: route, step, basis, outage, answer, one, kept: page.kept() };
    if (route === 'written') model.show(one, true);
  };

  /** 放行查回执。 */
  const resolve = async () => {
    if (!open?.one) return;
    const { kind, one, step } = open;
    const wrote = kind === 'written' || one.seen;
    const past = (await snapshot()) > open.basis;
    log.push(`查回执（${wrote ? '写成了' : '没写成'}）`);
    if (one.owed > 0) tags.add(wrote ? '欠着撤销时写成了' : '欠着撤销时没写成');
    const ended = page.ended();
    open.answer();
    await waitFor(() => page.ended() > ended, '查清了', 5000).catch(() => problems.push('查不清'));
    if (wrote) model.written(one);
    else model.dropped(one);
    if (wrote || past) open = null;
    else {
      // 当时没越过：以后越过了再占一步、再问，问的时候照样扣着。
      tags.add('说没写进去、当时没越过');
      open = { ...open, step, one: null, again: false, kept: page.kept(), answer: env.net.holdBefore('/operations/') };
    }
  };
  /** 堵在路上的提交到了：只有版本还停在依据上才写得进去。 */
  const deliver = async () => {
    if (open?.kind !== 'late' || open.delivered || (await snapshot()) !== open.basis) return;
    log.push('堵着的提交到了');
    tags.add(open.one ? '迟到写成（还占着）' : '迟到写成（说过没写进去）');
    open.delivered = true;
    await open.outage.deliver();
    values[open.step.slot] = open.step.to;
    await settled('迟到写成');
    if (!open.one) {
      open.again = true;
      open.one = model.again(open.step);
      await waitFor(() => page.kept() > open.kept, '又占了一步', 3000).catch(() => problems.push('越过依据没有再占一步'));
    }
    model.show(open.one, true);
  };

  await check('打开');
  for (let left = 6 + random(18); left > 0 && problems.length === 0; left -= 1) {
    const what = pick(['type', 'type', 'undo', 'undo', 'undo', 'redo', 'redo', 'others', 'adopt', 'adopt', 'adopt', 'resolve', 'resolve', 'deliver']);
    if (what === 'type') person();
    if (what === 'undo') undo();
    if (what === 'redo') redo();
    if (what === 'others') await others();
    if (what === 'adopt') await adopt();
    if (what === 'resolve') await resolve();
    if (what === 'deliver') await deliver();
    await check(what);
    // 堵着的提交要版本还停在依据上才写得进去，不趁早放就几乎走不到。
    if ((what === 'adopt' || what === 'resolve') && problems.length === 0 && chance(60)) {
      await deliver();
      await check('迟到写成');
    }
  }
  if (problems.length === 0 && open?.one) {
    await resolve();
    await check('收尾查清');
  }
  for (let n = 0; n < 40 && problems.length === 0 && page.can().undo; n += 1) {
    undo();
    await check('撤到底');
  }
  for (let n = 0; n < 40 && problems.length === 0 && page.can().redo; n += 1) {
    redo();
    await check('重做到底');
  }
  return { problems, log, tags };
}

export const rounds = (seed, more) => runRounds(round, seed, more);

await roundsCli(import.meta.url, round);
