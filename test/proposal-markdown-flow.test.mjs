// Markdown 上的面板走一遍：三个例子怎么变字（默认一点不变、每个取值稳定、不该丢的字一个不丢），
// 以及从交方案到采纳经过真的缓冲层：锚点、版本记录、助手下一次听得到。适配器还没进产品的登记处，这里用 registerFormat。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { markdownFormat, TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { applyWrites, diffWrites } from '../plugin/lib/proposal/apply.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { checkProposal, CONTROL_KINDS, defaultInputs, LIMITS } from '../plugin/lib/proposal/schema.mjs';
import { createTextTools } from '../plugin/lib/text-tools.mjs';
import { locate } from '../plugin/lib/text/anchor.mjs';
import { nodeSpawn } from '../plugin/skills/board/scripts/node-spawn.mjs';
import { baselineEnv, failure } from './support/baseline.mjs';
import { ADVICE, ALL, BRIEF, LEAD, PLAN, TONE, TONES, WEEKLY } from './support/markdown-examples.mjs';

after(registerFormat(markdownFormat));

const FILE = 'weekly.md';
const isPath = (path) => path === TEXT_PATH;

/** 和视图一样：在 Worker 里算，套到现在的文档上。回答 { text, writes（要提交的） }；算不出来时抛错。 */
async function view(t, proposal, text) {
  const runner = createRunner({ spawn: nodeSpawn, kit: markdownFormat.kit, timeoutMs: 5000, firstTimeoutMs: 10_000 });
  t.after(() => runner.close());
  const docs = { [TEXT_PATH]: { text } };
  runner.load({ proposal, artifact: { docs } });
  return async (inputs) => {
    const result = await runner.run(inputs);
    if (!result.ok) throw new Error(result.message);
    const { changed, problems } = applyWrites(docs, result.writes, { isPath });
    assert.deepEqual(problems, []);
    const next = changed.get(TEXT_PATH)?.text ?? text;
    return { text: next, writes: diffWrites(docs, { [TEXT_PATH]: { text: next } }) };
  };
}
const linesOf = (text) => text.split(/\r?\n/).filter((line) => line.trim() !== '');
/** `some` 是按先后从 `all` 里挑出来的。 */
function assertSubsequence(some, all, label) {
  let at = 0;
  for (const one of some) {
    at = all.indexOf(one, at) + 1;
    assert.ok(at > 0, `${label}：多出来或乱了序的一行「${one}」`);
  }
}

test('例子收得下，默认取值一点不变（LF 和 CRLF）', async (t) => {
  for (const example of [TONE, BRIEF, LEAD, ALL]) {
    const proposal = checkProposal(example);
    assert.ok(Buffer.byteLength(proposal.compute) < LIMITS.computeBytes / 4, `${proposal.title} 的 compute 太大`);
    for (const text of [WEEKLY, WEEKLY.replaceAll('\n', '\r\n')]) {
      const compute = await view(t, proposal, text);
      assert.deepEqual(await compute(defaultInputs(proposal)), { text, writes: [] }, proposal.title);
    }
  }
});

test('语气：换过去只换写好的那几句；在改过的文字上停在默认值什么都不写', async (t) => {
  const proposal = checkProposal(TONE);
  const casual = (await (await view(t, proposal, WEEKLY))({ tone: 'casual' })).text;
  let expected = WEEKLY;
  for (const set of TONES) expected = expected.replace(set.official, set.casual);
  assert.equal(casual, expected);
  // 采纳之后页面重开：停在打开时的值不把字写回旧的，再选同一档也不动。
  const back = await view(t, proposal, casual);
  assert.deepEqual((await back({ tone: 'official' })).writes, []);
  assert.deepEqual((await back({ tone: 'casual' })).writes, []);
});

test('详略：越往右越短，每一步只删不改，取值一样结果一样', async (t) => {
  const proposal = checkProposal(BRIEF);
  const compute = await view(t, proposal, WEEKLY);
  const all = linesOf(WEEKLY);
  let previous = all;
  const seen = [];
  for (let step = 0; step <= 100; step += 5) {
    const { text } = await compute({ brief: step / 100 });
    assert.equal((await compute({ brief: step / 100 })).text, text);
    const now = linesOf(text);
    assertSubsequence(now, previous, `brief=${step / 100}`);
    assert.ok(!/\n\n\n/.test(text), `brief=${step / 100}：留下了连着的空行`);
    previous = now;
    if (seen.at(-1) !== text) seen.push(text);
  }
  assert.equal(seen.length, 7, '六步删减加原样');
  assert.equal(seen.at(-1), `# 发布周报 · 第 12 周

## 本周结论

离线模式可以按原计划在下周四发布。

## 背景

上周压测时，同步接口在两千并发下超时率到了百分之三。
这周两处都改完了，复测超时率降到千分之二以下。

## 风险

支付渠道周四凌晨有例行升级，和发布窗口重叠半小时。
回滚脚本还没有在预发环境完整演练过。

## 下周计划

周一演练回滚，周二冻结代码，周四上午发布。
`);
  // 在删完的文字上再算：删过的当作删过了，不报错也不再动。
  const again = await view(t, proposal, seen.at(-1));
  for (const brief of [0, 0.5, 1]) assert.deepEqual((await again({ brief })).writes, []);
});

