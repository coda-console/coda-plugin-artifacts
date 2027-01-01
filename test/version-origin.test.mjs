// 版本列表上起点自成一行（history.mjs 的 groupVersions）：插件头一次看见这份文件的那一版，不并进后面谁的改动里。
// 各种格式共用。音乐上最容易碰到：刚打开就在外面重新导出一份。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { band, SONG } from './support/music-env.mjs';
import { env } from './support/three-d-env.mjs';

test('刚打开就在外面换一份：起点自成一行，读得出旧的、和现在比得了；紧接着外面再改一次，和头一次并成一行', async (t) => {
  const e = await env(t, { [SONG]: band(40) }, { format: musicFormat });
  await e.open(SONG);
  await e.replace(SONG, band(24));
  const listed = async () => (await e.call('versions', { file: SONG })).versions;
  assert.deepEqual((await listed()).map(({ version }) => version), [2, 1]);
  assert.equal((await e.call('versions', { file: SONG, version: 1 })).music.length, 40);
  const { edits: _, ...apart } = await e.call('compare', { file: SONG, from: 1, to: 2 });
  assert.equal(apart.replaced, true, JSON.stringify(apart).slice(0, 300));
  await e.replace(SONG, band(16));
  assert.deepEqual((await listed()).map(({ version }) => version), [3, 1], '外面挨着的两次照旧一行');
  assert.equal((await e.call('versions', { file: SONG, version: 1 })).music.length, 40);
});
