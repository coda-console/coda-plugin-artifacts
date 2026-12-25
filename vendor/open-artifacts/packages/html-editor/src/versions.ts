// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本：网页换成那一版，也真的在跑，点按照常归网页。
 *
 * 开着「和现在比」时点按归我们（指它，不是用它）：不一样的几样描出来，箭头一处处走；点中一样，贴着它只有「恢复这一样」。
 * 关上又能用那一版，点开别的页签再比。画面上描不出的（样式、脚本、现在才有的）一直写着一句。
 * 「恢复这一样」是往文件里写一次：点的那一刻才照现在的认，认不准不写；写的当口那一样被别人改了也不写，说一声。
 */
import { connectVersionViewer, createVersionViewer, describeVersion, type TextSummary, type VersionViewer } from '@openartifactsai/editor-kit';
import type { Act, BarItem, Chrome, Rect as Box } from '@openartifactsai/editor-kit/chrome';
import type { HistoryVersion, PageDifferences, PageShown } from '@openartifactsai/runtime';
import { watched, type Desk, type Old } from './desk.ts';
import type { Notices } from './notices.ts';
import type { Page, Placed } from './page.ts';

/** 和现在不一样的：旧版本里的第几样，或描不出的那些。 */
export type Difference = { n: number } | { rest: Omit<PageDifferences, 'parts'> };
export interface Versions extends Old { readonly viewer: VersionViewer<string, Difference, number> }

export const BACK = {
  done: '恢复了这一样',
  same: '和现在的一样',
  moved: '这一样只是挪了地方',
  unsure: '这一样现在认不准，回不去',
  changed: '这一样刚刚又被改了，所以没有写。再看一眼，还要恢复就再点一次。',
};

export const partsOf = (all: readonly Difference[]): number[] => all.flatMap((one) => ('n' in one ? [one.n] : []));

/** 描不出来的写成一句；没有是空的。 */
export function sayRest(all: readonly Difference[]): string {
  const rest = all.flatMap((one) => ('rest' in one ? [one.rest] : []))[0];
  if (!rest) return '';
  const { added, styles, scripts, others } = rest;
  const places = [...(styles ? [`样式 ${styles} 处`] : []), ...(scripts ? [`脚本 ${scripts} 处`] : []), ...(others ? [`看不见的 ${others} 处`] : [])];
  return [...(places.length > 0 ? [`改了${places.join('、')}`] : []), ...(added ? [`现在多了 ${added} 样`] : [])].join('，');
}

export function createVersions({ page, notify }: { page: Pick<Page, 'look' | 'old' | 'trial' | 'file' | 'tools' | 'on' | 'rewrite'>; notify: Desk['notify'] }): Versions {
  const state = watched<{ n: number | null }>({ n: null });
  let looked = false;
  const viewer = createVersionViewer<string, Difference, number>({
    noun: '网页',
    async load(_, n) {
      if (viewer.store.getState().content === null) page.trial(null); // 正在试的先收掉；面板上的取值由「调整」那一路留着
      looked = true;
      await page.look(n);
      return page.old()?.text ?? '';
    },
    show: () => {},
    hide: () => {}, // 在下面：还没读到就回到现在的，控制器不叫它
    differences(text) {
      const { parts, ...rest } = page.tools.compare(text, page.file().text);
      return [...parts.map((n) => ({ n })), ...(Object.values(rest).some((n) => n > 0) ? [{ rest }] : [])];
    },
    onNow: (listener) => page.on('file', listener),
    async restorePart(n, { content }) {
      let was: string | null = null;
      let said: string | null = null;
      const wrote = await page.rewrite((now) => {
        const found = page.tools.putBack(content, now, n);
        if (found.how === 'write' && (was === null || was === found.was)) {
          ({ was } = found);
          return found.text;
        }
        // 问第二遍就是写的当口别处先改了：改到的是这一样，不管改成什么都不写。
        said = was !== null ? BACK.changed : found.how === 'same' ? BACK.same : BACK.unsure;
        return null;
      });
      return wrote ? BACK.done : said;
    },
    describe: (version: HistoryVersion & { summary?: TextSummary }) => describeVersion(version, version.summary),
    notify,
  });
  viewer.store.subscribe(({ viewing }) => {
    state.set({ n: viewing?.n ?? null });
    if (viewing || !looked) return;
    looked = false;
    void page.look(null);
  });
  return {
    get: state.get,
    subscribe: state.subscribe,
    viewer,
    show: viewer.show,
    now: () => state.get().n !== null && viewer.now(),
  };
}

