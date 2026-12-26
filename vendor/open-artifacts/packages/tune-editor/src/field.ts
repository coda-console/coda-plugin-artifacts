// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 就地改一个值：框里的字读成什么。 */
import type { ParamValue } from '@openartifactsai/runtime';

/** 全角的数字、句点照样认；逗号当小数点（有的键盘只给逗号）。 */
const plain = (raw: string): string => raw.normalize('NFKC').replace(/[。，,]/g, '.').replace(/[−–—]/g, '-').trim();

export type Read = { value: ParamValue } | { same: true } | { problem: string };

/** `shown`：打开框时里面的字，没动过就不写（别人刚改的不会被旧值盖回去）。 */
export function readField(raw: string, was: ParamValue, shown: string): Read {
  if (raw === shown) return { same: true };
  if (typeof was !== 'number') return { value: raw };
  const text = plain(raw);
  if (text === '') return { same: true };
  const value = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) ? Number(text) : Number.NaN;
  if (!Number.isFinite(value)) return { problem: '这里要填一个数' };
  return value === was ? { same: true } : { value };
}
