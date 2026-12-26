// 「接着用上一份的记录」的随机场地：真的缓冲层、批注、状态目录，几个检出放同一份文件，各写各的，互相接来接去。
// 对错不问产品自己：每一本记录经历过什么，这里另记一本流水（谁写了哪一批、动了哪几下批注），
// 「这一份的每一件事，那一本都按同样的先后经历过」才许接。接过来以后批注是什么样，也照流水上当时拍下的比。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { findPredecessor } from '../../plugin/lib/carry.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { fileIdOf, readMeta } from '../../plugin/lib/files.mjs';
import { fits, locate, makeAnchor } from '../../plugin/lib/text/anchor.mjs';
import { createProposals } from '../../plugin/lib/proposals.mjs';
import { SAMPLE, mockCoda, readLines, tempDir, workspaceOf } from './mock-coda.mjs';
import { random } from './random.mjs';

const START = '# 说明\n\n先备份，再发布。\n\n遇到问题找值班的人。\n';
const PAGE = '<!doctype html>\n<html><body>\n<h1>说明</h1>\n<p>先备份，再发布。</p>\n</body></html>\n';
const NAMES = ['notes.md', 'notes.md', 'page.html', 'plan.board.json'];
const WEIGHTS = { write: 9, disk: 4, say: 7, answer: 4, close: 3, wipe: 5, queue: 3, send: 4, report: 3, undo: 2, merge: 9, archive: 6, back: 5, open: 12, click: 9, busy: 5, restart: 6, tear: 4, aged: 7, drag: 6, panel: 3, cut: 8 };
const KINDS = Object.entries(WEIGHTS).flatMap(([kind, n]) => Array(n).fill(kind));

const sha = (value) => createHash('sha256').update(value).digest('hex');
const missing = (error) => (error.code === 'ENOENT' ? null : Promise.reject(error));
const exists = (path) => stat(path).then(() => true, () => false);

/** 目录里每个文件的字节：路径 → 哈希。`except`：不看的几样。 */
export async function treeOf(root, except = []) {
  const all = await readdir(root, { recursive: true, withFileTypes: true }).catch(missing) ?? [];
  const rows = await Promise.all(all.filter((one) => one.isFile() && !except.includes(one.name)).map(async (one) => {
    const path = join(one.parentPath, one.name);
    return [path.slice(root.length + 1), sha(await readFile(path))];
  }));
  return Object.fromEntries(rows.sort(([a], [b]) => (a < b ? -1 : 1)));
}

const WORDS = ['先备份', '再发布']; // 指着字的批注说的是哪几个：谁也没动过它们，全文各只有一处
/** 批注给人看的样子：编号、开关、每一句、放在哪（指着字的看是哪几个字）。 */
const faceOf = (threads) => JSON.stringify(threads.map((one) => [one.id, one.status, one.messages.map((said) => said.text), one.location.text?.quote ?? one.location]));
// 键的先后不算：关掉又打开、再关掉的一条，几样东西写进去的先后会变。
const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
/** 账上除了版本号以外的全部；位置只看人最后一次拖它是哪一次（`hand`，场地自己记的）。说了又整条删掉，会回到原来的样子。 */
const stateOf = (ledger, hand) => {
  const { rev: _rev, followed: _followed, threads, ...rest } = ledger;
  return JSON.stringify(sorted([threads.map(({ location: _location, movedAt: _movedAt, ...one }) => [one, hand[one.id] ?? 0]), rest]));
};
const isPrefix = (a, b) => a.length <= b.length && a.every((one, n) => one === b[n]);

