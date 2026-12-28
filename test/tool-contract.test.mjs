import assert from 'node:assert/strict';
import test from 'node:test';
import manifest from '../plugin/package.json' with { type: 'json' };

// 字节预算由项目检查的 coda plugin check 按真实宿主补全后的定义计算。
test('两个协议向会话开放的 14 个工具都有中文用法，并说明写入和恢复的并发条件', () => {
  const tools = {};
  const required = {
    artifact_read: ['file'], artifact_write: ['file', 'writes'], artifact_look: ['file'],
    artifact_threads: ['file'], artifact_reply: ['file', 'thread', 'text'], artifact_resolve: ['file', 'thread'],
    artifact_versions: [], artifact_compare: ['file', 'from', 'to'], artifact_restore: ['file', 'version', 'current'],
    artifact_propose: ['file'], artifact_focus: [], artifact_point: ['file', 'at'],
    text_read: ['file'], text_write: ['file'],
  };
  // point 改的是人眼前的画面，不是只读；重发还是那几处，标 idempotent。focus 只问。
  const writers = ['artifact_point', 'artifact_write', 'artifact_reply', 'artifact_resolve', 'artifact_restore', 'artifact_propose', 'text_write'];
  for (const protocol of manifest.contributes.protocols) {
    const { use } = protocol.permissions;
    const short = protocol.name.slice(protocol.name.indexOf('/') + 1, protocol.name.indexOf('@'));
    assert.equal(use.sessions, true);
    for (const group of ['operations', 'streams']) {
      for (const name of use[group] ?? []) {
        const tool = protocol[group][name];
        const key = `${short}_${name}`;
        assert.match(tool.description, /[\p{Script=Han}]/u);
        assert.deepEqual(tool.input.required ?? [], required[key], key);
        assert.equal(group === 'streams', key === 'artifact_look', key);
        if (group === 'operations') assert.equal(!!tool.safe, !writers.includes(key), key);
        assert.equal(tool.idempotent, key === 'artifact_point' ? true : undefined, key);
        tools[key] = tool;
      }
    }
  }
  assert.deepEqual(Object.keys(tools).sort(), Object.keys(required).sort());
  assert.match(tools.artifact_read.description, /hash.*ifMatch/);
  assert.match(tools.artifact_write.description, /set.*data.*update.*patch.*ifMatch.*conflicts/);
  // 说明里只讲现在做得到的：图片还没登记，它才用得上的几个入参还没有。
  assert.deepEqual(Object.keys(tools.artifact_look.input.properties), ['file', 'only']);
  assert.deepEqual(Object.keys(tools.artifact_read.input.properties), ['file', 'ids']);
  assert.deepEqual(Object.keys(tools.artifact_write.input.properties.writes.items.properties), ['op', 'path', 'data', 'patch', 'ifMatch']);
  assert.match(tools.artifact_threads.description, /thread.*全文/);
  assert.match(tools.artifact_versions.description, /version.*file.*full/);
  assert.match(tools.artifact_restore.description, /current.*versions/);
  assert.deepEqual(tools.artifact_write.input.properties.writes.items.properties.op.enum, ['set', 'update', 'delete']);
  // 会让助手用错的几句：行号不是原文、两种写法都先把整份读过、原文恰好一次、整份重写要带 hash、stale 之后读全。
  assert.match(tools.text_read.description, /行号和制表符不是原文/);
  assert.match(tools.text_write.description, /先把整份读过一遍.*old.*恰好出现一次.*content.*hash.*stale.*读全/);
});

test('清单里每个数组参数都写了 items：少了它有的模型拒收整组工具，会话第一句就失败', () => {
  const bare = [];
  const walk = (value, path) => {
    if (value === null || typeof value !== 'object') return;
    if (value.type === 'array' && !value.items) bare.push(path);
    for (const [key, one] of Object.entries(value)) walk(one, `${path}/${key}`);
  };
  walk(manifest, '');
  assert.deepEqual(bare, []);
});

// 平台把流的入参拼进网址的查询串，再照同一份 schema 核对一遍：数组到那时已经是 "1,2,3,4" 这样的字符串。
test('流的入参都收得下字符串：只写 array、integer 的，会话一调就被平台拒掉', () => {
  for (const protocol of manifest.contributes.protocols) {
    for (const [name, stream] of Object.entries(protocol.streams ?? {})) {
      for (const [key, { type }] of Object.entries(stream.input.properties)) assert.ok([type].flat().includes('string'), `${protocol.name} 的流 ${name}：${key}`);
    }
  }
});
