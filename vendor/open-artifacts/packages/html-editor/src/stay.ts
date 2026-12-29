// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页停在哪：看着第几版，正中那一列里最矮的一样站在画面的哪里（框里的手说的 `seen.first`）。写给宿主记着，整页重来、换走再换回来还停在那里。
 *
 * 记的是源码里的那个元素，不是滚了多少：屏幕宽窄变了、网页改过都还认得。脚本画的东西认它外面那一层，按过去了几成算。
 * 网页里几层各自能滚的，只回到正中那一层。
 */
import type { JsonRecord } from '@openartifactsai/runtime';
import type { Page, Target } from './page.ts';
import type { Versions } from './versions.ts';

/** 脚本画的、图片撑开的可能晚到：这么久里一直试到摆得稳。 */
const LIMIT_MS = 3000;
const AGAIN_MS = 100;
/** 连着这么多次都在原处才算稳。 */
const CALM = 3;
/** 框里的手说的这几句是人在用网页：不再替他摆。 */
const TOUCHED = /^(?:down|swiped|rolled|pressed|pointed)$/;

export interface StayHost {
  page: Pick<Page, 'on' | 'shown' | 'state' | 'file' | 'old' | 'tools' | 'stand'>;
  viewer: Pick<Versions['viewer'], 'store' | 'show' | 'now'>;
  /** 上次说的；头一次开、点着某一处进来的没有。 */
  stayed: JsonRecord | undefined;
}

export function createStay({ page, viewer, stayed }: StayHost): { now(): JsonRecord | null; start(): void; stop(): void } {
  const old = typeof stayed?.['old'] === 'number' ? stayed['old'] : null;
  const place = stayed?.['place'] ? JSON.stringify(stayed['place']) : null;
  const y = stayed?.['y'];
  let first: { text: string; n: number; y: number } | null = null;
  /** 还没摆回去：这时说停在哪，说的是半路上的。 */
  let coming = old !== null || (place !== null && typeof y === 'number');
  let since: number | null = null;
  let calm = 0;
  let trying = false;
  /** 看的已经是要回到的那一版。 */
  let arrived = old === null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = (): void => {
    coming = false;
    clearTimeout(timer);
  };
  /** 画面上的是要回到的那一版。 */
  const there = (): string | null => {
    const shown = page.shown();
    if (!shown || shown.trial) return null;
    const was = page.old();
    return (old === null ? !was && shown.text === page.file().text : was?.version === old && shown.text === was.text) ? shown.text : null;
  };
  async function put(): Promise<void> {
    const text = coming && !trying ? there() : null;
    if (text === null) return;
    if (place === null || typeof y !== 'number') return settled();
    since ??= Date.now();
    const { sure, at } = page.tools.target(text, place);
    if (sure === 'gone' || !at) return settled();
    trying = true;
    const ok = await page.stand(at as Target, y);
    trying = false;
    if (!coming) return;
    calm = ok ? calm + 1 : 0;
    if (calm >= CALM || Date.now() - since > LIMIT_MS) return settled();
    timer = setTimeout(() => void put(), AGAIN_MS);
  }
  const offs = [
    page.on('heard', ({ message, shown }) => {
      if (message.kind === 'ready') first = null;
      else if (message.kind === 'seen') first = message.first ? { text: shown.text, ...message.first } : null;
      else if (TOUCHED.test(message.kind)) settled();
    }),
    page.on('shown', () => void put()),
    // 还没摆稳人就去看别的版本、回到现在：不用回去了，从这里起照眼前的说。
    viewer.store.subscribe(({ viewing }) => {
      const n = viewing?.n ?? null;
      if (n === old) arrived = true;
      else if (arrived) settled();
    }),
  ];
  return {
    now() {
      const shown = page.shown();
      const was = page.old();
      if (coming || !page.state().running || !shown || shown.trial || first?.text !== shown.text) return null;
      // 正换着版本：画面还是前一份。
      if ((viewer.store.getState().viewing?.n ?? null) !== (was?.version ?? null) || shown.text !== (was ?? page.file()).text) return null;
      const mark = page.tools.mark(shown.text, first.n);
      return { ...(was ? { old: was.version } : {}), ...(mark ? { place: JSON.parse(mark) as JsonRecord, y: Math.round(first.y * 1e4) / 1e4 } : {}) };
    },
    start() {
      if (old === null) return void put();
      void viewer.show(old).then(() => {
        const { viewing, error } = viewer.store.getState();
        // 那一版已经没有了、读不出来，就是现在的；人已经去看别的了，不管。
        if (viewing?.n === old && error === null) return void put();
        settled();
        if (viewing?.n === old) viewer.now();
      });
    },
    stop() {
      settled();
      for (const off of offs) off();
    },
  };
}
