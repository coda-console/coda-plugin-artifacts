// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 裁的时候底边换成的那一条：iPhone 和面板收着的 Mac 上是五样加「完成」，右边停着面板时只剩撤销、重做、看原来的。 */
import type { Act, BarItem, Choice, Chrome, Groups, Icon, Mount, Opener, PhoneMode, Rows } from '@openartifactsai/editor-kit/chrome';
import type { Crop, CropLook } from './crop.ts';
import { RATIOS, USES } from './crop.ts';
import type { Desk } from './desk.ts';
import { degrees } from './ruler.ts';

const pic = (svg: string): Icon => ({ svg });
export const ICONS = {
  ratio: pic('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M12 9v11M2 9h13a2 2 0 0 1 2 2v9"/>'),
  level: pic('<path d="M2.5 20.5h19"/><rect x="5" y="5.5" width="13" height="9" rx="1.6" transform="rotate(-14 11.5 10)"/>'),
  left: pic('<path d="M20 9V7a2 2 0 0 0-2-2h-6"/><path d="m15 2-3 3 3 3"/><path d="M20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/>'),
  right: pic('<g transform="matrix(-1 0 0 1 24 0)"><path d="M20 9V7a2 2 0 0 0-2-2h-6"/><path d="m15 2-3 3 3 3"/><path d="M20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/></g>'),
  mirror: pic('<path d="M8 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h3M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3M12 20v2M12 14v2M12 8v2M12 2v2"/>'),
  flip: pic('<g transform="matrix(0 1 1 0 0 0)"><path d="M8 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h3M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3M12 20v2M12 14v2M12 8v2M12 2v2"/></g>'),
  size: pic('<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M14 15H9v-5M16 3h5v5M21 3 9 15"/>'),
  eye: pic('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  panel: pic('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M14.5 4v16"/>'),
  crop: pic('<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>'),
} as const;
export const CHECK = 'repeating-conic-gradient(#fff 0 25%, #c4c4c9 0 50%) 0 0 / 8px 8px';

/** 「自己挑颜色」那一颗没挑过时的样子。 */
export const RAINBOW = 'conic-gradient(#f55, #fc3, #5c5, #3cc, #55f, #c4c, #f55)';
export interface FillChoice { id: string; label: string; css: string }
/** 底色那一排。`none` 是没写：JPG 的就是白，不另摆。 */
export const fillsOf = (flat: boolean, tone: string): FillChoice[] => [
  ...(flat ? [] : [{ id: 'none', label: '透明', css: CHECK }]), { id: '#ffffff', label: '白', css: '#ffffff' }, { id: '#1d1d1f', label: '黑', css: '#1d1d1f' }, { id: tone, label: '照片边上的颜色', css: tone },
];
/** 现在的底色是自己挑的：不是现成那几颗，也不是照片模糊。 */
export const ownFill = (fill: string, choices: FillChoice[]): boolean => fill !== 'blur' && !choices.some(({ id }) => id === fill);
/** 成品多大下面那一行淡字；没什么好说的是 `null`。收住了的，没填过大小也说：加边也加得出上限。 */
export const sizeNote = ({ out, sized }: CropLook): string | null => out.held ?? (!sized ? null : out.soft ? '比框里的大，放大了会软' : `框里是 ${out.from[0]} × ${out.from[1]}`);

export interface CropBarHost {
  crop: Crop;
  desk: Desk;
  chrome: Chrome;
  /** 照片边上的颜色。 */
  tone(): string;
  /** 右边停着面板。 */
  panelled(): boolean;
  ruler: Mount;
  /** 画面重画了。 */
  subscribe(watcher: () => void): () => void;
  /** 键盘按「看原来的」。 */
  glance(): void;
  /** 请助手裁几个：出去、把话写好。 */
  helper: { label: string; run(): void };
}

/** 回答现在该换成的那一条；没变是同一个对象，没在裁是 `null`。 */
export function createCropBar({ crop, desk, chrome, tone, panelled, ruler, subscribe, glance, helper }: CropBarHost): (roomy: boolean) => PhoneMode | null {
  const { touch } = desk;
  const act = (id: string, label: string, icon: Icon | undefined, run: () => void, more: Partial<Act> = {}): Act => ({ kind: 'act', id, label, ...(icon ? { icon } : {}), run, ...more });
  const choice = (id: string, label: string, value: string | null, options: readonly (readonly [string, string])[], pick: (value: string) => void): Choice => ({ kind: 'choice', id, label, value, options: options.map(([one, words]) => ({ value: one, label: words })), pick });

  const ratios = (): Rows => {
    const { lock, up, use } = crop.state.get();
    const look = crop.look();
    const { own } = look;
    const typed = (i: 0 | 1) => (value: string): void => {
      const n = Number(value.replace(/[^\d.]/g, ''));
      if (n > 0) crop.own(i, n);
    };
    const tilted = lock !== null && RATIOS.some(([id]) => id === lock && id !== '1:1');
    return [
      [choice('ratios', '比例', look.ratio, look.ratios.map(({ id, label }) => [id, label]), crop.ratio)],
      ...(tilted ? [[choice('way', '横竖', up ? 'tall' : 'wide', [['wide', '横'], ['tall', '竖']], (value) => crop.way(value === 'tall'))]] : []),
      ...(touch ? [
        ...[USES.slice(0, 4), USES.slice(4)].map((some, i) => [choice(`uses-${i}`, '用在哪儿', use?.id ?? null, some.map(({ id, label }) => [id, label]), crop.use)]),
        [{ kind: 'field', id: 'own-a', label: '自己填 宽', value: String(own[0] ?? ''), commit: typed(0) }, { kind: 'field', id: 'own-b', label: '高', value: String(own[1] ?? ''), commit: typed(1) }] as Rows[number],
      ] : []),
      [act('whole', '用回整张', undefined, crop.all, { disabled: look.full })],
    ];
  };
  const tilts = (): Rows => [
    [{ kind: 'custom', id: 'ruler', mount: ruler }],
    [act('auto-level', crop.state.get().leveling ? '正在找…' : '自动摆平', undefined, () => void crop.level(), { disabled: crop.state.get().leveling }), ...(touch ? [] : [act('level-line', '照着画一条线', undefined, crop.line, { goto: true })])],
  ];
  const turns = (): Rows => [([['left', '左转'], ['right', '右转'], ['mirror', '左右翻'], ['flip', '上下翻']] as const).map(([way, label]) => act(`turn-${way}`, label, ICONS[way], () => crop.turn(way), { text: true }))];
  const sizes = (): Rows => {
    const look = crop.look();
    const typed = (i: 0 | 1) => (value: string): void => {
      const n = Number(value.replace(/[^\d.]/g, ''));
      if (!(n > 0)) return;
      crop.size(i, n, true);
      crop.done();
    };
    const note = sizeNote(look);
    return [
      [{ kind: 'field', id: 'width', label: '宽', value: String(look.out.w), commit: typed(0) }, { kind: 'field', id: 'height', label: '高', value: String(look.out.h), commit: typed(1) }],
      ...(note ? [[act('size-note', note, undefined, () => {}, { still: true })]] : []),
      [act('real', look.sized || look.out.held ? `照框里的 ${look.out.from[0]} × ${look.out.from[1]}` : '现在是框里原来的大小', undefined, crop.real, { disabled: !look.sized })],
    ];
  };
  const choices = (): FillChoice[] => fillsOf(['jpeg', 'cmyk'].includes(desk.paper()!.kind), tone());
  /** 「自己挑颜色」：外框不重画自己画的东西，样子自己听着换。挑着时边上跟着变；收起取色板（或收起这一层）算一步。 */
  const own: Mount = (host) => {
    const box = host.ownerDocument.createElement('div');
    box.className = 'cc-swatches';
    box.innerHTML = '<label class="cc-b" data-id="fill-own" title="自己挑颜色"><span class="cc-swatch"></span><input type="color" aria-label="自己挑颜色"></label>';
    const [label, dot, input] = [box.querySelector('label')!, box.querySelector('span')!, box.querySelector('input')!];
    let picking = false;
    const draw = (): void => {
      if (!desk.paper()) return;
      const { fill } = crop.look();
      const mine = ownFill(fill, choices());
      label.classList.toggle('cc-on', mine);
      dot.style.background = mine ? fill : RAINBOW;
      const value = /^#[0-9a-f]{6}$/i.test(fill) ? fill.toLowerCase() : '#ffffff';
      if (input.value !== value) input.value = value;
    };
    const end = (): void => {
      if (!picking) return;
      picking = false;
      crop.done();
    };
    input.addEventListener('input', () => {
      picking = true;
      crop.fill(input.value, true);
    });
    // 不听 `change`：系统的 WebKit 里每换一个颜色都跟着发一次。
    input.addEventListener('blur', end);
    host.append(box);
    draw();
    const off = subscribe(draw);
    return () => {
      off();
      end();
      box.remove();
    };
  };
  const fills = (): Rows => {
    const { fill } = crop.look();
    return [
      [{ kind: 'swatches', id: 'fills', label: '底色', value: fill, options: choices().map(({ id, label, css }) => ({ value: id, label, css })), pick: (value) => crop.fill(value) }, { kind: 'custom', id: 'own-fill', mount: own }],
      [act('blur', '照片模糊', undefined, () => crop.fill('blur'), { on: fill === 'blur' })],
    ];
  };
  /** 十二样里摆不下的几样。 */
  const others = (): Rows => {
    const look = crop.look();
    // 填哪一格就照哪一格的意思走，不看面板上那颗钉子。
    const typed = (i: number, all: boolean) => (value: string): void => {
      const digits = value.replace(/[^\d.]/g, '');
      const n = Number(digits);
      if (digits === '' || !(n >= 0)) return;
      crop.pad(i, n, true, all);
      crop.done();
    };
    const even = look.pad.every((v) => v === look.pad[0]);
    const rounds = [[0, '直角'], [10, '小圆角'], [25, '中圆角'], [50, '大圆角'], [100, '最圆']] as const;
    return [
      [act('quad', look.squared ? '四角再拖一下' : '四角拉正', undefined, crop.quad, { goto: true }), ...(look.squared ? [act('quad-off', '不拉正了', undefined, crop.unsquare)] : [])],
      [{ kind: 'field', id: 'pad', label: '四边扩', value: even ? String(look.pad[0]) : '', ...(even ? {} : { placeholder: '各不同' }), commit: typed(0, true) }, act('square', '补成正方形', undefined, crop.even, { disabled: look.square })],
      ['上', '右', '下', '左'].map((label, i) => ({ kind: 'field' as const, id: `pad-${i}`, label, value: String(look.pad[i]), commit: typed(i, false) })),
      [choice('round', '圆角', String(look.round), rounds.map(([v, label]) => [String(v), label]), (value) => {
        crop.round(Number(value), true);
        crop.done();
      })],
      [act('blank', '去掉四周的空白', undefined, crop.blank)],
      [act('reset', '恢复成没裁过', undefined, crop.reset, { disabled: look.plain })],
      [act('original', '看原来的', undefined, () => crop.peek(true), { goto: true })],
      [act('helper', helper.label, undefined, helper.run, { goto: true })],
    ];
  };

  let made: { key: string; bar: PhoneMode } | null = null;
  return (roomy) => {
    const { on, lock, up, tool, peek, use, leveling } = crop.state.get();
    if (!on) return made = null;
    const look = crop.look();
    const steps = desk.steps();
    const beside = panelled();
    const word = roomy || touch;
    const key = JSON.stringify([beside, word, lock, up, tool, peek, use?.id, leveling, steps, look, tone(), chrome.layout.get().wide]);
    if (made?.key === key) return made.bar;
    const back: [Act, Act] = [
      act('undo', '撤销', 'undo', desk.undo, { keys: '⌘Z', disabled: !steps.undo }),
      act('redo', '重做', 'redo', desk.redo, { keys: '⇧⌘Z', disabled: !steps.redo }),
    ];
    let groups: Groups;
    if (peek && !beside) groups = [[act('original', '看原来的', ICONS.eye, () => crop.peek(false), { text: true, on: true })]]; // 条上没地方按住：点一下看，再点一下回来
    else if (tool === 'quad') groups = [...(touch ? [] : [[...back]]), [act('quad-stop', '不拉了', undefined, crop.put), act('quad-go', '拉正', undefined, crop.square, { disabled: !look.ready })]];
    else if (beside) groups = [[...back], [act('before', '看原来的', ICONS.eye, glance, { text: true, on: peek })]];
    else {
      const open = (id: string, label: string, icon: Opener['icon'], rows: () => Rows): Opener => ({ kind: 'open', id, label, icon, text: word, rows });
      const named = look.ratios.find(({ id }) => id === lock);
      const ratio = word && use ? USES.find(({ id }) => id === use.id)!.label : word && lock && lock !== 'own' && named ? (lock === 'orig' ? '原图比例' : named.label) : '比例';
      const { fill } = look;
      const main: BarItem[] = [
        open('ratio', ratio, ICONS.ratio, ratios),
        open('level', look.tilt !== 0 && word ? degrees(look.tilt) : '拉直', ICONS.level, tilts),
        open('turn', '翻转', ICONS.mirror, turns),
        open('size', '尺寸', ICONS.size, sizes),
        // 最窄的手机放不下六颗：它收进「更多」，「完成」不用滑就看得见。
        ...(look.edged ? [{ ...open('fill', '底色', { swatch: fill === 'none' ? CHECK : fill === 'blur' ? tone() : fill }, fills), again: true, fold: { into: 'crop-more', rank: 0 } }] : []),
        open('crop-more', '更多', 'more', others),
      ];
      const reopen = !touch && chrome.layout.get().wide ? [[act('crop-panel', '裁剪面板', ICONS.panel, () => crop.set({ shut: false }))]] : [];
      groups = [...reopen, main, ...(touch ? [] : [[...back]])];
    }
    made = { key, bar: { groups, done: crop.leave, both: true, ...(touch && !peek ? { back } : {}) } };
    return made.bar;
  };
}
