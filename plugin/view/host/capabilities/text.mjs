// text 能力（OA 契约之外，我们加的）：一份文字怎么在人打字、别人（助手、外部程序）同时改时不丢字。形状见 runtime/src/capabilities.ts 的 TextCapability。
// - 同步核心（lib/text/sync.mjs）在这里跑，不打进编辑器：编辑器只说「我改了」「组完字了」「现在就存」「这处冲突留哪份」，不知道哈希、纪元、写入编号和重发。
// - 写：POST /files/<编号>/write，整份一条 set，一定带 ifMatch（同步核心的底稿，不是这一页最新见到的那份，不然会盖掉还没套进编辑器的改动）。
//   对不上回 conflict，取快照、三方合并、重交；没收到回答就用同一个编号重发。每次请求有自己的时限，到点当没回答。重发多久一次由同步核心定，一直试到有回答。
// - 听：不另开事件流，db.mjs 转交的快照、change 经 take 进来。断线重连上了就立刻把等着的那次重发。
// - 保存状态：照 db.mjs 的说法报给外壳（write-start、write-end、write-failed、checked；write-end 也可能是事件流先确认的，见 poster），另报 editor-sync（还有没有没存下的字），外壳那一行字和白板同一套算法。
//   conflict 带 merging：合并后马上重交，是打字时的常事，不算问题。
// - 文件不在了（gone）：模块还收着字，只是写不进文件，同步核心那边仍是存好了；照快照、status 的 problem 另报给编辑器，新旧由 save-state.mjs 判断。
// - 冲突两份都留（resolve 的 'both'）：两份本来就都在文字里，只是不再标出来，同步核心不用知道。
// - settled：等到模块收下了编辑器里这份（这之后谁问模块都是它），不等写回磁盘；存不下、文件没了、等太久回答 false。凡是要「先存完再做」的，回答 false 就别做；caughtUp：此刻编辑器里是不是知道的最新一版（事件先让版本号走了，字可能还没换进去）。可调面板取依据、提交之前要用。
// - tools：文字上的算法（比两份、锚的定位），格式说明给，原样交给编辑器。
// - 没交上的改动留一份底（../unsent.mjs）：一改就存，写进去了就清；接上时把上次留下的补交（unsent-text.mjs），事件流照别人的改动交回来。
// - 编辑器卸下（detach：换文件、换会话）：接过最后那份字，把没交完的交完再停，最多 CLOSE_MS。这时已经没有外壳可报。
import { createSync, fromEvent, fromSnapshot, serviceTransport, toEditor } from '../../../lib/text/sync.mjs';
import { createTrail } from '../../../lib/text/spans.mjs';
import { ArtifactError, said } from '../errors.mjs';
import { createLink } from '../link.mjs';
import { saveState } from '../save-state.mjs';
import { call } from '../service.mjs';
import { unsent as pageUnsent } from '../unsent.mjs';
import { recoverText } from './unsent-text.mjs';

// 一次写、一次取快照最多等这么久没回答（毫秒）；取快照要长于大文件在慢网上正常取完的时间。
const WRITE_MS = 10_000;
const READ_MS = 30_000;
// 编辑器卸下之后，没交完的最多再试这么久。
const CLOSE_MS = 45_000;
// settled 最多等这么久。
const SETTLE_MS = 10_000;

/** 编辑器卸下之后替它收着字的：纯字符串，没有光标也没有组字。 */
function heldText(text) {
  const splice = (from, to, insert) => {
    text = text.slice(0, from) + insert + text.slice(to);
  };
  return {
    text: () => text,
    composing: () => false,
    apply: (changes) => changes.toReversed().forEach(({ from, to, insert }) => splice(from, to, insert)), // 坐标都是旧文字的，从后往前改
    step: (changes) => changes.toReversed().forEach(({ from, to, insert }) => splice(from, to, insert)),
    replace: splice,
  };
}

/**
 * `id`：/open 回答的文件编号；`session`：这一页的会话；`path`：整份文字所在的文档路径（格式说明给）；`link`：认纪元的那一处；`report(event)`：报给外壳；`tools`：文字上的算法；`timing`：时限和同步核心的钟（测试给短的）。
 * 回答 { capability, take(event), close() }：take 收 db.mjs 的 report。close 不停正在收尾的那一次。
 */
