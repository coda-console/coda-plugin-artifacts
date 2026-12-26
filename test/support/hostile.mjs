// 特意写坏的网页（html-hostile.test.mjs 的两张表）：坏样子 × 吃网页原文的入口。
// 直接跑是子进程：`node hostile.mjs <样子> <字数> <从第几个入口起> [不跑的入口,…] [no-unit]`，一个入口量完打一行 JSON。每一格量的是 CPU 时间，和机器忙不忙关系不大；
// 卡住不回的由外面掐掉，所以一条会指数回溯的正则也只红一格。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/* ---- 坏样子 ---- */

/** 每一份开头都带这一段正常的：改一处样式、改几个字、认一个锚，都拿它下手。 */
export const HEAD = '<style>.card { padding: 8px; color: red; border-radius: 4px }</style>\n<div class="card">立即购买</div>\n';
const fill = (n, piece) => piece.repeat(Math.ceil(n / piece.length));
const numbered = (n, make) => {
  const out = [];
  for (let size = 0, i = 0; size < n; i += 1) {
    const one = make(i);
    out.push(one);
    size += one.length;
  }
  return out.join('');
};
/** `open` 之后接着铺 `piece`。 */
const after = (open, piece) => (n) => open + fill(n, piece);
const styled = (piece, open = '', close = '') => (n) => `<style>${open}${fill(n, piece)}${close}</style>`;

/** 对照：一份正常的网页。上面哪一格报了错都算红（参数给错了的入口在坏样子上只是悄悄报错，等于没量）。 */
const PLAIN = '一份正常的小网页';