const SKIN = `
.ring[data-tone=differs]{outline:2px dashed #b45309;outline-offset:2px;border-radius:4px;box-shadow:0 0 0 5px rgba(255,255,255,.35)}
.ring[data-tone=back]{outline:2px solid #2563eb;outline-offset:3px;border-radius:4px;box-shadow:0 0 0 6px rgba(255,255,255,.35)}
`;
/** 最多描这么多样：再多就看不出是哪几样了，箭头照样一处处走得到。 */
const DRAWN = 200;
const ARROW = { left: { svg: '<path d="m15 6-6 6 6 6"/>' }, right: { svg: '<path d="m9 6 6 6-6 6"/>' } };

export function connectVersions(chrome: Chrome, { page, pointing, caps }: Desk, { viewer }: Versions, notices: Notices): () => void {
  const { store } = viewer;
  const doc = page.place.ownerDocument;
  const win = doc.defaultView!;
  const note = doc.createElement('p');
  note.className = 'hp-note';
  note.setAttribute('role', 'status');
  note.hidden = true;
  page.place.append(note);

  /** 在比哪一版：点按归我们的时候才有。 */
  let on: string | null = null;
  let picked: number | null = null;
  let at: Placed | null = null;
  /** 这一版一画上来就走到第一处。 */
  let first = false;
  let turn = 0;

  const showing = (): boolean => on !== null && page.shown()?.text === on;
  const parts = (): number[] => partsOf(store.getState().differences);
  const isThis = (shown: PageShown): boolean => on !== null && shown.text === on;
  const rings = page.marks('versions', {
    draw: (shown) => (isThis(shown) ? [...new Set([...parts().slice(0, DRAWN), ...(picked === null ? [] : [picked])])].map((n) => ({ id: String(n), at: { n }, look: 'ring' as const, tone: n === picked ? 'back' : 'differs' })) : []),
  });
  const spot = page.places('versions', {
    places: (shown) => (isThis(shown) && picked !== null ? [{ id: 'picked', at: { n: picked } }] : []),
    moved(found) {
      at = found.get('picked') ?? null;
      chrome.moved();
    },
  });
  page.skin('versions', SKIN);

  /** 看得见的那一截；滚出去了，条就收着。 */
  function seen(): Box | null {
    if (!at) return null;
    const around = page.place.getBoundingClientRect();
    const [x, y] = [Math.max(at.x, around.left), Math.max(at.y, around.top)];
    const [w, h] = [Math.min(at.x + at.width, around.right) - x, Math.min(at.y + at.height, around.bottom) - y];
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  }

  let asked: { key: string; how: string } | null = null;
  /** 点中的现在回不回得去。 */
  function whether(n: number): string {
    const now = page.file();
    const key = `${n} ${now.version} ${now.text.length} ${store.getState().viewing?.n}`;
    if (asked?.key !== key) asked = { key, how: page.tools.putBack(on!, now.text, n).how };
    return asked.how;
  }
  function tools(n: number): BarItem[][] {
    const { canRestore, restoring } = store.getState();
    const all = parts();
    const arrow = (id: string, label: string, icon: { svg: string }, by: 1 | -1): Act => ({ kind: 'act', id, label, icon, run: () => void step(by) });
    const count: Act = { kind: 'act', id: 'which', label: `${all.indexOf(n) + 1 || '–'}/${all.length}`, still: true, run: () => {} };
    const walk = all.length > 1 || (all.length === 1 && all[0] !== n) ? [arrow('prev-part', '上一处', ARROW.left, -1), count, arrow('next-part', '下一处', ARROW.right, 1)] : [];
    const how = whether(n);
    const why = how === 'write' ? undefined : how === 'same' ? (all.includes(n) ? BACK.moved : BACK.same) : BACK.unsure;
    const back: Act[] = how === 'whole' || (!canRestore && !restoring) ? [] : [{ kind: 'act', id: 'restore-part', label: '恢复这一样', text: true, disabled: why ?? restoring, run: () => void viewer.restorePart(n) }];
    return [walk, back].filter((group) => group.length > 0);
  }
  let drawn = '';
  function draw(): void {
    const groups = on === null || picked === null ? [] : tools(picked);
    const key = JSON.stringify([picked, groups]);
    if (key === drawn) return;
    drawn = key;
    chrome.selection(groups.length > 0 ? { rect: seen, tools: groups } : null);
  }
  function pick(n: number | null): void {
    picked = n;
    at = null;
    rings.again();
    spot.again();
    draw();
  }
  /** 往前、往后走一处；现在看不见的（没打开的页签里）跳过去。 */
  async function step(by: 1 | -1): Promise<void> {
    const mine = ++turn;
    const all = parts();
    const from = picked === null ? (by > 0 ? -1 : all.length) : all.includes(picked) ? all.indexOf(picked) : by > 0 ? all.findLastIndex((n) => n < picked!) : all.findLastIndex((n) => n < picked!) + 1;
    for (let k = 1; k <= all.length; k += 1) {
      const n = all[(((from + by * k) % all.length) + all.length) % all.length]!;
      const { top, bottom } = chrome.layout.get().covered;
      const ok = await page.reveal({ n }, { top, bottom });
      if (mine !== turn || !showing()) return;
      if (ok) return pick(n);
    }
    say(true);
  }

  /** 描不出来的那些，和一处都看不见时的那一句。 */
  function say(hidden = false): void {
    const { differences } = store.getState();
    const count = parts().length;
    const words = [
      ...(on !== null && count > 0 && hidden ? [`不一样的 ${count} 样在没打开的地方`] : []),
      ...(on !== null && count > 0 && !page.state().running ? [`有 ${count} 样不一样，网页跑起来才描得出`] : []),
      ...(on === null ? [] : [sayRest(differences)]),
    ].filter(Boolean);
    notices.put('compare', words.length > 0 ? { text: words.join('；') } : null);
  }

  function follow(): void {
    const { viewing, comparing, content, error, loading } = store.getState();
    note.hidden = error === null || loading;
    note.textContent = error ?? '';
    const now = viewing && comparing && error === null ? content : null;
    if (now !== on) {
      turn += 1;
      on = now;
      first = on !== null;
      page.point(on !== null);
      page.place.toggleAttribute('data-comparing', on !== null);
      pick(null);
    } else rings.again();
    draw();
    say();
    begin();
  }
  function begin(): void {
    if (!first || !showing()) return;
    first = false;
    if (parts().length > 0) void step(1);
  }

  /** Esc 一下放一样：先放下点中的，再不比了。 */
  function escape(): boolean {
    if (on === null || chrome.state.get().layer !== null) return false;
    if (picked !== null) pick(null);
    else viewer.compare(false);
    return true;
  }
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && escape()) event.preventDefault();
  };
  win.addEventListener('keydown', onKey);

  let was: number | null = null;
  const offs = [
    connectVersionViewer(chrome, viewer),
    store.subscribe((state) => {
      const n = state.viewing?.n ?? null;
      if (n !== null && was === null) pointing.point(false); // 指着的先放下；没发出去的话由留话框留着
      was = n;
      follow();
    }),
    page.on('shown', begin),
    page.on('state', () => say()),
    page.on('heard', ({ message, shown }) => {
      if (on === null) return;
      if (message.kind === 'point-end') return void escape();
      if (message.kind !== 'pointed' || shown.text !== on || message.at.n < 0) return;
      turn += 1;
      const n = page.tools.partAt(on, message.at.n, parts());
      pick(page.tools.putBack(on, on, n).how === 'whole' ? null : n);
    }),
  ];
  viewer.start(caps.history);
  return () => {
    turn += 1;
    for (const off of offs) off();
    win.removeEventListener('keydown', onKey);
    viewer.stop();
    if (on !== null) page.point(false);
    notices.put('compare', null);
    rings.stop();
    spot.stop();
    note.remove();
  };
}