test('先说结论还是背景：只换两节的先后，一行不多一行不少', async (t) => {
  const proposal = checkProposal(LEAD);
  const { text } = await (await view(t, proposal, WEEKLY))({ lead: 'context' });
  assert.ok(text.indexOf('## 背景') < text.indexOf('## 本周结论'));
  assert.deepEqual([...linesOf(text)].sort(), [...linesOf(WEEKLY)].sort());
  assert.equal(text.split('\n').length, WEEKLY.split('\n').length);
  const back = await view(t, proposal, text);
  for (const lead of ['result', 'context']) assert.deepEqual((await back({ lead })).writes, [], lead);
});

test('建议先行：补全那一句、整节提到最前，附录不动；采纳后重开不再改，人改过那句也只换顺序', async (t) => {
  const proposal = checkProposal(ADVICE);
  const { text } = await (await view(t, proposal, PLAN))({ lead: 'advice' });
  const heads = (of) => [...of.matchAll(/^## (.+?)\r?$/gm)].map(([, head]) => head);
  assert.deepEqual(heads(text), ['建议', '背景', '可选的方案', '附录']);
  assert.match(text, /## 建议\n\n建议采用方案三：客户端把图片分片直传到对象存储。\n原接口保留三个月/);
  assert.equal(text.split('\n').length, PLAN.split('\n').length);
  assert.deepEqual((await (await view(t, proposal, text))({ lead: 'advice' })).writes, []);
  const edited = PLAN.replace('建议采用方案三。', '建议走第三条路。');
  const kept = (await (await view(t, proposal, edited))({ lead: 'advice' })).text;
  assert.deepEqual(heads(kept), ['建议', '背景', '可选的方案', '附录']);
  assert.match(kept, /建议走第三条路。/);
});

test('三个一起：任意组合都算得出、结果稳定，在自己的结果上接着调也不出错', async (t) => {
  const proposal = checkProposal(ALL);
  const compute = await view(t, proposal, WEEKLY);
  const allowed = new Set([...linesOf(WEEKLY), ...TONES.map((set) => set.casual)]);
  const results = new Map();
  for (const tone of ['official', 'casual']) {
    for (const brief of [0, 0.34, 0.67, 1]) {
      for (const lead of ['result', 'context']) {
        const inputs = { tone, brief, lead };
        const { text } = await compute(inputs);
        assert.equal((await compute(inputs)).text, text);
        for (const line of linesOf(text)) assert.ok(allowed.has(line), `凭空出现的一行：${line}`);
        results.set(JSON.stringify(inputs), text);
      }
    }
  }
  assert.equal(new Set(results.values()).size, 16);
  for (const [key, text] of [...results].filter((_, n) => n % 3 === 0)) {
    const again = await view(t, proposal, text);
    assert.deepEqual((await again(JSON.parse(key))).writes, [], key);
    for (const inputs of [{ tone: 'official', brief: 0, lead: 'result' }, { tone: 'casual', brief: 1, lead: 'context' }]) await again(inputs);
  }
  // 人把其中一句改了：删和换都跳过它，别的照做。
  const edited = WEEKLY.replace('发布后值班两天，每天下午同步一次指标。', '发布后我来值班。');
  const { text } = await (await view(t, proposal, edited))({ tone: 'casual', brief: 1, lead: 'result' });
  assert.ok(text.includes('发布后我来值班。') && text.includes('离线模式下周四照常发。'));
});

// 三个单独的和合在一起的都走一遍。
for (const [example, inputs] of [
  [TONE, { tone: 'casual' }],
  [BRIEF, { brief: 0.5 }],
  [LEAD, { lead: 'context' }],
  [ALL, { tone: 'casual', brief: 1, lead: 'context' }],
]) test(`「${example.title}」从交方案到采纳：锚在原文上，经真的缓冲层写进文件，版本记着标题和取值，助手下一次听得到`, async (t) => {
  const env = await baselineEnv(t);
  const path = join(env.workspace, FILE);
  await writeFile(path, WEEKLY);
  const { id } = await env.buffer.open({ session: 's1', path: FILE });
  const tools = createTextTools({ host: env.mock.host, buffer: env.buffer, comments: env.comments });

  // 在一处原文上新开批注。
  const made = await env.call('propose', { file: FILE, at: '回滚脚本还没有在预发环境完整演练过。', say: '整篇可以这样调', ...example });
  const [thread] = (await env.comments.list(id)).threads;
  assert.deepEqual([thread.id, thread.status, thread.label], [made.thread, 'open', '「回滚脚本还没有在预发环境完整演练过。」']);
  const found = locate(WEEKLY, thread.location.text);
  assert.equal(WEEKLY.slice(found.start, found.end), '回滚脚本还没有在预发环境完整演练过。');
  const told = markdownFormat.tell(thread.location, new Map([[TEXT_PATH, { text: WEEKLY }]]));
  assert.deepEqual([told.note, told.words.slice(0, 4), told.sure], ['第 21 行', '回滚脚本', undefined]);

  // 视图：读面板、算、提交。
  const { proposals } = (await env.svc('GET', `/files/${id}/proposals`)).body;
  const snapshot = await env.buffer.snapshot(id);
  const effect = await (await view(t, proposals[0], WEEKLY))(inputs);
  assert.equal(await readFile(path, 'utf8'), WEEKLY, '看效果不写文件');
  const committed = await env.svc('POST', `/files/${id}/commit`, { session: 's1', basis: { kind: 'artifact', version: snapshot.version }, operation: 'view-1', proposal: made.proposal, inputs, writes: effect.writes });
  assert.equal(committed.status, 200, JSON.stringify(committed.body));
  await env.buffer.flush(id);
  assert.notEqual(effect.text, WEEKLY, '这组取值要真的改了字');
  assert.equal(await readFile(path, 'utf8'), effect.text);

  const { versions } = await env.call('versions', { file: FILE });
  assert.deepEqual([versions[0].actor, versions[0].proposal, versions[0].inputs], ['person', { id: made.proposal, title: example.title }, inputs]);
  assert.equal((await env.svc('GET', `/files/${id}/proposals`)).body.proposals[0].adopted.length, 1);
  const read = await tools.read({ file: FILE }, 's1');
  assert.ok(read.adoptNotice.message.includes(`人采纳了你的方案「${example.title}」`), read.adoptNotice.message);
  assert.deepEqual(read.adoptNotice.adopted.map((one) => one.inputs), [inputs]);
});

test('at 指不到时说清是哪一种，什么都不记；面板写错时指向文档的说明', async (t) => {
  const env = await baselineEnv(t);
  await writeFile(join(env.workspace, FILE), WEEKLY);
  const { id } = await env.buffer.open({ session: 's1', path: FILE });
  const refused = async (more, code, words) => {
    const error = await failure(() => env.call('propose', { file: FILE, ...ALL, ...more }));
    assert.deepEqual([error.code, words.test(error.message)], [code, true], `${JSON.stringify(more)} → ${error.code} ${error.message}`);
  };
  await refused({ at: '两' }, 'invalid', /at 里的「两」在文里出现 \d+ 次（第 6、10、12/);
  await refused({ at: '回滚脚本还没有演练过。' }, 'not_found', /at 里的原文找不到.*最像的是第 21 行「回滚脚本/);
  await refused({ at: ['附录', '没有这句话呀'] }, 'not_found', /没有这句话呀/);
  await refused({ at: [] }, 'invalid', /^at 应为一处或 1～50 处：照抄地址，或写原文片段$/);
  await refused({ at: '附录', controls: [] }, 'invalid', /^controls.*写法见技能 markdown 的 references\/tweak-panel\.md$/);
  await refused({ at: '附录', controls: [{ id: 'gap', label: '长短', kind: 'range', value: 1 }] }, 'invalid', new RegExp(`${CONTROL_KINDS.join('、')}.*写法见技能 markdown 的 references/tweak-panel\\.md$`));
  assert.deepEqual([(await env.comments.list(id)).threads, (await env.svc('GET', `/files/${id}/proposals`)).body], [[], { rev: 0, proposals: [] }]);
  // 几处：批注锚在第一处，标签写明一共几处。
  await env.call('propose', { file: FILE, at: ['## 风险', '## 附录'], ...ALL });
  assert.equal((await env.comments.list(id)).threads[0].label, '「## 风险」 等 2 处');
});