export const SHAPES = {
  [PLAIN]: () => '<h1>标题</h1><p>立即购买，随时能退。</p>',
  '没写完的标签一长串': after('', '<a '),
  '选择框里的和后面的格式标签各不一样': (n) => `<select>${fill(n / 2, '<b></b>')}</select>${numbered(n / 2, (i) => `<b a=${i}></b>`)}`,
  '很长的外层选择器里套几万条规则': (n) => `<style>${'a'.repeat(n / 2)}{${fill(n / 2, 'b{c:d}')}}</style>`,
  '颜色混合层层套着': (n) => `<style>.card{color:${fill(n * 0.6, 'color-mix(in srgb,')}red${fill(n * 0.4, ',red)')}}</style>`,
  '渐变层层套着': (n) => `<style>.card{background:${fill(n * 0.9, 'linear-gradient(')}red${fill(n * 0.1, ')')}}</style>`,
  '变量的回退层层套着': (n) => `<style>.card{padding:${fill(n * 0.9, 'var(--x,')}1px${fill(n * 0.1, ')')}}</style>`,
  '计算层层套着': (n) => `<style>.card{width:${fill(n * 0.8, 'calc(1px+')}1px${fill(n * 0.1, ')')}}</style>`,
  '没写完的标签带引号': after('', '<a "'),
  '标签套着标签开头': after('', '<a<'),
  '选择框里没写完的标签': after('<select>', '<a '),
  '选择框里没写完的注释': after('<select>', '<!--'),
  '选择框里带引号的半截标签': after('<select>', '<a "'),
  '选择框里层层的格式标签': after('<select>', '<b>'),
  '选择框里层层的图': after('<select>', '<svg><g>'),
  '没闭合的注释一长串': after('', '<!--'),
  '没闭合的结束标签和声明': after('', '</a <!x <?y '),
  '差一个字就够长的字母串': after('', `${'a'.repeat(3999)} `),
  '差一个字就够长的 data 地址': after('', `data:image/png;base64,${'a'.repeat(999)} `),
  'data 开头一个挨一个': after('', 'data:a,'),
  '占位记号成片': after('', '⟦省略:abc '),
  '几十段连着的注释（自定义属性）': (n) => `<style>${fill(n, `a{--a${'/**/'.repeat(40)}x;}\n`)}</style>`,
  '几十段连着的注释（叹号）': (n) => `<style>${fill(n, `a{color:red !${'/**/'.repeat(40)}x}\n`)}</style>`,
  '一大串注释最后对不上': styled('/**/', 'a{--a', 'x;}'),
  '成片的叹号': styled('!/**/', 'a{color:red ', 'important}'),
  '样式里没合上的引号带转义': styled('"\\', 'a{}', ''),
  '样式里没合上的单引号带转义': styled("'\\", 'a{}@media ', '{a{}}'),
  '样式里没合上的注释和括号': styled('a( /* ', '', ''),
  '样式里成串的空白': (n) => `<style>a{}${' '.repeat(n)}x</style>`,
  '变量的回退值前面成串空白': (n) => `<style>.card{color:var(--none,${' '.repeat(n)}x;background:#fff}</style>`,
  '上万层样式花括号': styled('a{'),
  '点号连成的层名': (n) => `<style>@layer ${fill(n, 'a.').slice(0, -1)}{a{color:red}}</style>`,
  '同一个变量定义几万次': (n) => `<style>:root{${fill(n / 2, '--a:1px;')}}${fill(n / 2, 'a{padding:var(--a)}')}</style>`,
  '变量首尾相接': (n) => `<style>:root{--a:var(--v0);${numbered(n, (i) => `--v${i}:var(--v${i + 1});`)}}a{padding:var(--a);color:var(--a);background:#fff}</style>`,
  '变量层层引两次': (n) => `<style>:root{--a:var(--v0) var(--v0);${numbered(n, (i) => `--v${i}:var(--v${i + 1}) var(--v${i + 1});`)}}a{padding:var(--a);color:var(--a)}</style>`,
  // 链比往里走的上限短：每层引两次，不设长度的顶就是两千多万份。和大小无关。
  '二十四层变量各引两次': () => `<style>:root{${Array.from({ length: 24 }, (_, i) => `--v${i}:var(--v${i + 1}) var(--v${i + 1});`).join('')}--v24:1px}a{padding:var(--v0);color:var(--v0)}</style><a>链</a>`,
  'style 属性里成片实体': (n) => `<p style="${fill(n, 'a:&amp;;')}">x</p>`,
  'style 属性里一串注释': (n) => `<p style="--a${fill(n, '/**/')}x">x</p>`,
  '上万层嵌套': after('', '<div>'),
  '上万层嵌套里头有几个字': (n) => `${fill(n, '<div>')}<p>里头的字</p>`,
  '上万层格式标签': (n) => numbered(n, (i) => `<b a=${i}>`),
  '上万层表格': after('', '<table><tr><td>'),
  '上万层模板里带标题': after('', '<template><h1>x</h1>'),
  '上万层图里带标题': after('<svg>', '<g><title>x</title>'),
  '开多收少的结束标签': (n) => fill(n / 2, '<span>') + fill(n / 2, '</div>'),
  '格式标签交错': after('', '<b><p></b>'),
  '一个标签几十万个属性': (n) => `<div ${numbered(n, (i) => `a${i} `)}>x</div>`,
  '几万个带属性的元素': (n) => numbered(n, (i) => `<p id=p${i} class="c d" title="${i}">x</p>`),
  '一模一样的元素几万个': after('', '<p>立即购买</p>'),
  '一行很长的字': after('<p>', '立即购买，随时能退。'),
  // 下面这几样是一口气很长的一串：按网页的上限量，正则整段吃会把栈压爆。
  '一张很大的内嵌图': (n) => `<img src="data:image/png;base64,${fill(n, 'iVBORw0K')}"><p>后</p>`,
  '脚本里一长串字母': (n) => `<script>var a="${fill(n, 'iVBORw0K')}"</script>`,
  '一个很长的属性值': (n) => `<p title="${fill(n, 'a')}">x</p>`,
  '一段很长的注释': (n) => `<!--${fill(n, 'a')}--><style>a{/*${fill(16, 'a')}*/}</style>`,
  '选择器里一长串带引号的字': (n) => `<style>a[title="${fill(n, 'a')}"] , a[b='${fill(16, 'a')}']{color:red}</style>`,
  '选择器里一长串转义': (n) => `<style>a[title="${fill(n, '\\a')}"]{color:red}</style>`,
  '选择器里一长串单引号转义': (n) => `<style>a[title='${fill(n, '\\a')}']{color:red}</style>`,
  '样式的值是一长串带引号的字': (n) => `<style>.card{font-family:"${fill(n, 'a')}";padding:1px}</style>`,
  '样式里一长串不带引号的地址': (n) => `<style>.card{background:url(data:x,${fill(n, '\\a')});color:red}</style>`,
  '一长串空白': (n) => `<p>${' '.repeat(n)}x</p>`,
  '样式的值是一长串没引号的字': (n) => `<style>.card{font-family:${fill(n, 'a')};padding:1px}</style>`,
  '井号后面一长串': (n) => `<style>.card{color:#${fill(n, 'a')};background:#fff}</style>`,
  '变量名是一长串转义': (n) => `<style>.card{--${fill(n, '\\a')}:1px;width:var(--x, ${fill(16, '\\a')})}</style>`,
  '成片的 &': after('', '&'),
  '成片认不全的实体': after('', '&a &# &#x '),
  '成片各不相同的实体': (n) => numbered(n, (i) => `&#${19968 + (i % 20000)};`),
  '没闭合的 style': after('<style>', 'a{color:red}'),
  '没闭合的 script': after('<script>', '<!--<script>'),
  '没闭合的 select': after('<select>', '<option>x'),
  '没闭合的 template': after('<template>', '<p>x'),
  '没闭合的标题和输入框': after('<textarea>', '<title></textare '),
  '一串没有内容的尖括号': after('', '<<>>< / > '),
};
/** 这几样按 8 MB（网页的上限）量。 */
export const BIG = new Set([
  '一行很长的字', '一张很大的内嵌图', '脚本里一长串字母', '一个很长的属性值', '一段很长的注释', '选择器里一长串带引号的字', '选择器里一长串转义', '选择器里一长串单引号转义',
  '样式的值是一长串带引号的字', '样式里一长串不带引号的地址', '一长串空白', '样式的值是一长串没引号的字', '井号后面一长串', '变量名是一长串转义',
]);

