// 人在视图里打字、别人（助手、外部程序）同时改同一份文字时怎么不丢字（docs/plan-markdown.md 第 1 节的状态机）。
// 纯逻辑，不碰页面、不引 node: 模块：编辑器、网络、钟都从外面给。
//
// 记着三样：底稿（服务端确认过的整份文字和哈希）、在途的那一次写、攒着还没套进编辑器的远端版本。
// - 停手一小会儿（或攒得太久、页面要藏起来）把整份交上去，带底稿哈希。
// - 回执没回来（断网、超时）用同一个 writeId 原样重发：服务端认得，回原来的回执，不会写两遍。
// - 409：取现在的那份，和本地三方合并，套进编辑器，换底稿，重交。
// - 远端版本：没有在途的写、也不在组字时，三方合并后只把改到的几段套进编辑器（不进人的撤销）。
// - 合不到一起的地方两边都留，记成一处「冲突」，等人点留哪份。
// - 服务端重启后纪元换了。纪元分不出先后（迟到的旧回答也是「不一样」），所以纪元和底稿不同的消息不直接用：现取一份快照为准。
//
// 重启后服务端记的 writeId 没了：认不准自己那次写进去没有时，宁可多出一份，不能删字。
//
// 换行符：编辑器里只有 \n，原文件的 \r\n、\r 在这里进出时换算，没改到的行原样。哈希只用服务端给的，这里不算。
import { diff, lines, mapEnd, mapStart, textHunks } from './diff.mjs';
import { merge3 } from './merge.mjs';

/** 原文 → 编辑器里的样子。和 CodeMirror、textarea 的切法一致（\r\n、\r、\n 都算换行）。 */
export const toEditor = (raw) => (raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw);

const splitLines = (text) => text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
const eolOf = (line) => /(\r\n|\r|\n)$/.exec(line)?.[0] ?? '';

/** 编辑器里的文字 → 写回去的原文：和底稿 `raw` 相同的行连换行符照旧，改了的行沿用原来那一行的，多出来的用底稿里最多的那种。 */
export function fromEditor(raw, text) {
  if (!raw.includes('\r')) return text;
  const before = splitLines(raw);
  const after = splitLines(text);
  const count = new Map();
  for (const line of before) count.set(eolOf(line), (count.get(eolOf(line)) ?? 0) + 1);
  count.delete('');
  const common = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '\n';
  let out = '';
  let at = 0;
  for (const hunk of diff(before.map(toEditor), after)) {
    out += before.slice(at, hunk.as).join('');
    after.slice(hunk.bs, hunk.be).forEach((line, k) => {
      if (!line.endsWith('\n')) out += line;
      else out += line.slice(0, -1) + ((hunk.as + k < hunk.ae && eolOf(before[hunk.as + k])) || common);
    });
    at = hunk.ae;
  }
  return out + before.slice(at).join('');
}

/** 两份文字之间要做的改动：[{ from, to, insert }]，坐标都是旧文字的，从前到后、互不重叠。 */
export const changesBetween = (before, after) => textHunks(before, after).map((hunk) => ({ from: hunk.oldStart, to: hunk.oldEnd, insert: after.slice(hunk.newStart, hunk.newEnd) }));

// 服务端回答的形状 → 这里用的 { text, hash, seq, epoch }。`path` 是那份文字在缓冲区里的文档路径；文件删掉了 text 为 null。
export function fromSnapshot(snapshot, path) {
  const document = snapshot.documents.find((one) => one.path === path);
  return { text: document?.data?.text ?? null, hash: document?.sha256 ?? null, seq: snapshot.seq, epoch: snapshot.epoch };
}
export const fromReceipt = (receipt, path) => ({ text: receipt.documents[path]?.text ?? null, hash: receipt.hashes[path] ?? null, seq: receipt.seq, epoch: receipt.epoch });
/** change 事件里没改到这份文字的回答 null。 */
export function fromEvent(event, path) {
  if (event.type !== 'change' || !(path in event.changes)) return null;
  return { text: event.changes[path]?.text ?? null, hash: event.hashes[path] ?? null, seq: event.seq, epoch: event.epoch, origin: event.origin, actor: event.actor };
}

/** 照服务接口包出 transport。`post(body)` 是 POST /files/<编号>/write，`get()` 是 GET /files/<编号>/snapshot，失败时抛带 code 的错误。 */
export const serviceTransport = ({ post, get, path, session = null, origin }) => ({
  write: async ({ text, ifMatch, writeId }) => fromReceipt(await post({ writes: [{ op: 'set', path, data: { text }, ifMatch }], session, origin, writeId }), path),
  snapshot: async () => fromSnapshot(await get(), path),
});

