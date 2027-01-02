// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档的词表。选中的是哪一类：整篇；一节（从标题、从选着的字往外一圈，到下一个同级标题为止）；一段字；一张表、一张图（从其中几个字、一格往外一圈）。
 * 代码块、插图、图里的一格没有词，只能打字。
 * 每个词后面写的是它什么时候出；没写的，有字就出。
 */
import { FOUR_BY_FOUR, type AskRow, type AskTable } from './table.ts';

export type DocKind = 'whole' | 'section' | 'words' | 'table' | 'diagram';

const LONG: readonly DocKind[] = ['whole', 'section'];

/** 两颗整的（只看不改的、只摆旋钮的）哪几类有，最多几行几词。 */
export const DOC_WHOLE: AskTable<DocKind> = {
  see: ['whole', 'section', 'words', 'table', 'diagram'],
  dials: ['section', 'words'],
  most: FOUR_BY_FOUR,
};

export const DOC_ASKS: readonly AskRow[] = [
  {
    name: 'order', title: '结构', description: '小标题、结论先行、摘要', on: ['whole'],
    words: [
      { name: 'heads', title: '加小标题', say: '加上小标题', find: '分节 目录 章节' }, // 有连着五段以上没有标题
      { name: 'first', title: '先说结论', say: '把结论放到最前面', find: '重点 开门见山' },
      { name: 'brief', title: '写个摘要', say: '开头写个摘要', find: '总结 概括 太长不看' }, // 没有叫摘要、概要、TL;DR 的节，第一段也不以这几个词打头（别的写法认不出）
    ],
  },
  {
    name: 'text', title: '字句', description: '长短、好不好懂', on: LONG,
    words: [
      { name: 'trim', title: '更简短', say: '写得更简短', find: '啰嗦 精简 压缩 删减' },
      { name: 'plain', title: '更好懂', say: '写得更好懂', find: '白话 术语 通俗 看不懂' },
    ],
  },
  {
    name: 'line', title: '说法', description: '长短、好不好懂', on: ['words'], pick: '换几个说法给我挑',
    words: [
      { name: 'short', title: '短一点', say: '说短一点', find: '缩短 精简 啰嗦' }, // 二十个字以上
      { name: 'plain', title: '更好懂', say: '说得更好懂', find: '白话 术语 通俗' },
    ],
  },
  {
    name: 'form', title: '换成', description: '条目、表格、图、英文', on: ['words'],
    words: [
      { name: 'list', title: '条目', one: 'form', find: '列表 要点 分点' }, // 表格里的字、标题不出前三样
      { name: 'table', title: '表格', one: 'form', find: '对比 列表' },
      { name: 'diagram', title: '一张图', one: 'form', find: '流程图 示意图' },
      { name: 'english', title: '英文', find: '翻译 英语' }, // 非拉丁字母的字（汉字等）占一成以上；法文这类认不出，当英文
    ],
  },
  {
    name: 'add', title: '补上', description: '例子、图', on: ['section'],
    words: [
      { name: 'example', title: '举个例子', say: '补一个例子', find: '比如 抽象' },
      { name: 'draw', title: '画张图', say: '配一张图把过程画出来', find: '流程图 示意图 架构图' }, // 这一节还没有图（mermaid、图片都算）
    ],
  },
  {
    name: 'grid', title: '这张表', description: '合计、画成图、核对', on: ['table'],
    words: [
      { name: 'total', title: '加一行合计', say: '加一行合计', find: '总数 求和 平均' }, // 有一列能加的数（日期、百分比、序号不算）且格格是数，还没有合计行；这样的列过半是数、不全是时灰着
      { name: 'chart', title: '画成图', say: '照表画一张图', find: '柱状图 饼图 折线' }, // 数据行两行以上，有一列格格是数；只有过半是数的列时灰着
      { name: 'sums', title: '核对数字', say: '核对表里的数', back: 'point', find: '算错 加起来' }, // 有合计行或列，或正文里出现过表里的数（光一两位的数不算）
    ],
  },
  {
    name: 'chart', title: '这张图', description: '方向、和正文对不对得上', on: ['diagram'], pick: '换几种画法给我挑',
    words: [
      { name: 'turn', title: '换个方向', say: '图换个方向', find: '横 竖 太宽 太长' }, // 流程、状态、类、关系图
      { name: 'match', title: '和正文对一下', say: '看图和正文对不对得上', back: 'point', find: '漏 不一致' }, // 图以外还有正文段落
    ],
  },
  {
    name: 'check', title: '挑毛病', description: '错字、前后矛盾', on: LONG,
    words: [
      { name: 'typo', title: '改错字', say: '把错字改掉', find: '错别字 标点 语病' },
      { name: 'clash', title: '前后矛盾', say: '挑出前后对不上的', back: 'point', find: '不一致 冲突' },
    ],
  },
  {
    name: 'copy', title: '另存', description: '翻译、换一种格式', on: ['whole'],
    words: [
      { name: 'english', title: '英文版', say: '另存一份英文版', back: 'copy', find: '翻译 英语' }, // 全文非拉丁字母的字占一成以上
      { name: 'page', title: '做成网页', say: '另存一份做成网页', back: 'copy', find: 'html 网站 展示' },
    ],
  },
];
