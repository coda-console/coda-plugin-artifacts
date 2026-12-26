// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 中间那一块：一行画面状态、一张参数清单。交进来要画的样子（`Sheet`），变了的行才动；点了什么经 `ListHost` 交出去。
 * 正在改的那个输入框归这里管，重画时不碰它。
 */
import type { ParamValue } from '@openartifactsai/runtime';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { readField } from './field.ts';
import type { Status, StatusAct } from './status.ts';
import type { Mark } from './talk.ts';

export interface Row {
  name: string;
  value: ParamValue;
  /** 正试着的，和现在一样就没有；`null`：会删掉。 */
  to?: ParamValue | null;
  /** 看旧版本和现在比：现在是什么；`null`：现在没有它了。一样就没有。 */
  now?: ParamValue | null;
  /** 那一版里没有它，和现在比时才摆出来。 */
  none?: boolean;
  /** 接着的画面没认出它。 */
  unread?: boolean;
  mark?: Mark;
}

export interface Sheet {
  /** `null`：不摆画面那一行（看旧版本时）。 */
  status: Status | null;
  rows: readonly Row[];
  /** 只能看。 */
  old: boolean;
  /** 选中的、点到的那样东西由它们管的、开着的批注说的。 */
  picked: ReadonlySet<string>;
  /** 没有行时写的话。 */
  empty: string;
}

export interface ListHost {
  live(act: StatusAct): Promise<void>;
  set(name: string, value: ParamValue): void;
  pick(name: string): void;
  /** 点到的那一叠名字里换一个。 */
  name(at: number): void;
  press(mark: Mark): void;
  /** 点了清单上空着的地方。 */
  blank(): void;
  say(text: string): void;
  /** 开始、结束就地改。 */
  editing(on: boolean): void;
  touch: boolean;
}

export interface List {
  draw(sheet: Sheet): void;
  /** 让这一行看得见；`false`：没有这一行。 */
  reveal(name: string): boolean;
  rectOf(name: string): DOMRect | null;
  /** 这一行名字和值之间空着的地方；正在改的那一行没有。 */
  gapOf(name: string): { x: number; y: number; w: number; h: number } | null;
  /** 眼前露着的几行（中间那条线没被外框、键盘压住），从上到下。 */
  seen(): string[];
  /** 收起正在改的那个框：`true` 写进去，`false` 不要了。 */
  finish(save: boolean): void;
  editing(): string | null;
  destroy(): void;
}

export const wordOf = (value: ParamValue): string => (typeof value === 'boolean' ? (value ? '开' : '关') : String(value));

interface Drawn { root: HTMLElement; name: HTMLElement; value: HTMLElement; mark: HTMLElement | null; look: string; marked: string }

/** 行尾两种标记的样子（24×24 描边）。 */
const MARKS = {
  tune: '<path d="M4 8h8M18 8h2M4 16h2M12 16h8"/><circle cx="15" cy="8" r="2.500"/><circle cx="9" cy="16" r="2.500"/>',
  talk: '<path d="M12 4.300c4.700 0 8.200 3.100 8.200 7.200s-3.500 7.200-8.200 7.200c-1.100 0-2.100-.2-3.100-.5L4.500 19.700l1.200-3.700c-1.200-1.200-1.900-2.800-1.900-4.500 0-4.100 3.500-7.200 8.200-7.200z"/>',
};