// 服务端回了这些就是「没写进去、原样重发也没用」；其余（断网、超时、服务正在收起）都当「不知道写没写」，原样重发。
const REFUSED = new Set(['invalid', 'too_large', 'log_failed', 'bad_file', 'locked', 'missing_document', 'not_found', 'forbidden', 'too_many_elements']);

/**
 * 发出去的那份（`sent`）比 `before` 改过、添过的每一行，现在那份（`now`）里都原样有着（同样的行不少于 `sent` 里的条数）。
 * 空行、分隔线、空的列表项这类别人随手就能写出一样的行当不了证据：改过的行里至少要有一行不是这样的（没写进去时那一行就找不到）。
 * 宁可漏认，不能错认成删字；剩下会认错的只有别人恰好写了一模一样的整行。
 */
function allThere(before, sent, now) {
  const bare = (text) => lines(text).map((line) => line.replace(/\n$/, ''));
  const tally = (list) => list.reduce((map, line) => map.set(line, (map.get(line) ?? 0) + 1), new Map());
  const old = bare(before);
  const next = bare(sent);
  const changed = diff(old, next).flatMap((hunk) => next.slice(hunk.bs, hunk.be));
  const have = tally(bare(now));
  const need = tally(next);
  const telling = (line) => (line.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 3;
  return changed.some(telling) && changed.every((line) => (have.get(line) ?? 0) >= need.get(line));
}

const realClock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle) };

/**
 * `editor`：{ text() → 现在的文字（只有 \n）, apply(changes, { actor }) 套远端改动、不进撤销, composing() → 输入法组字中, replace(from, to, insert) 当作人的改动 }。
 * `transport`：{ write({ text, ifMatch, writeId }) → { text, hash, seq, epoch }, snapshot() → 同样的形状 }。
 * `initial`：打开时读到的 { text, hash, seq, epoch }。`origin`：这一页的记号，和交给服务端的一样（认出自己写的那条事件）。
 * `onChange(state)`：状态或冲突变了。
 *
 * 用法：人改了字调 edited()；组字结束调 composed()；收到事件或重取的快照调 remote()；页面要藏起来调 flush()。
 */
