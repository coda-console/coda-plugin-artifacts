// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 白板的词表。选中的是哪一类：整块白板；一张（便签、形状、文字）；几样；一个分区（连同里面的）；一张图片。
 * 箭头、表格、笔迹、贴纸、网页卡片、文件卡、圈一块、选几个字没有词，只能打字。
 * 颜色、间距、字号是程度，不做成词，归「给我几颗旋钮」。`see` 只看得到字和位置，看不到画面。
 * 每个词后面写的是它什么时候出；没写的，有字就出。数「张、件」只数有字的便签、形状、文字，另写明的除外；只看文档。
 */
import { FOUR_BY_FOUR, type AskRow, type AskTable } from './table.ts';

export type BoardKind = 'whole' | 'note' | 'several' | 'frame' | 'picture';

/** 两颗整的（只看不改的、只摆旋钮的）哪几类有，最多几行几词。 */
export const BOARD_WHOLE: AskTable<BoardKind> = {
  see: ['whole', 'note', 'several', 'frame', 'picture'],
  dials: ['whole', 'note', 'several', 'frame'],
  most: FOUR_BY_FOUR,
};

export const BOARD_ASKS: readonly AskRow[] = [
  {
    name: 'tidy', title: '整理', description: '归类、去重、对齐', on: ['whole', 'frame', 'several'],
    words: [
      { name: 'sort', title: '归类分区', say: '按内容归类分好区', on: ['whole'], find: '分组 分类 乱 框起来 标题' }, // 六张以上
      { name: 'dedupe', title: '并掉重复的', say: '把重复的并掉', on: ['whole', 'frame'], find: '去重 一样的' }, // 三张以上
      { name: 'align', title: '排整齐', say: '排整齐', on: ['whole', 'frame'], find: '对齐 间距 歪' }, // 三件以上（箭头、分区、笔迹、贴纸不算）；选几样时页面自己有对齐
      { name: 'merge', title: '合成一张', say: '合成一张', on: ['several'], find: '合并 归到一起' }, // 两张以上
      { name: 'grid', title: '做成表格', say: '做成一张表格', on: ['several'], find: '列表 对比 一行一个' }, // 三张以上
    ],
  },
  {
    name: 'clear', title: '讲清楚', description: '关系、先后、小结', on: ['whole', 'frame', 'several'],
    words: [
      { name: 'link', title: '连上关系', say: '用箭头连上关系', on: ['whole', 'several'], find: '箭头 连接 依赖' }, // 两张以上
      { name: 'flow', title: '排成流程', say: '照先后排成流程', on: ['several'], find: '步骤 顺序' }, // 三张以上
      { name: 'brief', title: '写个小结', say: '旁边写个小结', on: ['whole', 'frame'], find: '总结 概括 结论' }, // 三张以上
    ],
  },
  {
    name: 'line', title: '说法', description: '长短、好不好懂', on: ['note'], pick: '换几个说法给我挑',
    words: [
      { name: 'short', title: '短一点', say: '说短一点', find: '放不下 太长' }, // 二十个字以上
      { name: 'plain', title: '更好懂', say: '说得更好懂', find: '白话 术语' }, // 十个字以上
    ],
  },
  {
    name: 'think', title: '往下想', description: '发散、拆解', on: ['several', 'note'],
    words: [
      { name: 'more', title: '再想几个', say: '照这个再想几个', find: '头脑风暴 发散 点子' },
      { name: 'split', title: '拆成几张', say: '拆成几张', on: ['note'], find: '细化 分解 步骤' }, // 二十个字以上
    ],
  },
  {
    name: 'photo', title: '图里的', description: '照片、截图、手绘', on: ['picture'],
    words: [
      { name: 'redraw', title: '照着画出来', say: '照图画成能改的', find: '手绘 识别 转成形状' }, // 图是 PNG、JPEG、WebP（画的 SVG 插图不出）
      { name: 'text', title: '抄出字来', say: '把图里的字抄出来', find: '识别 文字 提取' }, // 同「照着画出来」
    ],
  },
  {
    name: 'check', title: '挑毛病', description: '矛盾、断头', on: ['whole'],
    words: [
      { name: 'clash', title: '说不通的', say: '挑出说不通的', back: 'point', find: '矛盾 冲突' }, // 三张以上
      { name: 'loose', title: '没接上的', say: '挑出没接上的', back: 'point', find: '孤立 断头 悬空' }, // 板上有箭头
    ],
  },
  {
    name: 'copy', title: '另存', description: '换一种格式', on: ['whole', 'frame'],
    words: [
      { name: 'doc', title: '写成文档', say: '另存一份写成文档', back: 'copy', find: 'markdown 报告 纪要' },
      { name: 'todo', title: '列成清单', say: '另存一份列成清单', back: 'copy', find: '待办 任务' },
    ],
  },
];
