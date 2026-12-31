// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 图片的词表，只列这一版助手真做得到的。加一个词要同时有三样：技能 `image` 的 `references/asks.md` 里那一行的做法、
 * `test/image-asks.test.mjs` 里的一道考题、真的助手照着做一遍做得好。
 */
import type { AskRow } from './table.ts';

/** 选中的是哪一类：整张图、原来的照片、圈的一块、一行字、一张小图。调色那种层没有词，只有两颗整的和输入框。 */
export type ImageKind = 'whole' | 'photo' | 'area' | 'text' | 'picture' | 'adjust';

const WHOLE: readonly ImageKind[] = ['whole', 'photo'];
const AREA: readonly ImageKind[] = ['area'];

export const IMAGE_ASKS: readonly AskRow[] = [
  // 裁剪排头一个：明暗照裁完的量，字、暗角照裁完的边摆。
  {
    name: 'crop', title: '裁剪', description: '构图、比例、水平', on: WHOLE, pick: '裁几个给我挑',
    words: [
      { name: 'level', title: '摆平', say: '把画面摆平', back: 'dial', find: '歪了 水平 地平线 转正' },
      { name: 'tight', title: '裁紧一点', say: '裁紧一点', back: 'dial', find: '裁掉 太空 近一点 放大主角' },
    ],
  },
  {
    name: 'light', title: '明暗', description: '曝光、高光、阴影、对比', on: [...WHOLE, ...AREA],
    words: [
      { name: 'lift', title: '救回暗处', say: '把暗的地方救回来', on: WHOLE, back: 'dial', find: '太暗 看不清 暗部 黑乎乎' },
      { name: 'hold', title: '压住过亮', say: '把太亮的地方压住', on: WHOLE, back: 'dial', find: '太亮 过曝 刺眼' },
      { name: 'up', title: '提亮', say: '这一块提亮', one: 'light', on: AREA, back: 'dial', find: '太暗 亮一点' },
      { name: 'down', title: '压暗', say: '这一块压暗', one: 'light', on: AREA, back: 'dial', find: '太亮 暗一点' },
      { name: 'clear', title: '更通透', say: '画面更通透', back: 'dial', find: '灰蒙蒙 发灰 有雾' },
    ],
  },
  {
    name: 'color', title: '颜色', description: '白平衡、饱和度、色调', on: [...WHOLE, ...AREA], pick: '颜色给几个我挑',
    words: [
      { name: 'warm', title: '偏暖', one: 'temperature', back: 'dial', find: '太冷 黄一点' },
      { name: 'cool', title: '偏冷', one: 'temperature', back: 'dial', find: '太黄 蓝一点' },
      { name: 'vivid', title: '更鲜', one: 'saturation', on: WHOLE, back: 'dial', find: '鲜艳 太淡' },
      { name: 'sky', title: '把天提蓝一点', say: '把天提蓝一点', on: WHOLE, back: 'dial', find: '天空 蓝天 天发白' },
      { name: 'mono', title: '黑白', say: '变成黑白', one: 'saturation', on: WHOLE },
      { name: 'fade', title: '褪成黑白', say: '褪成黑白', on: AREA },
    ],
  },
  {
    name: 'focus', title: '突出', description: '视觉重心、主次、暗角', on: [...WHOLE, ...AREA],
    words: [
      { name: 'star', title: '托出主角', say: '把主角托出来', on: WHOLE, back: 'dial', find: '重点 主体 不突出' },
      { name: 'corners', title: '四角压暗', say: '四角压暗', on: WHOLE, back: 'dial', find: '暗角' },
      { name: 'loud', title: '更抢眼', say: '让它更抢眼', one: 'weight', on: AREA, back: 'dial', find: '显眼 醒目' },
      { name: 'quiet', title: '别抢眼', say: '让它别抢眼', one: 'weight', on: AREA, back: 'dial', find: '低调 太显眼' },
      { name: 'backdrop', title: '只调背景', say: '只把背景压暗一点', on: AREA, back: 'dial', find: '外面 后面 虚化 主体不动' },
      { name: 'cut', title: '抠出来', say: '把主体抠出来', one: 'area', find: '去背景 透明 白底 抠图' },
      { name: 'swap', title: '换个背景', say: '换个背景', one: 'area', back: 'dial', find: '换背景 纯色 渐变 糊掉' },
    ],
  },
  {
    name: 'title', title: '字', description: '标题、文案、排版', on: WHOLE, pick: '标题给几个我挑',
    words: [{ name: 'line', title: '配一行标题', say: '配一行标题', back: 'dial', find: '写一行 加字' }],
  },
  {
    name: 'words', title: '字句', description: '文案', on: ['text'], pick: '字句给几个我挑',
    words: [{ name: 'short', title: '短一点', find: '太长' }, { name: 'lively', title: '活泼一点', find: '有趣 太严肃' }],
  },
  {
    name: 'look', title: '样子', description: '字号、粗细、颜色、光晕', on: ['text'], pick: '字的样子给几个我挑',
    words: [
      { name: 'bold', title: '更显眼', say: '字更显眼', one: 'weight', back: 'dial', find: '大一点 粗一点 看不清' },
      { name: 'calm', title: '更安静', say: '字更安静', one: 'weight', back: 'dial', find: '小一点 轻一点' },
      { name: 'suit', title: '和画面更配', say: '字和画面更配', find: '不搭 协调' },
    ],
  },
  {
    name: 'spot', title: '位置', description: '对齐、留白、避让', on: ['text'],
    words: [{ name: 'dodge', title: '躲开主角', say: '躲开主角', find: '挡住 让开' }, { name: 'align', title: '和别的字对齐', say: '和别的字对齐', find: '歪了 不齐' }],
  },
  {
    name: 'place', title: '位置', description: '对齐、留白、避让', on: ['picture'],
    words: [
      { name: 'aside', title: '挪到不挡的地方', say: '挪到不挡的地方', one: 'at', find: '挡住 让开' },
      { name: 'corner', title: '放角上', say: '放到角上', one: 'at', find: '角落' },
    ],
  },
  {
    name: 'blend', title: '融进去', description: '匹配颜色、投影', on: ['picture'],
    words: [
      { name: 'match', title: '光色跟上底图', say: '光色跟上底图', back: 'dial', find: '不协调 太跳' },
      { name: 'shadow', title: '加点影子', say: '加点影子', back: 'dial', find: '投影 飘着' },
    ],
  },
];
