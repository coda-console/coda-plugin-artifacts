// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 圈好以后拿它做什么：只调这一块、抠出来、说一句；做完又撤了、或那一步没写进去，圈回到手上接着修。
 *
 * - 要存成蒙版的先交上去，回来还是手上这一圈才接着做：这中间圈动过、放下了、换了照片、去看旧版本的，那一按不算。在路上时撤销先收回这一按。
 * - 哪一步是拿哪一圈做的，照账上那一步的编号记，照撤销真的退掉了哪一步来放回、收走。只在这一页里；换了照片就清掉，记得多了丢最老的。
 */
import type { LayerReceipt, PictureCanvas, PictureLayer } from '@openartifactsai/runtime';
import type { Draft, Snap } from './area-draft.ts';
import { unsaved, type AreaStore } from './area-store.ts';
import type { Desk, RingHand } from './desk.ts';
import type { Loop } from './sight.ts';

export type Use = 'spot' | 'keep' | 'say';
export interface AreaKeep extends Pick<RingHand, 'back' | 'waits'> {
  /** 拿手上的这一圈去做。 */
  take(what: Use): void;
  /** 拿一块已经写得进文件的去做：没拿着「圈一块」、圈还描着的时候。 */
  use(what: Use, area: Loop): void;
  /**
   * 写圈的那一步没写进去：人没去做别的，这一圈就还在手上。`from` 是按的时候那张照片，`left` 是那一按自己留下选中的那一层。
   * `mended`：改着 `left` 这一层的圈，放回来接着改。回答放回去了没有。
   */
  declined(what: Snap | Loop, from: string, left: string, mended?: boolean): boolean;
  /** 正在交蒙版。 */
  putting(): boolean;
  /** 刚抠过一张 JPG：外面是白的，不是透明的。 */
  flat(): boolean;
  /** 照片又露全了。 */
  whole(): void;
  stop(): void;
}
export interface AreaKeepHost {
  desk: Desk;
  draft: Draft;
  store: AreaStore;
  /** 最多记着多少字节的圈。 */
  budget: number;
  /** 加一层调色带着这一圈，选中它。回答是哪一层和它的回执。 */
  spot(area: Loop): { id: string; done: Promise<LayerReceipt | null> };
  say(about: { area: Loop }): void;
  /** 正改着一个圈：撤销只在那里头走。 */
  mending(): boolean;
  /** 开着裁剪那一屏：手上看着是空的，圈也不放回来。 */
  cropping(): boolean;
  /** 手上又拿起一圈：手机上开着的那一块收起来。 */
  taken(): void;
  changed(): void;
}

interface Kept { snap: Snap; layer: string; src: string; bytes: number }
const bytesOf = ({ ring, steps }: Snap): number => steps.reduce((sum, { back }) => sum + (back ? back.runs.byteLength + back.bytes.byteLength : 0), ring.mask.data.length);

