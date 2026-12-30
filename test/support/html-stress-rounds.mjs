// 一份网页，许多人同时动它：两个窗口里的人在面板上拨、采纳、退回前一版、再恢复回来，助手整份重写、改几段、恢复旧版本，
// 别的程序直接改文件、换掉文件、删了又写回；请求和回答任意扣住、丢掉、晚到，事件流断了重连；同时留批注、写了一半搁着、发给助手。
// 走真的缓冲层、服务、视图能力和面板控制器（support/tune-web.mjs），只有隔离框和网络是替身。
//
// 一轮分几段，每段里几件事同时做、请求随意扣放，段末全放开、等停稳，拿自己记的账核对（账不用被测代码算的东西）：
// 1. 版本记录里每往前一版，都恰好是某一件事做的、一字不差；一件事最多对上一版。说「写进去了」的一定对上一版，说「没写进去」的一版都没有，
//    说不清的两样都行。谁的字悄悄没了、一次写了两遍、没动过的地方变了一个字节，都会让某一版对不上任何一件事。
// 2. 两个窗口、文件都和最后那一版一字不差。恢复到某一版就是账上那一版的样子。
// 3. 说没写进去的，面板得说出一句话。
// 4. 批注（存下的、写了一半的）指着的还是原来那一样，或者明说没了；一句话只记一条；发给助手的信里说的是那一样。
// 长得像的邻居不在这里：那是已知要修的，另在 html-stress.test.mjs 里单独一份。
// 多跑：node test/support/html-stress-rounds.mjs <起始种子> <秒数> [等待缩短几倍]
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { pageTools } from '../../plugin/view/host/capabilities/page-comments.mjs';
import { TEXT_KIND } from '../../plugin/lib/protocols.mjs';
import { NOTED, SLOTS, START, differs, parse, render, tagsOf } from './html-stress-page.mjs';
import { itemsIn, learned } from './items.mjs';
import { sleep, waitFor } from './mock-coda.mjs';
import { hurry, rng, roundsCli, runRounds } from './rounds.mjs';
import { FILE, webPage } from './tune-web.mjs';
import { wireGate } from './wire-gate.mjs';

// 「看着旧版本恢复这一样」的写入只在有它的版本里测。
const { connectPageWrite } = await import('../../plugin/view/host/capabilities/page-write.mjs').catch(() => ({}));

const WIDE = { min: 1, max: 1_000_000, step: 1 };
const PANELS = [
  {
    at: '春季读书会',
    controls: [{ id: 'pad', kind: 'slider', label: '留白', ...WIDE, value: START.pad }, { id: 'gap', kind: 'slider', label: '间隔', ...WIDE, value: START.gap }],
    compute: `function (inputs, artifact, kit) { return kit.merge(kit.set('.one', 'padding', inputs.pad + 'px'), kit.set('.one', 'gap', inputs.gap + 'px')); }`,
    start: `function (artifact, kit) { return { pad: kit.number('.one', 'padding'), gap: kit.number('.one', 'gap') }; }`,
  },
  {
    at: '自带水杯和笔记本',
    controls: [{ id: 'top', kind: 'slider', label: '上边', ...WIDE, value: START.top }],
    compute: `function (inputs, artifact, kit) { return kit.set('.two', 'margin-top', inputs.top + 'px'); }`,
    start: `function (artifact, kit) { return { top: kit.number('.two', 'margin-top') }; }`,
  },
];
const GIVES = /^(write|commit|restore|create|reply|send)$/;
const PHASES = 6;

