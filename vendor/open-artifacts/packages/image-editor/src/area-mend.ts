// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「改圈」：一层现成的圈回到手上，修好了 `完成` 才写一步；`取消` 只丢掉手上这份，没有东西要收。
 *
 * - 画面照手上这一圈出：调色的换上它，照片的先整张显出来（不然看不见要补哪儿）。哪一层、羽化多少、跟着谁走都还是账上的。
 * - 盖在照片上的小图（换的背景）先收起来，手上拿的是照片露着的那一块，和小图自己的圈正好相反：看着、改着都和抠过的照片一样。
 * - 中间拨过的颜色各是账上的一步，和圈的几下排在一起，⌘Z 照先后退，退到改之前就停。
 * - 写的那一步没收（图快占满上限之类），账上还是旧圈：人没去做别的，改好的这一圈就回到手上接着修（放不放回去和头一次圈的一个判法，area-keep.ts）。
 * - 别处也改了同一个圈的，不盖：先说一句，再按一次才换。点了别的层、开了别的东西算 `完成`，那时撞上的就不写了。
 * - 蒙版交上去要一会儿：这期间画面还照改好的画，回来再核一遍——还是这一回、那一层还在、照片没换。
 */
import type { LayersCode, PictureArea, PictureCanvas, PictureLayer } from '@openartifactsai/runtime';
import type { Draft, Ring, Snap } from './area-draft.ts';
import type { AreaKeep } from './area-keep.ts';
import { trim, type Mask } from './area-mask.ts';
import { unsaved, type AreaStore } from './area-store.ts';
import type { Desk } from './desk.ts';
import type { Masks } from './masks.ts';
import { pathOf, type Point } from './sight.ts';

export interface AreaMend {
  /** 把这一层的圈拿到手上。 */
  open(layer: string): void;
  /** 正改着的：哪一层，照片是不是整张显着（照片的圈、小图的圈），是不是盖在照片上的小图。 */
  now(): { layer: string; photo: boolean; over: boolean } | null;
  done(): void;
  cancel(): void;
  /** 正在交上去，等它。 */
  putting(): boolean;
  /** 算 `完成`，不等人再按：这一页要走了。 */
  leave(): void;
  stop(): void;
}
export interface AreaMendHost {
  desk: Desk;
  draft: Draft;
  store: AreaStore;
  masks: Pick<Masks, 'wait' | 'put' | 'drop'>;
  /** 要拿到手上了：开着的批注、手机上开着的那一块收起来。 */
  taking(): void;
  /** 写圈的那一步没收：人没去做别的就放回手上。 */
  declined: AreaKeep['declined'];
  changed(): void;
}

interface Mend {
  layer: string;
  name: string;
  photo: boolean;
  /** 盖在照片上的小图。 */
  over: boolean;
  src: string;
  /** 拿起来时账上的那一圈。 */
  was: PictureArea;
  /** 手上的那一份，和它写成这一层的圈是什么样（`first` 是刚拿起来时的）。 */
  held: Ring | null;
  first: Ring | null;
  last: Ring | null;
  /** 说过一次「别处也改了」的那一份。 */
  warned: PictureArea | null;
  putting: boolean;
  /** 先看着的那一张叫什么。 */
  px: string | null;
}

/** 一格不差。 */
function alike(a: Mask, b: Mask): boolean {
  if (a === b) return true;
  const [one, two] = [trim(a), trim(b)];
  if (one.w !== two.w || one.h !== two.h || one.at[0] !== two.at[0] || one.at[1] !== two.at[1]) return false;
  for (let i = 0; i < one.data.length; i += 1) if (one.data[i] !== two.data[i]) return false;
  return true;
}

