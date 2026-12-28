// 白板上出得去、进得来的几处（直接载入编辑器源码）：
// - 网页链接经宿主的 links 能力交给系统浏览器，打不开时说明；指到本板元素的在板内跳，不出去。
// - 「复制链接」只拷 #element=<编号>；贴到画布上、贴进链接框里都还是指向那个元素的链接。
// - 视频收不进来（说一句），同时给的图片照收；旧文件里的视频元素读得出，复制、粘贴不丢 `video`。
// - 表情贴纸直接画系统表情：产物里没有去外网取图的地址。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { boardText, parseBoardText } from '../plugin/lib/board-format.mjs';
import { editorSource } from './support/editor.mjs';

const world = (globalThis.__ways = {});
const module = (source) => source.join('\n');
const store = (name, state) => `export const ${name} = { getState: () => globalThis.__ways.${state}, setState: (change) => Object.assign(globalThis.__ways.${state}, change), subscribe: () => () => {} };`;

const STUBS = {
  'ui/src/index': 'export const toast = { add: (one) => globalThis.__ways.toasts.push(one) };',
  'editor-kit/src/index': `export const writeClipboardText = async (text) => { globalThis.__ways.copied.push(text); }; export * from '${new URL('../vendor/open-artifacts/packages/editor-kit/src/follow-link.ts', import.meta.url)}';`,
  'export-kit/src/index': module([
    'export const blobToDataUrl = async () => "data:image/png;base64,iVBORw0KGgo=";',
    'export const edgeScale = () => 1;',
    'export const drawScaled = () => ({ getContext: () => null });',
    'export const encodePreferringWebp = async () => new Blob(["x"], { type: "image/webp" });',
  ]),
  'whiteboard-editor/src/services/session': 'export const maybeSession = () => globalThis.__ways.session;',
  'whiteboard-editor/src/services/announce': 'export const announce = (text) => globalThis.__ways.said.push(text); export const notify = announce; export const refuse = (text) => (announce(text), false);',
  'whiteboard-editor/src/services/navigation': 'export const goToElement = (id) => { globalThis.__ways.went.push(id); return true; }; export const MISSING_LINK_TARGET_MESSAGE = "不在了"; export const viewCenter = () => ({ x: 0, y: 0 }); export const revealElements = () => {};',
  'whiteboard-editor/src/services/actions': 'export const canEditBoard = () => true; export const ensureEditable = () => true;',
  'whiteboard-editor/src/services/file-card': 'export const enterCard = () => false;',
  'whiteboard-editor/src/services/text-format': 'export const typingRoot = () => null;',
  'whiteboard-editor/src/elements/rich-dom': 'export const LINK_CHORD_EVENT = "chord"; export const caretLinkChip = () => null; export const editableRootOf = () => null; export const placeCaretAfter = () => {};',
  'whiteboard-editor/src/lib/tools': 'export const isApplePlatform = () => true;',
  'whiteboard-editor/src/tools/gesture': '',
  'whiteboard-editor/src/tools/pen-input': 'export const pressKind = () => "mouse";',
  'whiteboard-editor/src/state/board': `${store('useBoard', 'board')} export const changeElements = (change) => { const state = globalThis.__ways; state.added.push(...change([])); return true; };`,
  'whiteboard-editor/src/state/link-card': store('useLinkCard', 'linkCard'),
  'whiteboard-editor/src/state/selection': store('useSelection', 'selection'),
  'whiteboard-editor/src/state/tool': `${store('useTool', 'tool')} export const effectiveTool = () => "select";`,
  'whiteboard-editor/src/state/camera': store('useCamera', 'camera'),
  'whiteboard-editor/src/state/looking-back': 'export const lookingBack = () => false;',
  'whiteboard-editor/src/collab/uploads': 'export const showUpload = () => {}; export const endUpload = () => {};',
};
globalThis.cancelAnimationFrame ??= () => {};
// 和真客户端里一样：页面有自己的内部地址，window.open 点了没反应。
globalThis.location ??= { href: 'coda-view://plugin/index.html', origin: 'coda-view://plugin' };
globalThis.window ??= { open: (url) => (world.windowed.push(url), null), addEventListener: () => {}, removeEventListener: () => {}, setTimeout, clearTimeout };
const load = editorSource(STUBS);
const linkCard = await load('whiteboard-editor/src/services/link-card');
const files = await load('whiteboard-editor/src/services/files');
const { normalizeTextLinkUrl } = await load('whiteboard-editor/src/elements/rich-text');
const { linkCardFromPaste } = await load('whiteboard-core/src/edits');
const { normalizeImageHref } = await load('whiteboard-core/src/links');
const edits = await load('whiteboard-core/src/edits');
const clipboard = await load('whiteboard-core/src/clipboard');

/** 一块干净的场面；`links` 是宿主给的能力（null：没给）。 */
function fresh(links = { path: 'a.board.json', open: async (target) => void world.opened.push(target.url ?? target.path) }) {
  Object.assign(world, {
    toasts: [], copied: [], said: [], went: [], opened: [], added: [], windowed: [],
    session: { links, shell: null, canEdit: true },
    board: { byId: new Map(), board: { content: { elements: [] } } },
    linkCard: { card: null },
    selection: { editing: null, ids: [], select() {} },
    tool: { commentMode: false },
    camera: { camera: { zoom: 1, x: 0, y: 0 } },
  });
}
const turn = () => new Promise((resolve) => setImmediate(resolve));
// 同一个链接 0.7 秒内只开一次：每处用不同的地址。
let n = 0;
const web = () => `https://example.com/${++n}`;

