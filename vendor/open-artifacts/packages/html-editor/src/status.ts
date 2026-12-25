// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 出事的几句（`page.state()`）：没事不说，事情过去了自己消失。
 * 断线、没存上、文件太大或不在了由宿主说（名字旁边那一句），这里不再说一遍，所以 `offline`、`unsaved` 没有话。
 */
import type { PageState } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import type { Note, Notices } from './notices.ts';

const STOPPED = { navigated: '网页跳去了别的地方，先停下了', flooded: '网页发来的东西太多，先停下了', silent: '网页一直没有回应，先停下了', keyboard: '网页一直抢键盘，先停下了' } as const;

/** 网页没在跑的那一句（底边上方），和素材没载全的那一句（名字旁）。 */
export function notesOf({ how, reason, running, missing }: PageState, { touch, again }: { touch: boolean; again(): void }): { stopped: Note | null; missing: string | null } {
  const act = (id: string, label: string): Note['act'] => ({ kind: 'act', id, label, text: true, run: again });
  const stopped: Note | null = running ? null
    : how === 'held' ? { text: '上次运行时卡住了，这次先没跑', act: act('force', '仍要运行') }
    : how === 'update' ? { text: '更新 Coda 后，就能在这里运行' }
    : how === 'no' ? { text: '这里还跑不了脚本' }
    : how === 'empty' ? { text: '还没跑起来', act: act('again', '重新运行') }
    : how === 'stopped' && reason && reason !== 'asked' ? { text: STOPPED[reason], act: act('again', '重新运行') }
    : null;
  return { stopped, missing: missing > 0 ? (touch ? '素材没载全' : `${missing} 样网上的素材没载入`) : null };
}

export function connectStatus(notices: Notices, beside: (text: string | null) => void, { page }: Pick<Desk, 'page'>, touch: boolean): () => void {
  const draw = (state: PageState): void => {
    const notes = notesOf(state, { touch, again: page.again });
    notices.put('stopped', notes.stopped);
    beside(notes.missing);
  };
  const stop = page.on('state', draw);
  draw(page.state());
  return () => {
    stop();
    notices.put('stopped', null);
    beside(null);
  };
}
