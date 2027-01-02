// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 接外框的几处：底边那一排（连撤销、重做）、挪的时候换上的那一条、贴着圈着的那一条、iPhone 上它头顶那行字、底边上方常驻的一句、时间条。都是「再看一遍」，变了才重交；播到哪、循环、独听问宿主，这里不记。 */
import type { Act, BarItem, Chrome, Icon, Mount, Rect } from '@openartifactsai/editor-kit/chrome';
import type { TracksCapability } from '@openartifactsai/runtime';
import { MANY } from '@openartifactsai/editor-kit/chrome/icons';
import { newTimeStrip, type TimeStrip } from '@openartifactsai/editor-kit/time';
import type { Grid } from './grid.ts';
import type { Score } from './score.ts';

/** 放大一下、缩小一下是多少倍。 */
const STEP = 1.5;
/** 内容宽到这个数，底边的「多选」带字。 */
const ROOMY = 720;
/** 选中条离底边多高：时间条上面。 */
const LOW = { mouse: 108, touch: 120 };
/** iPhone 左下有「请助手做」时，时间条升到它上面那一排（editor-kit 的 time/time.css）：高出这么多。 */
const LIFT = 54;

/** 圈着的说给选中条：叫什么，能循环还是能独听、正开着没有；几处时两样都没有。 */
export interface Chosen {
  name: string; loop?: boolean; solo?: boolean;
  /** 圈着一段：剪了以后怎么样。`why`：现在动不了，为什么。 */
  cut?: { leaves: 'closed' | 'lanes' | 'gap'; why?: string };
  /** 整条轨：静音着没有、音量；`why` 同上。 */
  mute?: { on: boolean; why?: string };
  volume?: { why?: string };
}
/** 只写字、没有图标的那一颗。 */
const BARE = undefined as unknown as Icon;
/** 剪了以后怎么样，钮上写明。iPhone 短写。 */
const CUT = { closed: ['剪掉，后面往前合', '剪掉合拢'], lanes: ['剪掉，这几条轨留空', '剪掉留空'], gap: ['剪掉，这里留空', '剪掉留空'] } as const;
export interface BarsHost {
  chrome: Chrome;
  content: HTMLElement;
  touch: boolean;
  tracks: TracksCapability;
  score(): Score;
  play(): void;
  seek(at: number): void;
  zoom(by: number): void;
  all(): void;
  chosen(): Chosen | null;
  /** 圈着的露在哪，内容里的坐标。 */
  box(): { x: number; y: number; w: number; h: number } | null;
  /** 正圈着的那一段怎么说；没在圈是 `null`。 */
  marking(): string | null;
  /** 循环着、只听着什么；都没有是空串。 */
  heard(): string;
  free(): void;
  loop(): void;
  solo(): void;
  cut(): void;
  move(): void;
  mute(): void;
  /** 音量那一条挂上去。 */
  fader: Mount;
  hint(text: string): void;
  /** 能不能改：单条录音、只能看的没有撤销重做。 */
  mayEdit(): boolean;
  undo(): void;
  redo(): void;
  /** 正挪着：写哪一句。没在挪是 `null`。 */
  moving(): string | null;
  stopMoving(): void;
  /** 看旧版时开着「和现在比」：差在哪一句，和换到另一版听的那一颗；没开是 `null`。 */
  comparing(): { text: string; label: string } | null;
  flip(): void;
  /** 没撤成：为什么，和带人去看占着的那一处。 */
  stuck(): { text: string; look?: () => void } | null;
  say(): void;
  many(): void;
  /** 底边那颗「请助手做」：开着没有、点了做什么、为什么用不了。 */
  ask: { on(): boolean; toggle(): void; refusal(): string | null };
  adding(): boolean;
  /** 批注、留话框、「请助手做」有一张开着。 */
  talking(): boolean;
  /** 看着旧版本。 */
  resting(): boolean;
  pins(): Rect[];
}
export interface Bars { /** 手上的、外框的变了：再看一遍。 */ draw(): void; /** 每一帧：时间条、那行字跟着走。 */ tick(): void; /** 底边那几条比平时高出多少。 */ lifted(): number; /** 露着的时间条占着页面的哪儿；没有、正让开的是空的。 */ strip(): Rect[]; stop(): void }

