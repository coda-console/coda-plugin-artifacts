// 0.4.0 记下的旧版（带骨架的件外框量法不一样）：批注跟一步、比两版、看旧的那一版，都照留底的原件重认过再用。
// 「老样子」是 0.4.0 的代码真认出来的那张表（fixtures/three-d/robot-0.4.0.json），不是拿现在的认法改出来的。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { compare } from '../plugin/lib/three-d/compare.mjs';
import { glb } from './fixtures/three-d/make.mjs';
import { env } from './support/three-d-env.mjs';

const fixture = (name) => readFile(new URL(`./fixtures/three-d/${name}`, import.meta.url));
const ROBOT = await fixture('robot.glb');
const OLD = JSON.parse(await fixture('robot-0.4.0.json'));
const SRC = createHash('sha256').update(ROBOT).digest('hex');
const PARTS = OLD.map(([path]) => path).filter((path) => path !== 'model');
const NAME = new Map(OLD.map(([path, data]) => [path, data.name]));

/** 只改描述那一段。 */
function edited(change) {
  const long = ROBOT.readUInt32LE(12), json = JSON.parse(ROBOT.subarray(20, 20 + long).toString('utf8')), rest = ROBOT.subarray(20 + long);
  change(json, (name) => json.nodes.findLast((node) => node.name === name));
  return glb(json, rest.subarray(8, 8 + rest.readUInt32LE(0)));
}
const color = (json) => { Object.assign(json.materials[0].pbrMetallicRoughness, { baseColorFactor: [0.1, 0.9, 0.1, 1] }); };
const rename = (json, node) => { node('Foot.R').name = 'Paw'; };
const shift = (json, node) => {
  const head = node('Head'), [x, y, z] = head.translation ?? [0, 0, 0];
  head.translation = [x, y + 0.3, z];
};
/** 场景里多一个什么都没有的节点：层级变了，号照不得，几件是谁全靠形状、大小、摆在哪认。 */
const grown = (change) => (json, node) => {
  change(json, node);
  json.scenes[json.scene ?? 0].nodes.push(json.nodes.push({ name: 'Extra' }) - 1);
};
/** 节点全换号（往后轮两格），重新导出的常这样。 */
function renumbered(json) {
  const moved = (n) => (n + 2) % json.nodes.length;
  json.nodes = [...json.nodes.slice(-2), ...json.nodes.slice(0, -2)];
  for (const node of json.nodes) if (node.children) node.children = node.children.map(moved);
  for (const scene of json.scenes) scene.nodes = scene.nodes.map(moved);
  for (const skin of json.skins) {
    skin.joints = skin.joints.map(moved);
    if (skin.skeleton !== undefined) skin.skeleton = moved(skin.skeleton);
  }
  for (const { channels } of json.animations) for (const { target } of channels) target.node = moved(target.node);
}
const PAW = { 'Foot.R': 'Paw' };
/** [改了什么, 换上的那一份, { names：改了名的, likely：批注标「推的」的几件 }]。没动的件都得是准的；层级变了、自己又动过的那一件，号全换了的，本来就只能推。 */
const CHANGES = [
  ['只换一个材质色', edited(color)],
  ['只改一件的名字', edited(rename), { names: PAW }],
  ['只挪一件', edited(shift)],
  ['换一个材质色、多一个节点', edited(grown(color))],
  ['改一件的名字、多一个节点', edited(grown(rename)), { names: PAW, likely: ['Foot.R'] }],
  ['挪一件、多一个节点', edited(grown(shift)), { likely: ['Head'] }],
  ['节点全换号', edited(renumbered), { likely: [...NAME.values()] }],
];

/**
 * 每一件上留一句话，再换成现在的插件；`old` 为假是从头就用现在的，拿来对照。
 * `away(e)`：插件没开着的时候做的事。
 */
