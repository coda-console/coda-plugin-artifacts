// propose 的另一种给法：交工作目录里试过的那份文件（试跑脚本的 方案.json 和 --compute 函数.js）。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { LIMITS } from '../plugin/lib/proposal/schema.mjs';
import { baselineEnv, failure } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';

const script = fileURLToPath(new URL('../plugin/skills/board/scripts/try-proposal.mjs', import.meta.url));
const controls = [{ id: 'gap', label: '间距', kind: 'slider', min: 0, max: 80, value: 24 }];
// 默认取值不改东西、拖动了改一个元素的字：试跑脚本要算得出效果才给过（白板标题面板改不了）。
const compute = "function (inputs) { return inputs.gap === 24 ? [] : [{ op: 'update', path: 'elements/e3', patch: { text: String(inputs.gap) } }]; }";
const presets = [{ label: '紧', inputs: { gap: 8 } }];

async function setup(t) {
  const env = await baselineEnv(t);
  env.put = async (name, content) => {
    await writeFile(join(env.workspace, name), typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content, null, 2));
    return name;
  };
  env.propose = (more) => env.call('propose', { file: FILE, at: 'e3', ...more });
  env.stored = async () => (await env.svc('GET', `/files/${env.id}/proposals`)).body.proposals.map(({ title, controls: c, compute: f, start: s, presets: p }) => ({ title, controls: c, compute: f, ...(s === undefined ? {} : { start: s }), presets: p }));
  env.refused = async (more, code, words) => {
    const error = await failure(() => env.propose(more));
    assert.equal(error.code, code, `${JSON.stringify(more)} → ${error.code} ${error.message}`);
    assert.match(error.message, words);
  };
  env.untouched = async () => assert.deepEqual([await env.stored(), (await env.comments.list(env.id)).threads], [[], []]);
  return env;
}

test('交文件和直接给存下来的一样；compute 写在 JSON 里，JSON 里的 file、thread、at、say 和试跑脚本一样不读', async (t) => {
  const env = await setup(t);
  await env.propose({ title: '松紧', controls, compute, presets });
  await env.put('plan.json', { title: '松紧', controls, compute, presets, file: 'x.board.json', thread: 't-x', at: 'nope', say: '文件里的话' });
  await env.call('propose', { file: FILE, at: 'e4', proposalFile: 'plan.json' });
  const [direct, fromFile] = await env.stored();
  assert.deepEqual(fromFile, direct);
  const { threads } = await env.comments.list(env.id);
  assert.deepEqual([threads[1].location.ids, threads[1].messages[0].text], [['e4'], '松紧']);
});

test('compute 单独一个文件：和试跑脚本吃同样两个文件，开头的 BOM 和 export default 一样去掉；相对路径和目录内的绝对路径都行', async (t) => {
  const env = await setup(t);
  await mkdir(join(env.workspace, 'work'));
  await env.put('work/plan.json', { title: '松紧', controls, presets });
  await env.put('work/compute.js', `\uFEFFexport default ${compute}\n`);
  const { stdout } = await promisify(execFile)(process.execPath, [script, 'work/plan.json', FILE, '--compute', 'work/compute.js'], { cwd: env.workspace });
  assert.match(stdout, /方案核对通过/);
  await env.propose({ proposalFile: 'work/plan.json', computeFile: join(env.workspace, 'work/compute.js') });
  assert.deepEqual((await env.stored()).map((one) => [one.title, one.compute, one.presets]), [['松紧', compute, presets]]);
});

