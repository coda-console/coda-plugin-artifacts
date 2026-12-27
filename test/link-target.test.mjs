// 认链接（vendor/…/protocol/src/link-target.ts）：对照表，和随机写法的几条保证。
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import test from 'node:test';
import {
  MAX_LINK_CHARS, OPENABLE_EXTENSIONS, codaLinkLabel, describeLink, folderOf, followLink, fragmentLine, fragmentSlug, headingIds, linkName,
  parseLink, resolveLinkPath, typedFileLink,
} from '../vendor/open-artifacts/packages/protocol/src/link-target.ts';
import { FORMATS } from '../plugin/view/host/formats/index.mjs';
import { random } from './support/random.mjs';

const THREAD = 'coda://threads/00000000-0000-4000-8000-000000000001';

test('认链接：对照表', () => {
  const rows = [
    ['https://example.com/a?b=1#c', { kind: 'web', url: 'https://example.com/a?b=1#c' }],
    ['HTTP://example.com', { kind: 'web', url: 'HTTP://example.com' }],
    ['  https://example.com/  ', { kind: 'web', url: 'https://example.com/' }],
    ['http://127.0.0.1:8080/x', { kind: 'web', url: 'http://127.0.0.1:8080/x' }],
    ['https://user:pw@example.com/', undefined],
    ['https://user@example.com/', undefined],
    ['https:example.com', undefined],
    ['https:///etc/passwd', undefined],
    ['https://exa mple.com', undefined],
    [THREAD, { kind: 'coda', url: THREAD }],
    ['coda://workflow-runs/00000000-0000-4000-8000-000000000002', { kind: 'coda', url: 'coda://workflow-runs/00000000-0000-4000-8000-000000000002' }],
    ['coda:threads/x', undefined],
    ['coda://', undefined],
    ['coda://threads', undefined],
    ['coda-view://service/files/x', undefined],
    ['mailto:a@example.com', { kind: 'mail', url: 'mailto:a@example.com', address: 'a@example.com' }],
    ['mailto:a%40example.com?subject=hi', { kind: 'mail', url: 'mailto:a%40example.com?subject=hi', address: 'a@example.com' }],
    ['mailto:', undefined],
    ['mailto:nobody', undefined],
    ['#标题', { kind: 'anchor', fragment: '标题' }],
    ['#element=e3', { kind: 'anchor', fragment: 'element=e3' }],
    ['#', undefined],
    ['docs/plan.md', { kind: 'file', path: 'docs/plan.md' }],
    ['../a.board.json', { kind: 'file', path: '../a.board.json' }],
    ['./x.pdf#L12', { kind: 'file', path: './x.pdf', fragment: 'L12' }],
    ['x.md?plain=1#二', { kind: 'file', path: 'x.md', fragment: '二' }],
    ['docs/%E8%AE%A1%E5%88%92.md', { kind: 'file', path: 'docs/计划.md' }],
    ['我的 计划.md', { kind: 'file', path: '我的 计划.md' }],
    ['folder/', { kind: 'file', path: 'folder/' }],
    ['%2e%2e/x', undefined],
    ['a%2Fb', undefined],
    ['a%5Cb', undefined],
    ['a%00b', undefined],
    ['a%zz', undefined],
    ['/etc/passwd', undefined],
    ['//example.com/x', undefined],
    ['\\\\server\\x', undefined],
    ['javascript:alert(1)', undefined],
    ['JavaScript:alert(1)', undefined],
    ['java\nscript:alert(1)', undefined],
    ['data:text/html,<b>', undefined],
    ['file:///etc/passwd', undefined],
    ['vbscript:x', undefined],
    ['example.com:8080/x', undefined],
    ['ftp://example.com/', undefined],
    ['?q=1', undefined],
    ['', undefined],
    ['a\u200bb.md', undefined],
    ['x'.repeat(MAX_LINK_CHARS + 1), undefined],
  ];
  for (const [written, expected] of rows) assert.deepEqual(parseLink(written), expected, JSON.stringify(written));
  for (const bad of [null, undefined, 3, {}]) assert.equal(parseLink(bad), undefined);
});

