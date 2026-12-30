// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 指的状态：点按归谁，选中了哪一处，往外走了几圈。不碰页面，test/html-pointing.test.mjs 直接用。
 *
 * - 指中一处、留完一句都不停，要停得有人叫 `point(false)`。
 * - 走圈一直问最初指的那一处的第几圈，不问现在这一圈的外一圈：问的时候文件可能刚变过，一步一步接着认会越认越偏。
 *   一步一步排着队问，按得多快都一样；框换掉时没答的那一步不算。
 * - 存下的锚都跟着文件走；画面上可能还是上一份，框里说的先照那一份建锚，再跟到现在。
 */
import type { Described, InsideSays, Target } from '@openartifactsai/editor-kit/frame/inside';
import { watched, type Desk, type Old, type Picked, type Pointing, type Swept } from './desk.ts';
import type { Page } from './page.ts';
import type { Press } from '@openartifactsai/editor-kit/chrome/words';

export interface PointingHost {
  page: Pick<Page, 'point' | 'ring' | 'tools' | 'file' | 'state' | 'shown' | 'on' | 'onPage'>;
  old: Pick<Old, 'get' | 'subscribe'>;
  notify: Desk['notify'];
  /** 手指的设备上：外框的按钮正按着没有；这一下完了叫 `free`。 */
  press?(free: () => void): Press;
}
export interface PointingControl extends Pointing { stop(): void }

type Words = Extract<InsideSays, { kind: 'words' }>;

