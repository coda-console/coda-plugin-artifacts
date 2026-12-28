// 白板里的几种链接（直接载入编辑器和内核的源码）：存得下、规整两遍等于一遍，链接框里手打的认对，点了交给宿主的是什么。
// 模块读写同一份文件时的样子在 board-links-file.test.mjs（走打包产物）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const world = (globalThis.__links = {});
const module = (source) => source.join('\n');
const store = (name, state) => `export const ${name} = { getState: () => globalThis.__links.${state}, setState: (change) => Object.assign(globalThis.__links.${state}, change), subscribe: () => () => {} };`;
const follow = new URL('../vendor/open-artifacts/packages/editor-kit/src/follow-link.ts', import.meta.url);

const STUBS = {
  'ui/src/index': 'export const toast = { add: (one) => globalThis.__links.toasts.push(one) };',
  'editor-kit/src/index': `export const writeClipboardText = async () => {}; export * from '${follow}';`,
  'whiteboard-editor/src/services/session': 'export const maybeSession = () => globalThis.__links.session;',
  'whiteboard-editor/src/services/announce': 'export const announce = (text) => globalThis.__links.said.push(text); export const notify = () => {};',
  'whiteboard-editor/src/services/navigation': 'export const goToElement = (id) => { globalThis.__links.went.push(id); return id !== "gone"; }; export const MISSING_LINK_TARGET_MESSAGE = "不在了";',
  'whiteboard-editor/src/services/actions': 'export const canEditBoard = () => true;',
  'whiteboard-editor/src/services/file-card': 'export const enterCard = () => false;',
  'whiteboard-editor/src/services/text-format': 'export const typingRoot = () => null;',
  'whiteboard-editor/src/elements/rich-dom': 'export const LINK_CHORD_EVENT = "chord"; export const caretLinkChip = () => null; export const editableRootOf = () => null; export const placeCaretAfter = () => {};',
  'whiteboard-editor/src/lib/tools': 'export const isApplePlatform = () => true;',
  'whiteboard-editor/src/tools/gesture': '',
  'whiteboard-editor/src/tools/pen-input': 'export const pressKind = () => "mouse";',
  'whiteboard-editor/src/state/board': store('useBoard', 'board'),
  'whiteboard-editor/src/state/link-card': store('useLinkCard', 'linkCard'),
  'whiteboard-editor/src/state/selection': store('useSelection', 'selection'),
  'whiteboard-editor/src/state/tool': `${store('useTool', 'tool')} export const effectiveTool = () => "select";`,
  'whiteboard-editor/src/state/camera': store('useCamera', 'camera'),
};
globalThis.cancelAnimationFrame ??= () => {};
globalThis.location ??= { href: 'coda-view://view/index.html', origin: 'coda-view://view' };
globalThis.window ??= { addEventListener: () => {}, removeEventListener: () => {} };
const load = editorSource(STUBS);
const linkCard = await load('whiteboard-editor/src/services/link-card');
const { boardLinkTarget } = await load('whiteboard-editor/src/elements/links');
const { linkBlock } = await load('whiteboard-editor/src/lib/link-card');
const { normalizeTextLinkUrl, typedOtherLink } = await load('whiteboard-editor/src/elements/rich-text');
const links = await load('whiteboard-core/src/links');
const inline = await load('whiteboard-core/src/text/inline-markdown');
const textLinks = await load('whiteboard-core/src/text/links');
const { followLink } = await load('protocol/src/link-target');

const THREAD = 'coda://threads/00000000-0000-4000-8000-000000000001';

/** `path`：开着的白板；`answer(target)`：宿主怎么答。 */
function fresh(path = 'docs/a.board.json', answer = () => ({})) {
  Object.assign(world, {
    toasts: [], said: [], went: [], opened: [],
    session: { links: { path, open: async (target) => (world.opened.push(target), answer(target)) }, shell: null, canEdit: true },
    board: { byId: new Map(), board: { content: { elements: [] } } },
    linkCard: { card: null }, selection: { editing: null, ids: [] }, tool: { commentMode: false }, camera: {},
  });
}
const turn = () => new Promise((resolve) => setImmediate(resolve));

