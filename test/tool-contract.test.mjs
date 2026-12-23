import assert from 'node:assert/strict';
import test from 'node:test';
import manifest from '../plugin/package.json' with { type: 'json' };

// 字节预算由项目检查的 coda plugin check 按真实宿主补全后的定义计算。
test('两个协议向会话开放的 12 个工具都有中文用法，并说明写入和恢复的并发条件', () => {
  const tools = {};
  const required = {
    read: ['file'], write: ['file', 'writes'], image: ['file', 'id'],
    threads: ['file'], thread: ['file', 'thread'], reply: ['file', 'thread', 'text'], resolve: ['file', 'thread'],
    versions: [], version: ['file', 'version'], compare: ['file', 'from', 'to'], restore: ['file', 'version', 'current'],
    propose: ['file', 'title', 'controls'],
  };
  for (const protocol of manifest.contributes.protocols) {
    const { use } = protocol.permissions;
    assert.equal(use.sessions, true);
    for (const group of ['operations', 'streams']) {
      for (const name of use[group] ?? []) {
        const tool = protocol[group][name];
        assert.match(tool.description, /[\p{Script=Han}]/u);
        assert.ok(!Object.hasOwn(tools, name), name);
        assert.deepEqual(tool.input.required ?? [], required[name], name);
        assert.equal(group === 'streams', name === 'image', name);
        if (group === 'operations') assert.equal(!!tool.safe, !['write', 'reply', 'resolve', 'restore', 'propose'].includes(name), name);
        tools[name] = tool;
      }
    }
  }
  assert.deepEqual(Object.keys(tools).sort(), Object.keys(required).sort());
  assert.match(tools.read.description, /hash.*ifMatch/);
  assert.match(tools.write.description, /set.*data.*update.*patch.*delete.*ifMatch.*conflicts/);
  assert.match(tools.restore.description, /current.*versions/);
  assert.deepEqual(tools.write.input.properties.writes.items.properties.op.enum, ['set', 'update', 'delete']);
});
