// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 条和层里的东西怎么画。同一个地方再画一次：键一样的沿用原来的节点（打着字的输入框、挂着的自定义内容都不动），
 * 只改上面的字和状态。
 */
import { isComposingKey } from '@openartifactsai/ui/keys';
import type { Act, Icon, Item, Mount, Opener } from './index.ts';
import { iconElement, type OwnIcon } from './icons.ts';

export interface ItemHost {
  doc: Document;
  /** 点了一颗 Act。 */
  act(item: Act): void;
  /** 点了一颗 Opener；`button` 是点的那颗。 */
  open(item: Opener, button: HTMLElement): void;
  /** 这颗 Opener 的层开着没有。 */
  isOpen(item: Opener, button: HTMLElement): boolean;
}

/** 画得出来的：层里的东西，加上只能摆在条上的开层按钮。 */
export type Drawable = Item | Opener;

export interface View { el: HTMLElement; update(item: Drawable): void; drop(): void }

export function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const attr = (node: Element, name: string, value: string | null): void => {
  if (value === null) node.removeAttribute(name);
  else if (node.getAttribute(name) !== value) node.setAttribute(name, value);
};

/** 按钮里的图标和字。`face` 一样时不重画。 */
export function face(button: HTMLElement, icon: Icon | OwnIcon | { swatch: string } | undefined, text: string | null): void {
  const doc = button.ownerDocument;
  const signature = JSON.stringify([icon ?? null, text]);
  if (button.dataset.face === signature) return;
  button.dataset.face = signature;
  button.textContent = '';
  if (icon !== undefined) {
    if (typeof icon === 'object' && 'swatch' in icon) {
      const dot = el(doc, 'span', 'cc-swatch');
      dot.style.background = icon.swatch;
      button.append(dot);
    } else button.append(iconElement(doc, icon));
  }
  if (text !== null) button.append(el(doc, 'span', 'cc-text', text));
}

export function button(doc: Document, className: string): HTMLButtonElement {
  const node = el(doc, 'button', className);
  node.type = 'button';
  return node;
}

/** 变灰。给了一句话的（为什么现在不能用）写进悬停提示，也念给读屏。 */
function grey(node: HTMLButtonElement, disabled: boolean | string | undefined, title: string | null): void {
  const why = typeof disabled === 'string' && disabled !== '' ? disabled : null;
  node.disabled = disabled !== undefined && disabled !== false;
  attr(node, 'title', why ?? title);
  attr(node, 'aria-description', why);
}

