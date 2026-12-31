// 参数文件（.tune）的适配器：一层 JSON 对象，值只收数、字、真假，工程不装插件也能直接读。
// 一个键一个文档 keys/<键名> → { value }：两边改不同的键自动合，同一个键两边改了按文件里的算。
// 范围、控件写在面板里，不进文件。
//
// 写回保住原来的样子：context 记着读进来那份文字的排版（键的顺序、缩进、冒号和逗号两边的空白），
// serialize 在它上面套现在的值——没改的值连写法都不动，删掉的键拿掉，新键接在最后。放不下、换紧一点的排法时，值的写法照样不动。
// context 只在载入和合并外部改动时换新（buffer.mjs），自己写回之后还是旧的，所以套用时不能假设它和现在的文件一致。
import { BufferError } from '../errors.mjs';
import { tuneKit } from '../proposal/kits/tune.mjs';
import { ARTIFACT_KIND } from '../protocols.mjs';
import { cut, oneLine, plain } from '../text.mjs';
import { tunePlaces } from './tune-places.mjs';

export const TUNE_BYTES = 64 * 1024;
export const TUNE_KEYS = 200;
const PREFIX = 'keys/';
const BOM = '\uFEFF';
const FOCUS_KEYS = 40; // 告诉助手人眼前有哪些参数时最多列几个
const LISTED = 20; // 版本摘要里最多列几个键名

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const nameOf = (path) => path.slice(PREFIX.length);

/** 键名不能收的原因；能收为 undefined。__proto__ 放进对象里会变成改原型，别处拿对象装键值时就丢了。 */
function keyProblem(name) {
  if (name === '') return '键名不能是空的';
  if (name === '__proto__') return '键名不能是 __proto__';
  if (/[\u0000-\u001f\u007f]/.test(name)) return `键名 ${JSON.stringify(cut(name, 40))} 里有控制字符`;
  return undefined;
}

/** 值不能收的原因；能收为 undefined。 */
function valueProblem(value) {
  if (typeof value === 'string' || typeof value === 'boolean') return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : '超出了数能表示的范围';
  return '值只能是数、字、真假';
}

const validKey = (path) => path.startsWith(PREFIX) && keyProblem(nameOf(path)) === undefined;

/** 文档里的键值，按 Map 的先后：[[键名, 值], ...]。 */
const entriesOf = (documents) => [...documents].filter(([path]) => path.startsWith(PREFIX)).map(([path, data]) => [nameOf(path), data.value]);

// 三种排法（照原来的、两格缩进、不换行）都从「[键名, 值要写的文字]」来。
const compact = (written) => `{${written.map(([name, text]) => `${JSON.stringify(name)}:${text}`).join(',')}}`;
const standard = (written) => (written.length === 0 ? '{}\n' : `{\n${written.map(([name, text]) => `  ${JSON.stringify(name)}: ${text}`).join(',\n')}\n}\n`);

/** 按数写出来的文字。 */
const plainText = (entries) => entries.map(([name, value]) => [name, JSON.stringify(value)]);
/**
 * 值没变的连写法一起留着（1800.0、1e3、\u4e2d、超过精度的整数不被改掉），变了的、新的按数写。
 * 「没变」是和 context 那份比：改走又改回来、删了又加回来的，也写回原来的写法和位置，这样撤销、恢复之后文件一字不差。
 * 所以自己写回之后不换 context。超过精度的整数分不出相邻的两个，在这里算同一个数。
 */
function keptText({ members }, entries) {
  const was = new Map(members.map(({ key, valueText }) => [key, valueText]));
  return entries.map(([name, value]) => [name, was.has(name) && JSON.parse(was.get(name)) === value ? was.get(name) : JSON.stringify(value)]);
}

// ---- 记下排版、照着写 ----

const SPACE = /[ \t\n\r]*/y;
const STRING = /"(?:[^"\\]|\\[\s\S])*"/y;
const SCALAR = /"(?:[^"\\]|\\[\s\S])*"|true|false|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * 一份**已经确认是合法 JSON 对象**的文字拆成排版：
 * { head（{ 之前）, members: [{ lead, keyText, key, colon, valueText, trail }], inner（空对象里的空白）, tail（} 之后） }。
 * 有一个值不是数、字、真假就回答那个键名（{ nested: 键名 }）。
 */
function layoutOf(text) {
  let at = 0;
  const take = (pattern) => {
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (!found) return null;
    at = pattern.lastIndex;
    return found[0];
  };
  const head = take(SPACE);
  at++; // {
  const members = [];
  let lead = take(SPACE);
  if (text[at] === '}') return { head, members, inner: lead, tail: text.slice(at + 1) };
  for (;;) {
    const keyText = take(STRING);
    const key = JSON.parse(keyText);
    const before = take(SPACE);
    at++; // :
    const colon = `${before}:${take(SPACE)}`;
    const valueText = take(SCALAR);
    if (valueText === null) return { nested: key };
    const trail = take(SPACE);
    members.push({ lead, keyText, key, colon, valueText, trail });
    if (text[at++] === '}') return { head, members, inner: '', tail: text.slice(at) };
    lead = take(SPACE);
  }
}

