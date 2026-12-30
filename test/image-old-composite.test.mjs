// 没有裁剪的图，合成和 0.3.4（还没有裁剪的代码）一个字节不差：旧的四根杆、每种调色和混合、透明度、羽化的圈、小图。
// 比的是合成出来的像素的哈希，存在 fixtures/image-old-composite.json 里，是拿 0.3.4 的代码算的，不是现在的。
// 文档加了新的几份、或者要重算时，照这几行做（在仓库根目录；<目录> 随便一个空地方）：
//   git worktree add <目录> c1af2b09
//   node -e "const old = '<目录>/plugin/lib/image/'; Promise.all(['doc.mjs', 'core.mjs'].map((f) => import(old + f)).concat(import('./test/support/old-composite.mjs')))
//     .then(([d, c, s]) => require('node:fs').writeFileSync('test/fixtures/image-old-composite.json', JSON.stringify(s.hashes(d.scene, c.render), null, 2) + '\n'))"
//   git worktree remove <目录>
// 有意改了哪种调色的算法，才换成新代码算的那几条。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { render } from '../plugin/lib/image/core.mjs';
import { scene } from '../plugin/lib/image/scene.mjs';
import { fresh, reddens } from './support/image-world.mjs';
import { hashes } from './support/old-composite.mjs';

const OLD = JSON.parse(readFileSync(new URL('./fixtures/image-old-composite.json', import.meta.url), 'utf8'));

test('没有裁剪的几份固定文档：合成和 0.3.4 一个字节不差', () => {
  assert.deepEqual(hashes(scene, render), OLD);
});

test('调色的舍入改成舍掉、羽化少一点，上面这条得红', async () => {
  for (const [name, changes] of Object.entries({
    '舍入改成舍掉': [['(r * 255 + 0.5) | 0', '(r * 255) | 0']],
    '羽化少一点': [['3 * Math.max(1, Math.round(r / 1.5))', '2 * Math.max(1, Math.round(r / 1.5))']],
  })) {
    const bad = await fresh(changes);
    await reddens(async () => assert.deepEqual(hashes(bad.scene, bad.render), OLD), name);
  }
});
