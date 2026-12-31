// 「全部文件」怎么归类（plugin/lib/file-groups.mjs）：每条规则、容易误伤的名字、两条例外，另和按说明另写的笨办法比。
import assert from 'node:assert/strict';
import test from 'node:test';
import { asideOf, reasonsOf, setAside } from '../plugin/lib/file-groups.mjs';

test('每条规则各收哪些', () => {
  const rules = {
    构建产物: ['dist/index.html', 'coverage/lcov-report/src/a.js.html', 'packages/x/htmlcov/index.html', 'docs/_site/a/index.htm', 'Build/a.html', 'test/playwright-report/index.html', 'dist/assets/a.png', 'build/b.JPG', 'coverage/c.webp', 'dist/favicon.png'],
    图标: ['icons/a.png', 'public/Favicons/b.webp', 'Assets.xcassets/AppIcon.appiconset/1024.png', 'x/y.imageset/a.jpg', 'res/mipmap-hdpi/ic_launcher.webp', 'res/drawable-xxhdpi/bg.png', 'favicon.png', 'public/favicon-32x32.png', 'apple-touch-icon.png', 'apple-touch-icon-180x180.png',
      'android-chrome-192x192.png', 'mstile-150x150.png', 'icon-192.png', 'icon_32x32@2x.png', 'Icon-512.PNG', 'test/favicon.png', 'fixtures/icons/a.png'],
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
    'dist/README.md', 'build/plan.board.json', 'public/index.html', 'site/index.html', 'docs/index.html', 'out/report.html', 'dist.html', 'rebuild/a.html', 'LICENSE.html', 'changelog.html',
    'logo.png', 'logo-192.png', 'brand/logo@2x.png', 'icon.png', 'icon-design.png', 'icon-2-final.png', 'iconic-view.jpg', 'my-icons/a.png', 'drawable/a.png', 'mipmap/a.png', 'icons/说明.md', 'icons/a.board.json', 'icons/index.html', 'favicon.html', 'public/photo.jpg', 'dist.png', 'LICENSE.png'];
  for (const path of kept) assert.equal(asideOf(path), null, path);
});

const file = (path) => ({ path, format: path.endsWith('.md') ? 'markdown' : path.endsWith('.html') ? 'html' : /\.(png|jpg|webp)$/i.test(path) ? 'image' : 'board' });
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

test('图标和构建产物里的图一样，一大批也不放回来；这种格式里只有它们时才放回一类', () => {
  const icons = Array.from({ length: 24 }, (_, n) => `icons/${n}.png`);
  const hidden = Array(24).fill('图标');
  assert.deepEqual(asides(['photo.jpg', ...icons]), [null, ...hidden]);
  assert.deepEqual(asides(icons), Array(24).fill(null));
  assert.deepEqual(asides([...icons, 'a.md']), [...Array(24).fill(null), null], '各种格式分开算');
  assert.deepEqual(asides(['test/a.png', ...icons]), [null, ...hidden], '除它们以外的照旧');
  assert.deepEqual(asides(['photo.jpg', ...icons], (path) => path === 'icons/3.png'), [null, ...hidden.with(3, null)], '在这里改过的不收');
  // 两类成批的混着、没有别的：放回多的那一类，一样多放规则里靠前的。
  assert.deepEqual(asides(['icons/a.png', 'icons/b.png', 'dist/c.png']), [null, null, '构建产物']);
  assert.deepEqual(asides(['icons/a.png', 'dist/b.png', 'dist/c.png']), ['图标', null, null]);
  assert.deepEqual(asides(['icons/a.png', 'dist/b.png']), ['图标', null]);
  assert.deepEqual(reasonsOf(setAside(['p.jpg', 'q.jpg', 'r.jpg', 'test/a.png', 'icons/b.png', 'dist/c.png'].map(file))), ['构建产物', '图标', '测试数据']);
});

test('原因按规则的先后列，不重复', () => {
  assert.deepEqual(reasonsOf(setAside(['a.md', 'b.md', 'c.md', 'd.md', 'SKILL.md', 'LICENSE.md', 'x/SKILL.md'].map(file))), ['许可证', '助手的技能']);
});

// 按说明一条一条照字面写的，不用实现里的任何东西。
const isPicture = (name) => ['.png', '.jpg', '.webp'].some((end) => name.toLowerCase().endsWith(end));
function plainly(path) {
  const parts = path.toLowerCase().split('/');
  const name = path.split('/').at(-1);
  const folders = parts.slice(0, -1);
  const inside = (...names) => folders.some((folder) => names.includes(folder));
  const low = name.toLowerCase();
  if ((/\.html$/.test(name) || isPicture(name)) && inside('dist', 'coverage')) return '构建产物';
  if (isPicture(name) && (inside('icons', 'favicons') || folders.some((folder) => folder.endsWith('.appiconset') || folder.startsWith('mipmap-')) || ['favicon', 'apple-touch-icon'].some((start) => low.startsWith(start)) || low === 'icon-192.png')) return '图标';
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
  const folders = ['docs', 'test', 'Tests', 'fixtures', 'src', 'licenses', 'skills', 'a', 'snapshots', 'dist', 'coverage', 'icons', 'AppIcon.appiconset', 'mipmap-hdpi'];
  const names = ['README.md', 'LICENSE.md', 'NOTICE.md', 'THIRD-PARTY-NOTICES.md', 'CHANGES.md', 'SOURCE.md', 'SKILL.md', 'plan.md', 'map.board.json', 'notice.board.json', 'index.html', 'LICENSE.html', 'notes.html',
    'photo.jpg', 'a.webp', 'logo.png', 'favicon.png', 'icon-192.png', 'apple-touch-icon.png'];
  const order = ['测试数据', '许可证', '改动清单', '助手的技能'];
  const bulk = ['构建产物', '图标'];
  const seen = new Set();
  for (let round = 0; round < 6000; round++) {
    const paths = [...new Set(Array.from({ length: next(12) }, () => [...Array.from({ length: next(3) }, () => folders[next(folders.length)]), names[next(names.length)]].join('/')))];
    const changed = new Set(paths.filter(() => next(6) === 0));
    const why = (path) => (changed.has(path) ? null : plainly(path));
    const expected = new Map();
    for (const kind of [(path) => path.endsWith('.md'), (path) => path.endsWith('.board.json'), (path) => path.endsWith('.html'), isPicture]) {
      const every = paths.filter(kind);
      const mine = every.filter((path) => !bulk.includes(why(path))); // 不是成批写出来的
      // 一类里占得最多的，一样多取排在前面的。
      const most = (list, among) => among.reduce((best, one) => {
        const n = list.filter((path) => why(path) === one).length;
        return n > best[0] ? [n, one] : best;
      }, [0, null])[1];
      let spared = null;
      if (mine.length === 0) {
        spared = most(every, bulk);
        if (every.length > 0) seen.add(`只有成批的，放回${spared}`);
      } else {
        const hidden = mine.filter((path) => why(path) !== null);
        if (hidden.length > 0 && hidden.length >= mine.length / 2) spared = most(hidden, order);
        if (every.length > mine.length && spared) seen.add('成批的收着，别的放回一类');
      }
      for (const path of every) expected.set(path, why(path) === spared ? null : why(path));
    }
    assert.deepEqual(asides(paths, (path) => changed.has(path)), paths.map((path) => expected.get(path)), JSON.stringify([paths, [...changed]]));
  }
  assert.deepEqual([...seen].sort(), ['只有成批的，放回图标', '只有成批的，放回构建产物', '成批的收着，别的放回一类'], '要紧的几种情形都走到过');
});