test('start 和 compute 一样：直接给、写在 JSON 里、单独一个文件（startFile）存下来一样，读批注带回来；试跑脚本照它答的试', async (t) => {
  const env = await setup(t);
  const start = `(artifact) => ({ gap: 12, junk: 1 })`;
  await env.propose({ title: '松紧', controls, compute, start });
  await env.put('plan.json', { title: '松紧', controls });
  await env.put('compute.js', compute);
  await env.put('start.js', `\uFEFFexport default ${start}\n`);
  await env.call('propose', { file: FILE, at: 'e4', proposalFile: 'plan.json', computeFile: 'compute.js', startFile: 'start.js' });
  const [direct, fromFile] = await env.stored();
  assert.deepEqual([fromFile.start, fromFile], [start, direct]);
  const { threads } = await env.call('threads', { file: FILE });
  assert.equal((await env.call('thread', { file: FILE, thread: threads[0].id })).panel.start, start);
  await assert.rejects(env.propose({ startFile: 'start.js', title: '松紧', controls, compute }), /要和 proposalFile 一起给/);
  await assert.rejects(env.propose({ title: '松紧', controls, compute, start: 'async () => ({})' }), /start.*async/);
  const { stdout } = await promisify(execFile)(process.execPath, [script, 'plan.json', FILE, '--compute', 'compute.js', '--start', 'start.js'], { cwd: env.workspace }).catch((error) => error);
  assert.match(stdout, /start 照现在的内容答：\{"gap":12\}/);
});

test('存进去的是内容：文件之后改了、删了都不影响面板', async (t) => {
  const env = await setup(t);
  await env.put('plan.json', { title: '松紧', controls });
  await env.put('compute.js', compute);
  await env.propose({ proposalFile: 'plan.json', computeFile: 'compute.js' });
  const before = await env.stored();
  await env.put('plan.json', '{ 坏了');
  await env.put('compute.js', 'function () { throw new Error(); }');
  assert.deepEqual(await env.stored(), before);
  await rm(join(env.workspace, 'plan.json'));
  await rm(join(env.workspace, 'compute.js'));
  assert.deepEqual(await env.stored(), before);
});