test('按出发的文件拼路径', () => {
  const rows = [
    ['', 'docs/plan.md', 'docs/plan.md'],
    ['docs', 'plan.md', 'docs/plan.md'],
    ['docs', './plan.md', 'docs/plan.md'],
    ['docs/a', '../plan.md', 'docs/plan.md'],
    ['docs', '../plan.md', 'plan.md'],
    ['docs', '..//plan.md', 'plan.md'],
    ['', '../plan.md', undefined],
    ['docs', '../../plan.md', undefined],
    ['docs', '..', undefined],
    ['docs', '../docs', 'docs'],
    ['', '.', undefined],
    // 出发的文件夹是绝对路径（上传目录里的文档）：拼出来的还是绝对路径，出没出那个目录由模块判。
    ['/up/a', 'b.md', '/up/a/b.md'],
    ['/up/a', '../b.md', '/up/b.md'],
    ['/up', '../../b.md', undefined],
  ];
  for (const [dir, path, expected] of rows) assert.equal(resolveLinkPath(dir, path), expected, `${dir} + ${path}`);
  assert.equal(folderOf('a.md'), '');
  assert.equal(folderOf('docs/x/a.md'), 'docs/x');
  assert.deepEqual(followLink('../b.md#二', 'docs'), { kind: 'file', path: 'b.md', fragment: '二' });
  assert.equal(followLink('../b.md', ''), undefined);
  assert.deepEqual(followLink('https://example.com/../x', 'docs'), { kind: 'web', url: 'https://example.com/../x' });
});

test('手打的字算不算文件', () => {
  const rows = [
    ['./a', './a'],
    ['../a/b', '../a/b'],
    ['docs/plan.md', 'docs/plan.md'],
    ['readme.md', 'readme.md'],
    ['a.board.json', 'a.board.json'],
    ['docs/plan.md#二', 'docs/plan.md#二'],
    ['feel.tune#gravity', 'feel.tune#gravity'],
    ['我的 计划.md', '我的%20计划.md'],
    ['a (1).md', 'a%20%281%29.md'],
    ['example.com/a', undefined],
    ['example.com/a.md', undefined],
    ['example.com', undefined],
    ['docs/plan', undefined],
    ['x.pdf', undefined],
    ['.md', undefined],
    ['localhost:3000', undefined],
    ['https://example.com/a.md', undefined],
    ['mailto:a@example.com', undefined],
    ['/etc/a.md', undefined],
    ['#a.md', undefined],
  ];
  for (const [typed, expected] of rows) {
    assert.equal(typedFileLink(typed), expected, typed);
    if (expected !== undefined) assert.equal(parseLink(expected)?.kind, 'file', expected);
  }
});

test('打得开的扩展名和视图的格式一致', () => {
  assert.deepEqual([...OPENABLE_EXTENSIONS].sort(), FORMATS.flatMap((one) => one.extensions).sort());
});

test('去处怎么写、链接卡叫什么', () => {
  assert.equal(codaLinkLabel(THREAD), 'Coda 会话');
  assert.equal(codaLinkLabel('coda://sessions/x'), 'Coda 会话');
  assert.equal(codaLinkLabel('coda://workflow-runs/x'), 'Coda 流程');
  assert.equal(codaLinkLabel('coda://machines/x'), 'Coda 链接');
  assert.equal(describeLink(parseLink('docs/%E8%AE%A1.md#%E4%BA%8C')), 'docs/计.md#二');
  assert.equal(describeLink(parseLink('mailto:a%40b.com')), 'a@b.com');
  assert.equal(linkName(parseLink('../docs/plan.md#L3')), 'plan.md');
  assert.equal(linkName(parseLink(THREAD)), 'Coda 会话');
});

test('标题编号和行号', () => {
  assert.deepEqual(headingIds(['背景', 'API 设计', '背景', '！？', '背景']), ['背景', 'api-设计', '背景-1', '', '背景-2']);
  assert.equal(fragmentSlug('API%20%E8%AE%BE%E8%AE%A1'), 'api-设计');
  assert.equal(fragmentSlug('%zz'), 'zz');
  for (const [fragment, line] of [['L12', 12], ['12', 12], ['L12-20', 12], ['L3:4', 3], ['L0', undefined], ['3-install', undefined], ['L', undefined]]) assert.equal(fragmentLine(fragment), line, fragment);
});

