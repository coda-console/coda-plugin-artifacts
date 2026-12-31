// 假的文本适配器（只在测试里用，不进 plugin/）：一个文件一份整文本，在内核里包成 { text } 放进一个文档（路径 text/body）。
// 实现适配器接口（plugin/lib/formats/index.mjs 开头的注释）的全部成员，用 registerFormat 登记后，缓冲层就能打开 .fake.txt 文件。
// 它用来在整份文本（Markdown）接进来之前，试出内核哪些环节还只认白板（见 test/text-format.test.mjs）。
import { splices } from '../../plugin/lib/text/splices.mjs';
import { docPlaces } from './doc-places.mjs';

export const TEXT_PATH = 'text/body';

export const textFormat = Object.freeze({
  name: 'text',
  extensions: ['.fake.txt'],
  typed: ['.fake.txt'],
  labels: { file: '文本', entity: '段落', persistedPaths: TEXT_PATH, at: '位置', atMany: '位置' },
  limits: { entities: 1000, documentBytes: 1_048_576 },
  isPath: (path) => path === TEXT_PATH,
  isPersisted: (path) => path === TEXT_PATH,
  partialReads: true, // 写到一半的文件也是合法的文字
  // 整份文本是一个文档，没有按个数限额的实体。
  entityId: () => null,
  countEntities: () => 0,
  parse: (text) => ({ documents: new Map([[TEXT_PATH, { text }]]), context: undefined }),
  serialize: (documents) => documents.get(TEXT_PATH)?.text ?? '',
  validate: (path, data) => (typeof data.text === 'string' ? undefined : `${path}：text 要是字符串`),
  // 整份文本没法按字段合并：外部和内存两边都改了，以文件为准并记冲突。
  merge: () => null,
  mergeIncoming: (path, current, incoming) => incoming,
  diffText: splices,
  // 版本列表上一条只说改没改文本。
  summarize: (changes) => ({ changed: changes.length > 0 }),
  normalize: () => new Map(),
  // 给 agent 的样子：读某一版直接给文本，两版比较给出两边的文本（那一版没有这个文档时为 null）；锚点说整份文本（带字数）；改文件不用插件工具，所以最后一行不提工具名。
  versionForAgent: (documents) => ({ text: documents.get(TEXT_PATH)?.text ?? null }),
  compareForAgent: (before, after) => ({ before: before.get(TEXT_PATH)?.text ?? null, after: after.get(TEXT_PATH)?.text ?? null }),
  // 批注锚着的文档：整份文本（location.whole）；别的锚点（一处位置）没有具体的文档。
  ...docPlaces({ whole: [TEXT_PATH], of: (name) => (name === 'all' ? { anchor: 'body', label: '整份文本', location: { whole: true } } : undefined) }),
  anchorPaths: (thread) => (thread.location?.whole === true ? [TEXT_PATH] : []),
  describeAnchor: (thread, documents) => `整份文本（共 ${documents.get(TEXT_PATH)?.text.length ?? 0} 字）`,
  // 收可调面板（docs/module-api.md 的方案一节）要的两个成员：这种格式只有整份文本一个可指的东西，写作 'all'。没有 proposalHint：批注的来信不多那一句。
  kit: () => ({}),
  anchorFor: (ids) => {
    const missing = ids.filter((id) => id !== 'all');
    return missing.length > 0 ? { missing } : { anchor: 'body', label: '整份文本', location: { whole: true } };
  },
  editHint: '要改文本：直接改文件里的文字，保存即可。',
});
