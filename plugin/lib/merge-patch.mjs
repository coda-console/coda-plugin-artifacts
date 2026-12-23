// RFC 7396（JSON Merge Patch）：缓冲层套写入、给方案套改动（proposal/apply.mjs）用同一份。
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
