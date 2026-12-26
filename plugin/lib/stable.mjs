// 对象的键排好序：同样的内容，键的先后不同，写成 JSON 也一样。取指纹用。
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
export const stable = (value) => {
  if (Array.isArray(value)) return value.map(stable);
  return isObject(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])])) : value;
};
