// 技能 three-d（plugin/skills/three-d）：大小和指过去的东西；改文件的小脚本照技能写的那样跑，改完数据块一个字节不变、节点次序不动、别的件一样不动、批注不认错。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { activate, deactivate } from '../plugin/main.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { formOf, labelsOf, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';

const DIR = fileURLToPath(new URL('../plugin/skills/three-d', import.meta.url));
const SCRIPT = join(DIR, 'scripts/edit.mjs');
const fixture = (name) => readFile(new URL(`./fixtures/three-d/${name}`, import.meta.url));
const run = promisify(execFile);
const edit = async (file, ...args) => (await run(process.execPath, [SCRIPT, file, ...args])).stdout;
const refused = (file, ...args) => edit(file, ...args).then(() => assert.fail('应当不改'), (error) => error.stderr);

const skill = await readFile(join(DIR, 'SKILL.md'), 'utf8');

test('SKILL 不超过 9 KB；指过去的脚本在；提到的工具都是会话的工具；两节和别的技能一个说法', async () => {
  assert.ok(Buffer.byteLength(skill) <= 9216, `${Buffer.byteLength(skill)}`);
  await readFile(SCRIPT);
  assert.match(skill, /scripts\/edit\.mjs/);
  const { contributes } = JSON.parse(await readFile(join(DIR, '../../package.json'), 'utf8'));
  assert.ok(contributes.skills.includes('skills/three-d'));
  const artifact = contributes.protocols.find(({ name }) => name.endsWith('/artifact@1'));
  const known = new Set([...Object.keys(artifact.operations), ...Object.keys(artifact.streams)]);
  for (const [, name] of skill.matchAll(/`artifact_(\w+)`/g)) assert.ok(known.has(name), `没有 artifact_${name}`);
  const shared = '要再指它，**照抄，别自己数**：改过几版，插件自己跟到现在。';
  for (const other of ['board', 'html', 'markdown']) assert.ok((await readFile(join(DIR, '..', other, 'SKILL.md'), 'utf8')).includes(shared), other);
  assert.ok(skill.includes(shared) && skill.includes('**它就是人说的「这个」**'));
});

/** 两把一模一样的椅子：同一个网格、同一种材质，外加一张桌子。 */
function chairs(left = '椅子', right = '椅子') {
  const b = builder();
  const wood = b.material('Wood'), seat = b.mesh([{ ...b.shape([1, 0.2, 1]), material: wood }]), back = b.mesh([{ ...b.shape([1, 1, 0.2]), material: wood }]);
  const chair = (name, x) => b.node({ name, translation: [x, 0, 0] }, [b.node({ name: '座面', translation: [0, 0.5, 0], mesh: seat }), b.node({ name: '靠背', translation: [0, 1.1, -0.4], mesh: back })]);
  b.roots(b.node({ name: '餐桌组' }, [chair(left, -1.5), chair(right, 1.5), b.node({ name: '桌子', translation: [0, 0.8, 0], mesh: b.mesh([{ ...b.shape([1.4, 0.15, 1.4], 6), material: wood }]) })]));
  return b.bytes();
}

/** 描述那段和它后面的字节。 */
function split(bytes) {
  const length = bytes.readUInt32LE(12);
  return { json: JSON.parse(bytes.toString('utf8', 20, 20 + length)), rest: bytes.subarray(20 + length), total: bytes.readUInt32LE(8), length };
}
const tableFrom = (bytes) => {
  const { json } = readGlb(bytes);
  return tableOf(json, { src: 'x', form: formOf(json) });
};
const find = (table, path) => [...labelsOf(table)].find(([, one]) => one.path === path)[0];

async function env(t, files) {
  const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work');
  await Promise.all([mkdir(state), mkdir(checkout)]);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(checkout, name), bytes);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(checkout) } });
  await activate(mock.coda, { livePort: 0 });
  t.after(deactivate);
  const real = await realpath(checkout);
  const call = (operation, input) => mock.invoke(ARTIFACT_KIND, operation, input, 's1');
  return {
    checkout, call,
    remark: async (file, location) => {
      const res = await request(mock.services.get('files'), 'POST', `/files/${fileIdOf(real, file)}/comments/create`, { anchor: JSON.stringify(location), label: '一件', location, text: '看看' });
      assert.equal(res.status, 200, await res.clone().text());
      return (await res.json()).thread.id;
    },
  };
}