async function robot(t, { old = true, away } = {}) {
  const format = { ...threeDFormat };
  if (old) Object.assign(format, { refresh: undefined, stale: undefined, parse: () => ({ documents: new Map(structuredClone(OLD)), viewOnly: { message: '只能看', saveAs: false } }) });
  const e = await env(t, { 'a.glb': ROBOT }, { format });
  await e.open('a.glb');
  for (const part of PARTS) await e.comments.create(e.id('a.glb'), { anchor: '', label: NAME.get(part), text: part, location: { part, src: SRC.slice(0, 16), words: NAME.get(part) } });
  await e.buffer.close();
  Object.assign(format, { parse: threeDFormat.parse, refresh: threeDFormat.refresh, stale: threeDFormat.stale });
  await away?.(e);
  await e.restart();
  await e.open('a.glb');
  const route = async (method, at, body) => {
    const answer = await e.ask(method, `/files/${e.id('a.glb')}/history/${at}`, body);
    assert.equal(answer.status, 200);
    return answer.json();
  };
  return Object.assign(e, {
    write: (bytes) => writeFile(join(e.checkout, 'a.glb'), bytes),
    route,
    /** 留过话的那一件 → 现在说在哪：{ name, sure }。 */
    async said() {
      const { threads } = await e.call('threads', { file: 'a.glb' }), now = await e.documents('a.glb');
      return new Map(threads.map(({ last, places: [place] }) => {
        const at = /parts\/\d+/.exec(place.at ?? '')?.[0];
        return [last.text, { name: now.get(at)?.name, ...(place.sure ? { sure: place.sure } : {}) }];
      }));
    },
  });
}
const byPart = (map) => [...map].sort(([a], [b]) => (a < b ? -1 : 1));

for (const [title, bytes, { names = {}, likely = [] } = {}] of CHANGES) {
  const expected = byPart(new Map(PARTS.map((part) => [part, { name: names[NAME.get(part)] ?? NAME.get(part), ...(likely.includes(NAME.get(part)) ? { sure: 'likely' } : {}) }])));

  test(`从 0.4.0 升上来直接换文件，${title}：每件上的批注都认得`, async (t) => {
    for (const old of [true, false]) { // 从头就用现在的插件也是这样
      const e = await robot(t, { old });
      await e.replace('a.glb', bytes);
      assert.deepEqual(byPart(await e.said()), expected);
      await e.close();
    }
  });

  test(`从 0.4.0 升上来，没开着的时候换了文件，${title}：打开补跟一步，也都认得`, async (t) => {
    const e = await robot(t, { away: (one) => writeFile(join(one.checkout, 'a.glb'), bytes) });
    assert.deepEqual(byPart(await e.said()), expected);
  });

  test(`0.4.0 记的那一版和现在比，${title}：说得出改了什么，和从头就用现在的插件一样`, async (t) => {
    const answers = [];
    for (const old of [true, false]) {
      const e = await robot(t, { old });
      await e.replace('a.glb', bytes);
      const versions = { file: 'a.glb', from: 1, to: 2 };
      const then = await e.route('GET', '1'), now = await e.route('GET', '2');
      answers.push({
        agent: await e.call('compare', versions),
        read: await e.call('versions', { file: 'a.glb', version: 1, full: true }),
        page: compare(new Map(Object.entries(then.documents)), new Map(Object.entries(now.documents))),
        then, one: await e.route('POST', 'diff', { version: 2, path: 'parts/13' }),
      });
      await e.close();
    }
    const [upgraded, fresh] = answers;
    assert.equal(upgraded.agent.unchecked, undefined);
    assert.deepEqual(upgraded, fresh);
  });
}

test('换过的原件没留着：认不出的说「说不准」，比两版、看旧的那一版都不报错', async (t) => {
  const e = await robot(t, { away: async (one) => {
    await unlink(join(one.state, 'files', one.id('a.glb'), 'matter', SRC));
    await writeFile(join(one.checkout, 'a.glb'), edited(grown(color)));
  } });
  const said = await e.said();
  assert.equal(said.size, PARTS.length);
  for (const [part, { name, sure }] of said) assert.ok(sure === 'guess' || name === NAME.get(part), `${part}：${name} ${sure}`);
  assert.ok([...said.values()].some(({ sure }) => sure === 'guess'));
  const compared = await e.call('compare', { file: 'a.glb', from: 1, to: 2 });
  assert.ok(compared.unchecked.length > 0);
  assert.deepEqual((await e.route('GET', '1')).documents, Object.fromEntries(OLD));
});