export async function round(t, seed, heard = () => {}) {
  const { random, chance, pick } = rng(seed);
  const [log, problems, tags] = [[], [], new Set()];
  let serial = 100;
  const fresh = () => (serial += 1);
  const say = (words) => (log.push(words), heard(words));
  const wrong = (words) => problems.push(words);

  const env = await webPage(t, { content: render(START), panels: PANELS, options: { writeDelayMs: 100_000_000, idleMs: 100_000_000 } });
  const { buffer, mock, comments: module } = env.env;
  const at = join(env.env.workspace, FILE);
  const wire = wireGate({ gives: GIVES });
  t.after(() => (wire.open(), wire.restore()));
  const told = mock.told;

  /* ---- 账 ---- */
  const book = new Map([[(await buffer.snapshot(env.id)).version, { ...START }]]); // 版本 → 那一版各格是什么
  let head = [...book.keys()][0];
  const now = () => book.get(head);
  let deeds = []; // 这一段里的事：{ what, outcomes(前一版, 它的版本号) → [可能写成的样子], claim: 'yes' | 'no' | 'unsure' }
  const deed = (what, outcomes) => {
    const one = { what, outcomes, claim: null };
    deeds.push(one);
    return one;
  };
  const setting = (sets) => (before) => [{ ...before, ...sets }];
  const jobs = [];
  const run = (what, job) => jobs.push(job().catch((error) => wrong(`${what}出错：${error.stack}`)));

  /* ---- 两个窗口 ---- */
  const windows = [];
  async function openWindow(session, kept) {
    let writer = null;
    const page = await env.open({
      session, kept, beside: true, talk: true,
      also: (_, signal) => (connectPageWrite ? [(writer = connectPageWrite({ id: env.id, session, path: 'text/body', signal, timing: { tryMs: 10_000, againMs: 1500, giveUpMs: 3000 } }))] : []),
    });
    const one = { session, page, writer, drafts: [], moved: [{}, {}], text: page.file(), heard: [], adopting: false };
    // 写了一半的话跟着网页走，和 html-editor 的 remarks.ts 一样。
    page.onFile(({ text }) => {
      for (const draft of one.drafts) draft.anchor = pageTools.follow(draft.anchor, one.text, text);
      one.text = text;
    });
    page.shelf.subscribe(() => one.panel && one.heard.push(one.panel.state()));
    return one;
  }
  for (const session of ['s1', 's2']) windows.push(await openWindow(session));
  wire.start();

  /* ---- 事 ---- */
  /** 从一份文字里挑几格换成新的数；整块的那格可以拿掉、放回来。`plain`：助手写的行，模块照原来那几行的换行改，新的一块照文件里多数用的（LF）。 */
  const change = (slots, plain = false) => {
    const sets = {};
    for (let n = 1 + random(2); n > 0; n -= 1) {
      const slot = pick(SLOTS);
      sets[slot] = slot === 'box' && slots.box !== null && chance(50) ? null : fresh();
      if (slot === 'box' && plain && sets.box !== null && sets.box % 2 !== (slots.box ?? 1) % 2) sets.box = fresh();
    }
    return sets;
  };
  const threads = []; // 交过的批注：{ words, name, claim, sends（点过几次发给助手）, sent（有一次说送到了） }

  /** 接下来那个写多半平安，有时没送到、被挡下，有时写成了而回答丢了。 */
  const luck = () => {
    const how = pick(['', '', '', '丢回答', '丢回答', '晚到', '断', pick(['平台忙', '模块忙'])]);
    if (how === '') return;
    say(`它的下场：${how}`);
    tags.add(how);
    if (how === '丢回答') wire.loseNextReceipt();
    else wire.refuse(how);
  };
  /** 恢复到第 `to` 版，手里看到的是第 `current` 版；回答成没成。 */
  async function back(one, how, to, current) {
    const mine = deed(`${one.session} ${how}，恢复到第 ${to} 版`, (_, from) => (from === current && book.has(to) ? [book.get(to)] : []));
    say(mine.what);
    luck();
    try {
      await one.page.history.restore(to, undefined, current);
      mine.claim = 'yes';
      tags.add(how);
    } catch (error) {
      mine.claim = error.code === 'unavailable' ? 'unsure' : 'no';
      tags.add(`${how}没成：${error.code}`);
    }
    return mine.claim === 'yes';
  }
  const deck = {
    /** 拨一块面板，算好了就采纳；有时一点下去马上又拨。 */
    async adopt(one) {
      if (one.adopting) return;
      one.adopting = true;
      const n = random(2);
      const panel = one.page.panel(n);
      one.panel = panel;
      const sets = Object.fromEntries(PANELS[n].controls.filter((_, k) => k === 0 || chance(50)).map(({ id }) => [id, fresh()]));
      for (const [id, value] of Object.entries(sets)) panel.set(id, value);
      const earlier = one.moved[n];
      one.moved[n] = { ...earlier, ...sets };
      await waitFor(() => panel.state().ready || one.closed, '算好', 3000).catch(() => {});
      const { ready, inputs } = panel.state();
      if (!ready || !Object.entries(sets).every(([id, value]) => inputs[id] === value)) return void tags.add('没等到能采纳');
      // 早先拨过、还没采纳的那几样也可能一起写进去。
      const older = Object.fromEntries(Object.entries(earlier).filter(([id, value]) => inputs[id] === value));
      let later = {}; // 点了采纳、画面还没跟上时又拨的：写进去的可能是后来这一档
      const wanted = () => [sets, { ...sets, ...later }];
      const mine = deed(`${one.session} 采纳 ${JSON.stringify(sets)}`, (before) => wanted().flatMap((one) => [{ ...before, ...one }, { ...before, ...older, ...one }]));
      say(mine.what);
      one.heard = [];
      const known = panel.state().unsure;
      const last = panel.state().last?.version ?? 0;
      luck();
      panel.adopt();
      if (chance(15)) {
        const [id] = Object.keys(sets);
        later = { [id]: fresh() };
        panel.set(id, later[id]);
        Object.assign(one.moved[n], later);
        say(`${one.session} 点了采纳又拨到 ${JSON.stringify(later)}`);
      }
      mine.quiet = async () => one.closed || waitFor(() => one.heard.some(({ busy }) => busy) && panel.state().unsure === 0 && !panel.state().busy, `${mine.what}有个结果`, 8000);
      const landing = () => wanted().find((want) => [...one.heard, panel.state()].some(({ last }) => last && Object.entries(want).every(([id, value]) => last.inputs[id] === value)));
      mine.landed = () => one.closed || landing();
      mine.in = (slots) => wanted().some((one) => Object.entries(one).every(([id, value]) => slots[id] === value));
      mine.settle = () => {
        if (one.closed) return void (mine.claim = 'unsure');
        const heard = [...one.heard, panel.state()];
        const landed = landing();
        if (landed && Object.keys(later).length > 0) tags.add(landed === sets ? '采纳途中又拨，写的是点的那一档' : '等修：采纳途中又拨，写的是后来那一档');
        if (heard.some(({ unsure }) => unsure > known)) tags.add(landed ? '说不清，后来说写进去了' : '说不清，后来说没写进去');
        mine.claim = landed ? 'yes' : 'no';
        if (landed) one.moved[n] = Object.fromEntries(Object.entries(one.moved[n]).filter(([id, value]) => landed[id] !== value && earlier[id] !== value));
        // 说过不确定的，查清没写进去得明说。等修（html-stress.test.mjs 里单独一条）：别的窗口这时采纳了同一块，就不说。
        else if (heard.some(({ unsure }) => unsure > known)) {
          if (heard.some(({ news }) => news?.includes('没写进去'))) return;
          if (heard.at(-1).last?.version > last) tags.add('等修：不确定的那次没了下文');
          else wrong(`${mine.what}：说过不确定，查清没写进去却没说：${JSON.stringify(heard.at(-1))}`);
        }
        else if (!heard.some(({ news, problem }) => news || problem)) wrong(`${mine.what}：没写进去，面板一句话没说：${JSON.stringify(heard.at(-1))}`);
      };
    },
    /** 退回前一版（网页的撤销就是这个），多半接着又恢复回来（重做）。 */
    async restore(one) {
      const listed = () => one.page.history.list({ scope: 'all' }).then((list) => list.current, () => 0); // 半路关了窗口就没有
      const current = await listed();
      const to = chance(70) ? current - 1 : pick([...book.keys()]);
      if (!(to >= 1) || !(await back(one, '撤销', to, current)) || chance(30)) return;
      if (chance(50)) await sleep(random(30));
      const next = await listed();
      if (next) await back(one, '重做', current, next);
    },
    /** 看着旧版本，把其中一样放回来：只写那一格。 */
    async bringBack(one) {
      if (!one.writer) return;
      const sets = { [pick(SLOTS)]: fresh() };
      const mine = deed(`${one.session} 放回一样 ${JSON.stringify(sets)}`, setting(sets));
      say(mine.what);
      try {
        luck();
        const wrote = await one.writer.rewrite((text) => render({ ...parse(text), ...sets }));
        mine.claim = wrote ? 'yes' : 'no';
        tags.add('放回一样');
      } catch (error) {
        mine.claim = error.code === 'unavailable' ? 'unsure' : 'no';
        tags.add(`放回没成：${error.code}`);
      }
    },
    /** 助手读一遍，过一会儿整份重写或改几段；有时带着批注的条目。 */
    async agent() {
      const session = pick(['s1', 's2', 's3']);
      const whole = chance(40);
      const item = chance(40) ? itemsIn(told.at(-1)?.text ?? '').at(-1) : undefined;
      let mine = null;
      try {
        const { hash } = await mock.invoke(TEXT_KIND, 'read', { file: FILE }, session);
        const { sha256, data: { text } } = (await buffer.snapshot(env.id)).documents.find((one) => one.path === 'text/body');
        if (sha256 !== hash) return; // 读完又变了：正文和哈希要是同一份的
        const slots = parse(text);
        if (!slots) return wrong(`助手读到的有不该变的变了：${differs(text, render(now()))}`);
        const sets = change(slots, true);
        mine = deed(`助手 ${session} ${whole ? '整份重写' : '改几段'} ${JSON.stringify(sets)}${item ? `，处理 ${item}` : ''}`, setting(sets));
        say(mine.what);
        if (chance(60)) await sleep(random(40));
        const next = render({ ...slots, ...sets });
        const edits = Object.entries(sets).map(([slot, value]) => editOf(slots, slot, value));
        const answer = await mock.invoke(TEXT_KIND, 'write', { file: FILE, ...(whole ? { content: next, hash } : { edits }), ...(item ? { item } : {}) }, session);
        mine.claim = answer.written ? 'yes' : 'no';
        tags.add(`助手${whole ? '重写' : '改几段'}${answer.written ? '' : '，没写'}`);
      } catch (error) {
        if (mine) mine.claim = 'no';
        tags.add(`助手没成：${error.code ?? error.message}`);
        if (!error.code) throw error;
      }
    },
    async agentRestore() {
      const { version } = await buffer.snapshot(env.id);
      const to = pick([...book.keys()]);
      const mine = deed(`助手恢复到第 ${to} 版`, (_, from) => (from === version ? [book.get(to)] : []));
      say(mine.what);
      try {
        const answer = await env.env.call('restore', { file: FILE, version: to, current: version });
        mine.claim = answer.conflict ? 'no' : 'yes';
        tags.add('助手恢复');
      } catch (error) {
        mine.claim = 'no';
        tags.add(`助手恢复没成：${error.code}`);
      }
    },
    /** 别的程序照盘上那份改：就地写、换一个文件、删掉过一会儿再写回；有时换成早先盘上的一份。 */
    async outside() {
      if (touched) return;
      touched = true;
      await disking;
      const how = pick(['就地', '换掉', '删了又写回']);
      const text = await readFile(at, 'utf8');
      const slots = parse(text);
      if (!slots) return wrong(`盘上有不该变的变了：${differs(text, render(now()))}`);
      const next = chance(20) ? disk[random(disk.length)] : { ...slots, ...change(slots) };
      const sets = Object.fromEntries(SLOTS.filter((slot) => slots[slot] !== next[slot]).map((slot) => [slot, next[slot]]));
      const mine = deed(`外面${how} ${JSON.stringify(sets)}`, setting(sets));
      mine.claim = 'yes';
      say(mine.what);
      tags.add(`外面${how}`);
      if (how === '就地') return writeFile(at, render(next));
      if (how === '删了又写回') {
        await rm(at);
        await sleep(random(80));
      }
      await writeFile(`${at}.new`, render(next));
      await rename(`${at}.new`, at);
    },
    /** 起笔：锚在这个窗口现在画着的那一样上，话先不交。 */
    async jot(one) {
      const text = one.page.file();
      const slots = parse(text);
      const tagged = tagsOf(text);
      const names = Object.keys(NOTED).filter((name) => slots?.[NOTED[name].slot] !== null);
      const name = pick(names);
      const n = tagged.findIndex((tag) => tag.name === name);
      const anchor = pageTools.anchor(text, { n, tag: tagged[n].tag, wide: 390, size: [300, 40] });
      if (!anchor) return wrong(`${name} 上留不了批注`);
      one.drafts.push({ words: `话${fresh()}`, name, anchor });
      say(`${one.session} 在 ${name} 上起笔`);
    },
    /** 把写了一半的交出去，多半再发给助手。 */
    async post(one) {
      const draft = one.drafts.shift();
      if (!draft) return deck.jot(one);
      const mine = { ...draft, claim: 'unsure', sends: 0 };
      threads.push(mine);
      say(`${one.session} 交「${mine.words}」（${mine.name}）`);
      let made;
      try {
        luck();
        made = await one.page.comments.create({ anchor: draft.anchor, label: mine.name, text: mine.words });
        mine.claim = 'yes';
      } catch (error) {
        mine.claim = error.code === 'unavailable' ? 'unsure' : 'no';
        return void tags.add(`批注没交成：${error.code}`);
      }
      if (chance(70)) await send(one, mine, made.id);
    },
    async flush() {
      if (touched) return;
      say('写回文件');
      disking = buffer.flush(env.id);
      await disking;
    },
    async cut() {
      say('事件流断了');
      if (wire.cut() > 0) tags.add('断过事件流');
    },
    /** 提交发出去就断线，查回执也断着，到段末才接上。 */
    async outage() {
      if (outage) return;
      const how = pick(['written', 'never', 'late', 'late']);
      say(`提交断线：${how}`);
      tags.add(`断线 ${how}`);
      outage = env.net.outage(how);
    },
    /** 窗口半路关掉。 */
    async leave(one) {
      say(`${one.session} 关掉窗口`);
      one.closed = true;
      await one.page.close();
      tags.add('半路关窗口');
    },
  };
  async function send(one, thread, id) {
    thread.sends += 1;
    try {
      await one.page.comments.sendToAgent(id);
      thread.sent = true;
      tags.add('发给助手');
    } catch (error) {
      tags.add(`没发成：${error.code}`);
    }
  }
  let outage = null;
  let touched = false; // 这一段里外面动过文件了：和写回正好撞在同一刻的先后没有对错，不测
  let disking = null;
  const disk = [{ ...START }]; // 盘上有过的样子
  const HANDS = ['adopt', 'adopt', 'adopt', 'adopt', 'adopt', 'restore', 'restore', 'restore', 'bringBack', 'bringBack', 'agent', 'agent', 'agent', 'agentRestore', 'outside', 'outside', 'jot', 'jot', 'post', 'post', 'flush', 'cut', 'cut', 'outage', 'leave'];

  /* ---- 停稳、核对 ---- */
  const settle = async () => {
    if (outage) {
      // 断着的时候让扣着的提交真发出去，等到面板说「不确定」。
      const going = windows.filter((one) => one.adopting && !one.closed);
      for (let k = 0; k < 60 && going.some((one) => !one.heard.some(({ unsure }) => unsure > 0)); k += 1) {
        wire.releaseAll(/./);
        await sleep(20);
      }
    }
    outage?.over();
    wire.open();
    await Promise.all(jobs.splice(0));
    await buffer.snapshot(env.id, { checkDisk: true });
    for (const one of deeds) await one.quiet?.().catch((error) => wrong(error.message));
    // 堵在路上的这时才到：页面那边早说过没写进去、不确定了。写成了的，面板得改口。
    const { version } = await buffer.snapshot(env.id);
    if (await wire.deliver() > 0) tags.add('晚到的到了');
    await outage?.deliver();
    outage = null;
    if ((await buffer.snapshot(env.id)).version > version) {
      tags.add('说过没写进去，晚到的又写成了');
      const slots = parse(await env.stored());
      const it = slots && deeds.find((one) => one.in?.(slots));
      // 等不到也照常往下核对：说没写进去的却有一版，那里会红。
      if (it) await waitFor(it.landed, '晚到的那次面板改口', 3000).catch(() => {});
    }
    for (const one of deeds) one.settle?.();
    const text = await env.stored();
    for (const one of windows) if (!one.closed) await waitFor(() => one.page.file() === text, `${one.session} 的窗口跟上`, 8000).catch(() => wrong(`${one.session} 的窗口没跟上：${differs(one.page.file(), text)}`));
    // 手上没有拨着的效果时，画面上就是文件。
    for (const one of windows) if (!one.closed && !one.panel?.state().dirty) await waitFor(() => one.page.seen() === text, `${one.session} 的画面跟上`, 8000).catch(() => wrong(`${one.session} 的画面不是现在的文件：${differs(one.page.seen() ?? '', text)}`));
  };
  let from = head; // 上次核对到第几版
  const check = async () => {
    const { version } = await buffer.snapshot(env.id);
    for (let n = head + 1; n <= version; n += 1) {
      const text = (await env.env.svc('GET', `/files/${env.id}/history/${n}`)).body.documents['text/body'].text;
      const slots = parse(text);
      if (!slots) return wrong(`第 ${n} 版里不该变的变了：${differs(text, render(book.get(n - 1)))}`);
      const before = book.get(n - 1);
      const able = deeds.filter((one) => one.version === undefined && one.outcomes(before, n - 1).some((after) => same(after, slots)));
      const by = able.find((one) => one.claim === 'yes') ?? able.find((one) => one.claim === 'unsure');
      book.set(n, slots);
      head = n;
      if (!by) return wrong(`第 ${n} 版对不上：${JSON.stringify(before)} → ${JSON.stringify(slots)}；${able.length > 0 ? `是说没写进去的「${able[0].what}」` : '没有一件事是这样改的'}`);
      by.version = n;
    }
    const passed = [...book].filter(([n]) => n >= from);
    from = head;
    for (const one of deeds) {
      if (one.claim === null) wrong(`${one.what}：到最后没个说法`);
      // 本来就是那个样子的（恢复到和现在一样的一版）不记新版本。
      if (one.claim === 'yes' && one.version === undefined && !passed.some(([n, slots]) => one.outcomes(slots, n).some((after) => same(after, slots)))) wrong(`${one.what}：说写进去了，哪一版里都没有`);
      if (one.claim === 'unsure') tags.add(one.version === undefined ? '说不清的没写进去' : '说不清的写进去了');
    }
    const text = await env.stored();
    if (text !== render(now())) wrong(`现在的和最后一版不一样：${differs(text, render(now()))}`);
    if (chance(60)) {
      await buffer.flush(env.id);
      const file = await readFile(at, 'utf8');
      if (file !== text) wrong(`文件和说的不一样：${differs(file, text)}`);
    }
    disk.push(parse(await readFile(at, 'utf8')) ?? START);
    await remarks(text);
  };
  /** 批注：存下的、写了一半的都指着原来那一样；一句话只有一条；信里说的是那一样。 */
  const remarks = async (text) => {
    const tagged = tagsOf(text);
    const pointed = (whose, { name, words }, anchor) => {
      const { sure, at: place } = pageTools.target(text, anchor);
      const hit = place ? tagged[place.n]?.name : null;
      if (hit !== null && hit !== name) wrong(`${whose}「${words}」本来在 ${name}，指到了 ${hit}（${sure}）`);
      else if (hit === null) tags.add(now()[NOTED[name].slot] === null ? '那一样没了，说没了' : '那一样还在，说没了');
    };
    const { threads: stored } = await module.list(env.id);
    for (const mine of threads) {
      const found = stored.filter((one) => one.messages[0].text === mine.words);
      if (found.length > 1 || (mine.claim === 'yes' && found.length === 0) || (mine.claim === 'no' && found.length > 0)) wrong(`批注「${mine.words}」说的是 ${mine.claim}，存了 ${found.length} 条`);
      if (found[0]) pointed('批注', mine, JSON.stringify(found[0].location));
      const letters = told.filter((one) => one.text.includes(mine.words));
      if (letters.length > mine.sends || (mine.sent && letters.length === 0)) wrong(`批注「${mine.words}」发了 ${mine.sends} 次，信有 ${letters.length} 封`);
      for (const letter of letters) {
        const line = /^- 锚点：.*$/m.exec(await learned(env.env, letter))?.[0]; // 会话拿编号读到的
        if (!line) {
          wrong(`批注「${mine.words}」的附注里没说锚在哪`);
          continue;
        }
        const others = Object.values(NOTED).filter(({ words }) => words !== NOTED[mine.name].words && line.includes(words));
        if (others.length > 0) wrong(`批注「${mine.words}」在 ${mine.name}，信里说的是别处：${line}`);
        else tags.add(line.includes(NOTED[mine.name].words) ? '信里说对了' : '信里没提那一样');
      }
    }
    for (const one of windows) for (const draft of one.drafts) pointed('没写完的', draft, draft.anchor);
  };

  try {
    for (let phase = 0; phase < PHASES && problems.length === 0; phase += 1) {
      say(`—— 第 ${phase + 1} 段，现在第 ${head} 版 ${JSON.stringify(now())}`);
      deeds = [];
      touched = false;
      for (const one of windows) one.adopting = false;
      for (let n = 2 + random(4); n > 0; n -= 1) {
        const what = pick(HANDS);
        const open = windows.filter((one) => !one.closed);
        if (open.length === 0) break;
        const one = pick(open);
        run(what, () => deck[what](one));
        for (let k = random(6); k > 0; k -= 1) {
          if (chance(50)) wire.releaseAll(pick([/^发/, /^回/, /事件/, /./]));
          else if (wire.waiting().length > 0) wire.release(random(wire.waiting().length));
          await sleep(random(15));
        }
      }
      await settle();
      await check();
      for (const [k, one] of windows.entries()) {
        if (!one.closed && !chance(10)) continue;
        // 关了再开：拨到哪跟着走，写了一半的话由窗口自己留着。
        if (!one.closed) await one.page.close();
        const next = await openWindow(one.session, one.page.kept);
        if (next.text !== one.text) for (const draft of one.drafts) draft.anchor = pageTools.follow(draft.anchor, one.text, next.text);
        windows[k] = Object.assign(next, { drafts: one.drafts, moved: one.moved });
      }
      wire.start();
    }
  } catch (error) {
    wrong(`出错：${error.stack}`);
  }
  return { problems, log, tags: [...tags] };
}

/** 改几段用的一处：带上旁边的字，全文只有一处。 */
function editOf(slots, slot, value) {
  const next = render({ ...slots, [slot]: value });
  const text = render(slots);
  let from = 0;
  while (text[from] === next[from]) from += 1;
  let tail = 0;
  while (tail < Math.min(text.length, next.length) - from && text.at(-1 - tail) === next.at(-1 - tail)) tail += 1;
  const [start, end] = [from - 20, tail - 20];
  return { old: text.slice(start, text.length - end), new: next.slice(start, next.length - end) };
}

export async function rounds(seed, more, done) {
  const restore = hurry(3000);
  try {
    return await runRounds(round, seed, more, done);
  } finally {
    restore();
  }
}

await roundsCli(import.meta.url, round);
