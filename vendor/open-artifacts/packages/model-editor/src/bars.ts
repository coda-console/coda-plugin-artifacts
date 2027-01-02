// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 接外框的几处：底边那一排、贴着选中的那一条、iPhone 上它头顶那行字、底边上方常驻的一句、时间条。都是「再看一遍」，变了才重交。 */
import type { Act, BarItem, Chrome, Groups, Rect, Rows } from '@openartifactsai/editor-kit/chrome';
import { modelOf, type ModelCode } from './host.ts';
import type { Mode } from './grips.ts';
import { MANY } from '@openartifactsai/editor-kit/chrome/icons';
import { BEFORE, CLIP, MOVE, PARTS, SIZE, TURN, VIEW } from './icons.ts';
import { swatches } from './one.tsx';
import type { ModelShown } from '@openartifactsai/runtime';
import type { Stage } from './stage.ts';
import { newTimeStrip, type TimeStrip } from '@openartifactsai/editor-kit/time';
import type { Part, World } from './world.ts';

/** 内容宽到这个数，底边的「视角」带字。 */
const ROOMY = 720;
/** 窄到这个数，时间条只留 ▶ 和杆，段名进 ＋。和 styles.css 里那条 350px 是同一个数。 */
const TIGHT = 351;
/** 放大一下、缩小一下是多少倍。 */
const STEP = 1.3;
/** 选中条离时间条、底边多高，屏幕上的。 */
const LOW = { timed: { mouse: 108, touch: 120 }, plain: { mouse: 60, touch: 68 } };
/** iPhone 左下有「请助手做」时，时间条升到它上面那一排（editor-kit 的 time/time.css）：高出这么多。 */
const LIFT = 54;

/** 「看原来的」按一下（键盘、＋ 里点的）亮多久；松了手以后跟着来的那一下点击不算。 */
const GLANCE = { ms: 1500, after: 700 };
const KINDS = [['move', '挪', MOVE], ['turn', '转', TURN], ['size', '大小', SIZE]] as const;

/** 件数超了线：能说，不能一件一件动。 */
export const OVER = '零件太多，这里只能指着整个模型说';
/** 画不准的那几样怎么说。 */
const LACKS: Record<string, string> = { 玻璃: '是玻璃', 清漆: '带清漆', 反光: '会反光' };

/** 现在什么色（几件不一样的 `null`），和换不了色时为什么（和「这一件」里写的是同一句）。没有料可换的没有这一样。 */
export interface Colored { now: string | null; why: string | null }
/** 「颜色」那一颗上的色点；几件颜色不一样的是一圈几种色。 */
export const colorIcon = (now: string | null): { swatch: string } => ({ swatch: now ?? 'conic-gradient(#c8372d,#d9a441,#2f7d57,#2f62b5,#c8372d)' });
export const colorRows = (now: () => Colored | undefined, pick: (color: string) => void): Rows => [[{ kind: 'swatches', id: 'colors', label: '颜色', value: now()?.now ?? null, options: swatches(now()?.now ?? null), pick }]];

export interface BarsHost {
  chrome: Chrome;
  content: HTMLElement;
  stage: Stage;
  code: ModelCode;
  touch: boolean;
  /** 选着的几件，和大一圈按过几次：按过几次就有几颗可退。 */
  chosen(): readonly Part[];
  below(): number;
  /** 正在一处一处加减（「多选」开着）。 */
  adding(): boolean;
  /** `多选`：开着的再按收掉。 */
  many(): void;
  /** `零件`：清单开着的收起，收着的打开。 */
  parts(): void;
  /** 正框着时框到几件；没在框是 `null`。 */
  boxed(): number | null;
  /** 看法是借来的时候放着的自己那一份；`goBack` 拿回去。 */
  borrowed(): { turned: boolean } | null;
  goBack(): void;
  /** 眼前藏着、只看着的。 */
  shown(): ModelShown;
  setShown(shown: ModelShown): void;
  showAll(): void;
  bigger(): void;
  smaller(): void;
  say(): void;
  /** 「请助手做」那张卡片：开着没有，开、收，现在为什么不能开。 */
  ask: { on(): boolean; toggle(): void; refusal(): string | null };
  /** 能不能改：眼前是现在这一份，而且写得回去。 */
  mayEdit(): boolean;
  hand: {
    steps(): { undo: boolean; redo: boolean }; undo(): void; redo(): void;
    /** 改过没有，和按没按着「看原来的」。 */
    edited(): boolean; peeking(): boolean; peek(on: boolean): void;
    /** 正挪着、转着、改着大小；没在动是 `null`。 */
    mode(): Mode | null; start(mode: Mode): void; done(): void;
    /** 手指的设备上，底边那一条上面写的那一句。 */
    said(): string;
    color(): Colored | undefined; paint(color: string): void;
  };
  /** 看着旧版本，或者什么也没摆出来。 */
  resting(): boolean;
  /** 正写着、正开着一条批注。 */
  talking(): boolean;
  /** 看得见的标记占着哪儿：选中条别压着。 */
  pins(): Rect[];
  /** 开着的、停在这一段某一刻的批注。 */
  dots(clip: string): { id: string; time: number }[];
  open(thread: string): void;
}
export interface Bars {
  /** 手上的、外框的变了：再看一遍。 */
  draw(): void;
  /** 每一帧：跟着画面和时刻走的。 */
  tick(): void;
  /** 按一下「看原来的」：亮一会儿自己回来。按住的那种由这里听。 */
  glance(): void;
  /** 眼前这份会动，底下给时间条留着地方：它一时让开也算，不然画面会跟着跳。 */
  timed(): boolean;
  /** 时间条为了左下那颗「请助手做」升高了多少。 */
  lifted(): number;
  /** 露着的时间条占着页面的哪儿；没有、正让开的是空的。 */
  strip(): Rect[];
  stop(): void;
}

