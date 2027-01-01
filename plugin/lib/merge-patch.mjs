// RFC 7396（JSON Merge Patch）：缓冲层套写入、放图前收拾、给方案套改动（proposal/apply.mjs）用同一份。
// 单独成文件，不引任何别的东西：视图和 Worker 那一侧也要能载入（buffer.mjs 引了 node:）。

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** RFC 7396：对象合并，数组和标量替换，null 删除键。 */
export function mergePatch(target, patch) {
  if (!isObject(patch)) return patch;
  const result = isObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = mergePatch(result[key], value);
  }
  return result;
}

/** 一条写入套在 `before` 上，写完这一份是什么样（delete 为 null）。缓冲层和放图前收拾（image/serve.mjs）用同一份。 */
export const applied = ({ op, data, patch }, before) => (op === 'set' ? structuredClone(data) : op === 'update' ? mergePatch(before, structuredClone(patch)) : null);
