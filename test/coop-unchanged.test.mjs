// 公共协作层改了以后，旧格式一样都不变：白板、文档、网页、图片、三维各走一串改动，每一步看得见的记在 test/fixtures/coop/ 里，
// 重放逐条一样才算（记什么见 test/support/coop-record.mjs）。有意改了行为的：COOP_RECORD=1 node --test test/coop-unchanged.test.mjs，看过 git diff 再提交。
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { countOf, recorder, steady } from './support/coop-record.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { SAMPLE } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { env as roomEnv } from './support/three-d-env.mjs';

const DIR = fileURLToPath(new URL('fixtures/coop/', import.meta.url));
const RECORD = process.env.COOP_RECORD === '1';

/** 和存着的那份逐格比；差在哪一步、哪一样说清楚。 */
async function same(t, name, env, rec) {
  const frames = steady(JSON.parse(JSON.stringify(rec.frames)), { root: await realpath(env.checkout) });
  t.diagnostic(`${name}：${frames.length} 步，${countOf(frames)} 条`);
  const file = `${DIR}${name}.json`;
  if (RECORD) {
    await mkdir(DIR, { recursive: true });
    await writeFile(file, `[\n${frames.map((one) => JSON.stringify(one)).join(',\n')}\n]\n`);
    return;
  }
  const kept = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(frames.map(({ step }) => step), kept.map(({ step }) => step), '步子对不上');
  for (const [n, frame] of frames.entries()) {
    for (const key of new Set([...Object.keys(frame), ...Object.keys(kept[n])])) {
      assert.deepEqual(frame[key], kept[n][key], `${name} 第 ${n + 1} 步「${frame.step}」的 ${key}`);
    }
  }
}

/** 一份文字类的台子：打开，回答台子和录像机。 */
async function textRoom(t, file, bytes, format) {
  const env = await roomEnv(t, { [file]: bytes }, { format });
  await env.open(file);
  return { env, rec: recorder(env, { file, id: env.id(file) }) };
}

test('白板', async (t) => {
  const { env, rec } = await textRoom(t, 'a.board.json', await readFile(SAMPLE), boardFormat);
  const update = (path, patch) => ({ op: 'update', path, patch });
  await rec.say('e3', '这个框');
  await rec.say('e4', '缓冲层这里');
  await rec.say([[100, 100, 200, 150]], '这一块');
  await rec.say(['e3', 'e5'], '这两个');
  await rec.point(['e3', 'e4']);
  await rec.person('人改字、挪位置', [update('elements/e3', { text: '人改的文件' }), update('elements/e4', { x: 700 })]);
  await rec.agent('助手改字', (read) => [{ ...update('elements/e5', { text: '助手改的编辑器' }), ifMatch: read.elements.find(({ id }) => id === 'e5').hash }]);
  await rec.step('外面换了文件', async () => {
    await env.buffer.flush(env.id('a.board.json'));
    const value = JSON.parse(await env.disk('a.board.json'));
    value.items.find((item) => item.id === 'e2').text = '数据流（外部改）';
    value.items.find((item) => item.id === 'e3').x += 40;
    await env.replace('a.board.json', JSON.stringify(value, null, 1));
  });
  await rec.point(['e3', 'e5']);
  await rec.person('删掉说过的 e4', [{ op: 'delete', path: 'elements/e4' }]);
  await rec.agent('助手删掉 e3', (read) => [{ op: 'delete', path: 'elements/e3', ifMatch: read.elements.find(({ id }) => id === 'e3').hash }]);
  await rec.restore(2);
  await rec.noUndo();
  await same(t, 'board', env, rec);
});

const NOTES = '# 发版\n\n我们打算周三发版，上午先冻结。\n\n## 回滚\n\n回滚步骤写在值班手册第三节。\n\n- 负责人当天值班\n- 发完在群里说一声\n';

