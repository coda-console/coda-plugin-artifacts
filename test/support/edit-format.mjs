// 假的「按记录重放」格式（只在测试里用）：一个 .fake.edit 文件是 { timeline: { length }, edits: { 编号: { cut: [起, 止] } } }。
// 文档是 timeline 和 edits/<编号>；剪掉哪几拍记在另外那几份里，所以一处说的那一拍还在不在，要看整份才知道。
// 位置 { at: 原件上的第几拍 }，照 timeline 一份记着（tell 的 docs），看整份（wide）。撤销、重做照整份文档一项一项来。

const cut = (documents, at) => [...documents].some(([path, data]) => path.startsWith('edits/') && data.cut[0] <= at && at < data.cut[1]);

/** `flags`：{ wholeChanges, direct }。`rule(result, path, was)`：heldBy 答什么，测试里换。 */
export function editFormat(flags = {}) {
  const format = {
    ...flags,
    name: 'edit', extensions: ['.fake.edit'], typed: ['.fake.edit'],
    labels: { file: '时间线', entity: '步', persistedPaths: 'timeline、edits/<编号>', at: '位置' },
    limits: { entities: 1000, documentBytes: 65_536 },
    isPath: (path) => path === 'timeline' || /^edits\/[a-z0-9-]+$/.test(path),
    isPersisted: (path) => path !== 'cursor',
    entityId: () => null,
    countEntities: () => 0,
    parse(text) {
      const { timeline, edits } = JSON.parse(text);
      return { documents: new Map([['timeline', timeline], ...Object.entries(edits).map(([key, data]) => [`edits/${key}`, data])]), context: undefined };
    },
    serialize: (documents) => JSON.stringify({
      timeline: documents.get('timeline'),
      edits: Object.fromEntries([...documents].filter(([path]) => path.startsWith('edits/')).map(([path, data]) => [path.slice(6), data])),
    }),
    validate: () => undefined,
    merge: () => null,
    mergeIncoming: (path, current, incoming) => incoming,
    summarize: () => ({}),
    normalize: () => new Map(),
    versionForAgent: (documents) => Object.fromEntries(documents),
    compareForAgent: (before, after) => ({ before: Object.fromEntries(before), after: Object.fromEntries(after) }),
    readPlace: ([{ location }]) => ({ anchor: '', label: `第 ${location.at} 拍`, location }),
    tell: (location, documents) => ({ docs: ['timeline'], moves: true, wide: true, path: [], blocks: [`${location.at}b`], ...(documents && cut(documents, location.at) ? { gone: true } : {}) }),
    follow: (location, { documents }) => ({ location, touched: documents !== undefined && cut(documents.before, location.at) !== cut(documents.after, location.at) }),
    itemsOf: (path, data) => new Map([['', data]]),
    putItem: (path, data, item, value) => value ?? null,
    rule: () => [],
    heldBy: (result, path, was) => format.rule(result, path, was),
    sayOf: (before, after) => [...after].map(([path, data]) => `${data ? 'add' : 'remove'} ${path.slice(6)}`).join('、'),
    act: ({ id, span }) => new Map([[`edits/${id}`, { cut: span }]]),
    baseOf: () => 'base',
    editHint: '',
  };
  return format;
}

/** 一份文件：40 拍，什么都没剪。 */
export const song = (edits = {}) => JSON.stringify({ timeline: { length: 40 }, edits });
