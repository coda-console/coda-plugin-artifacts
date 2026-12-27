// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 面板停上去时板子上描哪几样：新加的、改了的、去掉的，或者一个控件管着的。画在 `CollabBoardLayer.tsx`。 */
import { create } from 'zustand';
import type { ProposalChanges } from '@openartifactsai/runtime';
import { FLASH_MS, MOST_OUTLINED, type Outlined, type OutlineKind } from '@openartifactsai/editor-kit/tune/outline';
import { canonicalValuesEqual, type BoardElement, type DocumentValue, type ElementMeasure } from '@openartifactsai/whiteboard-core';

export interface Outline {
  kind: OutlineKind;
  element: BoardElement;
  /** 去掉的：板上已经没有它了，这是它原来多大。 */
  measure?: ElementMeasure;
}

/** `flash`：亮一下就收的第几次（末尾渐隐，连着点时从头来）；0：一直描着的那种。 */
export const useTuneOutlines = create<{ outlines: readonly Outline[]; flash: number }>()(() => ({ outlines: [], flash: 0 }));
let flashes = 0;

const PREFIX = 'elements/';
type Doc = DocumentValue | null | undefined;

/** 描哪几样。线不描：斜着的箭头框出来是一大块，反而看不清。只换了叠放先后的，元素自己没变，不算。 */
export function outlinesOf({ what, from, to, over }: Outlined, measure: (element: BoardElement) => ElementMeasure | undefined): Outline[] {
  const at = (changes: ProposalChanges, path: string): Doc => (path in changes ? changes[path] : over.docs[path]) as Doc;
  const found = new Map<string, Outline>();
  for (const next of to) {
    for (const path of new Set([...Object.keys(from), ...Object.keys(next)])) {
      if (!path.startsWith(PREFIX) || found.has(path)) continue;
      const [was, now] = [at(from, path) ?? null, at(next, path) ?? null];
      const doc = what === 'governed' ? was ?? now : now ?? was;
      if (!doc || (doc as { type?: unknown }).type === 'arrow' || canonicalValuesEqual(was, now)) continue;
      const element = { ...(doc as object), id: path.slice(PREFIX.length) } as unknown as BoardElement;
      if (what === 'governed') found.set(path, { kind: 'governed', element });
      else if (!now) found.set(path, { kind: 'removed', element, measure: measure(element) });
      else found.set(path, { kind: was ? 'changed' : 'added', element });
    }
  }
  return [...found.values()];
}

/** 描出来（`null`：收起），回答有几处；太多了一处也不描。 */
export function drawOutlines(what: Outlined | null, measure: (element: BoardElement) => ElementMeasure | undefined): number {
  const all = what ? outlinesOf(what, measure) : [];
  const outlines = all.length > MOST_OUTLINED ? [] : all;
  if (outlines.length > 0 || useTuneOutlines.getState().outlines.length > 0) useTuneOutlines.setState({ outlines, flash: what?.ms ? (flashes += 1) : 0 });
  return all.length;
}

/** 这几样亮一下就收：面板上点了「看看」。 */
export function flashOutlines(elements: readonly BoardElement[]): void {
  const mine = (flashes += 1);
  useTuneOutlines.setState({ outlines: elements.map((element) => ({ kind: 'changed', element })), flash: mine });
  setTimeout(() => {
    if (useTuneOutlines.getState().flash === mine) useTuneOutlines.setState({ outlines: [], flash: 0 });
  }, FLASH_MS);
}