function view(host: ItemHost, item: Drawable, tile: boolean): View {
  const { doc } = host;
  let current = item;
  const plain = (node: HTMLElement, update: (next: Drawable) => void, drop: () => void = () => {}): View => ({
    el: node,
    update: (next) => { current = next; update(next); },
    drop: () => { drop(); node.remove(); },
  });

  if (item.kind === 'act') {
    const node = item.still ? el(doc, 'span', 'cc-b cc-still') : button(doc, 'cc-b');
    if (!item.still) node.addEventListener('click', () => host.act(current as Act));
    return plain(node, (next) => {
      const a = next as Act;
      const text = a.icon === undefined || a.text || tile ? a.label : null;
      face(node, a.icon, text);
      node.classList.toggle('cc-t', text !== null);
      node.classList.toggle('cc-on', a.on === true);
      attr(node, 'data-id', a.id);
      attr(node, 'aria-label', a.label);
      if (!a.still) grey(node as HTMLButtonElement, a.disabled, a.keys ? `${a.label} ${a.keys}` : a.label);
      attr(node, 'aria-pressed', a.on === undefined ? null : String(a.on));
      attr(node, 'data-goto', a.goto ? '' : null);
      attr(node, 'data-ca-card', a.card ? '' : null);
    });
  }
  if (item.kind === 'open') {
    const node = button(doc, 'cc-b');
    node.addEventListener('click', () => host.open(current as Opener, node));
    return plain(node, (next) => {
      const o = next as Opener;
      const text = tile || o.text === true;
      face(node, o.icon, text ? o.label : null);
      node.classList.toggle('cc-t', text);
      const open = host.isOpen(o, node);
      node.classList.toggle('cc-on', o.on === true || open);
      attr(node, 'data-id', o.id);
      attr(node, 'aria-label', o.label);
      attr(node, 'title', o.label);
      attr(node, 'aria-expanded', String(open));
      attr(node, 'data-opens', o.id);
    });
  }
  if (item.kind === 'choice' || item.kind === 'swatches') {
    const node = el(doc, 'div', item.kind === 'choice' ? 'cc-seg' : 'cc-swatches');
    node.setAttribute('role', 'group');
    return plain(node, (next) => {
      const c = next as Extract<Item, { kind: 'choice' | 'swatches' }>;
      attr(node, 'data-id', c.id);
      attr(node, 'aria-label', c.label);
      const keys = c.options.map((o) => o.value).join('\n');
      if (node.dataset.keys !== keys) {
        node.dataset.keys = keys;
        node.textContent = '';
        for (const option of c.options) {
          const b = button(doc, 'cc-b');
          b.dataset.value = option.value;
          b.addEventListener('click', () => (current as typeof c).pick(option.value));
          node.append(b);
        }
      }
      c.options.forEach((option, i) => {
        const b = node.children[i] as HTMLButtonElement;
        const on = c.value === option.value;
        if (c.kind === 'swatches') face(b, { swatch: (option as { css: string }).css }, null);
        else {
          const icon = (option as { icon?: Icon }).icon;
          face(b, icon, icon === undefined ? option.label : null);
          b.classList.toggle('cc-t', icon === undefined);
        }
        b.classList.toggle('cc-on', on);
        attr(b, 'aria-label', option.label);
        attr(b, 'title', option.label);
        attr(b, 'aria-pressed', String(on));
      });
    });
  }
  if (item.kind === 'switch') {
    const node = button(doc, 'cc-b cc-switch');
    node.setAttribute('role', 'switch');
    const label = el(doc, 'span', 'cc-text');
    node.append(label, el(doc, 'span', 'cc-track'));
    node.addEventListener('click', () => (current as Extract<Item, { kind: 'switch' }>).toggle());
    return plain(node, (next) => {
      const s = next as Extract<Item, { kind: 'switch' }>;
      label.textContent = s.label;
      grey(node, s.disabled, null);
      attr(node, 'data-id', s.id);
      attr(node, 'aria-checked', String(s.on));
    });
  }
  if (item.kind === 'field') {
    const node = el(doc, 'label', 'cc-field');
    const label = el(doc, 'span', 'cc-text');
    const input = el(doc, 'input');
    node.append(label, input);
    let committed = item.value;
    const commit = (): void => {
      if (input.value === committed) return;
      committed = input.value;
      (current as Extract<Item, { kind: 'field' }>).commit(input.value);
    };
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (event) => {
      if (isComposingKey(event) || event.key !== 'Enter') return;
      event.preventDefault();
      commit();
    });
    return plain(node, (next) => {
      const f = next as Extract<Item, { kind: 'field' }>;
      label.textContent = f.label;
      attr(node, 'data-id', f.id);
      attr(input, 'placeholder', f.placeholder ?? null);
      // 正在打的字不盖掉。
      if (doc.activeElement !== input) {
        input.value = f.value;
        committed = f.value;
      }
    });
  }
  const node = el(doc, 'div', 'cc-custom');
  node.dataset.id = item.id;
  let unmount: (() => void) | null = null;
  let mounted: Mount | null = null;
  return plain(
    node,
    (next) => {
      const c = next as Extract<Item, { kind: 'custom' }>;
      if (mounted !== null) return;
      mounted = c.mount;
      unmount = c.mount(node);
    },
    () => { unmount?.(); unmount = null; },
  );
}

/** 一个容器里画过的东西。 */
export interface Drawn { views: Map<string, View>; signature: string }
export const emptyDrawn = (): Drawn => ({ views: new Map(), signature: '' });

const keyOf = (item: Drawable): string => `${item.kind}:${item.id}`;

/** 取一颗（没有就做一颗）并按新数据改好。 */
export function itemView(host: ItemHost, drawn: Drawn, key: string, item: Drawable, tile = false): View {
  let found = drawn.views.get(key);
  if (!found) {
    found = view(host, item, tile);
    drawn.views.set(key, found);
  }
  found.update(item);
  return found;
}

export function dropItems(drawn: Drawn, keep: ReadonlySet<string> = new Set()): void {
  for (const [key, v] of drawn.views) {
    if (keep.has(key)) continue;
    v.drop();
    drawn.views.delete(key);
  }
  if (keep.size === 0) drawn.signature = '';
}

/** 一层里的各行。`tile`：图标底下带字（iPhone 的 ＋）。开层的按钮只有收进来的那几颗（`again`）。 */
export function drawRows(host: ItemHost, container: HTMLElement, drawn: Drawn, rows: readonly (readonly Drawable[])[], tile = false): void {
  const signature = rows.map((row) => row.map(keyOf).join(',')).join('|');
  const keep = new Set(rows.flatMap((row) => row.map(keyOf)));
  dropItems(drawn, keep);
  if (drawn.signature !== signature) {
    drawn.signature = signature;
    container.textContent = '';
    for (const row of rows) {
      const line = el(host.doc, 'div', row.length === 1 && row[0]!.kind !== 'custom' ? 'cc-row cc-one' : 'cc-row');
      for (const item of row) line.append(itemView(host, drawn, keyOf(item), item, tile).el);
      container.append(line);
    }
    return;
  }
  for (const item of rows.flat()) itemView(host, drawn, keyOf(item), item, tile);
}
