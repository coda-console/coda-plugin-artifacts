// 人在视图里打字、别人（助手、外部程序）同时改同一份文字时怎么不丢字（docs/plan-markdown.md 第 1 节的状态机）。
// 纯逻辑，不碰页面、不引 node: 模块：编辑器、网络、钟都从外面给。
//
// 记着三样：底稿（服务端确认过的整份文字和哈希）、在途的那一次写、攒着还没套进编辑器的远端版本。
// - 停手一小会儿（或攒得太久、页面要藏起来）把整份交上去，带底稿哈希。
// - 回执没回来（断网、超时）用同一个 writeId 原样重发：服务端认得，不会写两遍。编号跟版本记录落盘，服务端重启过也认得
//   （回现在的样子、带 recorded：这一份写进去过，之后可能又被别人改了）。
// - 409：取现在的那份，和本地三方合并，套进编辑器，换底稿，重交。
// - 远端版本：没有在途的写、也不在组字时，三方合并后只把改到的几段套进编辑器（不进人的撤销）。
// - 合不到一起的地方两边都留，记成一处「冲突」，等人点留哪份。两份各在哪跟着文字走：标出来之后人在哪一份里接着改、
//   助手又改了哪一份，留的都是那一份现在的样子。
// - 服务端重启后纪元换了。纪元分不出先后（迟到的旧回答也是「不一样」），所以纪元和底稿不同的消息不直接用：现取一份快照为准。
// - 409 就是那一批没写进去（写进去过的编号服务端一定认得），按旧底稿合并重交。服务端认不出的少数情形（版本记录丢了、
//   清空了，或写进去后没来得及写回就被外部改动顶掉）也走这条，合并只会偏向多出一份，不删字。
//
// 换行符：编辑器里只有 \n，原文件的 \r\n、\r 在这里进出时换算，没改到的行原样。哈希只用服务端给的，这里不算。
import { abut, diff, dominantEol, mapEnd, mapStart, textHunks, whole, wordwise } from './diff.mjs';
import { mergeInto } from './merge.mjs';
import { takeBack, undone } from './origin.mjs';

/** 原文 → 编辑器里的样子。和 CodeMirror、textarea 的切法一致（\r\n、\r、\n 都算换行）。 */
export const toEditor = (raw) => (raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw);

const splitLines = (text) => text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
const eolOf = (line) => /(\r\n|\r|\n)$/.exec(line)?.[0] ?? '';

/** 编辑器里的文字 → 写回去的原文：和底稿 `raw` 相同的行连换行符照旧，改了的行沿用原来那一行的，多出来的用底稿里最多的那种。
 * 上一行以单独的 \r 结尾、接着是只有 \n 的空行时，空行的换行写成 \r，不然两行读回来是一行。
 * `usual`：底稿里一个换行也没有时（整份删空过）用的，是这份文件以前的那种。 */
export function fromEditor(raw, text, usual = '\n') {
  if (!raw.includes('\n') && !raw.includes('\r')) return usual === '\n' ? text : text.replace(/\n/g, usual);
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
    out += abut(out, before.slice(at, hunk.as).join(''));
    after.slice(hunk.bs, hunk.be).forEach((line, k) => {
      out += abut(out, line.endsWith('\n') ? line.slice(0, -1) + ((hunk.as + k < hunk.ae && eolOf(before[hunk.as + k])) || common) : line);
    });
    at = hunk.ae;
  }
  return out + abut(out, before.slice(at).join(''));
}

/** 两份文字之间要做的改动：[{ from, to, insert }]，坐标都是旧文字的，从前到后、互不重叠。 */
export const changesBetween = (before, after) => textHunks(before, after).map((hunk) => ({ from: hunk.oldStart, to: hunk.oldEnd, insert: after.slice(hunk.newStart, hunk.newEnd) }));