/** 按记下的排版写：原有的键按原来的顺序，新键按给的先后接在后面。 */
function render({ head, members, inner, tail }, written) {
  const texts = new Map(written);
  const known = new Set(members.map((member) => member.key));
  const kept = members.filter((member) => texts.has(member.key));
  const added = written.filter(([name]) => !known.has(name));
  if (kept.length + added.length === 0) return `${head}{${members.length === 0 ? inner : ''}}${tail}`;

  const first = members[0];
  const last = members.at(-1);
  // 新键照最后一个键的样子写；原来是空对象就按两格缩进。
  const like = last ?? { lead: '\n  ', colon: ': ', trail: '\n' };
  const out = [
    ...kept.map((member) => ({ ...member, valueText: texts.get(member.key) })),
    ...added.map(([name, valueText]) => ({ lead: like.lead, keyText: JSON.stringify(name), key: name, colon: like.colon, valueText, trail: null })),
  ];
  const closing = last?.trail ?? like.trail; // } 前面的空白
  const between = members.length > 1 ? first.trail : ''; // 逗号前面的空白
  const parts = out.map((member, index) => {
    const lead = index === 0 ? (first ?? like).lead : member.lead;
    const trail = index === out.length - 1 ? closing : member.trail === null || member.key === last?.key ? between : member.trail;
    return `${lead}${member.keyText}${member.colon}${member.valueText}${trail}`;
  });
  return `${head}{${parts.join(',')}}${tail}`;
}

