// 点一下圈上（image-editor/src/pick.ts 和接着它的草稿、手、底边）：先后各摆死一轮，后台是假的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { ringOn } from './support/image-ring.mjs';
import { open } from './support/picture-desk.mjs';
import { disc } from '../vendor/open-artifacts/packages/image-editor/src/area-draft.ts';
import { createPicker } from '../vendor/open-artifacts/packages/image-editor/src/pick.ts';

/** 一张 800×600 的照片，拿着「圈一块」。 */
function held(host) {
  const it = open({ w: 800, h: 600 }, null, {});
  it.desk.hold({ tool: 'area' });
  return { it, page: ringOn(it, host) };
}
/** 点选下好没有：`way` 随时可以改；`wait` 交给测试答。 */
function gateOf(way) {
  const gate = { state: way, waits: [], lost: 0, way: () => gate.state, wait: (p, signal) => new Promise((done) => gate.waits.push({ p, signal, done })), gone() { gate.lost += 1; gate.state = 'ask'; } };
  return gate;
}

test('说过先不下：点一下当场放一个圆，和 0.3.7 一格不差，不去认', async () => {
  const gate = gateOf('off'), rings = [];
  for (const pick of [disc, createPicker({ gate, ask: () => assert.fail('不该去认') })]) {
    const { page } = held({ pick });
    page.down([500, 300]);
    page.up([500, 300]);
    assert.equal(page.draft.asking(), null);
    await page.rest();
    const { mask, area, box, size } = page.draft.ring();
    rings.push({ mask, area, box, size });
    page.stop();
  }
  assert.deepEqual(rings[1], rings[0]);
  assert.ok(rings[0].size > 1000);
});

test('Esc 先收点选的小卡，再灭「加一块」的灯', async () => {
  let open = true;
  const { page } = held({ card: () => open && !(open = false) });
  await page.tap([500, 300]);
  page.draft.light('add');
  const esc = () => page.hands.key({ key: 'Escape', preventDefault() {} });
  assert.ok(esc());
  assert.equal(open, false);
  assert.equal(page.draft.mode(), 'add');
  assert.ok(esc());
  assert.equal(page.draft.mode(), null);
  page.stop();
});
