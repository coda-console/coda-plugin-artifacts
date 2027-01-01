// 技能 image（plugin/skills/image）里的写法照抄就能用：每个例子真的写进一张图，面板的两个例子过试跑脚本。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { intakeHands } from '../plugin/lib/hands.mjs';
import { bareOf, tilted } from '../plugin/lib/image/frame.mjs';
import { levelOf } from '../plugin/lib/image/level.mjs';
import { imageKit } from '../plugin/lib/proposal/kits/image.mjs';
import { imageEnv } from './support/image-env.mjs';
import { CANVAS, photo as leaning, wall } from './support/leaning.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { look, pngOf, webpOf } from './support/image-files.mjs';
import { kitOf } from './support/ask-exam.mjs';
import { recipeOf } from './support/asks.mjs';
import { random } from './support/random.mjs';

const DIR = fileURLToPath(new URL('../plugin/skills/image', import.meta.url));
const [skill, examples, panel, layered, cropping] = await Promise.all(['SKILL.md', 'references/examples.md', 'references/tweak-panel.md', 'references/layers.md', 'references/crop.md'].map((name) => readFile(join(DIR, name), 'utf8')));
const blocks = (text, lang) => [...text.matchAll(new RegExp(`^ *\`\`\`${lang}\\n([\\s\\S]*?)\\n *\`\`\`$`, 'gm'))].map(([, body]) => body);
const jsons = (text) => blocks(text, 'json').map((body) => JSON.parse(body));
const PHOTO = '照片/小猫.jpg';
const plain = (w, h) => pngOf({ w, h, bits: 8, type: 6, samples: Array.from({ length: w * h * 4 }, (_, i) => [70, 90, 110, 255][i % 4]) }, random(1));
const set = (id, data) => ({ op: 'set', path: `layers/${id}`, data });

/** 一张 1200×900 的图和一个 960×320 的标，和例子里说的一样大。名字照例子，里面是 PNG：认内容不认名字。 */
async function photo(t, bytes = plain(1200, 900)) {
  const env = await imageEnv(t, { [PHOTO]: bytes, '素材/logo.png': plain(960, 320) });
  await env.open();
  await env.call('read');
  return {
    ...env,
    // 放图那一口在底子那一支：这里照接口自己接。
    async write({ writes, ...input }) {
      const hands = intakeHands({ buffer: env.buffer, host: env.host, state: env.state, session: 's1', matter: env.matter, id: env.id, format: env.format });
      try {
        return await env.call('write', { ...input, writes: (await env.format.intake(writes, await env.documents(), hands)).writes });
      } finally {
        await hands.done();
      }
    },
  };
}

