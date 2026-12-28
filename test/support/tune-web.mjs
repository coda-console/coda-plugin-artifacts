// 网页面板的测试页（view-tune-html.test.mjs）：真的缓冲层和服务、视图的 db、page、proposals 能力、编辑器里的控制器
// （html-editor 的 panel.ts 和它用的 editor-kit 共用部分）；只有隔离框是假的：记着画面上是哪一份字，当场换晚一点答。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connectComments } from '../../plugin/view/host/capabilities/comments.mjs';
import { connectDb } from '../../plugin/view/host/capabilities/db.mjs';
import { connectHistory } from '../../plugin/view/host/capabilities/history.mjs';
import { connectPage } from '../../plugin/view/host/capabilities/page.mjs';
import { pageComments } from '../../plugin/view/host/capabilities/page-comments.mjs';
import { connectProposals } from '../../plugin/view/host/capabilities/proposals.mjs';
import { textProposals } from '../../plugin/view/host/capabilities/text-proposals.mjs';
import { html } from '../../plugin/view/host/formats/html.mjs';
import { patchOf } from '../../plugin/lib/html/patch.mjs';
import { wholeKey } from '../../plugin/lib/oa/page-frame.mjs';
import { TEXT_KIND } from '../../plugin/lib/protocols.mjs';
import { nodeSpawn } from '../../plugin/lib/node-spawn.mjs';
import { baselineEnv } from './baseline.mjs';
import { editorSource } from './editor.mjs';
import { waitFor } from './mock-coda.mjs';

export const { pagePanels, panelsOn, panelSource, pageWide, slidersShown, tuneMarks, CANNOT, IDLE, PAGE_WORDS } = await editorSource()('html-editor/src/panel');
export const format = await html.proposal();
export const FILE = 'a.html';

/**
 * 一份网页、几块面板。open() 打开一页（再开就是重新载入，`kept` 跟着走）。
 * net：calls 来过的请求；holdBefore(片段) 扣住请求先别交给模块，回答放行的函数；outage(commits) 提交的回答丢了：'written' 写成了、'never' 没送到、'late' 堵在路上（over() 之后 deliver() 才到，回答写成的有几个），
 * 查回执也断着，over() 接上。frame：said(问的, 画着的字) 答调整面板问框的（几串编号），held(text) 回答真就是「上次卡住了」；patchMs 当场换多久答，gate（Promise）扣着它不答。`options`：缓冲层的时长（startEnv 的 options）。
 * open 还可以给：session 是哪个会话的窗口；beside 是另开一个窗口，原来的不关（各自 close()）；talk 用真的批注能力（页面上多出 comments、history），
 * also(会话, signal) 回答另外几样要收事件的能力 [{ take }]。
 */
