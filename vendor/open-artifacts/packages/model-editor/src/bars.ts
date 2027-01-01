// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 接外框的几处：底边那一排、贴着选中的那一条、iPhone 上它头顶那行字、底边上方常驻的一句、时间条。都是「再看一遍」，变了才重交。 */
import type { Act, BarItem, Chrome, Rect, Rows } from '@openartifactsai/editor-kit/chrome';
import { modelOf, type ModelCode } from './host.ts';
import { CLIP, VIEW } from './icons.ts';
import type { Turn } from './eye.ts';
import type { Stage } from './stage.ts';
import { newTimeStrip, type TimeStrip } from './time.ts';
import type { Part, World } from './world.ts';

/** 内容宽到这个数，底边的「视角」带字。 */
const ROOMY = 720;
/** 窄到这个数，时间条只留 ▶ 和杆，段名进 ＋。和 styles.css 里那条 350px 是同一个数。 */
const TIGHT = 351;
/** 放大一下、缩小一下是多少倍。 */
const STEP = 1.3;
/** 选中条离时间条、底边多高，屏幕上的。 */
const LOW = { timed: { mouse: 108, touch: 120 }, plain: { mouse: 60, touch: 68 } };

/** 画不准的那几样怎么说。 */
const LACKS: Record<string, string> = { 玻璃: '是玻璃', 清漆: '带清漆', 反光: '会反光' };

export interface BarsHost {
  chrome: Chrome;
  content: HTMLElement;
  stage: Stage;
  code: ModelCode;
  touch: boolean;
  /** 手上选中的，和它下面的几层：`大一圈` 按过几次就有几颗可退。 */
  picked(): Part | null;
  below(): number;
  bigger(): void;
  smaller(): void;
  say(): void;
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
  /** 眼前这份会动，底下给时间条留着地方：它一时让开也算，不然画面会跟着跳。 */
  timed(): boolean;
  /** 点标记被转走了：给一颗回去的。`null` 收掉。 */
  from(turn: Turn | null): void;
  stop(): void;
}

export function connectBars(host: BarsHost): Bars {
  const { chrome, content, stage, code, touch, picked, below, resting, talking } = host;
  const act = (id: string, label: string, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, run, ...more });

  const low = document.createElement('div');
  low.className = `ca-chrome td-low${touch ? ' cc-touch' : ''}`;
  const line = document.createElement('div');
  line.className = 'td-said';
  line.hidden = true;
  low.append(line);
  content.append(low);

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
    const now = JSON.stringify([big, name]);
    if (now === given) return;
    given = now;
    const views: BarItem = { kind: 'open', id: 'view', label: '视角', icon: VIEW, text: big, rows: viewRows, again: true };
    chrome.bottom({ phone: 'add', groups: [touch
      ? [views, ...(many ? [{ kind: 'open', id: 'clip', label: name, icon: CLIP, rows: clipRows, again: true } as const] : []), act('fit', '看全部', stage.fit, { icon: 'fit', goto: true })]
      : [views, { ...act('out', '缩小', () => stage.zoom(STEP), { icon: 'zoom-out' }), wide: true }, act('fit', '看全部', stage.fit, { icon: 'fit' }), { ...act('in', '放大', () => stage.zoom(1 / STEP), { icon: 'zoom-in' }), wide: true }]] });
  }

  /* ---- 选中条 ---- */

  const clear = (): number => (timed() ? LOW.timed : LOW.plain)[touch ? 'touch' : 'mouse'];
  /** iPhone 上选中条固定在底边：转着看时东西一直换地方，贴着它条会跟着跳。 */
  const foot = (): Rect => {
    const { right, bottom: end } = content.getBoundingClientRect();
    return { x: right - 20, y: end - clear(), w: 8, h: 1 };
  };
  const beside = (): Rect | null => {
    const part = picked();
    const box = part && stage.frame(part);
    if (!box) return null;
    const { x, y } = content.getBoundingClientRect();
    const [left, top, right, end] = [Math.max(4, box[0]), Math.max(44, box[1]), Math.min(stage.eye.w - 4, box[2]), Math.min(stage.eye.h - clear(), box[3])];
    return right <= left || end <= top ? null : { x: x + left, y: y + top, w: right - left, h: end - top };
  };
  let chosen = '';
  function selection(): void {
    const part = picked();
    const shown = part !== null && !resting() && !stage.gliding() && !(touch && chrome.state.get().block !== null);
    const now = shown ? JSON.stringify([part.id, part.path, below()]) : '';
    if (now === chosen) return;
    chosen = now;
    if (!shown) return chrome.selection(null);
    const steps = [...(part.up ? [act('bigger', '大一圈', host.bigger)] : []), ...(below() > 0 ? [act('smaller', '小一圈', host.smaller)] : [])];
    chrome.selection({ rect: touch ? foot : beside, tools: [...(touch ? [] : [[act('what', part.path, () => {}, { still: true })]]), ...(steps.length > 0 ? [steps] : [])], say: host.say, marks: touch ? () => [] : host.pins });
  }

  /* ---- 底边上方的一句 ---- */

  let back: Turn | null = null;
  let told = '';
  let noted = '';
  function notice(): void {
    const world = stage.world();
    const model = world && modelOf(world.table);
    const bad = world?.leaves.filter(({ lacks }) => lacks.length > 0) ?? [];
    const kinds = [...new Set(bad.flatMap(({ lacks }) => lacks))].map((lack) => LACKS[lack] ?? lack).join('或');
    const about = !model || told === model.src ? '' : model.over ? '零件太多，这里只能指着整个模型说' : bad.length > 0 ? `有 ${bad.length} 件${kinds}，这里画得不太准` : '';
    const now = JSON.stringify([resting(), back !== null, about]);
    if (now === noted) return;
    noted = now;
    if (resting()) chrome.notice(null);
    else if (back) {
      const to = back;
      chrome.notice({ text: '转到了说这句话时的角度', act: act('go-back', '回刚才的视角', () => {
        from(null);
        stage.hold();
        stage.go(to);
      }) });
    } else chrome.notice(about === '' ? null : { text: about, act: act('told', '知道了', () => {
      told = model!.src;
      notice();
    }) });
  }
  function from(turn: Turn | null): void {
    back = turn;
    noted = '';
    notice();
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
    strip.box.hidden = !clip || !world || resting() || tucked || (touch && (block !== null || talking()));
    if (!clip) return;
    const id = code.view.clipKey(clips(), stage.clip());
    strip.draw({ id, label: id, long: clip.long, many: clips().length > 1, time: stage.time(), playing: stage.playing(), dots: host.dots(id) });
  }
  function words(): void {
    const part = touch && !resting() && !talking() && chrome.state.get().block === null ? picked() : null;
    line.hidden = part === null;
    if (!part) return;
    if (line.textContent !== part.path) line.textContent = part.path;
    const bar = document.querySelector('.ca-chrome .cc-pop:not([hidden])');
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
    draw, timed, from,
    tick() {
      time();
      words();
      raise();
    },
    stop() {
      strip?.stop();
      low.remove();
      chrome.raise(0);
    },
  };
}