test('存下来的就是写的样子；认不得的不存', () => {
  for (const href of [THREAD, 'mailto:a@example.com', 'docs/plan.md', '../a.board.json#element=e3', 'x.pdf#L12', '我的 计划.md', 'readme.md']) {
    assert.equal(links.normalizeLinkHref(href), href, href);
    assert.equal(links.normalizeImageHref(href), href, href);
  }
  assert.equal(links.normalizeLinkHref('  docs/plan.md '), 'docs/plan.md');
  for (const href of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '/etc/passwd', 'ftp://x/y', 'https://a:b@example.com/', '#随便', '']) {
    assert.equal(links.normalizeLinkHref(href), undefined, href);
    assert.equal(links.normalizeImageHref(href), undefined, href);
  }
  assert.equal(links.normalizeLinkHref('#element=e3'), '#element=e3');
});

test('链接卡：新几类不写 kind；没起名字叫文件名，小字是去处', () => {
  const file = links.normalizeLinkFields({ href: 'docs/plan.md' });
  assert.deepEqual(file, { href: 'docs/plan.md' });
  assert.deepEqual(links.normalizeLinkFields({ href: THREAD, title: '那次讨论' }), { href: THREAD, title: '那次讨论' });
  assert.deepEqual(links.normalizeLinkFields({ href: 'https://example.com/' }), { href: 'https://example.com/', kind: 'web' });
  assert.deepEqual([links.linkTitle(file), links.linkSubtitle(file)], ['plan.md', 'docs/plan.md']);
  assert.deepEqual([links.linkTitle({ href: THREAD, title: '那次讨论' }), links.linkSubtitle({ href: THREAD, title: '那次讨论' })], ['那次讨论', 'Coda 会话']);
  assert.equal(links.linkSubtitle({ href: 'mailto:a%40example.com' }), 'a@example.com');
  assert.equal(links.linkSubtitle({ href: 'coda://workflow-runs/x' }), 'Coda 流程');
});

test('文字里的链接：几种都成链接，危险的和走不通的写法只留字', () => {
  const text = `[会话](${THREAD}) [计划](docs/plan.md#L3) [信](mailto:a@example.com) [坏](javascript:alert) [根](/etc/x) [数据](data:x)`;
  assert.deepEqual([...inline.markdownLinkUrls(text)], [THREAD, 'docs/plan.md#L3', 'mailto:a@example.com']);
  const tokens = inline.tokenizeInlineMarkdown(text).filter((token) => token.kind === 'link');
  assert.deepEqual(tokens.map((token) => token.href), [THREAD, 'docs/plan.md#L3', 'mailto:a@example.com']);
  for (const href of [THREAD, 'docs/plan.md', 'mailto:a@example.com']) assert.ok(textLinks.isLinkableHref(href), href);
  for (const href of ['javascript:x', '/x', 'a b.md', 'a*b.md']) assert.equal(textLinks.isLinkableHref(href), false, href);
});

test('链接框里手打的：对照表', () => {
  fresh();
  const rows = [
    ['example.com', 'https://example.com'],
    ['example.com/a', 'https://example.com/a'],
    ['example.com/a.md', 'https://example.com/a.md'],
    ['localhost:3000/x', 'https://localhost:3000/x'],
    ['https://example.com', 'https://example.com'],
    ['docs/plan.md', 'docs/plan.md'],
    ['readme.md', 'readme.md'],
    ['a.board.json', 'a.board.json'],
    ['./notes', './notes'],
    ['../x.pdf#L12', '../x.pdf#L12'],
    ['my plan.md', 'my%20plan.md'],
    [THREAD, THREAD],
    ['mailto:a@example.com', 'mailto:a@example.com'],
    ['#element=e1', '#element=e1'],
    ['javascript:alert(1)', null],
    ['ftp://example.com', null],
    ['coda:x', null],
    ['mailto:nobody', null],
  ];
  for (const [typed, expected] of rows) assert.equal(normalizeTextLinkUrl(typed), expected, typed);
  assert.equal(typedOtherLink('example.com/a'), undefined);
});

