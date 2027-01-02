// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 三维模型的词表，只列这一版助手真做得到的。加一个词要同时有三样：技能 `three-d` 的 `references/asks.md` 里那一段做法、
 * `test/three-d-asks.test.mjs` 里的一道考题、真的助手照着做一遍做得好。
 * 一个词对选着的这几件眼下有没有用，另在插件的 `lib/three-d/useful.mjs`：带花纹的染不鲜，已经够糙的没法更哑。
 */
import type { AskRow } from './table.ts';

/** 选中的是哪一类：整个模型、一件、几件。 */
export type ModelKind = 'whole' | 'part' | 'parts';

const PARTS: readonly ModelKind[] = ['part', 'parts'];
const SEVERAL: readonly ModelKind[] = ['parts'];

export const MODEL_ASKS: readonly AskRow[] = [
  {
    name: 'color', title: '颜色', description: '深浅、浓淡、配色', on: ['whole', ...PARTS], pick: '颜色给几个我挑',
    words: [
      // 配套排头一个：先定颜色，再调深浅。
      { name: 'match', title: '配成一套', say: '颜色配成一套', on: SEVERAL, find: '统一 一样 协调 不搭' },
      { name: 'darker', title: '更暗', one: 'light', back: 'dial', find: '深一点 太亮 太浅' },
      { name: 'lighter', title: '更亮', one: 'light', back: 'dial', find: '浅一点 太暗 太深' },
      { name: 'vivid', title: '更鲜', one: 'saturation', back: 'dial', find: '鲜艳 太淡 太灰' },
      { name: 'muted', title: '更素', one: 'saturation', back: 'dial', find: '淡一点 太艳 低调' },
    ],
  },
  {
    name: 'finish', title: '质感', description: '粗糙、反光、金属', on: PARTS,
    words: [
      { name: 'metal', title: '像金属', say: '做成像金属', back: 'dial', find: '铁 铜 不锈钢' },
      { name: 'gloss', title: '亮面一点', say: '亮面一点', one: 'rough', back: 'dial', find: '光滑 反光 抛光' },
      { name: 'matte', title: '哑一点', say: '哑一点', one: 'rough', back: 'dial', find: '磨砂 太反光 亚光' },
    ],
  },
  {
    name: 'size', title: '大小', description: '缩放', on: PARTS,
    words: [
      { name: 'bigger', title: '大一点', say: '大一点', one: 'size', back: 'dial', find: '放大 太小' },
      { name: 'smaller', title: '小一点', say: '小一点', one: 'size', back: 'dial', find: '缩小 太大' },
    ],
  },
  {
    name: 'place', title: '摆放', description: '角度、落地、间距、对齐', on: PARTS,
    words: [
      { name: 'upright', title: '摆正', say: '摆正', find: '歪了 斜了 转回来' },
      { name: 'settle', title: '放稳', say: '放稳', find: '悬着 飘着 落地 浮空' },
      // 排整齐在前：先对齐、匀开，再说松紧。
      { name: 'row', title: '排整齐', say: '排整齐', on: SEVERAL, find: '对齐 一排 间隔 乱' },
      { name: 'closer', title: '靠拢', say: '靠拢一点', one: 'gap', on: SEVERAL, back: 'dial', find: '太散 近一点 挤' },
      { name: 'apart', title: '分开', say: '分开一点', one: 'gap', on: SEVERAL, back: 'dial', find: '太挤 远一点 散开' },
    ],
  },
];