test('SKILL 不超过 12 KB；指过去的文件都在；提到的工具都是会话的工具', async () => {
  assert.ok(Buffer.byteLength(skill) <= 12288, `${Buffer.byteLength(skill)}`);
  for (const [, path] of skill.matchAll(/\]\(([^)]+)\)/g)) await readFile(join(DIR, path));
  const parts = [...skill.matchAll(/layers\.md[`)]「([^」]+)」/g)].map(([, title]) => title);
  assert.equal(parts.length, 5);
  for (const title of parts) assert.ok(layered.includes(`\n## ${title}\n`), title);
  const { contributes } = JSON.parse(await readFile(join(DIR, '../../package.json'), 'utf8'));
  const artifact = contributes.protocols.find(({ name }) => name.endsWith('/artifact@1'));
  const known = new Set([...Object.keys(artifact.operations ?? {}), ...Object.keys(artifact.streams ?? {})]);
  for (const text of [skill, examples, panel]) for (const [, name] of text.matchAll(/`artifact_(\w+)`/g)) assert.ok(known.has(name), `没有 artifact_${name}`);
});

test('交来的认得出：一开头就说先拿编号读，和别的几份技能同一句；收回了、删掉了的不用做', async () => {
  const [, about] = /^description: (.+)$/m.exec(skill);
  const first = '看到「[Coda Artifacts 批注 …]」时先拿编号用 coda-artifacts_artifact_threads 读这一条';
  for (const other of ['board', 'markdown', 'html']) assert.ok((await readFile(join(DIR, '..', other, 'SKILL.md'), 'utf8')).includes(first), other);
  assert.ok(about.includes(first));
  assert.match(skill, /看到 `\[Coda Artifacts 批注 t-…#1\]`（前面可能有来源，可能缩进，可能几条并着），\*\*先拿编号读这一条\*\*：`artifact_threads`，`file` 填〔〕里「·」前面的文件名，`thread` 填编号/);
  assert.match(skill, /「被人收回了」、写时报 `withdrawn`：人收回了，别做/);
  assert.match(skill, /`not_found`：人删掉了，也不用做/);
});

test('SKILL 里字、小图、调色的写法，和文字里提到的几种调色，适配器都收', async (t) => {
  const env = await photo(t), layers = jsons(skill);
  assert.deepEqual(layers.map(({ kind }) => kind), ['text', 'picture', 'adjust']);
  // 并排加写的几样：文里的每一小段，补进 `tone` 都收，存下来就是写的那样。
  const extras = [skill, layered].flatMap((text) => [...text.matchAll(/`("(?:shadows|highlights|vibrance|reds|yellows|greens|cyans|blues|magentas)": [^`]+)`/g)].map(([, one]) => JSON.parse(`{${one}}`)));
  assert.ok(extras.length >= 5, `${extras.length}`);
  const adjusts = extras.map((one) => ({ ...layers[2].adjust, ...one }));
  const glow = JSON.parse(skill.match(/`"glow": (\{[^`]+\})`/)[1]);
  const writes = [...layers, ...adjusts.map((adjust) => ({ kind: 'adjust', name: '试一种', adjust })), { ...layers[0], glow }].map((data, n) => set(`n${n}`, data));
  assert.equal((await env.write({ writes })).written, true);
  const stored = await env.documents();
  adjusts.forEach((adjust, n) => assert.deepEqual(stored.get(`layers/n${3 + n}`).adjust, adjust));
  // 圈在字上的：照写的给层编号，跟着它挪的几样由模块补。
  const about = JSON.parse(`{${skill.match(/`("about": \[[^`]+\])`/)[1]}}`), points = [[500, 80], [700, 80], [700, 200]];
  assert.equal((await env.write({ writes: [set('title', layers[0]), set('spot', { ...layers[2], area: { type: 'polygon', points, feather: 40, ...about } })] })).written, true);
  const [kept] = (await env.documents()).get('layers/spot').area.about;
  assert.equal(kept.layer, 'title');
  assert.ok(kept.was && kept.saw);
  // 点名的每一种都有：最少的写法也收。
  const least = { curves: { rgb: [[0, 0], [255, 255]] }, levels: { black: 0, white: 255, outBlack: 0, outWhite: 255 }, 'white balance': { warm: 1, tint: 1 }, 'hue/saturation': { hue: 1, saturation: 1, lightness: 1 }, 'brightness/contrast': { brightness: 1, contrast: 1 }, 'black & white': {}, invert: {} };
  for (const [type, rest] of Object.entries(least)) {
    assert.ok(skill.includes(`\`${type}\``), `SKILL 没提 ${type}`);
    const says = layered.split('\n').find((line) => line.startsWith('- `') && line.includes(`\`${type}\``));
    for (const key of Object.keys(rest)) assert.ok(says?.includes(`\`${key}\``), `layers.md 的 ${type} 没提 ${key}`);
    assert.equal((await env.write({ writes: [set(type.replace(/\W+/g, '-'), { kind: 'adjust', name: type, adjust: { type, ...rest } })] })).written, true, type);
  }
});

test('四个例子从上到下照抄：写得进、不出画、占的地方和文里说的一样，回得了批注', async (t) => {
  const env = await photo(t), { src } = (await env.documents()).get('canvas');
  const points = [[120, 540], [420, 540], [420, 780], [120, 780]];
  const { id: thread } = await env.comments.create(env.id, { anchor: '', label: '圈的一块', text: '这块太冷了，暖一点', location: { layer: 'photo', p: [420, 540], at: [420, 540], src: src.slice(0, 16), area: { type: 'polygon', points } } });
  await env.comments.send(env.id, thread, { session: 's1' });
  const real = (value) => JSON.parse(JSON.stringify(value).replaceAll('t-3f8a#1', `${thread}#1`));
  let hashes = {}, wrote = 0, read = 0, replied = 0;
  for (const input of jsons(examples).map(real)) {
    assert.equal(input.file, PHOTO);
    if (input.area) {
      const { numbers } = await env.call('read', input);
      assert.deepEqual(numbers.area, input.area);
      read += 1;
    } else if (input.writes) {
      const writes = input.writes.map((one) => (one.ifMatch ? { ...one, ifMatch: hashes[one.path] } : one));
      const answer = await env.write({ ...input, writes });
      assert.equal(answer.written, true, JSON.stringify(answer));
      for (const [id, { box, out }] of Object.entries(answer.boxes)) {
        assert.equal(out, undefined, `${id} 出画了`);
        const said = examples.match(new RegExp(`"${id}": \\{ "box": (\\[[^\\]]+\\])`))?.[1];
        if (said && writes[0].op === 'set') assert.deepEqual(box, JSON.parse(said), `${id} 文里说的框`);
      }
      hashes = { ...hashes, ...answer.hashes };
      wrote += 1;
    } else {
      await env.call('reply', input);
      replied += 1;
    }
  }
  assert.deepEqual([read, wrote, replied], [1, 6, 1]);
  const layers = await env.documents();
  assert.deepEqual(layers.get('layers/logo').at, [1200 - 36 - 216, 900 - 36 - 72]);
  assert.deepEqual(layers.get('layers/warm-corner').area.points, points);
  assert.equal(layers.get('layers/warm-corner').adjust.warm, 35);
  assert.equal((await env.comments.thread(env.id, thread)).agent.status, 'replied');
});

test('layers.md「只留一块」照抄：圈外面空出来，写了底色就是底色，去掉就回到整张；圈里不动、外面全调的也照写', async (t) => {
  const env = await photo(t), mean = async (area) => (await env.call('read', { area })).numbers.mean, inside = [560, 440, 20, 20], outside = [20, 20, 20, 20];
  const [cut] = jsons(layered), was = [await mean(inside), await mean(outside)];
  const patch = async (path, change) => {
    const [{ hash }] = (await env.call('read', { ids: [path.replace('layers/', '')] })).full;
    assert.equal((await env.write({ writes: [{ op: 'update', path, patch: change, ifMatch: hash }] })).written, true);
  };
  await patch(cut.path, cut.patch);
  assert.equal((await env.documents()).get('layers/photo').area.points.length, cut.patch.area.points.length);
  assert.equal((await env.write({ writes: [{ op: 'set', path: 'frame', data: { fill: '#20c040' } }] })).written, true);
  await env.buffer.flush(env.id);
  const seen = await look(await env.disk()), at = (x, y) => [...seen.data.subarray((y * seen.w + x) * 4, (y * seen.w + x) * 4 + 4)];
  assert.deepEqual(at(20, 20), [0x20, 0xc0, 0x40, 255], '圈外面是写的底色');
  await patch('layers/photo', { area: null });
  assert.deepEqual([await mean(inside), await mean(outside)], was);
  // 反过来：SKILL 里那一项补进「只调一块」的写法。
  const flip = JSON.parse(`{${skill.match(/`("invert": true)`/)[1]}}`), tone = jsons(skill)[2];
  assert.equal((await env.write({ writes: [set('back', { ...tone, area: { ...cut.patch.area, ...flip } })] })).written, true);
  assert.equal(await mean(inside), was[0], '圈里不动');
  assert.notEqual(await mean(outside), was[1], '圈外面调了');
});

test('layers.md「只留一块」用在真的 JPG 上：圈外面总是白的，`frame` 的 `fill` 只管加出来的边', async (t) => {
  const data = new Uint8ClampedArray(1200 * 900 * 4).map((_, i) => [70, 90, 110, 255][i % 4]), env = await photo(t, await webpOf({ w: 1200, h: 900, data }, 95, 'jpeg'));
  const [cut] = jsons(layered), [{ hash }] = (await env.call('read', { ids: ['photo'] })).full;
  assert.equal((await env.documents()).get('canvas').kind, 'jpeg');
  assert.equal((await env.write({ writes: [{ ...cut, ifMatch: hash }, { op: 'set', path: 'frame', data: { pad: [40, 40, 40, 40], fill: '#20c040' } }] })).written, true);
  await env.buffer.flush(env.id);
  const seen = await look(await env.disk()), is = (x, y, color, why) => {
    const got = [...seen.data.subarray((y * seen.w + x) * 4, (y * seen.w + x) * 4 + 3)];
    assert.ok(got.every((v, k) => Math.abs(v - color[k]) <= 6), `${why}：${got}`);
  };
  assert.deepEqual([seen.w, seen.h], [1280, 980]);
  is(12, 12, [0x20, 0xc0, 0x40], '加出来的边是写的底色');
  is(100, 100, [255, 255, 255], '圈外面是白的');
  is(600, 490, [70, 90, 110], '圈里还是照片');
});

test('asks.md「只调背景」照抄：主体里一个点不变，背景暗下去、淡下去；两颗旋钮拨到头也是', async (t) => {
  const env = await photo(t), numbers = async (area) => (await env.call('read', { area })).numbers, inside = [560, 440, 20, 20], outside = [20, 20, 20, 20];
  const { json: { backdrop }, knobs } = recipeOf({ rowTitle: '突出', title: '只调背景' }), was = [await numbers(inside), await numbers(outside)];
  const { item, ...area } = backdrop.area, [cut] = jsons(layered);
  assert.match(item, /^t-\w+#\d+$/);
  assert.equal((await env.write({ writes: [set('backdrop', { ...backdrop, area: { type: 'polygon', points: cut.patch.area.points, ...area } })] })).written, true);
  const check = async (why) => {
    assert.deepEqual(await numbers(inside), was[0], why);
    const { light } = await numbers(outside);
    assert.ok(light[1] <= was[1].light[1] - 10, `${why}：背景从 ${was[1].light[1]} 只到 ${light[1]}`);
  };
  await check('起手的数');
  assert.deepEqual(knobs.inputs.map(({ id, value }) => [id, value]), [['light', backdrop.adjust.light], ['saturation', backdrop.adjust.saturation]]);
  const at = async (pick) => knobs.compute(kitOf(new Map([...await env.documents()].filter(([path]) => path.startsWith('layers/')).map(([path, data]) => [path.slice(7), data]))), Object.fromEntries(knobs.inputs.map((one) => [one.id, one[pick]])));
  assert.deepEqual(await at('value'), [], '停在起手的数，什么都不改');
  for (const [side, brighter] of [['max', true], ['min', false]]) {
    const [{ path, patch }] = await at(side), { hash } = (await env.call('read')).layers.find(({ id }) => id === 'backdrop');
    assert.equal((await env.write({ writes: [{ op: 'update', path, patch, ifMatch: hash }] })).written, true);
    assert.deepEqual(await numbers(inside), was[0], side);
    assert.equal((await numbers(outside)).light[1] > was[1].light[1], brighter, side);
  }
});

/** 例子里的 `pick` 要模型，这里换成一圈描的，别的照抄。 */
const drawnIn = ({ pick, ...area }, points) => ({ type: 'polygon', points, ...area });
const kitNow = async (env) => kitOf(new Map([...await env.documents()].filter(([path]) => path.startsWith('layers/')).map(([path, data]) => [path.slice(7), data])));

test('asks.md「抠出来」照抄：主体一个点不变，外面空出来，回得到整张', async (t) => {
  const env = await photo(t), numbers = async (area) => (await env.call('read', { area })).numbers, inside = [560, 440, 20, 20], outside = [20, 20, 20, 20];
  const { json, knobs } = recipeOf({ rowTitle: '突出', title: '抠出来' }), [cut] = jsons(layered), was = [await numbers(inside), await numbers(outside)];
  assert.equal(knobs, null);
  assert.deepEqual(Object.keys(json), ['photo']);
  assert.ok(json.photo.area.pick);
  const patch = async (area) => assert.equal((await env.write({ writes: [{ op: 'update', path: 'layers/photo', patch: { area }, ifMatch: (await env.call('read', { ids: ['photo'] })).full[0].hash }] })).written, true);
  await patch(drawnIn(json.photo.area, cut.patch.area.points));
  assert.deepEqual(await numbers(inside), was[0]);
  await env.buffer.flush(env.id);
  assert.equal((await look(await env.disk())).data[3], 0, '外面是透明的');
  await patch(null);
  assert.deepEqual([await numbers(inside), await numbers(outside)], was);
});

test('asks.md「换个背景」照抄：主体一个数不变，背景真的换了；三颗旋钮停着不改、拖到头不露底；纯色那一种也是', async (t) => {
  const env = await photo(t), numbers = async (area) => (await env.call('read', { area })).numbers, inside = [560, 440, 20, 20];
  const { part, json: { back }, knobs } = recipeOf({ rowTitle: '突出', title: '换个背景' }), [cut] = jsons(layered), { points } = cut.patch.area, was = await numbers(inside);
  assert.ok(back.area.pick && back.area.invert);
  await writeFile(join(env.checkout, back.src), pngOf({ w: 40, h: 30, bits: 8, type: 6, samples: Array.from({ length: 4800 }, (_, i) => [30, 160, 90, 255][i % 4]) }, random(2)));
  // 整张画面除了主体，四边、四角都是新背景的颜色。
  const covered = async (why) => {
    assert.deepEqual(await numbers(inside), was, why);
    for (const area of [[0, 0, 1200, 4], [0, 896, 1200, 4], [0, 0, 4, 900], [1196, 0, 4, 900]]) assert.equal((await numbers(area)).mean, '#1ea05a', `${why} ${area}`);
  };
  assert.equal((await env.write({ writes: [set('back', { ...back, area: drawnIn(back.area, points) })] })).written, true);
  await covered('起手的数');
  assert.deepEqual([back.at, back.size], backdrop({ w: 40, h: 30 }, { at: [0, 0], size: [1200, 900] }), '例子就是照那几句算的');
  const now = Object.fromEntries(knobs.inputs.map(({ id, value }) => [id, value]));
  assert.deepEqual(knobs.compute(await kitNow(env), now), []);
  assert.deepEqual(knobs.inputs.slice(1).map(({ min, max }) => [min, max]), [0, 1].map((i) => [[1200, 900][i] - back.size[i], 0]));
  for (const side of ['min', 'max']) {
    const [{ path, patch }] = knobs.compute(await kitNow(env), Object.fromEntries(knobs.inputs.map((one) => [one.id, one[side]]))), { hash } = (await env.call('read')).layers.find(({ id }) => id === 'back');
    assert.equal((await env.write({ writes: [{ op: 'update', path, patch, ifMatch: hash }] })).written, true);
    await covered(side);
  }
  const plainOne = JSON.parse(`{${/`("adjust": \{ "type": "curves", "red".+?\})`/.exec(part)[1]}}`);
  const { hash } = (await env.call('read')).layers.find(({ id }) => id === 'back');
  assert.equal((await env.write({ writes: [{ op: 'delete', path: 'layers/back', ifMatch: hash }, set('plain', { kind: 'adjust', name: '纯色', ...plainOne, area: drawnIn(back.area, points) })] })).written, true);
  assert.deepEqual([await numbers(inside), (await numbers([0, 0, 1200, 4])).mean], [was, '#e8e2d6']);
});

/** 「换个背景」那两条里的算法：图 `w`×`h` 铺满 `box`，转过 `turn` 个 90 度 → [at, size]。 */
function backdrop({ w, h }, { at, size }, turn = 0) {
  const [W, H] = turn % 2 ? size.toReversed() : size, k = Math.max((W * 1.1) / w, (H * 1.1) / h), big = [w * k, h * k].map(Math.round);
  return [big.map((side, i) => Math.round(at[i] + size[i] / 2 - side / 2)), big];
}

test('「换个背景」的算法：裁过、歪着、转过、翻过、各种长宽比的，都铺得满，一点原来的背景不露', async (t) => {
  const env = await photo(t), kinds = [[40, 30], [90, 20], [20, 90]];
  await Promise.all(kinds.map(([w, h], n) => writeFile(join(env.checkout, `底${n}.png`), pngOf({ w, h, bits: 8, type: 6, samples: Array.from({ length: w * h * 4 }, (_, i) => [30, 160, 90, 255][i % 4]) }, random(3)))));
  const frames = [undefined, { box: { at: [100, 60], size: [700, 500], tilt: 0 } }, { box: { at: [200, 200], size: [600, 300], tilt: 8 } }, { box: { at: [100, 60], size: [900, 400], tilt: 0 }, pose: { turn: 1 } }, { box: { at: [200, 200], size: [300, 600], tilt: -5 }, pose: { turn: 3, mirror: true } }];
  for (const frame of frames) for (const [n, [w, h]] of kinds.entries()) {
    const [at, size] = backdrop({ w, h }, frame?.box ?? { at: [0, 0], size: [1200, 900] }, frame?.pose?.turn);
    const { layers, frame: old } = await env.call('read');
    const hash = (id) => layers.find((one) => one.id === id)?.hash;
    const writes = [{ op: 'set', path: 'layers/back', ...(hash('back') ? { ifMatch: hash('back') } : {}), data: { kind: 'picture', name: '新背景', src: `底${n}.png`, at, size } }, ...(frame ? [{ op: 'set', path: 'frame', data: frame, ...(old ? { ifMatch: old.hash } : {}) }] : [])];
    assert.equal((await env.write({ writes })).written, true);
    await env.buffer.flush(env.id);
    const seen = await look(await env.disk());
    let bare = 0;
    for (let i = 0; i < seen.data.length; i += 4) if (seen.data[i] !== 30 || seen.data[i + 1] !== 160) bare += 1;
    assert.equal(bare, 0, JSON.stringify({ frame, w, h, at, size, made: [seen.w, seen.h] }));
  }
});

const run = (script, ...args) => promisify(execFile)(process.execPath, [script, ...args]).catch((error) => error);
const TRY = join(DIR, 'scripts', 'try-proposal.mjs');
/** 图上先有照片调色和标题；回答照说明书读到的那几层。一条测试只开一个：图片格式是整个进程登记一份的。 */
async function layersOf(t, change = () => {}) {
  const env = await photo(t), [tone] = jsons(panel), [title] = jsons(examples).filter(({ writes }) => writes);
  for (const input of [title, tone]) assert.equal((await env.write(input)).written, true);
  await change(env);
  return env.call('read', { ids: ['canvas', 'tone', 'title'] });
}
/** 照说明书存成几个文件，交给试跑脚本。 */
async function tryout(layers, proposal, [compute, start], ...rest) {
  const dir = await tempDir(), at = (name) => join(dir, name);
  const files = { '面板.json': JSON.stringify(proposal), '图层.json': JSON.stringify(layers), '算.js': compute, ...(start ? { '起点.js': start } : {}) };
  await Promise.all(Object.entries(files).map(([name, text]) => writeFile(at(name), text)));
  const { stdout, stderr, code = 0 } = await run(TRY, at('面板.json'), at('图层.json'), '--compute', at('算.js'), ...(start ? ['--start', at('起点.js')] : []), ...rest);
  return { said: `${stdout}${stderr}`, code };
}
const [TONE, TITLE] = (([, tone, title]) => [tone, title])(jsons(panel)), functions = blocks(panel, 'js');

test('`kit` 表里写的每个方法都真有', () => {
  const kit = imageKit({ docs: {} }), rows = panel.slice(panel.indexOf('## `kit`')).match(/^\| `.*$/gm);
  const names = rows.flatMap((row) => [...row.split(' | ')[0].matchAll(/`(\w+)(?:\(|`)/g)].map(([, name]) => name));
  assert.ok(names.length >= 20, String(names));
  for (const name of names) assert.equal(typeof kit[name], 'function', name);
});

test('说明书里的两块面板：核对得过，默认什么都不改，每颗都有用，没有要改的地方', async (t) => {
  assert.equal(functions.length, 4);
  const layers = await layersOf(t);
  for (const [n, proposal] of [TONE, TITLE].entries()) {
    const pair = functions.slice(n * 2, n * 2 + 2);
    checkProposal({ ...proposal, compute: pair[0], start: pair[1] });
    const { said, code } = await tryout(layers, proposal, pair);
    assert.equal(code, 0, said);
    assert.match(said, /没发现要改的地方。/);
    assert.doesNotMatch(said, /start (没有答|量得)/);
    for (const { label } of proposal.controls) assert.match(said, new RegExp(`单独动「${label}」：.*改 1 层`));
  }
});

test('人又手改过：重新打开停在现在的样子，一层都不动', async (t) => {
  const layers = await layersOf(t, async (env) => {
    const [{ hash }] = (await env.call('read', { ids: ['tone'] })).full;
    assert.equal((await env.write({ writes: [{ op: 'update', path: 'layers/tone', patch: { adjust: { warm: 28, light: -5 } }, ifMatch: hash }] })).written, true);
  });
  const { said } = await tryout(layers, TONE, functions.slice(0, 2));
  assert.match(said, /start 照现在的内容答：\{"light":-5,"contrast":0,"warm":28\}/);
  assert.match(said, /没发现要改的地方。/);
});

test('试跑脚本报得出来：默认就改图、跑出画面、没有的层、加新层；存错了文件说清楚；经符号链接也能用', async (t) => {
  const layers = await layersOf(t), size = { title: '试', controls: [{ id: 'n', kind: 'slider', label: '大小', min: 40, max: 600, step: 10, value: 140 }] };
  const wrong = async (compute, expected) => {
    const { said, code } = await tryout(layers, size, [`function (inputs, artifact, kit) { ${compute} }`]);
    assert.equal(code, 1, said);
    assert.match(said, expected);
  };
  await wrong(`return kit.adjust('tone', { warm: 30 });`, /默认取值下就改了图[\s\S]*tone 的 adjust\.warm: 0 → 30/);
  await wrong(`return inputs.n === 140 ? [] : kit.set('title', { 'text.size': inputs.n });`, /title 有一部分跑到画面外面/);
  await wrong(`return kit.adjust('nope', { light: inputs.n });`, /没有图层 nope/);
  await wrong(`return inputs.n === 140 ? [] : [{ op: 'set', path: 'layers/new', data: ${JSON.stringify(jsons(skill)[2])} }];`, /面板不能新加一层/);
  await wrong(`return inputs.n === 140 ? [] : kit.frame({ box: { at: [150000, 0], size: [100, 100], tilt: 0 } });`, /frame：box 里几乎没有照片/);
  const lost = await tryout({ file: PHOTO }, TONE, functions.slice(0, 2));
  assert.equal(lost.code, 1);
  assert.match(lost.said, /要是 artifact_read 的回答/);

  const dir = await tempDir(), at = (name) => join(dir, name);
  await symlink(DIR, at('image'));
  await Promise.all([writeFile(at('p.json'), JSON.stringify(TONE)), writeFile(at('l.json'), JSON.stringify(layers)), writeFile(at('c.js'), functions[0])]);
  const linked = await run(at('image/scripts/try-proposal.mjs'), at('p.json'), at('l.json'), '--compute', at('c.js'), '--inputs', '{"warm":28}');
  assert.match(linked.stdout, /tone：adjust\.warm: 0 → 28/);
});

test('crop.md：例子写得进，每一项那句写法都收；照合并补丁写全了的，旧的 quad、mirror、宽不留', async (t) => {
  const env = await photo(t), [first, level] = jsons(cropping), { frame, hashes } = await env.write(first);
  assert.deepEqual(frame, { w: 1080, h: Math.round((1080 * 860) / 1120) });
  assert.deepEqual(level.box, tilted({ w: 1200, h: 900 }, undefined, level.tilt), 'level 那段的框和真算的一样');
  const [[x0, y0], [x1, y1]] = level.along;
  assert.ok(Math.abs((Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI - level.tilt) < 0.1, '那条线正好歪这么多');
  let hash = hashes.frame;
  const update = async (patch) => { const answer = await env.write({ file: PHOTO, writes: [{ op: 'update', path: 'frame', patch, ifMatch: hash }] }); assert.equal(answer.written, true, JSON.stringify(answer)); hash = answer.hashes.frame; return answer.frame; };
  const pieces = cropping.match(/^\| `(?:pose|pad|fill|round|size)` .*$/gm).flatMap((row) => { const [, item, says] = row.split(' | ').join('|').split('|').map((one) => one.trim()); return [...says.matchAll(/`(\{[^`]+\}|"[^`]+")`/g)].map(([, one]) => [item.replaceAll('`', ''), JSON.parse(one.startsWith('"mirror') ? `{ "turn": 0, ${one} }` : one)]); });
  assert.deepEqual([...new Set(pieces.map(([item]) => item))].sort(), ['fill', 'pose', 'size']);
  for (const [item, value] of pieces) {
    await update({ [item]: null });
    await update({ [item]: value });
    assert.deepEqual((await env.documents()).get('frame')[item], value);
  }
  await update({ size: { w: 500, h: null } });
  await update(JSON.parse(cropping.match(/`(\{ "size": \{ "w": null[^`]+\})`/)[1]));
  assert.deepEqual((await env.documents()).get('frame').size, { h: 900 });
});

test('crop.md「拉正」照抄：只写四个角，四个角落在成品的四个角上，一点不露空', async (t) => {
  const env = await photo(t), one = jsons(cropping).find(({ data }) => data?.box.quad), { quad } = one.data.box, { frame: { w, h, ...rest } } = await env.write({ file: PHOTO, writes: [one] });
  assert.deepEqual([rest, Object.keys(one.data.box)], [{ quad: true }, ['quad']]);
  const { frame: now } = await env.call('read'), go = ([p, q]) => { const [a, b, c, d, e, f, g, i, j] = now.map, k = g * p + i * q + j; return [(a * p + b * q + c) / k, (d * p + e * q + f) / k]; };
  for (const [n, want] of [[0, 0], [w, 0], [w, h], [0, h]].entries()) assert.ok(go(quad[n]).every((v, i) => Math.abs(v - want[i]) < 0.01), `第 ${n + 1} 个角`);
});

test('crop.md「人指了线」：照原图上两头的点算出来的，和自动摆平量的一样；翻过、转过的也照那几句', () => {
  const shot = leaning(wall, { lean: 3 }), told = ([[x0, y0], [x1, y1]], turned) => (Math.atan2(...(turned ? [-(x1 - x0), y1 - y0] : [y1 - y0, x1 - x0])) * 180) / Math.PI;
  const turn = (v) => ((v + 90) % 180 + 180) % 180 - 90; // 两头谁先谁后都行
  for (const pose of [{ turn: 0 }, { turn: 0, mirror: true }, { turn: 1 }, { turn: 3 }, { turn: 1, mirror: true }]) {
    const { tilt, along } = levelOf(shot, CANVAS, { pose });
    assert.ok(Math.abs(turn(told(along, pose.turn % 2 === 1)) - tilt) <= 0.6, `${JSON.stringify(pose)} ${tilt} ${JSON.stringify(along)}`);
  }
});

test('crop.md 里的两块裁剪面板：过得了试跑脚本；没裁过的图直接挑裁法；歪正和松紧停着不改、两头都有用、不露空', async (t) => {
  const env = await photo(t), [both, from, looks, still] = blocks(cropping, 'js');
  const pick = { title: '怎么裁', controls: [{ id: 'crop', kind: 'choice', label: '裁法', value: 'now', options: [['now', '原样'], ['square', '方的'], ['wide', '宽的']].map(([value, label]) => ({ value, label })) }] };
  const fresh = await tryout(await env.call('read', { ids: ['canvas', 'frame'] }), pick, [looks, still]);
  assert.equal(fresh.code, 0, fresh.said);
  assert.match(fresh.said, /没发现要改的地方。/);
  assert.equal((await env.write({ writes: [{ op: 'set', path: 'frame', data: { box: { at: [150, 100], size: [900, 675], tilt: 1.5 } } }] })).written, true);
  const slider = (id, label, min, max, value, step) => ({ id, kind: 'slider', label, min, max, step, value }), knobs = { title: '裁剪', controls: [slider('tilt', '歪正', -10, 10, 1.5, 0.5), slider('loose', '松紧', -12, 20, 0, 1)] };
  const { said, code } = await tryout(await env.call('read', { ids: ['canvas', 'frame'] }), knobs, [both, from]);
  assert.equal(code, 0, said);
  assert.match(said, /没发现要改的地方。/);
  for (const { label } of knobs.controls) assert.match(said, new RegExp(`单独动「${label}」：.*改 1 层`));
  const kit = imageKit({ docs: Object.fromEntries(await env.documents()) }), compute = new Function(`return (${both});`)();
  for (const inputs of [{ tilt: 10, loose: 20 }, { tilt: -10, loose: -12 }, { tilt: 0, loose: 20 }]) assert.equal(bareOf({ w: 1200, h: 900 }, compute(inputs, null, kit)[0].patch.box), 0, JSON.stringify(inputs));
});
