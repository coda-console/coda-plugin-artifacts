// Markdown 的现成算法（docs/runtime.md 第 4.2 节的 kit），用法见 docs/plan-markdown.md 第 5 节。
// markdownKit 是一个自成一体的函数：它的源码原样送进 Worker（sandbox.mjs 的 workerSource），里面不能引用函数外的任何东西。
// 所以认标题的那几行和 formats/markdown.mjs 的 headings 各写一份，test/proposal-markdown.test.mjs 核对两份认得一样。
//
// 改的方法回答一组 writes（和 write 工具的写法一样，不带 ifMatch）：和原文一样时是 []，否则是一条把整份文字换掉的 update。
// 整份文字只有一个路径，两条这样的 update 直接拼在一起，后一条会盖掉前一条。所以每组改动另记着「对哪份文字、改了哪几处」
// （下面的 notes），merge 按处合并；压在一起而没有确定答案的，报错，不猜。
//
// 定位一律按原文或标题，不按行号、下标：人改过、或采纳过之后再算，行号早就不是那一行了。
export function markdownKit(artifact, inherited) {
  const PATH = 'text/body';
  const docs = artifact?.docs ?? {};
  const doc = docs instanceof Map ? docs.get(PATH) : docs[PATH];
  const now = typeof doc?.text === 'string' ? doc.text : '';
  // root：最早那份文字（回答的改动是对它说的）；covers：now 里已经并进去的那几组改动；notes：改动 → 记录。
  const { root, covers, notes } = inherited ?? { root: now, covers: new Set(), notes: new WeakMap() };

  const clamp = (value, min, max) => Math.min(max, Math.max(min, typeof value === 'number' && Number.isFinite(value) ? value : min));
  const brief = (words) => (words.length > 30 ? `${words.slice(0, 30)}…` : words).replace(/\r?\n/g, '↵');

  // ---- 按行看 ----

  // 每行 { start, end（内容到哪，不含换行符）, next（下一行从哪起）, text, blank }。
  const rows = [];
  for (let start = 0; start < now.length;) {
    const feed = now.indexOf('\n', start);
    const next = feed < 0 ? now.length : feed + 1;
    const end = feed < 0 ? now.length : feed > start && now[feed - 1] === '\r' ? feed - 1 : feed;
    const text = now.slice(start, end);
    rows.push({ start, end, next, text, blank: /^[ \t]*$/.test(text) });
    start = next;
  }
  const rowAt = (position) => {
    let low = 0;
    let high = rows.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (rows[middle].start <= position) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  const eol = (() => {
    const crlf = now.split('\r\n').length - 1;
    return crlf * 2 > now.split('\n').length - 1 ? '\r\n' : '\n';
  })();

  // 开头的元数据块占几行；标题 { row, last（标题占到哪一行）, level, title, setext }；哪些行在代码块里。
  const marks = (() => {
    const titles = [];
    const fenced = [];
    let fence = null;
    let front = rows.length > 0 && rows[0].text === '---';
    let frontRows = front ? rows.length : 0;
    rows.forEach(({ text }, n) => {
      if (front) {
        if (n > 0 && (text === '---' || text === '...')) {
          front = false;
          frontRows = n + 1;
        }
      } else if (fence) {
        fenced[n] = true;
        if (text.trimStart().startsWith(fence) && text.trim().replace(/^(`+|~+)/, '') === '') fence = null;
      } else {
        const open = /^ {0,3}(`{3,}|~{3,})/.exec(text);
        const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(text);
        const under = /^ {0,3}(=+|-+)[ \t]*$/.exec(rows[n + 1]?.text ?? '');
        if (open) {
          fence = open[1];
          fenced[n] = true;
        } else if (atx) titles.push({ row: n, last: n, level: atx[1].length, title: (atx[2] ?? '').trim(), setext: false });
        else if (under && /^ {0,3}[^\s#>\-*+|`~\d]/.test(text)) titles.push({ row: n, last: n + 1, level: under[1][0] === '=' ? 1 : 2, title: text.trim(), setext: true });
      }
    });
    return { titles, fenced, frontRows };
  })();

  // 段落：连着的非空行。标题自成一段；代码块里的空行不分段；元数据块不算。
  const blocks = (() => {
    const heading = new Map(marks.titles.map((one) => [one.row, one]));
    const found = [];
    let open = null;
    const close = () => {
      if (open) found.push(open);
      open = null;
    };
    for (let n = marks.frontRows; n < rows.length; n += 1) {
      const title = heading.get(n);
      if (title) {
        close();
        found.push({ from: n, to: title.last, heading: true });
        n = title.last;
      } else if (rows[n].blank && !marks.fenced[n]) close();
      else if (open) open.to = n;
      else open = { from: n, to: n, heading: false };
    }
    close();
    return found;
  })();
  const textOf = (block) => now.slice(rows[block.from].start, rows[block.to].end);

  // 一节：标题起，到下一个同级或更高的标题之前（行号，不含 end）。
  const sections = marks.titles.map((title, index) => {
    const after = marks.titles.slice(index + 1).find((one) => one.level <= title.level);
    return { ...title, index, end: after ? after.row : rows.length };
  });
  const parentOf = (section) => sections.slice(0, section.index).reverse().find((one) => one.level < section.level && one.end >= section.end) ?? null;
  const within = (section) => ({ start: rows[section.row].start, end: section.end < rows.length ? rows[section.end].start : now.length });

  const node = (section) => ({
    title: section?.title ?? null,
    level: section?.level ?? 0,
    line: section ? section.row + 1 : 1,
    // 只是这一节自己的段落：到第一个子标题为止。
    paragraphs: (() => {
      const from = section ? section.last + 1 : marks.frontRows;
      const next = sections.find((one) => one.row >= from);
      const to = next ? next.row : rows.length;
      return blocks.filter((block) => !block.heading && block.from >= from && block.from < to).map(textOf);
    })(),
    children: sections.filter((one) => parentOf(one) === section).map(node),
  });

  // 按标题找一节。`key`：标题的文字，或从外到里的几层 ['本周进展', '风险']。
  const match = (key) => {
    const path = [key].flat();
    return sections.filter((section) => {
      if (section.title !== path.at(-1)) return false;
      let outer = parentOf(section);
      for (let i = path.length - 2; i >= 0; i -= 1) {
        while (outer && outer.title !== path[i]) outer = parentOf(outer);
        if (!outer) return false;
        outer = parentOf(outer);
      }
      return true;
    });
  };
  const sectionOf = (key, { optional = false } = {}) => {
    const found = match(key);
    const said = [key].flat().join('／');
    if (found.length === 0 && optional) return null;
    if (found.length === 0) throw new Error(`没有「${said}」这个标题（现有：${sections.map((one) => one.title).join('、') || '一个标题也没有'}）`);
    if (found.length > 1) throw new Error(`标题「${said}」有 ${found.length} 个（第 ${found.map((one) => one.row + 1).join('、')} 行）：带上外层标题，写成 ['外层', '${[key].flat().at(-1)}']`);
    return found[0];
  };

  // ---- 按原文找 ----

  // 换行写法不一（CRLF、LF）也找得到：在只有 \n 的样子上找，position[i] 是第 i 个字在原文里的位置。
  const [view, position] = (() => {
    if (!now.includes('\r\n')) return [now, null];
    let out = '';
    const at = [];
    for (let i = 0; i < now.length; i += 1) {
      at.push(i);
      if (now[i] === '\r' && now[i + 1] === '\n') i += 1;
      out += now[i];
    }
    at.push(now.length);
    return [out, at];
  })();
  const raw = (i) => (position ? position[i] : i);

  // 一处原文：一个字符串，或几种说法（数组，或 { 名字: 说法 }），认现在文里有的那一种。
  const variantsOf = (place) => {
    const list = typeof place === 'string' ? [place] : Array.isArray(place) ? place : typeof place === 'object' && place !== null ? Object.values(place) : [];
    if (list.length === 0 || !list.every((one) => typeof one === 'string' && one !== '')) throw new Error('原文要是非空字符串，或几种说法组成的数组、对象');
    return [...new Set(list.map((one) => one.replace(/\r\n/g, '\n')))];
  };
  const hits = (place) => {
    const found = [];
    for (const variant of variantsOf(place)) {
      for (let at = view.indexOf(variant); at >= 0 && found.length < 200; at = view.indexOf(variant, at + 1)) found.push({ from: at, to: at + variant.length });
    }
    // 整个落在另一种说法里面的不算另一处（「发布」在「完成发布」里）。
    return found.filter((one) => !found.some((other) => other !== one && other.from <= one.from && other.to >= one.to && other.to - other.from > one.to - one.from));
  };
  /** 恰好一处时回答 { start, end }；一处也没有回答 null；不止一处报错。 */
  const locate = (place) => {
    const found = hits(place);
    if (found.length === 0) return null;
    if (found.length > 1) {
      const lines = found.slice(0, 5).map((one) => rowAt(raw(one.from)) + 1);
      throw new Error(`「${brief(variantsOf(place)[0])}」在文里出现 ${found.length} 次（第 ${lines.join('、')} 行），多带几个字，要恰好一次`);
    }
    return { start: raw(found[0].from), end: raw(found[0].to) };
  };
  const must = (place) => {
    const found = locate(place);
    if (!found) throw new Error(`文里找不到「${brief(variantsOf(place)[0])}」（可能已经改过或删掉）`);
    return found;
  };

  // ---- 一组改动怎么成文 ----

  // 删掉几段之后收拾：删空了的行（只剩列表、引用、标题的记号）整行去掉；因此挨在一起的空行并成一个。回答要删的区间。
  const tidy = (cuts, others) => {
    const touched = (row) => others.some((edit) => edit.start <= row.end && edit.end >= row.start);
    const extra = [];
    const gone = new Set();
    // 删掉换行符又删进下一行的，那几行会连成一行：按连成的这一行看剩下什么。
    const joins = (n) => cuts.some((cut) => cut.start <= rows[n].end && cut.end > rows[n].next);
    for (let first = 0, last = 0; first < rows.length; first = last + 1) {
      last = first;
      while (last + 1 < rows.length && joins(last)) last += 1;
      const span = rows.slice(first, last + 1);
      if (span.some(touched) || !cuts.some((cut) => cut.start < span.at(-1).end && cut.end > span[0].start)) continue;
      let left = '';
      let at = span[0].start;
      for (const cut of cuts) {
        if (cut.end <= at || cut.start >= span.at(-1).end) continue;
        left += now.slice(at, Math.max(at, cut.start));
        at = Math.min(span.at(-1).end, cut.end);
      }
      left += now.slice(at, span.at(-1).end);
      if (/^[ \t]*(?:>[ \t]*)*(?:#{1,6}|(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?)?[ \t]*$/.test(left.replace(/[\r\n]/g, ''))) {
        for (let n = first; n <= last; n += 1) gone.add(n);
      }
    }
    // 行里删一截：两边都剩空格的收掉一边。
    for (const cut of cuts) {
      const row = rows[rowAt(cut.start)];
      if (!row || cut.end > row.end) continue;
      const space = (i) => now[i] === ' ' || now[i] === '\t';
      if (space(cut.start - 1) && (cut.end === row.end || space(cut.end))) {
        let from = cut.start;
        while (from > row.start && space(from - 1)) from -= 1;
        extra.push({ start: from, end: cut.start });
      } else if (cut.start === row.start && space(cut.end)) {
        let to = cut.end;
        while (to < row.end && space(to)) to += 1;
        extra.push({ start: cut.end, end: to });
      }
    }
    // 本来就整行落在删掉范围里的空行也算没了，挨着的空行才数得对。
    rows.forEach((row, n) => {
      if (cuts.some((cut) => cut.start <= row.start && cut.end >= row.next)) gone.add(n);
    });
    const lone = [...gone].sort((a, b) => a - b);
    const survivor = (from, step) => {
      for (let n = from + step; n >= 0 && n < rows.length; n += step) if (!gone.has(n)) return n;
      return -1;
    };
    for (let i = 0; i < lone.length; i += 1) {
      const first = lone[i];
      while (lone[i + 1] === lone[i] + 1) i += 1;
      const last = lone[i];
      const before = survivor(first, -1);
      const behind = survivor(last, 1);
      if ((before >= 0 && !rows[before].blank) || (behind >= 0 && !rows[behind].blank)) continue;
      const spare = behind >= 0 ? behind : before;
      if (spare >= 0 && !touched(rows[spare]) && !marks.fenced[spare]) gone.add(spare);
    }
    for (const n of gone) extra.push({ start: rows[n].start, end: rows[n].next });
    // 原来末尾没有换行：最后几行删掉之后，新的末行也不带。
    if (rows.length > 0 && rows.at(-1).next === rows.at(-1).end && gone.has(rows.length - 1)) {
      const kept = survivor(rows.length, -1);
      if (kept >= 0) extra.push({ start: rows[kept].end, end: now.length });
    }
    return extra;
  };

  const union = (ranges) => {
    const out = [];
    for (const one of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
      const last = out.at(-1);
      if (last && one.start <= last.end) last.end = Math.max(last.end, one.end);
      else out.push({ start: one.start, end: one.end });
    }
    return out;
  };

  const overlaps = (a, b) => a.start < b.end && b.start < a.end;
  // 几组改动的编辑合在一起：{ start, end, text, kind: 'cut' | 'replace' | 'move' }，都是 now 里的位置。
  // 一样的只算一次；删的并在一起；整个落在删掉范围里的换字作废（删掉的话不用再改口气）；别的压在一起就报错。
  const combine = (edits) => {
    const seen = new Set();
    const rest = [];
    const cuts = [];
    for (const edit of edits) {
      const key = JSON.stringify([edit.start, edit.end, edit.kind, edit.text]);
      if (seen.has(key)) continue;
      seen.add(key);
      (edit.kind === 'cut' ? cuts : rest).push(edit);
    }
    const merged = union(cuts);
    const kept = rest.filter((edit) => !merged.some((cut) => edit.kind === 'replace' && edit.start >= cut.start && edit.end <= cut.end && (edit.start < edit.end || (edit.start > cut.start && edit.end < cut.end))));
    const said = (edit) => `「${brief(now.slice(edit.start, edit.end))}」`;
    const clash = (a, b) => {
      const hint = a.kind === 'move' || b.kind === 'move' ? '调顺序要放在最后：kit.after(别的改动).reorder(…)' : '一处只能听一个改动的';
      throw new Error(`两处改动压在一起：${said(a)}和${said(b)}。${hint}`);
    };
    kept.forEach((edit, i) => {
      for (const other of kept.slice(i + 1)) if (overlaps(edit, other)) clash(edit, other);
      for (const cut of merged) if (overlaps(edit, cut)) clash(edit, { ...cut, kind: 'cut' });
    });
    return [...merged.map((cut) => ({ ...cut, text: '', kind: 'cut' })), ...kept];
  };

  const render = (edits) => {
    const cuts = edits.filter((edit) => edit.kind === 'cut');
    const others = edits.filter((edit) => edit.kind !== 'cut').sort((a, b) => a.start - b.start || a.end - b.end);
    const removed = union([...cuts, ...tidy(cuts, others)]);
    const all = [...removed.map((one) => ({ ...one, text: '' })), ...others].sort((a, b) => a.start - b.start || a.end - b.end);
    let out = '';
    let at = 0;
    for (const edit of all) {
      out += now.slice(at, edit.start) + edit.text;
      at = Math.max(at, edit.end);
    }
    return out + now.slice(at);
  };

  // 把「对 now 的这几处编辑」交出去：writes 是对 root 说的，记录挂在数组和那一条上。
  const give = (edits, inside = covers) => {
    const list = combine(edits);
    const to = list.length > 0 ? render(list) : now;
    const note = { from: now, to, edits: list, covers: inside };
    const writes = to === root ? [] : [{ op: 'update', path: PATH, patch: { text: to } }];
    notes.set(writes, note);
    if (writes.length > 0) notes.set(writes[0], note);
    return writes;
  };
  const cutting = ({ start, end }) => ({ start, end, text: '', kind: 'cut' });
  const writing = ({ start, end }, words, kind = 'replace') => {
    // 挪过去的是原文，一个字节不动；新写的换行跟着这份文档。
    const text = kind === 'move' ? words : words.replace(/\r\n/g, '\n').replace(/\n/g, eol);
    if (text === now.slice(start, end)) return [];
    return [text === '' && kind === 'replace' ? cutting({ start, end }) : { start, end, text, kind }];
  };

  // 别处来的改动（手写的 writes）：掐头去尾，当成换掉中间那一段。
  const foreign = (write) => {
    const text = write?.op === 'set' ? write.data?.text : write?.op === 'update' ? write.patch?.text : undefined;
    if (write?.path !== PATH || typeof text !== 'string') throw new Error(`这里只能改 ${PATH} 的 text`);
    let head = 0;
    while (head < now.length && head < text.length && now[head] === text[head]) head += 1;
    let tail = 0;
    while (tail < now.length - head && tail < text.length - head && now[now.length - 1 - tail] === text[text.length - 1 - tail]) tail += 1;
    const edit = { start: head, end: now.length - tail, text: text.slice(head, text.length - tail), kind: 'replace' };
    return { from: now, to: text, edits: edit.start === edit.end && edit.text === '' ? [] : [edit], covers: new Set() };
  };
  const notesOf = (group) => {
    const whole = notes.get(group);
    if (whole) return [whole];
    return [group].flat().map((write) => notes.get(write) ?? foreign(write));
  };

  // ---- 对外 ----

  /** 现在的全文。 */
  const text = () => now;
  /** 段落树：{ title: null, level: 0, line: 1, paragraphs（第一个标题前的）, children: [{ title, level, line, paragraphs, children }] }。 */
  const outline = () => node(null);
  /** 按标题取一节：树上的那个节点，另带 text（标题起到下一个同级标题前）。 */
  const section = (key) => {
    const found = sectionOf(key);
    const { start, end } = within(found);
    return { ...node(found), text: now.slice(start, end) };
  };
  /** 这处原文在文里有几处。 */
  const count = (place) => hits(place).length;
  /** 这处原文在哪：{ line, section（所在小节的标题或 null）, text }。要恰好一处。 */
  const find = (place) => {
    const { start, end } = must(place);
    const row = rowAt(start);
    return { line: row + 1, section: sections.filter((one) => one.row <= row && row < one.end).at(-1)?.title ?? null, text: now.slice(start, end) };
  };

  /** 按原文换：要恰好出现一次。 */
  const replace = (place, words) => {
    if (typeof words !== 'string') throw new Error('replace 的第二个参数要是字符串');
    return give(writing(must(place), words));
  };
  /**
   * 换一组写好的说法：`sets` 里每一项是一处话的几种写法（{ 名字: 说法 } 或数组），`which` 是名字或下标。
   * 现在是哪一种认哪一种，已经是要的那种就不动。哪一种都找不到报错；`skip` 为真时跳过（和删减拼在一起用）。
   */
  const wording = (sets, which, { skip = false } = {}) => {
    const edits = [];
    for (const set of sets) {
      const wanted = typeof set === 'object' && set !== null ? set[which] : undefined;
      if (typeof wanted !== 'string') throw new Error(`这组说法里没有 ${JSON.stringify(which)} 这一种：「${brief(variantsOf(set)[0])}」`);
      const found = skip ? locate(set) : must(set);
      if (found) edits.push(...writing(found, wanted));
    }
    return give(edits);
  };
  /** 删掉几句或几段（每项一处原文）。已经不在的当作删过了。 */
  const cut = (...places) => give(places.flatMap((place) => {
    const found = locate(place);
    return found ? [cutting(found)] : [];
  }));
  /** 整节删掉（标题和下面的全部）。没有这一节当作删过了。 */
  const drop = (key) => {
    const found = sectionOf(key, { optional: true });
    return give(found ? [cutting(within(found))] : []);
  };

  // 几段各占一个位置（按现在的先后），按给的顺序重新填进去；中间的东西不动。
  const arrange = (ranges) => {
    const slots = [...ranges].sort((a, b) => a.start - b.start);
    for (let i = 1; i < slots.length; i += 1) if (slots[i].start < slots[i - 1].end) throw new Error('要调顺序的几段里，有两项指的是同一处或互相包着');
    return give(slots.flatMap((slot, i) => writing(slot, now.slice(ranges[i].start, ranges[i].end), 'move')));
  };
  const trimmed = (from, to) => {
    let last = to;
    while (last > from && rows[last].blank) last -= 1;
    return { start: rows[from].start, end: rows[last].end };
  };
  /** 同一层的几节按给的顺序排。 */
  const reorder = (keys) => {
    const found = keys.map((key) => sectionOf(key));
    const siblings = new Set(found.map((one) => `${one.level}/${parentOf(one)?.index ?? ''}`));
    if (siblings.size > 1) throw new Error(`只能在同一个上级、同一级的标题之间调顺序：${found.map((one) => `${'#'.repeat(one.level)} ${one.title}`).join('、')}`);
    return arrange(found.map((one) => trimmed(one.row, one.end - 1)));
  };
  /** 几个段落按给的顺序排（每项是段里的一处原文）。 */
  const reorderParagraphs = (places) => arrange(places.map((place) => {
    const row = rowAt(must(place).start);
    const block = blocks.find((one) => one.from <= row && row <= one.to);
    if (!block || block.heading) throw new Error(`「${brief(variantsOf(place)[0])}」不在段落里（标题用 reorder）`);
    return { start: rows[block.from].start, end: rows[block.to].end };
  }));

  // 标题连同下面的子标题一起升降。
  const shift = (key, by) => {
    const found = sectionOf(key);
    const edits = sections.filter((one) => one === found || (one.row > found.row && one.row < found.end)).flatMap((one) => {
      const level = one.level + by;
      if (level < 1 || level > 6) throw new Error(`「${one.title}」升降之后是 ${level} 级，标题只有 1 到 6 级`);
      return by === 0 ? [] : writing({ start: rows[one.row].start, end: rows[one.last].end }, `${'#'.repeat(level)} ${one.title}`);
    });
    return give(edits);
  };
  /** 标题升 `by` 级（# 变少）。 */
  const promote = (key, by = 1) => shift(key, -by);
  /** 标题降 `by` 级（# 变多）。 */
  const demote = (key, by = 1) => shift(key, by);

  /** 把几组改动拼成一组。其中接着另一组算出来的（after），带着那一组。 */
  const merge = (...groups) => {
    const all = groups.flatMap(notesOf);
    const inside = new Set(covers);
    for (const note of all) for (const one of note.covers) inside.add(one);
    // 已经包在别的组里的去掉；什么都没改、又是从最早那份算的，也不用管。
    const list = all.filter((note) => !inside.has(note) && !(note.edits.length === 0 && note.from === root));
    for (const note of all) inside.add(note);
    if (list.length === 0) return give([], inside);
    const { from } = list[0];
    if (!list.every((note) => note.from === from)) throw new Error('要拼的几组改动不是在同一份文字上算的。先把前面的 merge 起来，再用 kit.after(它) 算后面的');
    if (from === now) return give(list.flatMap((note) => note.edits), inside);
    // 都是在同一个改过的样子上算的：到那个样子上去拼。
    return markdownKit({ docs: { [PATH]: { text: from } } }, { root, covers: list[0].covers, notes }).merge(...list.map((note) => {
      const writes = [];
      notes.set(writes, note);
      return writes;
    }));
  };
  /** 套上 `writes` 之后的样子上的 kit：先改再调顺序时用。它回答的改动带着前面这些。 */
  const after = (writes) => {
    let list = notesOf(writes);
    const note = list.length === 1 ? list[0] : notesOf(merge(writes))[0];
    if (note.from !== now && ![...covers].every((one) => note.covers.has(one))) throw new Error('after 要接着现在这份文字算出来的改动');
    return markdownKit({ docs: { [PATH]: { text: note.to } } }, { root, covers: new Set([...covers, ...note.covers, note]), notes });
  };
  /**
   * 渐变：`steps` 是按轻重排好的几组改动（最不要紧的在前），按 t（0 到 1）用掉前几成。0 时一点不变。
   * 全部拼得起来才给：压在一起的问题在默认取值时就报出来。
   */
  const ladder = (steps, t) => {
    merge(...steps);
    return merge(...steps.slice(0, Math.round(clamp(t, 0, 1) * steps.length)));
  };

  /** compute 交回结果时过一遍（sandbox.mjs）：几组改动直接拼成一个数组交回的，按处合并，后一条不会盖掉前一条。 */
  const settle = (writes) => (Array.isArray(writes) && writes.length > 1 ? merge(writes) : writes);

  return { text, outline, section, count, find, replace, wording, cut, drop, reorder, reorderParagraphs, promote, demote, merge, after, ladder, clamp, settle };
}
