// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 用鼠标在空白处拖着平移的头两次，说一句框选怎么来。记在这台机器的浏览器里，不进白板。 */

import { hint } from './hint.ts';

const KEY = 'open-artifacts-whiteboard-pan-hints';
export const PAN_HINT = '按住 ⇧ 拖可以框选';
const TIMES = 2;

let shown: number | undefined;

function read(): number {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}

export function hintBoxSelect(): void {
  shown = Math.max(shown ?? 0, read());
  if (shown >= TIMES) return;
  shown += 1;
  try {
    localStorage.setItem(KEY, String(shown));
  } catch {
    /* 存不下就只记在这一页 */
  }
  hint(PAN_HINT);
}

/** 用过一次框选就不用再说了。 */
export function knowsBoxSelect(): void {
  if (Math.max(shown ?? 0, read()) >= TIMES) return;
  shown = TIMES;
  try {
    localStorage.setItem(KEY, String(TIMES));
  } catch {
    /* 同上 */
  }
}
