// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「点一下认东西」要先下一次模型：下好没有、没下好时出哪张小卡、人说过先不下没有。小卡、底边、`pick.ts` 都问这一处。
 * 到哪一步只照宿主说的（`layers.pick.now()`），叫开始、叫停的回答不拿来用。小卡长什么样在 pick-card.ts。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { LinksCapability } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import { createPickCard, type PickCard } from './pick-card.ts';
import type { Point } from './sight.ts';

/** 还没听到到哪一步了，点了一下最多等多久，毫秒。 */
const PATIENCE = 3000;
const CANNOT = '点选这会儿用不了，先拖个框';

export interface PickGate {
  /** `ready`：点一下去认。`off`：人说过先不下，当场放圆。`ask`：点一下先问 {@link PickGate.wait}（还没听到下没下好的也是）。 */
  way(): 'ready' | 'off' | 'ask';
  /** 小卡贴着 `p`（平面上的）出，等到下好回 `true`；叉掉、取消、`signal` 作废（拖了、点了别处、按了别的、放下了「圈一块」）回 `false`。 */
  wait(p: Point, signal: AbortSignal): Promise<boolean>;
  /** 模块刚说没有这一样（409）：不管手上记着什么，先当没下，等下一条事件。以前说过的「先不下」也不算了：回来以后 `way` 一定是 `ask`，刚才那一下接着出小卡。 */
  gone(): void;
  /** 底边的 `下载点选`：说过先不下、又没下好才有；按了小卡出在底边上面。没有是 `null`，底边那句话也照旧。 */
  offer(): (() => void) | null;
  /** Esc：小卡开着先收它，用掉了回 `true`。排在亮着的「加一块」「减一块」前面，手上正拖着的后面。 */
  escape(): boolean;
  /** 每一帧：小卡跟着那一点走。 */
  tick(): void;
  stop(): void;
}
export interface PickGateHost {
  desk: Pick<Desk, 'hand' | 'camera' | 'touch' | 'layers'>;
  chrome: Pick<Chrome, 'hint' | 'layout'>;
  content: HTMLElement;
  /** 自己挑文件时在浏览器里打开下载的地址；没有就只写名字。 */
  links?: Pick<LinksCapability, 'open'> | null;
  /** 正开着裁剪：缩在角上的那一条先收着，手机上裁竖长的图，它正好盖住左上角的把手。 */
  cropping?(): boolean;
  /** `way`、`offer` 变了：底边要跟着换。 */
  changed(): void;
  /** 测试换掉。 */
  card?: typeof createPickCard;
  patience?: number;
}

