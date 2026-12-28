// 结果基线测试（test/baseline-*.test.mjs）共用的环境和造历史的步骤。
import { readFile, rename, writeFile } from 'node:fs/promises';
import { FILE, loadLib, startEnv } from './env.mjs';
import { setup, workspaceOf } from './mock-coda.mjs';

const lib = await loadLib();

/** 一份示例白板的工作目录和状态目录，会话 s1、s2、s3 都在这个工作目录里。`tell`：假 coda 的 tell；`sessions`：会话列表的回答；`options` 和别的几样同 startEnv。 */
export async function baselineEnv(t, { tell, open = true, options, ...more } = {}) {
  const { workspace, state, file } = await setup();
  const threads = { s1: workspaceOf(workspace), s2: workspaceOf(workspace), s3: workspaceOf(workspace) };
  const env = await startEnv({ lib, workspace, state, threads, tell, open, options, ...more });
  t.after(() => env.buffer.close().catch(() => {}));
  return { ...env, file, exact: { [workspace]: '<WORKSPACE>', ...(env.id ? { [env.id]: '<FILE_ID>' } : {}) } };
}

/** 调用失败的话把错误的 code、message（和 effects）收下来，不失败写明。 */
export const failure = (run) => Promise.resolve().then(run).then(
  () => '（没有报错）',
  (error) => ({ code: error.code, message: error.message, ...(error.effects ? { effects: error.effects } : {}) }),
);

/** 外部直接换文件（先写临时文件再改名），再用 checkDisk 读强制核对一次，不等监听。`change(value)` 改解析后的 JSON。 */
export async function editFile(env, change) {
  const value = JSON.parse(await readFile(env.file, 'utf8'));
  change(value);
  await writeFile(`${env.file}.external`, JSON.stringify(value, null, 2));
  await rename(`${env.file}.external`, env.file);
  await env.buffer.snapshot(env.id, { checkDisk: true });
}

export const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/**
 * 造一段有各种身份的历史（人两条合成一条、别的会话的人、agent 两批、外部改动、恢复之前的删除和标题改动）：
 * 版本 1 载入，2～3 人 s1，4 人 s2，5 agent 改文字，6 agent 加图片和便签，7 人删便签，8 人改标题，9 外部改文件。
 * 回答每一步之后的当前版本号。
 */
export async function seedHistory(env) {
  const { buffer, id, call } = env;
  const person = (session, writes) => buffer.write(id, writes, { actor: 'person', session });
  const update = (path, patch) => ({ op: 'update', path, patch });
  await person('s1', [update('elements/e3', { text: '人改的文件' })]);
  await person('s1', [update('elements/e4', { text: '人改的缓冲层' })]);
  await person('s2', [update('elements/e8', { text: `别的会话改的：${'很长的一段文字，'.repeat(60)}` })]);
  const e5 = (await call('read', { file: FILE })).elements.find((element) => element.id === 'e5');
  await call('write', { file: FILE, writes: [{ ...update('elements/e5', { text: 'agent 改的编辑器' }), ifMatch: e5.hash }] });
  await call('write', { file: FILE, writes: [
    { op: 'set', path: 'elements/n1', data: { type: 'image', x: 900, y: 0, w: 180, h: 120, src: PNG }, ifMatch: null },
    { op: 'set', path: 'elements/n2', data: { type: 'note', x: 900, y: 200, w: 180, h: 120, text: '临时便签' }, ifMatch: null },
  ] });
  await person('s1', [{ op: 'delete', path: 'elements/n2' }]);
  await person('s1', [update('board/meta', { title: '改过的标题' })]);
  await buffer.flush(id);
  await editFile(env, (value) => {
    value.items.find((item) => item.id === 'e2').text = '数据流（外部改）';
    value.items.find((item) => item.id === 'n1').w = 240;
  });
  return (await buffer.snapshot(id)).version;
}
