// Markdown 的现成算法碰上单独的 \r（人看到的也是一行）：拼正文时不凑出一个 \r\n，把两行并成一行。
// 对照的是同一份文字全用 \n 时算出来的样子：人看到的应当一样。
import assert from 'node:assert/strict';
import test from 'node:test';
import { markdownKit } from '../plugin/lib/proposal/kits/markdown.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { toEditor } from '../plugin/lib/text/sync.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { random } from './support/random.mjs';

const PATH = 'text/body';
const run = (text, change) => {
  const writes = change(markdownKit({ docs: { [PATH]: { text } } }));
  return writes.length === 0 ? text : writes[0].patch.text;
};
const RAW = 'a\rb\n\nc\n';
const CASES = [
  ['replace', (kit) => kit.replace('b', '\nb'), 'a\r\rb\n\nc\n'],
  ['wording', (kit) => kit.wording([{ now: 'b', then: '\n\nb' }], 'then'), 'a\r\r\rb\n\nc\n'],
  ['rewrite', (kit) => kit.rewrite([{ 平: ['b', '\nB'] }], { brief: 1 }), 'a\r\rB\n\nc\n'],
  ['cut，连换行一起删，后面是空行', (kit) => kit.cut('b\n'), 'a\r\rc\n'],
  ['cut，删空了的行整行去掉', (kit) => kit.cut('b'), 'a\r\rc\n'],
  ['merge', (kit) => kit.merge(kit.replace('b', '\nb'), kit.replace('c', 'C')), 'a\r\rb\n\nC\n'],
  ['after', (kit) => { const next = kit.replace('b', 'B'); return kit.after(next).replace('B', '\nB'); }, 'a\r\rB\n\nc\n'],
  ['ladder', (kit) => kit.ladder([kit.replace('b', '\nb'), kit.replace('c', 'C')], 0.5), 'a\r\rb\n\nc\n'],
];
for (const [name, change, wanted] of CASES) {
  test(`单独的 \\r 后面接上空行：${name}`, () => {
    assert.equal(run(RAW, change), wanted);
    assert.equal(toEditor(wanted), run(toEditor(RAW), change), '和全用 \\n 时看到的一样');
  });
}

test('挪过去的段落以单独的 \\r 结尾、写法里带着 \\r\\r\\n：都不少一行', () => {
  assert.equal(toEditor(run('a\r\r\n\nb\n\nc\n', (kit) => kit.reorderParagraphs(['b', 'a']))), 'b\n\na\n\n\nc\n');
  assert.equal(toEditor(run('a\nb\n', (kit) => kit.replace('a', 'x\r\r\ny'))), 'x\n\ny\nb\n');
});

test('别处写好的整份文字里有 \\r\\n：和别的改动拼在一起时原样留着', () => {
  const by = (text) => [{ op: 'update', path: PATH, patch: { text } }];
  const change = (text) => (kit) => kit.merge([...by(text), ...kit.replace('c', 'C')]);
  assert.equal(run('a\nb\nc\n', change('a\r\nb\nc\n')), 'a\r\nb\nC\n');
  assert.equal(run('a\r\nb\nc\n', change('a\nb\nc\n')), 'a\nb\nC\n');
  assert.equal(run('a\rb\nc\n', change('a\r\nb\nc\n')), 'a\r\nb\nC\n');
});

test('在 Worker 里跑也一样', async (t) => {
  const runner = createRunner({ spawn: nodeSpawn, kit: markdownKit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  runner.load({ proposal: { title: 't', controls: [], presets: [], compute: "(inputs, artifact, kit) => kit.replace('b', '\\nb')" }, artifact: { docs: { [PATH]: { text: RAW } } } });
  const { ok, message, writes } = await runner.run({});
  assert.equal(ok, true, message);
  assert.equal(writes[0].patch.text, 'a\r\rb\n\nc\n');
});

test('随机：\\r、\\n、\\r\\n 混着，换、删、拼、调顺序之后，行数和内容对得上', () => {
  const r = random(20261224);
  const seen = { replace: 0, cut: 0, paragraphs: 0, sections: 0 };
  const BREAKS = ['\r', '\n', '\r\n'];
  for (let round = 0; round < 2500; round += 1) {
    // 每行一个独一无二的词；两行之间一到三个换行，写法随意。
    const rows = Array.from({ length: 3 + r.int(7) }, (_, i) => `w${i}x`);
    let raw = '';
    for (const row of rows) {
      raw += row;
      for (let n = r.pick([1, 1, 2, 3]); n > 0; n -= 1) raw += r.pick(raw.endsWith('\r') ? ['\r', '\r\n'] : BREAKS);
    }
    const context = (out) => JSON.stringify({ round, raw, out });
    const [one, two] = [rows[r.int(rows.length)], rows[r.int(rows.length)]];
    const words = () => ['', '\n', '\n\n'][r.int(3)] + r.pick(['新', '新\n的', '新\n\n的']) + ['', '\n', '\n\n'][r.int(3)];
    // 换：照字面。
    const [first, second] = [words(), words()];
    const replaced = run(raw, (kit) => (one === two ? kit.replace(one, first) : kit.merge(kit.replace(one, first), kit.replace(two, second))));
    assert.equal(toEditor(replaced), toEditor(raw).replace(one, first).replace(two, second), context(replaced));
    seen.replace += 1;
    // 删：剩下的词一行一个、先后不变，隔着空行的还隔着（几个空行并成一个和全用 \n 时不必一样）。
    const at = rows.indexOf(one);
    const place = toEditor(raw).includes(`${one}\n`) && r.int(2) === 0 ? new RegExp(`${one}(?:\\r\\n|\\r|\\n)`).exec(raw)[0] : one;
    const cut = run(raw, (kit) => kit.cut(place));
    const shape = (text) => toEditor(text).replace(/\n{2,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
    assert.equal(shape(cut), shape(run(toEditor(raw), (kit) => kit.cut(toEditor(place)))), context([place, cut]));
    if (at > 0) seen.cut += 1;
    // 调顺序：行数不变，每一行都还在。
    const same = (out) => {
      const list = (text) => toEditor(text).split('\n').sort();
      assert.deepEqual(list(out), list(raw), context(out));
    };
    const blocks = raw.split(/\n[ \t]*\r?\n+/).map((block) => /w\d+x/.exec(block)?.[0]).filter(Boolean);
    if (blocks.length > 1) {
      const order = blocks.slice(0, 2 + r.int(blocks.length - 1)).reverse();
      const moved = run(raw, (kit) => kit.reorderParagraphs(order));
      same(moved);
      if (moved !== raw) seen.paragraphs += 1;
    }
    const titled = `# 甲\n${raw}# 乙\n${raw.replaceAll('w', 'v')}`;
    if (/[^\r]\n$/.test(raw) || raw.endsWith('\r\n')) {
      const sorted = run(titled, (kit) => kit.reorder(['乙', '甲']));
      assert.deepEqual(toEditor(sorted).split('\n').sort(), toEditor(titled).split('\n').sort(), context(sorted));
      seen.sections += 1;
    }
  }
  for (const [name, count] of Object.entries(seen)) assert.ok(count > 300, `${name} ${count}`);
});
