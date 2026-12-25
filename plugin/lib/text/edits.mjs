// 局部替换和整份重写的核对与应用。纯函数。
//
// - 原文要恰好出现一次（重叠着出现两次也算两次）；几条都对着同一份旧文字找，不能重叠；有一条不行整批不做。
// - 换行符不挑：原文、新文写 \n 就行（读出来给人看的行本来就不带 \r）。对上了以后，没改到的行一个字节不动，
//   改了的行沿用原来那一行的换行符，多出来的行用周围用的那种。单独的 \r 后面接上了 \n 的，那个 \n 写成 \r（diff.mjs 的 abut）。
// - 回答里的 hunks 是实际改到的段（diff.mjs 的形状），原文里为了唯一而多带的上下文不算改到。
import { abut, diff, dominantEol, lines, textHunks } from './diff.mjs';
import { fuzzyFind } from './fuzzy.mjs';

export const BOM = '\uFEFF';
const SNIPPET = 200;

const normalized = (text) => text.replace(/\r\n/g, '\n');

// 把文字里的 \r\n 当 \n 看：回答看到的样子和「看到的第几个字 → 原文第几个字」。
function unify(text) {
  const joints = []; // 每个 \r\n 在 view 里的位置
  for (let i = text.indexOf('\r\n'); i >= 0; i = text.indexOf('\r\n', i + 2)) joints.push(i - joints.length);
  if (joints.length === 0) return { view: text, at: (position) => position };
  // 前面有几个 \r\n，就往后挪几个字。
  const at = (position) => {
    let low = 0;
    let high = joints.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (joints[mid] < position) low = mid + 1;
      else high = mid;
    }
    return position + low;
  };
  return { view: normalized(text), at };
}

const eolOf = (line) => (line.endsWith('\r\n') ? '\r\n' : line.endsWith('\n') ? '\n' : null);

/** 把 `original` 这一段换成 `replacement`（换行都写 \n）：相同的行原样留着，换掉的行沿用对应旧行的换行符，多出来的用 `eol`。 */
export function keepEols(original, replacement, eol) {
  const before = lines(original);
  const after = lines(replacement);
  const hunks = diff(before.map(normalized), after);
  const out = [];
  let last = ''; // 拼到现在的最后一个字：问整段的结尾会把它摊平一次，几万行就成了平方
  const add = (piece) => {
    const written = abut(last, piece);
    out.push(written);
    if (written !== '') last = written.at(-1);
  };
  let at = 0;
  for (const hunk of hunks) {
    add(before.slice(at, hunk.as).join(''));
    after.slice(hunk.bs, hunk.be).forEach((line, k) => {
      const old = hunk.as + k < hunk.ae ? eolOf(before[hunk.as + k]) : null;
      if (!line.endsWith('\n')) return add(line);
      if (line.length > 1) add(line.slice(0, -1));
      add(old ?? eol);
    });
    at = hunk.ae;
  }
  add(before.slice(at).join(''));
  return out.join('');
}

/** 位置在第几行（从 1 起）。 */
export function lineAt(text, position) {
  let line = 1;
  for (let at = text.indexOf('\n'); at >= 0 && at < position; at = text.indexOf('\n', at + 1)) line += 1;
  return line;
}

function occurrences(view, needle) {
  const found = [];
  for (let at = view.indexOf(needle); at >= 0 && found.length < 100; at = view.indexOf(needle, at + 1)) found.push(at);
  return found;
}

// 和原文最像的一段：{ line, text }；没有像样的回答 null。
function nearest(view, needle) {
  let [best] = fuzzyFind(view, needle, { maxRatio: 0.4 });
  if (!best) {
    // 太短、改得太碎时退到按行找：原文里最长的那一行在哪。
    const probe = needle.split('\n').map((line) => line.trim()).sort((a, b) => b.length - a.length)[0] ?? '';
    for (let size = probe.length; size >= 2 && !best; size = Math.floor(size / 2)) {
      const at = view.indexOf(probe.slice(0, size));
      if (at >= 0) best = { start: at, end: at + size };
    }
  }
  if (!best) return null;
  const from = view.lastIndexOf('\n', best.start - 1) + 1;
  const to = view.indexOf('\n', Math.max(best.start, best.end - 1));
  return { line: lineAt(view, best.start), text: view.slice(from, to < 0 ? view.length : to).slice(0, SNIPPET) };
}

