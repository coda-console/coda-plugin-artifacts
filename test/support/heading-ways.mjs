// Markdown 里标题的各种写法，和照写法数出来的行号。Node 里核对文档卡和整篇停在哪（test/md-headings.test.mjs），浏览器里核对画出来的（scripts/harness-markdown.mjs）。
import { random } from './random.mjs';

/** `at` 指的标题在第 `line` 行，这一节到第 `end` 行为止（不含；没写是到文末）。没有 `line`：没有这一处。 */
export const HEADING_WAYS = [
  { name: '井号', text: '前言\n\n# 甲\n一\n## 乙\n二\n# 丙\n三\n', at: '甲', line: 3, end: 7 },
  { name: '数字开头加下划线', text: '前言\n\n1.5 版的变化\n===\n一\n\n# 后面\n', at: '15-版的变化', line: 3, end: 7 },
  { name: '数字开头加一排减号', text: '前言\n\n2026 年\n---\n一\n\n## 后面\n', at: '2026-年', line: 3, end: 7 },
  { name: '粗体加下划线', text: '前言\n\n**粗体**\n---\n一\n', at: '粗体', line: 3 },
  { name: '两行合成一个', text: '前言\n\n第一行\n第二行\n===\n一\n', at: '第一行-第二行', line: 3 },
  { name: '引用里的', text: '前言\n\n> ## 引用里\n> 一\n>\n> # 还在引用里\n\n二\n\n## 外面\n三\n', at: '引用里', line: 3, end: 10 },
  { name: '清单里的', text: '- 一\n- ## 清单里\n  二\n\n  # 还在清单里\n\n三\n\n# 外面\n四\n', at: '清单里', line: 2, end: 9 },
  { name: '后面有清单里的，不在那里断开', text: '## 甲\n\n1. 一\n\n   ## 步骤\n\n二\n\n## 乙\n', at: '甲', line: 1, end: 9 },
  { name: 'HTML 写的', text: '前言\n\n<h2 align="center">居中的</h2>\n\n一\n\n## 后面\n', at: '居中的', line: 3, end: 7 },
  { name: 'HTML 写在一层里面', text: '前言\n\n<div align="center">\n  <img src="a.png" alt="图标">\n  <h1>项目 &amp; 名字</h1>\n</div>\n\n一\n', at: '项目-名字', line: 5 },
  { name: 'HTML 跨几行', text: '<h1>\n  甲\n  <br>乙\n</h1>\n\n一\n', at: '甲-乙', line: 1 },
  { name: '写在一行中间的 HTML', text: '前言\n\n看 <h3>行里</h3>\n\n一\n', at: '行里', line: 3 },
  { name: '同一行两个，指前一个', text: '前言\n\n<h2>Alpha</h2><h2>Beta</h2>\n\n一\n\n## 后面\n', at: 'alpha', line: 3, end: 4 },
  { name: '同一行两个，指后一个', text: '前言\n\n<h2>Alpha</h2><h2>Beta</h2>\n\n一\n\n## 后面\n', at: 'beta', line: 3, end: 7 },
  { name: '折叠块里的', text: '<details>\n<summary>点开</summary>\n\n## 里面\n一\n\n</details>\n\n## 外面\n', at: '里面', line: 4, end: 9 },
  { name: '注释里的不算', text: '<!--\n# 藏着\n<h2>藏着</h2>\n-->\n\n# 露着\n', at: '藏着' },
  { name: '注释夹着空行也不算', text: '<div>\n<!--\n\n# 藏着\n\n</div> -->\n\n# 露着\n', at: '藏着' },
  { name: '夹着空行的注释后面照算', text: '<div>\n<!--\n\n# 藏着\n\n</div> -->\n\n# 露着\n', at: '露着', line: 8 },
  { name: '注释后面的照算', text: '<!--\n# 藏着\n-->\n\n# 露着\n一\n', at: '露着', line: 5 },
  { name: '代码块里的不算', text: '```sh\n# 装上\n```\n\n~~~\n# 装上\n~~~\n\n    # 装上\n\n# 后面\n', at: '装上' },
  { name: '脚本里的不算', text: '<script>\nconst a = "<h1>藏着</h1>";\n</script>\n\n# 露着\n', at: '藏着' },
  { name: '重名的头一个', text: '# 时间\n一\n# 时间\n二\n', at: '时间', line: 1, end: 3 },
  { name: '重名的第二个', text: '# 时间\n一\n\n<h1>时间</h1>\n\n二\n', at: '时间-1', line: 4 },
  { name: '引用式链接', text: '# 看[文档][那里]\n一\n\n[那里]: https://example.com/\n', at: '看文档', line: 1 },
  { name: '转义、实体、行内代码', text: '# a\\*b &amp;amp; `c<h2>` d\n一\n', at: 'ab-amp-ch2-d', line: 1 },
  { name: '图片用说明文字', text: '# ![图\\*标](a.png) 名字\n一\n', at: '图标-名字', line: 1 },
  { name: '写着地址的内嵌图片没有字', text: '# ![图标](data:image/png;base64,AA==)名字\n一\n', at: '名字', line: 1 },
  { name: 'HTML 图片：别的属性里写着 alt 的不算，用真的那个', text: '# <img title="alt 示例 alt=Wrong" src="a.png" alt="Right">\n一\n', at: 'right', line: 1 },
  { name: 'HTML 图片：别的属性里写着的那个指不到', text: '# <img title="alt 示例 alt=Wrong" src="a.png" alt="Right">\n一\n', at: 'wrong' },
  { name: 'HTML 图片：说明写了两次，先写的算数', text: '# <img alt="先写的" src="a.png" alt="后写的">\n一\n', at: '先写的', line: 1 },
  { name: 'HTML 图片：说明不带引号', text: '# <img src=a.png alt=没引号>\n一\n', at: '没引号', line: 1 },
  { name: 'HTML 图片：等号两边有空白', text: '# <img src="a.png" ALT = \'有空白\'>\n一\n', at: '有空白', line: 1 },
  { name: 'HTML 图片：斜杠隔开属性', text: '<div>\n<h2><img/src="a.png"/alt="斜杠"></h2>\n</div>\n', at: '斜杠', line: 2 },
  { name: 'HTML 图片：说明没有值', text: '# <img alt src="a.png"> 名字\n一\n', at: '图片-名字', line: 1 },
  { name: '标签里落单的引号', text: '<div>\n<h2 a"b>落单</h2>\n</div>\n', at: '落单', line: 2 },
  { name: 'HTML 正文里没写分号的数字引用', text: '<h1>Section &#65 Next</h1>\n\n一\n', at: 'section-a-next', line: 1 },
  { name: 'HTML 属性里没写分号的数字引用', text: '# <img src="a.png" alt="Section &#65 Next">\n一\n', at: 'section-a-next', line: 1 },
  { name: 'HTML 正文里没写分号的 &amp', text: '<h1>甲 R&amp D</h1>\n\n一\n', at: '甲-r-d', line: 1 },
  { name: 'HTML 属性里没写分号的 &amp', text: '# <img src="a.png" alt="甲 R&amp D">\n一\n', at: '甲-r-d', line: 1 },
  { name: 'HTML 属性里后面跟着等号、字母的不解', text: '# <img src="a.png" alt="甲&copy=1 乙&copyx">\n一\n', at: '甲copy1-乙copyx', line: 1 },
  { name: '表格下面那一排减号不是标题', text: '一 | 二\n--- | ---\n三 | 四\n\n# 后面\n', at: '一-二' },
  { name: '元数据里的不算', text: '---\n# 藏着\ntitle: a\n---\n\n# 露着\n一\n', at: '露着', line: 6 },
  { name: '回车加换行', text: '---\r\na: b\r\n---\r\n前言\r\n\r\n甲\r\n乙\r\n---\r\n一\r\n\r\n## 后面\r\n', at: '甲-乙', line: 6, end: 11 },
  { name: '夹着单独的回车', text: '前言\r\r一\n\n## 甲\n二\n\n## 乙\n', at: '甲', line: 3, end: 6 },
  { name: '行号', text: '# 甲\n一\n二\n', at: 'L2', line: 2 },
  { name: '没有那一行的数字，按标题找', text: '# 甲\n\n## 2024\n一\n', at: '2024', line: 3 },
  { name: '没有这个标题', text: '# 甲\n一\n', at: '乙' },
];

