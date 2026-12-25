// 网页随机穿插测试（html-stress-rounds.mjs）用的那份网页，和从文字认回「哪一格现在是什么」的办法。
// 网页是固定的几段夹着几格：格子之间至少隔着两行固定的字，所以两个人改不同的格子不会碰到同一行。
// 每次改动写进格子的都是没用过的数，账上一看就知道是谁写的。parse 要求固定的几段逐字节不差：没动过的地方变了一个字节它就认不出来。
// 这里不用产品的解析器：标签自己数。

const PICTURE = `data:image/png;base64,${'iVBORw0KGgo/+AAAANSUhEUg'.repeat(60)}`;

/** 固定的字，和格子 { slot, kind }：num 是数，box 是整块可有可无的（null 是没有）。 */
const PIECES = [
  '<!doctype html>\r\n<!-- 注释里也有 <b class="t1">标签</b> 和 { 花括号 -->\n<html lang=zh-CN>\n<head>\n<meta charset="utf-8">\n<title>通知 &amp; 安排</title>\n<style>\n  /* .one { padding: 1px } 写在注释里的不算 */\n  :root { --fix: "}";\t--accent: #3b6cf6 }\n  .one {\n    margin: 0 auto;\r\n    padding: ',
  { slot: 'pad', kind: 'num' },
  'px;\n    color : var(--accent)  ;\n    border: 1px solid #ddd;\n    gap: ',
  { slot: 'gap', kind: 'num' },
  'px;\n  }\n  @media (max-width: 600px) { .one { padding: 4px } }\n  .two::before { content: "\\201C;{"; }\n  .two { font-size: 16px;\n    letter-spacing: 0;\n    margin-top: ',
  { slot: 'top', kind: 'num' },
  `px;\n  }\n</style>\n</head>\n<body class="page">\n<img class="pic" alt='一张 "图" > 这里' src="${PICTURE}">\n<header class="one">\n<h1 class="t1">春季读书会报名开始，第 `,
  { slot: 't1', kind: 'num' },
  ' 期</h1>\r\n<hr class="rule">\n</header>\n<!-- 分隔 -->\n<p class="t2">每周三晚上七点在二楼活动室碰头，编号 ',
  { slot: 't2', kind: 'num' },
  '，迟到的从后门进。</p>\n\t<br>\n<!-- 下面这块可有可无 -->\n',
  { slot: 'box', kind: 'box' },
  '<!-- 上面那块可有可无 -->\n<hr class=line>\n<ul class="two">\n<li class="t3">自带水杯和笔记本，物资单号 ',
  { slot: 't3', kind: 'num' },
  '，用完放回柜子。\n</ul>\n<script>\n  const s = "</p><p class=\\"t2\\">"; // 脚本里的标签不算\n</script>\n</body>\n</html>\n<!-- 末尾没有换行 -->',
];
/** 可有可无的那块：数是双的，它的几行用 CRLF（和文件里多数行不一样），单的用 LF。 */
const boxOf = (value) => {
  const eol = value % 2 === 0 ? '\r\n' : '\n';
  return [`<aside class="extra">${eol}  <b class="t4">临时加的一则：停车场本周施工，工单 `, `，请绕行北门。</b>${eol}</aside>${eol}`];
};

export const START = Object.freeze({ pad: 20, gap: 12, top: 30, t1: 41, t2: 42, box: 44, t3: 43 });
export const SLOTS = Object.keys(START);

export const render = (slots) => PIECES.map((one) => (typeof one === 'string' ? one : one.kind === 'num' ? slots[one.slot] : slots[one.slot] === null ? '' : boxOf(slots[one.slot]).join(slots[one.slot]))).join('');

/** 文字 → 各格现在是什么；固定的几段有一个字节不一样就是 null。 */
export function parse(text) {
  const slots = {};
  let at = 0;
  for (const one of PIECES) {
    if (typeof one !== 'string') {
      const lead = one.kind === 'box' ? [2, 1].map((value) => boxOf(value)[0]).find((head) => text.startsWith(head, at)) : '';
      if (lead === undefined) {
        slots[one.slot] = null;
        continue;
      }
      const digits = /^\d+/.exec(text.slice(at + lead.length, at + lead.length + 12))?.[0];
      if (!digits) return null;
      slots[one.slot] = Number(digits);
      at += lead.length + digits.length + (one.kind === 'box' ? boxOf(slots[one.slot])[1].length : 0);
    } else if (text.startsWith(one, at)) at += one.length;
    else return null;
  }
  return render(slots) === text ? slots : null;
}

/** 第一处对不上在哪，报错时用。 */
export function differs(text, wanted) {
  let at = 0;
  while (at < text.length && text[at] === wanted[at]) at += 1;
  return `第 ${at} 个字起：${JSON.stringify(text.slice(Math.max(0, at - 30), at + 60))}，应为 ${JSON.stringify(wanted.slice(Math.max(0, at - 30), at + 60))}`;
}

const TAGS = /<!--[\s\S]*?-->|<([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
/** 依次是哪些开始标签：[{ tag, name（class 的头一个，没有是标签名） }]。 */
export function tagsOf(text) {
  const found = [];
  TAGS.lastIndex = 0;
  for (let hit = TAGS.exec(text); hit; hit = TAGS.exec(text)) {
    const [, tag, attrs] = hit;
    if (!tag) continue;
    found.push({ tag, name: /class="?([\w-]+)/.exec(attrs)?.[1] ?? tag });
    if (tag === 'style' || tag === 'script') TAGS.lastIndex = text.indexOf(`</${tag}>`, hit.index);
  }
  return found;
}

/** 能留批注的几样：class → 它在的那一格、它自己的话里认得出的一段。 */
export const NOTED = { t1: { slot: 't1', words: '读书会' }, t2: { slot: 't2', words: '活动室' }, t3: { slot: 't3', words: '水杯' }, t4: { slot: 'box', words: '停车场' }, extra: { slot: 'box', words: '停车场' } };
