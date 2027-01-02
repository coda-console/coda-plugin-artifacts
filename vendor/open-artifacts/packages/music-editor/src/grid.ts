// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 拍和小节：现在的一刻在哪一格、第几小节第几拍、几分几秒。没有像素，也不知道有几条轨。
 * 怎么算在宿主交来的 `code.grid`（lib/music/grid.mjs），助手听到的「第几小节」是同一份；这里只有各项的意思和尺子上的字。
 */
import type { MusicSpan as Span } from '@openartifactsai/runtime';

/** 多大的一格：一小节，或者几拍；单条录音是几秒。 */
export type Step = 'bar' | number;

export interface Grid {
  /** 有拍子（工程）还是只有秒（单条录音）。 */
  readonly beaten: boolean;
  /** 一拍平均在轴上多长；单条录音是一秒。 */
  readonly beat: number;
  /** 盖着这一刻的那一格，现在的时间。 */
  cell(at: number, step: Step): Span;
  /** 离这一刻最近的一条格线。 */
  near(at: number, step: Step): number;
  /** 第几小节，从 1 起。 */
  bar(at: number): number;
  /** 这一刻在小节里的第几拍，从 1 起。 */
  beatIn(at: number): number;
  /** 从头放到这一刻要几秒，和反过来。 */
  seconds(at: number): number;
  at(seconds: number): number;
  /** 放到这一刻是几分几秒，到十分之一秒。 */
  clock(at: number): string;
  /** 一段怎么说：第几小节到第几小节，或几秒到几秒。 */
  span(now: Span): string;
  /** 一拍多少（四分音符），现在第几小节开头。 */
  readonly bars: number;
}

/** 尺子上的：整秒，正好几分就只写几分。 */
export function markWords(seconds: number): string {
  const [minutes, rest] = [Math.floor(seconds / 60), seconds % 60];
  return minutes === 0 ? `${rest} 秒` : rest === 0 ? `${minutes} 分` : `${minutes} 分 ${rest} 秒`;
}
