// 通用的文字帮助函数：截断、折成一行。
/** 截到 `max` 个 UTF-16 单元以内（host.tell 按字数算），不拆开代理对。 */
export function cut(value, max) {
  if (value.length <= max) return value;
  const head = value.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
}
/** 折成一行、截到 `max` 字以内（截了的以「…」结尾）。 */
export const oneLine = (value, max) => {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${cut(flat, max - 1)}…` : flat;
};
/** 别处报来的名字、错误文字（画面自己起的）：控制字符、改书写方向的字符当空白，再折成一行。 */
export const plain = (value, max) => oneLine(String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' '), max);
