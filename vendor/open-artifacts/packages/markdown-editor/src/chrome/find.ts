// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 找字那一层：一格输入、第几处、上一处、下一处。放在外框「贴着出」的那一处，Esc、点旁边由外框收，一下只收它。 */
import { isComposingKey } from '@openartifactsai/ui/keys';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Desk } from './editor.ts';

const ARROW = (path: string): string => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

/** 焦点在哪，连同批注那一层里面的；在正文里、哪儿也不在的不算。 */
function elsewhere(): HTMLElement | null {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at instanceof HTMLElement && at !== document.body && !at.closest('.md-source, .md-preview, .ca-chrome') ? at : null;
}

export function connectFind(chrome: Chrome, desk: Desk): { open(): void; stop(): void } {
  let input: HTMLInputElement | null = null;
  let unmount: (() => void) | undefined;
  let draw = (): void => {};
  const content = (host: HTMLElement): (() => void) => {
    const row = host.appendChild(document.createElement('div'));
    row.className = 'md-find';
    row.setAttribute('role', 'search');
    const field = (input = row.appendChild(document.createElement('input')));
    Object.assign(field, { type: 'text', placeholder: '查找', autocomplete: 'off', spellcheck: false, enterKeyHint: 'search' });
    field.setAttribute('aria-label', '查找');
    const count = row.appendChild(document.createElement('span'));
    count.setAttribute('aria-live', 'polite');
    const steps = ([['上一处', '<path d="m18 15-6-6-6 6"/>', -1], ['下一处', '<path d="m6 9 6 6 6-6"/>', 1]] as const).map(([label, path, by]) => {
      const button = row.appendChild(document.createElement('button'));
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.innerHTML = ARROW(path);
      button.addEventListener('pointerdown', (event) => event.preventDefault());
      button.addEventListener('click', () => step(by));
      return button;
    });
    draw = () => {
      const { at, total } = desk.find.now();
      count.textContent = field.value.trim() === '' ? '' : total === 0 ? '没有' : `${at}/${total}`;
      for (const button of steps) button.disabled = total === 0;
    };
    const step = (by: 1 | -1): void => {
      desk.find.step(by);
      draw();
    };
    const look = (): void => {
      desk.find.look(field.value);
      draw();
    };
    // 组着字先不找，上屏了再找。
    field.addEventListener('input', (event) => (event as InputEvent).isComposing || look());
    field.addEventListener('compositionend', look);
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || isComposingKey(event)) return;
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    });
    draw();
    return () => {
      input = null;
      draw = () => {};
      row.remove();
    };
  };
  const open = (): void => {
    if (!desk.facts() || chrome.state.get().reviewing) return;
    if (!input) {
      // 从批注的气泡里来的，收起以后回到气泡里：再按一下 Esc 收的是它。
      const from = elsewhere();
      const closed = (): void => {
        desk.find.close();
        if (from?.isConnected) from.focus({ preventScroll: true });
      };
      unmount = chrome.near({ anchor: () => null, content, closed });
    }
    input?.focus({ preventScroll: true });
    input?.select();
  };
  const keys = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isComposingKey(event) || event.altKey || !(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'f' && !event.shiftKey && desk.facts() && !chrome.state.get().reviewing) open();
    else if (key === 'g' && input) {
      desk.find.step(event.shiftKey ? -1 : 1);
      draw();
    } else return;
    event.preventDefault();
  };
  window.addEventListener('keydown', keys, true);
  const off = desk.subscribe((event) => event === 'found' && draw());
  return {
    open,
    stop() {
      unmount?.();
      off();
      window.removeEventListener('keydown', keys, true);
    },
  };
}