/** 这一刻怎么说：工程是第几小节第几拍，单条录音是几分几秒。 */
export function momentWords(grid: Grid, at: number, length: number, short: boolean): { shown: string; spoken: string } {
  if (!grid.beaten) {
    const [now, all] = [grid.clock(at), grid.clock(length)];
    return { shown: short ? now : `${now} / ${all}`, spoken: `${now}，共 ${all}` };
  }
  const [bar, beat] = [grid.bar(at), grid.beatIn(at)];
  return { shown: short ? `${bar} 小节 ${beat} 拍` : `第 ${bar} 小节第 ${beat} 拍 / ${grid.bars} 小节`, spoken: `第 ${bar} 小节第 ${beat} 拍，共 ${grid.bars} 小节` };
}

/** 几小句之间才换行：「多了 1 段」不从中间断开。 */
const whole = (text: string): string => text.split('　').map((one) => [...one.replaceAll(' ', '\u00a0')].join('\u2060')).join('　');

/** 一样的不重交。 */
function changes(): (next: unknown) => boolean {
  let was = '';
  return (next) => {
    const now = JSON.stringify(next);
    const other = now !== was;
    was = now;
    return other;
  };
}

export function connectBars(host: BarsHost): Bars {
  const { chrome, content, touch, tracks, score } = host;
  const low = document.createElement('div');
  low.className = `ca-chrome td-low${touch ? ' cc-touch' : ''}`;
  const line = document.createElement('div');
  line.className = 'td-said';
  line.hidden = true;
  low.append(line);
  content.append(low);
  const act = (id: string, label: string, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...more });
  const strip: TimeStrip = newTimeStrip({
    into: low, touch, toggle: host.play, menu() {}, open() {},
    // 时间条只认秒：杆是整首的几成，和轨上的坐标没关系。
    seek: (seconds) => host.seek(score().grid.at(seconds)),
    words: (seconds) => momentWords(score().grid, score().grid.at(seconds), score().length, touch),
  });

  const [bottomed, selected, noted] = [changes(), changes(), changes()];
  function bottom(): void {
    const big = !touch && content.clientWidth >= ROOMY;
    const [on, edit] = [host.adding(), !host.resting()];
    const may = edit && host.mayEdit();
    const moving = host.moving() !== null;
    const { undo, redo } = tracks.steps();
    const ask = edit ? { on: host.ask.on(), why: host.ask.refusal() } : null;
    if (!bottomed([big, on, edit, may, moving, undo !== null, redo !== null, ask])) return;
    chrome.phoneMode(moving ? { groups: [[act('how', touch ? '拖到哪，就放到哪' : '拖到哪，就放到哪；Esc 取消', () => {}, { still: true })]], cancel: host.stopMoving, both: true } : null);
    chrome.bottom({ phone: 'add', ...(ask ? { ask: { ...ask, toggle: host.ask.toggle } } : {}), groups: [
      ...(edit ? [[act('multi', '多选', host.many, { icon: MANY, tool: true, on, goto: true, text: big })]] : []),
      ...(may ? [[
        act('undo', '撤销', host.undo, { icon: 'undo', keys: '⌘Z', goto: touch, disabled: undo === null }),
        act('redo', '重做', host.redo, { icon: 'redo', keys: '⇧⌘Z', goto: touch, disabled: redo === null }),
      ]] : []),
      [
        ...(touch ? [] : [{ ...act('out', '缩小', () => host.zoom(1 / STEP), { icon: 'zoom-out' }), wide: true }]),
        act('fit', '看全部', host.all, { icon: 'fit', goto: true }),
        ...(touch ? [] : [{ ...act('in', '放大', () => host.zoom(STEP), { icon: 'zoom-in' }), wide: true }]),
      ],
    ] });
  }

  const lifted = (): number => (touch && !host.resting() ? LIFT : 0);
  /** iPhone 上固定在时间条上面，不挡手。 */
  const foot = (): Rect => {
    const { right, bottom: end } = content.getBoundingClientRect();
    return { x: right - 20, y: end - LOW.touch - lifted(), w: 8, h: 1 };
  };
  const beside = (): Rect | null => {
    const box = host.box();
    if (!box) return null;
    const { x, y, height } = content.getBoundingClientRect();
    const end = Math.min(box.y + box.h, height - LOW.mouse);
    return end <= box.y ? null : { x: x + box.x, y: y + box.y, w: box.w, h: end - box.y };
  };
  function selection(): void {
    const one = host.chosen();
    // 「多选」开着时底下换成加减的那一条，这一条不摆。
    const shown = one && !host.adding() && host.marking() === null && host.moving() === null && !(touch && (chrome.state.get().block !== null || host.ask.on())) ? one : null;
    if (!selected(shown)) return;
    if (!shown) return chrome.selection(null);
    const listen = shown.loop !== undefined ? [act('loop', '循环', host.loop, { on: shown.loop })] : shown.solo !== undefined ? [act('solo', '独听', host.solo, { on: shown.solo })] : [];
    // 动不了的照样有这一颗：Mac 上灰着，停一停看得到为什么；手机上没有停一停，点了说。
    const able = (id: string, label: string, run: () => void, why: string | undefined, more: Partial<Act> = {}): Act => act(id, label, why !== undefined && touch ? () => host.hint(why) : run, { ...more, ...(why !== undefined && !touch ? { disabled: why } : {}) });
    const { cut, mute, volume } = shown;
    const change: BarItem[] = [
      ...(cut ? [able('cut', CUT[cut.leaves][touch ? 1 : 0], host.cut, cut.why), able('move', '挪', host.move, cut.why)] : []),
      ...(mute ? [able('mute', '静音', host.mute, mute.why, { on: mute.on })] : []),
      ...(volume?.why !== undefined ? [able('volume', '音量', () => {}, volume.why)] : []),
      ...(volume && volume.why === undefined ? [{ kind: 'open', id: 'volume', label: '音量', icon: BARE, text: true, away: true, rows: () => [[{ kind: 'custom', id: 'fader', mount: host.fader }]] } satisfies BarItem] : []),
    ];
    chrome.selection({
      rect: touch ? foot : beside, marks: touch ? () => [] : host.pins, say: host.say, again: host.many,
      tools: [...(touch ? [] : [[act('what', shown.name, () => {}, { still: true })]]), ...(listen.length + change.length > 0 ? [[...listen, ...change]] : [])],
    });
  }
  function notice(): void {
    const comparing = host.comparing();
    const stuck = host.stuck();
    const text = host.heard();
    const { loop, solo } = tracks.state();
    if (!noted([comparing, stuck?.text, text])) return;
    if (comparing) return chrome.notice({ text: whole(comparing.text), act: act('flip', comparing.label, host.flip) });
    if (stuck) return chrome.notice({ text: stuck.text, ...(stuck.look ? { act: act('look', '看看', stuck.look) } : {}) });
    chrome.notice(text === '' ? null : { text, act: act('free', loop && solo.length > 0 ? '都放开' : '放开', host.free) });
  }
  function words(): void {
    const marking = host.marking();
    const moving = host.moving();
    const text = moving !== null ? moving : !touch ? null : marking ?? (!host.talking() && !host.adding() && chrome.state.get().block === null ? host.chosen()?.name ?? null : null);
    line.hidden = text === null;
    if (text === null) return;
    if (line.textContent !== text) line.textContent = text;
    const bar = document.querySelector(moving !== null ? '.ca-chrome .cc-undo:not([hidden])' : '.ca-chrome .cc-pop:not([hidden])');
    line.style.bottom = `${bar ? content.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 5 : LOW[touch ? 'touch' : 'mouse'] + lifted() + 44}px`;
  }
  function tick(): void {
    const { at, playing } = tracks.state();
    const { grid, length } = score();
    const { block, tucked } = chrome.state.get();
    low.toggleAttribute('data-old', host.resting());
    // 手机上「调整」的抽屉开着时时间条让到它上面：挑方案就是听着挑。别的几块开着时收起来。
    const over = touch && block === 'tune' && !host.talking() && !host.adding() && host.moving() === null;
    const { dock, covered } = chrome.layout.get();
    low.toggleAttribute('data-tune', over && dock === 'bottom');
    if (over) low.style.setProperty('--ms-drawer', `${covered.bottom}px`);
    strip.box.hidden = tucked || (touch && !over && (block !== null || host.talking() || host.adding() || host.moving() !== null));
    strip.draw({ id: 'all', label: '', long: grid.seconds(length), many: false, time: grid.seconds(at), playing, dots: [] });
    words();
    const tops = [strip.box, line].flatMap((box) => (box.hidden ? [] : [box.getBoundingClientRect().top]));
    chrome.raise(tops.length > 0 ? window.innerHeight - Math.min(...tops) : 0);
  }
  return {
    draw() {
      bottom();
      selection();
      notice();
    },
    tick, lifted,
    strip() {
      if (strip.box.hidden) return [];
      const { x, y, width: w, height: h } = strip.box.getBoundingClientRect();
      return [{ x, y, w, h }];
    },
    stop() {
      strip.stop();
      low.remove();
      chrome.raise(0);
    },
  };
}