/** 拿这些写法随机拼一份，标题在哪、叫什么由拼的人自己记着。回答的 `titles` 里 `at` 是链接里的写法，`end` 是这一节到哪一行为止。 */
export function pieced(seed, count = 12) {
  const { int: roll, pick } = random(seed);
  const WORDS = ['时间', '细节', '2026 年', '1.5 版', 'Setup', '甲乙'];
  // 每种写法：回答 [几行字, 标题们]，标题写「第几行（从 0 起）、几级、画出来的字、是不是在最外层」。
  const ways = [
    (w, n) => [[`${'#'.repeat(n)} ${w}`], [[0, n, w, true]]],
    (w, n) => [[` ${'#'.repeat(n)} **${w}** \`x\` ${'#'.repeat(n)}`], [[0, n, `${w} x`, true]]],
    (w) => [[w, '==='], [[0, 1, w, true]]],
    (w) => [[`**${w}**`, '---'], [[0, 2, w, true]]],
    (w) => [[w, `又${w}`, '---'], [[0, 2, `${w} 又${w}`, true]]],
    (w, n) => [['> 引用', `> ${'#'.repeat(n)} ${w}`, '> 引用'], [[1, n, w, false]]],
    (w, n) => [['- 清单', '', `  ${'#'.repeat(n)} ${w}`, '  清单'], [[2, n, w, false]]],
    (w, n) => [[`1. ${'#'.repeat(n)} ${w}`], [[0, n, w, false]]],
    (w, n) => [[`<h${n} align="center">${w}</h${n}>`], [[0, n, w, true]]],
    (w, n) => [['<div title="a > b">', `<H${n}>`, `  ${w} &lt;<b>a</b>`, `</H${n}>`, `<h2>又一个</h2>`, '</div>'], [[1, n, `${w} <a`, true], [4, 2, '又一个', true]]],
    (w, n) => [[`<h${n}>${w}</h${n}><h${n}>又${w}</h${n}>`], [[0, n, w, true], [0, n, `又${w}`, true]]],
    (w, n) => [[`字 <h${n}>${w}</h${n}> 字`], [[0, n, w, true]]],
    (w, n) => [[`# [${w}][那里] ![图](a.png)`, `${'#'.repeat(n)} ![](a.png)`], [[0, 1, `${w} 图`, true], [1, n, '图片', true]]],
    (w) => [['<!--', `# ${w}`, `<h1>${w}</h1>`, '-->'], []],
    (w) => [['<div>', '<!--', '', `# ${w}`, '', '</div> -->'], []],
    (w) => [['```', `# ${w}`, `<h1>${w}</h1>`, '```'], []],
    (w) => [['<style>', `<h1>${w}</h1>`, '</style>'], []],
    (w) => [[`${w} 说了一句 \`<h2>\`，`, '又一句。'], []],
    (w) => [['| 甲 | 乙 |', '| --- | --- |', `| ${w} | # ${w} |`], []],
  ];
  const rows = [];
  const found = [];
  if (roll(4) === 0) rows.push('---', '# 不算', '---');
  for (let n = 0; n < count; n++) {
    const [block, titles] = pick(ways)(pick(WORDS), 1 + roll(6));
    for (const [row, level, text, top] of titles) found.push({ line: rows.length + row + 1, level, text, top });
    rows.push(...block, '');
  }
  rows.push('[那里]: https://example.com/', '');
  // 编号照文档里的规矩：小写、去标点、空白换连字符，重名的加 -1、-2。
  const taken = new Set();
  for (const [n, title] of found.entries()) {
    const base = title.text.toLowerCase().replace(/[.<]/g, '').replace(/ /g, '-');
    let at = base;
    for (let k = 1; taken.has(at); k++) at = `${base}-${k}`;
    taken.add(at);
    title.at = at;
    const next = found.slice(n + 1).find(({ top, level }) => top && level <= title.level);
    title.end = next && Math.max(next.line, title.line + 1); // 同一行两个的，至少有自己那一行
  }
  return { text: rows.join(pick(['\n', '\n', '\r\n'])), titles: found };
}
