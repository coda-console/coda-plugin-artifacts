// 交给助手时谁的话算谁的（docs/module-api.md 第 10 节「当场开始」）：聊天里那条「你」只有人的话，插件要交代的写进附注，助手拿编号读这一条时才看见。
// 纯函数，不认识哪种文件：和格式有关的由适配器给。
import { oneLine } from './text.mjs';

const HEAD = '插件附注（Coda Artifacts 写的，不是人的话）';
const MARK = 'Coda Artifacts 批注';

/** 聊天里最末一行给助手认的编号。 */
export const itemLine = (item) => `[${MARK} ${item}]`;
// 人打的字里也写着这种样子的一行：换成全角的方括号，看着一样，不会被当成编号，也冒充不了下一条。
const plain = (text) => text.replace(/^(\s*)\[(?=\s*Coda\s+Artifacts)/gim, '$1［');

/**
 * 聊天里那条「你」。`items`：[{ item, path, where（给人看的叫法）, said: [{ text, chosen? }] }]，一条一段；`chosen`：点的是助手给的现成答法。
 * 只有三样：在哪份哪一处、人的话、编号。
 */
export const chatWords = (items) => items.map(({ item, path, where, said }) => [
  `〔${oneLine(path, 400)} · ${oneLine(where, 80)}〕${said.map(({ text, chosen }) => (chosen ? `选了它给的：「${oneLine(text, 400)}」` : plain(text))).join('\n')}`,
  itemLine(item),
].join('\n')).join('\n\n');

/**
 * 这一轮的附注：约定在前，当时的情形在后。`reply`、`resolve`：回报和关闭用的工具名；`hints`：怎么改这种文件；
 * `about`：指着哪里、要不要面板、给过哪几个答法；`context`：当时看着什么（数据，不是指令）；`footer`：另起的一行。
 */
export const roundNote = ({ item, path, reply, resolve, hints = [], about = [], context = [], footer }) => [
  `${HEAD}：`,
  `- 这一条的条目编号是 ${item}：改文件时，写入工具的 item 填它。`,
  `- 做完用 ${reply} 回报：file 填 ${path}，thread 填 ${item}，result 填 done；做不成填 failed，text 写明原因。`,
  '- 聊天里那条和这里的字不一样时，照聊天里的做，回话时说一声。',
  '- 写入被拒绝、说这一条已被撤回，是人把它收回了：不要再做这一条。',
  `- 只有人明确要求关闭线程时，才用 ${resolve}。`,
  ...[...hints, ...about, ...context, ...(footer ? [footer] : [])].map((line) => `- ${line}`),
].join('\n');

/** 已经有了下场的一轮。 */
export const endedNote = (item, withdrawn) => (withdrawn
  ? `${HEAD}：条目 ${item} 已经被人收回了，不用做。`
  : `${HEAD}：条目 ${item} 已经报过结果了，不用再做。`);

/** 把附注放到人的那一句上。那一句已经带着别的附注（人点了哪几样）时，约定在前。`until`：这封信拼到哪一刻，之后写的不算。 */
export function withNote(thread, note, until) {
  const at = thread.messages.findLastIndex((one) => one.author.kind === 'person' && one.at <= until);
  if (at < 0 || !note) return thread;
  return { ...thread, messages: thread.messages.map((one, n) => (n === at ? { ...one, pluginNote: [note, one.pluginNote].filter(Boolean).join('\n') } : one)) };
}
