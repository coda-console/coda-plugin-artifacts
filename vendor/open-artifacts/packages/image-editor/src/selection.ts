// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 贴着选中的那一条：叫什么、那一点底下还有谁、换颜色、删掉、说一句。圈好一块以后是「只调这一块」和「说一句」。 */
import type { AreaBar } from './area-bar.ts';
import type { Act, Chrome, Opener, Rect } from '@openartifactsai/editor-kit/chrome';
import type { Desk } from './desk.ts';
import { swatches } from './knobs.ts';
import type { AreaKeep } from './area-keep.ts';
import type { AreaMend } from './area-mend.ts';
import { boundsOf, mendable, type Bounds, type Loop, type Point } from './sight.ts';

/** iPhone 上点中字：过了双击那一会儿再出，不然正好冒在手指底下，第二下就点到它上面。毫秒。 */
const WAIT_MS = 400;

export interface SelectionHost {
  chrome: Chrome;
  desk: Desk;
  content: HTMLElement;
  /** 看得见的批注标记。 */
  pins(): Rect[];
  say(about: { layer: string; p: Point | null } | { area: Loop }): void;
  /** 正打着字。 */
  typing(): boolean;
  /** 说着这一层的面板。 */
  panel(layer: string): string | null;
  tune(id: string): void;
  /** 翻到「这一层」；已经看得见的不摆那颗。 */
  props(): void;
  propsShown(): boolean;
  /** 裁剪；给照片调颜色。 */
  crop(): void;
  tone(): void;
  keep: Pick<AreaKeep, 'use' | 'whole'>;
  mend: Pick<AreaMend, 'open'>;
  /** 拿着「圈一块」时贴着圈的那一条。 */
  ring: AreaBar['near'];
}

