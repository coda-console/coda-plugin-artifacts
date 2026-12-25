// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 名字那一层的版本列表里，整份文字的一版（文档、网页）「改了什么」说成一句话。只看模块给的摘要，不读那一版的正文。 */
import type { HistoryVersion } from '@openartifactsai/runtime';

/** 模块对整份文字一版的摘要（`plugin/lib/formats/text-file.mjs` 的 `summarize`）。`lines`、`headings` 是这一版净增删的行数、落在哪几节；没记下的没有。 */
export interface TextSummary {
  changed: boolean;
  lines?: { added: number; removed: number };
  headings?: string[];
  /** `headings` 只列了前几个，还有几个。 */
  moreHeadings?: number;
}

/** 标题在这句话里最多几个字：iPhone 上一行放得下。 */
const TITLE = 12;
function titled(heading: string): string {
  const chars = [...heading.replace(/[*_`~]/g, '').trim()];
  return `「${chars.length > TITLE ? `${chars.slice(0, TITLE).join('')}…` : chars.join('')}」`;
}

/** 说不出来是空的；恢复出来的版本也是空的，由列表写「回到……那一版」。 */
export function describeVersion({ restoredFrom, files }: Pick<HistoryVersion, 'restoredFrom' | 'files'>, summary: TextSummary | undefined): string {
  if (restoredFrom !== undefined) return '';
  if (files[0]?.op === 'added') return '新建';
  if (files[0]?.op === 'deleted') return '删掉了文件';
  if (summary?.changed === false) return '改了又改回来';
  if (!summary?.lines) return '';
  const { lines: { added, removed }, headings = [], moreHeadings = 0 } = summary;
  if (added === 0 && removed === 0) return '只动了顺序或换行';
  const rows = `${removed === 0 ? '加了' : added === 0 ? '删了' : '改了'} ${Math.max(added, removed)} 行`;
  const [first, second] = headings;
  if (first === undefined) return rows;
  const count = headings.length + moreHeadings;
  if (second === undefined) return `${titled(first)}${rows}`;
  return count === 2 ? `改了${titled(first)}${titled(second)}` : `改了${titled(first)}等 ${count} 节`;
}
