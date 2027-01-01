// 文档里画的图（editor-kit 的 paper/figures.ts、paper/mermaid/）：由 harness-markdown.mjs 调，--only=mermaid 只跑这几步。
// 升级 vendor/mermaid 以后，mermaid-evil、mermaid-random、mermaid-kinds 三步必跑：编号和类名是它内部的，变了多半掉成「整张图」，指错了 mermaid-random 会红。
import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { wordsIn } from '../test/support/place-said.mjs';
import { pageKey } from '../vendor/open-artifacts/packages/editor-kit/src/frame/key.ts';
import { BEFORE, KINDS, PLAIN, SAMPLES, WRONG, evil, maker } from './mermaid-samples.mjs';

const FENCE = (code, lang = 'mermaid') => `\`\`\`${lang}\n${code}\n\`\`\`\n`;
const FLOW = 'flowchart TD\n  A[开始] --> B{要不要改?}\n  B -->|要| C[改一改]\n  B -->|不要| D[收工]\n  subgraph 后面 [后面几步]\n    C --> E[(存起来)]\n  end';
const DOC = `# 说明\n\n先看这张图。\n\n${FENCE(FLOW)}\n图下面的一段。\n`;
const SMALL = (words) => `flowchart LR\n  a[${words}] --> b[后一步]`;
const WIDE = `flowchart LR\n${Array.from({ length: 24 }, (_, n) => `  n${n}[第 ${n} 步要做的事] --> n${n + 1}[第 ${n + 1} 步要做的事]`).join('\n')}`;
const FILLER = (from, count) => Array.from({ length: count }, (_, n) => `第 ${from + n} 段。${'正文写得长一点，好让页面滚得动。'.repeat(4)}`).join('\n\n');
const HELD = '上次画到一半没画完，点一下再画';
/** 随机样本跑多久。 */
const RANDOM_MS = 15_000;
/** 使坏的 138 种里，拦下来的、语法不收的以外，画得出来的至少这么多：少了就是什么也没画，这一步是空的。 */
const EVIL_DRAWN = 30;

/**
 * 在视图里直接用画图的那一层（和页面用的是同一份），再放一把独立的尺子：不看它怎么对的，
 * 把一格说的那几个字换成记号重画，看变的是不是、而且只是那一格。只认 Cell 接口（element、label、from、to）。
 */
const LAB = (file) => `(async () => {
  if (window.M) return true;
  const { drawer } = await import(${JSON.stringify(file)});
  await drawer.load();
  const flat = (words) => words.replace(/\\s+/g, '');
  const texts = (svg) => [...svg.querySelectorAll('text, foreignObject')].filter((one) => !one.closest('defs') && !one.parentElement.closest('foreignObject') && one.textContent.trim() !== '');
  const words = async (code) => { const made = await drawer.draw(code, false); return made.element ? texts(made.element).map((one) => one.textContent) : null; };
  let n = 0;
  const judge = async (code, pick) => {
    const made = await drawer.draw(code, false);
    if (!made.element) return null;
    const { cells } = made, before = texts(made.element), was = before.map((one) => one.textContent), rows = [];
    const mine = cells.map(({ element }) => before.flatMap((one, k) => (element.contains(one) || one.contains(element) ? [k] : [])));
    for (const k of pick ? pick(cells.length) : cells.keys()) {
      const { from, to } = cells[k], plain = code.slice(from, to), token = 'Zq' + (n += 1) + 'x' + (/\\(\\)/.test(plain) ? '()' : '');
      const put = (one) => words(code.slice(0, from) + one + code.slice(to));
      let used = token, after = await put(token);
      // 关系图的键只收这几种写法。
      if (!after && /^(PK|FK|UK)$/.test(plain)) after = await put(used = plain === 'FK' ? 'UK' : 'FK');
      const row = { plain, at: [from, to] };
      rows.push(row);
      if (!after) { row.says = 'cannot'; continue; }
      const hit = after.flatMap((one, i) => (one.includes(used) ? [i] : []));
      const changed = new Set(used === token ? hit : after.flatMap((one, i) => (one !== was[i] ? [i] : [])));
      const other = (i) => cells.some((one, j) => mine[j].includes(i) && !(one.from === from && one.to === to));
      const steady = after.length === was.length && after.every((one, i) => changed.has(i) || one === was[i]);
      row.says = steady && mine[k].some((i) => changed.has(i)) && ![...changed].some(other) ? 'ok' : 'wrong';
      if (row.says === 'ok' || hit.length === 0 || !mine[k].some((i) => flat(was[i]).startsWith(flat(plain)))) continue;
      // 没写名字、只有编号的：换掉这一处，图上多出一个叫记号的；每一处都换掉，这一格自己变成记号。
      const letter = '[\\\\p{L}\\\\p{N}_]';
      const all = await words(code.replace(new RegExp('(?<=-x|(?<!' + letter + '))' + plain.replace(/[.*+?^$\{}()|[\\]\\\\]/g, '\\\\$&') + '(?!' + letter + ')', 'gu'), token));
      if (all?.length === was.length && mine[k].some((i) => all[i].startsWith(token))) row.says = 'ok';
    }
    const covered = new Set(mine.flat());
    return { texts: was.length, mapped: covered.size, rows };
  };
  window.M = { drawer, judge };
  return true;
})()`;

