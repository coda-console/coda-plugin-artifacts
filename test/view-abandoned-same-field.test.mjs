// 断网、一批写结果不明地放弃之后，别人改了同一个字段：结局和没放弃过、只是一直重发到网络回来一样，不因为放弃过就多盖掉或少盖掉别人的改动。
// 每一行照同一种先后跑两遍（写的总时限很长的一遍是基准），比模块和页面上那个字段。
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { keeping, still } from './support/adopt-wire-rounds.mjs';
import { adoptPage } from './support/adopt-page.mjs';
import { FILE } from './support/env.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { hurry, quicken } from './support/rounds.mjs';
import { wireGate } from './support/wire-gate.mjs';

const compute = `(inputs, artifact, kit) => {
  const gap = kit.box('c2').x - kit.box('c1').x - kit.box('c1').w;
  return kit.row(['c1', 'c2', 'c3', 'c4'], { gap: gap * inputs.times, align: 'keep' });
}`;
const elements = Object.fromEntries([0, 1, 2, 3].map((n) => [`elements/c${n + 1}`, { type: 'shape', kind: 'rect', text: '', color: 'yellow', x: 40 + n * 248, y: 100, w: 200, h: 120 }]));

const change = (one, part) => one.edit((list) => list.map((element) => (element.id === 'c1' ? { ...element, ...part } : element)));
const paint = (color) => (one) => change(one, { color });
/** 人先做一步（那一批到时候放弃），再做（或不做）第二步；别人改的是第一步写过的字段。 */
const ACTIONS = {
  改了颜色又改回来: { field: ['c1', 'color'], theirs: 'green', first: paint('blue'), second: paint('yellow') },
  改了颜色又换一个: { field: ['c1', 'color'], theirs: 'green', first: paint('blue'), second: paint('pink') },
  撤销又重做: { field: ['c2', 'x'], theirs: 999, first: (one) => one.undo(), second: (one) => one.redo() },
  改了颜色不再动: { field: ['c1', 'color'], theirs: 'green', first: paint('blue') },
  改了颜色又挪了一下: { field: ['c1', 'color'], theirs: 'green', first: paint('blue'), second: (one) => change(one, { y: 160 }) },
  撤销后不再动: { field: ['c2', 'x'], theirs: 999, first: (one) => one.undo() },
};
/** 别人怎么改：助手经模块写；或者写回之后直接改那个文件。 */
const BY = {
  async 助手(page, id, field, value) {
    await page.others({ op: 'update', path: `elements/${id}`, patch: { [field]: value } });
  },
  async 文件(page, id, field, value) {
    await page.env.buffer.flush(page.env.id);
    const file = join(page.env.workspace, FILE);
    const read = JSON.parse(await readFile(file, 'utf8'));
    read.items.find((item) => item.id === id)[field] = value;
    await writeFile(`${file}.external`, JSON.stringify(read, null, 2));
    await rename(`${file}.external`, file);
  },
};

/** `arrived`：第一批到没到模块；`theirsFirst`：别人先改、人后按（否则反过来）；`gives`：这一页会不会放弃。 */
async function run(t, { action, arrived, theirsFirst, by, gives }) {
  const { field: [id, field], theirs, first, second } = ACTIONS[action];
  quicken(10);
  t.after(hurry(3000));
  const page = await adoptPage(t, { compute, elements, unsent: keeping(), writing: { attemptMs: 2000, limitMs: gives ? 500 : 10_000_000 } });
  const wire = wireGate();
  t.after(() => (wire.open(), wire.restore()));
  const one = await page.open();
  await one.turn(5);
  await one.adopt();
  await one.quiet();
  const module = async () => (await page.docs())[`elements/${id}`][field];
  const was = await module();
  wire.start();
  if (arrived) wire.loseNextReceipt();
  first(one);
  await waitFor(() => wire.waiting().includes('发 write'), '第一批要发');
  if (arrived) {
    wire.releaseAll(/^发 write$/);
    await waitFor(async () => (await module()) !== was, '第一批到了模块');
  }
  // 放弃了的那一页转头去对账（读快照）。
  if (gives) await waitFor(() => wire.waiting().includes('发 snapshot'), '页面放弃了这一批', 8000);
  const others = async () => {
    await BY[by](page, id, field, theirs);
    await waitFor(async () => (await module()) === theirs, '别人的改动进了模块');
  };
  if (theirsFirst) await others(), second?.(one);
  else second?.(one), await others();
  if (gives) {
    // 对账的快照回来了、那一批还没有答复：不能算存下了。
    await waitFor(() => (wire.releaseAll(/snapshot|事件/), !wire.waiting().some((label) => /snapshot|事件/.test(label))), '对账读到了');
    const { pending, status } = one.doc.getSnapshot();
    assert.ok(pending > 0 && status !== 'ready', `没有答复之前不能算存下：${status}，还差 ${pending}`);
  }
  wire.open();
  await still(page, one);
  await one.quiet();
  return { 模块: await module(), 页面: one.docs()[`elements/${id}`][field] };
}

const rows = [];
for (const [action, { second }] of Object.entries(ACTIONS)) {
  for (const arrived of [true, false]) {
    // 人不做第二步时没有先后可分。
    for (const theirsFirst of second ? [true, false] : [true]) rows.push({ action, arrived, theirsFirst, by: '助手' });
  }
}
for (const action of ['撤销又重做', '改了颜色不再动']) for (const arrived of [true, false]) rows.push({ action, arrived, theirsFirst: true, by: '文件' });

for (const row of rows) {
  const { action, arrived, theirsFirst, by } = row;
  const order = ACTIONS[action].second ? (theirsFirst ? '，别人先改、人后按' : '，人先按、别人后改') : '';
  test(`放弃过和没放弃过一样：${action}，第一批${arrived ? '到了' : '没到'}${order}（${by}改的）`, { timeout: 40_000 }, async (t) => {
    const results = [];
    for (const gives of [false, true]) await t.test(gives ? '放弃过' : '没放弃', async (t) => void results.push(await run(t, { ...row, gives })));
    assert.deepEqual(results[1], results[0]);
  });
}