export function createPickGate({ desk, chrome, content, links = null, cropping = () => false, changed, card: make = createPickCard, patience = PATIENCE }: PickGateHost): PickGate {
  const { pick } = desk.layers;
  /** 小卡在哪：贴着那一点、底边上面、缩在角上、没有。 */
  let at: 'near' | 'low' | 'side' | null = null;
  /** 等着下好再补的那一下。 */
  let want: { p: Point; done(ready: boolean): void } | null = null;
  let declined = false;
  /** 模块说没有，可手上记着的是下好了：下一条事件来以前当没下。 */
  let missing = false;
  /** 按了 `下载`，还没听到它开始；`press`：第几回按。 */
  let asked = false;
  let press = 0;
  /** 接连几回「下好了」又说没有。 */
  let rounds = 0;
  /** 自己挑文件那一张：按进来时还差的几份。 */
  let owed: string[] | null = null;
  let sending = 0;
  let turn = 0;
  let said = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let silent: ReturnType<typeof setTimeout> | undefined;
  let told = '';
  /** 开着裁剪，角上那一条收着。 */
  let tucked = false;

  const state = () => (missing ? 'absent' : pick.now()?.state ?? null);
  const running = (): boolean => asked || state() === 'loading';
  const way = (): 'ready' | 'off' | 'ask' => (state() === 'ready' ? 'ready' : declined ? 'off' : 'ask');
  const card: PickCard = make({
    content, touch: desk.touch, low: () => chrome.layout.get().covered.bottom,
    start, close: decline, choose: (files) => void choose(files), byHand,
    outside() {
      if (at === 'low') aside();
    },
    visit: links && ((url) => void links.open({ kind: 'web', url }).then(({ notice }) => notice && chrome.hint(notice), (error: Error) => chrome.hint(error.message))),
  });

  function settle(ready: boolean): void {
    const one = want;
    want = null;
    clearTimeout(timer);
    one?.done(ready);
  }
  function leaveFiles(): void {
    owed = null;
    said = '';
    turn += 1; // 还没交的不交了
  }
  /** 人去做别的了：那一点不补；正在下的缩到角上，别的收掉。不算「先不下」。 */
  function aside(): void {
    leaveFiles();
    at = at && running() ? 'side' : null;
    settle(false);
    draw();
  }
  /** 叉掉、取消。 */
  function decline(): void {
    const stops = running();
    leaveFiles();
    declined = true;
    asked = false;
    clearTimeout(silent);
    at = null;
    settle(false);
    draw();
    if (stops) pick.stop().catch(() => {
      // 没停成：还在下就把那一小条放回来，照实给人看。
      if (at !== null || pick.now()?.state !== 'loading') return;
      at = 'side';
      draw();
    });
  }
  function start(): void {
    declined = false;
    asked = true;
    clearTimeout(silent);
    const mine = press += 1;
    draw();
    const over = (words: string): void => {
      if (!asked || mine !== press) return;
      asked = false;
      if (at === 'side') at = null;
      if (words) chrome.hint(words);
      draw();
    };
    pick.start().then(
      () => {
        if (asked && mine === press) silent = setTimeout(() => over(missing ? CANNOT : ''), patience);
      },
      (error: Error) => over(`没开始下：${error.message}`),
    );
  }
  function byHand(): void {
    owed = pick.now()!.files.filter(({ done }) => !done).map(({ name }) => name);
    said = '';
    draw();
  }
  async function choose(files: readonly File[]): Promise<void> {
    const mine = turn += 1;
    const wrong: string[] = [];
    let trouble = '';
    const say = (): void => {
      if (mine !== turn) return;
      said = [wrong.length ? `这不是要的文件：${wrong.join('、')}` : '', trouble].filter(Boolean).join('。');
      draw();
    };
    sending += 1;
    say();
    for (const file of files) {
      if (mine !== turn || trouble) break;
      if (!pick.now()!.files.some(({ size }) => size === file.size)) wrong.push(file.name);
      else await pick.file(file).catch((error: Error & { code?: string }) => {
        if (error.code === 'invalid' || error.code === 'too_large') wrong.push(file.name);
        else trouble = error.message;
      });
      say();
    }
    sending -= 1;
    draw();
  }

  function heard(): void {
    const now = pick.now()!;
    missing = false;
    if (now.state !== 'ready') rounds = 0;
    if (now.state !== 'absent') asked = false;
    if (now.state === 'loading') leaveFiles();
    if (now.state === 'ready') {
      leaveFiles();
      at = null;
      settle(true);
    } else if (want && at === null) near();
    else if (at === 'side' && !running()) {
      at = now.state === 'failed' && desk.hand.get().tool === 'area' ? 'low' : null;
      if (now.state === 'failed' && at === null) chrome.hint(`点选没下下来：${now.why?.message ?? ''}`);
    }
    draw();
  }
  function near(): void {
    clearTimeout(timer);
    at = 'near';
    chrome.hint('');
  }
  function draw(): void {
    const now = pick.now();
    const kind = state();
    if (at === null || now === null || kind === null || kind === 'ready' || (at === 'side' && (kind !== 'loading' || tucked))) card.show(null);
    else card.show({
      kind: at === 'side' ? 'side' : owed ? 'files' : kind, got: now.got, size: now.size, why: now.why?.message ?? '',
      files: owed ? now.files.filter(({ name }) => owed!.includes(name)) : [], busy: asked || sending > 0, said,
    });
    tick();
    const next = `${way()} ${offer() !== null}`;
    if (told === next) return;
    told = next;
    changed();
  }
  function low(): void {
    if (state() === 'loading') declined = false; // 正在下的，看着就是要
    leaveFiles();
    settle(false);
    at = 'low';
    chrome.hint('');
    draw();
  }
  const offer = (): (() => void) | null => (declined && state() !== 'ready' ? low : null);
  function tick(): void {
    if (at === 'near' || at === 'low') card.place(want && desk.camera.toScreen(want.p));
  }

  told = `${way()} ${offer() !== null}`;
  const offs = [
    pick.onChange(heard),
    desk.hand.subscribe(({ tool }) => {
      if (tool !== 'area' && (want || at === 'near' || at === 'low')) aside();
    }),
  ];
  return {
    way, offer,
    tick() {
      const now = cropping();
      if (now === tucked) return tick();
      tucked = now;
      draw();
    },
    wait: (p, signal) => new Promise((resolve) => {
      if (signal.aborted) return resolve(false);
      settle(false);
      leaveFiles();
      const gaveUp = (): void => {
        if (want === mine) aside();
      };
      const mine = { p, done(ready: boolean) {
        signal.removeEventListener('abort', gaveUp);
        resolve(ready);
      } };
      want = mine;
      signal.addEventListener('abort', gaveUp);
      const cannot = (): void => {
        chrome.hint(CANNOT);
        aside();
      };
      if (rounds >= 2) {
        rounds = 0;
        cannot();
      } else if (state() === 'ready') settle(true);
      else if (state() === null) timer = setTimeout(cannot, patience);
      else {
        near();
        draw();
      }
    }),
    gone() {
      rounds += 1;
      declined = false;
      missing = pick.now()?.state === 'ready';
      draw();
    },
    escape() {
      if (at !== 'near' && at !== 'low') return false;
      if (running()) aside();
      else decline();
      return true;
    },
    stop() {
      for (const off of offs) off();
      asked = false;
      clearTimeout(silent);
      leaveFiles();
      settle(false);
      at = null;
      card.stop();
    },
  };
}