test('文档', async (t) => {
  const { env, rec } = await textRoom(t, 'a.md', NOTES, markdownFormat);
  const body = async () => (await rec.documents()).get('text/body').text;
  const set = (text) => [{ op: 'set', path: 'text/body', data: { text } }];
  await rec.say('周三发版', '哪一天');
  await rec.say('值班手册第三节', '链接呢');
  await rec.say(['负责人当天值班', '群里说一声'], '这两条');
  await rec.point(['周三发版', '回滚步骤']);
  await rec.person('人在前面加一段', set((await body()).replace('# 发版\n', '# 发版\n\n先看清单。\n')));
  await rec.person('人改指着的话', set((await body()).replace('周三发版', '周四发版')));
  await rec.typed('助手改手册那句', [{ old: '值班手册第三节', new: '值班手册第四节' }]);
  await rec.step('外面换了文件', async () => void (await env.replace('a.md', `${await body()}\n尾巴一段。\n`.replace('群里说一声', '群里讲一声'))));
  await rec.point(['值班手册第四节', '尾巴一段']);
  await rec.person('删掉回滚那一节', set((await body()).replace(/## 回滚\n\n[^\n]*\n\n/, '')));
  await rec.typed('助手删清单两条', [{ old: '- 负责人当天值班\n', new: '' }]);
  await rec.restore(1);
  await rec.noUndo();
  await same(t, 'markdown', env, rec);
});

const PAGE = '<!doctype html><html><body>\n<h1>周会</h1>\n<p id="a">我们打算周三发版，上午先冻结。</p>\n<ul>\n<li>回滚步骤写在值班手册第三节。</li>\n<li>负责人当天值班</li>\n<li>发完在群里说一声</li>\n</ul>\n<div class="foot">结束</div>\n</body></html>\n';

test('网页', async (t) => {
  const { env, rec } = await textRoom(t, 'a.html', PAGE, htmlFormat);
  const body = async () => (await rec.documents()).get('text/body').text;
  const set = (text) => [{ op: 'set', path: 'text/body', data: { text } }];
  await rec.say('周三发版', '哪一天');
  await rec.say('值班手册第三节', '链接呢');
  await rec.say(['负责人当天值班', '群里说一声'], '这两条');
  await rec.point(['周三发版', '回滚步骤']);
  await rec.person('人在前面加一段', set((await body()).replace('<h1>周会</h1>\n', '<h1>周会</h1>\n<p>先看清单。</p>\n')));
  await rec.person('人改指着的话', set((await body()).replace('周三发版', '周四发版')));
  await rec.typed('助手改手册那句', [{ old: '值班手册第三节', new: '值班手册第四节' }]);
  await rec.step('外面换了文件', async () => void (await env.replace('a.html', (await body()).replace('群里说一声', '群里讲一声').replace('<div class="foot">结束</div>', '<div class="foot">散会</div>'))));
  await rec.point(['值班手册第四节', '散会']);
  await rec.person('删掉回滚那一条', set((await body()).replace(/<li>回滚[^\n]*<\/li>\n/, '')));
  await rec.typed('助手删清单一条', [{ old: '<li>负责人当天值班</li>\n', new: '' }]);
  await rec.restore(1);
  await rec.noUndo();
  await same(t, 'html', env, rec);
});

const png = (w, h, seed = 1) => pngOf({ w, h, bits: 8, type: 6, samples: (({ int }) => Array.from({ length: w * h * 4 }, () => int(256)))(random(seed)) }, random(seed));
/** 不起进程的算图：写回交一张随文档变的小图。 */
const plainDesk = () => ({
  async out({ documents, to }) {
    const bytes = png(8, 6, Number.parseInt(sha256(JSON.stringify([...documents])).slice(0, 7), 16));
    await writeFile(to, bytes);
    return { hash: sha256(bytes), pixels: sha256(bytes) };
  },
  async convert({ to }) {
    await writeFile(to, png(4, 2, 9));
    return { w: 4, h: 2, from: [9000, 4500] };
  },
  busy: () => false, close: async () => {},
});
const TEXT = { t: '周末', size: 20, weight: 500, color: '#ffffff', align: 'left', line: 1.3 };
const TONE = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };

test('图片', async (t) => {
  const env = await imageEnv(t, { '图.png': png(60, 40) }, { desk: plainDesk() });
  await env.open();
  const rec = recorder(env, { file: env.path, id: env.id });
  const src = async () => (await env.documents()).get('canvas').src;
  const act = async (name, action, stack = 'st') => rec.act(name, action, { stack, src: await src() });
  const add = (layer, data) => ({ do: 'add', layer, data });
  await act('加字', add('text-1', { kind: 'text', name: '周末', at: [9, 20], text: TEXT }));
  await act('加调色', add('tone-1', { kind: 'adjust', name: '照片调色', adjust: TONE }));
  await rec.say('text-1', '这行字');
  await rec.say([[5, 5, 20, 10]], '这一块');
  await rec.say(['tone-1'], '调色这层');
  await rec.point(['text-1', [1, 1, 10, 10]]);
  await act('挪字', { do: 'move', layer: 'text-1', to: [12, 30] });
  await rec.step('助手改字的大小', async () => void (await env.buffer.write(env.id, [{ op: 'update', path: 'layers/text-1', patch: { text: { size: 24 } } }], { actor: 'agent', session: 's2', waitForLanding: false })));
  await act('撤（挪字）', { do: 'undo' });
  await act('重做', { do: 'redo' });
  await act('别人圈住那行字', add('spot-1', { kind: 'adjust', name: '圈的一块', adjust: TONE, area: { type: 'polygon', points: [[2, 2], [58, 2], [58, 38], [2, 38]], feather: 2 } }), 'st-b');
  await act('撤（挪字，圈着的那层在上面）', { do: 'undo' });
  await act('撤（加调色）', { do: 'undo' });
  await act('撤（加字，有一块圈着）', { do: 'undo' });
  await act('撤空了', { do: 'undo' });
  await act('重做一步', { do: 'redo' });
  await act('再加一行字', add('text-2', { kind: 'text', name: '下周', at: [20, 20], text: { ...TEXT, t: '下周' } }));
  await act('别人圈住这一行', add('spot-2', { kind: 'adjust', name: '又圈一块', adjust: TONE, area: { type: 'polygon', points: [[2, 2], [58, 2], [58, 38], [2, 38]], feather: 2 } }), 'st-b');
  await rec.step('助手让那一圈圈着这行字', async () => void (await env.buffer.write(env.id, [{ op: 'update', path: 'layers/spot-2', patch: { area: { about: [{ layer: 'text-2' }] } } }], { actor: 'agent', session: 's2', waitForLanding: false })));
  await act('撤（加字，有一块圈着它）', { do: 'undo' });
  await act('删掉圈着的那行字', { do: 'remove', layer: 'text-2' }, 'st-c');
  await act('撤（删字放回来）', { do: 'undo' }, 'st-c');
  await act('重做（又删掉，圈着的不拦）', { do: 'redo' }, 'st-c');
  await act('删掉调色层', { do: 'remove', layer: 'tone-1' });
  await act('撤（删掉的放回来）', { do: 'undo' });
  await act('重做（又删掉）', { do: 'redo' });
  await act('删掉说过的那层字', { do: 'remove', layer: 'text-1' });
  await act('撤回那层字', { do: 'undo' });
  await rec.step('外面换了图', async () => {
    await env.buffer.flush(env.id);
    await writeFile(env.file, png(50, 50, 5));
    await env.buffer.snapshot(env.id, { checkDisk: true });
  });
  await act('换图以后撤', { do: 'undo' });
  await rec.point(['text-1']);
  await same(t, 'image', env, rec);
});

/** 一屋子几件：座面、靠背、腿。 */
function chairs(names = ['座面', '靠背', '腿']) {
  const b = builder();
  const wood = b.material('wood');
  b.json.materials[wood] = { name: 'wood', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 0.1, 1], roughnessFactor: 0.8 } };
  const parts = names.map((name, n) => b.node({ name, mesh: b.mesh([{ ...b.shape([0.6, 0.2, 0.6], 8), material: wood }], name), translation: [n * 2, 0, 0] }));
  b.roots(b.node({ name: '椅子' }, parts));
  const { json, bin } = b.finish();
  return { bytes: glb(json, bin), paths: parts.map((part) => `parts/${part}`) };
}