export function createAreaKeep({ desk, draft, store, budget, spot, say, mending, cropping, taken, changed }: AreaKeepHost): AreaKeep {
  let putting: { snap: Snap; what: Use } | null = null;
  const kept = new Map<string, Kept>(); // 先记的在前
  /** 交出去了、还没听到是第几步的。 */
  let sent = 0;
  let flat = false;
  const srcNow = (): string => (desk.layers.docs().get('canvas') as PictureCanvas | undefined)?.src ?? '';
  let src = srcNow();

  function remember(step: string | undefined, one: Kept): void {
    if (step === undefined || one.src !== srcNow()) return;
    kept.set(step, one);
    let all = [...kept.values()].reduce((sum, { bytes }) => sum + bytes, 0);
    for (const [key, { bytes }] of kept) {
      if (all <= budget || kept.size === 1) break;
      kept.delete(key);
      all -= bytes;
    }
  }
  /** 手上空得出来吗：人在做别的、手上又有了一块（没拿着工具也算），都不抢。 */
  function free(from: string): boolean {
    const { tool, ring, area } = desk.hand.get();
    const idle = tool === 'area' ? ring === null && !draft.busy() && !desk.holding() : area === null && !desk.busy();
    return idle && !desk.viewing() && !mending() && !cropping() && from === srcNow();
  }
  /** 手上空得出来就放回去。`layer`：改着它的圈，还选中它。 */
  function giveBack(snap: Snap, from: string, layer?: string): boolean {
    if (!free(from)) return false;
    desk.hold({ tool: 'area', ...(layer === undefined ? {} : { picked: { id: layer, p: null } }) });
    taken();
    draft.put(snap);
    return true;
  }
  function declined(what: Snap | Loop, from: string, left: string, mended = false): boolean {
    const { picked, tool } = desk.hand.get();
    // 新加的那一层没写进去，选中跟着没了，不算人动的；改着的那一层还在，选中没了是人点掉的。
    if (!desk.mayEdit() || (picked ? picked.id !== left : mended)) return false;
    if ('ring' in what) return giveBack(what, from, mended ? left : undefined);
    if (tool !== null || !free(from)) return false;
    desk.hold({ area: what });
    return true;
  }
  function use(what: Use, area: Loop, snap: Snap | null): void {
    desk.say(''); // 「按住边线拖」那一句：圈放下了，说的就不算了
    if (what === 'say') {
      desk.hold({ area }); // 放下「圈一块」，圈还在手上：说的就是它
      return say({ area });
    }
    let made: { id: string; done: Promise<LayerReceipt | null> };
    if (what === 'spot') made = spot(area);
    else {
      desk.hold({ picked: { id: 'photo', p: null } });
      made = { id: 'photo', done: desk.act({ do: 'set', layer: 'photo', set: { area: { ...area, feather: 1 } } }) };
      flat = desk.paper()?.kind === 'jpeg';
      changed();
    }
    const from = srcNow();
    // 没收下的，为什么那一头已经说过了。
    if (!snap) return void made.done.then((receipt) => void (receipt || declined(area, from, made.id)));
    const one: Kept = { snap, layer: made.id, src: from, bytes: bytesOf(snap) };
    sent += 1;
    void made.done.then((receipt) => {
      sent -= 1;
      if (receipt) remember(receipt.step, one);
      else declined(snap, from, made.id);
    });
  }
  function drop(): boolean {
    if (!putting) return false;
    putting = null;
    changed();
    return true;
  }
  function take(what: Use): void {
    draft.turn(() => {
      const snap = draft.snap();
      if (!snap || desk.viewing() || (what !== 'say' && !desk.mayEdit())) return;
      const loop = store.save(snap.ring);
      if (!(loop instanceof Promise)) return use(what, loop, snap);
      const mine = putting = { snap, what };
      const from = srcNow();
      const came = desk.awaiting('圈的一块');
      changed();
      void loop.then((area) => {
        if (putting !== mine) return;
        putting = null;
        if (!desk.viewing() && from === srcNow()) use(mine.what, area, mine.snap);
      }, (error: unknown) => {
        if (putting !== mine) return;
        putting = null;
        desk.say(unsaved(error, '圈没存上，再按一次试试'));
      }).finally(() => {
        came();
        changed();
      });
    });
  }

  const stops = [
    desk.hand.subscribe(({ ring }) => {
      if (putting && ring !== putting.snap.ring) drop();
    }),
    desk.onChange(() => {
      const now = srcNow();
      if (now !== src) {
        src = now;
        kept.clear();
        drop();
      }
      if (flat && !(desk.layers.docs().get('layers/photo') as PictureLayer | undefined)?.area) flat = false;
    }),
    desk.onSent(({ do: what }, answer) => {
      if (what !== 'undo' && what !== 'redo') return;
      void answer.then((receipt) => {
        const { of, done, skipped = [] } = receipt?.undone ?? {};
        const one = kept.get(of ?? '');
        if (of === undefined || !one || !done || skipped.length > 0) return;
        kept.delete(of);
        remember(receipt!.step, one);
        if (what === 'undo') giveBack(one.snap, one.src);
        else if (draft.untouched()) desk.hold({ picked: { id: one.layer, p: null } });
      });
    }),
  ];
  return {
    take,
    declined,
    use: (what, area) => use(what, area, null),
    putting: () => putting !== null,
    flat: () => flat && !mending(),
    whole() {
      flat = false;
      void desk.act({ do: 'set', layer: 'photo', set: { area: null } });
    },
    back: (way) => way === 'undo' && drop(),
    waits(way) {
      const step = desk.layers.steps()[way];
      return sent > 0 || (step !== null && kept.has(step.id ?? ''));
    },
    stop() {
      putting = null;
      kept.clear();
      for (const stop of stops) stop();
    },
  };
}
