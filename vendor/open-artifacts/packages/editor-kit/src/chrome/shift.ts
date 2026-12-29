// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 正按着 ⇧ 加选没有：变了叫 `say`。白板、网页用；文档不用，那里 ⇧ 是把选区拉长。
 * 键盘和鼠标都听：按下时焦点可能在网页的框里，外面听不到键，鼠标一动就补上。正拖着的时候不变：⇧ 那时管锁比例、锁角度。
 * 正在打字的不算，那是在打大写字母。
 */
const FIELDS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/** 焦点真的在哪一个上：写话的框在影子树里，外面只看得到装它的壳。 */
function typing(doc: Document): boolean {
  let at = doc.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at?.closest(FIELDS) != null;
}

export function hearShift(win: Window, say: (on: boolean) => void): { hear(on: boolean): void; stop(): void } {
  let on = false;
  let dragging = false;
  const hear = (next: boolean): void => {
    if (dragging || next === on) return;
    on = next;
    say(on);
  };
  const heard = (event: KeyboardEvent | PointerEvent): void => hear(event.shiftKey && !typing(win.document));
  const pointer = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') return;
    if (event.type === 'pointerup') dragging = false;
    heard(event);
    dragging = event.buttons !== 0;
  };
  const blur = (event: Event): void => {
    if (event.target !== win) return;
    dragging = false;
    // 焦点去了网页的框里，人还在这一页。
    if (win.document.activeElement?.tagName !== 'IFRAME') hear(false);
  };
  const stops: (() => void)[] = [];
  const listen = (type: string, listener: (event: never) => void): void => {
    win.addEventListener(type, listener as EventListener, true);
    stops.push(() => win.removeEventListener(type, listener as EventListener, true));
  };
  for (const type of ['keydown', 'keyup']) listen(type, heard);
  for (const type of ['pointerdown', 'pointermove', 'pointerup']) listen(type, pointer);
  listen('blur', blur);
  return {
    hear: (next) => hear(next && !typing(win.document)),
    stop() {
      for (const stop of stops) stop();
      if (on) say(false);
      on = false;
    },
  };
}
