// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 圈一块时底边整个换成的那一条，和圈好以后接着做的几颗：Mac 贴着圈，iPhone 和撤销、重做一排。 */
import type { Act, Groups, Icon, PhoneMode, Rect, Selection } from '@openartifactsai/editor-kit/chrome';
import { boxOf } from './area-mask.ts';
import type { Draft } from './area-draft.ts';
import type { AreaKeep } from './area-keep.ts';
import type { AreaMend } from './area-mend.ts';
import type { AreaHands } from './area-hands.ts';
import { cornersOf } from './area-place.ts';
import type { Desk } from './desk.ts';
import type { PickGate } from './pick-gate.ts';
import { boundsOf, type Bounds, type Point } from './sight.ts';

export const HOW = '点一样东西，或拖出一个框';
/** 说过先不下点选：点一下只放一个圆。 */
const FRAME_ONLY = '拖出一个框';
const RING = 'stroke-dasharray="2.6 2.3"';
const ICONS: Record<'bigger' | 'smaller' | 'add' | 'sub' | 'invert', Icon> = {
  bigger: { svg: `<circle cx="12" cy="12" r="4.2" ${RING}/><path d="M17.2 6.8l3-3M17 3.6h3.4V7M6.8 17.2l-3 3M7 20.4H3.6V17"/>` },
  smaller: { svg: `<circle cx="12" cy="12" r="8.8" ${RING}/><path d="M16.4 7.6l-3 3M13.2 7.4v3.4h3.4M7.6 16.4l3-3M10.8 16.6v-3.4H7.4"/>` },
  add: { svg: `<circle cx="12" cy="12" r="8.8" ${RING}/><path d="M12 8v8M8 12h8"/>` },
  sub: { svg: `<circle cx="12" cy="12" r="8.8" ${RING}/><path d="M8 12h8"/>` },
  invert: { svg: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="12" cy="12" r="4.2"/><path d="M3.5 9l4.5-4.5M3.5 14L13 4.5M5.5 17.5l2.6-2.6M9 19.5l3.3-3.3M14 19.5l6.5-6.5M16.2 12.4l4.3-4.3M15 8.6l4.1-4.1"/>' },
};
/** 比这还窄，「只调这一块」写短一点。 */
const NARROW = 350;

export interface AreaBarHost {
  draft: Draft;
  hands: Pick<AreaHands, 'tugging'>;
  desk: Desk;
  content: HTMLElement;
  pins(): Rect[];
  keep: Pick<AreaKeep, 'take' | 'putting'>;
  mend: Pick<AreaMend, 'now' | 'done' | 'cancel'>;
  gate: Pick<PickGate, 'offer'>;
}
export interface AreaBar {
  /** 底边那一条；没拿着「圈一块」是 `null`。没变还是同一个。 */
  bar(roomy: boolean): PhoneMode | null;
  /** 贴着圈的那一条，只有 Mac 有：`key` 没变就不用重给。 */
  near(): { key: string; selection: Selection } | null;
}

export function createAreaBar({ draft, hands, desk, content, pins, keep, mend, gate }: AreaBarHost): AreaBar {
  const { camera, touch, hand } = desk;
  let made: { key: string; bar: PhoneMode } | null = null;
  const act = (id: string, label: string, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...more });

  /** 圈（连框外 8 点）露在屏幕上的那一截，页面坐标。 */
  function around(points: readonly Point[]): Rect | null {
    const { x, y, width, height } = content.getBoundingClientRect();
    const { w, h } = desk.plane()!;
    const [l, t, r, b] = boundsOf(points.map(camera.toScreen));
    const [L, T, R, B] = camera.boxToScreen([0, 0, w, h]);
    const [left, top, right, bottom] = [Math.max(0, L - 8, l), Math.max(0, T - 8, t), Math.min(width, R + 8, r), Math.min(height, B + 8, b)];
    return right <= left || bottom <= top ? null : { x: x + left, y: y + top, w: right - left, h: bottom - top };
  }
  function rect(): Rect | null {
    const [ring, here] = [draft.ring(), draft.ground()];
    if (!ring || !here) return null;
    if (ring.invert) return around(here.shown);
    const points = cornersOf([...boxOf(ring.mask)] as Bounds).map(here.toPlane);
    return around(points.every((p) => p !== null) ? points : here.shown);
  }

  /** 圈好以后接着做的几颗，和「说一句」。`key` 一样就是同样的几颗。 */
  function next(): { key: string; tools: Act[][]; say: () => void } | null {
    if (!draft.ring()) return null;
    const [may, small, disabled] = [desk.mayEdit(), touch && content.clientWidth < NARROW, keep.putting()];
    return {
      key: JSON.stringify([may, small, disabled]),
      tools: may ? [[act('spot', small ? '只调这块' : '只调这一块', () => keep.take('spot'), { disabled }), act('keep', '抠出来', () => keep.take('keep'), { disabled })]] : [],
      say: () => keep.take('say'),
    };
  }

  return {
    bar(roomy) {
      if (hand.get().tool !== 'area') return made = null;
      const ring = draft.ring();
      const mode = draft.mode();
      const { undo, redo } = desk.steps();
      const word = touch || roomy;
      const mended = mend.now();
      const mending = mended !== null;
      const more = touch && !mending ? next() : null;
      const offer = gate.offer();
      const key = JSON.stringify([offer !== null, more?.key, mending, ring !== null, ring?.invert, mode, undo, redo, word, mended?.over]);
      if (made?.key === key) return made.bar;
      const back: [Act, Act] = [
        act('undo', '撤销', desk.undo, { icon: 'undo', keys: '⌘Z', disabled: !undo }),
        act('redo', '重做', desk.redo, { icon: 'redo', keys: '⇧⌘Z', disabled: !redo }),
      ];
      const tool = (id: keyof typeof ICONS, label: string, run: () => void, more: Partial<Act> = {}): Act => act(id, label, run, { ...(touch ? {} : { icon: ICONS[id] }), text: word, ...more });
      const own: Groups = ring === null && !mending ? [[act('how', offer ? FRAME_ONLY : HOW, () => {}, { still: true })], ...(offer ? [[act('get', '下载点选', () => gate.offer()?.())]] : [])] : [
        [tool('bigger', '大一圈', () => draft.turn(() => draft.resize(1))), tool('smaller', '小一圈', () => draft.turn(() => draft.resize(-1)))],
        [
          tool('add', '加一块', () => draft.light('add'), { on: mode === 'add', ...(touch ? {} : { keys: '⇧' }) }),
          tool('sub', '减一块', () => draft.light('sub'), { on: mode === 'sub', ...(touch ? {} : { keys: '⌥' }) }),
        ],
        // 换的背景反过来，主体就被它盖住了
        ...(touch || mended?.over ? [] : [[tool('invert', '反过来', () => draft.turn(draft.invert), { on: ring?.invert ?? false })]]),
      ];
      const beside = mending ? 'ends' as const : more ? [...more.tools, [act('say', '说一句', more.say)]] : [[]];
      made = { key, bar: {
        groups: [...(touch ? [] : [[...back]]), ...own], both: true, ...(touch ? { back, beside } : {}),
        ...(mending ? { cancel: mend.cancel, done: mend.done } : { cancel: () => desk.hold({}) }),
      } };
      return made.bar;
    },
    near() {
      const more = touch || hand.get().tool !== 'area' || hands.tugging() || mend.now() ? null : next();
      return more && { key: JSON.stringify(['ring', more.key]), selection: { rect, tools: more.tools, say: more.say, marks: pins } };
    },
  };
}
