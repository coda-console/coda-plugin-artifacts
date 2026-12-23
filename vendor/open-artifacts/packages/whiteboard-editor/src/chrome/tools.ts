// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边、贴着选中的、右键。现在只有走通接口的那几颗：撤销、重做、看全部；别的工具还在旧的底栏上（interim.css 把它抬到这一条上面）。
 */
import type { Chrome, Groups, Layout } from '@openartifactsai/editor-kit/chrome';
import { modKey } from '../lib/tools.ts';
import { redo, undo } from '../services/commands.ts';
import { fitBoard } from '../services/navigation.ts';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useHistory } from '../state/history.ts';

/** 旧底栏还叠在这一条上面时，「看全部」底下要多留的高。旧底栏搬走时一起去掉。 */
const OLD_BAR = 56;

export function connectTools(chrome: Chrome): () => void {
  const draw = (): void => {
    const { canUndo, canRedo } = useHistory.getState();
    const groups: Groups = [];
    if (maybeSession()?.canEdit) {
      groups.push([
        { kind: 'act', id: 'undo', label: '撤销', icon: 'undo', keys: `${modKey()}Z`, disabled: !canUndo, run: undo },
        { kind: 'act', id: 'redo', label: '重做', icon: 'redo', keys: `${modKey()}⇧Z`, disabled: !canRedo, run: redo },
      ]);
    }
    groups.push([{ kind: 'act', id: 'fit', label: '看全部', icon: 'fit', keys: `${modKey()}0`, run: fitBoard }]);
    chrome.bottom({ groups, phone: 'add' });
  };
  const insets = (layout: Layout): void => {
    const { top, right, bottom, left } = layout.covered;
    // 顶上照原来的默认值（56）留，外框更高时才加。
    useCamera.getState().setInsets({ top: Math.max(56, top + 8), right: right + 16, bottom: bottom + 24 + OLD_BAR, left: left + 16 });
  };
  draw();
  insets(chrome.layout.get());
  const stops = [
    useHistory.subscribe((state, before) => {
      draw();
      // iPhone：刚改了东西，左下出撤销。
      if (state.canUndo && (state.undoLabel !== before.undoLabel || state.redoDepth !== before.redoDepth || !before.canUndo)) chrome.changed();
    }),
    useBoard.subscribe((state, before) => { if (state.status !== before.status) draw(); }),
    chrome.layout.subscribe(insets),
  ];
  return () => { for (const stop of stops) stop(); };
}