/** 改过以后节点表里许动的项。 */
const MAY = { color: ['mesh'], move: ['translation', 'matrix'], scale: ['translation', 'scale', 'matrix'] };

/**
 * 在 `bytes` 上照 `args` 改一次 `part`，查文件、查模块。回 { marks: 每一件上的批注现在怎么说, json }。
 */
async function check(t, bytes, part, what, ...values) {
  const e = await env(t, { 'm.glb': bytes });
  await e.call('read', { file: 'm.glb' });
  const before = tableFrom(bytes), parts = [...before.keys()].filter((path) => path !== 'model');
  const chosen = [...(part === 'model' ? ['model'] : []), ...(parts.length > 60 ? [part, ...parts.filter((path) => path !== part).slice(0, 59)] : parts)];
  const threads = new Map();
  for (const path of chosen) threads.set(path, await e.remark('m.glb', { part: path }));
  const file = join(e.checkout, 'm.glb');
  await edit(file, what, part, ...values);
  const changed = await readFile(file), [a, b] = [split(bytes), split(changed)];
  assert.ok(a.rest.equals(b.rest), '描述后面的字节一个不变');
  assert.equal(b.total, changed.length);
  assert.equal(b.length % 4, 0);
  // 节点一个不增不减、次序不动，只有许动的项不一样。
  assert.equal(b.json.nodes.length, a.json.nodes.length);
  const bare = (node) => Object.fromEntries(Object.entries(node).filter(([key]) => !MAY[what].includes(key)));
  assert.ok(isDeepStrictEqual(b.json.nodes.map(bare), a.json.nodes.map(bare)));
  for (const key of ['accessors', 'bufferViews', 'buffers', 'animations', 'skins', 'images', 'textures', 'scenes']) assert.deepEqual(b.json[key], a.json[key], key);
  for (const key of ['meshes', 'materials']) assert.ok((b.json[key]?.length ?? 0) >= (a.json[key]?.length ?? 0), `${key} 只在后面接`);

  // 模块认到的：别的件一样都没动。这一件、它里面的、它外面套着的另说。
  const after = tableFrom(changed);
  assert.deepEqual([...after.keys()], [...before.keys()]);
  const inside = (table, path) => part === 'model' || (path !== 'model' && (path === part || (table.get(path).up !== null && inside(table, `parts/${table.get(path).up}`))));
  const around = ['model'];
  for (let up = before.get(part).up ?? null; up !== null; up = before.get(`parts/${up}`).up) around.push(`parts/${up}`);
  for (const path of parts) {
    if (inside(before, path) || (around.includes(path) && what !== 'color')) continue;
    assert.deepEqual(after.get(path), before.get(path), path);
  }
  const listed = (await e.call('threads', { file: 'm.glb' })).threads;
  const marks = new Map();
  for (const [path, id] of threads) {
    const [place] = listed.find((one) => one.id === id).places;
    marks.set(path, place.sure);
    // 说得准和「推的」都得还指着同一件；说不准的不给新地址。
    if (place.sure !== 'guess' && path !== 'model') assert.match(place.at, new RegExp(`#${path}(?!\\d)`), `${path} 的批注指到了别处`);
    if (!inside(before, path) && !around.includes(path)) assert.equal(place.sure, undefined, `没动过的 ${path}`);
  }
  return { marks, json: b.json, old: a.json, before, after };
}

test('换颜色：两把一样的椅子只改要改的那把，批注一条不变', async (t) => {
  const bytes = chairs(), table = tableFrom(bytes), one = find(table, '椅子 1');
  const { marks, json, old } = await check(t, bytes, one, 'color', '#2255cc');
  assert.deepEqual([...marks.values()].filter(Boolean), [], '换色不动位置和形状，全是准的');
  // 这一把的两个网格各复制一份、材质复制一份，接在后面；原来的不动。
  assert.deepEqual([json.meshes.length, json.materials.length], [old.meshes.length + 2, old.materials.length + 1]);
  assert.deepEqual(json.meshes.slice(0, old.meshes.length), old.meshes);
  assert.deepEqual(json.materials.slice(0, old.materials.length), old.materials);
  const [r, g, b, alpha] = json.materials.at(-1).pbrMetallicRoughness.baseColorFactor;
  assert.ok(b > g && g > r && alpha === 1);
  const colorOf = (node) => json.materials[json.meshes[json.nodes[node].mesh].primitives[0].material].pbrMetallicRoughness?.baseColorFactor;
  const mine = json.nodes[Number(one.slice(6))].children, theirs = json.nodes[Number(find(table, '椅子 2').slice(6))].children;
  for (const node of mine) assert.ok(colorOf(node));
  for (const node of theirs) assert.equal(colorOf(node), undefined);
});