test('网页链接交给宿主打开；指到本板元素的在板内跳，不出去', async () => {
  fresh();
  const href = web();
  assert.equal(linkCard.openLink(href), true);
  await turn();
  assert.deepEqual([world.opened, world.windowed], [[href], []], '走宿主，不走 window.open');
  assert.deepEqual(world.toasts, []);
  assert.equal(linkCard.openLink('#element=n1'), true);
  assert.deepEqual([world.went, world.opened.length], [['n1'], 1]);
});

test('打不开时说明：宿主拒绝写它给的原因；宿主没给这项能力也说，不是点了没反应', async () => {
  fresh({ open: async () => { throw new Error('只能打开网页地址'); } });
  linkCard.openLink(web());
  await turn();
  assert.deepEqual(world.toasts, [{ title: '打不开这个链接', description: '只能打开网页地址' }]);
  fresh(null);
  linkCard.openLink(web());
  assert.deepEqual(world.toasts, [{ title: '打不开这个链接', description: '这里打不开链接。' }]);
});

test('「复制链接」只拷 #element=<编号>（菜单里的和链接卡上的一样）；贴到画布上、贴进链接框、连到图片上都指向那个元素', async () => {
  fresh();
  assert.equal(await linkCard.copyElementLink('n1'), true);
  world.linkCard.card = { element: 'n2', href: '#element=n2' };
  assert.equal(await linkCard.copyLinkAddress(), true);
  world.linkCard.card = { href: 'https://example.com/kept' };
  await linkCard.copyLinkAddress();
  assert.deepEqual(world.copied, ['#element=n1', '#element=n2', 'https://example.com/kept'], '网页链接照原样');
  const [copied] = world.copied;
  assert.deepEqual([linkCardFromPaste(copied, [], { x: 0, y: 0 }, 16)?.type, linkCardFromPaste(copied, [], { x: 0, y: 0 }, 16)?.href], ['link', copied], '贴到画布上');
  assert.equal(normalizeTextLinkUrl(copied), copied, '贴进文字的链接框');
  assert.equal(normalizeImageHref(copied), copied, '贴进图片的链接框');
});

test('视频收不进来，说一句；同时给的图片照收；别的文件另说', async (t) => {
  const real = { createImageBitmap: globalThis.createImageBitmap, HTMLImageElement: globalThis.HTMLImageElement };
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  globalThis.HTMLImageElement = class {};
  t.after(() => Object.assign(globalThis, real));
  const video = (name, type) => new File(['v'], name, { type });
  const picture = new File(['p'], 'a.png', { type: 'image/png' });

  fresh();
  await files.insertFiles([video('a.mp4', 'video/mp4'), video('b.webm', 'video/webm'), video('c.mov', '')]);
  assert.deepEqual(world.toasts.map((one) => one.title), ['白板放不了视频']);
  assert.deepEqual(world.added, []);

  fresh();
  await files.insertFiles([picture, video('a.mp4', 'video/mp4')]);
  assert.deepEqual(world.toasts.map((one) => one.title), ['白板放不了视频']);
  assert.deepEqual(world.added.map((one) => [one.type, 'video' in one]), [['image', false]]);

  fresh();
  await files.insertFiles([video('a.mp4', 'video/mp4'), new File(['t'], 'a.txt', { type: 'text/plain' })]);
  assert.deepEqual(world.toasts.map((one) => one.title), ['白板放不了视频', '这种文件放不进白板']);
});

test('旧文件里的视频元素：读得出、原样存回，副本、复制粘贴都还带着 video（这版只是不放、不再新收）', () => {
  const video = { type: 'image', x: 0, y: 0, w: 320, h: 180, src: 'data:image/png;base64,iVBORw0KGgo=', video: '/_blob/' + 'a'.repeat(32) };
  const read = parseBoardText(boardText(new Map([['board/meta', { v: 1, title: '旧', order: ['v1'] }], ['elements/v1', { ...video, id: 'v1' }]]))).documents;
  assert.equal(read.get('elements/v1').video, video.video);
  const content = { elements: [{ ...read.get('elements/v1'), id: 'v1' }] };
  const twice = edits.duplicateSelection(content, new Set(['v1']));
  assert.deepEqual(twice.content.elements.map((one) => one.video), [video.video, video.video]);
  const copied = clipboard.boardClipboardCopy(content.elements, content.elements);
  const pasted = edits.pasteElements({ elements: [] }, clipboard.readBoardClipboardElements(copied.data), 0, 0);
  assert.deepEqual(pasted.content.elements.map((one) => one.video), [video.video]);
});

test('表情贴纸不去外网取图：视图和模块的产物里都没有那个地址（改动记录里提到的不算）', async () => {
  const found = [];
  let seen = 0;
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
      if (entry.isDirectory()) await walk(file);
      else if (/\.(?:m?js|css|html)$/.test(entry.name)) {
        seen += 1;
        if (/fonts\.gstatic\.com|notoemoji/.test(await readFile(file, 'utf8'))) found.push(file.pathname.split('/plugin/')[1]);
      }
    }
  };
  for (const dir of ['view/editor/', 'view/shared/', 'lib/oa/']) await walk(new URL(`../plugin/${dir}`, import.meta.url));
  assert.ok(seen > 3, '产物没看到');
  assert.deepEqual(found, []);
});