export function connectText({ id, session, path, link = createLink(), report, tools = null, unsent = pageUnsent, timing: { writeMs = WRITE_MS, readMs = READ_MS, closeMs = CLOSE_MS, settleMs = SETTLE_MS, ...clocks } = {} }) {
  const base = `files/files/${id}`;
  // 视图不是安全上下文，没有 crypto.randomUUID。
  const origin = `text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  let latest = null; // 从快照和事件流知道的现状，编辑器接上之前的改动也在里面
  let version; // 它是第几版；模块没说时不知道
  let bound = null; // 正接着的那个编辑器的 { sync, quiet, announce }
  const file = saveState();
  const gone = () => file.problem()?.code === 'missing';
  let bindings = 0;
  const halt = new AbortController();

  // 一次写和它的保存状态。`tell` 是报给外壳的（卸下之后换成不报）。
  // 同一笔（按 writeId，重发也算）由请求的回答或事件流里自己那条 change 结一次，先到的算：事件先到（landed）的，请求随后怎么结束都不再报。
  const poster = (tell) => {
    let last = {}; // 最近一笔：{ id, unsure（发出去了而没得到答复：弄清了要报 checked）, landed }。同步核心一次只有一笔在途
    const known = (write) => {
      if (write.unsure) tell({ type: 'checked' });
      write.unsure = false;
    };
    const post = async (body) => {
      if (last.id !== body.writeId) last = { id: body.writeId, unsure: false, landed: false };
      const write = last;
      const left = link.era;
      tell({ type: 'write-start' });
      try {
        const receipt = await call(`${base}/write`, body, { limit: writeMs });
        if (write.landed) return receipt;
        known(write);
        tell({ type: 'write-end', left, receipt });
        return receipt;
      } catch (error) {
        if (write.landed) throw error;
        const answered = !error.unknown && error.code !== 'unavailable';
        if (answered) known(write);
        else if (error.unknown) write.unsure = true;
        tell({ type: 'write-failed', left, error, paths: [path], unknown: Boolean(error.unknown), merging: error.code === 'conflict', parked: answered && error.code !== 'conflict' });
        throw error;
      }
    };
    const landed = (writeId, { text, hash, seq, epoch, version }) => {
      if (last.id !== writeId || last.landed) return;
      last.landed = true;
      known(last);
      tell({ type: 'write-end', receipt: { documents: { [path]: { text } }, hashes: { [path]: hash }, seq, epoch, version } });
    };
    return { post, landed };
  };

  const capability = {
    tools,
    current: () => toEditor(latest?.text ?? ''),
    attach(editor, onChange = () => {}) {
      if (!latest) throw said('还没有取到这份文字');
      if (bound) throw said('这份文字已经接着一个编辑器了');
      const mine = { sync: null, quiet: false, editor, announce: () => {} };
      const from = new Map(); // 冲突编号 → 是谁的改动撞上的
      const kept = new Set(); // 人说两份都留的冲突
      const waiters = new Set(); // 等着存完的：每次状态变了看一遍
      let by = null;
      let held = null;
      const now = () => held ?? editor;
      const port = {
        text: () => now().text(),
        composing: () => now().composing(),
        replace: (...change) => now().replace(...change),
        apply(changes, meta) {
          by = meta.actor ?? null;
          now().apply(changes, { ...meta, version });
        },
        step: (...change) => now().step(...change),
        keep: (...place) => now().keep?.(...place),
        recheck: () => now().recheck?.(),
        holding: (on) => now().holding?.(on),
      };
      const tell = (event) => {
        if (!mine.quiet) report(event);
      };
      const { post, landed } = poster(tell);
      const trail = createTrail(); // 人从上次交出去到现在换了哪几处，随写入带给模块
      const tracked = ({ writes: [write], ...body }) => {
        const s = trail.take(body.writeId, toEditor(mine.sync.base().text), toEditor(write.data.text));
        return post({ ...body, writes: [s ? { ...write, s } : write] });
      };
      let finished = () => {};
      const draft = unsent.keep(id, 'text', () => mine.sync?.unsent() ?? null);
      const conflictsOf = (list) => list.filter((one) => !kept.has(one.id)).map((one) => {
        if (!from.has(one.id)) from.set(one.id, by);
        return { ...one, by: from.get(one.id) };
      });
      mine.sync = createSync({
        editor: port,
        transport: serviceTransport({
          // 人选了放弃，正要重新打开：不再往外送。没走成的话同步核心会自己再试。
          post: (body) => (draft.dropped() ? Promise.reject(new ArtifactError('unavailable', '改动已放弃')) : tracked(body)),
          // 重读到的快照可能比事件流先到：和 db.mjs 一样报一声，方案据此知道手里最新可能是第几版。
          async get() {
            const value = await call(`${base}/snapshot`, undefined, { limit: readMs });
            tell({ type: 'read', epoch: value.epoch, version: value.version });
            return value;
          },
          path, session, origin: `${origin}-${++bindings}`,
        }),
        initial: latest, origin: `${origin}-${bindings}`, ...clocks, onLanded: landed,
        onChange({ status, error, conflicts }) {
          const waiting = status !== 'saved' && status !== 'missing';
          tell({ type: 'editor-sync', pending: waiting ? 1 : 0, parked: error ? [{ path, message: error.message, refused: false, again: true }] : [] });
          if (held && (!waiting || error)) finished();
          else if (!held) onChange({ status, conflicts: conflictsOf(conflicts), gone: gone() });
          for (const look of [...waiters]) look();
          draft.changed();
        },
      });
      bound = mine;
      const { sync } = mine;
      mine.announce = () => {
        if (!held) onChange({ status: sync.state().status, conflicts: conflictsOf(sync.conflicts()), gone: gone() });
      };
      if (gone()) queueMicrotask(mine.announce); // 接上以前就不在了
      const stopLeaving = unsent.onLeave(() => draft.dropped() || sync.flush());
      let raw = null; // { base, view, raw }：编辑器里的字按文件的换行写法，字没变就不重拼
      return {
        edited(spans, before) {
          if (spans) trail.typed(spans, before);
          sync.edited();
          draft.changed();
        },
        composed: () => sync.composed(),
        flush: () => sync.flush(),
        resolve(conflict, side) {
          if (side !== 'both') return sync.resolve(conflict, side);
          if (editor.composing() || !sync.conflicts().some((one) => one.id === conflict)) return false;
          kept.add(conflict);
          mine.announce();
          return true;
        },
        settled: () => new Promise((resolve) => {
          const done = (saved) => {
            clearTimeout(timer);
            waiters.delete(look);
            resolve(saved);
          };
          const look = () => {
            const { status } = sync.state();
            if (status === 'error' || status === 'missing') done(false);
            else if (status === 'saved') done(true);
          };
          const timer = setTimeout(done, settleMs, false);
          waiters.add(look);
          sync.flush();
          look();
        }),
        caughtUp: () => !held && sync.caughtUp() && editor.text() === toEditor(latest.text),
        conflicts: () => conflictsOf(sync.conflicts()),
        // 下面几个给可调面板（编辑器的 panel.ts）。
        raw() {
          const { text: base } = sync.base();
          const view = editor.text();
          if (raw?.base !== base || raw.view !== view) raw = { base, view, raw: sync.raw() };
          return raw.raw;
        },
        lined: (text) => sync.lined(text),
        version: () => sync.base().version,
        hold: () => (bound === mine ? sync.hold() : null),
        keep: (before, there) => (bound === mine ? sync.keep(before, there) : null),
        recheck: () => port.recheck(),
        detach() {
          if (held) return;
          held = heldText(editor.text());
          mine.quiet = true;
          if (bound === mine) bound = null;
          const end = () => {
            stopLeaving();
            draft.release(); // 没交完的留给下次打开
            sync.dispose();
          };
          const limit = setTimeout(end, closeMs);
          finished = () => {
            clearTimeout(limit);
            end();
          };
          if (draft.dropped()) return finished(); // 人选了放弃：攒着的不再送出去
          sync.flush();
          if (sync.state().status === 'saved') finished();
        },
      };
    },
  };

  // 上次留下没交上的：在后台补交，不耽误打开。
  (async () => {
    for (const entry of unsent.leftovers(id, 'text')) {
      const result = await recoverText(entry, {
        path, session, signal: halt.signal,
        post: (body) => call(`${base}/write`, body, { limit: writeMs }),
        read: () => call(`${base}/snapshot`, undefined, { limit: readMs }),
        at: (n) => call(`${base}/history/${n}`, undefined, { limit: readMs }),
      });
      if (!result || halt.signal.aborted) return;
      unsent.settle(entry, result.stuck);
      unsent.tell({ id, ...result });
    }
  })();

  const hear = (event) => {
    if (event.type === 'connection') {
      if (event.connected) bound?.sync.flush();
      return;
    }
    const was = gone();
    file.take(event);
    if (gone() !== was) bound?.announce();
    const remote = event.type === 'snapshot' ? fromSnapshot(event, path) : fromEvent(event, path);
    if (Number.isInteger(event.version)) version = event.version;
    if (!remote) return;
    latest = remote;
    bound?.sync.remote(remote);
    bound?.announce(); // 写的回答比事件先到时，听到事件才算和模块一样（caughtUp）
  };

  return {
    capability,
    take: (event) => link.take(event).forEach(hear),
    close: () => halt.abort(),
  };
}
