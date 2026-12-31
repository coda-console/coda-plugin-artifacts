// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 图层那一块：小图、名字、「助手加的」、打勾的小方块管显隐、拖着换先后。画进外框给的格子里（Mac 停右边，窄的和 iPhone 停下面）。
 * 「这一层」也在里面：宽的时候接在列表底下，列表自己滚；窄的和 iPhone 上是第二页。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { PictureDocs } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import type { Layer } from './pieces.ts';
import { SIDE } from './thumbs.ts';

const TICK = '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="1.75" y="1.75" width="14.5" height="14.5" rx="4"/><path d="M5.4 9.3l2.5 2.5 4.8-5.3"/></svg>';
const GRIP = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 4.5h10M2 9.5h10"/></svg>';

export interface LayersBlock {
  /** 图层、选中的、小图有什么变了。 */
  draw(): void;
  /** 底边那颗「图层」：打开的总是列表；开着的收起来。 */
  toggle(): void;
  /** 翻到「这一层」。 */
  props(): void;
  /** 「这一层」看得见。 */
  propsShown(): boolean;
  /** 和一打开时不一样的开关：人关掉了、或打开了。没动过、和一打开时一样是 `null`。 */
  turned(): boolean | null;
  /** 裁剪时让开；回来照人原来的开关。 */
  aside(on: boolean): void;
  stop(): void;
}
export interface LayersHost {
  chrome: Chrome;
  desk: Desk;
  thumb(docs: PictureDocs, layer: Layer): HTMLCanvasElement | null;
  /** 上次停在这里时 `turned()` 回答的。 */
  was: boolean | null;
  /** 把「这一层」画进去，回答收掉它的函数。 */
  mount(host: HTMLElement, below: () => boolean): () => void;
}

interface Drag { row: HTMLElement; id: string; pointer: number; x: number; y: number; line: HTMLElement | null; may: boolean; /** 落在哪一层上面：拖着时画着的那一行的，行号会随别处加、删错开。`null` 没换地方。 */ to: string | null }