export function createPointing({ page, old, notify, press: watch }: PointingHost): PointingControl {
  const { tools } = page;
  /** 旧版本上不留新话；没有框在跑（静态的样子）就没有手。 */
  const able = (): boolean => old.get().n === null && (page.state().running || page.state().how === 'starting');
  const state = watched<{ on: boolean; able: boolean; picked: Picked | null; area?: Swept | null }>({ on: false, able: able(), picked: null });
  /** 最初指的那一处；`base` 是走圈从哪里数起：几个字的是它们所在的那一样，不然就是它自己。 */
  let origin: { picked: Picked; base: string } | null = null;
  let steps: (1 | -1)[] = [];
  let asking = false;
  let count = 0;
  /** 正在多选。 */
  let more = false;
  let held: (id: string) => boolean = () => false;

  /** 没了，或只剩长得像的：手上选着的不挪到另一样上。 */
  const isLost = (anchor: string): boolean => /^(?:guess|gone)$/.test(tools.target(page.file().text, anchor).sure);
  /** 照画面上那一份说的，跟到文件现在的；已经不在了是 `null`。 */
  function settle(anchor: string | null, text: string): string | null {
    if (anchor === null || text === page.file().text) return anchor;
    const now = tools.follow(anchor, text, page.file().text);
    return isLost(now) ? null : now;
  }

  const isWhole = (at: Described): boolean => /^(?:html|body)$/.test(at.tag) && !at.trail && !at.empty;
  function drop(): void {
    origin = null;
    steps = [];
    state.set({ picked: null });
  }
  function pick(text: string, at: Described, words?: Words): void {
    const base = settle(tools.anchor(text, at), text);
    if (!base) return notify({ title: '网页刚变了，再指一次' }); // 原来选中的还在
    steps = [];
    const few = words ? settle(tools.words(text, at, words), text) : null; // 说不清是哪几个字的，指它们所在的那一样
    const whole = isWhole(at);
    const system = words ? { system: true as const } : {};
    const picked: Picked = few && words ? { id: ++count, root: count, anchor: few, up: 0, more: true, words: words.text, box: page.onPage(at.rect), ...system } : { id: ++count, root: count, anchor: base, up: 0, more: !whole, ...system };
    origin = { picked, base };
    state.set({ picked });
  }

  async function walk(): Promise<void> {
    if (asking) return;
    asking = true;
    try {
      for (let by = steps.shift(); by !== undefined; by = steps.shift()) {
        const from = origin;
        const { picked } = state.get();
        const shown = page.shown();
        if (!from || !picked || !shown || (by > 0 ? !picked.more : picked.up === 0)) continue;
        const at = tools.target(shown.text, from.base).at as Target | null;
        const inner = from.picked.words === undefined ? 0 : 1; // 几个字外面的第一圈是它们所在的那一样
        const answer = at && (await page.ring(at, Math.max(0, picked.up + by - inner)));
        if (!answer || origin !== from) continue;
        if (more && by > 0 && isWhole(answer.at)) { // 整页不能和别的一起说：走到它里面那一圈为止
          state.set({ picked: { ...picked, more: false } });
          continue;
        }
        const up = by < 0 && picked.up === 1 ? 0 : answer.up + inner;
        if (up === 0) state.set({ picked: { ...from.picked, id: ++count, more: by < 0 ? from.picked.more : false } });
        else {
          const anchor = settle(tools.anchor(answer.shown.text, answer.at), answer.shown.text);
          if (anchor) state.set({ picked: { id: ++count, root: from.picked.root, anchor, up, more: answer.more, ...(from.picked.system ? { system: true } : {}) } });
        }
      }
    } finally { // 一步出了错，后面的照样走得动
      asking = false;
      steps = [];
    }
  }

  /** 按着的时候网页里的选区变了：系统会先放掉选着的字再轮到按钮，这一下完了再算。 */
  let waiting: (() => void) | null = null;
  const press = watch?.(() => {
    const run = waiting;
    waiting = null;
    run?.();
  });
  function heardWords(message: Words, text: string): void {
    if (!state.get().on || more) return; // 多选里加的都是一整样（手机上长按字也会报来）
    const { picked } = state.get();
    if (message.at) pick(text, message.at, message);
    else if (picked?.words !== undefined) drop();
    else if (picked?.system && origin) { // 走到外面一圈了：字放下了，这一圈还选着
      delete origin.picked.system;
      const { system: _, ...rest } = picked;
      state.set({ picked: rest });
    }
  }

  const stops = [
    page.on('heard', ({ message, shown }) => {
      if (!state.get().on) return;
      if (message.kind === 'area') {
        const of = (at: Described): string | null => settle(tools.anchor(shown.text, at), shown.text);
        const anchors = [...new Set(message.at.flatMap((at) => of(at) ?? []))];
        const near = message.at[message.near];
        state.set({ area: { anchors, last: (near && of(near)) ?? anchors.at(-1) ?? '', how: message.add ? 'add' : 'new' } });
      } else if (message.kind === 'pointed') {
        if (message.on?.some((id) => held(id))) return; // 几圈叠着，去掉头一个还在手上的
        const anchor = message.add && !more ? settle(tools.anchor(shown.text, message.at), shown.text) : null;
        if (anchor) state.set({ area: { anchors: [anchor], last: anchor, how: 'toggle' } });
        else pick(shown.text, message.at);
      } else if (message.kind === 'words') {
        const tell = (): void => heardWords(message, shown.text);
        if (press?.held()) waiting = tell;
        else tell();
      }
    }),
    page.on('file', ({ text, before }) => {
      const { picked } = state.get();
      if (!picked || !origin) return;
      const follow = <P extends { anchor: string }>(one: P): P => ({ ...one, anchor: tools.follow(one.anchor, before, text) });
      const now = follow(picked);
      if (isLost(now.anchor)) return drop();
      const [first, base] = [follow(origin.picked), tools.follow(origin.base, before, text)];
      // 最初那一处没了，外面这一圈还在：就从这一圈数起。
      if (isLost(base) || isLost(first.anchor)) {
        const { words: _, box: __, ...rest } = now;
        origin = { picked: { ...rest, up: 0 }, base: now.anchor };
        steps = [];
        return state.set({ picked: origin.picked });
      }
      Object.assign(origin, { picked: first, base }); // 还是那一处：排着队的几步照走
      state.set({ picked: now });
    }),
    page.on('state', check),
    old.subscribe(check),
  ];
  function check(): void {
    const now = able();
    if (!now && state.get().on) point(false);
    state.set({ able: now });
  }
  function point(on: boolean): void {
    if (on === state.get().on || (on && !able())) return;
    more = false;
    page.point(on);
    origin = null;
    steps = [];
    state.set({ on, picked: null });
  }

  return {
    get: state.get,
    subscribe: state.subscribe,
    point,
    drop,
    onto(run) {
      held = run;
    },
    many(on) {
      if (on === more || !state.get().on) return;
      more = on;
      page.point(true, on);
    },
    hold(anchor) {
      steps = [];
      const picked: Picked = { id: ++count, root: count, anchor, up: 0, more: true };
      origin = { picked, base: anchor };
      state.set({ picked });
    },
    step(by) {
      if (!state.get().picked) return;
      steps.push(by);
      return walk();
    },
    escape() {
      const { on, picked } = state.get();
      if (picked) drop();
      else if (on) point(false);
      else return false;
      return true;
    },
    stop() {
      press?.stop();
      for (const stop of stops) stop();
      steps = [];
    },
  };
}
