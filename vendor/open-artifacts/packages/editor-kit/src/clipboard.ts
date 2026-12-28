// 已修改（Coda Artifacts）：复制文字先经 Coda 视图桥的 window.coda.copy；没有它、又没有 navigator.clipboard（不是安全上下文）时经 document.execCommand('copy')，复制完选区放回原处。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Writing the system clipboard from an editor. Some browsers keep the
 * clipboard from framed pages whatever the frame's `allow` says; there the
 * Open Artifacts Shell framing the editor writes instead (it may, right after
 * a press in the frame). Pure (no DOM until called).
 *
 * In a Coda plugin view, text goes first through the view bridge
 * (`window.coda.copy`, {@link copyThroughBridge}), which puts it on this
 * device's clipboard though the page is not a secure context. Without the
 * bridge or the Clipboard API, text still copies through the browser's copy
 * command ({@link copyWithCommand}), which works there on a person's press.
 */

import type { ShellConnection } from '@openartifactsai/runtime';

/** The browser itself writes clipboard formats (images, HTML) here. */
const browserWrites = (): boolean => typeof ClipboardItem !== 'undefined' && Boolean(globalThis.navigator?.clipboard?.write);

/** The browser refused the clipboard (rather than failing on the content). */
export function clipboardRefused(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'NotAllowedError';
}

/** Formats can be copied: by the browser, or by the Shell framing the page. */
export function canWriteClipboard(shell?: ShellConnection | null): boolean {
  return browserWrites() || Boolean(shell?.writesClipboard);
}

/**
 * Writes one clipboard item. Call it on the person's press without awaiting
 * anything first (a format may still be a promise, such as an image being
 * drawn). Where the browser refuses this page, the Shell writes it.
 */
export async function writeClipboard(items: Record<string, Blob | PromiseLike<Blob>>, shell?: ShellConnection | null): Promise<void> {
  if (browserWrites()) {
    try {
      await navigator.clipboard.write([new ClipboardItem(items)]);
      return;
    } catch (error) {
      if (!shell?.writesClipboard || !clipboardRefused(error)) throw error;
    }
  } else if (!shell?.writesClipboard) {
    // No Clipboard API (not a secure context): plain text goes through Coda's bridge, text formats through the copy command.
    const types = Object.keys(items);
    if (types.length === 1 && types[0] === 'text/plain' && (await copyThroughBridge(await (await items['text/plain']!).text()))) return;
    if (types.length > 0 && types.every((type) => COMMAND_FORMATS.includes(type))) {
      const texts = await Promise.all(types.map(async (type) => [type, await (await items[type]!).text()] as const));
      if (copyWithCommand(Object.fromEntries(texts))) return;
    }
    throw new Error('当前浏览器无法写入剪贴板。');
  }
  await shell.writeClipboard(items);
}

/** Coda's view bridge: `window.coda.copy(text)` puts text on this device's clipboard. */
function bridgeCopy(): ((text: string) => unknown) | undefined {
  const coda = (globalThis as { coda?: { copy?: unknown } }).coda;
  const copy = coda?.copy;
  return typeof copy === 'function' ? (text: string) => (copy as (text: string) => unknown).call(coda, text) : undefined;
}

/** Copies text through Coda's view bridge; `false` when there is no bridge or it failed. */
async function copyThroughBridge(text: string): Promise<boolean> {
  const copy = bridgeCopy();
  if (!copy) return false;
  try {
    await copy(text);
    return true;
  } catch {
    return false;
  }
}

/** Text formats the copy command can write. */
const COMMAND_FORMATS = ['text/plain', 'text/html'];

/**
 * Copies text formats (`text/plain`, `text/html`) through the browser's copy
 * command: a hidden text area is selected, `document.execCommand('copy')`
 * runs, and a one-shot `copy` listener writes the formats into the event.
 * Works without the Clipboard API (not a secure context) on a person's
 * press. Focus and the page's selection go back where they were. `true`
 * when the browser ran the command and the formats were written.
 */
export function copyWithCommand(formats: Readonly<Record<string, string>>, doc: Document | undefined = globalThis.document): boolean {
  if (!doc?.body || typeof doc.execCommand !== 'function') return false;
  let wrote = false;
  const listener = (event: ClipboardEvent): void => {
    if (!event.clipboardData) return;
    event.preventDefault();
    try {
      for (const [type, value] of Object.entries(formats)) event.clipboardData.setData(type, value);
      wrote = true;
    } catch {
      wrote = false;
    }
  };
  const active = doc.activeElement;
  const selection = doc.getSelection?.();
  const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0, isCollapsed = true } = selection ?? {};
  const area = doc.createElement('textarea');
  area.value = formats['text/plain'] || ' ';
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.opacity = '0';
  area.style.pointerEvents = 'none';
  doc.body.append(area);
  area.select();
  doc.addEventListener('copy', listener, { capture: true });
  let ran = false;
  try {
    ran = doc.execCommand('copy');
  } catch {
    ran = false;
  } finally {
    doc.removeEventListener('copy', listener, { capture: true });
    area.remove();
    if (active && 'focus' in active && (active as HTMLElement).isConnected) (active as HTMLElement).focus({ preventScroll: true });
    // Taking the text area away leaves the page's own selection collapsed.
    if (!isCollapsed && anchorNode?.isConnected && focusNode?.isConnected) selection!.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  }
  return ran && wrote;
}

/** The browser has the Clipboard API's `writeText`. */
const browserWritesText = (): boolean => typeof globalThis.navigator?.clipboard?.writeText === 'function';

/**
 * Writes text to the clipboard: through Coda's view bridge when there is one,
 * else the Clipboard API, through the Shell where the browser refuses this
 * page, or through the copy command where there is no Clipboard API.
 */
export async function writeClipboardText(text: string, shell?: ShellConnection | null): Promise<void> {
  if (await copyThroughBridge(text)) return;
  if (!browserWritesText()) {
    if (copyWithCommand({ 'text/plain': text })) return;
    if (!shell?.writesClipboard) throw new Error('当前浏览器无法写入剪贴板。');
    await shell.writeClipboard({ 'text/plain': new Blob([text], { type: 'text/plain' }) });
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    if (!clipboardRefused(error)) throw error;
    if (shell?.writesClipboard) await shell.writeClipboard({ 'text/plain': new Blob([text], { type: 'text/plain' }) });
    else if (!copyWithCommand({ 'text/plain': text })) throw error;
  }
}