// 和 changesBetween 一样，但只比头尾相同的部分去掉之后剩下的那一截：每打一个字都要算，文字可能很长。剩下的还很长就整截算一处。
const isLow = (code) => code >= 0xdc00 && code <= 0xdfff;
const WINDOW = 20_000;
export function spliceBetween(before, after) {
  const most = Math.min(before.length, after.length);
  let from = 0;
  while (from < most && before.charCodeAt(from) === after.charCodeAt(from)) from += 1;
  if (from > 0 && (isLow(before.charCodeAt(from)) || isLow(after.charCodeAt(from)))) from -= 1; // 不从一个字中间切开
  let tail = 0;
  while (tail < most - from && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail += 1;
  if (tail > 0 && isLow(before.charCodeAt(before.length - tail))) tail -= 1;
  const [old, now] = [before.slice(from, before.length - tail), after.slice(from, after.length - tail)];
  if (old === '' && now === '') return [];
  if (old === '' || now === '' || old.length + now.length > WINDOW) return [{ from, to: from + old.length, insert: now }];
  return changesBetween(old, now).map((one) => ({ from: from + one.from, to: from + one.to, insert: one.insert }));
}
/** 把上面那种改动套上去。 */
export const applyChanges = (text, changes) => changes.toReversed().reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text);

/** 上面那种改动 → 对照用的段（diff.mjs 的 hunks）。 */
// 采纳那一步按字怎么退、怎么放回（撤销历史按位置记，别处改过那几处之后不作数，见 editor.step）。它改的几处都按整个数、整个词算：
// `30` 改成 `60` 之后别处又动了其中一个字、或把它接长了，这个数就不是采纳写的那个了，不能只把 `6` 换回 `3`。`whole`：照位置认时用的
// 同一个切法。
// `part`：后来才补上的那一步（不知道写没写成的）自己没有记下位置，整次认不出时只换还认得出的几处。
export const turnsOf = (before, after) => {
  const [on, off] = [{ before, after }, { before: after, after: before }];
  return { back: (now) => undone(on, now), forth: (now) => undone(off, now), between: (from, to) => wordwise(from, changesBetween(from, to)), part: (now) => takeBack(on, now), whole };
};

const hunksOf = (changes) => {
  let shift = 0;
  return changes.map(({ from, to, insert }) => {
    const newStart = from + shift;
    shift += insert.length - (to - from);
    return { oldStart: from, oldEnd: to, newStart, newEnd: newStart + insert.length };
  });
};

// 服务端回答的形状 → 这里用的 { text, hash, seq, epoch, version? }。`path` 是那份文字在缓冲区里的文档路径；文件删掉了 text 为 null。
// version 是模块给的、这份文字的版本号，按依据提交（采纳面板）时要；模块不给就没有这个键。
// 按版本记录认出的重发（recorded），回执里的 version 是当初写成的那一版，正文却是现在的：它是第几版看 current，没给就算不知道。
const versioned = ({ version }) => (Number.isInteger(version) ? { version } : {});
export function fromSnapshot(snapshot, path) {
  const document = snapshot.documents.find((one) => one.path === path);
  return { text: document?.data?.text ?? null, hash: document?.sha256 ?? null, seq: snapshot.seq, epoch: snapshot.epoch, ...versioned(snapshot) };
}
export const fromReceipt = (receipt, path) => ({ text: receipt.documents[path]?.text ?? null, hash: receipt.hashes[path] ?? null, seq: receipt.seq, epoch: receipt.epoch, ...versioned(receipt.recorded ? { version: receipt.current } : receipt), ...(receipt.recorded ? { recorded: true } : {}) });
/** change 事件里没改到这份文字的回答 null。 */
export function fromEvent(event, path) {
  if (event.type !== 'change' || !(path in event.changes)) return null;
  return { text: event.changes[path]?.text ?? null, hash: event.hashes[path] ?? null, seq: event.seq, epoch: event.epoch, origin: event.origin, actor: event.actor, ...(event.missed ? { missed: true } : {}), ...versioned(event) };
}