const PIECES = [
  'http', 'https', 'coda', 'mailto', 'javascript', 'data', 'file', ':', '//', '/', '\\', '.', '..', '#', '?', '@', '%2e', '%2F', '%5c', '%00', '%20', '%', ' ', '\t', '\n', '\u200b',
  'a', 'b', '计', 'example.com', 'user', 'threads', 'L1', '.md', '.board.json', 'element=e1',
];

test('随机写法：乱写的不会认成网页或 Coda 地址，拼出来的路径不会走出工作目录（和笨办法比）', () => {
  const { int, pick } = random(20261225);
  const seen = {};
  // 笨办法的根：拼法里造不出这个名字，走出去就再也走不回来。
  const ROOT = '/ROOT-9q';
  for (let round = 0; round < 60000; round++) {
    // 一半从认得的开头起：纯靠拼，网址、Coda 地址撞不到几回。
    const start = pick(['', '', '', '', 'https://', 'http://', 'coda://', 'coda://threads/', 'mailto:', '#', 'javascript:']);
    const written = start + Array.from({ length: 1 + int(9) }, () => pick(PIECES)).join('');
    const dir = Array.from({ length: int(3) }, () => pick(['a', 'b', '计'])).join('/');
    const target = followLink(written, dir);
    const parsed = parseLink(written);
    seen[parsed?.kind ?? 'refused'] = (seen[parsed?.kind ?? 'refused'] ?? 0) + 1;
    const trimmed = written.trim();
    const about = `${JSON.stringify(written)} 从 ${JSON.stringify(dir)}`;
    if (parsed?.kind === 'web') {
      assert.match(trimmed, /^https?:\/\/[^\s/?#]/i, about);
      const url = new URL(trimmed);
      assert.ok(url.hostname && !url.username && !url.password, about);
    }
    if (parsed?.kind === 'coda') assert.match(trimmed, /^coda:\/\/[a-z][a-z0-9-]*\/\S+$/i, about);
    if (parsed && /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) assert.ok(['web', 'coda', 'mail'].includes(parsed.kind), about);
    if (parsed?.kind !== 'file') continue;
    assert.ok(!trimmed.startsWith('/') && !trimmed.includes('\\'), about);
    const literal = posix.resolve(ROOT, dir || '.', parsed.path);
    const escaped = !literal.startsWith(`${ROOT}/`);
    assert.equal(target?.path, escaped ? undefined : literal.slice(ROOT.length + 1), about);
    if (target) {
      assert.ok(!target.path.startsWith('/'), about);
      assert.ok(target.path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'), about);
    }
    // 存下来的样子再认一次还是同一个去处。
    assert.deepEqual(parseLink(trimmed), parsed, about);
  }
  // 几类都真撞到过，不然上面等于没查。
  for (const kind of ['web', 'coda', 'mail', 'anchor', 'file', 'refused']) assert.ok(seen[kind] > 20, `${kind} 只撞到 ${seen[kind] ?? 0} 次`);
});

test('随机手打：算文件的，存下来认出来是同一个文件', () => {
  const { int, pick } = random(7);
  let files = 0;
  for (let round = 0; round < 20000; round++) {
    const typed = Array.from({ length: 1 + int(7) }, () => pick(PIECES)).join('').replace(/[\t\n\u200b]/g, '');
    const stored = typedFileLink(typed);
    if (stored === undefined) continue;
    files += 1;
    const parsed = parseLink(stored);
    assert.equal(parsed?.kind, 'file', JSON.stringify(typed));
    assert.doesNotMatch(stored, /[\s()[\]`*]/u, JSON.stringify(typed));
    assert.equal(typedFileLink(stored), stored, JSON.stringify(typed));
  }
  assert.ok(files > 100, `只撞到 ${files} 次`);
});