export function createList(container: HTMLElement, host: ListHost): List {
  const doc = container.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const page = el('div', `tn-page${host.touch ? ' tn-touch' : ''}`);
  const statusRow = el('div', 'tn-live');
  statusRow.setAttribute('role', 'status');
  const rowsBox = el('div', 'tn-rows');
  const emptyBox = el('p', 'tn-empty');
  page.append(statusRow, rowsBox, emptyBox);
  container.append(page);

  const drawn = new Map<string, Drawn>();
  let sheet: Sheet = { status: null, rows: [], old: false, picked: new Set(), empty: '' };
  let statusLook = '';
  let edit: { name: string; input: HTMLInputElement; shown: string } | null = null;

  function drawStatus(status: Status | null): void {
    const look = JSON.stringify(status);
    if (look === statusLook) return;
    statusLook = look;
    statusRow.hidden = status === null;
    if (!status) return;
    statusRow.dataset.kind = status.kind;
    const acts = status.acts.map((act) => {
      const button = el('button', `tn-act tn-${act.look}`, act.label);
      button.type = 'button';
      button.dataset.live = act.do;
      if (act.do === 'unpick') button.dataset.caKeep = '';
      button.onclick = () => {
        for (const one of acts) one.disabled = true;
        // 成了状态会跟着变、整行重画；没成要能再点。
        void host.live(act).finally(() => { for (const one of acts) one.disabled = false; });
      };
      return button;
    });
    const words = el('span', 'tn-said', status.text);
    status.names?.list.forEach((name, i) => {
      const button = el('button', 'tn-part', name);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(i === status.names!.at));
      button.onclick = () => host.name(i);
      words.append(button);
    });
    words.classList.toggle('tn-parts', status.names !== undefined);
    statusRow.replaceChildren(el('i', 'tn-lamp'), words, ...acts);
  }

  /** `keyboard`：用键盘打开的，改完把焦点还给那个值；点开的不还，免得留个框像还在改。 */
  function start(name: string, keyboard: boolean): void {
    finish(true);
    const row = drawn.get(name);
    const now = sheet.rows.find((one) => one.name === name);
    if (!row || !now) return;
    const input = el('input', 'tn-input');
    const shown = String(now.value);
    input.value = shown;
    input.type = 'text';
    // iPhone 的数字键盘没有负号：负数给整套键盘。
    if (typeof now.value === 'number' && now.value >= 0) input.inputMode = 'decimal';
    input.enterKeyHint = 'done';
    input.autocomplete = 'off';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', name);
    edit = { name, input, shown };
    row.value.replaceWith(input);
    row.root.classList.add('tn-editing');
    input.onkeydown = (event) => {
      if (isComposingKey(event) || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Enter');
      if (keyboard) focus(name);
    };
    input.onblur = () => {
      if (edit?.input === input) finish(true);
    };
    input.focus({ preventScroll: true });
    input.select();
    host.editing(true);
    reveal(name);
  }
  const focus = (name: string): void => drawn.get(name)?.value.focus({ preventScroll: true });

  function finish(save: boolean): void {
    if (!edit) return;
    const { name, input, shown } = edit;
    edit = null;
    const row = drawn.get(name);
    if (input.isConnected && row) input.replaceWith(row.value);
    row?.root.classList.remove('tn-editing');
    host.editing(false);
    const now = sheet.rows.find((one) => one.name === name);
    if (!save || !now) return;
    const read = readField(input.value, now.value, shown);
    if ('problem' in read) host.say(read.problem);
    else if ('value' in read) host.set(name, read.value);
  }

  function valueButton(name: string): HTMLButtonElement {
    const button = el('button', 'tn-value');
    button.type = 'button';
    button.dataset.value = name;
    button.onclick = (event) => {
      const now = sheet.rows.find((one) => one.name === name);
      if (!now || sheet.old) return;
      if (typeof now.value === 'boolean') {
        finish(true);
        host.set(name, !now.value);
      } else start(name, event.detail === 0);
    };
    return button;
  }

  function newRow(name: string): Drawn {
    const root = el('div', 'tn-row');
    root.dataset.key = name;
    const label = el('button', 'tn-name', name);
    label.type = 'button';
    label.title = name;
    label.onclick = () => host.pick(name);
    const value = valueButton(name);
    root.append(label, value);
    return { root, name: label, value, mark: null, look: '', marked: '' };
  }

  function drawMark(row: Drawn, mark: Mark | undefined): void {
    const marked = mark ? JSON.stringify(mark) : '';
    if (marked === row.marked) return;
    row.marked = marked;
    row.mark?.remove();
    row.mark = null;
    if (!mark) return;
    const button = el('button', `tn-mark${mark.fresh ? ' tn-fresh' : ''}${mark.kind === 'draft' ? ' tn-draft' : ''}${mark.done ? ' tn-done' : ''}`);
    button.type = 'button';
    button.dataset.mark = mark.thread;
    // 外框认的两样：开着的卡片由这边自己收；点了开「调整」那一块。
    button.dataset.caKeep = '';
    if (mark.kind === 'tune') button.dataset.opens = 'tune';
    button.setAttribute('aria-label', mark.label);
    button.title = mark.label;
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${mark.kind === 'tune' ? MARKS.tune : MARKS.talk}</svg>`;
    button.onclick = () => host.press(mark);
    row.root.append(button);
    row.mark = button;
  }

  function drawRow(row: Drawn, { name, value, to, now, none, unread, mark }: Row, trying: boolean): void {
    drawMark(row, mark);
    const { old } = sheet;
    const picked = sheet.picked.has(name);
    const changed = to !== undefined;
    const look = JSON.stringify([value, changed ? [to] : null, now === undefined ? null : [now], none, unread, trying, old, picked]);
    if (look === row.look) return;
    row.look = look;
    const { root, value: button } = row;
    root.classList.toggle('tn-changed', changed);
    root.classList.toggle('tn-dim', trying && !changed);
    root.classList.toggle('tn-differs', now !== undefined);
    root.classList.toggle('tn-picked', picked);
    row.name.setAttribute('aria-pressed', String(picked));
    if (unread) row.name.replaceChildren(name, el('small', 'tn-unread'));
    else row.name.textContent = name;
    if (unread) row.name.lastElementChild!.append(el('span', '', '画面'), '没用到');
    (button as HTMLButtonElement).disabled = old;
    const knob = typeof value === 'boolean' && !changed && now === undefined;
    if (knob) {
      button.setAttribute('role', 'switch');
      button.setAttribute('aria-checked', String(value));
    } else {
      button.removeAttribute('role');
      button.removeAttribute('aria-checked');
    }
    const after = to === null ? '去掉' : to === undefined ? '' : wordOf(to);
    button.setAttribute('aria-label', changed ? `${name} ${wordOf(value)}，正试着 ${after}` : `${name} ${wordOf(value)}`);
    if (knob) button.replaceChildren(el('i', `tn-switch${value ? ' tn-on' : ''}`));
    else if (changed) button.replaceChildren(el('s', '', wordOf(value)), el('em', '', '→'), el('b', '', after));
    else button.replaceChildren(el('span', '', none ? '没有' : wordOf(value)), ...(now === undefined ? [] : [el('small', '', now === null ? '现在没有了' : `现在 ${wordOf(now)}`)]));
  }

  function draw(next: Sheet): void {
    const was = sheet;
    sheet = next;
    if (next.old !== was.old && next.old) finish(false);
    drawStatus(next.status);
    page.classList.toggle('tn-old', next.old);
    const names = new Set(next.rows.map((one) => one.name));
    if (edit && !names.has(edit.name)) finish(false);
    for (const [name, row] of drawn) {
      if (names.has(name)) continue;
      row.root.remove();
      drawn.delete(name);
    }
    const trying = next.rows.some((one) => one.to !== undefined);
    let at = rowsBox.firstElementChild;
    for (const one of next.rows) {
      let row = drawn.get(one.name);
      if (!row) drawn.set(one.name, (row = newRow(one.name)));
      if (row.root === at) at = at.nextElementSibling;
      else rowsBox.insertBefore(row.root, at);
      drawRow(row, one, trying);
    }
    emptyBox.hidden = next.rows.length > 0;
    emptyBox.textContent = next.empty;
  }

  /** 露着的一截：键盘盖住的也不算看得见。 */
  function clear(): { top: number; bottom: number } {
    const box = page.getBoundingClientRect();
    const style = getComputedStyle(page);
    return { top: box.top + parseFloat(style.scrollPaddingTop || '0'), bottom: box.bottom - parseFloat(style.scrollPaddingBottom || '0') };
  }

  function reveal(name: string): boolean {
    const row = drawn.get(name);
    if (!row) return false;
    const at = row.root.getBoundingClientRect();
    const { top, bottom } = clear();
    const by = at.top < top ? at.top - top : at.bottom > bottom ? Math.min(at.bottom - bottom, at.top - top) : 0;
    if (by !== 0) page.scrollBy({ top: by, behavior: 'instant' });
    return true;
  }

  // 真手机上点不能聚焦的地方，输入框不会自己失焦。
  const onDown = (event: PointerEvent): void => {
    if (edit && event.target !== edit.input && !(event.target instanceof Element && event.target.closest('[data-wb-chrome]'))) finish(true);
  };
  doc.addEventListener('pointerdown', onDown, true);
  page.onclick = (event) => {
    if (event.target instanceof Element && !event.target.closest('button, input')) host.blank();
  };

  return {
    draw,
    reveal,
    rectOf: (name) => drawn.get(name)?.root.getBoundingClientRect() ?? null,
    gapOf(name) {
      const row = drawn.get(name);
      if (!row || edit?.name === name) return null;
      const words = doc.createRange();
      words.selectNodeContents(row.name);
      const { right } = row.name.getBoundingClientRect();
      const x = Math.min(right, words.getBoundingClientRect().right);
      const { top, height } = row.root.getBoundingClientRect();
      return { x, y: top, w: row.value.getBoundingClientRect().left - x, h: height };
    },
    seen() {
      const { top, bottom } = clear();
      return sheet.rows.map((one) => one.name).filter((name) => {
        const { top: from, height } = drawn.get(name)!.root.getBoundingClientRect();
        return from + height / 2 > top && from + height / 2 < bottom;
      });
    },
    finish,
    editing: () => edit?.name ?? null,
    destroy() {
      finish(true);
      doc.removeEventListener('pointerdown', onDown, true);
      page.remove();
    },
  };
}
