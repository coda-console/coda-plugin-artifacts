// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 放图：挑一张、粘贴、拖进来。字节先交给宿主，再加一层；多大、放哪由模块照原图的比例算进框里。
 * 等它回来的这一会儿，框里先垫着浏览器自己解的那张；浏览器解不了的（HEIC）先画个虚线框。
 * 到了的时候人多半在做别的：只加上，手上空着才顺手选中它。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { FIELDS, type Desk } from './desk.ts';
import type { Pieces } from './pieces.ts';
import type { Point } from './sight.ts';
import type { Stage } from './stage.ts';
import { FAR } from './typing.ts';

/** 放进来占画宽、画高的多少；比这小的最多放大一倍。 */
const SHARE = 0.36;
const MOST = 2;
/** 垫着的最多留多久，毫秒：从加上那一层算起。 */
const KEEP_MS = 10_000;

interface Coming { node: HTMLElement; /** 框照着哪一张底图算的。 */ src: string; /** 照片的坐标。 */ box: [x: number, y: number, w: number, h: number]; /** 已经加上的那一层。 */ id: string | null; until: number }

export interface Placing {
  pick(): void;
  /** 每一帧：垫着的跟着画面摆，真的画上来了就收。 */
  tick(): void;
  stop(): void;
}
export interface PlacingHost { desk: Desk; content: HTMLElement; /** 垫着的放在它前面。 */ before: HTMLElement; chrome: Chrome; pieces: Pieces; stage: Stage; /** 放好了能不能顺手选中它：正写着交给助手的话时不能，话会跟着换到它身上。 */ free(): boolean; again(): void }

const nameOf = (file: File): string => {
  const name = [...file.name.replace(/\.\w+$/, '').replace(/[\u0000-\u001f\u007f]/g, '').trim()];
  return name.length === 0 || /^image$/i.test(name.join('')) ? '小图' : name.length > 24 ? `${name.slice(0, 23).join('')}…` : name.join('');
};
const imageOf = (data: DataTransfer | null): File | undefined => [...(data?.files ?? [])].find((file) => file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name));

export function createPlacing({ desk, content, before, chrome, pieces, stage, free, again }: PlacingHost): Placing {
  const { camera, touch } = desk;
  const coming = new Set<Coming>();
  let stopped = false;
  const input = document.createElement('input');
  Object.assign(input, { type: 'file', accept: 'image/*', hidden: true });
  input.dataset.pick = '';
  content.append(input);

  const drop = (one: Coming): void => {
    one.node.remove();
    coming.delete(one);
  };
  async function add(file: File, at?: Point): Promise<void> {
    if (!desk.mayEdit()) return desk.say(desk.viewing() ? '正在看旧版本，回到现在再放' : '这张图只能看，先另存一份');
    desk.hold({});
    if (touch) chrome.close();
    const { src } = desk.paper()!;
    const { w, h } = desk.plane()!;
    const [cx, cy] = at ?? camera.fromScreen(camera.middle());
    // 正中钉在照片的那一点上：照片歪着、翻着，图也摆得正。
    const on = desk.sight.onPaper(desk.docs(), [Math.min(w, Math.max(0, cx)), Math.min(h, Math.max(0, cy))]);
    if (!on) return desk.say(FAR);
    const [x, y] = on;
    const boxed = (width: number, height: number): Coming['box'] => [Math.round(x - width / 2), Math.round(y - height / 2), Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
    const node = document.createElement('div');
    node.className = 'im-coming';
    const one: Coming = { node, src, box: boxed(w * SHARE, h * SHARE), id: null, until: Infinity };
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.alt = '';
    image.src = url;
    const decoded = image.decode().then(() => {
      const k = Math.min(MOST, (w * SHARE) / image.naturalWidth, (h * SHARE) / image.naturalHeight);
      one.box = boxed(image.naturalWidth * k, image.naturalHeight * k);
      node.append(image);
    }, () => void (node.dataset.blank = ''));
    coming.add(one);
    before.before(node);
    const name = nameOf(file);
    const here = desk.awaiting(name);
    try {
      const [{ key }] = await Promise.all([desk.layers.upload(file), decoded]);
      if (stopped) return;
      again();
      const id = desk.newId('pic');
      const added = desk.arrive({ do: 'add', src, layer: id, data: { kind: 'picture', name: desk.named(name), px: key, fit: one.box } });
      here();
      if (!(await added) || stopped) return drop(one);
      one.id = id;
      one.until = performance.now() + KEEP_MS;
      if (free()) desk.offer({ picked: { id, p: null } });
    } catch (error) {
      drop(one);
      if (!stopped) desk.say((error as { code?: string }).code === 'unavailable' ? '没连上，这张没放进来，再试一次' : (error as Error).message || '这张图打不开，换一张试试');
    } finally {
      here();
      URL.revokeObjectURL(url);
      again();
    }
  }

  const typing = (event: Event): boolean => Boolean((event.composedPath()[0] as Element | undefined)?.matches?.(FIELDS));
  const picked = (): void => {
    const file = input.files?.[0];
    input.value = '';
    if (file) void add(file);
  };
  const paste = (event: ClipboardEvent): void => {
    const file = imageOf(event.clipboardData);
    if (!file || typing(event)) return;
    event.preventDefault();
    void add(file);
  };
  const over = (event: DragEvent): void => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = desk.mayEdit() ? 'copy' : 'none';
  };
  const dropped = (event: DragEvent): void => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    const file = imageOf(event.dataTransfer);
    const { x, y } = content.getBoundingClientRect();
    if (file) void add(file, camera.fromScreen([event.clientX - x, event.clientY - y]));
    else desk.say('只能放图片');
  };
  input.addEventListener('change', picked);
  window.addEventListener('paste', paste);
  content.addEventListener('dragover', over);
  content.addEventListener('drop', dropped);

  return {
    pick() {
      if (!desk.mayEdit()) return;
      desk.hold({});
      input.click();
    },
    tick() {
      for (const one of coming) {
        one.node.hidden = desk.viewing() || desk.paper()?.src !== one.src; // 旧版本里没有它；底图换过，它也放不进来了
        const layer = one.id === null ? null : desk.layer(one.id);
        if (one.id !== null && (!layer || performance.now() > one.until || (pieces.fresh(stage.facts().n, layer) && stage.shown()))) {
          drop(one);
          continue;
        }
        const at = one.node.hidden ? null : desk.sight.across(desk.docs(), layer ? [...layer.at!, ...layer.size!] as Coming['box'] : one.box);
        if (at) {
          const [left, top, right, bottom] = camera.boxToScreen(at);
          Object.assign(one.node.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
        } else one.node.hidden = true; // 裁法刚变，那儿画不出来了
        if (one.id !== null) again();
      }
    },
    stop() {
      stopped = true;
      window.removeEventListener('paste', paste);
      content.removeEventListener('dragover', over);
      content.removeEventListener('drop', dropped);
      input.remove();
      for (const one of [...coming]) drop(one);
    },
  };
}
