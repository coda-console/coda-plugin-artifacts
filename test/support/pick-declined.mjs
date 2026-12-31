// 把 0.3.7 的几份单测原样放在「人说过先不下点选」的状态下再跑：点一下走真的 pick-gate、pick.ts，别的一个字不改。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPicker } from '../../vendor/open-artifacts/packages/image-editor/src/pick.ts';
import { usual } from './image-ring.mjs';
import { fakePick, pickDesk } from './pick-desk.mjs';

export async function declined(...files) {
  const { pick, say } = fakePick();
  say('absent');
  let taps = 0;
  usual.pick = ({ desk }) => {
    const page = pickDesk({ after() {} }, pick, { hand: desk.hand });
    desk.hold({ tool: 'area' });
    page.tap();
    page.press.close();
    desk.hold({});
    assert.deepEqual(page.sees, { card: null, bar: '下载点选', tap: 'off' });
    const picker = createPicker({ gate: page.gate, ask: () => assert.fail('不该去认') });
    return { card: page.gate.escape, pick(asked) {
      taps += 1;
      return picker(asked);
    } };
  };
  for (const file of files) await import(`../${file}.test.mjs`);
  test('上面这些真的点过，走的是「先不下」', () => assert.ok(taps > 0));
}