/** 跑一轮：`seed` 定全部经过。回答这一轮的数：{ judged, carried, wrong, missed: { 哪一种: 几次 }, ... }；出错抛出，带着经过。 */
export async function carryRound(seed, { steps = 26, checkouts = 3 } = {}) {
  const r = random(seed);
  const name = r.pick(NAMES);
  const state = await tempDir('carry-state-');
  const root = await tempDir('carry-ws-');
  const start = name.endsWith('.md') ? START : name.endsWith('.html') ? PAGE : await readFile(SAMPLE, 'utf8');
  const all = [];
  for (let n = 0; n < checkouts; n += 1) {
    const dir = join(root, `c${n}`);
    await mkdir(dir);
    await writeFile(join(dir, name), start);
    all.push({ n, session: `s${n}`, dir, file: join(dir, name), id: fileIdOf(dir, name), here: true, acts: [], talk: [], opened: false });
  }
  const threads = Object.fromEntries(all.map((one) => [one.session, workspaceOf(one.dir)]));
  const counts = { judged: 0, carried: 0, clicked: 0, torn: 0, busy: 0, kept: 0, 两边都改过: 0, 接过三趟以上: 0, 批注删光: 0, 只有批注: 0, 只有版本: 0, 目录回来过: 0, 旧账: 0, 接来旧账: 0, 接来拖过的: 0, 接来面板: 0, 抄到一半变了: 0, missed: {} };
  const trail = [];
  let sends = 0;
  let tag = 0;
  let hook = () => {}; // 接的每一步
  let mock;
  let buffer;
  let comments;
  let panels;
  const boot = () => {
    mock = mockCoda({ state, threads, tell: () => { sends += 1; return { told: true }; } });
    buffer = createBuffer({ host: mock.host, state, writeDelayMs: 2, watchDelayMs: 2, idleMs: 60_000, quietMs: 1, quietLimitMs: 40, carrying: (step) => hook(step) });
    comments = createComments({ host: mock.host, state, buffer });
    panels = createProposals({ state, buffer });
  };
  boot();
  const recordOf = (one) => join(state, 'files', one.id);
  const linesOf = (one) => readLines(join(recordOf(one), 'ops.jsonl'));
  const batchesOf = async (one) => [...new Set((await linesOf(one)).filter((line) => line.type === undefined && line.b && line.actor !== 'external').map((line) => line.b))];
  const ledgerOf = async (one) => JSON.parse(await readFile(join(recordOf(one), 'comments.json'), 'utf8').catch(missing) ?? 'null');
  const own = (one) => one.acts.length > 0 || one.talk.length > 0;
  /** 有给人看的：批注删光了、又没有版本的，抄给一份空的没有意思。 */
  const shows = (one) => one.acts.length > 0 || (one.talk.length > 0 && one.talk.at(-1).face !== '[]');
  /** 两本批注流水开头有几件是一样的。 */
  const sharedBy = (one, other) => {
    let k = 0;
    while (k < one.talk.length && one.talk[k].key === other.talk[k]?.key) k += 1;
    return k;
  };
  /** 流水上：`one` 能换成 `other`。 */
  const may = (one, other) => {
    if (!isPrefix(one.acts, other.acts)) return false;
    // 那一本经历到的最后一件共同的事之后，这里又动过的：动完回到了那件事之后的样子才行。
    const k = sharedBy(one, other);
    return k === one.talk.length || (k > 0 && one.talk[k - 1].state === one.talk.at(-1).state);
  };

  // 动了一下批注：记下账的版本号和当时的样子。
  async function said(one, what, dragged = {}) {
    const ledger = await ledgerOf(one);
    const hand = { ...one.talk.at(-1)?.hand, ...dragged };
    one.talk = [...one.talk, { key: `${what}-${tag += 1}`, rev: ledger.rev, face: faceOf(ledger.threads), state: stateOf(ledger, hand), hand }];
  }
  const open = (one) => buffer.open({ session: one.session, path: name });
  const contentOf = (one) => readFile(one.file, 'utf8').catch(missing);

  /** 指着几个字的批注现在的位置。账上记着「没了」的，只许是场地塞的旧账：之后还没出过新版本，或紧挨着的字已经和记的不一样（旧版本的规矩：一字不差才认）。 */
  async function placed(one) {
    const { threads, followed } = await comments.list(one.id);
    const about = threads.filter((it) => it.location.text);
    if (about.length === 0) return;
    const { documents, version } = await buffer.snapshot(one.id);
    assert.equal(followed, version, `c${one.n} 的批注照的不是现在这一版`);
    const { text } = documents[0].data;
    for (const { location } of about) {
      const at = text.indexOf(location.text.quote);
      if (location.text.lost) assert.ok(one.aged?.lost && (version <= one.aged.lost || !fits(text, location.text, at)), `c${one.n} 的批注没认回来（第 ${version} 版，${JSON.stringify([one.aged, location.text])}）`);
      else assert.equal(locate(text, location.text)?.start, at, `c${one.n} 的批注指到了别处（${JSON.stringify(location.text)}）`);
    }
  }

  /** 各处手上的先落盘。没落完就问「接哪一份」，落完再问，排在最前的可能换成另一份：产品答「刚有变化」，再点一次就行，不算错。 */
  async function settle() {
    for (const id of buffer.loaded()) await Promise.all([buffer.flush(id), comments.exclusive(id, () => {})]).catch(() => {});
  }
  /** 打开（或点「接过来」）`one` 一次，前后都看：接没接、该不该接、别的有没有被动到。`during`：同时在上一份里做的事。 */
  async function look(one, act, during = null) {
    await settle();
    const before = await contentOf(one);
    const record = await treeOf(recordOf(one));
    const others = new Map(await Promise.all(all.filter((other) => other !== one).map(async (other) => [other, await treeOf(recordOf(other))])));
    const replacedBefore = await readdir(join(state, 'replaced')).catch(() => []);
    const mailed = sends;
    const [, result] = await Promise.allSettled([during?.(), act()]);
    await buffer.flush(one.id);
    const lines = (await linesOf(one)).filter((line) => line.type === 'carried');
    counts.judged += 1;
    if (!during) {
      assert.equal(sends, mailed, '接的时候送了信');
      for (const [other, tree] of others) assert.deepEqual(await treeOf(recordOf(other)), tree, `动了别的检出的记录 c${other.n}`);
    }
    // 自己有没写回的（上次没来得及存就没了）照常恢复，会写文件；别的时候一个字节不许动。
    const replaced = (await readdir(join(state, 'replaced')).catch(() => [])).filter((entry) => !replacedBefore.includes(entry));
    const last = lines.at(-1);
    const switched = last !== undefined && (one.book ?? null) !== last.book;
    if (!switched) {
      assert.equal(replaced.length, 0, '没接却挪走了一本');
      if (result.status === 'fulfilled' && !during) await placed(one);
      if (all.some((other) => other !== one && own(other) && !may(one, other) && !may(other, one))) counts.两边都改过 += 1;
      return { switched, error: result.reason };
    }
    assert.equal(await contentOf(one), before, '接过来动了文件');
    const from = all.find((other) => other.id === last.from.file);
    assert.ok(from, '来历写的不是哪一份');
    const past = await batchesOf(one);
    // 边写边抄的，抄到哪算哪：版本照抄来的看，批注照来历上的版本号截。
    const theirs = { acts: during ? past : from.acts, talk: during ? from.talk.filter((it) => it.rev <= last.from.rev) : from.talk };
    if (during) assert.ok(isPrefix(past, await batchesOf(from)), '抄来的版本不是上一份的开头一段');
    assert.ok(may(one, theirs), `错接：c${one.n} 换成了 c${from.n}`);
    if (own(one)) {
      assert.equal(replaced.length, 1, '换下来的没有留');
      const kept = await treeOf(join(state, 'replaced', replaced[0]), ['runtime.json', 'seen.json', 'meta.json']);
      const { 'runtime.json': _r, 'seen.json': _s, 'meta.json': _m, ...was } = record;
      // 载入时可能先补了记号；批注账换之前不会再写。
      for (const [path, hash] of Object.entries(was)) if (path !== 'ops.jsonl' && path !== 'comments.json') assert.equal(kept[path], hash, `留下的那本少了 ${path}`);
      counts.kept += 1;
    }
    one.acts = [...theirs.acts];
    one.talk = [...theirs.talk];
    if (one.talk.length > 0) { // 那边还在的，没走完的不带，样子会和那边不同
      const was = one.talk.at(-1);
      const state = stateOf(await ledgerOf(one), was.hand);
      one.talk[one.talk.length - 1] = { ...was, state, lacking: state !== was.state };
    }
    one.book = last.book;
    one.from = from;
    one.aged = from.aged;
    if (from.aged) counts.接来旧账 += 1;
    if (!during) await placed(one);
    assert.deepEqual(await batchesOf(one), one.acts, '接来的版本不全');
    const list = await comments.list(one.id);
    if (!during) assert.equal(faceOf(list.threads), one.talk.at(-1)?.face ?? '[]', '接来的批注不是上一份的样子');
    counts.carried += 1;
    for (const { panelId } of (await ledgerOf(one))?.threads ?? []) if (panelId) {
      assert.ok(await panels.get(one.id, panelId), '账上指着的面板没抄来');
      counts.接来面板 += 1;
    }
    if (Object.keys(one.talk.at(-1)?.hand ?? {}).length > 0) counts.接来拖过的 += 1;
    if (act.click) counts.clicked += 1;
    if (lines.length >= 3) counts.接过三趟以上 += 1;
    if (one.talk.length > 0 && one.talk.at(-1).face === '[]') counts.批注删光 += 1;
    if (one.acts.length === 0) counts.只有批注 += 1;
    if (one.talk.length === 0) counts.只有版本 += 1;
    if (one.returned || from.returned) counts.目录回来过 += 1;
    return { switched };
  }
  /** 打开了、没接：流水上明明有能接的，问一句给不给点；也不给就是漏了，记下是哪一种。 */
  async function missedBy(one) {
    const able = all.filter((other) => other !== one && other.opened && (own(one) ? own(other) : shows(other)) && may(one, other) && !may(other, one));
    if (able.length === 0) {
      assert.equal(await buffer.predecessor(one.id), null, '没有能接的，却让人点');
      return;
    }
    const offered = await buffer.predecessor(one.id);
    if (offered) return;
    // 说得过去的只有两种，都是内容其实一样、但认不出来，宁可不接：
    // 上一份还在时没走完的那几样没带过来，之后更早的那一本自己往前走了；
    // 又接过一本以后动了批注，正好绕回更早那一本时的样子（多半是都删光了）。只按最近的那一本定，不越过它往上找。
    const round = one.from !== undefined && able.every((other) => sharedBy(one, other) < one.talk.length);
    const why = one.talk.at(-1)?.lacking ? '没走完的没带' : round ? '绕回更早的样子' : `说不清 种子 ${seed} c${one.n}`;
    counts.missed[why] = (counts.missed[why] ?? 0) + 1;
  }

  const live = () => all.filter((one) => one.here);
  const doc = async (one) => {
    const { documents } = await buffer.snapshot(one.id);
    return name.endsWith('.json') ? documents.find((it) => it.path === 'elements/e3') ?? documents.find((it) => it.path.startsWith('elements/')) : documents[0];
  };
  const on = (text, words) => makeAnchor(text, text.indexOf(words), text.indexOf(words) + words.length);
  const act = {
    async write(one) {
      const it = await doc(one);
      const word = `第 ${tag += 1} 句`;
      const text = name.endsWith('.json') ? word : name.endsWith('.md') ? `${it.data.text}${word}\n` : it.data.text.replace('</body>', `<p>${word}</p>\n</body>`);
      await buffer.write(one.id, [{ op: 'set', path: it.path, data: { ...it.data, text } }], { actor: r.next() < 0.5 ? 'person' : 'agent', session: one.session });
      one.acts = await batchesOf(one);
    },
    async disk(one) {
      await buffer.flush(one.id);
      const text = await contentOf(one);
      await writeFile(one.file, name.endsWith('.json') ? text.replace(/"text": "[^"]*"/, `"text": "外面 ${tag += 1}"`) : name.endsWith('.md') ? `外面 ${tag += 1}\n${text}` : text.replace('<h1>', `<p>外面 ${tag += 1}</p>\n<h1>`));
      await buffer.snapshot(one.id, { checkDisk: true });
    },
    async say(one) {
      const list = (await comments.list(one.id)).threads.filter((it) => it.status === 'open');
      if (list.length > 0 && r.next() < 0.4) await comments.reply(one.id, r.pick(list).id, `又说 ${tag += 1}`);
      else {
        const { text = '' } = (await doc(one)).data;
        const where = name.endsWith('.json') ? { x: 1, y: 2 } : r.next() < 0.7 ? { text: on(text, r.pick(WORDS)) } : { note: 1 };
        await comments.create(one.id, { anchor: '', label: '一处', location: where, text: `说 ${tag += 1}`, session: one.session });
      }
      await said(one, 'say');
    },
    async drag(one) { // 人把它拖到同一样东西的另一处
      const list = (await comments.list(one.id)).threads;
      if (list.length === 0) return;
      const { id, anchor, location } = r.pick(list);
      const to = location.text ? { text: on((await doc(one)).data.text, WORDS.find((words) => words !== location.text.quote)) } : { ...location, moved: tag };
      await comments.move(one.id, id, anchor, to);
      await said(one, 'drag', { [id]: tag });
    },
    async panel(one) { // 助手换一块面板
      const list = (await comments.list(one.id)).threads.filter((it) => it.status === 'open');
      if (list.length === 0) return;
      const { id } = r.pick(list);
      const attach = ({ item, latest }) => panels.add(one.id, { thread: id, item, latest, session: one.session, panel: { title: `面板 ${tag}`, controls: [] }, hold: true });
      await comments.agentReport(one.id, id, null, `换了 ${tag += 1}`, 'done', { session: one.session, attach });
      await said(one, 'panel');
    },
    async answer(one) {
      const list = (await comments.list(one.id)).threads;
      if (list.length === 0) return;
      await comments.agentReply(one.id, r.pick(list).id, `答 ${tag += 1}`);
      await said(one, 'answer');
    },
    async close(one) {
      const list = (await comments.list(one.id)).threads;
      if (list.length === 0) return;
      const it = r.pick(list);
      await comments.setResolved(one.id, it.id, it.status === 'open');
      await said(one, 'close');
    },
    async wipe(one) {
      for (const it of (await comments.list(one.id)).threads) {
        await comments.remove(one.id, it.id);
        await said(one, 'wipe');
      }
    },
    async queue(one) {
      const list = (await comments.list(one.id)).threads.filter((it) => it.status === 'open');
      if (list.length === 0) return;
      const { rev } = await ledgerOf(one);
      await comments.enqueue(one.id, { session: one.session, thread: r.pick(list).id });
      if ((await ledgerOf(one)).rev !== rev) await said(one, 'queue');
    },
    async send(one) {
      const list = (await comments.list(one.id)).threads.filter((it) => it.status === 'open');
      if (list.length === 0) return;
      await comments.send(one.id, r.pick(list).id, { session: one.session });
      await said(one, 'send');
    },
    async report(one) {
      const open = (await comments.outcomes(one.id)).items.filter((it) => it.end === null);
      if (open.length === 0) return;
      const it = r.pick(open);
      await comments.agentReport(one.id, it.thread, Number(it.item.split('#')[1]), `做完 ${tag += 1}`, 'done', { session: one.session });
      await said(one, 'report');
    },
    async undo(one) {
      const versions = (await linesOf(one)).filter((line) => line.type === undefined && line.v).map((line) => line.v);
      if (versions.length === 0) return;
      await buffer.restore(one.id, { version: r.pick(versions), actor: 'person', session: one.session }).catch(() => {});
      one.acts = await batchesOf(one);
    },
  };
  const restart = async () => {
    await buffer.close();
    boot();
  };
  /** 把盘上的账改成从前会留下的样子：旧版本记的「没了」、没记照到第几版、比版本记录还新。 */
  async function age(one) {
    const ledger = await ledgerOf(one);
    const about = ledger?.threads.filter((it) => it.location.text) ?? [];
    if (about.length === 0) return;
    const head = Math.max(0, ...(await linesOf(one)).map((line) => line.v ?? 0));
    const how = r.pick(['没了', '没了', '没记', '更新']);
    if (how === '没了') {
      for (const { location } of about) {
        location.text.lost = true;
        delete location.text.at;
      }
      one.aged = { lost: head };
    } else one.aged ??= {};
    if (how === '更新') {
      ledger.followed = head + 1;
      for (const { location } of about) if (!location.text.lost) location.text.start += 7;
    } else if (how === '没记' || r.next() < 0.5) delete ledger.followed;
    await writeFile(join(recordOf(one), 'comments.json'), JSON.stringify(ledger));
    counts.旧账 += 1;
  }
  const loaded = (one) => buffer.loaded().includes(one.id);
  const openOne = async (one, during) => {
    if (loaded(one) && !during) return;
    const { switched } = await look(one, () => open(one), during);
    one.opened = true;
    if (!switched && !during) await missedBy(one);
    return switched;
  };
  /** 下次打开会自动接哪一份，照产品自己的判法问；没有为 null。 */
  const nextFor = async (one) => {
    const found = await findPredecessor(state, await readMeta(state, one.id), await contentOf(one));
    return found?.auto ? found : null;
  };
  /** 照那一行说的点：点的是哪一份在 `from` 上；没有那一行为 null。 */
  const clickOn = async (one) => {
    await settle();
    const found = await buffer.predecessor(one.id);
    return found && Object.assign(() => comments.exclusive(one.id, () => buffer.carry(one.id, found.from)), { click: true, from: found.from });
  };

  try {
    for (let n = 0; n < steps; n += 1) {
      const kind = r.pick(KINDS);
      // 有得接的多挑几次，不然大半是空跑。
      const ready = ['open', 'click', 'busy', 'tear'].includes(kind) && r.next() < 0.7 ? live().filter((it) => all.some((other) => other !== it && own(other) && may(it, other) && !may(other, it))) : [];
      const one = r.pick(ready.length > 0 ? ready : live());
      trail.push(`${kind} c${one.n}`);
      if (act[kind]) {
        await openOne(one);
        await act[kind](one);
      } else if (kind === 'restart') await restart();
      else if (kind === 'open') {
        if (loaded(one)) await restart();
        await openOne(one);
      } else if (kind === 'aged') {
        await restart();
        await age(one);
      } else if (kind === 'merge') { // 别处的字合并到这里
        const from = r.pick(live());
        await restart();
        await writeFile(one.file, await contentOf(from));
      } else if (kind === 'archive') {
        if (live().length < 2) continue;
        if (r.next() < 0.7) await restart();
        else await buffer.flush(one.id);
        await rename(one.dir, `${one.dir}-gone`);
        one.here = false;
        await restart();
      } else if (kind === 'back') {
        const gone = all.filter((it) => !it.here);
        if (gone.length === 0) continue;
        const it = r.pick(gone);
        await rename(`${it.dir}-gone`, it.dir);
        it.here = true;
        it.returned = true;
      } else if (kind === 'click') {
        await openOne(one);
        const go = await clickOn(one);
        if (!go) continue;
        const { switched, error } = await look(one, go);
        assert.ok(switched, `让人点了又接不上：${error?.message}`);
      } else if (kind === 'busy') { // 上一份正在写
        const others = live().filter((it) => it !== one && it.opened && (ready.length === 0 || may(one, it)));
        if (others.length === 0) continue;
        const from = r.pick(others);
        if (loaded(one)) await restart();
        if (!loaded(from)) await openOne(from);
        counts.busy += 1;
        await openOne(one, async () => {
          for (let k = 0; k < 4; k += 1) await act[r.pick(['write', 'say'])](from);
        });
      } else if (kind === 'cut') { // 判完、还没抄完，上一份又动了一下：一定不接
        const click = r.next() < 0.5;
        await openOne(one);
        for (const it of live()) await openOne(it);
        if (!click) await restart();
        const go = click ? await clickOn(one) : () => open(one);
        const took = click ? go : await nextFor(one);
        const from = took && live().find((it) => it.id === took.from);
        if (!from) continue;
        if (!loaded(from)) await openOne(from);
        await settle();
        if (!click && (await nextFor(one))?.from !== from.id) continue; // 打开的时候它自己先接了别的
        const [stop, what] = [r.pick(['folder', 'ledger', 'proposals', 'log', 'meta']), r.pick(['write', 'say', 'answer', 'panel', 'drag'])];
        let struck = null;
        hook = async (step) => {
          if (step !== stop || struck !== null) return;
          const was = await treeOf(recordOf(from));
          await act[what](from);
          struck = !isDeepStrictEqual(await treeOf(recordOf(from)), was);
        };
        const { switched } = await look(one, go, () => {});
        hook = () => {};
        if (!struck) continue;
        assert.equal(switched, false, `抄到「${stop}」时上一份动了（${what}），还是接了`);
        counts.抄到一半变了 += 1;
      } else if (kind === 'tear') { // 抄到一半断掉，换一个进程
        await restart();
        const stop = r.int(14);
        let seen = 0;
        hook = () => {
          if (seen++ >= stop) throw new Error('断在这里');
        };
        const before = await treeOf(recordOf(one), ['meta.json']);
        await look(one, () => open(one));
        if (seen > stop) {
          counts.torn += 1;
          const after = await treeOf(recordOf(one), ['meta.json']);
          assert.ok(Object.entries(before).every(([path, hash]) => after[path] === hash || path === 'ops.jsonl' || path === 'comments.json'), '断了以后原来的少了东西');
        }
        one.opened = true;
        hook = () => {};
        await restart();
      }
    }
  } catch (error) {
    error.message = `种子 ${seed}（${name}）：${error.message}\n${trail.join('，')}`;
    throw error;
  } finally {
    await buffer.close().catch(() => {});
  }
  assert.ok(await exists(state));
  return counts;
}