test('挪：别的件不动；几何和层级没动，挪的那件上的批注还是准的', async (t) => {
  const bytes = chairs(), table = tableFrom(bytes), one = find(table, '椅子 2');
  const { marks, after, before } = await check(t, bytes, one, 'move', '0', '0', '-0.5');
  assert.deepEqual(after.get(one).box.center.map((v, k) => Math.round((v - before.get(one).box.center[k]) * 100) / 100), [0, 0, -0.5]);
  assert.equal(marks.get(one), undefined);
});

test('缩放：底面不动就真的不动；缩放过的那件，批注还指着它、是准的', async (t) => {
  const bytes = chairs(), table = tableFrom(bytes), back = find(table, '椅子 1 › 靠背'), desk = find(table, '桌子');
  const bottom = (boxes) => boxes.box.center[1] - (boxes.box.size[1] * 1) / 2;
  const a = await check(t, bytes, desk, 'scale', '2', 'bottom');
  assert.ok(Math.abs(a.after.get(desk).box.size[0] - 2.8) < 1e-5);
  assert.ok(Math.abs(bottom({ box: { center: a.after.get(desk).box.center, size: a.after.get(desk).box.size } }) - bottom(a.before.get(desk))) < 1e-5);
  assert.equal(a.marks.get(desk), undefined);
  await t.test('椅子的靠背', async (inner) => {
    const b = await check(inner, bytes, back, 'scale', '1.5');
    assert.deepEqual(b.after.get(back).box.center.map((v) => Math.round(v * 100) / 100), b.before.get(back).box.center.map((v) => Math.round(v * 100) / 100));
    assert.equal(b.marks.get(back), undefined);
  });
});

test('仓库里的三份样本各改一遍', async (t) => {
  for (const name of ['robot.glb', 'cube-visibility.glb', 'instancing.glb']) {
    const bytes = await fixture(name), table = tableFrom(bytes), { json } = split(bytes);
    const under = (n) => [n, ...(json.nodes[n].children ?? []).flatMap(under)];
    const driven = new Set((json.animations ?? []).flatMap(({ channels }) => channels.map((c) => c.target.node)));
    const parts = [...table.keys()].filter((path) => path !== 'model');
    const meshed = (path) => under(Number(path.slice(6))).some((n) => json.nodes[n].mesh !== undefined);
    const still = (path) => !driven.has(Number(path.slice(6))) && under(Number(path.slice(6))).every((n) => json.nodes[n].skin === undefined);
    await t.test(`${name} 换色`, async (inner) => {
      const { marks } = await check(inner, bytes, parts.find(meshed) ?? 'model', 'color', '#cc3311');
      assert.deepEqual([...marks.values()].filter(Boolean), []);
    });
    // 只有一件东西的那份（摆 125 处的方块）没有零件，挪和缩放的是整个模型。
    const target = parts.find((path) => meshed(path) && still(path)) ?? 'model';
    for (const [what, ...values] of [['move', '0.1', '0.2', '0'], ['scale', '1.3']]) {
      await t.test(`${name} ${what} ${target}`, async (inner) => {
        const { marks } = await check(inner, bytes, target, what, ...values);
        console.log(`# ${name} ${what} ${target}，它的批注：${marks.get(target) ?? '准'}`);
      });
    }
  }
});