export function createAreaMend({ desk, draft, store, masks, taking, declined, changed }: AreaMendHost): AreaMend {
  const code: Pick<LayersCode, 'doc'> = desk.layers.code;
  let now: Mend | null = null;
  let count = 0;
  let asked = 0;
  /** 交出去过几步。 */
  let sends = 0;
  /** 蒙版还在路上的那一次，和按的时候选中的是谁：人转去做别的就不拿了。 */
  let fetching: { layer: string; from: string | undefined } | null = null;
  const srcNow = (): string | undefined => (desk.layers.docs().get('canvas') as PictureCanvas | undefined)?.src;
  /** 账上的那一层，不看在试的、旧版本的。 */
  const kept = (id: string): PictureLayer | undefined => desk.layers.docs().get(pathOf(id)) as PictureLayer | undefined;
  const sameArea = (a: PictureArea, b: PictureArea): boolean => a === b || (code.doc.sameRing(a, b) && Boolean(a.invert) === Boolean(b.invert));

  /* ---- 画面 ---- */

  function cover(one: Mend, ring: Ring): void {
    const path = pathOf(one.layer);
    const { invert: _, ...was } = one.was;
    const had = one.px;
    let shape: object = was;
    one.px = null;
    // 改没改照内容认，和「完成」一个说法：撤回来的那一份是另一个对象，照它画会和留下的那一圈差一点。
    if (!one.photo && !alike(ring.mask, one.first!.mask)) {
      one.px = `draft-${count += 1}`;
      const { loop, grid } = store.laid(ring, one.px);
      masks.put(one.px, grid);
      shape = loop;
    }
    // 小图是看不见，不是藏起来：图层名单上那个勾说的是人藏没藏。
    desk.mending((docs) => {
      const layer = docs.get(path) as PictureLayer | undefined;
      if (!layer?.area) return docs;
      const { area: { feather }, ...rest } = layer;
      return new Map(docs).set(path, one.over ? { ...rest, opacity: 0 } : one.photo ? rest : { ...rest, area: { ...shape, feather, about: was.about, ...(ring.invert ? { invert: true } : {}) } as PictureArea });
    });
    if (had) masks.drop(had);
  }
  /** 不改了。画面还照改着的画，要等 {@link clear}：写回去的那一刻不闪回原来的圈。 */
  function end(one: Mend): void {
    if (now !== one) return;
    now = null;
    asked += 1;
  }
  function clear({ px }: Mend): void {
    desk.mending(null);
    if (px) masks.drop(px);
    changed();
  }
  /** 放下「圈一块」，还选中着那一层。 */
  function letGo({ layer }: Mend): void {
    if (desk.hand.get().tool === 'area') desk.hold(kept(layer) ? { picked: { id: layer, p: null } } : {});
  }
  function shut(one: Mend): void {
    end(one);
    clear(one);
    letGo(one);
  }

  /* ---- 写回去 ---- */

  /** 还写得进去吗：那一层、那一圈都在，照片没换。写不进去的收掉，回答 `null`。 */
  function standing(one: Mend): PictureArea | null {
    if (now !== one) return null;
    const layer = one.src === srcNow() ? kept(one.layer) : null;
    if (layer?.area) return layer.area;
    shut(one);
    if (layer !== null) desk.say(layer ? `「${one.name}」的圈在别处去掉了，改的也收起来了` : `「${one.name}」没有了，改的圈也收起来了`);
    return null;
  }
  /** 写的那一步没收（为什么那一头说过了）：改好的这一圈回到手上。 */
  function again(one: Mend, snap: Snap): void {
    if (!kept(one.layer)?.area || !declined(snap, one.src, one.layer, true)) return;
    now = one;
    one.px = null; // 先看着的那一张放下时丢过了
    cover(one, snap.ring);
    changed();
  }
  /** `byHand`：人按的 `完成`，撞上了留着给人看；不是的，撞上了就不写。 */
  function clash(one: Mend, area: PictureArea, byHand: boolean): boolean {
    if (sameArea(area, one.was) || (byHand && one.warned && sameArea(area, one.warned))) return false;
    if (byHand) one.warned = area;
    else shut(one);
    desk.say(byHand ? '别处也改过这一圈，再按一次「完成」就换成你的' : '别处也改过这一圈，你改的没存');
    return true;
  }
  function finish(one: Mend, byHand: boolean): void {
    const ring = one.last;
    const area = standing(one);
    if (!area || one.putting) return; // 在路上的，回来自己会看人放下了没有
    if (!ring || !one.first) return shut(one);
    const same = alike(ring.mask, one.first.mask);
    if (same && ring.invert === Boolean(one.was.invert)) return shut(one);
    if (clash(one, area, byHand)) return;
    /** `made`：换成哪一圈；`null` 是只反了一下。 */
    const write = (made: object | null, hand: boolean): void => {
      // 拨到一半的羽化先落下：它也是改着的时候做的一步，圈万一放回手上，退的先后里得有它。下面的羽化因此现取。
      if (hand) desk.settle();
      const snap = hand ? draft.snap() : null;
      end(one);
      if (hand) letGo(one);
      const set = made ? { area: { ...made, feather: kept(one.layer)!.area!.feather, about: one.was.about } } : { 'area.invert': ring.invert };
      const answer = (hand ? desk.act : desk.arrive)({ do: 'set', layer: one.layer, set });
      const [mine, after] = [asked, sends];
      clear(one);
      // 回音来以前又拿起过一圈、又做过别的一步的，人往下走了。
      if (snap) void answer.then((receipt) => void (receipt || asked !== mine || sends !== after || again(one, snap)));
    };
    if (same && code.doc.sameRing(area, one.was)) return write(null, byHand);
    const { invert: _, ...was } = one.was;
    const loop = same ? { ...was, ...(ring.invert ? { invert: true } : {}) } : store.save(ring);
    if (!(loop instanceof Promise)) return write(loop, byHand);
    one.putting = true;
    const came = desk.awaiting('圈的一块');
    changed();
    /** 还拿着：等的时候没放下。 */
    const held = (): boolean => desk.hand.get().tool === 'area';
    void loop.then((made) => {
      one.putting = false;
      const again = standing(one);
      if (!again) return;
      if (one.last !== ring) return held() ? undefined : finish(one, false); // 等的时候又动过圈
      if (!clash(one, again, held())) write(made, held());
    }, (error: unknown) => {
      one.putting = false;
      if (now !== one) return;
      desk.say(unsaved(error, held() ? '改的圈没存上，再按一次试试' : '改的圈没存上'));
      if (!held()) shut(one);
    }).finally(() => {
      came();
      changed();
    });
  }

  /* ---- 拿起来 ---- */

  async function open(id: string): Promise<void> {
    const layer = kept(id);
    const canvas = desk.paper();
    if (!layer?.area || !canvas || !desk.mayEdit() || now) return;
    const found = desk.layer(id);
    const why = found && desk.sight.idle(desk.docs(), found);
    if (why) return desk.say(why);
    const mine = asked += 1;
    const { area } = layer;
    let cell: number;
    let shape: Mask | readonly Point[];
    if (area.type === 'pixels') {
      const wait = fetching = { layer: id, from: desk.hand.get().picked?.id };
      const grid = await masks.wait(area);
      if (fetching === wait) fetching = null;
      if (asked !== mine || !desk.mayEdit()) return;
      if (!grid) return desk.say('这一圈没取到，再试一次');
      if (kept(id)?.area !== area) return open(id); // 取的时候又换过
      cell = area.box[2] / grid.w;
      shape = { at: [area.box[0] / cell, area.box[1] / cell], ...grid };
    } else {
      cell = desk.layers.code.area.cellOf(canvas.w, canvas.h);
      shape = area.points.map(([x, y]): Point => [x / cell, y / cell]);
    }
    const over = layer.kind === 'picture';
    taking();
    desk.hold({ picked: { id, p: null }, tool: 'area' });
    now = { layer: id, name: layer.name, photo: over || layer.kind === 'photo', over, src: canvas.src, was: area, held: null, first: null, last: null, warned: null, putting: false, px: null };
    draft.open({ layer: id, cell, invert: Boolean(area.invert) !== over, shape });
    changed();
  }

  const stops = [
    desk.hand.subscribe(({ tool, ring, picked }) => {
      const one = now;
      if (fetching && (tool !== null || ![fetching.layer, fetching.from].includes(picked?.id))) asked += 1;
      if (!one) return;
      if (tool !== 'area' || picked?.id !== one.layer) return finish(one, false);
      if (!ring || ring === one.held) return;
      one.held = ring;
      one.last = one.over ? { ...ring, invert: !ring.invert } : ring;
      one.first ??= one.last;
      cover(one, one.last);
    }),
    desk.onChange(() => {
      if (now) standing(now);
    }),
    desk.onSent(({ do: what }, answer) => {
      sends += 1;
      if (!now || what === 'undo' || what === 'redo' || draft.opened() !== now.layer) return;
      const off = draft.note();
      void answer.then((receipt) => {
        if (receipt?.step === undefined) off();
      });
    }),
  ];
  return {
    open: (id) => void open(id),
    now: () => now && { layer: now.layer, photo: now.photo, over: now.over },
    done: () => draft.turn(() => {
      if (now) finish(now, true);
    }),
    cancel() {
      if (now) shut(now);
    },
    putting: () => now?.putting ?? false,
    leave() {
      if (now) desk.hold({ picked: { id: now.layer, p: null } });
    },
    stop() {
      asked += 1;
      const one = now;
      if (one) end(one);
      for (const stop of stops) stop();
    },
  };
}
