// 1 MB 的文件上一直打字（保存总有一批在路上），助手同时改文末，请求、回执随机晚到、丢掉：停手放完之后页面和那边的文字一字不差，打的字和助手的几处都在。
import test from 'node:test';
import assert from 'node:assert/strict';
import { toEditor } from '../plugin/lib/text/sync.mjs';
import { random } from './support/random.mjs';
import { serverEdit, world } from './support/sync-world.mjs';

const SECTION = '## 小节标题 heading\n\n这是一段中文正文，夹着 **粗体**、*斜体*、`代码` 和 [链接](https://example.com)。The quick brown fox jumps over the lazy dog.\n\n- 列表项一\n- 列表项二\n\n```js\nconst a = 1;\n```\n\n';
const big = `开头一行\n\n${SECTION.repeat(Math.ceil(1_048_576 / Buffer.byteLength(SECTION)))}末尾一行\n`;
// 多跑：BIG_SEEDS=11-500 node --test test/markdown-sync-big.test.mjs
const [from, to] = (process.env.BIG_SEEDS ?? '1-10').split('-').map(Number);

test(`随机 ${from}–${to}：1 MB、打字不停、保存在途中、助手改文末`, async () => {
  for (let seed = from; seed <= to; seed += 1) {
    const rng = random(seed);
    const w = world({ raw: big, rng, delay: rng.pick([50, 300, 2000, 8000]), chance: { lostRequest: rng.pick([0, 0.2]), lostResponse: rng.pick([0, 0.3]) } });
    let at = '开头一行'.length;
    let marks = '';
    const agentAt = rng.int(170);
    let edits = 0;
    for (let n = 0; n < 170; n += 1) {
      w.editor.replace(at, at, 'x');
      at += 1;
      w.sync.edited();
      if (n === agentAt || rng.next() < 0.01) {
        const mark = `（助手${(edits += 1)}）`;
        marks += mark;
        serverEdit(w.server, 'agent', (text) => text.replace(/末尾一行[^\n]*\n$/, (line) => `${line.slice(0, -1)}${mark}\n`));
      }
      // 打字的间隔：多半很密，偶尔停得比「攒一批」长。
      await w.clock.run(w.clock.now() + (rng.next() < 0.05 ? 900 + rng.int(6000) : 30 + rng.int(80)));
    }
    await w.clock.run(w.clock.now() + 200_000);
    const want = big.replace('开头一行', `开头一行${'x'.repeat(170)}`).replace('末尾一行', `末尾一行${marks}`);
    assert.ok(w.editor.text() === toEditor(want), `种子 ${seed}：页面上的字不对（长度差 ${w.editor.text().length - want.length}）`);
    assert.ok(w.server.now().text === want, `种子 ${seed}：存下的字不对（长度差 ${w.server.now().text.length - want.length}）`);
    assert.equal(w.sync.state().status, 'saved', `种子 ${seed}`);
  }
});
