// 把 0.3.7 的几份单测原样放在「人说过先不下点选」的状态下再跑：点一下走真的 pick-gate、pick.ts，别的一个字不改。
import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { disc } from '../../vendor/open-artifacts/packages/image-editor/src/area-draft.ts';
import { createPicker } from '../../vendor/open-artifacts/packages/image-editor/src/pick.ts';
import { usual } from './image-ring.mjs';
import { fakePick, pickDesk } from './pick-desk.mjs';

/** `files`：份名 → 至少点过几下，免得哪天空跑。 */
export async function declined(files) {
  const { pick, say } = fakePick();
  say('absent');
  let [taps, off] = [0, 0];
  usual.pick = ({ desk }) => {
    const page = pickDesk({ after() {} }, pick, { hand: desk.hand });
    page.tap();
    page.press.close();
    assert.deepEqual(page.sees, { card: null, bar: '下载点选', tap: 'off' });
    const picker = createPicker({ gate: page.gate, ask: () => assert.fail('不该去认') });
    return { card: page.gate.escape, pick(asked) {
      taps += 1;
      const picked = picker(asked);
      if (!isDeepStrictEqual(picked, disc(asked))) off += 1; // 0.3.7 就是当场给这个圆
      return picked;
    } };
  };
  for (const [file, least] of Object.entries(files)) {
    await import(`../${file}.test.mjs`);
    test(`${file}：点了几下，走的都是「先不下」`, (t) => {
      const [count, wrong] = [taps, off];
      [taps, off] = [0, 0];
      t.diagnostic(`${count} 下`);
      assert.ok(count >= least, `只点了 ${count} 下`);
      assert.equal(wrong, 0, `${wrong} 下和 0.3.7 的圆不一样`);
    });
  }
}