/** 照服务接口包出 transport。`post(body)` 是 POST /files/<编号>/write，`get()` 是 GET /files/<编号>/snapshot，失败时抛带 code 的错误。 */
export const serviceTransport = ({ post, get, path, session = null, origin }) => ({
  write: async ({ text, ifMatch, writeId }) => fromReceipt(await post({ writes: [{ op: 'set', path, data: { text }, ifMatch }], session, origin, writeId }), path),
  snapshot: async () => fromSnapshot(await get(), path),
});

// 服务端回了这些就是「没写进去、原样重发也没用」；其余（断网、超时、服务正在收起）都当「不知道写没写」，原样重发。
const REFUSED = new Set(['invalid', 'too_large', 'log_failed', 'bad_file', 'locked', 'missing_document', 'not_found', 'forbidden', 'too_many_elements']);

const realClock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle) };

/**
 * `editor`：{ text() → 现在的文字（只有 \n）, apply(changes, { actor, missed? }) 套远端改动、不进撤销（missed：没连上时错过、现在补来的）, composing() → 输入法组字中, replace(from, to, insert) 当作人的改动,
 *   holding?(on) 提交开始和结束（这中间人打的字先不交）,
 *   step(changes, own, result, turns) 把已经写进文件的改动当作人的一步套进去（能撤销、不算新打的字；采纳面板用）：`changes` 对着现在的字，
 *     `own` 对着提交开始时的字，`result` 是套完应有的字；编辑器办得到时把这一步放回提交开始的位置。`turns`：按字认撤销、重做
 *     这一步应当得到什么字：`turns.back(撤销前的字)`、`turns.forth(重做前的字)`，改到的几处被别处动过的回答 null；
 *     `turns.between(甲, 乙)` 是甲到乙的改动,
 *   keep(there, top) 写没写成、写进去的字到没到还没记下时占一步撤销的位置（提交还按着的放在提交开始处，`top` 的放在最上面），
 *     回答 { fill(turns), drop() }；`there()`：那次的改动此刻是不是可能已经看得见了（看得见起撤销停在这一步上等）,
 *   recheck?() `there` 的回答可能变了 }。
 * `transport`：{ write({ text, ifMatch, writeId }) → { text, hash, seq, epoch }, snapshot() → 同样的形状 }。
 * `initial`：打开时读到的 { text, hash, seq, epoch }。`origin`：这一页的记号，和交给服务端的一样（认出自己写的那条事件）。
 * 写入编号另带一段随机字：服务端重启后还认编号，同一个 `origin` 重开一次也不能撞上以前的。
 * `onChange(state)`：状态、冲突或 `caughtUp()` 变了。
 * `onLanded(writeId, remote)`：在途（或没得到回答、等着重发）的那次写，回答还没来，事件流里先认出它落地了；不会再为它发请求。
 *
 * 用法：人改了字调 edited()；组字结束调 composed()；收到事件或重取的快照调 remote()；页面要藏起来调 flush()。
 */