/* ---- 吃网页原文的入口 ---- */

const lib = new URL('../../plugin/lib/', import.meta.url);
const load = (path) => import(new URL(path, lib));

/** 名字 → 做什么。`ctx`：{ text, styled（改了一处样式）, worded（改了几个字）, m（各个模块） }。 */
export const ENTRIES = {
  '解析': ({ text, m }) => m.page.pageOf(text),
  '加编号': ({ text, m }) => m.stamp.stampPage(text),
  '起跑脚本和指纹': ({ text, m }) => m.core.wholeKey('f', m.core.withBoot(text, { hand: 'hand()' })),
  '折叠': ({ text, m }) => m.folds.folded(text, m.folds.foldsOf(text, m.heavy.heavy)),
  '占位换回': ({ text, m }) => m.folds.unfold([text], text, m.heavy.heavy, async function* none() {}),
  '标题': ({ text, m }) => m.title.titleOfPage(text),
  '列表里的标题': ({ text, m }) => m.head.titleOfHead(text), // 列表只读开头 16 KB，这里整份给它
  '按标题分行': ({ text, m }) => m.page.headings(text),
  '样式由谁决定': ({ text, m }) => m.why.askAbout(text, () => new Map()),
  '面板扫描': ({ text, m }) => {
    const kit = m.kit.htmlKit({ docs: { 'text/body': { text } } });
    kit.rules();
    kit.vars();
  },
  '面板试算': ({ text, m }) => {
    const kit = m.kit.htmlKit({ docs: { 'text/body': { text } } });
    // 改不了的照实报错，不算：这里只看停不停得下来。
    const tried = (work) => {
      try {
        return work();
      } catch (error) {
        if (error instanceof RangeError) throw error;
        return null;
      }
    };
    tried(() => kit.scale(['padding', 'font-size', 'border-radius', 'gap', 'width'], 1.5));
    tried(() => kit.scale('padding', 2, { vars: 'define' }));
    tried(() => kit.leading(1.2));
    tried(() => kit.recolor('#0044ff'));
    tried(() => kit.recolor('#0044ff', { in: 'a', vars: 'define' }));
    tried(() => kit.number('a', 'padding'));
    tried(() => kit.legible('a'));
    tried(() => kit.set('.card', 'padding', '12px'));
    tried(() => kit.wording([['立即购买', '马上下单']], 1));
  },
  '就地换（样式）': ({ text, styled, m }) => m.patch.patchOf(text, styled),
  '就地换（字）': ({ text, worded, m }) => m.patch.patchOf(text, worded),
  '和现在比': ({ text, worded, m }) => m.compare.compare(text, worded),
  '两份比较': ({ text, worded, m }) => m.diff.textHunks(text, worded),
  // 助手的读和写走真的模块（只有宿主是假的）：按页读到末尾，再按一处原文改。
  '工具读': async (ctx) => {
    const call = await tools(ctx);
    for (let from = 1; from;) from = (await call('read', { from })).next;
  },
  '工具写': async (ctx) => {
    const call = await tools(ctx);
    const out = await call('write', { edits: [{ old: '立即购买</div>', new: '马上下单</div>' }] });
    if (!out.written) throw new Error(`没写成：${out.message}`);
  },
  '指几个字': ({ text, m }) => m.words.wordsIn(text, { n: -1, tag: 'html' }, { text: '购买', before: '立即', after: '' }),
  '念成字': ({ text, m }) => m.words.plainOf(text),
  '立锚': ({ text, m }) => anchored(m, text),
  '认锚': ({ text, worded, m }) => anchored(m, text).map((mark) => m.anchor.findAnchor(worded, mark)),
  '跟锚': ({ text, worded, m }) => anchored(m, text).map((mark) => m.anchor.followAnchor(mark, text, worded)),
  '存锚': ({ text, worded, m }) => anchored(m, text).map((mark) => m.anchor.keepAnchor(mark, text, worded)),
  '锚叫什么': ({ text, m }) => anchored(m, text).map((mark) => m.say.labelOf(text, mark)),
  '信里说在哪': ({ text, m }) => anchored(m, text).map((location) => m.format.htmlFormat.describeAnchor({ location }, new Map([['text/body', { text }]]))),
};
/** 正中间挨着的两个元素上的锚（大小一变，正中间那个可能换了标签）。认锚那几格共用，立它花的时间只算在「立锚」里。 */
let marks;
function anchored(m, text) {
  // 文件末尾没闭合的 style、textarea 范围是空的，立不了锚（anchorOf 报「锚的范围不对」），不拿它们下手。
  const elements = m.page.pageOf(text).elements.filter((element) => element.end > element.start);
  const middle = elements.length >> 1;
  return (marks ??= elements.slice(middle, middle + 2).map(({ n }) => m.anchor.anchorOf(text, n)));
}

