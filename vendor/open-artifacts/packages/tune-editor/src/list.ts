// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 中间那一块：一行画面状态、一张参数清单。交进来要画的样子（`Sheet`），变了的行才动；点了什么经 `ListHost` 交出去。
 * 正在改的那个输入框归这里管，重画时不碰它。
 */
import type { ParamValue } from '@openartifactsai/runtime';
import { readField } from './field.ts';
import type { Status, StatusAct } from './status.ts';

export interface Row {
  name: string;
  value: ParamValue;
  /** 正试着的，和现在一样就没有；`null`：会删掉。 */
  to?: ParamValue | null;
}

export interface Sheet {
  /** `null`：不摆画面那一行（看旧版本时）。 */
  status: Status | null;
  rows: readonly Row[];
  /** 只能看。 */
  old: boolean;
  /** 选中的那个（看旧版本时）。 */
  picked: string | null;
  /** 没有行时写的话。 */
  empty: string;
}

export interface ListHost {
  live(act: StatusAct): Promise<void>;
  set(name: string, value: ParamValue): void;
  pick(name: string): void;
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
  /** 收起正在改的那个框：`true` 写进去，`false` 不要了。 */
  finish(save: boolean): void;
  editing(): string | null;
  destroy(): void;
}

export const wordOf = (value: ParamValue): string => (typeof value === 'boolean' ? (value ? '开' : '关') : String(value));

interface Drawn { root: HTMLElement; name: HTMLElement; value: HTMLElement; look: string }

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
  let sheet: Sheet = { status: null, rows: [], old: false, picked: null, empty: '' };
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
      button.onclick = () => {
        for (const one of acts) one.disabled = true;
        // 成了状态会跟着变、整行重画；没成要能再点。
        void host.live(act).finally(() => { for (const one of acts) one.disabled = false; });
      };
      return button;
    });
    statusRow.replaceChildren(el('i', 'tn-lamp'), el('span', 'tn-said', status.text), ...acts);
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
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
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
    label.onclick = () => {
      if (sheet.old) host.pick(name);
    };
    const value = valueButton(name);
    root.append(label, value);
    return { root, name: label, value, look: '' };
  }

  function drawRow(row: Drawn, { name, value, to }: Row, trying: boolean): void {
    const { old, picked } = sheet;
    const changed = to !== undefined;
    const look = JSON.stringify([value, changed ? [to] : null, trying, old, picked === name]);
    if (look === row.look) return;
    row.look = look;
    const { root, value: button } = row;
    root.classList.toggle('tn-changed', changed);
    root.classList.toggle('tn-dim', trying && !changed);
    root.classList.toggle('tn-picked', picked === name);
    row.name.tabIndex = old ? 0 : -1;
    if (old) row.name.setAttribute('aria-pressed', String(picked === name));
    else row.name.removeAttribute('aria-pressed');
    (button as HTMLButtonElement).disabled = old;
    const knob = typeof value === 'boolean' && !changed;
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
    else button.replaceChildren(el('span', '', wordOf(value)));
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

  /** 键盘盖住的也不算看得见。 */
  function reveal(name: string): boolean {
    const row = drawn.get(name);
    if (!row) return false;
    const box = page.getBoundingClientRect();
    const at = row.root.getBoundingClientRect();
    const style = getComputedStyle(page);
    const top = box.top + parseFloat(style.scrollPaddingTop || '0');
    const bottom = box.bottom - parseFloat(style.scrollPaddingBottom || '0');
    const by = at.top < top ? at.top - top : at.bottom > bottom ? Math.min(at.bottom - bottom, at.top - top) : 0;
    if (by !== 0) page.scrollBy({ top: by, behavior: 'instant' });
    return true;
  }

  // 真手机上点不能聚焦的地方，输入框不会自己失焦。
  const onDown = (event: PointerEvent): void => {
    if (edit && event.target !== edit.input && !(event.target instanceof Element && event.target.closest('[data-wb-chrome]'))) finish(true);
  };
  doc.addEventListener('pointerdown', onDown, true);

  return {
    draw,
    reveal,
    rectOf: (name) => drawn.get(name)?.root.getBoundingClientRect() ?? null,
    finish,
    editing: () => edit?.name ?? null,
    destroy() {
      finish(true);
      doc.removeEventListener('pointerdown', onDown, true);
      page.remove();
    },
  };
}
