// lib/proposal/ 共用的几个小函数。这个目录里的代码浏览器和 Node 都要能载入：不引 node: 模块，不用 Buffer、process。

/** 普通对象（含别的 realm 里建的、没有原型的）；数组、Map、Date、类的实例都不算。 */
export function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Object.prototype.toString.call(value) !== '[object Object]') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/** 两个 JSON 值一样：对象不看键的先后。 */
export function equal(a, b) {
  if (Object.is(a, b) || a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && equal(a[key], b[key]));
}

/** UTF-8 字节数。 */
export const utf8Bytes = (text) => new TextEncoder().encode(text).length;

/** Map 或普通对象 → [键, 值] 的数组。 */
export const entriesOf = (source) => (source instanceof Map ? [...source] : Object.entries(source ?? {}));