/** 回答「再看一遍」。 */
export function connectSelection({ chrome, desk, content, pins, say, typing, panel, tune, props, propsShown, crop, tone, keep, mend, ring }: SelectionHost): () => void {
  const { camera, sight, touch } = desk;
  let given = '';
  let since: { id: string; until: number } | null = null;

  /** 画布上的一块 → 页面上露着的那一截；全在外面是 `null`。 */
  function onPage(box: Bounds): Rect | null {
    const around = content.getBoundingClientRect();
    const [left, top, right, bottom] = camera.boxToScreen(box);
    const [l, t, r, b] = [Math.max(0, left), Math.max(0, top), Math.min(around.width, right), Math.min(around.height, bottom)];
    return r <= l || b <= t ? null : { x: around.x + l, y: around.y + t, w: r - l, h: b - t };
  }
  /** 旁边能挪的字和小图：选中条别压住它们。铺满的原图、调色躲不开，不算。 */
  const beside = (): Rect[] => sight.list(desk.docs())
    .filter(({ id }) => id !== desk.hand.get().picked?.id && desk.movable(id))
    .flatMap(({ id }) => {
      const box = sight.box(desk.docs(), id);
      return (box && onPage(box)) ?? [];
    });
  const act = (id: string, label: string, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...more });

  const color = (id: string, now: string): Opener => ({
    kind: 'open', id: 'color', label: '颜色', icon: { swatch: now }, away: true,
    rows: () => [[{
      kind: 'swatches', id: 'colors', label: '颜色', value: desk.layer(id)?.text?.color ?? null, options: swatches(desk.layer(id)?.text?.color ?? now),
      pick: (value) => void (value !== desk.layer(id)?.text?.color && desk.act({ do: 'set', layer: id, set: { 'text.color': value } })),
    }]],
  });

  /**
   * 换着选 `other`，还指着画面上的同一处。画面上那一点点的时候才算：裁法换了，这颗按钮不一定跟着重做，
   * 而 `p` 是选中那一层里的点，不随裁剪变。两步都照同一份文档换。
   */
  function pickOther(id: string, p: Point | null, other: string): void {
    const docs = desk.docs(), from = desk.layer(id), to = desk.layer(other);
    if (!from || !to) return;
    const at = p && sight.toPlane(docs, from, p);
    desk.hold({ picked: { id: other, p: at && sight.toOwn(docs, to, at) } });
  }

  function draw(): void {
    const { picked, area, tool } = desk.hand.get();
    const circled = desk.viewing() ? null : ring();
    if (circled) {
      since = null;
      if (given === circled.key) return chrome.moved();
      given = circled.key;
      return chrome.selection(circled.selection);
    }
    const layer = picked && desk.layer(picked.id);
    if (typing() || desk.trial()?.held || tool || desk.viewing() || (touch && picked && propsShown()) || (!layer && !area)) {
      given = '';
      since = null;
      return chrome.selection(null);
    }
    if (area) {
      const key = JSON.stringify(area);
      if (given === key) return chrome.moved();
      given = key;
      return chrome.selection({ rect: () => {
        const ring = area.invert ? null : sight.loop(desk.docs(), area);
        const box = ring ? boundsOf(ring) : sight.box(desk.docs(), 'photo');
        return box && onPage(box);
      }, tools: desk.mayEdit() ? [[act('spot', '只调这一块', () => keep.use('spot', area)), act('keep', '抠出来', () => keep.use('keep', area))]] : [], say: () => say({ area }), marks: pins });
    }
    const { id, p } = picked!;
    if (touch && p && layer!.kind === 'text' && since?.id !== id) {
      since = { id, until: performance.now() + WAIT_MS };
      setTimeout(draw, WAIT_MS + 10);
    } else if (since?.id !== id) since = { id, until: 0 };
    if (performance.now() < since!.until) {
      given = '';
      return chrome.selection(null);
    }
    // 上下是谁照此刻的画面算：藏了、换了先后都跟着变。
    const at0 = p && sight.toPlane(desk.docs(), layer!, p);
    const all = at0 ? desk.under(at0) : [];
    const at = all.indexOf(id);
    const other = at < 0 ? undefined : all[at + 1] ?? (at > 0 ? all[0] : undefined);
    // 字缝里的字排在真点到的后面，不一定就在下面：上下照图层的先后说。
    const order = sight.list(desk.docs()).map((one) => one.id);
    const below = other !== undefined && order.indexOf(other) > order.indexOf(id);
    const wide = !touch && chrome.layout.get().wide;
    const [may, open, mine] = [desk.mayEdit(), propsShown(), panel(id)];
    // 停用的圈改不了，按钮上说得出为什么。
    const idle = layer!.area ? sight.idle(desk.docs(), layer!) : null;
    const now = JSON.stringify([id, p, layer!.area !== undefined, idle, layer!.name, layer!.text?.color, below, other, other && desk.layer(other)!.name, wide, may, open, mine]);
    if (now === given) return chrome.moved();
    given = now;
    const name = act('what', layer!.name, () => {}, { still: true });
    const next = other === undefined ? null : act('other', `${below ? '下面' : '上面'}是${desk.layer(other)!.name}`, () => pickOther(id, p, other));
    const fix = mendable(layer!) ? [act('mend', '改圈', () => mend.open(id), { disabled: idle ?? false })] : [];
    const own = !may ? [] : layer!.kind === 'photo' ? (layer!.area ? [...fix, act('whole', '回到整张', keep.whole)] : [act('crop', '裁剪', crop), act('tone', '调颜色', tone)]) : [
      ...fix,
      ...(wide && layer!.kind === 'text' ? [color(id, layer!.text!.color)] : []),
      ...(wide && open ? [] : [act('props', '这一层', props)]),
      act('remove', '删掉这一层', () => desk.remove(id), { icon: 'trash', keys: 'Delete' }),
    ];
    chrome.selection({
      rect: () => {
        const box = sight.box(desk.docs(), id);
        return box && onPage(box);
      },
      // 窄的时候先收名字（描着框，看得出是谁），再收颜色（「这一层」里有）。
      tools: [wide || !next ? [name, ...(next ? [next] : [])] : [next], own].filter((group) => group.length > 0),
      ...(mine === null ? {} : { panel: () => tune(mine) }),
      say: () => say({ layer: id, p }),
      marks: () => [...pins(), ...beside()],
    });
  }
  return draw;
}
