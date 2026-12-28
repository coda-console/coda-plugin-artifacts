// 图上的一格 ↔ 源码里几个字，源码那一半（editor-kit 的 paper/mermaid/scan.ts）。画面那一半、真的画出来对不对在测试台（harness-mermaid.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { KINDS, SAMPLES, maker } from '../scripts/mermaid-samples.mjs';
import { editorSource } from './support/editor.mjs';

const { SCAN, mask } = await editorSource()('editor-kit/src/paper/mermaid/scan');
const HEAD = { flowchart: 'flow', graph: 'flow', sequenceDiagram: 'sequence', 'stateDiagram-v2': 'state', classDiagram: 'class', erDiagram: 'er', gantt: 'gantt', pie: 'pie', mindmap: 'mindmap', timeline: 'timeline' };
const scan = (code) => {
  const masked = mask(code);
  const kind = HEAD[/[\w-]+/.exec(masked)?.[0]];
  return kind ? { kind, masked, ...SCAN[kind](masked) } : null;
};
/** 找到的几样，写成「种类 编号 字@第几个字」。 */
const said = (code, kind) => scan(code).all.filter((one) => !kind || one.kind === kind).map((one) => `${one.id ?? ''}「${code.slice(one.from, one.to)}」${code.slice(0, one.from).split('\n').length}`);

test('写过两遍名字的，指后一遍；没写过名字的，指头一次写它的地方', () => {
  const code = 'flowchart LR\n  a[旧名] --> b\n  a[新名] --> c\n  c --> b';
  assert.deepEqual(said(code, 'node'), ['a「新名」3', 'b「b」2', 'c「c」3']);
});

test('连线上的字、分组的标题、带引号的、注释掉的', () => {
  const code = 'flowchart TD\n  %% a[假的] --> b\n  a["有 [括号]"] -->|是| b\n  subgraph g [一组]\n    b -- 否 --> c\n  end';
  assert.deepEqual(said(code, 'node'), ['a「有 [括号]」3', 'b「b」3', 'c「c」5']);
  assert.deepEqual(said(code, 'edge').map((one) => /「(.*?)」/.exec(one)[1]), ['是', '否']);
  assert.deepEqual(said(code, 'cluster'), ['g「一组」4']);
});

test('盖掉开头的设置和注释，一个字的位置都不挪', () => {
  const code = '---\ntitle: 甲\n---\n%%{init: {"look":"x"}}%%\nflowchart TD\n  %% 注释\n  a --> b';
  assert.equal(mask(code).length, code.length);
  assert.equal(mask(code).includes('注释') || mask(code).includes('title'), false);
  assert.deepEqual(said(code, 'node'), ['a「a」7', 'b「b」7']);
});

test('每种图的样本、六千张随机的和截断的：不抛错、不卡，说的位置都在这一段里、就是那几个字', () => {
  const began = performance.now();
  let pieces = 0;
  const look = (code) => {
    const found = scan(code);
    for (const one of found?.all ?? []) {
      pieces += 1;
      assert.ok(one.from >= 0 && one.from <= one.to && one.to <= code.length, code);
      assert.equal(found.masked.slice(one.from, one.to), one.words, code);
    }
  };
  for (const code of [...Object.values(KINDS), ...Object.values(SAMPLES)]) look(code);
  for (let seed = 1; seed <= 3000; seed += 1) {
    const code = maker(seed);
    look(code);
    look(code.slice(0, (seed * 7919) % code.length));
  }
  assert.ok(pieces > 30_000, `只认出 ${pieces} 处`);
  assert.ok(performance.now() - began < 20_000, '六千张用了二十秒以上');
});