test('两个路径都出不了工作目录：上级目录、外面的绝对路径、链到外面的文件和目录', async (t) => {
  const env = await setup(t);
  const outside = mkdtempSync(join(tmpdir(), 'ca-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'plan.json'), JSON.stringify({ title: '外面的', controls, compute }));
  await writeFile(join(outside, 'compute.js'), compute);
  await symlink(join(outside, 'plan.json'), join(env.workspace, 'link.json'));
  await symlink(join(outside, 'compute.js'), join(env.workspace, 'link.js'));
  await symlink(outside, join(env.workspace, 'linked'));
  await env.put('plan.json', { title: '松紧', controls });
  const up = (name) => relative(realpathSync(env.workspace), join(realpathSync(outside), name));
  assert.ok(up('plan.json').startsWith('..'));
  for (const path of [join(outside, 'plan.json'), up('plan.json'), 'link.json', 'linked/plan.json']) await env.refused({ proposalFile: path }, 'outside_workspace', /proposalFile.*工作目录/);
  for (const path of [join(outside, 'compute.js'), up('compute.js'), 'link.js', 'linked/compute.js']) await env.refused({ proposalFile: 'plan.json', computeFile: path }, 'outside_workspace', /computeFile.*工作目录/);
  await env.untouched();
});

test('太大的先不读；compute 超过上限照直接给的那一套报', async (t) => {
  const env = await setup(t);
  await env.put('plan.json', { title: '松紧', controls });
  await env.put('huge.json', ' '.repeat(4 * LIMITS.proposalBytes + 1));
  await env.refused({ proposalFile: 'huge.json' }, 'too_large', /proposalFile.*huge\.json.*字节/);
  await env.refused({ proposalFile: 'plan.json', computeFile: 'huge.json' }, 'too_large', /computeFile/);
  const long = `function () { return []; /* ${'x'.repeat(LIMITS.computeBytes)} */ }`;
  await env.put('long.js', long);
  const direct = await failure(() => env.propose({ title: '松紧', controls, compute: long }));
  await env.refused({ proposalFile: 'plan.json', computeFile: 'long.js' }, 'invalid', /compute/);
  assert.equal((await failure(() => env.propose({ proposalFile: 'plan.json', computeFile: 'long.js' }))).message, direct.message);
  await env.untouched();
});

test('文件没有、不是文件、不是 UTF-8、JSON 坏了、内容写错：说清是哪个文件、怎么改', async (t) => {
  const env = await setup(t);
  await env.put('plan.json', { title: '松紧', controls });
  await env.put('broken.json', '{ "title": ');
  await env.put('list.json', '[1]');
  await env.put('gbk.json', Buffer.from([0x7b, 0x22, 0xcb, 0xc9, 0x22, 0x7d]));
  await env.put('wrong.json', { title: '松紧', controls: [], compute });
  await mkdir(join(env.workspace, 'dir'));
  await env.refused({ proposalFile: 'gone.json' }, 'not_found', /proposalFile.*gone\.json/);
  await env.refused({ proposalFile: 'plan.json', computeFile: 'gone.js' }, 'not_found', /computeFile.*gone\.js/);
  await env.refused({ proposalFile: 'dir' }, 'not_found', /不是文件/);
  await env.refused({ proposalFile: 'broken.json' }, 'invalid', /broken\.json.*JSON/);
  await env.refused({ proposalFile: 'list.json' }, 'invalid', /list\.json.*对象/);
  await env.refused({ proposalFile: 'gbk.json' }, 'invalid', /gbk\.json.*UTF-8/);
  await env.refused({ proposalFile: 'wrong.json' }, 'invalid', /controls.*tweak-panel\.md$/s);
  // 最容易漏的一种：试的时候带了 --compute，交的时候忘了给 computeFile。
  await env.refused({ proposalFile: 'plan.json' }, 'invalid', /没有 compute.*另给 computeFile/s);
  await env.untouched();
});

test('试跑脚本和 propose 是同一个读法：同样的坏文件两边说同一句话，带 BOM 的两边都收', async (t) => {
  const env = await setup(t);
  const tried = (...args) => promisify(execFile)(process.execPath, [script, args[0], FILE, ...args.slice(1)], { cwd: env.workspace }).then(
    (out) => out,
    (error) => error,
  );
  const whole = JSON.stringify({ title: '松紧', controls, compute });
  await env.put('plan.json', whole);
  await env.put('bom.json', `\uFEFF${whole}`);
  // 标题里混进了 GBK 字节：按坏字符读下去能过核对，交的时候才被拒就晚了。
  const [head, tail] = whole.split('松紧');
  await env.put('gbk.json', Buffer.concat([Buffer.from(head), Buffer.from([0xcb, 0xc9]), Buffer.from(tail)]));
  await env.put('broken.json', '{ "title": ');
  await env.put('list.json', '[1]');
  await env.put('compute.js', compute);
  for (const [name, computeFile] of [['gbk.json'], ['broken.json'], ['list.json'], ['plan.json', 'compute.js']]) {
    const { message } = await failure(() => env.propose({ proposalFile: name, ...(computeFile ? { computeFile } : {}) }));
    const { code, stderr } = await tried(name, ...(computeFile ? ['--compute', computeFile] : []));
    assert.equal(code, 1, name);
    assert.equal(stderr.trim(), `出错：${message.replaceAll('proposalFile', '方案 JSON').replaceAll('computeFile', '--compute')}`, name);
  }
  await env.untouched();
  assert.match((await tried('bom.json')).stdout, /方案核对通过/);
  await env.propose({ proposalFile: 'bom.json' });
});

test('两种给法只能选一种，也不能都不给', async (t) => {
  const env = await setup(t);
  await env.put('plan.json', { title: '松紧', controls, compute });
  await env.put('compute.js', compute);
  for (const more of [{ title: '松紧' }, { controls }, { compute }, { presets }]) await env.refused({ proposalFile: 'plan.json', ...more }, 'invalid', /二选一/);
  await env.refused({}, 'invalid', /proposalFile/);
  await env.refused({ computeFile: 'compute.js' }, 'invalid', /computeFile.*proposalFile/);
  await env.refused({ title: '松紧', controls, computeFile: 'compute.js' }, 'invalid', /computeFile.*proposalFile/);
  await env.refused({ proposalFile: 'plan.json', computeFile: 'compute.js' }, 'invalid', /已经有 compute/);
  await env.untouched();
});
