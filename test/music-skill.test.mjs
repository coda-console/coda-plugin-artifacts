// 技能 music（plugin/skills/music）：面板的两个例子照抄就能用，真的过试跑脚本。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { musicKit } from '../plugin/lib/proposal/kits/music.mjs';
import { checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { daw, lane, project, track, wav } from './fixtures/music/make.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { at, PACK } from './support/music-env.mjs';

const DIR = fileURLToPath(new URL('../plugin/skills/music', import.meta.url)), TRY = join(DIR, 'scripts/try-proposal.mjs');
const [skill, panel, asks] = await Promise.all(['SKILL.md', 'references/tweak-panel.md', 'references/asks.md'].map((name) => readFile(join(DIR, name), 'utf8')));
const blocks = (lang) => [...panel.matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)\\n\`\`\`$`, 'gm'))].map(([, body]) => body);
const [CUTS, LEVELS] = blocks('json').map((body) => JSON.parse(body)), [cuts, levels, start] = blocks('js');
const run = (...args) => promisify(execFile)(process.execPath, args).then((got) => ({ ...got, code: 0 }), ({ stdout, stderr, code }) => ({ stdout, stderr, code }));
const song = (more = '') => daw(project({ tracks: track({ id: 'drums', name: '鼓' }) + track({ id: 'bass', name: '贝斯' }), lanes: lane('drums', at(0, 40)) + lane('bass', at(0, 40), more) }), PACK);

/** 照说明书存成几个文件，交给试跑脚本。 */
async function tryout(proposal, compute, { start: from, bytes = song(), file = '曲.dawproject', script = TRY } = {}, ...rest) {
  const dir = await tempDir(), path = (name) => join(dir, name);
  await Promise.all(Object.entries({ '面板.json': JSON.stringify(proposal), '算.js': compute, [file]: bytes, ...(from ? { '起点.js': from } : {}) }).map(([name, text]) => writeFile(path(name), text)));
  const { stdout, stderr, code } = await run(script, path('面板.json'), path(file), '--compute', path('算.js'), ...(from ? ['--start', path('起点.js')] : []), ...rest);
  return { said: `${stdout}${stderr}`, code };
}

test('SKILL 不超过 7 KB，面板那份不超过 8 KB，做法那份不超过 10 KB；指过去的文件都在；提到的工具都是会话的；kit 表里的方法都真有', async () => {
  assert.ok(Buffer.byteLength(skill) <= 7168, `${Buffer.byteLength(skill)}`);
  assert.ok(Buffer.byteLength(panel) <= 8192, `${Buffer.byteLength(panel)}`);
  assert.ok(Buffer.byteLength(asks) <= 10_240, `${Buffer.byteLength(asks)}`);
  const links = [...skill.matchAll(/\]\(([^)]+)\)/g)].map(([, path]) => path);
  for (const path of ['references/tweak-panel.md', 'references/asks.md']) assert.ok(links.includes(path), path);
  for (const path of links) await readFile(join(DIR, path));
  const { contributes } = JSON.parse(await readFile(join(DIR, '../../package.json'), 'utf8')), artifact = contributes.protocols.find(({ name }) => name.endsWith('/artifact@1'));
  const known = new Set([...Object.keys(artifact.operations ?? {}), ...Object.keys(artifact.streams ?? {})]);
  for (const text of [skill, panel, asks]) for (const [, name] of text.matchAll(/`artifact_(\w+)`/g)) assert.ok(known.has(name), `没有 artifact_${name}`);
  const kit = musicKit({ docs: {} }), names = [...panel.matchAll(/^\| `([\u4e00-\u9fff]+)\(/gm)].map(([, name]) => name);
  assert.deepEqual(names, ['剪', '挪', '音量', '静音', '现在']);
  for (const name of names) assert.equal(typeof kit[name], 'function', name);
});

test('说明书里的两块面板：核对得过，默认什么都不改，每颗都有用，没有要改的地方', async () => {
  for (const [proposal, compute, from] of [[CUTS, cuts], [LEVELS, levels, start]]) {
    checkProposal({ ...proposal, compute, ...(from ? { start: from } : {}) });
    const { said, code } = await tryout(proposal, compute, { start: from });
    assert.equal(code, 0, said);
    assert.match(said, /没发现要改的地方。/);
    assert.doesNotMatch(said, /注意：|start (没有答|量得)/, said);
  }
  const { said } = await tryout(CUTS, cuts, {}, '--inputs', '{"pick":"late"}');
  assert.match(said, /2 步.*\n  .*16～24 拍.*\n  「贝斯」音量是原来的 120%/);
});

test('收不了的说得出是哪一步；写不进工程文件的也说；没写版本的和交面板时一样收不了；录音不试；经链接也跑得起来', async () => {
  const two = { ...CUTS, controls: [{ ...CUTS.controls[0], options: CUTS.controls[0].options.slice(0, 2) }] };
  const tried = (line, more) => tryout(two, `({ pick }, a, kit) => pick === 'now' ? [] : [kit.静音('tracks/bass'), ${line}]`, more);
  let got = await tried("kit.剪('曲.dawproject@1#time[30b:50b]')");
  assert.equal(got.code, 1);
  assert.match(got.said, /第 2 步（剪 曲\.dawproject@1#time\[30b:50b\]）：第 1 版一共 40 拍/);
  assert.doesNotMatch(got.said, /没写是第几版/);
  got = await tried("kit.剪('time[8b:16b]')");
  assert.equal(got.code, 1);
  assert.match(got.said, /第 2 步（剪 time\[8b:16b\]）：「time\[8b:16b\]」没写是第几版：照 read 给的整行抄，如 曲\.dawproject@6#time\[8b:16b\]/);
  const moves = '<Points id="v1"><Target parameter="bass-vol"/><RealPoint time="0" value="1"/><RealPoint time="8" value="0.5"/></Points>';
  got = await tried("kit.音量('tracks/bass', 0.5)", { bytes: song(moves) });
  assert.match(got.said, /自动化/);
  got = await tried("kit.剪('曲.dawproject@1#tracks/bass[0b:4b]')", { bytes: wav({ frames: 8000, rate: 8000 }), file: '录.wav' });
  assert.match(got.said, /单条录音只听只说/);
  const linked = join(await tempDir(), 'try.mjs');
  await symlink(TRY, linked);
  assert.equal((await tryout(CUTS, cuts, { script: linked })).code, 0);
  // 试不到的分支里写着的，也照交面板时那一句说。
  got = await tryout(CUTS, cuts.replace("if (pick === 'short')", "if (pick === 'never') return 剪('#time[0b:4b]');\n  if (pick === 'short')"));
  assert.equal(got.code, 1);
  assert.match(got.said, /- 「#time\[0b:4b\]」没写是第几版/);
});