/** 文件内容 → { documents, context }。读不了抛 bad_file。 */
function parse(text) {
  const bad = (message) => {
    throw new BufferError('bad_file', `参数文件读不了：${message}`);
  };
  if (Buffer.byteLength(text) > TUNE_BYTES) bad(`超过 ${TUNE_BYTES / 1024} KB`);
  const bom = text.startsWith(BOM) ? BOM : '';
  const body = text.slice(bom.length);
  let value;
  try {
    value = JSON.parse(body);
  } catch (error) {
    bad(`不是合法的 JSON（${error.message}）`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) bad('最外层要是一个对象');
  // 键的顺序、重复的键都按文字里的算：JSON.parse 出来的对象把像整数的键排到前面、重复的键只剩后一个。
  const layout = layoutOf(body);
  if (layout.nested !== undefined) bad(`键 ${JSON.stringify(cut(layout.nested, 40))} 的值只能是数、字、真假`);
  if (layout.members.length > TUNE_KEYS) bad(`最多 ${TUNE_KEYS} 个键，现在有 ${layout.members.length} 个`);
  const documents = new Map();
  for (const { key, valueText } of layout.members) {
    const one = JSON.parse(valueText);
    const problem = keyProblem(key) ?? valueProblem(one);
    if (problem) bad(`键 ${JSON.stringify(cut(key, 40))}：${problem}`);
    if (documents.has(PREFIX + key)) bad(`键 ${JSON.stringify(cut(key, 40))} 写了两次`);
    documents.set(PREFIX + key, { value: one === 0 ? 0 : one }); // -0 写出去是 0，内存里也记 0
  }
  return { documents, context: { bom, layout } };
}

/**
 * 写出文件内容。照原来的排版写超了上限（原来缩进很深）就换成两格缩进，再不行不换行，没改的值写法都不动。
 * 不换行的末尾照样带一个换行，就差这一个字节时不带。这样也放不下（没改的值原来写得很长，normalize 是按最短的量的）就照样交出去：缓冲层先读一遍，读不回来就不写，等人删短。
 */
function serialize(documents, context) {
  const entries = entriesOf(documents);
  const layout = context?.layout;
  const written = layout ? keptText(layout, entries) : plainText(entries);
  const packed = compact(written);
  const ways = [...(layout ? [context.bom + render(layout, written)] : []), standard(written), `${packed}\n`, packed];
  return ways.find((text) => Buffer.byteLength(text) <= TUNE_BYTES) ?? packed;
}

export const tuneFormat = Object.freeze({
  name: 'tune',
  extensions: ['.tune'],
  typed: ['.tune'],
  // 能把值推到运行中的画面上（lib/tuning.mjs）：propose 的回答带链接，服务多几条 live 路由。
  live: true,
  // 没有 home：先收起来，首页、最近、找回都不列（docs/module-api.md 第 18 节）。留在格式表里：按路径打得开，旧的批注、版本读得到。
  labels: { file: '参数文件', whole: '整份参数', entity: '参数', persistedPaths: 'keys/<键名>', at: '参数名', atMany: '参数名' },
  limits: { entities: TUNE_KEYS, documentBytes: TUNE_BYTES },
  unwritable: `参数文件超过 ${TUNE_BYTES / 1024} KB`,

  isPath: validKey,
  isPersisted: (path) => path.startsWith(PREFIX),
  entityId: (path) => (path.startsWith(PREFIX) ? nameOf(path) : null),
  countEntities: (documents) => [...documents.keys()].filter((path) => path.startsWith(PREFIX)).length,

  parse,
  serialize,

  validate(path, data) {
    const name = nameOf(path);
    if (typeof data !== 'object' || data === null || !has(data, 'value') || Object.keys(data).length !== 1) return `${path}：应为 { value }`;
    const problem = valueProblem(data.value);
    return problem === undefined ? undefined : `参数 ${oneLine(name, 40)}：${problem}`;
  },

  // 同一个键两边改了，按文件里的算（缓冲层记一条冲突）。
  merge: () => null,
  mergeIncoming: (path, current, incoming) => incoming,

  normalize(documents, touched) {
    const changes = new Map();
    if (touched.length === 0) return changes;
    for (const path of touched) if (Object.is(documents.get(path)?.value, -0)) changes.set(path, { value: 0 });
    // 写进来之后连最省地方的写法都放不下，整批不收。
    if (Buffer.byteLength(compact(plainText(entriesOf(documents)))) > TUNE_BYTES) throw new BufferError('too_large', `写完参数文件会超过 ${TUNE_BYTES / 1024} KB，整批没有写入`);
    return changes;
  },

  summarize(changes) {
    const keys = changes.map((one) => nameOf(one.path));
    return { keys: keys.slice(0, LISTED), ...(keys.length > LISTED ? { moreKeys: keys.length - LISTED } : {}) };
  },

  versionForAgent: (documents) => ({ values: Object.fromEntries(entriesOf(documents)) }),

  compareForAgent(before, after) {
    const [old, now] = [new Map(entriesOf(before)), new Map(entriesOf(after))];
    return {
      added: Object.fromEntries([...now].filter(([name]) => !old.has(name))),
      removed: Object.fromEntries([...old].filter(([name]) => !now.has(name))),
      changed: Object.fromEntries([...now].filter(([name, value]) => old.has(name) && old.get(name) !== value).map(([name, value]) => [name, { from: old.get(name), to: value }])),
    };
  },

  ...tunePlaces,
  anchorPaths: (thread) => (thread.location?.keys ?? []).map((name) => PREFIX + name),
  anchorSummary: (thread) => (thread.location?.keys?.length ? { keys: thread.location.keys } : {}),
  // 指着的是参数名，不跟着内容挪。
  tracksAnchor: () => false,
  focusForAgent({ seeing, selected }, documents) {
    const names = (list) => (Array.isArray(list) ? list.filter((one) => typeof one === 'string' && validKey(PREFIX + one)) : []);
    const ids = names(seeing?.ids);
    const keys = names(selected?.keys);
    const thread = { location: { ...selected, keys } };
    const more = Math.max(Number.isInteger(seeing?.total) ? seeing.total : 0, ids.length) - Math.min(ids.length, FOCUS_KEYS);
    return {
      ...(ids.length > 0 ? { seeing: { keys: ids.slice(0, FOCUS_KEYS), ...(more > 0 ? { more } : {}) } } : {}),
      ...(keys.length > 0 ? { selected: { ...this.anchorSummary(thread), ...(documents ? { where: this.describeAnchor(thread, documents) } : {}) } } : {}),
    };
  },
  describeAnchor(thread, documents) {
    const names = thread.location?.keys ?? [];
    // from：人是在画面里点了哪样东西过来的，名字是画面自己起的。
    const { from } = thread.location ?? {};
    const origin = typeof from === 'string' && from !== '' ? `，从画面里的「${plain(from, 40)}」点过来` : '';
    if (names.length === 0) return `整份参数文件${origin}`;
    const one = (name) => {
      const data = documents.get(PREFIX + name);
      return `${oneLine(name, 40)}（${data ? `现在是 ${oneLine(JSON.stringify(data.value), 40)}` : '已经删了'}）`;
    };
    return `参数 ${cut(names.map(one).join('、'), 400)}${origin}`;
  },

  kit: tuneKit,
  // 助手指着哪几个参数（point）；面板不用它。
  anchorFor(names, documents) {
    const missing = names.filter((name) => !documents.has(PREFIX + name));
    if (missing.length > 0) return { missing };
    const label = `${oneLine(names.slice(0, 3).join('、'), 60)}${names.length > 3 ? ` 等 ${names.length} 个` : ''}`;
    // 批注的 location 有字数上限：名字太长时只记放得下的那几个。
    const keys = [...names];
    while (keys.length > 1 && JSON.stringify({ keys }).length > 4000) keys.pop();
    return { anchor: '', label, location: { keys } };
  },
  workUnframed: '调整面板上不画框',
  // 面板挂在整份上，不挂在清单的行上。
  wholePanel: Object.freeze({ anchor: '', label: '整份参数', location: Object.freeze({}) }),
  proposalHint: (toolName) => `人说不准要调成什么样、想自己试时，可以用 ${toolName(ARTIFACT_KIND, 'propose')} 给一块能调的面板：不用给 at，控件的 id 用参数名。`,
  editHint: '要改参数：直接改这个文件里的值（一层 JSON，值只能是数、字、真假），保存即可。',
});