test('三维', async (t) => {
  const full = chairs();
  const [seat, back, leg] = full.paths;
  const env = await roomEnv(t, { 'a.glb': full.bytes });
  await env.open('a.glb');
  const rec = recorder(env, { file: 'a.glb', id: env.id('a.glb') });
  const src = async () => (await env.documents('a.glb')).get('model').src;
  const act = async (name, action, stack = 'st') => rec.act(name, action, { stack, src: await src() });
  const put = (path, values) => ({ do: 'put', set: { [path]: values } });
  /** 一件现在这一版的整行地址：零件编号只在写明的那一版里作数。 */
  const line = async (path) => `a.glb@${await rec.head()}#${path}`;
  const agent = (name, path, patch) => rec.step(name, async () => {
    const data = (await env.documents('a.glb')).get(path);
    await env.buffer.write(env.id('a.glb'), [{ op: 'set', path, data: { ...data, ...patch } }], { actor: 'agent', session: 's2' });
  });
  await rec.say(await line(seat), '座面');
  await rec.say(await line(back), '靠背');
  await rec.say([await line(seat), await line(leg)], '这两件');
  await rec.point([await line(seat), await line(back)]);
  await act('挪座面', put(seat, { 'move.1': 0.03 }));
  await agent('助手给靠背换色', back, { paint: { 0: { color: '#3355aa' } } });
  await act('撤（挪座面）', { do: 'undo' });
  await act('重做', { do: 'redo' });
  await act('靠背放大', put(back, { scale: 1.5 }));
  await agent('助手改同一项', back, { scale: 2 });
  await act('撤（放大，后来又改过）', { do: 'undo' });
  await rec.step('外面换了模型（少了腿）', async () => void (await env.replace('a.glb', chairs(['座面', '靠背']).bytes)));
  await rec.point([await line(seat)]);
  await act('换了文件以后撤', { do: 'undo' });
  await act('换了文件以后重做', { do: 'redo' });
  await rec.step('外面又换（少了座面）', async () => void (await env.replace('a.glb', chairs(['靠背']).bytes)));
  await rec.point([await line(seat)]);
  await rec.step('换回最初那份', async () => void (await env.replace('a.glb', full.bytes)));
  await same(t, 'three-d', env, rec);
});