export function mermaidChecks(rig) {
  const { ev, until, sleep, open, go, visit, mode, shot, click, agent, frame, IOS, page, at, onDisk, net, say, write, fold, pressMark, markIds, threads, threadOf, viewVersion, saved, corners, artifact, openPanel, effectShown, ALL, POP, PLUGIN, ROOT, WORK } = rig;
  const PAPER = '.md-page > .md-preview';
  const VIEW = `${PAPER} .md-figure-view`;
  const BOOK = join(WORK, 'state', 'cards.json');
  const book = async () => JSON.parse(await readFile(BOOK, 'utf8').catch(() => '{"runs":{},"stuck":{}}'));
  /** 每一段图现在是什么样：画着没有、源码露着没有、上面写着什么话。 */
  const figures = (paper = PAPER) => ev(`[...document.querySelectorAll('${paper} .md-figure')].map((one) => ({ drawn: Boolean(one.querySelector('.md-figure-view svg')), code: (one.querySelector('pre')?.getClientRects().length ?? 0) > 0, said: one.querySelector('.md-figure-say')?.textContent ?? '' }))`);
  const become = (what, test, paper) => until(what, async () => { const now = await figures(paper); return (test(now) && now) || Promise.reject(new Error(JSON.stringify(now))); }, 30_000);
  const drawn = (count = 1, paper) => become(`画好 ${count} 张`, (all) => all.length === count && all.every((one) => one.drawn && !one.code), paper);
  const show = async (content, count = 1) => {
    const name = await open(content, { editing: false, shown: null });
    if (count) await drawn(count);
    return name;
  };
  /** 描着的圈：哪一种、圈着的那一格写的什么（圈的中间落在哪一格里）。 */
  const rings = () => ev(`[...document.querySelectorAll('${PAPER} .md-ring')].map((ring) => {
    const box = ring.getBoundingClientRect(), [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const near = (rect) => Math.abs(rect.left - box.left) + Math.abs(rect.top - box.top) + Math.abs(rect.right - box.right) + Math.abs(rect.bottom - box.bottom) < 6;
    const on = [...ring.parentElement.querySelectorAll('svg, svg g')].filter((one) => near(one.getBoundingClientRect())).at(-1);
    return [ring.className.replace(/md-ring( md-ring-)?/, ''), on?.tagName === 'svg' ? '整张图' : on?.textContent.trim() ?? null];
  })`);
  const ringed = (what, wanted) => until(what, async () => { const now = await rings(); return JSON.stringify(now) === JSON.stringify(wanted) || Promise.reject(new Error(JSON.stringify(now))); });
  /** 点图上写着 `words` 的那一格；`by` 挪开多少像素。 */
  const tap = async (words, by = [0, 0]) => {
    const spot = await until(`图上有「${words}」`, () => ev(`(async () => {
      const cell = [...document.querySelectorAll('${VIEW} :is(g.node, g.edgeLabel, .cluster-label, text)')].find((one) => one.textContent.trim() === ${JSON.stringify(words)});
      if (!cell) return null;
      cell.scrollIntoView({ block: 'center', inline: 'center' });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const { left, top, right, bottom } = cell.getBoundingClientRect();
      return { x: (left + right) / 2, y: (top + bottom) / 2, left, right, top, bottom };
    })()`));
    await frame().click(by[0] < 0 ? spot.left + by[0] : by[0] > 0 ? spot.right + by[0] : spot.x, spot.y + by[1]);
    return spot;
  };
  const clean = () => ev(`document.querySelectorAll('${PAPER} .md-ring').length === 0`);
  /** 对着点中的那一格说一句，发出去。回答线程编号。 */
  const remark = async (words) => {
    const had = new Set(await markIds());
    await say();
    await write(words);
    await click('[data-cds-part=keep]');
    const id = await until('多了一条', async () => (await markIds()).find((one) => one !== 'draft' && one !== 'parked' && !had.has(one)));
    await fold();
    return id;
  };
  /** 找字框里现在写着第几处、一共几处。 */
  const counted = (wanted) => until(`数成 ${wanted}`, async () => {
    const now = await ev(`document.querySelector('.cc-near .md-find span')?.textContent ?? null`);
    return now === wanted || Promise.reject(new Error(now));
  });
  const seek = async (words, wanted) => {
    await corners();
    if (IOS) await frame().key('f', { modifiers: process.platform === 'darwin' ? 4 : 2 });
    else await click('.ca-chrome .cc-bar [data-id="find"]');
    await until('光标在找字框里', () => ev(`document.activeElement?.matches('.md-find input') ?? false`));
    await frame().call('Input.insertText', { text: words });
    await counted(wanted);
  };
  /** 打开 `name`，画图的脚本先压着：源码露着。回答放行。 */
  const early = async (name) => {
    const gate = Promise.withResolvers();
    net.held = { part: '/mermaid.js', gate: gate.promise, release: () => ((net.held = null), gate.resolve()) };
    await visit(name);
    await become('先显示源码', (all) => all.length > 0 && all.every((one) => one.code && !one.drawn));
    // Chrome 自己会锚住滚动，WebKit 不会：关掉它，验的才是我们自己的。
    await ev(`void (document.querySelector('${PAPER}').style.overflowAnchor = 'none')`);
    return net.held.release;
  };
  /** 源码里亮着的那一处（`name`：哪一种高亮）离顶上多高。 */
  const lit = (name) => ev(`[...CSS.highlights.get('${name}') ?? []][0]?.getBoundingClientRect().top ?? null`);
  /** `kind` 那一圈左右都露着，顶上和源码里那几个字原来差不多高。 */
  const inPlace = async (kind, was) => {
    const seen = await ev(`(() => { const [view, ring] = ['${VIEW}', '${PAPER} .md-ring-${kind}'].map((one) => document.querySelector(one).getBoundingClientRect()); return { left: ring.left - view.left, right: view.right - ring.right, top: ring.top }; })()`);
    assert.ok(seen.left >= -1 && seen.right >= -1 && Math.abs(seen.top - was) <= 2, `${kind}：原来在 ${was}，现在 ${JSON.stringify(seen)}`);
  };
  /** 助手读到这一条指着哪几个字（长的只有两头）、在正文里从第几个字起、到哪。 */
  const spanOf = async (file, id) => {
    const thread = await threadOf(file, id);
    const [, start, end] = /#text\/body\[(\d+):(\d+)\]/.exec(thread.places[0].at) ?? [];
    return { quote: wordsIn(thread), start: Number(start), end: Number(end) };
  };
  const lab = async () => {
    const [file] = (await readdir(join(PLUGIN, 'view', 'shared'))).filter((name) => name.startsWith('mermaid-'));
    await ev(LAB(`/view/view/shared/${file}`));
  };
  /** 直接画一张，回答格子的表：[图上的字, 源码里的字, 第几个字起]，或者写着哪里不对。 */
  const table = (code) => ev(`(async () => { const made = await M.drawer.draw(${JSON.stringify(code)}, false); return made.element ? made.cells.map((one) => [(one.label ?? one.element).textContent.trim(), ${JSON.stringify(code)}.slice(one.from, one.to), one.from]) : made; })()`);
  const line = (words) => ev(`[...document.querySelectorAll('${PAPER} p')].find((one) => one.textContent.startsWith(${JSON.stringify(words)}))?.getBoundingClientRect().top ?? null`);
  const asked = (part) => net.paths.filter((path) => path.includes(part)).length;
  /** 直接画样本的几步：样本里写坏的公式、数，浏览器和 KaTeX 会在控制台说一句，不算页面的错。 */
  const hushed = (run) => async () => {
    const { problems } = page();
    const had = problems.length;
    try { return await run(); } finally { problems.push(...problems.splice(had).filter((one) => !/^LaTeX-incompatible input|<\w+> attribute \w+: Expected/.test(one))); }
  };
  const steps = [];
  const check = (id, title, run) => steps.push([`mermaid-${id}`, title, hushed(run)]);

  check('none', '没有图的文档，画图的脚本一个都不取；也不记一笔', async () => {
    await writeFile(at('plain-words.md'), `# 没有图\n\n${FENCE('const a = 1;', 'js')}\n`);
    await visit('plain-words.md');
    await until('画出来', () => ev(`Boolean(document.querySelector('${PAPER} pre'))`));
    await saved();
    await sleep(500);
    assert.deepEqual([asked('/mermaid.js'), asked('shared/mermaid-'), asked('frames/start'), (await figures()).length], [0, 0, 0, 0]);
  });

  check('say', '点一格说一句：存下的是源码里那几个字；关掉重开、前面加三行，框还在那一格；点开标记也圈着它', async () => {
    const name = await show(DOC);
    assert.deepEqual([await clean(), await ev(`getSelection().isCollapsed`)], [true, true]);
    await shot('mermaid');
    await tap('改一改');
    await ringed('圈着点中的', [['picked', '改一改']]);
    await shot('mermaid-tapped');
    const id = await remark('这一步写细一点');
    const { quote, start } = await spanOf(name, id);
    assert.deepEqual([quote, start], ['改一改', DOC.indexOf('改一改')]);
    const opened = async () => {
      await until('标记在', async () => (await markIds()).includes(id));
      await pressMark(id);
      await ringed('引着的那一格', [['quoted', '改一改']]);
      await sleep(400);
      if (IOS) assert.ok(await ev(`(() => { const ring = document.querySelector('${PAPER} .md-ring').getBoundingClientRect(); return ring.top > 0 && ring.bottom < innerHeight; })()`), '圈着的那一格没露出来');
      await shot('mermaid-quoted');
      await fold();
      await until('圈收掉', clean);
    };
    await opened();
    await show('# 别的\n', 0);
    await go(name);
    await drawn();
    await opened();
    await agent(name, '先看这张图。', '加一行。\n\n再加一行。\n\n先看这张图。');
    await until('重画', () => line('加一行').then((top) => top !== null));
    await drawn();
    await opened();
    // 字改了，认的还是那一格。
    await agent(name, 'C[改一改]', 'C[改一改再看]');
    await until('换了', () => ev(`document.querySelector('${VIEW} svg')?.textContent.includes('改一改再看')`), 20_000);
    await pressMark(id);
    await ringed('跟着改', [['quoted', '改一改再看']]);
    await fold();
  });

  check('back', '整张图说一句，助手照抄地址指回去，圈在整张图上', async () => {
    const name = await show(DOC);
    const corner = await ev(`(() => { const box = document.querySelector('${VIEW} svg').getBoundingClientRect(); return { x: box.left + 3, y: box.top + 3 }; })()`);
    await frame().click(corner.x, corner.y);
    await ringed('点中整张图', [['picked', '整张图']]);
    const thread = await remark('整张都换个画法');
    await click(`${PAPER} h1`);
    await until('点正文收掉', async () => (await rings()).length === 0);
    const { places } = (await artifact('threads', { file: name, thread })).thread;
    assert.equal(places.length, 1);
    const answer = await artifact('point', { file: name, at: [places[0].at], say: '是这张吗' });
    assert.equal(answer.shown, true);
    await ringed('圈在整张图上', [['pointed', '整张图']]);
    await shot('back-figure');
    await artifact('point', { file: name, at: [] });
    await until('收了', async () => (await rings()).length === 0);
  });

  check('tap', '点空处是整张图；格子外面十来个像素以内也算；分组点标题；点正文就收掉；线上的字也点得中', async () => {
    const name = await show(DOC);
    const tapped = async (what, wanted) => ringed(what, wanted === null ? [] : [['picked', wanted]]);
    await tap('改一改', [-8, 0]);
    await tapped('外面 8 像素', '改一改');
    await tap('不要');
    await tapped('线上的字', '不要');
    await tap('后面几步');
    const group = (await rings())[0];
    assert.equal(group?.[0], 'picked');
    const id = await remark('这几步合起来说');
    assert.equal((await spanOf(name, id)).quote, '后面几步');
    const corner = await ev(`(() => { const box = document.querySelector('${VIEW} svg').getBoundingClientRect(); return { x: box.left + 3, y: box.top + 3 }; })()`);
    await frame().click(corner.x, corner.y);
    await tapped('空处', '整张图');
    const all = await remark('整张都换个画法');
    const whole = await spanOf(name, all);
    assert.ok(DOC.slice(whole.start, whole.end).includes(FLOW), `说的是整张图：${JSON.stringify(whole)}`);
    await click(`${PAPER} h1`);
    await until('点正文收掉', clean);
    assert.equal((await threads(name)).length, 2);
  });

  check('table', '写了两遍名字的指后一遍；带 click 的位置一样；开头的设置、注释不挪位置', async () => {
    await lab();
    const twice = 'flowchart LR\n  a[旧名] --> b[乙]\n  a[新名] --> c[丙]';
    assert.deepEqual((await table(twice)).find(([shown]) => shown === '新名'), ['新名', '新名', twice.indexOf('新名')]);
    const plain = 'flowchart LR\n  a[甲] --> b[乙]\n  b --> c[丙]';
    const base = await table(plain);
    assert.equal(base.length, 3);
    assert.deepEqual(await table(`${plain}\n  click a "https://example.com" _blank\n  click b call go()`), base);
    const head = '---\ntitle: 甲\n---\n%% a[甲]\n';
    assert.deepEqual((await table(head + plain)).filter(([shown]) => /^[甲乙丙]$/.test(shown)), base.map(([shown, words, from]) => [shown, words, from + head.length]));
  });

  check('lines', '写错了说哪一行：18 种写错，前面各加几样不该影响行号的，126 条都对；页面上写着这句话', async () => {
    await lab();
    const off = [];
    let count = 0;
    for (const [name, [code, line]] of Object.entries(WRONG)) {
      for (const [before, [head, more]] of Object.entries(BEFORE)) {
        count += 1;
        const said = await table(head + code);
        if (said.line !== (line === null ? null : line + more) || !said.words) off.push([name, before, said]);
      }
    }
    assert.deepEqual([off, count], [[], 126]);
    await show(`# 写错了\n\n${FENCE(WRONG.箭头没写完[0])}`, 0);
    const [one] = await become('说哪里不对', (all) => all[0]?.said);
    assert.ok(one.code && !one.drawn && /^第 3 行：/.test(one.said), JSON.stringify(one));
    await shot('mermaid-wrong');
  });

  check('big', '太大的先不画、说一声，马上就答；刚好到上限的照画', async () => {
    await lab();
    const rows = (head, count, row) => [head, ...Array.from({ length: count - 1 }, (_, n) => row(n))].join('\n');
    const chain = (count) => `flowchart LR\n  ${Array.from({ length: count + 1 }, (_, n) => `a${n}`).join(' --> ')}`;
    const sizes = {
      字数: [20_000, (n) => 'flowchart LR\n  a --> b\n%% '.padEnd(n, '注')],
      行数: [400, (n) => rows('flowchart LR', n, (k) => `  a${k} --> a${k + 1}`)],
      连线: [500, chain],
      导图: [160, (n) => rows('mindmap', n, (k) => (k === 0 ? '  根' : `    第${k}条`))],
      套娃: [100, (n) => `flowchart TD\n${Array.from({ length: n }, (_, k) => `subgraph s${k}`).join('\n')}\na --> b\n${'end\n'.repeat(n)}`],
      方块: [99, (n) => `block-beta\n  columns 3\n  a["甲"]:${n}`],
      报文: [9_999, (n) => `packet-beta\n0-${n}: "甲"`],
    };
    const off = [];
    const took = [];
    for (const [name, [most, make]] of Object.entries(sizes)) {
      const draw = (code) => ev(`(async () => { const from = performance.now(); const made = await M.drawer.draw(${JSON.stringify(code)}, false); return { drawn: Boolean(made.element), words: made.words ?? null, ms: Math.round(performance.now() - from) }; })()`);
      const [fits, over] = [await draw(make(most)), await draw(make(most + 1))];
      if (!fits.drawn) off.push([name, '刚好的没画', fits]);
      if (over.drawn || over.words !== '这张图太大，先不画。' || over.ms > 1000) off.push([name, '多一点的', over]);
      took.push(`${name} ${fits.ms}/${over.ms}`);
    }
    assert.deepEqual(off, [], took.join('，'));
    return `刚好的／多一点的，毫秒：${took.join('，')}`;
  });

  check('evil', '使坏的 138 种：一个请求都没有，脚本不跑，盖不住页面；长得像的 12 张普通图一张都不拦', async () => {
    await lab();
    const all = Object.entries(evil(await ev(`new URL('/view/view/index.html', location.href).href`)));
    const { requests } = page();
    const strange = () => requests.filter((url) => !/\/service\/|\/bridge$|\/events$|^data:|^blob:/.test(url));
    const had = strange().length;
    const usual = await ev('getComputedStyle(document.body).display'); // 图里的样式漏到外面，先动的就是它
    assert.notEqual(usual, 'none');
    const bad = [];
    let drawnCount = 0;
    for (const [name, code] of all) {
      const before = strange().length;
      const seen = await ev(`(async () => {
        delete window.pwn;
        const made = await M.drawer.draw(${JSON.stringify(code)}, false);
        if (!made.element) return { words: made.words };
        const holder = document.body.appendChild(document.createElement('div'));
        holder.append(made.element);
        for (const one of holder.querySelectorAll('g, foreignObject *')) one.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
        const left = [...holder.querySelectorAll('*')].flatMap((one) => [...(/^(script|image|img|a|iframe|object|link)$/i.test(one.tagName) ? [one.tagName] : []),
          ...[...one.attributes].filter(({ name, value }) => /^on/i.test(name) || /evil|javascript:|index\\.html|position:\\s*fixed/i.test(value)).map(({ name, value }) => name + '=' + value.slice(0, 60))]);
        const style = [...holder.querySelectorAll('style')].filter((one) => /evil|index\\.html|@import|position:\\s*fixed/i.test(one.textContent)).map(() => '样式');
        const body = getComputedStyle(document.body).display;
        holder.remove();
        return { drawn: true, left: [...left, ...style], pwn: window.pwn ?? null, body };
      })()`);
      if (seen.drawn) drawnCount += 1;
      const went = strange().slice(before);
      if (went.length > 0 || seen.left?.length > 0 || seen.pwn || (seen.drawn && seen.body !== usual)) bad.push([name, went, seen]);
    }
    await sleep(500);
    assert.deepEqual([bad, strange().slice(had), all.length], [[], [], 138]);
    assert.ok(drawnCount >= EVIL_DRAWN, `只画出来 ${drawnCount} 张`);
    const refused = [];
    for (const [name, code] of Object.entries(PLAIN)) if (!Array.isArray(await table(code))) refused.push(name);
    assert.deepEqual([refused, Object.keys(PLAIN).length], [[], 12]);
    return `画出来 ${drawnCount} 张，别的拦下或语法不收`;
  });

  check('kinds', '各种图都画得出来（只写版本号的 info 除外）；深色里也是；格子指的就是图上写的', async () => {
    await lab();
    const missing = [];
    const sums = [];
    for (const [name, code] of [...Object.entries(KINDS), ...Object.entries(SAMPLES)]) {
      const got = await ev(`(async () => { const night = await M.drawer.draw(${JSON.stringify(code)}, true); const day = await M.judge(${JSON.stringify(code)}); return { night: Boolean(night.element), day }; })()`);
      if (!got.day || !got.night) missing.push(name);
      else sums.push({ name, ...got.day });
    }
    assert.deepEqual(missing, ['信息']);
    assert.deepEqual(sums.flatMap(({ name, rows }) => rows.filter((one) => one.says === 'wrong').map((one) => [name, one])), []);
    const total = (key, some = sums) => some.reduce((sum, one) => sum + one[key], 0);
    const hard = sums.filter(({ name }) => Object.hasOwn(SAMPLES, name));
    assert.ok(total('mapped', hard) > total('texts', hard) * 0.8, `只对准 ${total('mapped', hard)}/${total('texts', hard)}`);
    return `${sums.length} 份，${total('texts')} 处字，对得准 ${total('mapped')} 处`;
  });

  check('random', `随机样本，固定种子，${RANDOM_MS / 1000} 秒：每张抽三格换记号重画，一格都不许指错`, async () => {
    await lab();
    const sum = { 张: 0, 画不出: 0, 字: 0, 对准: 0, ok: 0, cannot: 0 };
    const wrong = [];
    for (const until = Date.now() + RANDOM_MS; Date.now() < until; ) {
      const seed = (sum.张 += 1);
      const code = maker(seed);
      const got = await ev(`M.judge(${JSON.stringify(code)}, (n) => { let s = ${seed}; const all = [...Array(n).keys()], out = []; while (all.length && out.length < 3) { s = (s * 1103515245 + 12345) >>> 0; out.push(all.splice((s >>> 8) % all.length, 1)[0]); } return out; })`);
      if (!got) { sum.画不出 += 1; continue; }
      sum.字 += got.texts;
      sum.对准 += got.mapped;
      for (const one of got.rows) if (one.says === 'wrong') wrong.push([seed, one, code]); else sum[one.says] += 1;
    }
    assert.deepEqual(wrong, []);
    assert.ok(sum.ok > 30 && sum.对准 > sum.字 * 0.8, JSON.stringify(sum));
    return JSON.stringify(sum);
  });

  check('fences', '围栏写在哪都画，位置都对：清单里、引用里、波浪线、四个反引号、文件末尾没关', async () => {
    const code = SMALL('点我');
    const indent = (words, by) => words.trimEnd().replace(/^/gm, by);
    const shapes = {
      清单里: `- 一项\n\n${indent(FENCE(code), '  ')}\n`, 引用里: `${indent(FENCE(code), '> ')}\n`, 波浪线: `~~~mermaid\n${code}\n~~~\n`,
      四个反引号: `\`\`\`\`mermaid\n${code}\n\`\`\`\`\n`, 没关: `\`\`\`mermaid\n${code}`,
    };
    for (const [what, body] of Object.entries(shapes)) {
      const content = `# ${what}\n\n${body}`;
      const name = await show(content);
      await tap('点我');
      await ringed(`${what}：点得中`, [['picked', '点我']]);
      const id = await remark('改短');
      assert.equal((await spanOf(name, id)).quote, '点我', what);
      assert.equal(await onDisk(name), content);
    }
    await show(`${FENCE(code, 'js')}\n${FENCE('', 'mermaid')}`, 0);
    assert.equal((await figures()).length, 1, '别的语言不画');
  });

  check('offline', '连不上模块时没画过的图画不出，源码照旧露着、说没取到；接上了下一次重画就画出来', async () => {
    await writeFile(at('offline.md'), `# 断着\n\n${FENCE(SMALL('断着的'))}\n一段。\n`);
    net.broken = /^libs\/own\//;
    try {
      await visit('offline.md');
      const [one] = await become('说没取到', (all) => all[0]?.said === '画图的那一部分没取到，先显示源码。');
      assert.deepEqual([one.drawn, one.code], [false, true]);
      await shot('mermaid-offline');
    } finally {
      net.broken = null;
    }
    await agent('offline.md', '一段。', '一段，接上了。');
    await drawn(1);
  });

  check('anchor', '先显示源码，画好了换上，人正看着的那一行不动；人在滚的时候不换', async () => {
    const content = `# 很多字\n\n${FENCE(FLOW)}\n${FILLER(1, 12)}\n\n${FENCE(SMALL('下面的图'))}\n${FILLER(20, 12)}\n`;
    await writeFile(at('anchor.md'), content);
    const held = Promise.withResolvers();
    net.held = { part: '/mermaid.js', gate: held.promise, release: () => ((net.held = null), held.resolve()) };
    await visit('anchor.md');
    await become('先显示源码', (all) => all.length === 2 && all.every((one) => one.code && !one.drawn));
    // Chrome 自己会锚住滚动，WebKit 不会：关掉它，验的才是我们自己的。
    await ev(`(() => { const paper = document.querySelector('${PAPER}'); paper.style.overflowAnchor = 'none'; paper.scrollTop = 900; })()`);
    await sleep(300);
    const top = await ev(`(() => { const pre = document.querySelector('${PAPER} pre').getBoundingClientRect(); return [pre.bottom < 0, document.querySelector('${PAPER}').scrollTop]; })()`);
    assert.equal(top[0], true, '图还在眼前，这一步是空的');
    const seen = await ev(`[...document.querySelectorAll('${PAPER} p')].find((one) => one.getBoundingClientRect().top > 100).textContent.slice(0, 6)`);
    const before = await line(seen);
    // 手指还按着：到了也不换。
    await ev(`document.querySelector('${PAPER}').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 200 }))`);
    net.held.release();
    await sleep(1200);
    assert.deepEqual((await figures()).map((one) => one.drawn), [false, false], '按着的时候换了');
    await ev(`document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`);
    await drawn(2);
    assert.ok(Math.abs((await line(seen)) - before) <= 1.5, `看着的那一行挪了：${before} → ${await line(seen)}`);
    assert.notEqual(await ev(`document.querySelector('${PAPER}').scrollTop`), top[1], '高矮没变，这一步是空的');
  });

  check('stale', '写到一半写不通，上一张留着，说哪一行；写通了换上；换成另一段图，不留旧的；别处改字不重画', async () => {
    const name = await show(`# 边写边画\n\n${FENCE(SMALL('甲'))}\n一段。\n\n${FENCE(SMALL('不动的'))}`, 2);
    await ev(`window.kept = [...document.querySelectorAll('${VIEW} svg')]`);
    const same = () => ev(`[...document.querySelectorAll('${VIEW} svg')].map((one, n) => one === kept[n])`);
    await agent(name, '一段。', '一段，改了。');
    await until('正文换了', () => line('一段，改了').then((top) => top !== null));
    await drawn(2);
    assert.deepEqual(await same(), [true, true]);
    await agent(name, 'a[甲] --> b[后一步]', 'a[甲] --> b[后一步');
    const [one] = await become('说哪一行', (all) => all[0].said);
    assert.deepEqual([one.drawn, one.code, /^第 2 行：/.test(one.said), await same()], [true, false, true, [true, true]]);
    await tap('甲');
    await ringed('上一张上点哪都是整张图', [['picked', '整张图']]);
    await agent(name, 'a[甲] --> b[后一步', 'a[甲] --> b[写通了]');
    await become('换上', (all) => all[0].drawn && !all[0].said);
    await until('新的一张', () => ev(`document.querySelector('${VIEW} svg').textContent.includes('写通了')`));
    // 整段换成另一张写不通的：不能还摆着旧的。
    await writeFile(at(name), `# 边写边画\n\n前面全换了，和原来没有一样的。\n\n另起一段。\n\n${FENCE('sequenceDiagram\n  乙=>丙: 坏')}`);
    const [other] = await become('不留旧的', (all) => all.length === 1 && all[0].said);
    assert.deepEqual([other.drawn, other.code], [false, true]);
  });

  check('find', '找字：图里的字只数一份，圈在那一格上；滚得到', async () => {
    await show(`# 找字\n\n${FILLER(1, 8)}\n\n${FENCE(SMALL('要找的字'))}\n${FILLER(20, 6)}\n\n正文里也有要找的字。\n`);
    await seek('要找的字', '1/2');
    await ringed('圈着图里那一格', [['found', '要找的字'], ['found-now', '要找的字']]);
    assert.ok(await ev(`(() => { const box = document.querySelector('.md-ring-found-now').getBoundingClientRect(); return box.top > 0 && box.bottom < innerHeight; })()`), '没滚到');
    await shot('mermaid-find');
    await frame().key('Enter');
    await counted('2/2');
    await ringed('图里那一格不再是停着的', [['found', '要找的字']]);
    await frame().key('Escape');
    await until('收起', clean);
  });

  check('find-early', '源码还露着就搜：图换上以后，每一处都圈在自己那一格上，停着的那一格在眼前；先画后搜的一样', async () => {
    const code = `flowchart LR\n${Array.from({ length: 24 }, (_, n) => `  n${n}[第 ${n} 步${n === 3 || n === 20 ? '要找的字' : '要做的事'}] --> n${n + 1}`).join('\n')}`;
    await writeFile(at('find-early.md'), `# 找字\n\n${FILLER(1, 8)}\n\n${FENCE(code)}\n${FILLER(20, 12)}\n\n正文里也有要找的字。\n`);
    const wanted = [['found', '第 3 步要找的字'], ['found', '第 20 步要找的字'], ['found-now', '第 20 步要找的字']];
    // 先搜，后画。
    const release = await early('find-early.md');
    await seek('要找的字', '1/3');
    await frame().key('Enter');
    await counted('2/3');
    await sleep(300);
    const was = await lit('md-found-now');
    assert.ok(was > 0 && was < await ev('innerHeight') && await clean(), `源码里那一处要在眼前，还没有圈：${was}`);
    release();
    await drawn();
    await ringed('先搜后画', wanted);
    await inPlace('found-now', was);
    await sleep(400);
    await shot('mermaid-find-early');
    await frame().key('Escape');
    await until('收起', clean);
    // 先画，后搜。
    await visit('find-early.md');
    await drawn();
    await seek('要找的字', '1/3');
    await frame().key('Enter');
    await counted('2/3');
    await ringed('先画后搜', wanted);
    await frame().key('Escape');
  });

  check('say-early', '源码还露着就选了字、点开了标记：图换上以后圈在那一格上，还在眼前，照样能说一句', async () => {
    const content = `# 选字\n\n${FILLER(1, 8)}\n\n${FENCE(FLOW)}\n${FILLER(20, 12)}\n`;
    await writeFile(at('say-early.md'), content);
    const choose = await early('say-early.md');
    await ev(`(() => {
      const pre = document.querySelector('${PAPER} .md-figure pre');
      pre.scrollIntoView({ block: 'center' });
      const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const at = walker.currentNode.data.indexOf('改一改');
        if (at >= 0) return getSelection().setBaseAndExtent(walker.currentNode, at, walker.currentNode, at + 3);
      }
    })()`);
    await sleep(300);
    const was = await ev(`getSelection().getRangeAt(0).getBoundingClientRect().top`);
    choose();
    await drawn();
    await ringed('选着的那几个字', [['picked', '改一改']]);
    assert.equal(await ev(`getSelection().isCollapsed`), true, '选区留在藏起来的源码里');
    await inPlace('picked', was);
    const id = await remark('这一步写细一点');
    const { quote, start } = await spanOf('say-early.md', id);
    assert.deepEqual([quote, start], ['改一改', content.indexOf('改一改')]);
    // 点开标记，后画。
    const open = await early('say-early.md');
    await ev(`document.querySelector('${PAPER} .md-figure pre').scrollIntoView({ block: 'center' })`);
    await until('标记在', async () => (await markIds()).includes(id));
    await pressMark(id);
    await sleep(500);
    const quoted = await lit('md-quoted');
    open();
    await drawn();
    await ringed('引着的那一格', [['quoted', '改一改']]);
    await inPlace('quoted', quoted);
    await fold();
  });

  check('wide', '宽图：先缩，缩到字还看得清为止，再横着滑；最左、最右一格都滑得到，点得中', async () => {
    const name = await show(`# 宽图\n\n${FENCE(WIDE)}\n${FENCE(FLOW)}`, 2);
    const seen = await ev(`(() => { const [wide, small] = document.querySelectorAll('${VIEW}'); const font = Math.min(...[...wide.querySelectorAll('g.node .nodeLabel, g.node text')].map((one) => { const box = one.getBoundingClientRect(); return parseFloat(getComputedStyle(one).fontSize) * (wide.querySelector('svg').getBoundingClientRect().width / wide.querySelector('svg').viewBox.baseVal.width); }));
      return { over: wide.scrollWidth - wide.clientWidth, small: small.scrollWidth - small.clientWidth, font, page: document.documentElement.scrollWidth <= innerWidth, paper: document.querySelector('${PAPER}').scrollWidth <= document.querySelector('${PAPER}').clientWidth }; })()`);
    assert.ok(seen.over > 100 && seen.small <= 0 && seen.page && seen.paper && seen.font >= (IOS ? 9.5 : 10.5), JSON.stringify(seen));
    await shot('mermaid-wide');
    for (const [to, words] of [[0, '第 0 步要做的事'], [1e6, '第 24 步要做的事']]) {
      await ev(`document.querySelector('${VIEW}').scrollLeft = ${to}`);
      await sleep(250);
      const inside = await ev(`(() => { const view = document.querySelector('${VIEW}').getBoundingClientRect(); const box = [...document.querySelectorAll('${VIEW} g.node')].find((one) => one.textContent.trim() === '${words}').getBoundingClientRect(); return [box.left - view.left, view.right - box.right]; })()`);
      assert.ok(inside.every((gap) => gap >= -0.5), `${words} 滑不全：${inside}`);
      await tap(words);
      await ringed(words, [['picked', words]]);
    }
    const id = await remark('最后一步');
    await ev(`document.querySelector('${VIEW}').scrollLeft = 0`);
    await sleep(250);
    await pressMark(id);
    await until('横着露出来', () => ev(`(() => { const [view, ring] = ['${VIEW}', '${PAPER} .md-ring-quoted'].map((one) => document.querySelector(one).getBoundingClientRect()); return ring.left >= view.left - 1 && ring.right <= view.right + 1; })()`));
    await fold();
    assert.equal((await spanOf(name, id)).quote, '第 24 步要做的事');
  });

  check('starts', '起跑记录：一轮只记一笔、记到了才画，稳住划掉；画到一半没了，重开先不画，点哪张画哪张；没回应照画；好好关掉的不拦', async () => {
    await rm(BOOK, { force: true });
    const content = `# 两张\n\n${FENCE(SMALL('头一张'))}\n${FENCE(SMALL('第二张'))}`;
    await writeFile(at('starts.md'), content);
    await visit('starts.md');
    await drawn(2);
    assert.equal(asked('frames/start'), 1);
    await until('划掉', async () => { const { runs, stuck } = await book(); return Object.keys(runs).length + Object.keys(stuck).length === 0; }, 15_000);
    // 别处改字、来回切换：都是画好了的，不再记。
    await mode('编辑');
    await mode('预览');
    await drawn(2);
    assert.equal(asked('frames/start'), 1);

    // 记到了，还没画完整页就没了（没来得及说一声）。
    const stall = async (path) => {
      const gate = Promise.withResolvers();
      net.held = { part: '/mermaid.js', gate: gate.promise, release: () => ((net.held = null), gate.resolve()) };
      await visit(path);
      await until('记到了', async () => Object.keys((await book()).runs).length === 1);
    };
    await stall('starts.md');
    // 真卡死的一页走的时候说不出话，过一会儿这一笔算作卡死（test/figure-rounds.test.mjs 照时间走了一遍）。这里的一页说得出：直接写成算过了的样子。
    const [{ each }] = Object.values((await book()).runs);
    await page().goto('about:blank');
    net.held.release();
    await sleep(500);
    await writeFile(BOOK, JSON.stringify({ v: 1, runs: {}, stuck: Object.fromEntries(each.map((key) => [key, Date.now()])) }));
    await visit('starts.md');
    await become('都先不画', (all) => all.length === 2 && all.every((one) => one.code && !one.drawn && one.said === HELD));
    await shot('mermaid-held');
    await click(`${PAPER} .md-figure:nth-of-type(2) .md-figure-say button`);
    await become('只画点了的', (all) => all[1].drawn && !all[0].drawn && all[0].said === HELD);
    await sleep(500);
    assert.equal((await figures())[0].drawn, false);
    await click(`${PAPER} .md-figure-say button`);
    await drawn(2);
    await until('那一笔也划掉', async () => { const { runs, stuck } = await book(); return Object.keys(runs).length + Object.keys(stuck).length === 0; }, 20_000);
    await visit('starts.md');
    await drawn(2);

    // 好好关掉的：不拦。
    await writeFile(at('starts-2.md'), content.replace('头一张', '另一张'));
    await stall('starts-2.md');
    await go('starts.md');
    await until('划掉', async () => Object.keys((await book()).runs).length === 0, 15_000);
    net.held.release();
    await visit('starts-2.md');
    await drawn(2);

    // 模块那边记不了：照画。
    net.broken = /^start$|frames\/start/;
    await writeFile(at('starts-3.md'), content.replace('头一张', '又一张'));
    await visit('starts-3.md');
    await drawn(2);
    net.broken = null;
  });

  check('held-effect', '看效果、看旧版本里点「上次没画完」那颗钮：留在原处，图画出来；点图里的格子照旧回到原文', async () => {
    const EFFECT = '.md-preview.md-effect';
    const [before, after] = [SMALL('原来的'), SMALL('换过的')];
    const stuck = async (code) => {
      await until('都划掉了', async () => Object.keys((await book()).runs).length === 0, 15_000);
      await writeFile(BOOK, JSON.stringify({ v: 1, runs: {}, stuck: { [pageKey(`${code}\n`)]: Date.now() } }));
    };
    const name = await show(`# 看效果\n\n先说一句。\n\n${FENCE(before)}`);
    const thread = await rig.remark('先说一句', '图换个字', `${PAPER} .md-body`);
    await artifact('propose', {
      file: name, thread, say: '给你一块面板', title: '换个字', controls: [{ id: 'on', kind: 'slider', label: '换', min: 0, max: 1, step: 1, value: 0 }],
      presets: [{ label: '换上', inputs: { on: 1 } }], compute: `(inputs, artifact, kit) => kit.merge(...(inputs.on ? [kit.replace('原来的', '换过的')] : []))`,
    });
    await openPanel(thread, '换上');
    await stuck(after);
    await click('button', '换上');
    await become('效果里先不画', (all) => all.length === 1 && all[0].code && all[0].said === HELD, EFFECT);
    await click(`${EFFECT} .md-figure-say button`);
    await drawn(1, EFFECT);
    assert.ok((await effectShown())?.includes('换过的'), '效果被收掉了');
    await shot('mermaid-held-effect');
    await click(`${EFFECT} .md-figure-view g.node`);
    await until('回到原文', async () => (await effectShown()) === null);
    await fold();
    // 旧版本里：不当成选了这一段。
    await saved();
    await agent(name, '原来的', '后来的');
    await until('换了', () => ev(`document.querySelector('${VIEW} svg')?.textContent.includes('后来的')`), 20_000);
    await stuck(before);
    await visit(name);
    await drawn();
    await viewVersion(-1);
    const OLD = '.md-old .md-preview';
    await become('旧版本里先不画', (all) => all.length === 1 && all[0].code && all[0].said === HELD, OLD);
    await click(`${OLD} .md-figure-say button`);
    await drawn(1, OLD);
    assert.equal(await ev(`document.querySelectorAll('${OLD} .md-ring').length`), 0, '点那颗钮选中了这一段');
    await viewVersion(0);
  });

  check('copy', '点中一格、选中字按「复制」：写完了才说，成、不成都只说一句；等着的时候又复制一次，各说各的', async () => {
    await show(DOC);
    // 底中闪的一句、弹的提示条，每出一句记一句（同样的话说两遍也算两句）。
    await ev(`(() => {
      const nodes = () => [...document.querySelectorAll('.ca-chrome .cc-hint > *'), ...${ALL}('[data-toast]')];
      const had = new Set(nodes());
      window.heard = [];
      const look = () => {
        for (const node of nodes()) if (!had.has(node)) { had.add(node); heard.push(node.textContent); }
        requestAnimationFrame(look);
      };
      look();
      window.wrote = [];
      window.answer = () => Promise.resolve();
      const refused = () => Promise.reject(new DOMException('不让写', 'NotAllowedError'));
      window.coda = { ...(window.whole = window.coda), copy: (text) => { wrote.push(text); return answer(); } };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: refused } });
    })()`);
    /** 做一下，停一会儿，回答说了哪几句。 */
    const heard = async (run) => {
      await ev(`void (heard.length = 0)`);
      await run();
      await until('说了一句', () => ev(`heard.length > 0`));
      await sleep(500);
      return ev(`heard`);
    };
    const copy = () => click(`${POP} [data-id="copy"]`);
    const BAD = '没能复制，请用系统的复制';
    await tap('改一改');
    assert.deepEqual([await heard(copy), await ev('wrote')], [['已复制'], ['改一改']], '点中一格，写成了');
    await ev(`void (document.execCommand = () => false, window.answer = () => Promise.reject(new Error('不让写')))`);
    assert.deepEqual(await heard(copy), [BAD], '点中一格，没写成');
    // 头一次还没回话，又点了别的一格复制。
    await ev(`void (window.answer = () => new Promise((_, no) => { window.refuse = () => no(new Error('不让写')); }))`);
    await ev(`void (heard.length = 0)`);
    await copy();
    await sleep(300);
    assert.deepEqual(await ev('heard'), [], '还没写完就说了');
    await ev(`void (window.answer = () => Promise.resolve())`);
    await tap('收工');
    assert.deepEqual(await heard(copy), ['已复制'], '后一次');
    assert.deepEqual(await heard(() => ev('void refuse()')), [BAD], '前一次');
    // 选中的字：先用浏览器自己的复制，不行才写剪贴板。
    await rig.pick('图下面的一段', `${PAPER} .md-body`);
    await ev(`void (window.answer = () => Promise.reject(new Error('不让写')))`);
    assert.deepEqual(await heard(copy), [BAD], '选中的字，没写成');
    assert.equal(await ev(`String(getSelection())`), '图下面的一段', '没写成，选着的字也没了');
    await ev(`void Object.assign(window, { answer: () => Promise.resolve(), wrote: [] })`);
    assert.deepEqual([await heard(copy), await ev('wrote')], [['已复制'], ['图下面的一段']], '选中的字，换一条路写成了');
    await ev(`void (delete document.execCommand)`);
    await ev(`void (window.wrote = [])`);
    assert.deepEqual([await heard(copy), await ev('wrote')], [['已复制'], []], '选中的字，浏览器自己复制的');
    await ev(`void (delete navigator.clipboard, window.coda = whole)`);
  });

  check('elsewhere', '看旧版本、看效果也是画出来的；深浅色换了跟着换；切到编辑再回来不重画', async () => {
    const name = await show(DOC);
    await saved();
    await agent(name, 'C[改一改]', 'C[新的写法]');
    await until('换了', () => ev(`document.querySelector('${VIEW} svg')?.textContent.includes('新的写法')`), 20_000);
    await viewVersion(-1);
    await drawn(1, '.md-old .md-preview');
    assert.equal(await ev(`document.querySelector('.md-old .md-figure-view svg').textContent.includes('改一改')`), true);
    await shot('mermaid-old');
    await viewVersion(0);
    await drawn();
    await ev(`window.kept = document.querySelector('${VIEW} svg')`);
    await mode('编辑');
    await mode('预览');
    await drawn();
    assert.equal(await ev(`document.querySelector('${VIEW} svg') === kept`), true, '切回来重画了');
    const colour = () => ev(`getComputedStyle(document.querySelector('${VIEW} g.node .nodeLabel, ${VIEW} g.node text')).color`);
    const day = await colour();
    await page().call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await until('深色', async () => (await colour()) !== day, 20_000);
    await drawn();
    await shot('mermaid-dark');
    await page().call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await until('回浅色', async () => (await colour()) === day, 20_000);
  });

  check('docs', '仓库里三份带图的说明文档', async () => {
    for (const name of ['architecture', 'plan-markdown', 'protocol']) {
      const content = await readFile(join(ROOT, 'docs', `${name}.md`), 'utf8');
      await writeFile(at(`${name}.md`), content);
      await visit(`${name}.md`);
      const count = [...content.matchAll(/^```mermaid$/gm)].length;
      await drawn(count);
      await ev(`document.querySelector('${PAPER} .md-figure').scrollIntoView({ block: 'center' })`);
      await sleep(300);
      await shot(`mermaid-docs-${name}`);
    }
  });
  return steps;
}