export function createSync({ editor, transport, initial, origin, clock = realClock, idleMs = 800, maxMs = 5000, retryMs = 1000, retryMaxMs = 15_000, onChange = () => {} }) {
  const baseOf = (remote) => ({ text: remote.text, view: toEditor(remote.text), hash: remote.hash, seq: remote.seq, epoch: remote.epoch });
  let base = baseOf(initial);
  let flight = null; // 在途的写：{ writeId, text, ifMatch, tries }
  let unsure = null; // 发出去过、结果不明的那份原文（认不认得出它已经写进去了，409 时要用）
  let careful = false; // 下一次合并认不准自己的写进去没有：行内不拼接
  let pending = null; // 还没套进编辑器的远端版本
  let dirty = false; // 编辑器里的字可能比底稿新
  let dirtySince = null;
  let editedAt = 0;
  let urgent = false; // 409 之后：人没在打字就马上重交
  let timer = null;
  let retryTimer = null;
  let error = null;
  let stuck = 0; // 服务端没变却一直 409 的次数
  let count = 0;
  let disposed = false;
  let missing = false; // 文件没有了：不再交
  let checking = false; // 正在现取快照
  let checkAgain = false;
  let checkTimer = null;
  let conflicts = []; // { id, from, to, mine, theirs }，位置对着 seen
  let seen = base.view;
  let announced = '';

  const status = () => (missing ? 'missing' : error ? 'error' : flight?.tries > 0 ? 'offline' : flight ? 'saving' : dirty || pending ? 'unsaved' : 'saved');
  const state = () => ({ status: status(), error, conflicts: conflicts.map((one) => ({ ...one })) });
  const announce = () => {
    const now = `${status()}|${error?.code ?? ''}|${conflicts.map((one) => `${one.id}:${one.from}:${one.to}`).join(',')}`;
    if (now === announced) return;
    announced = now;
    onChange(state());
  };

  // 冲突标记跟着文字走。人自己改成了某一份、或整段删掉了，就算处理完。
  function remap(now) {
    if (conflicts.length > 0 && now !== seen) {
      const hunks = textHunks(seen, now);
      conflicts = conflicts.flatMap((one) => {
        const from = mapStart(hunks, one.from);
        const to = mapEnd(hunks, one.to);
        if (from >= to) return [];
        // 一边删一边改时结果里本来就只有改的那份，不能当成人选过了。
        const slice = now.slice(from, to).replace(/\n$/, '');
        const [mine, theirs] = [one.mine.replace(/\n$/, ''), one.theirs.replace(/\n$/, '')];
        if (mine !== '' && theirs !== '' && (slice === mine || slice === theirs)) return [];
        return [{ ...one, from, to }];
      });
    }
    seen = now;
  }

  function cancel() {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  }
  function schedule() {
    cancel();
    if (disposed || flight || missing || error || !dirty || editor.composing()) return;
    const now = clock.now();
    const due = urgent && now - editedAt >= idleMs ? now : Math.min(editedAt + idleMs, dirtySince + maxMs);
    const wait = Math.max(0, due - now) + (stuck > 0 ? Math.min(retryMaxMs, retryMs * 2 ** (stuck - 1)) : 0);
    timer = clock.setTimeout(() => {
      timer = null;
      submit();
      announce();
    }, wait);
  }
  function touch() {
    dirty = true;
    dirtySince ??= clock.now();
  }

  // 同一个纪元里序号不比 `than` 新的是旧消息。
  const stale = (remote, than) => than !== null && remote.epoch === than.epoch && remote.seq <= than.seq;

  // `now` 是刚取来的现状，纪元以它为准。
  function accept(now) {
    if (stale(now, base) || stale(now, pending)) return;
    pending = { ...now, actor: pending?.actor === 'agent' ? 'agent' : now.actor };
  }
  function queue(remote) {
    if (remote.epoch !== base.epoch) check();
    else accept(remote);
  }
  function check(tries = 0) {
    if (checking) return void (checkAgain = true);
    checking = true;
    transport.snapshot().then(
      (now) => {
        checking = false;
        if (disposed) return;
        accept(now);
        drain();
        if (checkAgain) {
          checkAgain = false;
          check();
        }
        announce();
      },
      () => {
        if (disposed) return;
        checkTimer = clock.setTimeout(() => {
          checkTimer = null;
          checking = false;
          check(tries + 1);
        }, Math.min(retryMaxMs, retryMs * 2 ** tries));
      },
    );
  }

  function drain() {
    if (disposed || !pending || flight || editor.composing()) return;
    const remote = pending;
    pending = null;
    if (remote.text === null) {
      missing = true;
      base = { ...base, seq: remote.seq, epoch: remote.epoch };
      return;
    }
    missing = false;
    const next = baseOf(remote);
    const local = editor.text();
    const merged = merge3(base.view, local, next.view, { words: !careful });
    careful = false;
    remap(local);
    if (merged.text !== local) {
      editor.apply(changesBetween(local, merged.text), { actor: remote.actor });
      remap(merged.text);
    }
    for (const one of merged.conflicts) {
      count += 1;
      // 整个落在新冲突里的旧标记并进新的这一处；只搭上一点的留着，免得那一半没有标记了。
      conflicts = conflicts.filter((old) => old.from < one.start || old.to > one.end);
      conflicts.push({ id: `${origin}:c${count}`, from: one.start, to: one.end, mine: one.mine, theirs: one.theirs });
    }
    base = next;
    dirty = false;
    if (merged.text !== next.view) touch();
    else dirtySince = null;
    schedule();
  }

  function settle() {
    flight = null;
    unsure = null;
    stuck = 0;
    if (retryTimer !== null) clock.clearTimeout(retryTimer);
    retryTimer = null;
  }

  // 自己的写落地了：`written` 是服务端现在那份（可能被规整过，如去掉开头的 BOM）。
  function landed(sent, written) {
    settle();
    const next = baseOf(written);
    if (written.text !== sent.text) {
      const local = editor.text();
      const merged = merge3(toEditor(sent.text), local, next.view);
      if (merged.text !== local) editor.apply(changesBetween(local, merged.text), { actor: 'person' });
      if (merged.text !== next.view) touch();
    }
    base = next;
    // 回执和攒着的那份不在一个纪元里：分不出先后，现取。（在途时底稿不动，所以回执的纪元只会和底稿一样或更新。）
    if (pending && pending.epoch !== base.epoch) {
      pending = null;
      check();
    } else if (pending && stale(pending, base)) pending = null;
    drain();
    schedule();
  }

  function send(sent) {
    transport.write({ text: sent.text, ifMatch: sent.ifMatch, writeId: sent.writeId }).then(
      (written) => {
        if (disposed || flight !== sent) return;
        landed(sent, written);
        announce();
      },
      (failure) => {
        if (disposed || flight !== sent) return;
        if (failure?.code === 'conflict') rebase(sent);
        else if (REFUSED.has(failure?.code)) {
          flight = null;
          error = { code: failure.code, message: failure.message };
          touch();
          drain();
        } else {
          unsure = sent.text;
          sent.tries += 1;
          retryTimer = clock.setTimeout(() => {
            retryTimer = null;
            if (flight === sent) send(sent);
          }, Math.min(retryMaxMs, retryMs * 2 ** (sent.tries - 1)));
        }
        announce();
      },
    );
  }

  // 409：取现在的那份。取到之前 flight 留着，远端事件照样攒着。
  function rebase(sent, tries = 0) {
    transport.snapshot().then(
      (now) => {
        if (disposed || flight !== sent) return;
        const unmoved = now.hash === base.hash && now.epoch === base.epoch;
        flight = null;
        // 纪元没换时，写进去过的同一个 writeId 一定认得出来，回 409 就是没写进去。换了（服务重启过）才要猜：
        // 发出去那份改过的行都原样在，就拿它当底稿；认不准时仍用旧底稿，但同一行两边都动过的不做行内拼接，
        // 两份都留并标出来——最多多出一份，不会少。
        if (unsure !== null && now.text !== null && now.epoch !== base.epoch) {
          if (allThere(base.view, toEditor(unsure), toEditor(now.text))) base = { ...base, text: unsure, view: toEditor(unsure) };
          else careful = true;
        }
        unsure = null;
        stuck = unmoved ? stuck + 1 : 0;
        urgent = true;
        touch();
        // 这份是刚取的：比底稿和攒着的都旧时不进队，攒着的那份照套。
        accept(now);
        drain();
        schedule();
        announce();
      },
      () => {
        if (disposed || flight !== sent) return;
        retryTimer = clock.setTimeout(() => {
          retryTimer = null;
          if (flight === sent) rebase(sent, tries + 1);
        }, Math.min(retryMaxMs, retryMs * 2 ** tries));
        announce();
      },
    );
  }

  function submit() {
    if (disposed || flight || missing || editor.composing()) return;
    drain();
    if (flight || !dirty) return;
    const text = fromEditor(base.text, editor.text());
    urgent = false;
    dirty = false;
    dirtySince = null;
    if (text === base.text) return;
    count += 1;
    flight = { writeId: `${origin}:${count}`, text, ifMatch: base.hash, tries: 0 };
    send(flight);
  }

  return {
    edited() {
      error = null;
      editedAt = clock.now();
      touch();
      schedule();
      announce();
    },
    composed() {
      drain();
      schedule();
      announce();
    },
    /** 事件或快照里的现状：{ text, hash, seq, epoch, origin?, actor? }。 */
    remote(remote) {
      if (disposed || !remote) return;
      // 自己那次写的事件先到了（回执丢了或还在路上）：就是落地了。
      if (flight && remote.origin === origin && remote.text === flight.text && remote.epoch === base.epoch && !stale(remote, base)) landed(flight, remote);
      else {
        queue(remote);
        drain();
      }
      announce();
    },
    /** 现在就交（页面要藏起来、要关了）；结果不明在等重发的也立刻发。 */
    flush() {
      cancel();
      if (flight && retryTimer !== null && flight.tries > 0) {
        clock.clearTimeout(retryTimer);
        retryTimer = null;
        send(flight);
      }
      submit();
      announce();
    },
    /** 冲突处留哪一份：'mine'（这份）或 'theirs'（那份）。当作人的一次改动，能撤销。 */
    resolve(id, side) {
      if (editor.composing()) return false;
      remap(editor.text());
      const one = conflicts.find((item) => item.id === id);
      if (!one) return false;
      conflicts = conflicts.filter((item) => item.id !== id);
      const slice = seen.slice(one.from, one.to);
      let keep = side === 'theirs' ? one.theirs : one.mine;
      if (slice.endsWith('\n') && keep !== '' && !keep.endsWith('\n')) keep += '\n';
      if (!slice.endsWith('\n')) keep = keep.replace(/\n$/, '');
      editor.replace(one.from, one.to, keep);
      remap(editor.text());
      this.edited();
      return true;
    },
    /** 现在各处冲突在编辑器里的位置。 */
    conflicts() {
      if (!editor.composing()) remap(editor.text());
      return conflicts.map((one) => ({ ...one }));
    },
    state,
    /** 底稿（服务端确认过的原文）。 */
    base: () => ({ text: base.text, hash: base.hash, seq: base.seq, epoch: base.epoch }),
    dispose() {
      disposed = true;
      cancel();
      if (retryTimer !== null) clock.clearTimeout(retryTimer);
      if (checkTimer !== null) clock.clearTimeout(checkTimer);
    },
  };
}
