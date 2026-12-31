// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 点选没下好时的小卡：没下过、正在下、没下下来、自己挑文件，和缩在角上的那一条。只管长什么样、摆在哪；什么时候出哪一张在 pick-gate.ts。 */
import type { Point } from './sight.ts';

export interface PickLook {
  kind: 'absent' | 'loading' | 'failed' | 'files' | 'side';
  got: number;
  size: number;
  why: string;
  files: { name: string; size: number; done: boolean; url: string }[];
  /** 刚按了，还没回音。 */
  busy: boolean;
  /** 挑来的不对，哪一份。 */
  said: string;
}
export interface PickCard {
  show(look: PickLook | null): void;
  /** 贴着这一点（内容里的），`null` 摆在底边上面正中。 */
  place(p: Point | null): void;
  stop(): void;
}
export interface PickCardHost {
  content: HTMLElement;
  touch: boolean;
  /** 底下压住了多高。 */
  low(): number;
  start(): void;
  close(): void;
  byHand(): void;
  choose(files: readonly File[]): void;
  /** 按了小卡外面的地方。 */
  outside(): void;
  /** 在浏览器里打开一个地址；不能就是 `null`。 */
  visit: ((url: string) => void) | null;
}

const X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
/** 顶上那两角占的；iPhone 上圈一块时底边那条有两排，露在外框说的外面一排。 */
const TOP = 52;
const SECOND_ROW = 64;
const GAP = 18;
const mb = (bytes: number, round = Math.round): number => round(bytes / 1e6);
const sized = (bytes: number): string => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${mb(bytes)} MB`);

export function createPickCard({ content, touch, low, start, close, byHand, choose, outside, visit }: PickCardHost): PickCard {
  let card: HTMLElement | null = null;
  let chooser: HTMLInputElement | null = null;
  let drawn = '';
  let docked = false;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, name = '', ...inside: (Node | string)[]): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (name) node.className = name;
    node.append(...inside);
    return node;
  };
  const button = (id: string, text: string, run: () => void, main = false): HTMLButtonElement => {
    const node = Object.assign(el('button', '', text), { type: 'button', onclick: run });
    node.dataset.id = id;
    if (main) node.dataset.main = '';
    return node;
  };
  const cross = (label: string): HTMLButtonElement => {
    const node = button('pick-close', '', close);
    node.className = 'im-dl-x';
    node.ariaLabel = label;
    node.innerHTML = X;
    return node;
  };
  const row = (...inside: (Node | string)[]): HTMLElement => el('div', 'im-dl-go', ...inside);
  const count = (): HTMLElement => el('span', 'im-dl-n');

  function made(): HTMLElement {
    if (card) return card;
    card = el('div', 'im-dl');
    card.role = 'group';
    card.ariaLabel = '点选要先下载';
    if (touch) card.dataset.touch = '';
    for (const kind of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'wheel', 'click', 'dblclick', 'contextmenu']) card.addEventListener(kind, (event) => event.stopPropagation());
    document.addEventListener('pointerdown', away, true);
    content.append(card);
    return card;
  }
  function away(event: Event): void {
    if (card && !card.hidden && !event.composedPath().includes(card)) outside();
  }
  function pickFiles(): void {
    if (!chooser) {
      chooser = Object.assign(el('input'), { type: 'file', multiple: true, hidden: true });
      chooser.addEventListener('change', () => {
        const files = [...chooser!.files ?? []];
        chooser!.value = '';
        if (files.length) choose(files);
      });
      content.append(chooser);
    }
    chooser.click();
  }
  function inside({ kind, size, why, files }: PickLook): (Node | string)[] {
    if (kind === 'side') return [count(), cross('取消下载')];
    if (kind === 'loading') return [el('b', '', '正在下载'), el('div', 'im-dl-bar', el('i')), row(count(), button('pick-cancel', '取消', close))];
    if (kind === 'failed') return [cross('先不下'), el('b', '', '没下下来'), el('p', '', why), row(...(touch ? [] : [button('pick-files', '自己挑文件', byHand)]), button('pick-start', '再试', start, true))];
    if (kind === 'files') return [
      cross('先不下'), el('b', '', '在浏览器里下好这几个，再挑进来'),
      el('ul', 'im-dl-files', ...files.map(({ name, size, url }) => {
        const line = visit ? button('pick-get', '', () => visit(url)) : el('span');
        line.append(el('span', 'im-dl-name', name), el('span', 'im-dl-n', sized(size)));
        return el('li', '', line);
      })),
      el('p', 'im-dl-said'), row(button('pick-choose', '挑文件', pickFiles, true)),
    ];
    return [cross('先不下'), el('b', '', '点一下选中一整样'), el('p', '', `要先下载 ${mb(size)} MB，只下一次。不下也能拖框，再拖边改形状。`), row(button('pick-start', '下载', start, true))];
  }

  return {
    show(look) {
      if (!look) {
        if (card) card.hidden = true;
        drawn = '';
        return;
      }
      const node = made();
      const { kind, got, size, busy, said, files } = look;
      const key = JSON.stringify([kind, size, look.why, files.map(({ name }) => name)]);
      if (drawn !== key) {
        drawn = key;
        docked = kind === 'side';
        node.dataset.state = kind;
        node.toggleAttribute('data-docked', docked);
        if (docked) node.style.transform = '';
        node.replaceChildren(...inside(look));
      }
      node.hidden = false;
      const main = node.querySelector<HTMLButtonElement>('[data-main]');
      if (main) main.disabled = busy;
      if (kind === 'loading' || kind === 'side') {
        node.querySelector('.im-dl-n')!.textContent = `${kind === 'side' ? '下载 ' : ''}${mb(got, Math.floor)} / ${mb(size)} MB`;
        const bar = node.querySelector<HTMLElement>('i');
        if (bar) bar.style.width = `${size ? Math.min(100, (got / size) * 100) : 0}%`;
      }
      if (kind === 'files') {
        node.querySelectorAll('li').forEach((line, index) => line.toggleAttribute('data-done', files[index]!.done));
        node.querySelector('.im-dl-said')!.textContent = said;
        main!.textContent = busy ? '正在收…' : '挑文件';
      }
    },
    place(p) {
      if (!card || card.hidden || docked) return;
      const [w, h, all] = [card.offsetWidth, card.offsetHeight, content.clientWidth];
      const end = content.clientHeight - Math.max(64, low()) - (touch ? SECOND_ROW : 0) - 10;
      const under = p && p[1] + GAP + h <= end;
      const x = p ? Math.max(8, Math.min(all - w - 8, p[0] - w / 2)) : (all - w) / 2;
      const y = p ? (under ? p[1] + GAP : Math.min(end - h, p[1] - GAP - h)) : end - h;
      const at = `translate(${Math.round(x)}px, ${Math.round(Math.max(TOP, y))}px)`;
      if (card.style.transform !== at) card.style.transform = at;
    },
    stop() {
      document.removeEventListener('pointerdown', away, true);
      card?.remove();
      chooser?.remove();
    },
  };
}