test('连着骨骼、被动画占着的不改，说原因；认不得的零件、颜色不动文件', async (t) => {
  const robot = await fixture('robot.glb'), e = await env(t, { 'r.glb': robot });
  const file = join(e.checkout, 'r.glb'), { json } = split(robot);
  const under = (n) => [n, ...(json.nodes[n].children ?? []).flatMap(under)];
  const table = tableFrom(robot), parts = [...table.keys()].filter((path) => path !== 'model').map((path) => Number(path.slice(6)));
  const skinned = parts.find((n) => under(n).some((one) => json.nodes[one].skin !== undefined));
  assert.match(await refused(file, 'move', String(skinned), '0', '1', '0'), /连着骨骼/);
  const driven = json.animations[0].channels.find((c) => c.target.path === 'translation' && under(c.target.node).every((n) => json.nodes[n].skin === undefined))?.target.node;
  assert.match(await refused(file, 'move', String(driven), '0', '1', '0'), /动画占着/);
  assert.match(await refused(file, 'color', '99999', '#000000'), /没有这一件/);
  assert.match(await refused(file, 'color', String(skinned), 'blue'), /#rrggbb/);
  assert.match(await refused(file, 'scale', '0', '-1'), /大于 0/);
  assert.ok((await readFile(file)).equals(robot));
});

test('整行地址里认得出编号；同时给一件和它里面的一件只挪一次', async (t) => {
  const bytes = chairs(), e = await env(t, { 'm.glb': bytes });
  const file = join(e.checkout, 'm.glb'), table = tableFrom(bytes), one = find(table, '椅子 1'), back = find(table, '椅子 1 › 靠背');
  const { parts } = await e.call('read', { file: 'm.glb' });
  const line = parts.find((part) => part.at.includes(`#${one}「`)).at;
  assert.match(await edit(file, 'move', line, '1', '0', '0'), new RegExp(`${one}「椅子 1」：挪了 1 0 0`));
  await edit(file, 'move', `${one.slice(6)},${back.slice(6)}`, '1', '0', '0');
  assert.equal(tableFrom(await readFile(file)).get(back).box.center[0], table.get(back).box.center[0] + 2);
});

test('两把椅子对调位置：名字不同的，每件批注跟着自己那把；原名一样的，不许标成准的又指着别的', async (t) => {
  for (const [left, right, between] of [['椅子左', '椅子右', false], ['椅子左', '椅子右', true], ['椅子', '椅子', false], ['椅子', '椅子', true]]) {
    await t.test(`${left}、${right}，${between ? '挪完一把模块看一眼' : '两把一次写进去'}`, async (inner) => {
      const bytes = chairs(left, right), table = tableFrom(bytes), parts = [...table.keys()];
      const [a, b] = parts.filter((path) => [left, right].includes(table.get(path).name));
      const e = await env(inner, { 'm.glb': bytes, 'spare.glb': bytes }), file = join(e.checkout, 'm.glb'), spare = join(e.checkout, 'spare.glb');
      await e.call('read', { file: 'm.glb' });
      const marks = new Map();
      for (const path of parts) marks.set(await e.remark('m.glb', { part: path }), path);
      // 一次写进去的：在另一份上挪两次再换过来，模块看到的直接是对调过的。看一眼的：脚本在原件上挪一次、模块读一次。
      const target = between ? file : spare;
      await edit(target, 'move', a, '3', '0', '0');
      if (between) await e.call('read', { file: 'm.glb' });
      await edit(target, 'move', b, '-3', '0', '0');
      if (!between) await writeFile(file, await readFile(spare));
      const after = tableFrom(await readFile(file));
      for (const [one, other] of [[a, b], [b, a]]) assert.equal(after.get(one).box.center[0], table.get(other).box.center[0], '两把对调了');
      await e.call('read', { file: 'm.glb' });
      const listed = (await e.call('threads', { file: 'm.glb' })).threads;
      assert.equal(listed.length, parts.length);
      for (const { id, places: [place] } of listed) {
        const path = marks.get(id), at = /#(parts\/\d+)/.exec(place.at)?.[1] ?? 'model';
        inner.diagnostic(`${path} → ${at} ${place.sure ?? '准'}`);
        if (left !== right) assert.deepEqual([at, place.sure], [path, undefined], `${path} 上的批注`);
        else if (place.sure === undefined) assert.equal(at, path, `${path} 标成准的，却指着别的`);
      }
    });
  }
});

test('三份样本：每一件换色、挪、缩放各一遍，再两件一起放大三次；挂着的批注还指着同一个节点号，不带 sure', async (t) => {
  for (const name of ['robot.glb', 'cube-visibility.glb', 'instancing.glb']) {
    await t.test(name, async (inner) => {
      const bytes = await fixture(name), parts = [...tableFrom(bytes).keys()].filter((path) => path !== 'model');
      const e = await env(inner, { 'm.glb': bytes }), file = join(e.checkout, 'm.glb');
      await e.call('read', { file: 'm.glb' });
      const marks = new Map();
      for (const path of ['model', ...parts]) marks.set(await e.remark('m.glb', { part: path }), path);
      const stillThere = async (after) => {
        await e.call('read', { file: 'm.glb' });
        const listed = (await e.call('threads', { file: 'm.glb' })).threads;
        assert.equal(listed.length, marks.size);
        for (const { id, places: [place] } of listed) {
          const path = marks.get(id), at = /#(parts\/\d+)/.exec(place.at)?.[1] ?? 'model';
          assert.deepEqual([at, place.sure], [path, undefined], `${after} 之后，${path} 上的批注`);
        }
      };
      /** 脚本说不改的（连着骨骼、被动画占着、里面没有带面的东西）文件原样，别的照改。回做成没有。 */
      const done = async (...args) => edit(file, ...args).then(() => true, (error) => {
        assert.match(error.stderr, /连着骨骼|动画占着|没有带面的东西/, args.join(' '));
        return false;
      });
      const count = { color: 0, move: 0, scale: 0 }, scaled = [];
      for (const path of parts.length > 0 ? parts : ['model']) {
        for (const [what, ...values] of [['color', '#3366cc'], ['move', '0.1', '0.2', '0.05'], ['scale', '1.2']]) {
          if (!await done(what, path, ...values)) continue;
          count[what] += 1;
          if (what === 'scale') scaled.push(path);
          await stillThere(`${what} ${path}`);
        }
      }
      const two = scaled.slice(0, 2);
      for (let n = 0; n < 3; n += 1) {
        assert.ok(await done('scale', two.join(','), '1.5'));
        await stillThere(`第 ${n + 1} 次一起放大 ${two.join('、')}`);
      }
      console.log(`# ${name}：${parts.length} 件，换色 ${count.color}、挪 ${count.move}、缩放 ${count.scale}，一起放大的是 ${two.join('、')}`);
    });
  }
});

test('技能说清：左面右面看到的是模型哪一边；自己用脚本改的会算成别人的改动', () => {
  assert.match(skill, /`左面`.{0,8}`右面`.*站在画面的哪一边看/);
  assert.match(skill, /要看它的右手用 `左面`/);
  assert.match(skill, /别人的改动/);
});

test('edit.mjs 不带参数打印用法；同名的几件改完说得出是哪一件', async (t) => {
  const usage = await run(process.execPath, [SCRIPT]).then(() => assert.fail('应当不改'), (error) => error.stderr);
  for (const what of [/color <零件> <#rrggbb>/, /move +<零件> <x> <y> <z>/, /scale <零件> <倍数> \[bottom\]/]) assert.match(usage, what);
  assert.doesNotMatch(usage, /见本文件/);
  const dir = await tempDir(), file = join(dir, 'a.glb'), bytes = chairs();
  await writeFile(file, bytes);
  const table = tableFrom(bytes), second = find(table, '椅子 2');
  assert.match(await edit(file, 'move', second, '0', '0.2', '0'), /parts\/\d+「椅子 2」/);
});

test('给整行地址的：文件名、那一件的名字都对得上才改；对不上说清哪里不对，原件一个字节不动', async (t) => {
  const bytes = chairs(), e = await env(t, { 'm.glb': bytes });
  const file = join(e.checkout, 'm.glb');
  const line = (await e.call('read', { file: 'm.glb' })).parts.find((one) => one.at.includes('桌子')).at;
  assert.match(line, /^m\.glb@1#parts\/\d+「桌子」$/);
  const untouched = async (what) => assert.ok((await readFile(file)).equals(bytes), what);
  assert.match(await refused(file, 'color', line.replace('m.glb', '别的.glb'), '#112233'), /别的\.glb.*m\.glb.*对不上/s);
  assert.match(await refused(file, 'color', line.replace('「桌子」', '「椅子 1」'), '#112233'), /写的是「椅子 1」.*叫「桌子」/s);
  assert.match(await refused(file, 'color', line.replace(/parts\/\d+/, 'parts/999'), '#112233'), /没有 parts\/999/);
  assert.match(await refused(file, 'color', `${line},${line.replace('「桌子」', '「椅子 1」')}`, '#112233'), /对不上/, '两行连着写的不当成头一行');
  assert.match(await refused(file, 'color', 't-0123456789ab:1', '#112233'), /artifact_threads/);
  await untouched('一样都没改');
  // 对得上的照改；带着子目录写的文件名也认；只给编号的照旧收。
  assert.match(await edit(file, 'color', line, '#112233'), /桌子/);
  assert.match(await edit(file, 'color', `work/${line}`, '#445566'), /桌子/);
  assert.match(await edit(file, 'color', line.match(/parts\/\d+/)[0], '#778899'), /桌子/);
});

test('放进 32 位就成无穷大的数在算出来那一步停；改完读不回来的不换上', async (t) => {
  const bytes = chairs(), e = await env(t, { 'm.glb': bytes });
  const file = join(e.checkout, 'm.glb'), table = tableFrom(bytes), one = find(table, '桌子');
  for (const args of [['scale', one, '1e39'], ['move', one, '0', '1e39', '0'], ['scale', 'model', '1e400']]) {
    assert.match(await refused(file, ...args), /太大/, args.join(' '));
    assert.ok((await readFile(file)).equals(bytes), args.join(' '));
  }
  // 描述那段已经顶着上限：换色要复制网格和材质，改完超了线，读不回来。
  const b = builder(), seat = b.mesh([b.shape([1, 1, 1])]);
  b.roots(b.node({ name: 'a', mesh: seat }), b.node({ name: 'b', translation: [3, 0, 0], mesh: seat }));
  const made = b.finish();
  made.json.extras = 'x'.repeat(16 * 1024 * 1024 - JSON.stringify(made.json).length - 40);
  const full = glb(made.json, made.bin);
  assert.equal(readGlb(full).problem, undefined);
  await writeFile(file, full);
  assert.match(await refused(file, 'color', find(tableFrom(full), 'a'), '#112233'), /读不回来.*描述场景的那段太大.*没换/s);
  assert.ok((await readFile(file)).equals(full));
});

test('换上之前再看一眼原件：从读到换上之间别处存过的不盖掉，临时件删掉', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, '椅.glb');
  await writeFile(file, chairs());
  // 脚本写临时件的那一下，别处正好存了一次（删掉了的也算改过）。
  for (const other of ['real(process.argv[2], "别处存的")', 'fs.unlinkSync(process.argv[2])']) {
    await writeFile(file, chairs());
    const meddle = `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
const real = fs.writeFileSync;
fs.writeFileSync = (path, ...more) => { real(path, ...more); if (String(path).endsWith('.tmp')) { ${other}; } };
syncBuiltinESMExports();`;
    const said = await run(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(meddle)}`, SCRIPT, file, 'color', '1', '#ff0000'])
      .then(() => assert.fail('应当不换'), (error) => error.stderr);
    assert.match(said, /这份文件刚被别处改过，没换上，重跑一遍/);
    assert.deepEqual(await readdir(dir), other.includes('unlink') ? [] : ['椅.glb']);
    if (!other.includes('unlink')) assert.equal(await readFile(file, 'utf8'), '别处存的');
  }
});

test('换上去的那份带着原文件的权限', async () => {
  const dir = await tempDir(), file = join(dir, 'a.glb');
  await writeFile(file, chairs());
  for (const [mode, color] of [[0o600, '#ff0000'], [0o640, '#00ff00'], [0o664, '#0000ff']]) {
    await chmod(file, mode);
    const before = await readFile(file);
    await edit(file, 'color', '1', color);
    assert.equal(before.equals(await readFile(file)), false, '改上了');
    assert.equal(((await stat(file)).mode & 0o777).toString(8), mode.toString(8));
  }
});

test('只读的文件不写：说一句，原件还是那一个，不留临时件', async () => {
  const dir = await tempDir(), file = join(dir, 'a.glb'), bytes = chairs();
  await writeFile(file, bytes);
  await chmod(file, 0o444);
  const { ino } = await stat(file);
  assert.equal((await refused(file, 'color', '1', '#ff0000')).trim(), '这个文件是只读的');
  assert.equal(bytes.equals(await readFile(file)), true, '一个字节没动');
  assert.deepEqual([(await stat(file)).ino, (await stat(file)).mode & 0o777], [ino, 0o444]);
  assert.deepEqual(await readdir(dir), ['a.glb']);
});
