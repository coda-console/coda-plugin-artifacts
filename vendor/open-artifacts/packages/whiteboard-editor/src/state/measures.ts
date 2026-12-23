// 已修改（Coda Artifacts）：看方案的效果时量到的尺寸单独存：画的读「画出来的」，算改动的只读真的白板的。见 vendor/open-artifacts/CHANGES.md。
/**
 * Sizes the page measured in the DOM (a note's rendered height, a text's
 * width, a section title's room, an arrow label's words). Geometry falls
 * back to estimates for anything not measured yet.
 *
 * Element views report as they lay out; reports are batched into one store
 * update per microtask, and the map is replaced (never mutated) so the
 * geometry caches keyed by it stay correct.
 *
 * Measures go with the board they are used with: `real` with the board
 * store's elements, `measures` with the elements as drawn. They are the same
 * map unless a preview covers the board (`state/shown-board.ts`): what is
 * measured of a preview is kept apart, so no edit is worked out from it.
 */

import { create } from 'zustand';
import type { ElementId, ElementMeasure, ElementMeasures } from '@openartifactsai/whiteboard-core';

/** What a preview's elements measure over the real ones; a field that is `undefined` has no measure, `null` no element. */
type Over = ReadonlyMap<ElementId, Partial<ElementMeasure> | null>;

interface MeasuresState {
  /** The board as drawn. */
  measures: ElementMeasures;
  /** The board itself. */
  real: ElementMeasures;
  over: Over;
}

const NONE: Over = new Map();

/** The measured sizes store. */
export const useMeasures = create<MeasuresState>()(() => {
  const measures: ElementMeasures = new Map();
  return { measures, real: measures, over: NONE };
});

/** The measured sizes of the board itself (outside React): what edits are worked out with. */
export function currentMeasures(): ElementMeasures {
  return useMeasures.getState().real;
}

/** The measured sizes of the board as drawn (outside React). */
export function shownMeasures(): ElementMeasures {
  return useMeasures.getState().measures;
}

/** Whose size a report is: the board's own, or that of the preview over it. */
export type Measured = 'real' | 'preview';

type Reports = Map<ElementId, Partial<ElementMeasure> | null>;
let pending: Record<Measured, Reports> = { real: new Map(), preview: new Map() };
let scheduled = false;
/** Whether an element is drawn otherwise than it is (wired by `state/shown-board.ts`). */
let previewed: (id: ElementId) => boolean = () => false;

/** Tells measures which elements a preview draws otherwise than they are. */
export function setPreviewed(test: (id: ElementId) => boolean): void {
  previewed = test;
}

function sameMeasure(a: ElementMeasure | undefined, b: ElementMeasure | null): boolean {
  if (a === undefined || b === null) return a === undefined && b === null;
  return a.w === b.w && a.h === b.h && a.sectionH === b.sectionH && a.titleMost === b.titleMost && JSON.stringify(a.label) === JSON.stringify(b.label);
}

function merged(base: Partial<ElementMeasure> | undefined, measure: Partial<ElementMeasure>): ElementMeasure {
  const result: ElementMeasure = { ...base };
  for (const [key, value] of Object.entries(measure) as Array<[keyof ElementMeasure, ElementMeasure[keyof ElementMeasure]]>) {
    if (value === undefined) delete result[key];
    else (result as Record<string, unknown>)[key] = value;
  }
  return result;
}

/** `previous` with `changes` merged in; the same map when they say nothing new. */
function withReports(previous: ElementMeasures, changes: Iterable<readonly [ElementId, Partial<ElementMeasure> | null]>): ElementMeasures {
  let next: Map<ElementId, ElementMeasure> | null = null;
  for (const [id, change] of changes) {
    const measure = change === null ? null : merged(previous.get(id), change);
    if (sameMeasure(previous.get(id), measure)) continue;
    next ??= new Map(previous);
    if (measure === null) next.delete(id);
    else next.set(id, measure);
  }
  return next ?? previous;
}

function flush(): void {
  scheduled = false;
  const state = useMeasures.getState();
  const { real: own, preview } = pending;
  pending = { real: new Map(), preview: new Map() };
  const real = withReports(state.real, own);
  let { over } = state;
  if (preview.size > 0) {
    const next = new Map(over);
    for (const [id, measure] of preview) next.set(id, measure && { ...next.get(id), ...measure });
    over = next;
  }
  if (real === state.real && over === state.over) return;
  const drawn = over.size > 0 ? withReports(real, over) : real;
  const measures = drawn !== real && sameMeasures(drawn, state.measures) ? state.measures : drawn;
  useMeasures.setState({ real, over, measures });
}

function sameMeasures(a: ElementMeasures, b: ElementMeasures): boolean {
  if (a.size !== b.size) return false;
  for (const [id, measure] of a) if (!sameMeasure(b.get(id), measure)) return false;
  return true;
}

/**
 * Reports what an element measured, merged over what it reported before;
 * `null` forgets the element (it left the board). `of`: whose size it is;
 * omitted, the preview's when that is what is drawn of the element.
 */
export function reportMeasure(id: ElementId, measure: Partial<ElementMeasure> | null, of: Measured = previewed(id) ? 'preview' : 'real'): void {
  const reports = pending[of];
  reports.set(id, measure && { ...reports.get(id), ...measure });
  if (!scheduled) {
    scheduled = true;
    queueMicrotask(flush);
  }
}

/**
 * Lets go of what was measured of a preview, for the elements it no longer covers. `takes` names those that now are as
 * they were drawn (an adopted proposal): the page has no reason to measure them again, so the board takes the sizes over.
 */
export function settlePreview(covers: (id: ElementId) => boolean, takes: (id: ElementId) => boolean): void {
  if (pending.preview.size > 0) flush();
  const { over, real: before } = useMeasures.getState();
  if (over.size === 0) return;
  const gone = [...over].filter(([id]) => !covers(id));
  if (gone.length === 0) return;
  const real = withReports(before, gone.filter(([id]) => takes(id)));
  const left: Over = gone.length === over.size ? NONE : new Map([...over].filter(([id]) => covers(id)));
  useMeasures.setState({ real, over: left, measures: left.size > 0 ? withReports(real, left) : real });
}
