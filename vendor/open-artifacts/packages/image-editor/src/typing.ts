// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 在画面上打字：那一层先不画，原处摆一个输入框，字体、大小、颜色、行距都照那一层，看着就是在画面上改。
 *
 * - 打完算一步：没变的不算，新加的没写字就当没加，旧的删空了就是删掉这一层。
 * - 打到一半，这一层被别处删了、图被外面换了：框不收，接着打；打完照原处另放一层。
 * - 打完以后输入框不马上收：后台把新的字画好、换到画面上了再收，中间不闪回旧的字。
 * - 输入法里还没选定的字，回车、Esc 归输入法，不算打完。
 * - iPhone 上键盘占掉下半边：先放大（字小于 17 点系统会自己把整页放大）、挪到上面来，光标一直露着；打完放回原来看着的地方。
 */
import type { LayerAction, PictureLayer } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import { fontOf, indent, linesOf, widthOf, type Fonts } from './fonts.ts';
import type { Layer, Pieces } from './pieces.ts';
import { pathOf, type Bounds, type Point } from './sight.ts';
import type { Stage } from './stage.ts';

type Words = NonNullable<PictureLayer['text']>;
/** 手机上打的字至少这么大，屏幕上的点。 */
const READABLE = 17;
/** 打完等新的字画好，最多等多久，毫秒。 */
const SHADOW_MS = 8000;
/** 加的字：画宽的百分之几。 */
const SHARE = 0.06;
/** 底下多亮算亮：亮的写深色，暗的写浅色。 */
const BRIGHT = 130;
const [DARK, PALE] = ['#4a2410', '#fff6e6'];
const EDGE = 16;
/** 点在加的边上、照片拉正过：离照片太远，记不下是照片的哪一点。 */
export const FAR = '这一块离照片太远，放不了';

/** 照头一行取的名字。 */
export function nameOf(t: string): string {
  const all = [...t.trim().split('\n')[0]!.trim()];
  return all.length > 9 ? `${all.slice(0, 8).join('')}…` : all.join('');
}
/** 模块不收的控制字符去掉，末尾的空白不要。 */
const cleaned = (t: string): string => t.replace(/\r\n?|[\u2028\u2029]/g, '\n').replaceAll('\t', ' ').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\s+$/, '');

interface Now {
  id: string;
  fresh: boolean;
  /** 新加的那一层；旧的是文档里最近的样子。 */
  layer: Layer;
  /** 新加的：钉在照片的哪一点上。字越打越长，中心跟着换，`at` 要一直跟着算，眼前才不动。 */
  pin: Point | null;
  /** `at` 看着在哪，最近一次换得过去的。 */
  spot: Point;
  /** 照哪一张图打的。 */
  src: string;
  /** 新加的放在哪一层上面；没有是最上面。 */
  after?: string;
  was: string;
  /** 最近一次收得下的。 */
  good: string;
  box: HTMLTextAreaElement;
  /** 打完了，影子还留着：到什么时候为止。 */
  until: number | null;
  /** 新的字已经交给画面了，等它换上。 */
  bare: boolean;
}

export interface Typing {
  /** 正打着字。 */
  on(): boolean;
  /** 改一层字；`p` 是点在哪儿（那一层自己的坐标），光标落在那个字边上。 */
  begin(id: string, p: Point | null): void;
  /** 在眼前的 `p` 加一行字。 */
  add(p: Point): void;
  end(): void;
  /** 先不画的那一层。 */
  hidden(): string | null;
  /** 正打着的字占着哪一块，眼前的那一张上的。 */
  box(): Bounds | null;
  /** 每一帧：跟着画面摆，影子该收就收。 */
  tick(): void;
  stop(): void;
}
export interface TypingHost {
  desk: Desk;
  content: HTMLElement;
  /** 输入框放在它前面：描边、批注都在上面。 */
  before: HTMLElement;
  stage: Stage;
  pieces: Pieces;
  fonts: Fonts;
  /** 开始、打完、先不画的那一层变了。 */
  changed(): void;
  /** 再来一帧。 */
  again(): void;
  /** 左上、右上那一排占掉多高。 */
  top(): number;
}

