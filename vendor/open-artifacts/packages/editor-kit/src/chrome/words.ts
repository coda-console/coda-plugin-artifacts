// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手指的设备上，系统选着的字。几种编辑器共用这一处，规矩两条：
 *
 * - 还选着没有，只看页面此刻的选区：`selectionchange` 一到就看；选着的时候每隔一会儿自己再看一眼，哪一声没来也不会停在旧的样子上。
 * - 手指一碰我们的按钮，系统可能先把选着的字放掉，再轮到按钮。所以从按下起，说的那一段就定住，到这一下点完或取消为止，按钮照定住的办。
 *   从那几颗点开的一层还开着时也一样：层里的输入框一拿到焦点，浏览器就把字上的选区丢了。
 */

/** 每隔多久自己再看一眼（毫秒）。 */
const LOOK_MS = 250;
/** 手指抬起以后点按最晚隔多久到；再不来就是没点成。 */
const TAP_MS = 350;
const CHROME = '.ca-chrome';
/** 说着这一段的那一条，和从它点开的一层。 */
const STRIP = '.ca-chrome :is(.cc-bar, .cc-pop, .cc-layer)';

export interface Press {
  /** 正按着我们的按钮，这一下还没办完。 */
  held(): boolean;
  stop(): void;
}

/** 按在外框上的一下。`down`、`click` 赶在按钮自己办事之前；`free`：点完了、取消了、没点成。 */
export function watchPress(doc: Document, { down, click, free }: { down?(on: Element): void; click?(on: Element): void; free(): void }): Press {
  let pressing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const on = (event: Event): Element | null => {
    const target = event.target as Element | null;
    return target?.closest?.(CHROME) ? target : null;
  };
  const end = (wait: number): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      pressing = false;
      free();
    }, wait);
  };
  const heard = (event: Event): void => {
    if (event.type === 'pointerdown') {
      // 每一下都重新算：上一下的松手丢了，也只管到这一下为止。
      const target = on(event);
      const was = pressing;
      clearTimeout(timer);
      pressing = target !== null;
      if (target) down?.(target);
      else if (was) free();
      return;
    }
    if (!pressing) return;
    if (event.type === 'click') {
      const target = on(event);
      if (target) click?.(target);
    }
    end(event.type === 'pointerup' ? TAP_MS : 0);
  };
  const types = ['pointerdown', 'pointerup', 'pointercancel', 'click'];
  for (const type of types) doc.addEventListener(type, heard, true);
  return {
    held: () => pressing,
    stop() {
      clearTimeout(timer);
      pressing = false;
      for (const type of types) doc.removeEventListener(type, heard, true);
    },
  };
}

/** 页面里选着字，而且碰到 `root` 里面。 */
export function selectedIn(root: Element): boolean {
  const selection = root.ownerDocument.getSelection();
  return selection !== null && !selection.isCollapsed && selection.rangeCount > 0 && selection.getRangeAt(0).intersectsNode(root);
}

export interface Words<T> {
  /** 选着的那一段；没有是 `null`。按着的时候是定住的那一段。 */
  now(): T | null;
  /** 正按着，而且定住了一段。 */
  pressing(): boolean;
  /** 最后看到时选着的字，照画面上的。 */
  text(): string;
  /** 正文动了：记着的跟着挪，挪没了是 `null`。 */
  follow(move: (kept: T) => T | null): void;
  /** 放下了：不再记着，按着的这一下也不留。 */
  drop(): void;
  stop(): void;
}

export interface WordsHost<T> {
  doc: Document;
  /** 照页面此刻的选区算出那一段：`null` 没选着，`undefined` 这一刻说不准（画面还没跟上正文），照记着的。 */
  read(): T | null | undefined;
  /** 选区变了、按着的一下完了：该重新问一次 `now()`。 */
  changed(): void;
}

export function watchWords<T>({ doc, read, changed }: WordsHost<T>): Words<T> {
  let kept: T | null = null;
  /** 记着的那一段在画面上选的是哪儿，和它的字：系统放掉了，照它选回来。 */
  let range: Range | null = null;
  let said = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ends: readonly unknown[] = [];
  const endsNow = (): readonly unknown[] => {
    const selection = doc.getSelection();
    return selection && selection.rangeCount > 0 && !selection.isCollapsed ? [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset] : [];
  };
  const layered = (): boolean => kept !== null && doc.querySelector(`${CHROME} .cc-layer:not([hidden])`) !== null;
  const look = (): void => {
    ends = endsNow();
    const found = read();
    if (found !== undefined) kept = found;
    if (kept !== null && ends.length > 0) {
      const selection = doc.getSelection()!;
      range = selection.getRangeAt(0).cloneRange();
      said = String(selection);
    }
    if (kept !== null || ends.length > 0) timer ??= setTimeout(again, LOOK_MS);
  };
  /** 选着的时候隔一会儿看一眼；没了就停下。 */
  function again(): void {
    timer = undefined;
    const now = endsNow();
    const same = now.length > 0 && now.length === ends.length && now.every((one, n) => one === ends[n]);
    if (press.held() || layered() || same) timer = setTimeout(again, LOOK_MS);
    else changed();
  }
  const press = watchPress(doc, {
    down() {
      // 选区变了的那一声可能还没到；读到空的不算，照上一眼的。
      if (endsNow().length === 0) return;
      const was = kept;
      look();
      kept ??= was;
      changed();
    },
    click(on) {
      const selection = doc.getSelection();
      if (kept === null || !range || range.collapsed || !selection || endsNow().length > 0 || !on.closest(STRIP)) return;
      // 焦点在点开的那一层里（填地址）：字是让给它的，选回来等于抢它的焦点。办的时候照那一层自己记着的。
      if (doc.activeElement?.closest(`${CHROME} .cc-layer`)) return;
      // 办的时候要现读选区的几样（复制、粗体、白板上选着的几个字）也照定住的那一段。
      selection.removeAllRanges();
      selection.addRange(range.cloneRange());
    },
    free: changed,
  });
  const heard = (): void => {
    if (!press.held()) changed();
  };
  doc.addEventListener('selectionchange', heard);
  return {
    now() {
      if (!press.held() && !layered()) look();
      return kept;
    },
    pressing: () => kept !== null && press.held(),
    text: () => said,
    follow(move) {
      kept &&= move(kept);
    },
    drop() {
      kept = null;
      range = null;
    },
    stop() {
      clearTimeout(timer);
      press.stop();
      doc.removeEventListener('selectionchange', heard);
      kept = null;
    },
  };
}
