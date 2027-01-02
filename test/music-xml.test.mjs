// XML 扫描器：位置对得上原文的字节，坏的说得出哪里坏。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseXml, XML_LIMITS, XmlError } from '../plugin/lib/music/xml.mjs';

const parse = (text, limits) => parseXml(Buffer.from(text), limits);
const says = (text, what, limits) => assert.throws(() => parse(text, limits), (error) => error instanceof XmlError && what.test(error.message), text.slice(0, 80));

test('每个元素、每个属性值的位置是原文里的字节位置', () => {
  const text = '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n<!-- 头 -->\r\n<根 名="鼓组 &amp; 贝斯">\r\n  <空 a=\'1\' />\r\n  <子 b="中&#x6587;">x &lt; y<![CDATA[<不是标签>]]></子 >\r\n</根>\r\n';
  const bytes = Buffer.from(text);
  const root = parseXml(bytes);
  const cut = (from, to) => bytes.subarray(from, to).toString();
  assert.equal(root.name, '根');
  assert.equal(root.attrs.get('名').value, '鼓组 & 贝斯');
  assert.equal(cut(root.attrs.get('名').from, root.attrs.get('名').to), '鼓组 &amp; 贝斯');
  assert.equal(cut(root.start, root.openEnd), '<根 名="鼓组 &amp; 贝斯">');
  assert.equal(cut(root.closeStart, root.end), '</根>');
  const [empty, child] = root.children;
  assert.equal(cut(empty.start, empty.end), "<空 a='1' />");
  assert.equal(empty.closeStart, null);
  assert.equal(child.attrs.get('b').value, '中文');
  assert.equal(cut(child.start, child.end), '<子 b="中&#x6587;">x &lt; y<![CDATA[<不是标签>]]></子 >');
  // 换掉一个属性值，别的字节一个不动。
  const { from, to } = empty.attrs.get('a');
  const changed = Buffer.concat([bytes.subarray(0, from), Buffer.from('2'), bytes.subarray(to)]);
  assert.equal(changed.toString(), text.replace("a='1'", "a='2'"));
});

test('属性值里的换行和制表符读成空格，写成字符引用的照原样', () => {
  assert.equal(parse('<a b="1\r\n2\t3&#10;4"/>').attrs.get('b').value, '1 2 3\n4');
});

test('带 DOCTYPE 的整份拒掉：外部实体、实体套实体都进不来', () => {
  says('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>', /DOCTYPE/);
  says('<?xml version="1.0"?>\n<!DOCTYPE lolz [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]><a b="&b;"/>', /DOCTYPE/);
  says('<!DOCTYPE a SYSTEM "http://example.invalid/a.dtd"><a/>', /DOCTYPE/);
  says('<a b="&x;"/>', /没有定义的实体/);
  says('<a>&x;</a>', /没有定义的实体/);
});

test('每一种坏法回一句说得出哪里坏的话', () => {
  says('', /空的/);
  says('<a>', /半截/);
  says('<a></b>', /成对/);
  says('<a/><b/>', /根元素/);
  says('x<a/>', /外面还有文字/);
  says('<a/>x', /外面还有文字/);
  says('<a b="1" b="2"/>', /两遍/);
  says('<a b=1/>', /引号/);
  says('<a b="<"/>', /有 </);
  says('<a b="1"c="2"/>', /没写完/);
  says('<a b="1', /没写完/);
  says('<!-- x', /没写完/);
  says('<a>]]></a>', /]]>/);
  says('<a b="&#0;"/>', /不合法/);
  says('<a b="& "/>', /没写完/);
  says('<a>\u0000</a>', /控制字符/);
  says('<?xml version="1.0" encoding="GBK"?><a/>', /UTF-8/);
  assert.throws(() => parseXml(Buffer.from([0x3c, 0x61, 0x3e, 0xff, 0x3c, 0x2f, 0x61, 0x3e])), /UTF-8/);
  assert.throws(() => parseXml(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<a/>', 'utf16le')])), XmlError);
});

test('套得太深、元素太多、属性太多、太大的都拒掉，不会爆栈', () => {
  says(`${'<a>'.repeat(100_000)}${'</a>'.repeat(100_000)}`, /太深/);
  assert.equal(parse(`${'<a>'.repeat(XML_LIMITS.depth)}${'</a>'.repeat(XML_LIMITS.depth)}`).name, 'a');
  says(`<a>${'<b/>'.repeat(20)}</a>`, /元素太多/, { ...XML_LIMITS, elements: 10 });
  says(`<a ${Array.from({ length: 200 }, (_, i) => `x${i}="1"`).join(' ')}/>`, /属性太多/);
  says('<a/>', /太大/, { ...XML_LIMITS, bytes: 3 });
});

test('说了里头不留的：不建节点、不数个数，只知道有没有东西；它自己的位置照记，里头写坏了照样拒', () => {
  const closed = new Set(['音']);
  const inside = (body, limits = XML_LIMITS) => parseXml(Buffer.from(`<a>${body}<b c="1"/></a>`), limits, closed);
  const many = '<n t="1" u=\'>\'/><m><n/>字</m >'.repeat(20), text = `<a><音 x="1">${many}</音><b c="1"/></a>`;
  const [notes, next] = inside(`<音 x="1">${many}</音>`, { ...XML_LIMITS, elements: 3 }).children, bytes = Buffer.from(text);
  assert.deepEqual([notes.children.length, notes.filled, notes.attrs.get('x').value, next.name, next.attrs.get('c').value], [0, true, '1', 'b', '1']);
  assert.equal(bytes.subarray(notes.openEnd, notes.closeStart).toString(), many);
  assert.equal(bytes.subarray(notes.start, notes.end).toString(), `<音 x="1">${many}</音>`);
  // 空的、只有空白和注释的，里头都是没有东西。
  for (const one of ['<音/>', '<音></音>', '<音> <!-- x --> </音>']) assert.equal(inside(one).children[0].filled, false, one);
  // 同名的套在里头，配得上对。
  assert.equal(inside('<音><音><n/></音></音>').children.length, 2);
  const bad = {
    '<音><n></m></音>': /成对/, '<音><n></音>': /成对/, '<音><n': /标签|没写完/, '<音><n t="1></音>': /没写完|有 </, '<音><n t=1/></音>': /引号/,
    '<音><n t="<"/></音>': /有 </, '<音><n t="&x;"/></音>': /没有定义/, '<音>&x;</音>': /没有定义/, '<音>]]></音>': /]]>/, '<音><!DOCTYPE x></音>': /DOCTYPE/,
  };
  for (const [body, what] of Object.entries(bad)) assert.throws(() => inside(body), (error) => error instanceof XmlError && what.test(error.message), body);
  assert.throws(() => inside(`<音>${'<n>'.repeat(300)}${'</n>'.repeat(300)}</音>`), /太深/);
  assert.throws(() => inside(`<音><n ${Array.from({ length: 200 }, (_, i) => `x${i}="1"`).join(' ')}/></音>`), /属性太多/);
});