export function createSync({ editor, transport, initial, origin, clock = realClock, idleMs = 800, maxMs = 5000, retryMs = 1000, retryMaxMs = 15_000, onChange = () => {}, onLanded = () => {} }) {
  const baseOf = (remote) => ({ text: remote.text, view: toEditor(remote.text), hash: remote.hash, seq: remote.seq, epoch: remote.epoch, ...versioned(remote) });
  let base = baseOf(initial);
  let flight = null; // 在途的写：{ writeId, text, ifMatch, tries }
  const prefix = `${origin}:${Math.random().toString(36).slice(2, 8)}:`; // 写入编号的前半：这一页的记号加一段随机字
  let pending = null; // 还没套进编辑器的远端版本
  let dirty = false; // 编辑器里的字可能比底稿新
  let dirtySince = null;
  let editedAt = 0;
  let urgent = false; // 409 之后：人没在打字就马上重交
  let timer = null;
  let retryTimer = null;
  let error = null; // 没收下的那次：{ code, message, length（那份有多长） }
  let stuck = 0; // 服务端没变却一直 409 的次数
  let count = 0; // 冲突的编号
  let writes = 0; // 写入编号用到几号了
  let disposed = false;
  let missing = false; // 文件没有了：不再交
  let checking = false; // 正在现取快照
  let checkAgain = false;
  let checkTimer = null;
  let conflicts = []; // { id, sides, from, split, to }，位置对着 seen：两份挨着放，sides 是先后；一边是删掉的就只有另一份，split 为 null
  let usual = dominantEol(initial.text ?? '') ?? '\n'; // 这份文件用的换行符，删空了也记着
  let seen = base.view;
  let announced = '';
  let held = null; // 采纳提交期间攒下的远端现状（先到先放）；这期间不交、不合

  const status = () => (missing ? 'missing' : error ? 'error' : flight?.tries > 0 ? 'offline' : flight ? 'saving' : dirty || pending ? 'unsaved' : 'saved');
  // 交出去的样子：mine、theirs 是现在的字（删掉的那一份是空串），parts 是两份各在哪（不含末尾的换行）。
  const shown = ({ id, sides, from, split, to }) => {
    const ranges = split === null ? [[from, to]] : [[from, split], [split, to]];
    const parts = ranges.map(([start, end], k) => ({ side: sides[k], from: start, to: seen[end - 1] === '\n' ? end - 1 : end }));
    const text = (side) => (sides.includes(side) ? seen.slice(...ranges[sides.indexOf(side)]) : '');
    return { id, from, to, mine: text('mine'), theirs: text('theirs'), parts };
  };
  const state = () => ({ status: status(), error, conflicts: conflicts.map(shown) });
  const announce = () => {
    const now = `${status()}|${caughtUp()}|${error?.code ?? ''}|${conflicts.map((one) => `${one.id}:${one.from}:${one.split}:${one.to}`).join(',')}`;
    if (now === announced) return;
    announced = now;
    onChange(state());
  };

  // 冲突里的一个位置到了新文字的哪里：回答 [lo, hi]。没人在这里动过时两个一样；正好插在这里的，是插进来的那一段；
  // 换掉的段盖过了它（inserted 为 false），是换上的那一段。
  const edge = (hunks, at) => {
    const ends = [mapEnd(hunks, at), mapStart(hunks, at)];
    return { lo: Math.min(...ends), hi: Math.max(...ends), inserted: hunks.some((hunk) => hunk.oldStart === at && hunk.oldEnd === at) };
  };
  // 插在一行开头的字算这一行的，插进来的整行算上面的。
  const lineStart = (now, { lo, hi }) => Math.max(lo, now.lastIndexOf('\n', hi - 1) + 1);
  // 冲突标记跟着文字走。人（或助手）删掉了其中一份、或整段删掉了，就算处理完。
  // `theirs`：别处的改动套进来时给它确切的几处。它把冲突的头、尾、两份的分界换得不在行的边上了（整份恢复、整份重写），就不再有「两份」可选：
  // 字都留在文里，标记去掉，免得选一份时截断一行。
  function remap(now, theirs = null) {
    if (conflicts.length > 0 && now !== seen) {
      const hunks = theirs ? hunksOf(theirs) : textHunks(seen, now);
      conflicts = conflicts.flatMap((one) => {
        const [start, middle, end] = [one.from, one.split, one.to].map((at) => (at === null ? null : edge(hunks, at)));
        const from = start.inserted ? lineStart(now, start) : mapStart(hunks, one.from);
        let to = mapEnd(hunks, one.to);
        // 冲突在文末、最后一行没有换行：接着打的字是这一行的。
        if (end.inserted && seen[one.to - 1] !== '\n') to += /^[^\n]*/.exec(now.slice(end.lo, end.hi))[0].length;
        // 连着几个换行里删掉一个，说不清删的是哪一个：末尾正好停在一行的字后面，就把这一行的换行也算进来。
        if (to > from && now[to - 1] !== '\n' && now[to] === '\n') to += 1;
        const split = middle && Math.min(to, Math.max(from, lineStart(now, middle)));
        const parts = split === null ? [now.slice(from, to)] : [now.slice(from, split), now.slice(split, to)];
        // 在一行开头；或者至少在一行的头尾，没落到字中间。
        const onEdge = [(text, at) => at === 0 || at === text.length || text[at - 1] === '\n'];
        onEdge.push((text, at) => onEdge[0](text, at) || text[at] === '\n');
        const torn = theirs !== null && [[one.from, from], [one.split, split], [one.to, to]].some(([was, at]) => was !== null && onEdge.some((good) => good(seen, was) && !good(now, at)));
        return torn || parts.some((part) => part.trim() === '') ? [] : [{ ...one, from, split, to }];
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
    if (disposed || held || flight || missing || error || !dirty || editor.composing()) return;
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
    // 攒成一份的几次里有一次是补来的，就都算：分不出哪几行是正在改的。
    pending = { ...now, actor: pending?.actor === 'agent' ? 'agent' : now.actor, ...(pending?.missed ? { missed: true } : {}) };
  }
  function queue(remote) {
    if (remote.epoch !== base.epoch) check();
    else accept(remote);
  }
  function check(tries = 0) {
    if (checking) return void (checkAgain = true);
    checking = true;
    const known = () => (pending ?? base).epoch;
    const asked = known();
    transport.snapshot().then(
      (now) => {
        checking = false;
        if (disposed) return;
        // 请求在路上时纪元换过、回答又和新的对不上：可能是重启前那个服务迟到的回答，当现状用会把内容倒回去。重取。
        if (known() !== asked && now.epoch !== known()) return void check();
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
    if (disposed || held || !pending || flight || editor.composing()) return;
    const remote = pending;
    pending = null;
    if (remote.text === null) {
      missing = true;
      base = { ...base, seq: remote.seq, epoch: remote.epoch };
      return;
    }
    missing = false;
    absorb(remote, (changes) => editor.apply(changes, { actor: remote.actor, ...(remote.missed ? { missed: true } : {}) }));
    schedule();
  }

  // 把一份远端现状和编辑器里的字合起来：改到的几段交给 `put` 套进编辑器，合不到一起的记成冲突，底稿换成它。
  function absorb(remote, put) {
    const next = baseOf(remote);
    usual = dominantEol(next.text) ?? usual;
    const local = editor.text();
    const merged = mergeInto(base.view, local, next.view);
    remap(local);
    if (merged.text !== local) {
      // 第二、三个是给「当作人的一步套进去」用的：改动在底稿上是什么样、套完是什么字（见 port.step）。
      put(merged.changes, changesBetween(base.view, next.view), merged.text);
      remap(merged.text, merged.changes);
    }
    for (const one of merged.conflicts) {
      const sides = (one.mine <= one.theirs ? ['mine', 'theirs'] : ['theirs', 'mine']).filter((side) => one[side].trim() !== '');
      if (sides.length === 0) continue; // 两边都只剩空行，没有可选的
      count += 1;
      // 整个落在新冲突里的旧标记并进新的这一处；只搭上一点的留着，免得那一半没有标记了。
      conflicts = conflicts.filter((old) => old.from < one.start || old.to > one.end);
      conflicts.push({ id: `${origin}:c${count}`, sides, from: one.start, split: sides.length === 2 ? one.end - one[sides[1]].length : null, to: one.end });
    }
    base = next;
    dirty = false;
    // 拒收过的不趁别处改了就再交；别处删短了，或者合完没有要交的了，才不算拒收（多半是超过大小上限，不能等人再打字）。
    if (merged.text !== next.view) {
      touch();
      if (error && merged.text.length < error.length) error = null;
    } else {
      dirtySince = null;
      error = null;
    }
  }

  function settle() {
    flight = null;
    stuck = 0;
    if (retryTimer !== null) clock.clearTimeout(retryTimer);
    retryTimer = null;
  }

  // 服务端说这个编号的那一批写进去过（它重启过）：发出去那份就是底稿，回来的现状当别人的改动合进来。
  // 现状可能在那之后又被改过，所以和平时一样走 drain（组字中先攒着、合不上的标冲突）。
  function recorded(sent, now) {
    settle();
    base = baseOf({ text: sent.text, hash: null, seq: -1, epoch: now.epoch });
    // 和攒着的那份不在一个纪元里：分不出先后，现取（同 landed）。
    if (pending && pending.epoch !== now.epoch) {
      pending = null;
      check();
    }
    accept(now);
    drain();
    schedule();
  }

  // 自己的写落地了：`written` 是服务端现在那份（可能被规整过，如去掉开头的 BOM）。
  function landed(sent, written) {
    settle();
    const next = baseOf(written);
    if (written.text !== sent.text) {
      const local = editor.text();
      const merged = mergeInto(toEditor(sent.text), local, next.view);
      if (merged.text !== local) editor.apply(merged.changes, { actor: 'person' });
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
        if (written.recorded) recorded(sent, written);
        else landed(sent, written);
        announce();
      },
      (failure) => {
        if (disposed || flight !== sent) return;
        if (failure?.code === 'conflict') rebase(sent);
        else if (REFUSED.has(failure?.code)) {
          flight = null;
          error = { code: failure.code, message: failure.message, length: toEditor(sent.text).length };
          touch();
          drain();
        } else {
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
    if (disposed || held || flight || missing || editor.composing()) return;
    drain();
    if (flight || !dirty) return;
    error = null; // 再交一次，收不收以这次的回答为准
    const text = fromEditor(base.text, editor.text(), usual);
    urgent = false;
    dirty = false;
    dirtySince = null;
    if (text === base.text) return;
    writes += 1;
    flight = { writeId: `${prefix}${writes}`, text, ifMatch: base.hash, tries: 0 };
    send(flight);
  }

  /** 没有还没交、没合进来、没问清的东西：编辑器里的字就是底稿。比状态里的「已保存」严（纪元对不上、正在现取时不算）。 */
  const caughtUp = () => !disposed && !held && !missing && !error && !dirty && !flight && !pending && !checking && !editor.composing();

  // 写没写成还没记下的采纳在撤销历史里占一步：查清写成了 fill(写进去的整份原文)，没写成 drop()。`before`：它写在哪份字上；
  // `there`、`top` 见 port.keep。
  function reserve(before, there, top) {
    const place = editor.keep?.(there, top);
    return { fill: (written) => place?.fill(turnsOf(before, toEditor(written))), drop: () => place?.drop() };
  }

  // 攒着的远端现状按到达的先后放进来。
  function resume(list) {
    held = null;
    for (const remote of list) queue(remote);
    drain();
    schedule();
    announce();
  }

  return {
    caughtUp,
    /** 编辑器里这份写回去会是什么原文。 */
    raw: () => fromEditor(base.text, editor.text(), usual),
    /** 面板算出来的整份原文：底稿里一个换行也没有时，算法看不出这份文件用哪种，换成以前的那种。 */
    lined: (text) => (usual === '\n' || dominantEol(base.text) !== null ? text : toEditor(text).replace(/\n/g, usual)),
    /** 查过说没写进去、正文后来越过了它的依据：撤销的位置占在最上面。`before`：它写在哪份原文上。 */
    keep: (before, there) => reserve(toEditor(before), there, true),
    /**
     * 按依据提交（采纳面板）期间：不交人的字、不合远端。没同步完时回答 null。回答 { adopt(写进去的整份原文), release() }，
     * 两个都只算第一次：adopt 在攒下的现状里找到自己这一版，当作人的一步套进编辑器（提交期间打的字照样合进去），回答 true；
     * 找不到（它还没到，或被规整过）就和 release 一样照别人的改动合，回答 false。
     */
    hold() {
      if (!caughtUp()) return null;
      cancel();
      const list = [];
      held = list;
      editor.holding?.(true);
      announce();
      return {
        /** 写进去的那一版到了没有（攒着的里面有没有）。 */
        has: (written) => held === list && list.some((remote) => remote.text === written),
        adopt(written) {
          if (held !== list) return false;
          const at = list.findIndex((remote) => remote.text === written);
          if (at < 0) {
            editor.holding?.(false);
            resume(list);
            return false;
          }
          const turns = turnsOf(base.view, toEditor(written));
          absorb(list[at], (changes, own, result) => editor.step(wordwise(editor.text(), changes), wordwise(base.view, own), result, turns));
          editor.holding?.(false);
          resume(list.slice(at + 1));
          return true;
        },
        release() {
          if (held !== list) return;
          editor.holding?.(false);
          resume(list);
        },
        /** 回答丢到了总时限，或写进去的那一版还没到：撤销的位置占在提交开始处，别的放开（打的字照常交，别处的照常合）。已经放开的回答 null。 */
        keep(there) {
          if (held !== list) return null;
          const place = reserve(base.view, there);
          editor.holding?.(false);
          resume(list);
          return place;
        },
      };
    },
    edited() {
      error = null;
      editedAt = clock.now();
      touch();
      schedule();
      // 冲突可能就是这一下处理完的（整段删掉了）：说出去的数要跟上。
      if (conflicts.length > 0 && !editor.composing()) remap(editor.text());
      announce();
    },
    composed() {
      drain();
      schedule();
      announce();
    },
    /** 事件或快照里的现状：{ text, hash, seq, epoch, origin?, actor?, missed? }。 */
    remote(remote) {
      if (disposed || !remote) return;
      if (held) return void held.push(remote);
      // 自己那次写的事件先到了（回执丢了或还在路上）：就是落地了。
      if (flight && remote.origin === origin && remote.text === flight.text && remote.epoch === base.epoch && !stale(remote, base)) {
        onLanded(flight.writeId, remote);
        landed(flight, remote);
      } else {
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
    /** 冲突处留哪一份：'mine'（这份）或 'theirs'（那份），留的是它现在的样子。当作人的一次改动，能撤销；只有一份又留下它时文字不变。 */
    resolve(id, side) {
      if (editor.composing()) return false;
      remap(editor.text());
      const one = conflicts.find((item) => item.id === id);
      if (!one) return false;
      conflicts = conflicts.filter((item) => item.id !== id);
      // 只删掉不要的那一份：留下的字没动过，指着它的批注、它里面的撤销都还对得上。
      const { from, split, to, sides } = one;
      if (!sides.includes(side)) editor.replace(from, to, '');
      else if (split !== null && side === sides[1]) editor.replace(from, split, '');
      else if (split !== null) {
        const [first, last] = [seen[split - 1], seen[to - 1]].map((char) => char === '\n');
        editor.replace(first && !last ? split - 1 : split, to, last && !first ? '\n' : '');
      } else {
        announce();
        return true;
      }
      remap(editor.text());
      this.edited();
      return true;
    },
    /** 现在各处冲突在编辑器里的位置。 */
    conflicts() {
      if (!editor.composing()) remap(editor.text());
      return conflicts.map(shown);
    },
    state,
    /**
     * 还没确认写进去的改动，留底用（没有就是 null）：{ prefix, last, hash, version?, steps }。hash、version 是底稿的；
     * steps 从底稿起一步接一步：在途的那次、之后打的字，各是 { after, changes }，changes 对着上一步的字（只有 \n）；
     * 这一步的写入编号是 `${prefix}${n}`，n 大于 after。
     */
    unsent() {
      const now = editor.text();
      const steps = [];
      let view = base.view;
      if (flight) {
        const sent = toEditor(flight.text);
        flight.changes ??= spliceBetween(view, sent);
        steps.push({ after: writes - 1, changes: flight.changes });
        view = sent;
      }
      if (now !== view) steps.push({ after: writes, changes: spliceBetween(view, now) });
      return steps.length > 0 ? { prefix, last: writes, hash: base.hash, ...versioned(base), steps } : null;
    },
    /** 底稿（服务端确认过的原文）。 */
    base: () => ({ text: base.text, hash: base.hash, seq: base.seq, epoch: base.epoch, ...versioned(base) }),
    dispose() {
      disposed = true;
      cancel();
      if (retryTimer !== null) clock.clearTimeout(retryTimer);
      if (checkTimer !== null) clock.clearTimeout(checkTimer);
    },
  };
}
