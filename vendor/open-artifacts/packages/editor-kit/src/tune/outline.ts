// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 面板停上去时在内容上描哪几处：各种格式共用的说法。差在哪、怎么画由格式自己答（`ProposalFormat.outline`）。 */
import type { ProposalArtifact, ProposalChanges } from '@openartifactsai/runtime';

/** 超过这么多处就不描了：满屏都是圈，等于没说。面板上写一句有几处。 */
export const MOST_OUTLINED = 30;
/** 手指点了一个选项，差别亮这么久（毫秒）；点名字亮得短一些。 */
export const FLASH_MS = 1500;
export const NAME_FLASH_MS = 1200;

/** 几份效果都是对 `over` 的改动。 */
export interface Outlined {
  /** `differs`：从 `from` 换到 `to`，新加的、改了的、去掉的各在哪。`governed`：`from` 里有哪几样会跟着变，`to` 是一个控件换成别的取值各成了什么。 */
  what: 'differs' | 'governed';
  from: ProposalChanges;
  to: readonly ProposalChanges[];
  over: ProposalArtifact;
  /** 亮这么久就收，末尾渐隐。没有：一直描到叫它收。 */
  ms?: number;
}
export type OutlineKind = 'added' | 'changed' | 'removed' | 'governed';
