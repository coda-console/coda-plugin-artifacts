// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 按的是撤销还是重做；正在打字的那一格有它自己的撤销，面板里的滑杆、按钮不算打字。 */
export function stepOf(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return null;
  const at = event.composedPath()[0];
  if (at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && at.type === 'text')) return null;
  const key = event.key.toLowerCase();
  return key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && event.ctrlKey ? 'redo' : null;
}
