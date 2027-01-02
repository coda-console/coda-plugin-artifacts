// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页的词表。选中的是哪一类照元素自己的标签和角色认：整页；一块（卡片、一栏、列表、空处）；字（标题、段落、几个字）；按钮和链接；图片。
 * 别的（画布、视频、嵌着的框）没有词，只能打字。
 * 大小、间距、颜色、圆角、轻重都是程度，不做成词，归「给我几颗旋钮」。图片因此一个词也没有，只有两颗整的。
 * `see` 只看得到源码，看不到画面；`dials` 说的是一处时，先给它分出单独的样式，画面不变，再摆旋钮。
 * 每个词后面写的是它什么时候出；没写的都出。
 */
import { FOUR_BY_FOUR, type AskRow, type AskTable } from './table.ts';

export type PageKind = 'whole' | 'block' | 'words' | 'button' | 'picture';

const AREA: readonly PageKind[] = ['whole', 'block'];
const EVERY: readonly PageKind[] = ['whole', 'block', 'words', 'button', 'picture'];

/** 两颗整的（只看不改的、只摆旋钮的）哪几类有，最多几行几词。 */
export const PAGE_WHOLE: AskTable<PageKind> = { see: EVERY, dials: EVERY, most: FOUR_BY_FOUR };

export const PAGE_ASKS: readonly AskRow[] = [
  {
    name: 'layout', title: '版面', description: '手机上、照样添一个', on: AREA, pick: '版面给几个我挑',
    words: [
      { name: 'fit', title: '手机上排好', say: '手机上也排好', find: '窄屏 适配 响应式 挤' },
      { name: 'more', title: '照样再来一个', say: '照样子再来一个', on: ['block'], find: '加一张 复制 多一项' }, // 旁边有标签和类都一样的
    ],
  },
  {
    name: 'color', title: '颜色', description: '深色、配色', on: ['whole'], pick: '颜色给几个我挑',
    words: [
      { name: 'dark', title: '换成深色', say: '整页换成深色', find: '夜间 黑色 暗色' }, // body、html 没写底色或写的是浅色（别处铺深底的认不出）
    ],
  },
  {
    name: 'text', title: '字句', description: '长短、好不好懂', on: ['block'],
    words: [
      { name: 'trim', title: '更简短', say: '字句更简短', find: '啰嗦 精简' }, // 这一块里有字
      { name: 'plain', title: '更好懂', say: '字句更好懂', find: '白话 术语' }, // 这一块里有字
    ],
  },
  {
    name: 'line', title: '说法', description: '长短、好不好懂', on: ['words', 'button'], pick: '换几个说法给我挑',
    words: [
      { name: 'short', title: '短一点', say: '说短一点', find: '缩短 太长' }, // 里面有字（只有图标的按钮不出）
      { name: 'plain', title: '更好懂', say: '说得更好懂', find: '白话 术语' }, // 里面有字
    ],
  },
  {
    name: 'check', title: '挑毛病', description: '错字、点不动、看不清', on: ['whole'],
    words: [
      { name: 'typo', title: '改错字', say: '把错字改掉', find: '错别字 标点' },
      { name: 'dead', title: '点不动的', say: '挑出点不动的', back: 'point', find: '死链接 没反应 坏的' }, // 页面上有链接、按钮（只有假按钮的页面认不出）
      { name: 'faint', title: '看不清的', say: '挑出看不清的字', back: 'point', find: '对比度 太淡 太小' },
    ],
  },
];