/** 装一个开着这份网页的模块，读、写两格共用。 */
let opened;
let close = async () => {};
async function tools({ text }) {
  if (!opened) {
    const [{ setup }, main, { TEXT_KIND }] = await Promise.all([import('./mock-coda.mjs'), import('../../plugin/main.mjs'), load('protocols.mjs')]);
    const env = await setup();
    await writeFile(join(env.workspace, 'index.html'), text);
    await main.activate(env.mock.coda);
    close = () => main.buffer.close();
    opened = (operation, input) => env.mock.invoke(TEXT_KIND, operation, { file: 'index.html', ...input }, 's1');
  }
  return opened;
}

export function textOf(shape, size) {
  if (!BIG.has(shape)) return HEAD + SHAPES[shape](size);
  // 模块认的上限是 UTF-8 字节：按上限量的这几样连开头那段在内不超过它。
  const room = size - 1024;
  const text = HEAD + SHAPES[shape](room);
  const bytes = Buffer.byteLength(text);
  return bytes <= size ? text : HEAD + SHAPES[shape](Math.floor((room * room) / bytes));
}

/** 固定的一段活（切字、记表、算哈希）这台机器现在要几毫秒 CPU：限时照它放宽，跑在省电核上、机器很挤时一样的代码要慢几倍。 */
export function unit() {
  const once = () => {
    const began = process.cpuUsage();
    const seen = new Map();
    let h = 0;
    for (let i = 0; i < 120000; i += 1) {
      const word = `tag${i % 977}-${i & 15}`;
      for (let k = 0; k < word.length; k += 1) h = Math.imul(h ^ word.charCodeAt(k), 2654435761);
      seen.set(word, { at: i, h });
    }
    const used = process.cpuUsage(began);
    return (used.user + used.system) / 1000;
  };
  return Math.min(once(), once(), once(), once(), once());
}

async function run(shape, size, from, skip, timed) {
  const names = { page: 'html/page.mjs', stamp: 'html/stamp.mjs', core: 'oa/board-core.mjs', folds: 'folds.mjs', heavy: 'html/folds.mjs', title: 'html/title.mjs', head: 'html/title-head.mjs', compare: 'html/compare.mjs', why: 'html/why.mjs', kit: 'proposal/kits/html.mjs', patch: 'html/patch.mjs', diff: 'text/diff.mjs', format: 'formats/html.mjs', words: 'html/words.mjs', anchor: 'html/anchor.mjs', say: 'html/say.mjs' };
  const m = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([name, path]) => [name, await load(path)])));
  const text = textOf(shape, size);
  const ctx = { m, text, styled: text.replace('color: red', 'color: blue'), worded: text.replace('立即购买</div>', '马上下单</div>').replaceAll('里头的字', '换过的字') };
  const print = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
  print({ ready: true, unit: timed ? unit() : 0 });
  for (const [name, work] of Object.entries(ENTRIES).slice(from)) {
    if (skip.has(name)) {
      print({ name, ms: 0 });
      continue;
    }
    const began = process.cpuUsage();
    let broke;
    try {
      await work(ctx);
    } catch (error) {
      // 栈溢出、内存不够、代码自己出错是毛病；别的报错（改不了、认不出）是入口自己的回答。工具那两格和对照那一份连报错都不该有。
      if ([RangeError, TypeError, ReferenceError].some((kind) => error instanceof kind) || name.startsWith('工具') || shape === PLAIN) broke = `${error.name}: ${error.message.slice(0, 120)}`;
    }
    const used = process.cpuUsage(began);
    print({ name, ms: Math.round((used.user + used.system) / 1000), ...(broke ? { broke } : {}) });
  }
  await close().catch(() => {});
  // 模块开着的定时器不等它。
  process.stdout.write('', () => process.exit(0));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv[2], Number(process.argv[3]), Number(process.argv[4] ?? 0), new Set((process.argv[5] ?? '').split(',')), process.argv[6] !== 'no-unit');
