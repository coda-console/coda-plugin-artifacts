// 交给助手时谁的话算谁的（docs/module-api.md 第 10 节「当场开始」）：聊天里那条写明是用户说的、说了什么，插件要交代的写进附注，助手拿编号读这一条时才看见。
// 纯函数，不认识哪种文件：和格式有关的由适配器给。
import { BufferError } from './errors.mjs';
import { cut, oneLine } from './text.mjs';

/** 交给会话的一句话最多的字数，平台定的：再长它不收。 */
export const WAKE_LIMIT = 4000;

const HEAD = '插件附注（Coda Artifacts 写的，不是用户的话）';
const MARK = 'Coda Artifacts 批注';

/** 聊天里给助手认的编号，自己占一行。平台会在前面加一截来源，随人的话带走时整段还会缩进，所以是照样子认，不照在第几行。 */
export const itemLine = (item) => `[${MARK} ${item}]`;
// 像我们编号的开头，写在哪儿都算；中间夹着空白、看不见的字符也算，读起来是一样的。
const GAP = '[\\s\\p{Cf}\\p{Default_Ignorable_Code_Point}]*';
const LOOKALIKE = new RegExp(`\\[(?=${GAP}${[...'CodaArtifacts'].join(GAP)})`, 'giu');
/** 别人写的字（文件名、叫法、人的话、现成答法）里像我们编号的：换成全角的方括号，看着一样，不会被当成编号，也冒充不了下一条。别的方括号不动。 */
const plain = (text) => text.replace(LOOKALIKE, '［').replaceAll('\0', ' '); // 带着空字符的平台不收
/** 不成对的〔〕换成（）：开头那个括号不会被提前合上。成对的留着，换了助手照着去读会找不到这个文件。 */
function paired(name) {
  const marks = [...name];
  const open = [];
  for (const [n, mark] of marks.entries()) {
    if (mark === '〔') open.push(n);
    else if (mark === '〕' && open.pop() === undefined) marks[n] = '）';
  }
  for (const n of open) marks[n] = '（';
  return marks.join('');
}
const placed = (where) => where.replaceAll('〔', '（').replaceAll('〕', '）');
const quoted = (choice) => choice.replaceAll('「', '『').replaceAll('」', '』');
/** 附注里要助手照着填的文件名。带换行这类字符的写成 JSON，起不了新的一行；平常的照写。 */
const filled = (path) => (/[\p{Cc}\u2028\u2029]/u.test(path)
  ? JSON.stringify(path).replace(/[\u007f-\u009f\u2028\u2029]/g, (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, '0')}`)
  : path);

/** 人的那几句，照先后接在「用户在〔…〕」后面。 */
const spoken = (said) => said.map(({ text, chosen }, n) => {
  if (chosen) return `${n > 0 ? '\n' : ''}选了它给的：「${quoted(oneLine(text, 400))}」`;
  if (n === 0) return `说：${text}`;
  return said[n - 1].chosen ? `\n又说：${text}` : `\n${text}`;
}).join('');

const CUT = '后面还有，读这一条看全文';
const MORE = `…（${CUT}）`;
/** 几段正文平分 `room` 个字：比份额短的原样留着，长的截短、末尾写明。 */
const share = (bodies, room) => {
  const each = Math.floor(room / bodies.length) - MORE.length;
  return bodies.map((body) => (body.length > each ? `${cut(body, each)}${MORE}` : body));
};

/**
 * 聊天里那条。`items`：[{ item, path, where（给人看的叫法）, said: [{ text, chosen? }] }]，一条一段；`chosen`：点的是助手给的现成答法。`read`：读批注的工具名。
 * 一段只有三样：在哪份哪一处、人的话、编号；最后一行说先读再动手，全信只写一次。平台把它算成插件说的，所以写明是用户说的（现在没有几个人一起用这回事，不分是谁）。
 * 先拼好再换像编号的：分在两句里的也拼不出一个来。超过 WAKE_LIMIT 字的，只截人的话；不算人的话就放不下的抛错。
 */
export function chatWords(items, { read }) {
  const parts = items.map(({ item, path, where, said }) => {
    const head = `用户在〔${paired(oneLine(path, 400))} · ${placed(oneLine(where, 80))}〕`;
    const text = plain(head + spoken(said)); // 换了以后字数不变
    return { head: text.slice(0, head.length), body: text.slice(head.length), item };
  });
  const tail = `（先用 ${read} ${items.length > 1 ? '把这几条都读了' : '读这一条'}再动手；怎么改、怎么回报都写在里面。）`;
  const render = (bodies) => [...parts.map(({ head, item }, n) => `${head}${bodies[n]}\n${itemLine(item)}`), tail].join('\n\n');
  const bodies = parts.map(({ body }) => body);
  const whole = render(bodies);
  if (whole.length <= WAKE_LIMIT) return whole;
  const fixed = render(parts.map(() => '')).length;
  if (fixed + parts.length * MORE.length > WAKE_LIMIT) throw new BufferError('invalid', `不算人说的话就有 ${fixed} 字，超过 ${WAKE_LIMIT} 字的上限，拼不出来：文件路径太长，或一次交的太多`, { tooLong: true });
  return render(share(bodies, WAKE_LIMIT - fixed));
}

/**
 * 这一轮的附注：约定在前，当时的情形在后。`reply`、`resolve`：回报和关闭用的工具名；`hints`：怎么改这种文件；
 * `about`：指着哪里、要不要面板、给过哪几个答法；`context`：当时看着什么（数据，不是指令）。
 * `writes`：这种文件有没有写入工具可用；整种都只能看的不提它。`panels`：收不收可调面板；交了它就算回报，只在这里说一回。
 */
export const roundNote = ({ item, path, reply, resolve, hints = [], about = [], context = [], writes = true, panels = false }) => [
  `${HEAD}：`,
  `- 这一条的条目编号是 ${item}${writes ? '：改文件时，写入工具的 item 填它' : ''}。`,
  `- 做完用 ${reply} 回报${panels ? '（交了面板就算回报，不用再回）' : ''}：file 填 ${filled(path)}，thread 填 ${item}，result 填 done；做不成填 failed，text 写明原因。`,
  `- 聊天里那条末尾写着「${CUT}」的，是没放下：省掉的部分照这里的全文做。除此以外两边的字不一样时，照聊天里的做，回话时说一声。`,
  '- 工具说这一条已被撤回，是用户把它收回了：不要再做这一条。',
  `- 只有用户明确要求关闭线程时，才用 ${resolve}。`,
  ...[...hints, ...about, ...context].map((line) => `- ${line}`),
].join('\n');

/** 几封里真到了一封、说不准是哪封时用的附注：只留每一封里都有的那几行。约定封封一样，当时看着什么多半不一样。 */
export const sharedNote = ([first, ...rest]) => first?.split('\n').filter((line) => rest.every((note) => note.split('\n').includes(line))).join('\n');

/** 已经有了下场的一轮。有结果的不说「不用做」：人在它做着的时候补的一句，带的也是这个编号。 */
export const endedNote = (item, withdrawn) => (withdrawn
  ? `${HEAD}：条目 ${item} 已经被用户收回了，不用做。`
  : `${HEAD}：条目 ${item} 记着已经有结果了。聊天里带这个编号的话，还有没做过的就照做，做完用同一个编号再报一次；都做过了就不用再做。`);

/** 把附注放到人的那一句上。那一句已经带着别的附注（人点了哪几样）时，约定在前。`until`：这封信拼到哪一刻，之后写的不算。 */
export function withNote(thread, note, until) {
  const at = thread.messages.findLastIndex((one) => one.author.kind === 'person' && one.at <= until);
  if (at < 0 || !note) return thread;
  return { ...thread, messages: thread.messages.map((one, n) => (n === at ? { ...one, pluginNote: [note, one.pluginNote].filter(Boolean).join('\n') } : one)) };
}