export async function webPage(t, { content, panels, frame = {}, options }) {
  const env = await baselineEnv(t, { open: false, options });
  const at = join(env.workspace, FILE);
  await writeFile(at, content);
  const { id } = await env.buffer.open({ session: 's1', path: FILE });
  const made = [];
  for (const panel of panels) made.push(await env.call('propose', { file: FILE, title: '调整', ...panel }));

  const early = new Map();
  const calls = [];
  const limits = { attempt: 10_000, commit: 30_000 };
  let out = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input).slice('coda-view://service/files/'.length);
    calls.push(path);
    const controller = new AbortController();
    init.signal?.addEventListener('abort', () => controller.abort());
    const ask = (signal) => env.handler(new Request(`http://service/${path}`, { method: init.method, body: init.body }), { caller: { local: true }, signal });
    await [...early].find(([part]) => path.includes(part))?.[1];
    if (out && path.endsWith('/commit')) {
      if (out.commits === 'written') await ask(controller.signal);
      if (out.commits === 'late') out.late.push(() => ask(new AbortController().signal));
      throw new TypeError('断开');
    }
    if (out && /\/operations\/[^/]+$/.test(path)) throw new TypeError('断开');
    return env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
  };
  const net = {
    calls,
    holdBefore(part) {
      const gate = Promise.withResolvers();
      early.set(part, gate.promise);
      return () => (early.delete(part), gate.resolve());
    },
    outage(commits) {
      const late = [];
      out = { commits, late };
      limits.commit = 40;
      return {
        over() {
          out = null;
          limits.commit = 30_000;
        },
        deliver: async () => (await Promise.all(late.splice(0).map((send) => send()))).filter((one) => one.ok).length,
      };
    },
  };
  let close = async () => {};
  const beside = []; // 同时开着的别的窗口
  t.after(async () => {
    early.clear();
    await Promise.all([close, ...beside].map((shut) => shut()));
    globalThis.fetch = realFetch;
  });

  const open = async ({ kept = new Map(), session = 's1', beside: another = false, talk = false, also = () => [] } = {}) => {
    if (!another) await close();
    const stop = new AbortController();
    // 面板清单（shelf）要批注清单：锚和页面里一样换算过。
    const talking = talk ? connectComments({ id, session }) : null;
    const comments = pageComments(talking?.capability ?? { list: async () => (await env.comments.list(id)).threads, onChange: () => () => {} });
    const history = talk ? connectHistory({ id, session }) : null;
    const more = also(session, stop.signal);
    const proposals = connectProposals({ id, session, format, comments, spawn: nodeSpawn, limits });

    /* ---- 假的框 ---- */
    const texts = new Set([content]); // 文件有过的样子：模块按指纹认要哪一份
    const frames = []; // 在页面上的框
    const drawn = []; // 看得见的那一个依次画过的字
    let started = 0;
    const seen = () => frames.find((one) => one.visible)?.text ?? null;
    const note = () => {
      const now = seen();
      if (now !== null && drawn.at(-1) !== now) drawn.push(now);
    };
    const read = async (version) => (await env.svc('GET', `/files/${id}/history/${version}`)).body.documents['text/body'].text;
    const module = {
      here: 'yes',
      async start(body) {
        const text = body.version === undefined ? [...texts].find((one) => wholeKey(id, one) === body.key) : await read(body.version);
        if (text === undefined) return { go: false, changed: true };
        if (!body.force && frame.held?.(text)) return { go: false };
        return { go: true, url: text };
      },
      watch: async () => {},
      pulse: async () => {},
      hold: () => () => {},
    };
    const body = () => ({
      frame({ url, on, hand }) {
        const one = { base: url, text: url, visible: false };
        frames.push(one);
        started += 1;
        let shut = null;
        const gone = () => !frames.includes(one);
        const say = (message) => {
          if (message.kind === 'settle') one.base = one.text;
          if (message.kind === 'add') setTimeout(() => gone() || hand.hear({ kind: 'added', name: message.name, ok: true }), 1);
          if (message.kind === 'tune') setTimeout(() => gone() || hand.hear({ kind: 'tune', id: message.id, said: frame.said?.(message.ask, one.text) ?? null }), 1);
          if (message.kind !== 'patch') return;
          const next = message.changes[0] ?? one.base;
          setTimeout(async () => {
            await frame.gate;
            if (gone()) return;
            one.text = next;
            note();
            hand.hear({ kind: 'patched', id: message.id, ok: true });
          }, frame.patchMs ?? 2);
        };
        setTimeout(() => {
          if (gone()) return;
          shut = hand.open(say);
          hand.hear({ kind: 'ready' });
          on.up();
        }, 5);
        return {
          spots: async () => [],
          show() {
            one.visible = true;
            queueMicrotask(note);
          },
          close() {
            shut?.();
            frames.splice(frames.indexOf(one), 1);
          },
        };
      },
      still: () => ({ drawn: Promise.resolve(0), close() {} }),
      guard: () => ({ pressed() {}, close() {} }),
      remove() {},
    });
    const page = connectPage({
      id,
      signal: stop.signal,
      frames: module,
      body,
      patch: (before, after) => (before === after ? [] : patchOf(before, after) === null ? null : [after]),
      read,
    });
    const states = new Set();
    const turned = new Set();
    const view = page.capability.attach(null, { changed: (now) => [...states].forEach((listener) => listener(now)), shown: (now) => [...turned].forEach((listener) => listener(now)) });

    let looking = null;
    const olds = new Set();
    const old = {
      get: () => ({ n: looking }),
      subscribe: (listener) => (olds.add(listener), () => olds.delete(listener)),
      now() {
        if (looking !== null) void old.look(null);
      },
      async look(version) {
        looking = version;
        for (const listener of [...olds]) listener({ n: looking });
        await view.look(version);
      },
    };

    const report = (event) => {
      for (const doc of event.documents ?? []) if (doc.path === 'text/body') texts.add(doc.data.text);
      const changed = event.changes?.['text/body'];
      if (changed) texts.add(changed.text);
      page.take(event);
      proposals.take(event);
      for (const one of [talking, history, ...more]) one?.take(event);
    };
    /** `deaf`：事件先扣着（断线），hear() 一起放进来。 */
    const link = { deaf: false, events: [] };
    await connectDb({ id, session, signal: stop.signal, report: (event) => (link.deaf ? link.events.push(event) : report(event)) });
    await waitFor(() => page.capability.file() !== null && proposals.capability.list().length === made.length, '取到网页和方案');
    const surface = {
      file: () => page.capability.file(),
      state: view.state,
      trial: view.trial,
      fits: view.fits,
      touched: view.touched,
      flaws: view.flaws,
      on(kind, listener) {
        if (kind === 'file') return page.capability.onFile(listener);
        states.add(listener);
        return () => states.delete(listener);
      },
    };
    const reveals = []; // 叫滚过去的
    const rings = []; // 叫描的每一次，和那时画着的是哪一份
    const host = { ...proposals.capability, text: textProposals(format.words) };
    const shelf = pagePanels({ host, page: surface, old, kept, reveal: async (n) => reveals.push(n), ring: (what) => rings.push(what && { ...what, text: seen() }) });

    let shut = false;
    const leave = async () => {
      if (shut) return;
      shut = true;
      shelf.close();
      view.detach();
      stop.abort();
      proposals.close();
      talking?.close();
      history?.close();
    };
    if (another) beside.push(leave);
    else close = leave;
    await waitFor(() => view.shown() !== null || view.state().how === 'held', '网页画出来');

    return {
      kept,
      close: leave,
      ...(talk ? { comments, history: history.capability } : {}),
      onFile: (listener) => page.capability.onFile(listener),
      view,
      /** 画面换成了另一份（页面里 `page.on('shown', …)` 听到的）。 */
      onShown: (listener) => (turned.add(listener), () => turned.delete(listener)),
      old,
      shelf,
      /** 画面上现在是哪一份字；没有在跑的是 null。 */
      seen,
      /** 看得见的画面依次画过的字。 */
      drawn,
      rings,
      reveals,
      started: () => started,
      /** 开第几块面板。 */
      panel: (n = 0) => shelf.open(made[n].proposal),
      /** 清单里第几块算不算采纳过。 */
      adopted: (n = 0) => proposals.capability.shelf()?.panels.find((one) => one.id === made[n].proposal)?.adopted ?? null,
      /** 面板清单里的几块（带锚）。 */
      listed: () => proposals.capability.shelf()?.panels ?? [],
      file: () => page.capability.file().text,
      version: () => page.capability.file().version,
      deafen() {
        link.deaf = true;
      },
      hear() {
        link.deaf = false;
        for (const event of link.events.splice(0)) report(event);
      },
    };
  };

  const stored = async () => (await env.buffer.snapshot(id)).documents.find((one) => one.path === 'text/body').data.text;
  const onDisk = async (wanted) => {
    await waitFor(async () => (await stored()) === wanted, '文字');
    await env.buffer.flush(id);
    assert.equal(await readFile(at, 'utf8'), wanted);
  };
  /** 助手改一处。 */
  const agent = async (old, next) => {
    await env.mock.invoke(TEXT_KIND, 'read', { file: FILE }, 's1');
    const answer = await env.mock.invoke(TEXT_KIND, 'write', { file: FILE, edits: [{ old, new: next }] }, 's1');
    assert.equal(answer.written, true, JSON.stringify(answer));
  };
  /** 别人（另一个会话里的人）把整份改成 `text`。 */
  const person = (text) => env.buffer.write(id, [{ op: 'set', path: 'text/body', data: { text } }], { actor: 'person', session: 's2' });
  return { env, id, made, net, open, stored, onDisk, agent, person };
}
