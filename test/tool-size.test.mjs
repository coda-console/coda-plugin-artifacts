import assert from 'node:assert/strict';
import test from 'node:test';
import manifest from '../plugin/package.json' with { type: 'json' };

// 按 Coda 本机记录的完整工具计算，包含宿主添加的 target、_meta 和 annotations。
// 只算清单里的 input 和 description 会漏掉大半体积。
test('11 个会话工具的完整序列化体积不回涨', (t) => {
  const tools = [];
  for (const protocol of manifest.contributes.protocols) {
    const kind = protocol.name.split('/')[1].split('@')[0];
    const plural = `coda-0artifacts-1${kind}-21`;
    const target = {
      type: 'string',
      description: `Record \`coda://${plural}/<UUID>\` or title (\`coda resources list ${plural}\`); omit for this machine's sole record (never another machine's). See \`# Records for plugin tools\` for \`tail\` rules.`,
    };
    for (const [name, tool] of Object.entries({ ...protocol.operations, ...protocol.streams })) {
      const stream = protocol.streams?.[name];
      const safe = !!stream || !!tool.safe;
      tools.push({
        name: `${manifest.id}_${kind}_${name}`,
        description: tool.description,
        _meta: { 'coda/plugin': manifest.id, ...(stream ? { 'coda/stream': 'read' } : {}) },
        annotations: { readOnlyHint: safe, idempotentHint: safe },
        inputSchema: { ...tool.input, properties: { ...tool.input.properties, target } },
      });
    }
  }
  assert.equal(tools.length, 11);
  const bytes = tools.reduce((sum, tool) => sum + Buffer.byteLength(JSON.stringify(tool)), 0);
  t.diagnostic(`会话工具合计 ${bytes} B`);
  // 当前契约即使 11 条描述全空仍占 7168 B。
  assert.ok(bytes <= 7721, `会话工具合计 ${bytes} B`);
});
