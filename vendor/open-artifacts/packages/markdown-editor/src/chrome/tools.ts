// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边和贴着选中的。现在只有走通接口的那几颗：预览｜编辑、撤销、重做。iPhone 上预览时右下是「编辑」，编辑时贴着键盘一排。
 */
import type { Act, Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Mode } from '../document.tsx';
import type { DocEditor } from './editor.ts';

export function connectTools(chrome: Chrome, { modes, steps }: DocEditor): () => void {
  const draw = (): void => {
    const { mode, modes: all } = modes.state();
    const state = steps.state();
    const pair: Act[] = [
      { kind: 'act', id: 'undo', label: '撤销', icon: 'undo', disabled: !state.undo, run: () => steps.undo() },
      { kind: 'act', id: 'redo', label: '重做', icon: 'redo', disabled: !state.redo, run: () => steps.redo() },
    ];
    chrome.bottom({
      groups: [[{ kind: 'choice', id: 'mode', label: '看法', value: mode, options: [...all].reverse().map(({ id, label }) => ({ value: id, label })), pick: (next) => modes.set(next as Mode) }], pair],
      phone: { kind: 'act', id: 'edit', label: '编辑', run: () => modes.set('edit') },
    });
    chrome.phoneMode(mode === 'edit' ? { groups: [pair], done: () => modes.set('preview') } : null);
  };
  draw();
  const stops = [modes.subscribe(draw), steps.subscribe(draw)];
  return () => { for (const stop of stops) stop(); };
}
