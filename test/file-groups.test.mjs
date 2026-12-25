// 「全部文件」怎么归类（plugin/lib/file-groups.mjs）：每条规则、容易误伤的名字、两条例外，另和按说明另写的笨办法比。
import assert from 'node:assert/strict';
import test from 'node:test';
import { asideOf, reasonsOf, setAside } from '../plugin/lib/file-groups.mjs';

test('每条规则各收哪些', () => {
  const rules = {
    构建产物: ['dist/index.html', 'coverage/lcov-report/src/a.js.html', 'packages/x/htmlcov/index.html', 'docs/_site/a/index.htm', 'Build/a.html', 'test/playwright-report/index.html'],
    测试数据: ['test/a.md', 'x/tests/a.board.json', 'plugin/fixtures/sample.board.json', 'a/__fixtures__/b/c.md', 'testdata/a.md', 'Test/A.md', 'a/__snapshots__/x.md'],
    许可证: ['LICENSE.md', 'license-mit.md', 'LICENSE_APACHE.md', 'licenses/README.md', 'editor/licences/x.md', 'COPYING.md', 'NOTICE.md', 'THIRD_PARTY_LICENSES.md', 'third-party-notices.md', 'lib/geom__THIRD-PARTY-NOTICES.md', 'react-LICENSE.md', 'LICENSE.zh.md', 'LICENSE-2.0.md'],
    改动清单: ['CHANGES.md', 'changelog.md', 'a/b/SOURCE.md', 'History.md'],
    助手的技能: ['SKILL.md', 'a/SKILL.md', 'skills/x/references/y.md', '.x/Skills/a.md'],
  };
  for (const [why, paths] of Object.entries(rules)) for (const path of paths) assert.equal(asideOf(path), why, path);
  // 几条都对得上时按这个先后算。
  assert.deepEqual(['test/LICENSE.md', 'licenses/CHANGES.md', 'skills/CHANGELOG.md'].map(asideOf), ['测试数据', '许可证', '改动清单']);
});

test('容易误伤的不收', () => {
  const kept = ['README.md', 'docs/fixtures.md', 'docs/test.md', 'testing/a.md', 'latest/a.md', 'contest/a.md', 'notice-board.board.json', 'notice-board.md', 'LICENSE.board.json', 'choose-a-license.md', 'license-server-design.md',
    'notices-for-tenants.md', 'changes-2026.md', 'CHANGES.board.json', 'open-source.md', 'resource.md', 'skill.md', 'skills.md', 'my-skills/a.md', 'history-of-art.md',
    'dist/README.md', 'build/plan.board.json', 'public/index.html', 'site/index.html', 'docs/index.html', 'out/report.html', 'dist.html', 'rebuild/a.html', 'LICENSE.html', 'changelog.html'];
  for (const path of kept) assert.equal(asideOf(path), null, path);
});

const file = (path) => ({ path, format: path.endsWith('.md') ? 'markdown' : path.endsWith('.html') ? 'html' : 'board' });
const asides = (paths, changed) => setAside(paths.map(file), changed).map((one) => one.aside);

test('在这里改过的不收', () => {
  const paths = ['a.md', 'b.md', 'c.md', 'test/x.md', 'test/y.md'];
  assert.deepEqual(asides(paths), [null, null, null, '测试数据', '测试数据']);
  assert.deepEqual(asides(paths, (path) => path === 'test/y.md'), [null, null, null, '测试数据', null]);
});

test('一种格式里收走的一半以上时，占得最多的那一类不收，刚好一半也算；各种格式分开算', () => {
  assert.deepEqual(asides(['a.md', 'test/x.md']), [null, null]);
  assert.deepEqual(asides(['a.md', 'b.md', 'test/x.md']), [null, null, '测试数据']);
  assert.deepEqual(asides(['a.md', 'skills/a/SKILL.md', 'skills/b/SKILL.md', 'LICENSE.md']), [null, null, null, '许可证']);
  assert.deepEqual(asides(['skills/a/SKILL.md', 'skills/b.md']), [null, null]);
  // 一样多：取规则里靠前的。
  assert.deepEqual(asides(['skills/a.md', 'test/a.md']), ['助手的技能', null]);
  assert.deepEqual(asides(['test/a.board.json', 'a.md', 'b.md', 'test/b.md']), [null, null, null, '测试数据']);
  // 改过的先放回来，再算过没过半。
  assert.deepEqual(asides(['a.md', 'test/x.md', 'test/y.md'], (path) => path === 'test/x.md'), [null, null, '测试数据']);
  assert.deepEqual(setAside([]), []);
});