// needle（已经规整过换行）在哪：恰好一处回答 { hit }，否则回答 { failure: { reason: not_found | ambiguous, … } }。
function seek(view, needle) {
  const hits = occurrences(view, needle);
  if (hits.length === 1) return { hit: hits[0] };
  if (hits.length > 1) return { failure: { reason: 'ambiguous', count: hits.length, lines: hits.slice(0, 10).map((hit) => lineAt(view, hit)) } };
  const near = nearest(view, needle);
  return { failure: { reason: 'not_found', ...(near ? { nearest: near } : {}) } };
}

/** 一处原文在哪（换行写法不一也认）：恰好一处回答 { start, end }，否则回答和 applyEdits 的失败项一样的 { reason, count?, lines?, nearest? }。 */
export function findOnce(text, snippet) {
  const { view, at } = unify(text);
  const needle = normalized(snippet);
  const { hit, failure } = seek(view, needle);
  return failure ?? { start: at(hit), end: at(hit + needle.length) };
}

/**
 * `changes`：[{ old, new }]。`usual`：文字里一个换行也没有时，多出来的行用的换行符。成功回答 { ok: true, text, hunks, spans }：
 * hunks 是逐字比出来的改动段，spans 是每一条替换在旧、新文字里的整段（真的只动了这些地方，不是比出来的）；
 * 失败回答 { ok: false, failures: [{ index（从 1 起）, reason: empty | same | not_found | ambiguous | overlap, count?, lines?, nearest?, with? }] }。
 */
export function applyEdits(text, changes, usual = '\n') {
  const { view, at } = unify(text);
  const failures = [];
  const found = [];
  changes.forEach((change, n) => {
    const index = n + 1;
    const needle = normalized(String(change.old ?? ''));
    const replacement = normalized(String(change.new ?? ''));
    if (needle === '') return void failures.push({ index, reason: 'empty' });
    if (needle === replacement) return void failures.push({ index, reason: 'same' });
    const { hit, failure } = seek(view, needle);
    if (failure) return void failures.push({ index, ...failure });
    found.push({ index, start: at(hit), end: at(hit + needle.length), replacement });
  });
  found.sort((a, b) => a.start - b.start);
  for (let i = 1; i < found.length; i += 1) {
    if (found[i].start < found[i - 1].end) failures.push({ index: found[i].index, reason: 'overlap', with: found[i - 1].index });
  }
  if (failures.length > 0) return { ok: false, failures: failures.sort((a, b) => a.index - b.index) };
  let out = '';
  let copied = 0;
  const hunks = [];
  const spans = [];
  // 没改到的一截照抄。开头的 \n 为了不和前面的 \r 凑成一行写成了 \r 的，也是改到了，接在前一段后面记上。
  const copy = (piece) => {
    const written = abut(out, piece);
    let turned = 0;
    while (written[turned] !== piece[turned]) turned += 1;
    if (turned > 0) {
      const [old, now, last] = [copied, out.length, hunks.at(-1)];
      if (last?.oldEnd === old && last.newEnd === now) [last.oldEnd, last.newEnd] = [old + turned, now + turned];
      else hunks.push({ oldStart: old, oldEnd: old + turned, newStart: now, newEnd: now + turned });
    }
    out += written;
  };
  for (const { start, end, replacement } of found) {
    const segment = text.slice(start, end);
    const lineEnd = text.indexOf('\n', start);
    const eol = dominantEol(segment) ?? (lineEnd > 0 && text[lineEnd - 1] === '\r' ? '\r\n' : null) ?? dominantEol(text) ?? usual;
    copy(text.slice(copied, start));
    const next = abut(out, keepEols(segment, replacement, eol));
    for (const hunk of textHunks(segment, next)) {
      hunks.push({ oldStart: start + hunk.oldStart, oldEnd: start + hunk.oldEnd, newStart: out.length + hunk.newStart, newEnd: out.length + hunk.newEnd });
    }
    spans.push({ oldStart: start, oldEnd: end, newStart: out.length, newEnd: out.length + next.length });
    out += next;
    copied = end;
  }
  copy(text.slice(copied));
  return { ok: true, text: out, hunks, spans };
}

/**
 * 整份重写成 `content`：开头的 BOM 照原样（有就留着、没有不添），原来末尾有换行而 `content` 没写的补上，没改到的行连换行符一个字节不动；`usual` 同上。
 * 回答 { text, hunks }。
 */
export function rewrite(text, content, usual = '\n') {
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  let next = normalized(content.startsWith(BOM) ? content.slice(1) : content);
  if (body.endsWith('\n') && next !== '' && !/[\r\n]$/.test(next)) next += '\n';
  const out = (text.startsWith(BOM) ? BOM : '') + keepEols(body, next, dominantEol(body) ?? usual);
  return { text: out, hunks: textHunks(text, out) };
}
