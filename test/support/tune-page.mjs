// 文档面板的测试页（view-tune.test.mjs、随机的 tune-rounds.mjs 共用）：真的缓冲层和服务、视图的 db、text、proposals 能力，编辑器里的控制器
// （markdown-editor 的 panel.ts 和它用的 editor-kit 共用部分）；编辑器的正文和画面换成替身。`real`：正文和撤销历史换成编辑器自己的
// （headless-markdown.mjs），撤销、重做到采纳那一步的行为要靠它看。
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { connectDb } from '../../plugin/view/host/capabilities/db.mjs';
import { connectProposals } from '../../plugin/view/host/capabilities/proposals.mjs';
import { textProposals } from '../../plugin/view/host/capabilities/text-proposals.mjs';
import { connectText } from '../../plugin/view/host/capabilities/text.mjs';
import { markdown } from '../../plugin/view/host/formats/markdown.mjs';
import { TEXT_KIND } from '../../plugin/lib/protocols.mjs';
import { textTools } from '../../plugin/view/host/capabilities/text-comments.mjs';
import { nodeSpawn } from '../../plugin/skills/board/scripts/node-spawn.mjs';
import { baselineEnv } from './baseline.mjs';
import { loadLib, startEnv } from './env.mjs';
import { editorSource } from './editor.mjs';
import { headlessEditor } from './headless-markdown.mjs';
import { waitFor, workspaceOf } from './mock-coda.mjs';

const { textPanels } = await editorSource()('markdown-editor/src/panel');
export const format = await markdown.proposal();
export const FILE = 'a.md';

/**
 * 一份文档、一块面板。open() 打开一页（再开就是重新载入）；编辑器的撤销、重做和真的一样只退自己的，别处的改动把记着的步子跟着挪。
 * net：hold(片段) 扣住路径里有它的请求的回答，回答放行的函数，holdBefore 扣的是请求本身；refuse(片段) 让这种请求回 503，回答撤掉的函数；
 * outage(commits) 提交的回答都丢了，直到总时限（和 adopt-page.mjs 的一样：'written' 写成了、'never' 没送到、'late' 压着到 deliver() 才到），
 * 查回执也断着，over() 接上；lose(片段) 让下一个这种请求的回答丢在路上，丢了之后兑现；answers 是写请求的回答。
 * restart()：模块写回、关掉，在同一个状态目录上重新起一份，这一页自己重连。
 */
