// 「请助手做」：人在卡片上点了哪几个词。收的时候怎么认、助手读那一条时插件附的那一栏怎么写，都在这里；存在哪、怎么交在 comments.mjs。
// 词表是格式的适配器给的（`asks`，做法在哪份技能里是 `skill`，docs/module-api.md 第 10 节），这里不认识哪一种格式。
import { BufferError } from './errors.mjs';
import { WHOLE_ASKS } from './oa/asks.mjs';
import { ARTIFACT_KIND } from './protocols.mjs';

const MOST = 100; // 一句话最多带几个词、一个编号最多几个字
const named = (one) => typeof one === 'string' && one !== '' && one.length <= MOST;
const isWhole = (word) => Object.hasOwn(WHOLE_ASKS, word);

/**
 * 页面交来的 `asks`：{ on（选中的是哪一类）, words（词的编号） }。回答存下的样子，这种格式没有词表的回答 undefined。
 * 表里没有的词丢掉（页面和插件差一版时会这样），剩下的按表的次序排；形状不对抛 invalid。
 */
export function askedOf(format, value) {
  if (!format.asks) return undefined;
  const { on, words, ...rest } = Object(value) === value ? value : {};
  if (!named(on) || !Array.isArray(words) || words.length > MOST || !words.every(named) || Object.keys(rest).length > 0) throw new BufferError('invalid', 'asks 应为 { on, words: [词的编号] }');
  const whole = words.filter(isWhole);
  if (whole.length > 0) {
    if (words.length > 1) throw new BufferError('invalid', `${whole[0]} 不能和别的词一起要`);
    return { on, words: whole };
  }
  return { on, words: format.asks.all.filter(({ id }) => words.includes(id)).map(({ id }) => id) };
}

const GIVES = { edit: '直接改好', dial: '改好，再留两到四颗旋钮', pick: '给两到四个差别明显的样子' };
const ONLY = {
  see: (skill) => `这一条只看，不许写作品。照技能 ${skill}「人要的是看法，不是改动」做；指一处时 item 填这条的条目编号。`,
  dials: (skill) => `这一条只摆旋钮：画面一点都不许变，没有能调的层就先加一层全是 0 的。照技能 ${skill}「人想自己调」做，交面板时 thread 填这条的条目编号。`,
};

/** 一句话的附注；没点词的（或点的词表里已经没有了）为 undefined。 */
function noteOf({ asks, skill }, { words }) {
  if (words.length === 1 && isWhole(words[0])) return `插件附注（插件写的，不是人的原话）：${ONLY[words[0]](skill)}`;
  const wanted = asks.all.filter(({ id }) => words.includes(id));
  if (wanted.length === 0) return undefined;
  const lines = wanted.map((one, n) => `- ${one.rowTitle}·${one.title}：做法见${n === 0 ? `技能 ${skill} 的 ` : ' '}references/asks.md「${one.rowTitle}」；${GIVES[one.back]}`);
  const how = wanted.length > 1 ? '从上往下做，每样只动自己那一方面，只动说的那一处，后做的保住前面做好的。' : '只动自己那一方面，只动说的那一处。';
  const dials = wanted.filter(({ back }) => back === 'dial').length > 1 ? '旋钮合进同一块面板。' : '';
  return ['插件附注（插件照人点的词写的，不是人的原话；对不上时听原话）：', ...lines, how + dials].join('\n');
}

/** 给助手的线程：点了哪几个词（`asks`）不给，`notes` 时换成那一句的附注。没点过词的原样。 */
export function threadForAgent(thread, format, { notes = false } = {}) {
  if (!thread.messages.some((one) => one.asks)) return thread;
  return { ...thread, messages: thread.messages.map(({ asks, ...said }) => {
    const pluginNote = notes && asks && format.asks ? noteOf(format, asks) : undefined;
    return pluginNote === undefined ? said : { ...said, pluginNote };
  }) };
}

/** 人这一次说的几句：最后一次连着说的。 */
function lately({ messages }) {
  const last = messages.findLastIndex((one) => one.author.kind === 'person');
  const before = messages.findLastIndex((one, at) => at < last && one.author.kind !== 'person');
  return messages.slice(before + 1, last + 1);
}
/** 这一条最近说的几句里点着词的，信里多的那一行；没有为空数组。 */
export function askLines(thread, format, toolName) {
  if (!format.asks || !lately(thread).some((one) => one.asks && noteOf(format, one.asks))) return [];
  return [`人是点着词说的。动手前先用 ${toolName(ARTIFACT_KIND, 'threads')} 读这一条（thread 填上面的条目编号），要的是哪几样、做法在哪一节，写在它的 pluginNote 里。`];
}
/** 这一条最近说的是不是「帮我看看哪里能更好」。 */
export const onlyLooks = (thread) => lately(thread).some((one) => one.asks?.words[0] === 'see');