test('构建产物再多也收着；这种格式里只有它时才放回来', () => {
  const built = ['dist/a.html', 'dist/b.html', 'coverage/c.html'];
  assert.deepEqual(asides(['a.html', ...built]), [null, '构建产物', '构建产物', '构建产物']);
  assert.deepEqual(asides(built), [null, null, null]);
  assert.deepEqual(asides([...built, 'a.md']), [null, null, null, null], '各种格式分开算');
  assert.deepEqual(asides([...built, 'test/a.html']), ['构建产物', '构建产物', '构建产物', null], '除它以外的照旧：收走一半以上的放回来');
  assert.deepEqual(asides(['a.html', ...built], (path) => path === 'dist/b.html'), [null, '构建产物', null, '构建产物'], '在这里改过的不收');
});

test('原因按规则的先后列，不重复', () => {
  assert.deepEqual(reasonsOf(setAside(['a.md', 'b.md', 'c.md', 'd.md', 'SKILL.md', 'LICENSE.md', 'x/SKILL.md'].map(file))), ['许可证', '助手的技能']);
});

// 按说明一条一条照字面写的，不用实现里的任何东西。
function plainly(path) {
  const parts = path.toLowerCase().split('/');
  const name = path.split('/').at(-1);
  const folders = parts.slice(0, -1);
  const inside = (...names) => folders.some((folder) => names.includes(folder));
  if (/\.html$/.test(name) && inside('dist', 'coverage')) return '构建产物';
  if (inside('test', 'tests', '__tests__', 'fixture', 'fixtures', '__fixture__', '__fixtures__', 'testdata', 'snapshots', '__snapshots__')) return '测试数据';
  if (inside('license', 'licenses', 'licence', 'licences') || ['LICENSE.md', 'NOTICE.md', 'THIRD-PARTY-NOTICES.md'].includes(name)) return '许可证';
  if (['changes.md', 'changelog.md', 'source.md', 'history.md'].includes(name.toLowerCase())) return '改动清单';
  if (name === 'SKILL.md' || inside('skills')) return '助手的技能';
  return null;
}

test('随机造的目录，和笨办法算的一样', () => {
  let seed = 11;
  const next = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const folders = ['docs', 'test', 'Tests', 'fixtures', 'src', 'licenses', 'skills', 'a', 'snapshots', 'dist', 'coverage'];
  const names = ['README.md', 'LICENSE.md', 'NOTICE.md', 'THIRD-PARTY-NOTICES.md', 'CHANGES.md', 'SOURCE.md', 'SKILL.md', 'plan.md', 'map.board.json', 'notice.board.json', 'index.html', 'LICENSE.html', 'notes.html'];
  const order = ['测试数据', '许可证', '改动清单', '助手的技能'];
  for (let round = 0; round < 3000; round++) {
    const paths = [...new Set(Array.from({ length: next(12) }, () => [...Array.from({ length: next(3) }, () => folders[next(folders.length)]), names[next(names.length)]].join('/')))];
    const changed = new Set(paths.filter(() => next(6) === 0));
    const expected = new Map();
    for (const kind of ['.md', '.board.json', '.html']) {
      // 构建产物单算：只有它时都放回来，不然都收着，也不算进「一半」里。
      const every = paths.filter((path) => path.endsWith(kind));
      const built = every.filter((path) => plainly(path) === '构建产物' && !changed.has(path));
      for (const path of built) expected.set(path, built.length === every.length ? null : '构建产物');
      const mine = every.filter((path) => !built.includes(path));
      const hidden = mine.filter((path) => plainly(path) !== null && !changed.has(path));
      let spared = null;
      if (hidden.length > 0 && hidden.length >= mine.length / 2) {
        let best = 0;
        for (const why of order) {
          const n = hidden.filter((path) => plainly(path) === why).length;
          if (n > best) [best, spared] = [n, why];
        }
      }
      for (const path of mine) expected.set(path, hidden.includes(path) && plainly(path) !== spared ? plainly(path) : null);
    }
    assert.deepEqual(asides(paths, (path) => changed.has(path)), paths.map((path) => expected.get(path)), JSON.stringify([paths, [...changed]]));
  }
});