export async function tunePage(t, { content, compute, start, anchor, controls, real = false }) {
  const env = await baselineEnv(t, { open: false });
  const at = join(env.workspace, FILE);
  await writeFile(at, content);
  const { id } = await env.buffer.open({ session: 's1', path: FILE });
  const made = await env.call('propose', { file: FILE, at: anchor, title: '长短', controls, compute, ...(start ? { start } : {}) });
  // 面板清单（shelf）要批注清单：这里只有放面板的那一条，一直开着。
  const comments = { list: async () => [{ id: made.thread, status: 'open', anchor: '', label: '', location: {} }], onChange: () => () => {} };
  const held = new Map();
  const early = new Map();
  const refused = new Set();
  const calls = [];
  const limits = { attempt: 10_000, commit: 30_000 }; // 视图提交的时限（proposals.mjs），outage 时缩短
  let out = null; // 正断着：{ commits, late, gate }
  const losing = new Map(); // 路径片段 → 丢了一个之后兑现
  const streams = new Set(); // 连着的事件流
  const answers = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input).slice('coda-view://service/files/'.length);
    calls.push(path);
    if ([...refused].some((part) => path.includes(part))) return new Response(JSON.stringify({ error: { code: 'unavailable', message: '测试里读不到' } }), { status: 503 });
    const controller = new AbortController();
    init.signal?.addEventListener('abort', () => controller.abort());
    const ask = (signal) => env.handler(new Request(`http://service/${path}`, { method: init.method, body: init.body }), { caller: { local: true }, signal });
    const waiting = [...early].find(([part]) => path.includes(part))?.[1];
    if (waiting && waiting.skip-- <= 0) await waiting.gate;
    if (out && path.endsWith('/commit')) {
      if (out.commits === 'written') await ask(controller.signal);
      if (out.commits === 'late') out.late ??= () => ask(new AbortController().signal);
      throw new TypeError('断开');
    }
    if (out && /\/operations\/[^/]+$/.test(path)) throw new TypeError('断开');
    if (/\/events(\?|$)/.test(path)) streams.add(controller);
    const answer = await env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
    if (path.endsWith('/write')) answers.push(await answer.clone().json());
    const lost = [...losing.keys()].find((part) => path.includes(part));
    if (lost) {
      losing.get(lost)();
      losing.delete(lost);
      throw new TypeError('断开');
    }
    await [...held].find(([part]) => path.includes(part))?.[1];
    return answer;
  };
  const net = {
    calls,
    answers,
    lose: (part) => new Promise((resolve) => losing.set(part, resolve)),
    outage(commits) {
      const mine = (out = { commits, late: null });
      limits.commit = 40;
      return {
        over() {
          out = null;
          limits.commit = 30_000;
        },
        deliver: () => mine.late(),
      };
    },
    hold(part) {
      const gate = Promise.withResolvers();
      held.set(part, gate.promise);
      return () => (held.delete(part), gate.resolve());
    },
    /** 扣住请求，先别交给模块。`skip`：头几个照常放过去。 */
    holdBefore(part, skip = 0) {
      const gate = Promise.withResolvers();
      early.set(part, { gate: gate.promise, skip });
      return () => (early.delete(part), gate.resolve());
    },
    refuse(part) {
      refused.add(part);
      return () => refused.delete(part);
    },
  };
  let close = async () => {};
  t.after(async () => {
    held.clear();
    early.clear();
    await close();
    globalThis.fetch = realFetch;
  });

  const open = async () => {
    await close();
    const stop = new AbortController();
    const proposals = connectProposals({ id, session: 's1', format, comments, spawn: nodeSpawn, limits });
    // 和 capabilities/index.mjs 的 share 一样：文字能力报的（写的回执、编辑器读到的快照）方案能力也听得到。这是请求的回答，不走事件流，装聋挡不住。
    const text = connectText({ id, session: 's1', path: 'text/body', report: (event) => proposals.take(event), timing: { idleMs: 20, maxMs: 60, retryMs: 10 } });
    const take = (event) => {
      text.take(event);
      proposals.take(event);
    };
    /** `slow`：正文这一路迟到（方案照常听说新版本）。 */
    const page = { deaf: false, slow: false, events: [], behind: [] };
    const report = (event) => {
      if (page.deaf) return void page.events.push(event);
      if (!page.slow) return void take(event);
      page.behind.push(event);
      proposals.take(event);
    };
    await connectDb({ id, session: 's1', signal: stop.signal, report });

    // 只有字符串的编辑器：人打字是 type()，套进来的采纳记一步；撤销、重做只退自己的步子。
    let value = text.capability.current();
    /** 能撤销的、能重做的步子：每步是一组反过来的改动。别处的改动跟这些步子改到同一处时记下 `tangled`：真编辑器怎么退这里说不准。 */
    let done = [];
    let undone = [];
    let tangled = false;
    let panels = null;
    /** `changes` 套到 `value` 上，回答反过来的那一组（坐标是套完之后的）。 */
    const splice = (changes) => {
      const back = [];
      let shift = 0;
      for (const { from, to, insert } of changes) {
        back.push({ from: from + shift, to: from + shift + insert.length, insert: value.slice(from, to) });
        shift += insert.length - (to - from);
      }
      for (const { from, to, insert } of changes.toReversed()) value = value.slice(0, from) + insert + value.slice(to);
      return back;
    };
    /** `changes` 的位置挪过 `over`（两组对着同一份文字）；两组碰到同一处的记下来。 */
    const shifted = (changes, over) => changes.map((change) => {
      let by = 0;
      for (const one of over) {
        if (one.to <= change.from && !(one.from === change.from && change.from === change.to)) by += one.insert.length - (one.to - one.from);
        else if (one.from < change.to && change.from < one.to) tangled = true;
      }
      return { ...change, from: change.from + by, to: change.to + by };
    });
    /** 一摞步子跟着别处的改动挪：从最上面一步往下，改动本身也要换到下一步那份文字的坐标上。 */
    const rebase = (stack, changes) => {
      let over = changes;
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        const step = stack[index];
        stack[index] = shifted(step, over);
        over = shifted(over, step);
      }
    };
    const record = (changes) => {
      done.push(splice(changes));
      undone = [];
    };
    let clock = 0; // 真编辑器按时间把连着打的字并成一步：每打一次隔开
    // 和编辑器一样从事务上认：别处的告诉面板重看，人的（撤销、重做也算，不管是按的还是等到了才做的）交给同步、让面板让开。
    const onChange = ({ mine, edited }) => {
      if (!mine) queueMicrotask(() => panels?.remote());
      if (edited) changed();
    };
    const core = real ? headlessEditor(value, { now: () => (clock += 1000), tools: textTools, onChange }) : null;
    const text_ = () => (core ? core.text() : value);
    /** 占过的撤销位置了结了几个（写成了放进去，或没写成）。 */
    let ended = 0;
    let kept = 0;
    const counted = core && {
      ...core.port,
      keep(...given) {
        kept += 1;
        const place = core.port.keep(...given);
        return place && { fill: (turns) => (place.fill(turns), void (ended += 1)), drop: () => (place.drop(), void (ended += 1)) };
      },
    };
    const editor = counted ?? {
      text: () => value,
      composing: () => false,
      apply(changes) {
        rebase(done, changes);
        rebase(undone, changes);
        splice(changes);
        queueMicrotask(() => panels?.remote());
      },
      step: record,
      replace: (from, to, insert) => record([{ from, to, insert }]),
    };
    const binding = text.capability.attach(editor, () => {});
    // 沙盒里开算、算完各几次：测时序的用例靠它卡点，不靠等时间。
    const sandbox = { started: 0, finished: 0 };
    const compute = async (...args) => {
      sandbox.started += 1;
      try {
        return await proposals.capability.compute(...args);
      } finally {
        sandbox.finished += 1;
      }
    };
    panels = textPanels({ host: { ...proposals.capability, compute, text: textProposals(format.words) }, binding, composing: () => false, timing: { typedMs: 10 } });
    await waitFor(() => proposals.capability.list().length > 0, '取到方案');
    const shown = [];
    const panel = panels.open(made.proposal, { show: (effect) => shown.push(effect?.text ?? null) });
    const changed = () => {
      binding.edited();
      panels.typed();
    };
    Object.assign(page, {
      panel,
      binding,
      sandbox,
      /** 清单里这块算不算采纳过。 */
      adopted: () => proposals.capability.shelf()?.panels.find((one) => one.id === made.proposal)?.adopted ?? null,
      /** 外壳手里的文档是第几版。 */
      version: () => proposals.capability.version(),
      /** 气泡关掉又打开。 */
      reopen() {
        page.panel.close();
        page.panel = panels.open(made.proposal, { show: (effect) => shown.push(effect?.text ?? null) });
      },
      /** 同一页上的另一块面板（另一个方案）。 */
      async another({ anchor, compute, controls }) {
        const { proposal } = await env.call('propose', { file: FILE, at: anchor, title: '另一块', controls, compute });
        await waitFor(() => proposals.capability.list().some((one) => one.id === proposal), '取到另一份方案');
        return panels.open(proposal, { show: () => {} });
      },
      value: text_,
      /** 能不能撤销、重做（和外壳的按钮看的一样；只有真编辑器有）。 */
      can: () => core.steps(),
      /** 按钮最后一次听说的：应当总和 can() 一样。 */
      told: () => core.told(),
      ended: () => ended,
      /** 占过几个撤销位置。 */
      kept: () => kept,
      /** 换成另一份方案的面板。 */
      async use(proposal) {
        await waitFor(() => proposals.capability.list().some((one) => one.id === proposal), '取到那份方案');
        page.panel.close();
        page.panel = panels.open(proposal, { show: (effect) => shown.push(effect?.text ?? null) });
      },
      /** 这一页听说的最新一份文字（压着没套进编辑器的也算）。 */
      heard: () => text.capability.current(),
      steps: () => done.length,
      redoable: () => undone.length,
      tangled: () => tangled,
      effect: () => shown.at(-1) ?? null,
      draws: () => shown.length,
      /** 画上过几次效果（收起不算）。 */
      painted: () => shown.filter((one) => one !== null).length,
      /** 人把正文改成 `next`：和真编辑器一样记成一步（只有改到的那一段）。 */
      type(next) {
        const now = text_();
        let head = 0;
        while (head < now.length && now[head] === next[head]) head += 1;
        let tail = 0;
        while (tail < now.length - head && tail < next.length - head && now[now.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
        if (core) return void core.type(head, now.length - tail, next.slice(head, next.length - tail));
        record([{ from: head, to: now.length - tail, insert: next.slice(head, next.length - tail) }]);
        changed();
      },
      undo() {
        if (core) return void core.undo();
        undone.push(splice(done.pop()));
        changed();
      },
      redo() {
        if (core) return void core.redo();
        done.push(splice(undone.pop()));
        changed();
      },
      /** 扣下的事件放进来。 */
      hear() {
        [page.deaf, page.slow] = [false, false];
        for (const event of page.behind.splice(0)) text.take(event);
        for (const event of page.events.splice(0)) take(event);
      },
    });
    close = async () => {
      panels.close();
      binding.detach();
      stop.abort();
      proposals.close();
    };
    return page;
  };

  const stored = async () => (await env.buffer.snapshot(id)).documents.find((one) => one.path === 'text/body').data.text;
  const onDisk = async (wanted, what = '文字') => {
    await waitFor(async () => (await stored()) === wanted, what);
    await env.buffer.flush(id);
    assert.equal(await readFile(at, 'utf8'), wanted);
  };
  const agent = async (old, next) => {
    await env.mock.invoke(TEXT_KIND, 'read', { file: FILE }, 's1');
    return env.mock.invoke(TEXT_KIND, 'write', { file: FILE, edits: [{ old, new: next }] }, 's1');
  };
  const person = (next) => env.buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: next } }], { actor: 'person', session: 's2' });
  /** 另一个窗口采纳：按它取的依据直接提交。`given`：控件的取值，只给一个数的是叫 times 的那个控件。 */
  const commit = async (given, text) => {
    const { version } = await env.buffer.snapshot(id);
    const answer = await env.svc('POST', `/files/${id}/commit`, { session: 's2', basis: { kind: 'artifact', version }, proposal: made.proposal, operation: `w-${version}`, inputs: typeof given === 'number' ? { times: given } : given, writes: [{ op: 'set', path: 'text/body', data: { text } }] });
    if (answer.status !== 200) throw new Error(`别的窗口没采纳成：${JSON.stringify(answer.body)}`);
  };
  const restart = async () => {
    await env.buffer.close();
    const { workspace, state } = env;
    const threads = Object.fromEntries(['s1', 's2', 's3'].map((one) => [one, workspaceOf(workspace)]));
    Object.assign(env, await startEnv({ lib: await loadLib(), workspace, state, threads, open: false }));
    const { buffer } = env;
    t.after(() => buffer.close().catch(() => {}));
    for (const stream of streams) stream.abort();
    streams.clear();
  };
  return { env, id, restart, proposal: made.proposal, thread: made.thread, net, open, stored, onDisk, agent, person, window: commit };
}
