// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 音乐的词表。助手的手只有剪、挪、音量、静音（工程），所以这张最短；音符、乐器、效果、速度、淡入淡出都改不了，不列。
 * 一条轨的音量、静音，剪掉选着的那一段，页面上自己动一下就好，也不列。
 * 选中的是哪一类：整首工程；一条轨（几条）；一段时间（几秒，或一个片段）；一条录音（单条的 .mp3、.wav、.m4a，只能挑毛病，不能改）。
 * 没有「帮我看看哪里能更好」：助手听不见，「挑毛病」那一行就是它看得准的。
 * 每个词后面写的是它什么时候出，由插件的 `lib/music/useful.mjs` 答。加一个词要同时有三样：技能 `music` 的 `references/asks.md` 里那一段做法、
 * `test/music-asks.test.mjs` 里的一道考题、真的助手照着做一遍做得好。
 * 「放得出声」：片段有录音、没拉伸、没停用，轨没静音。「认得出段落」：开头结尾之外还有两处以上段界（工程的标记，或过半在响的轨同在一条小节线上换片段）。
 */
import { FOUR_BY_FOUR, type AskRow, type AskTable } from './table.ts';

export type MusicKind = 'whole' | 'track' | 'time' | 'recording';

/** 两颗整的（只看不改的、只摆旋钮的）哪几类有，最多几行几词。旋钮要有两条以上调得了音量的轨。 */
export const MUSIC_WHOLE: AskTable<MusicKind> = { see: [], dials: ['whole'], most: FOUR_BY_FOUR };

export const MUSIC_ASKS: readonly AskRow[] = [
  {
    name: 'length', title: '长短', description: '删减、去空白', on: ['whole'], pick: '剪法给几个我挑',
    words: [
      { name: 'half', title: '剪到半分钟', say: '剪到半分钟左右', find: '短视频 配乐 缩短 太长' }, // 长过四十秒，认得出段落
      { name: 'gaps', title: '去掉空白', say: '去掉没声音的空白', find: '静音 停顿 空' }, // 有一小节以上所有轨都没声（没片段，或波形几乎是平的）；按秒的工程一小节算 2 秒
    ],
  },
  {
    name: 'level', title: '响度', description: '人声和伴奏', on: ['whole'],
    words: [
      { name: 'voice', title: '人声突出来', say: '人声突出来', back: 'dial', find: '听不清 唱 盖住' }, // 放得出声的轨有两条以上，其中至少一条调得了音量；轨名认不出哪条是人声，照样出，助手先问是哪条，给轨名当现成答法
    ],
  },
  {
    name: 'check', title: '挑毛病', description: '爆音、忽大忽小、空白', on: ['whole', 'track', 'time', 'recording'],
    words: [
      { name: 'clip', title: '爆音', say: '挑出爆音的地方', back: 'point', find: '破 刺耳 削波' }, // 说的那处有放得出声的录音
      { name: 'jump', title: '忽大忽小', say: '挑出忽大忽小的地方', back: 'point', find: '突然 音量 不稳' }, // 说的那处有放得出声的录音，长过八秒
      { name: 'empty', title: '空得太久', say: '挑出空得太久的地方', back: 'point', on: ['recording'], find: '静音 停顿 断' }, // 单条录音里有两秒以上没声（开头一秒以上就算，结尾要三秒以上）；工程里用「去掉空白」
    ],
  },
];