export function connectBars(host: BarsHost): Bars {
  const { chrome, content, stage, code, touch, chosen, below, adding, resting, talking, hand } = host;
  /** 正好选着的那一件。 */
  const single = (): Part | null => {
    const all = chosen();
    return all.length === 1 ? all[0]! : null;
  };
  const act = (id: string, label: string, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...more });

  const low = document.createElement('div');
  low.className = `ca-chrome td-low${touch ? ' cc-touch' : ''}`;
  const line = document.createElement('div');
  line.className = 'td-said';
  line.hidden = true;
  low.append(line);
  content.append(low);

  /* ---- 看原来的：按住才看 ---- */

  let pressed: number | null = null;
  let [after, glancing] = [-Infinity, 0];
  const down = (event: PointerEvent): void => {
    if (pressed !== null || event.button !== 0 || !hand.edited() || !event.composedPath().some((node) => (node as HTMLElement).dataset?.['id'] === 'before')) return;
    clearTimeout(glancing);
    pressed = event.pointerId;
    hand.peek(true);
  };
  const up = (event: PointerEvent): void => {
    if (pressed !== event.pointerId) return;
    pressed = null;
    after = performance.now();
    hand.peek(false);
  };
  const lost = (): void => {
    pressed = null;
    hand.peek(false);
  };
  function glance(): void {
    if (pressed !== null || performance.now() - after < GLANCE.after) return;
    clearTimeout(glancing);
    hand.peek(true);
    glancing = window.setTimeout(() => hand.peek(false), GLANCE.ms);
  }
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('blur', lost);
  const back = (): [Act, Act] => {
    const { undo, redo } = hand.steps();
    return [act('undo', '撤销', hand.undo, { icon: 'undo', keys: '⌘Z', disabled: !undo }), act('redo', '重做', hand.redo, { icon: 'redo', keys: '⇧⌘Z', disabled: !redo })];
  };
  const before = (text: boolean): Act => act('before', '看原来的', glance, { icon: BEFORE, text, on: hand.peeking(), disabled: !hand.edited(), goto: touch });
  const ladder = (): Act[] => {
    const part = single();
    return [...(part?.up ? [act('bigger', '大一圈', host.bigger)] : []), ...(part && below() > 0 ? [act('smaller', '小一圈', host.smaller)] : [])];
  };

  /* ---- 哪一段 ---- */

  const clips = (): World['model']['clips'] => stage.world()?.model.clips ?? [];
  const clipRows = (): Rows => clips().map((_, n) => [act(`clip-${n}`, code.view.clipKey(clips(), n), () => {
    stage.choose(n);
    stage.seek(0);
  }, { on: n === stage.clip(), goto: true })]);
  let strip: TimeStrip | null = null;
  const timed = (): boolean => clips().length > 0;

  /* ---- 底边 ---- */

  const viewRows = (): Rows => code.view.VIEWS.map(({ words: [label], yaw, pitch }, n) => [act(`view-${n}`, label!, () => stage.lookFrom(yaw, pitch), { goto: true })]);
  let given = '';
  function bottom(): void {
    const big = !touch && content.clientWidth >= ROOMY;
    const many = touch && clips().length > 1 && content.clientWidth < TIGHT;
    const name = many ? code.view.clipKey(clips(), stage.clip()) : '';
    const on = adding();
    const edit = !resting();
    const listed = chrome.state.get().block === 'layers';
    const mode = resting() ? null : hand.mode();
    const now = JSON.stringify([big, name, on, edit, listed, mode, mode && ladder().map(({ id }) => id), hand.steps(), hand.edited(), hand.peeking(), host.ask.on(), host.ask.refusal()]);
    if (now === given) return;
    given = now;
    const views: BarItem = { kind: 'open', id: 'view', label: '视角', icon: VIEW, text: big, rows: viewRows, again: true };
    const picking: BarItem[] = edit ? [
      act('multi', '多选', host.many, { icon: MANY, tool: true, on, goto: true, text: big }),
      act('layers', '零件', host.parts, { icon: PARTS, on: listed, text: big || touch }),
    ] : [];
    if (mode) {
      const kinds = KINDS.map(([id, label, icon]) => act(id, label, () => hand.start(id), { on: mode === id, ...(touch ? {} : { icon, text: true }) }));
      const steps = ladder();
      chrome.phoneMode({ both: true, groups: [kinds, ...(steps.length > 0 ? [steps] : []), ...(touch ? [] : [[...back(), before(big)]])], ...(touch ? { back: back() } : {}), done: hand.done });
    } else chrome.phoneMode(null);
    const editing: BarItem[][] = edit ? [[...back(), before(big)]] : [];
    chrome.bottom({ phone: 'add', ...(edit ? { ask: { on: host.ask.on(), toggle: host.ask.toggle, why: host.ask.refusal() } } : {}), groups: [picking, ...editing, touch
      ? [views, ...(many ? [{ kind: 'open', id: 'clip', label: name, icon: CLIP, rows: clipRows, again: true } as const] : []), act('fit', '看全部', stage.fit, { icon: 'fit', goto: true })]
      : [views, { ...act('out', '缩小', () => stage.zoom(STEP), { icon: 'zoom-out' }), wide: true }, act('fit', '看全部', stage.fit, { icon: 'fit' }), { ...act('in', '放大', () => stage.zoom(1 / STEP), { icon: 'zoom-in' }), wide: true }]] });
  }

  /* ---- 选中条 ---- */

  const lifted = (): number => (touch && timed() && host.mayEdit() ? LIFT : 0);
  const clear = (): number => (timed() ? LOW.timed : LOW.plain)[touch ? 'touch' : 'mouse'] + lifted();
  /** iPhone 上选中条固定在底边：转着看时东西一直换地方，贴着它条会跟着跳。 */
  const foot = (): Rect => {
    const { right, bottom: end } = content.getBoundingClientRect();
    return { x: right - 20, y: end - clear(), w: 8, h: 1 };
  };
  /** 选着的几件在屏幕上一起占的那一块。 */
  const around = (): [number, number, number, number] | null => {
    const boxes = chosen().flatMap((part) => (stage.frame(part) ? [stage.frame(part)!] : []));
    if (boxes.length === 0) return null;
    return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  };
  const beside = (): Rect | null => {
    const box = around();
    if (!box) return null;
    const { x, y } = content.getBoundingClientRect();
    const [left, top, right, end] = [Math.max(4, box[0]), Math.max(44, box[1]), Math.min(stage.eye.w - 4, box[2]), Math.min(stage.eye.h - clear(), box[3])];
    return right <= left || end <= top ? null : { x: x + left, y: y + top, w: right - left, h: end - top };
  };
  /** 选中条写的那一句：一件写整条路，几件写几件。 */
  const what = (all: readonly Part[]): string => (all.length === 1 ? all[0]!.path : `已选 ${all.length} 件`);
  let told = '';
  function selection(): void {
    const all = chosen();
    // 「多选」开着时底下换成加减的那一条，这一条不摆。
    const shown = all.length > 0 && !adding() && !resting() && !stage.gliding() && hand.mode() === null && host.boxed() === null && !(touch && (chrome.state.get().block !== null || host.ask.on()));
    const now = shown ? JSON.stringify([all.map((part) => part.id), what(all), below(), host.mayEdit(), hand.color()]) : '';
    if (now === told) return;
    told = now;
    if (!shown) return chrome.selection(null);
    const steps = ladder();
    const color = hand.color();
    const change: Groups[number] = !host.mayEdit() ? [] : [act('move', '挪', () => hand.start('move'), { goto: true }), ...(color === undefined ? [] : [{
      kind: 'open', id: 'color', label: '颜色', text: true, away: true, icon: colorIcon(color.now),
      rows: () => colorRows(hand.color, hand.paint),
      // 换不了的照样有这一颗：点了在原地说为什么，不打开色块。
      ...(color.why === null ? {} : { toggleOff: () => chrome.hint(color.why!) }),
    } satisfies BarItem])];
    chrome.selection({ rect: touch ? foot : beside, tools: [...(touch ? [] : [[act('what', what(all), () => {}, { still: true })]]), ...(steps.length > 0 ? [steps] : []), ...(change.length > 0 ? [change] : [])], say: host.say, marks: touch ? () => [] : host.pins });
  }

  /* ---- 底边上方的一句 ---- */

  let dismissed = '';
  let noted = '';
  function notice(): void {
    const world = stage.world();
    const model = world && modelOf(world.table);
    const bad = world?.leaves.filter(({ lacks }) => lacks.length > 0) ?? [];
    const kinds = [...new Set(bad.flatMap(({ lacks }) => lacks))].map((lack) => LACKS[lack] ?? lack).join('或');
    const about = !model || dismissed === model.src ? '' : model.over ? OVER : bad.length > 0 ? `有 ${bad.length} 件${kinds}，这里画得不太准` : '';
    const { hidden, solo } = host.shown();
    const away = host.borrowed();
    const now = JSON.stringify([resting(), away && away.turned, hidden.length, solo.length, about]);
    if (now === noted) return;
    noted = now;
    if (resting()) chrome.notice(null);
    else if (away) {
      chrome.notice({ text: away.turned ? '转到了说这句话时的角度' : '停到了说这句话的那一刻', act: act('go-back', '回刚才的视角', host.goBack) });
    } else if (solo.length > 0 || hidden.length > 0) {
      chrome.notice({ text: solo.length > 0 ? `只看着 ${solo.length} 件` : `藏着 ${hidden.length} 件`, act: act('show-all', '全露出来', host.showAll) });
    } else chrome.notice(about === '' ? null : { text: about, act: act('told', '知道了', () => {
      dismissed = model!.src;
      notice();
    }) });
  }
  /* ---- 时间条、那行字 ---- */

  function time(): void {
    const world = stage.world();
    const clip = clips()[stage.clip()];
    if (clip && !strip) strip = newTimeStrip({
      into: low, touch, open: host.open,
      toggle: () => stage.play(!stage.playing()),
      menu(at) {
        if (chrome.state.get().layer === 'menu') chrome.close();
        else chrome.menu(at, clipRows);
      },
      seek(to) {
        stage.play(false);
        stage.seek(to);
        draw();
      },
    });
    if (!strip) return;
    const { block, tucked } = chrome.state.get();
    // 别的东西占着底下时让开；人把整套收起来了，它也收。
    strip.box.hidden = !clip || !world || resting() || tucked || (touch && (block !== null || talking() || hand.mode() !== null));
    if (!clip) return;
    const id = code.view.clipKey(clips(), stage.clip());
    strip.draw({ id, label: id, long: clip.long, many: clips().length > 1, time: stage.time(), playing: stage.playing(), dots: host.dots(id) });
  }
  function words(): void {
    // 正框着时这一行写框到几件；一件也没有时写要怎么框。
    const boxed = touch ? host.boxed() : null;
    const all = touch && !resting() && !talking() && !adding() && chrome.state.get().block === null ? chosen() : [];
    const said = touch && !resting() && hand.mode() !== null ? hand.said() : '';
    line.hidden = boxed === null && all.length === 0 && said === '';
    if (line.hidden) return;
    const text = said !== '' ? said : boxed === null ? what(all) : boxed > 0 ? `框到 ${boxed} 件` : '整件在框里才算';
    if (line.textContent !== text) line.textContent = text;
    const bar = document.querySelector(said !== '' ? '.ca-chrome .cc-undo:not([hidden])' : '.ca-chrome .cc-pop:not([hidden])');
    line.style.bottom = `${bar ? content.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 5 : clear() + 44}px`;
  }

  /** 底中的话让到时间条、选中条上面那行字的上面去。 */
  function raise(): void {
    const tops = [strip?.box, line].flatMap((box) => (box && !box.hidden ? [box.getBoundingClientRect().top] : []));
    chrome.raise(tops.length > 0 ? window.innerHeight - Math.min(...tops) : 0);
  }

  function draw(): void {
    bottom();
    selection();
    notice();
    time();
    raise();
  }
  return {
    draw, timed, lifted, glance,
    strip() {
      if (!strip || strip.box.hidden) return [];
      const { x, y, width: w, height: h } = strip.box.getBoundingClientRect();
      return [{ x, y, w, h }];
    },
    tick() {
      time();
      words();
      raise();
    },
    stop() {
      clearTimeout(glancing);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', lost);
      strip?.stop();
      low.remove();
      chrome.raise(0);
    },
  };
}
