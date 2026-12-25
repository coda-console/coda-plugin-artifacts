// 已修改（Coda Artifacts）：新增文件。人在外框的输入框里写着字时，键盘不让网页拿走。见 vendor/open-artifacts/CHANGES.md。
/**
 * 整页打开的网页随时能拿键盘（和卡片不一样，那边见 `keyboard.ts`）。只有一种时候不行：人正在外框的输入框里写（留话、回复、面板里填值），
 * 网页的脚本叫一声 `focus()`，后面的字就打进网页里了。框的 `inert` 拦不住它，只在外面放回又一定丢字（两种浏览器都量过），所以分两层：
 * - 开始写就告诉框里的手，写完再告诉一声：这中间网页叫 `focus()`、`select()` 不起作用（`inside.ts`）。平常的网页到这里就完了，一失焦就抢回去的终端、游戏也是。
 * - 绕过了手的（反复点 `label`、开 `dialog`）、手还没听到时抢先的：每帧看一眼，拿走了就放回。放回也会丢一两个字，所以短时间里抢个没完的停掉。
 *
 * 人自己去点网页的不拦。口子上说的「按了」网页能冒充，要和外面自己看得见的对得上：指针正在网页上。手指在哪外面看不见，只能信。
 */

/** 被拿走时指针在网页上：等这么久，看是不是人按的，毫秒。 */
const SETTLE_MS = 50;
/** 人按了网页、按了 Tab 以后这么久里拿到键盘的，算人给的，毫秒。 */
const FRESH_MS = 500;
/** {@link WITHIN_MS} 里放回过这么多次还来拿，停掉它。 */
export const TAKES = 5;
export const WITHIN_MS = 10_000;

/** `begin` 开始写；`end` 写完了，或人去用网页了；`back` 放回去；`stop` 停掉网页，也放回去。 */
export type WritingStep = 'none' | 'begin' | 'end' | 'back' | 'stop';

/** 只管判断。`field` 是现在拿着键盘的输入框（外框的），`taken` 是键盘在网页那里，`over` 是人可能正指着网页。 */
export function createWriting<Field>(): {
  /** 正写着的那一个。 */
  readonly field: Field | null;
  look(seen: { field: Field | null; taken: boolean; over: boolean }, now: number): WritingStep;
  /** 口子上说人按了网页。 */
  pressed(now: number): void;
  /** 人按了 Tab：键盘可能就走到网页里去。 */
  tabbed(now: number): void;
  /** 放不回去：输入框收掉了。人不在写了，刚才那一回也不算网页抢。 */
  gone(): void;
} {
  let mine: Field | null = null;
  let pressedAt = -Infinity;
  let tabbedAt = -Infinity;
  /** 等着看是不是人按的，从什么时候起。 */
  let since: number | null = null;
  let backs: number[] = [];
  return {
    get field() {
      return mine;
    },
    look({ field, taken, over }, now) {
      if (field !== null) {
        const began = mine === null;
        [mine, since] = [field, null];
        if (began) pressedAt = tabbedAt = -Infinity; // 开始写以前按的，不是现在要去用网页
        return began ? 'begin' : 'none';
      }
      if (mine === null) return 'none';
      if (!taken || now - tabbedAt < FRESH_MS || (over && now - pressedAt < FRESH_MS)) {
        [mine, since] = [null, null];
        return 'end';
      }
      since ??= now;
      if (over && now - since < SETTLE_MS) return 'none';
      since = null;
      backs = backs.filter((at) => now - at < WITHIN_MS);
      if (backs.length >= TAKES) {
        backs = [];
        return 'stop';
      }
      backs.push(now);
      return 'back';
    },
    pressed(now) {
      pressedAt = now;
    },
    tabbed(now) {
      tabbedAt = now;
    },
    gone() {
      mine = null;
      backs.pop();
    },
  };
}

/** 这几种 `<input>` 不是打字的。 */
const NOT_TYPED = /^(?:button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/;

/** 拿着键盘的是谁，影子树里的也算。 */
function focused(): Element | null {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
}

/** 守着 `place` 里的网页。`tell`：在写、写完了，要让框里的手知道；`stop`：停掉它。 */
export function guardWriting(place: HTMLElement, { tell, stop }: { tell: (on: boolean) => void; stop: () => void }): { pressed(): void; close(): void } {
  const writing = createWriting<HTMLElement>();
  const coarse = matchMedia('(pointer: coarse)');
  let frame = 0;
  const look = (): void => {
    frame = 0;
    const at = focused();
    const inside = at !== null && place.contains(at);
    const typed = !inside && (at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && !NOT_TYPED.test(at.type)) || (at instanceof HTMLElement && at.isContentEditable));
    const taken = inside && at instanceof HTMLIFrameElement;
    const step = writing.look({ field: typed ? at : null, taken, over: taken && (coarse.matches || at.matches(':hover')) }, performance.now());
    if (step === 'begin') tell(true);
    else if (step === 'end') tell(false);
    else if (step !== 'none') {
      const field = writing.field!;
      field.focus({ preventScroll: true }); // 光标、选着的字浏览器都记着
      if (focused() !== field) { // 框收掉了：人点网页时常常这样，不能算在网页头上
        writing.gone();
        tell(false);
      } else if (step === 'stop') stop();
      else tell(true); // 人碰过网页，手自己放开了的
    }
    if (writing.field !== null) frame = requestAnimationFrame(look);
  };
  const onFocus = (): void => {
    if (frame === 0) look();
  };
  const onKey = ({ key }: KeyboardEvent): void => {
    if (key === 'Tab') writing.tabbed(performance.now());
  };
  document.addEventListener('focusin', onFocus, true); // 留话框不让它冒上来
  document.addEventListener('keydown', onKey, true);
  return {
    pressed: () => writing.pressed(performance.now()),
    close() {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('keydown', onKey, true);
    },
  };
}