export function createTyping({ desk, content, before, stage, pieces, fonts, changed, again, top: corners }: TypingHost): Typing {
  const { camera, sight, touch, layers: { code: { doc } } } = desk;
  let now: Now | null = null;
  /** 光标挪过、键盘上来了：看看露着没有。 */
  let seek = false;

  const layerNow = (it: Now): Layer | null => (it.fresh && it.until === null ? it.layer : desk.layer(it.id));
  const wordsOf = (it: Now): Words => ({ ...(layerNow(it) ?? it.layer).text!, t: it.box.value });
  /** `at` 看着在哪。旧的照它原来的字算：打着的时候不动；新加的 `at` 是照正打着的字定的，也照它算。 */
  const spotOf = (it: Now): Point => {
    const layer = it.fresh && it.until === null ? { ...it.layer, text: wordsOf(it) } : layerNow(it) ?? it.layer;
    return (it.spot = sight.anchor(desk.docs(), layer) ?? it.spot);
  };
  /** 新加的：字变了、画面变了，`at` 跟着算。拉正过的图上加了边，字越打越长、中心会出到记不下的地方：往照片那边让一点，不然画出来会飞走。 */
  function pinned(it: Now): void {
    if (!it.fresh || !it.pin) return;
    const on = sight.onPlane(desk.docs(), it.pin);
    const layer = { ...it.layer, text: wordsOf(it) };
    const size = sight.sizeOf(layer);
    if (!on || !size) return;
    const [l, t, r, b] = sight.box(desk.docs(), 'photo')!;
    const middle: Point = [(l + r) / 2 - size.at[0] - size.w / 2, (t + b) / 2 - size.at[1] - size.h / 2]; // 让到头是正中对着露着的照片正中
    for (let k = 0; k <= 1; k += 1 / 16) {
      const at = sight.atFor(desk.docs(), layer, [Math.round(on[0] + (middle[0] - on[0]) * k), Math.round(on[1] + (middle[1] - on[1]) * k)]);
      if (!at) continue;
      it.layer = { ...it.layer, at };
      return;
    }
  }
  function caretAt(layer: Layer, [x, y]: Point): number {
    const text = layer.text!;
    const { lines, wide, most, step, left, up } = linesOf(text);
    const row = Math.max(0, Math.min(lines.length - 1, Math.floor((y + up) / step)));
    const from = x - left - indent(text.align, most, wide[row]!);
    let [best, near, length] = [0, Infinity, 0];
    for (const char of ['', ...lines[row]!]) {
      length += char.length;
      const off = Math.abs(widthOf(lines[row]!.slice(0, length), text) - from);
      if (off < near) [best, near] = [length, off];
    }
    return lines.slice(0, row).reduce((sum, one) => sum + one.length + 1, 0) + best;
  }
  function place(it: Now): void {
    const layer = layerNow(it) ?? it.layer;
    const text = wordsOf(it);
    const { lines, most, step, left, up } = linesOf(text);
    const { zoom } = camera.get();
    const pad = text.size * 1.2; // 光标、斜出去的笔画、还没量到的新字
    const [atX, atY] = spotOf(it);
    const start = left - (text.align === 'left' ? 0 : text.align === 'right' ? 2 * pad : pad);
    const [x, y] = camera.toScreen([atX + start, atY - up]);
    const { glow } = layer;
    Object.assign(it.box.style, {
      font: fontOf(text, zoom), lineHeight: `${step * zoom}px`, textAlign: text.align, color: text.color, caretColor: text.color, opacity: String(layer.opacity ?? 1),
      left: `${x}px`, top: `${y}px`, width: `${(most + 2 * pad) * zoom}px`, height: `${step * lines.length * zoom + 2}px`,
      textShadow: glow ? `${glow.dx * zoom}px ${glow.dy * zoom}px ${glow.blur * zoom}px color-mix(in srgb, ${glow.color} ${Math.round(glow.opacity * 100)}%, transparent)` : 'none',
    });
  }
  /** 光标露在外框、键盘之外。 */
  function follow(it: Now): void {
    const text = wordsOf(it);
    const { wide, most, step, left, up } = linesOf(text);
    const at = it.box.selectionEnd;
    const head = text.t.slice(0, at).split('\n');
    const row = head.length - 1;
    const [atX, atY] = spotOf(it);
    const x = atX + left + indent(text.align, most, wide[row]!) + widthOf(head[row]!, text);
    const y = atY - up + row * step;
    const [caret, top, , bottom] = camera.boxToScreen([x, y, x, y + step]);
    const around = content.getBoundingClientRect();
    const seen = window.visualViewport;
    const low = Math.min(around.height, (seen ? seen.offsetTop + seen.height : window.innerHeight) - around.y) - (touch ? 64 : EDGE); // 手机上贴着键盘还有一排「完成」
    const dx = caret < EDGE ? EDGE - caret : caret > around.width - EDGE ? around.width - EDGE - caret : 0;
    const high = Math.max(EDGE, corners()); // 别钻到左上、右上那两块底下
    const dy = bottom > low ? low - bottom : top < high ? Math.min(high - top, low - bottom) : 0;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) camera.follow(dx, dy);
  }

  function drop(): void {
    now?.box.remove();
    now = null;
  }
  /** `pin` 有的是新加的。 */
  function open(layer: Layer, pin: Point | null, p: Point | null): void {
    drop();
    const { t } = layer.text!;
    const fresh = pin !== null;
    const { w, h } = desk.plane()!;
    const box = document.createElement('textarea');
    box.className = 'im-edit';
    box.value = t;
    box.rows = 1;
    box.wrap = 'off';
    box.spellcheck = false;
    box.setAttribute('autocapitalize', 'off');
    box.setAttribute('autocomplete', 'off');
    box.setAttribute('autocorrect', 'off');
    box.setAttribute('aria-label', fresh ? '新的一行字' : `改「${layer.name}」`);
    const it: Now = { id: layer.id, fresh, pin, spot: [Math.round(w / 2), Math.round(h / 2)], layer, src: desk.paper()!.src, was: t, good: t, box, until: null, bare: false };
    box.addEventListener('input', (event) => {
      if (now !== it) return;
      if (!(event as InputEvent).isComposing) fits(it);
      desk.moved();
      fonts.need(box.value);
      seek = true;
      again();
    });
    box.addEventListener('compositionend', () => fits(it));
    box.addEventListener('keydown', (event) => {
      event.stopPropagation();
      seek = true;
      again();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key !== 'Escape' && !(event.key === 'Enter' && (event.metaKey || event.ctrlKey))) return;
      event.preventDefault();
      end();
      content.focus({ preventScroll: true });
    });
    // 整个窗口失了焦点（切去别的应用）不算打完。
    box.addEventListener('blur', () => {
      if (now === it && document.hasFocus()) end();
    });
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'wheel', 'paste', 'dragover', 'drop']) box.addEventListener(type, (event) => event.stopPropagation());
    now = it;
    pinned(it); // 给的是眼前的位置，先换成要记的
    const { zoom } = camera.get();
    if (touch) {
      const big = Math.max(zoom, READABLE / layer.text!.size);
      const { left, most } = linesOf(layer.text!);
      const [atX, atY] = spotOf(it);
      // 放得下就摆在正中；太长的从点着的那儿看起，光标自己会露出来。
      const middle = atX + left + most / 2;
      camera.take([most * big < content.clientWidth - 2 * EDGE ? middle : p ? atX + p[0] : middle, atY], [content.clientWidth / 2, content.clientHeight * 0.3], big);
    }
    fonts.need(t);
    place(it);
    before.before(box);
    // 就在手指抬起的这一下里拿焦点：晚一步 iPhone 就不肯出键盘。
    box.focus({ preventScroll: true });
    const at = p && !fresh ? caretAt(layer, p) : t.length;
    box.setSelectionRange(at, at);
    seek = true;
    changed();
  }
  /** 太长、行太多：退回上一个收得下的，说一句。 */
  function fits(it: Now): void {
    const { value } = it.box;
    const { id: _, ...data } = { ...it.layer, ...layerNow(it), text: { ...wordsOf(it), t: cleaned(value) || '字' }, place: it.layer.place ?? { in: null, ord: '1' }, by: 'person' as const };
    if (!doc.problemOf(pathOf(it.id), data)) {
      it.good = value;
      return;
    }
    const at = it.box.selectionEnd - (value.length - it.good.length);
    it.box.value = it.good;
    it.box.setSelectionRange(Math.max(0, at), Math.max(0, at));
    desk.say([...value].length > 500 ? '一层最多 500 个字' : value.split('\n').length > 20 ? '一层最多 20 行' : '太长了：字小一点，或者分几层写');
  }

  /** 停在 `t` 会是哪一步：有的删空了就是删掉这一层；没改什么、新加的没写字是 `null`。打完和留底都从这里取。 */
  function stepOf(it: Now, t: string): LayerAction | null {
    const here = desk.still(it.id);
    if (here && t === cleaned(it.was)) return null;
    if (t.trim() === '') return here ? { do: 'remove', layer: it.id } : null;
    if (here) {
      if (t === here.text!.t) return null;
      // 照片翻过、转过、歪着的：字长了中心跟着换，画出来会跳一下。挪多少一起交，看着还在原处。
      const on = sight.anchor(desk.docs(), here);
      const at = on && sight.atFor(desk.docs(), { ...here, text: { ...here.text!, t } }, on);
      const offset: Point | null = at && [at[0] - here.at![0], at[1] - here.at![1]];
      return { do: 'set', layer: it.id, set: { 'text.t': t }, ...(offset?.some((one) => one !== 0) ? { offset } : {}) };
    }
    if (!it.fresh) return null;
    const { id, place: _, by: __, hidden: ___, ...data } = it.layer;
    return { do: 'add', layer: id, ...(it.after === undefined ? {} : { after: it.after }), data: { ...data, name: desk.named(nameOf(t)), text: { ...data.text!, t } } };
  }
  /** 图层变了：正改着的那一层没了，接着打，当成新加的一层，还在原处。没改过的就收了。 */
  function follows(): void {
    const it = now;
    if (!it || it.until !== null) return;
    const here = desk.still(it.id);
    if (here || it.fresh) {
      if (here) {
        it.layer = here;
        it.src = desk.paper()!.src;
      }
      return;
    }
    const swapped = desk.paper()!.src !== it.src;
    if (cleaned(it.box.value) === it.was) {
      drop();
      if (!swapped) desk.say(`「${it.layer.name}」刚被删了`);
      return changed();
    }
    const [x, y] = it.layer.at!;
    const { size } = it.layer.text!;
    const { w, h } = desk.paper()!;
    const on = spotOf(it);
    const { ord } = it.layer.place;
    it.after = desk.sight.list(desk.docs()).filter(({ place: { ord: other } }) => other < ord).at(-1)?.id;
    it.id = desk.newId('text');
    it.fresh = true;
    // 换了张小的图：别放到外面去。
    it.layer = { ...it.layer, id: it.id, at: swapped ? [Math.max(0, Math.min(w - 1, x)), Math.max(Math.min(size, h), Math.min(h, y))] : [x, y] };
    // 眼前在哪就钉在哪；换过图的照新夹好的地方。
    it.pin = sight.onPaper(desk.docs(), swapped ? sight.anchor(desk.docs(), it.layer) ?? on : on);
    desk.say(swapped ? '图在外面换过，你打的字另放了一层' : '那一层刚被删了，你打的字另放了一层');
    changed();
  }

  function end(): void {
    follows();
    const it = now;
    if (!it || it.until !== null) return;
    it.until = performance.now() + SHADOW_MS;
    it.box.blur(); // 输入法里还没定的，照系统的规矩落下
    fits(it);
    const t = cleaned(it.box.value);
    it.box.value = t;
    pinned(it);
    it.box.readOnly = true;
    it.box.dataset.done = '';
    camera.release();
    const step = stepOf(it, t);
    if (!step || step.do === 'remove') drop(); // 没有新的字要等，影子不留
    if (step) void desk.act(step);
    if (step?.do === 'add') desk.hold({ picked: { id: it.id, p: null } });
    changed();
  }
  desk.onTyping({
    on: () => now !== null && now.until === null,
    end,
    step() {
      if (!now || now.until !== null) return null;
      pinned(now);
      return stepOf(now, cleaned(now.box.value));
    },
  });
  const off = desk.onChange(follows);

  /** 浏览器为了露出光标会自己卷：卷回来，由镜头去跟。 */
  const unroll = (): void => {
    if (content.scrollLeft || content.scrollTop) content.scrollTo(0, 0);
    if (now && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
  };
  const look = (): void => {
    if (!now) return;
    seek = true;
    unroll();
    again();
  };
  content.addEventListener('scroll', unroll);
  window.visualViewport?.addEventListener('resize', look);
  window.visualViewport?.addEventListener('scroll', look);

  return {
    on: () => now !== null && now.until === null,
    begin(id, p) {
      desk.hold({ picked: { id, p: null } });
      const layer = desk.layer(id);
      if (layer?.kind === 'text' && desk.mayEdit()) open(layer, null, p);
    },
    add([x, y]) {
      const { w, h } = desk.plane()!;
      const size = Math.min(2000, Math.max(12, Math.round(w * SHARE)));
      const at: Point = [Math.round(Math.max(0, Math.min(w - size, x))), Math.round(Math.max(Math.min(size, h), Math.min(h - size * 0.3, y + size * 0.35)))];
      const pin = sight.onPaper(desk.docs(), at);
      if (!pin) return desk.say(FAR);
      const id = desk.newId('text');
      desk.hold({});
      open({ id, kind: 'text', name: '字', at, text: { t: '', size, weight: 500, color: inkAt([at[0] + size, at[1] - size / 2]), align: 'left', line: 1.3 } } as Layer, pin, null);
    },
    end,
    hidden: () => (now && !now.bare ? now.id : null),
    box() {
      if (!now || now.until !== null) return null;
      const text = wordsOf(now);
      const { lines, most, step, left, up } = linesOf(text);
      const [x, y] = spotOf(now);
      return [x + left, y - up, x + left + Math.max(most, text.size * 0.5), y - up + step * lines.length];
    },
    tick() {
      const it = now;
      if (!it) return;
      if (it.until === null) {
        pinned(it);
        if (seek) follow(it);
        seek = false;
        return place(it);
      }
      const layer = desk.layer(it.id);
      if (!layer) return drop();
      place(it);
      if (!it.bare && (pieces.fresh(stage.facts().n, layer) || performance.now() > it.until)) {
        it.bare = true;
        changed();
      } else if (it.bare && (stage.shown() || performance.now() > it.until)) return drop();
      again();
    },
    stop() {
      off();
      content.removeEventListener('scroll', unroll);
      window.visualViewport?.removeEventListener('resize', look);
      window.visualViewport?.removeEventListener('scroll', look);
      drop();
    },
  };

  /** 那一处底下亮就写深色，暗就写浅色。 */
  function inkAt([x, y]: Point): string {
    const n = pieces.coarse();
    const { w, h } = desk.plane()!;
    const side = Math.max(4, Math.round(40 / n));
    const [left, top] = [Math.max(0, Math.min(Math.floor(w / n) - side, Math.round(x / n - side / 2))), Math.max(0, Math.min(Math.floor(h / n) - side, Math.round(y / n - side / 2)))];
    const data = stage.look(n, left, top, Math.min(side, Math.ceil(w / n)), Math.min(side, Math.ceil(h / n)));
    if (!data) return DARK; // 没到齐、这一处的阴影高光或圈画不上的，说不准成品多亮
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 255 + ((data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11 - 255) * data[i + 3]!) / 255; // 透明的当白的
    return sum / (data.length / 4) > BRIGHT ? DARK : PALE;
  }
}