export function connectLayers({ chrome, desk, thumb, was: left, mount }: LayersHost): LayersBlock {
  const { touch } = desk;
  let box: HTMLElement | null = null;
  let foot: HTMLElement | null = null;
  let drag: Drag | null = null;
  let given = '';
  let scrolledTo: string | null = null;
  /** 人想让它开着：调整、全部批注关了以后它自己回来。 */
  let wanted = left ?? false;
  let opened = false;
  /** 开过没有：没开过的，`wanted` 说明不了人关掉过。 */
  let ever = left !== null;
  let parted = false;
  let page: 'layers' | 'props' = 'layers';
  let more: HTMLElement | null = null;
  /** 两样摆在一起。 */
  const both = (): boolean => !touch && chrome.layout.get().wide;

  const list = (): Layer[] => desk.sight.list(desk.docs());

  function rowOf(layer: Layer, image: HTMLCanvasElement | null, may: boolean, on: boolean, cropped: boolean): HTMLElement {
    const row = document.createElement('div');
    row.className = 'im-row';
    row.dataset.layerId = layer.id;
    if (on) row.dataset.on = '';
    if (layer.hidden) row.dataset.off = '';
    const small = document.createElement('span');
    small.className = 'im-thumb';
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIDE;
    if (image) canvas.getContext('2d')!.drawImage(image, 0, 0);
    small.append(canvas);
    const name = document.createElement('span');
    name.className = 'im-name';
    const words = document.createElement('b');
    words.textContent = words.title = layer.name;
    name.append(words);
    for (const said of [layer.by === 'agent' ? '助手加的' : '', cropped ? '在裁掉的地方' : '']) {
      if (!said) continue;
      const small = document.createElement('small');
      small.textContent = said;
      name.append(small);
    }
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'im-check';
    eye.innerHTML = TICK;
    eye.disabled = !may;
    eye.title = layer.hidden ? '显示这一层' : '藏起这一层';
    eye.setAttribute('role', 'checkbox');
    eye.setAttribute('aria-checked', String(!layer.hidden));
    eye.setAttribute('aria-label', `显示：${layer.name}`);
    eye.addEventListener('click', () => void desk.act({ do: 'hide', layer: layer.id, hidden: !desk.layer(layer.id)?.hidden }));
    const grip = document.createElement('span');
    row.append(small, name, eye);
    if (!may || list().length < 3) return row;
    grip.className = 'im-grip';
    // 原图永远在最下面，拖不动；位置留着，小方块才对得齐。
    if (layer.kind !== 'photo') {
      grip.innerHTML = GRIP;
      grip.title = '上下拖，换先后';
    }
    row.append(grip);
    return row;
  }

  function draw(): void {
    feed();
    if (!box || drag) return;
    box.hidden = !both() && page === 'props';
    more!.hidden = both() ? !desk.mayEdit() || desk.hand.get().picked === null : page !== 'props';
    const [all, may, docs] = [list(), desk.mayEdit(), desk.docs()];
    const picked = desk.hand.get().picked?.id ?? null;
    const images = all.map((layer) => thumb(docs, layer));
    const cropped = all.map((layer) => desk.sight.cropped(docs, layer));
    const steps = desk.steps();
    const now = JSON.stringify([all.map((layer, i) => [layer.id, layer.name, layer.hidden, layer.by, idOf(images[i]!), cropped[i]]), picked, may, steps]);
    if (now !== given) {
      given = now;
      const held = (document.activeElement?.closest('[data-layer-id]') as HTMLElement | null)?.dataset.layerId;
      box.replaceChildren(...all.map((layer, i) => rowOf(layer, images[i]!, may, layer.id === picked, cropped[i]!)));
      if (held) box.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(held)}"] button`)?.focus({ preventScroll: true });
      if (foot) {
        foot.hidden = !may;
        const [back, again] = foot.children as unknown as HTMLButtonElement[];
        back!.disabled = !steps.undo;
        again!.disabled = !steps.redo;
      }
    }
    if (picked !== scrolledTo) {
      scrolledTo = picked;
      if (!touch) box.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest' });
    }
  }
  const ids = new WeakMap<HTMLCanvasElement, number>();
  let count = 0;
  /** 小图换没换：给每一张编个号。 */
  function idOf(image: HTMLCanvasElement | null): number {
    if (!image) return 0;
    if (!ids.has(image)) ids.set(image, count += 1);
    return ids.get(image)!;
  }

  /* ---- 点一行、拖一行 ---- */

  function down(event: PointerEvent): void {
    const target = event.target as Element;
    const row = target.closest<HTMLElement>('.im-row');
    if (!row || event.button || drag || target.closest('button')) return;
    const id = row.dataset.layerId!;
    const may = desk.mayEdit() && desk.layer(id)?.kind !== 'photo' && list().length > 2 && (!touch || target.closest('.im-grip') !== null);
    drag = { row, id, pointer: event.pointerId, x: event.clientX, y: event.clientY, line: null, may, to: null };
    if (!may) return;
    try {
      box!.setPointerCapture(event.pointerId);
    } catch {
      // 测试台造的事件没有可抓的指针。
    }
  }
  function move(event: PointerEvent): void {
    if (!box || drag?.pointer !== event.pointerId || !drag.may) return;
    const by = event.clientY - drag.y;
    if (!drag.line) {
      if (Math.abs(by) < 5) return;
      drag.row.dataset.drag = '';
      drag.line = document.createElement('i');
      drag.line.className = 'im-line';
      box.append(drag.line);
    }
    drag.row.style.transform = `translateY(${by}px)`;
    const around = box.getBoundingClientRect();
    if (event.clientY < around.top + 16) box.scrollTop -= 6;
    else if (event.clientY > around.bottom - 16) box.scrollTop += 6;
    const rows = [...box.querySelectorAll<HTMLElement>('.im-row')];
    const from = rows.indexOf(drag.row);
    // 落在哪一行前面：照各行本来的位置数，正拖着的那行也按它原来的地方算。
    const y = event.clientY - around.top + box.scrollTop;
    const to = Math.min(rows.length - 1, rows.filter((row) => y > row.offsetTop + row.offsetHeight / 2).length); // 原图下面放不了
    drag.to = to === from || to === from + 1 ? null : rows[to]!.dataset.layerId!;
    drag.line.style.top = `${rows[to]!.offsetTop - 1}px`;
    drag.line.hidden = drag.to === null;
  }
  function up(event: PointerEvent): void {
    if (drag?.pointer !== event.pointerId) return;
    const { row, id, x, y, line, to } = drag;
    drag = null;
    given = '';
    line?.remove();
    row.style.transform = '';
    delete row.dataset.drag;
    const done = event.type === 'pointerup';
    if (!line) {
      if (done && Math.hypot(event.clientX - x, event.clientY - y) < 8 && !desk.viewing()) desk.hold(desk.hand.get().picked?.id === id ? {} : { picked: { id, p: null } });
    } else if (done && to !== null && desk.layer(id)) {
      if (desk.layer(to)) void desk.act({ do: 'order', layer: id, after: to });
      else desk.say('那一层刚被删了，再拖一次');
    }
    draw();
  }

  function content(host: HTMLElement): () => void {
    given = '';
    scrolledTo = null;
    const col = document.createElement('div');
    col.className = 'im-col';
    box = document.createElement('div');
    box.className = 'im-layers';
    box.addEventListener('pointerdown', down);
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    more = document.createElement('div');
    more.className = 'im-props';
    col.append(box, more);
    const off = mount(more, both);
    if (touch) {
      foot = document.createElement('div');
      foot.className = 'im-foot';
      for (const [id, label, run] of [['undo', '撤销', desk.undo], ['redo', '重做', desk.redo]] as const) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.id = id;
        button.textContent = label;
        button.addEventListener('click', run);
        foot.append(button);
      }
      col.append(foot);
    }
    host.append(col);
    draw();
    return () => {
      off();
      col.remove();
      box = foot = drag = more = null;
    };
  }

  /* ---- 什么时候开着 ---- */

  let fed = '';
  function feed(): void {
    const two = !both() && desk.mayEdit();
    if (!two) page = 'layers';
    const now = `${two} ${page}`;
    if (now === fed) return;
    fed = now;
    chrome.block('layers', {
      tabs: [{ id: 'layers', label: '图层' }, ...(two ? [{ id: 'props', label: '这一层' }] : [])], current: page, content, old: true,
      pick(id) {
        desk.settle();
        page = id as typeof page;
        draw();
      },
    });
  }
  feed();
  let before = chrome.state.get().block;
  const off = chrome.state.subscribe(({ block, reviewing }) => {
    if (block === before) return;
    const was = before;
    before = block;
    if (block === 'layers') wanted = ever = true;
    else if (parted) return;
    else if (block === null && was === 'layers' && !reviewing) wanted = false;
    else if (block === null && wanted && chrome.layout.get().wide && !touch) queueMicrotask(() => {
      if (chrome.state.get().block === null && !parted) chrome.open('layers');
    });
  });
  const stacked = (): boolean => list().length > 1;
  return {
    draw() {
      // 宽的时候，叠了几层的图一打开就停着；一张普通照片不开。上次人关掉了、打开了的，照上次。
      if (!opened && !parted && desk.layers.ready()) {
        opened = true;
        if (!touch && chrome.layout.get().wide && (left ?? stacked())) chrome.open('layers');
      }
      draw();
    },
    toggle() {
      if (chrome.state.get().block === 'layers') return chrome.close();
      page = 'layers';
      draw();
      chrome.open('layers');
    },
    props() {
      desk.settle();
      page = 'props';
      draw();
      if (chrome.state.get().block !== 'layers') chrome.open('layers');
      if (both()) more?.scrollIntoView({ block: 'nearest' });
    },
    propsShown: () => chrome.state.get().block === 'layers' && (both() || page === 'props'),
    aside(on) {
      if (parted === on) return;
      parted = on;
      if (on && chrome.state.get().block === 'layers') chrome.close();
      if (!on && wanted && !touch && chrome.layout.get().wide && chrome.state.get().block === null) chrome.open('layers');
    },
    turned: () => (!touch && ever && wanted !== stacked() ? wanted : null),
    stop() {
      off();
      chrome.block('layers', null);
    },
  };
}
