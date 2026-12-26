// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注指着哪几个参数。编辑器里是一个字符串（宿主的 param-comments.mjs 读写同一个样子），空串是整份参数文件。 */
export interface ParamAnchor {
  keys: readonly string[];
  /** 从画面里的哪样东西点过来的：画面自己起的名字。 */
  from?: string;
}

export const anchorOf = ({ keys, from }: ParamAnchor): string => (keys.length === 0 ? '' : JSON.stringify({ keys, ...(from ? { from } : {}) }));

export function readAnchor(anchor: string): ParamAnchor {
  try {
    const { keys, from } = JSON.parse(anchor) as ParamAnchor;
    if (Array.isArray(keys)) return { keys, ...(from ? { from } : {}) };
  } catch {
    // 空串，或认不出的：整份。
  }
  return { keys: [] };
}

export const keysOf = (anchor: string): readonly string[] => readAnchor(anchor).keys;

/** 链接里 `#` 之后那段指的是哪个参数：就是参数名，编了码的也认。 */
export function nameOfPlace(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/** 指着同样的几个参数：写了一半的话接着写。从哪点过来的不算。 */
export const sameKeys = (a: string, b: string): boolean => [...keysOf(a)].sort().join('\n') === [...keysOf(b)].sort().join('\n');

/** 写在卡片和列表上的：前三个名字。 */
export function labelOf(anchor: string): string {
  const keys = keysOf(anchor);
  if (keys.length === 0) return '整份参数';
  const names = keys.slice(0, 3).join('、');
  return `${names.length > 60 ? `${names.slice(0, 59)}…` : names}${keys.length > 3 ? ` 等 ${keys.length} 个` : ''}`;
}
