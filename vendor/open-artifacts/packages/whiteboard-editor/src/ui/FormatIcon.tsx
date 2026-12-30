// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
import { FileText } from 'lucide-react';

/** 一种格式的图标，和首页同一套（24×24 一条描边的 path）；认不得的画普通的文件。 */
export function FormatIcon({ d, size }: { d: string | undefined; size: number }) {
  if (d === undefined) return <FileText size={size} aria-hidden="true" />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