test('点了交给宿主的：相对路径按这块白板的文件夹拼好', async () => {
  const rows = [
    ['plan.md#L3', { kind: 'file', path: 'docs/plan.md', fragment: 'L3' }],
    ['../top.md', { kind: 'file', path: 'top.md' }],
    [THREAD, { kind: 'coda', url: THREAD }],
    ['mailto:b@example.com', { kind: 'mail', url: 'mailto:b@example.com', address: 'b@example.com' }],
    ['https://example.com/q', { kind: 'web', url: 'https://example.com/q' }],
  ];
  for (const [href, expected] of rows) {
    fresh();
    assert.equal(linkCard.openLink(href), true, href);
    await turn();
    assert.deepEqual(world.opened, [expected], href);
    assert.deepEqual(world.toasts, []);
  }
});

test('走出工作目录的、不认得的：点了不交给宿主，卡片说这里打不开', () => {
  for (const href of ['../../x.md', 'javascript:alert(1)', '/etc/passwd']) {
    fresh();
    assert.equal(linkBlock(href, boardLinkTarget(href)), 'unsupported', href);
    assert.equal(linkCard.openLink(href), false, href);
    assert.deepEqual(world.opened, []);
  }
  fresh('a.board.json');
  assert.equal(linkBlock('../x.md', boardLinkTarget('../x.md')), 'unsupported', '根目录下的白板，上一层就出去了');
  assert.equal(linkBlock('docs/x.md', boardLinkTarget('docs/x.md')), undefined);
});

test('宿主说就在开着的这块里：滚到那个元素；没有那一处说一句', async () => {
  fresh('docs/a.board.json', () => ({ here: 'element=n1' }));
  linkCard.openLink('a.board.json#element=n1');
  await turn();
  assert.deepEqual([world.went, world.said], [['n1'], []]);
  for (const fragment of ['element=gone', 'L12', '标题']) {
    fresh();
    linkCard.goToFragment(fragment);
    assert.deepEqual(world.said, ['没找到那一处'], fragment);
  }
  fresh('a.board.json', () => ({ notice: '已复制邮箱' }));
  linkCard.openLink('mailto:c@example.com');
  await turn();
  assert.deepEqual(world.toasts, [{ title: '已复制邮箱' }]);
});

test('随机写法：规整两遍等于一遍，认出来的去处不变', () => {
  const { int, pick } = random(99);
  const PIECES = ['https://', 'coda://threads/', 'mailto:', '#element=', '#', '../', './', 'docs/', 'a', '计', '.md', '.board.json', '@b.com', ' ', '%20', '(', ')', '*', ':', '//', '?q=1', '..', '.'];
  let kept = 0;
  for (let round = 0; round < 40000; round++) {
    const written = Array.from({ length: 1 + int(6) }, () => pick(PIECES)).join('');
    for (const normalize of [links.normalizeLinkHref, links.normalizeImageHref]) {
      const once = normalize(written);
      if (once === undefined) continue;
      kept += 1;
      assert.equal(normalize(once), once, JSON.stringify(written));
      for (const dir of ['', 'x/y']) {
        const [before, after] = [followLink(written, dir), followLink(once, dir)];
        // 网页地址里会弄坏 Markdown 的几个字符存下时编了码（原来就这样），别的几类原样。
        const encoded = (url) => url.replace(/[()[\]\\`*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
        if (before?.kind === 'web') assert.equal(after?.url, encoded(before.url), JSON.stringify(written));
        else assert.deepEqual(after, before, JSON.stringify(written));
      }
    }
  }
  assert.ok(kept > 1000, `只撞到 ${kept} 次`);
});
