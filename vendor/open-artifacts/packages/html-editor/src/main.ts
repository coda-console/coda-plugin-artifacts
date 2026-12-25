// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页编辑器的入口：网页占满，在客户端的隔离框里真的跑；指一处、批注、版本、调整叠在上面。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。对宿主的约定和文档编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。
 * 文件里的整份文字是唯一的真相，这里不改它；会改的只有采纳和恢复，都经宿主的能力写。
 */
import { connectHost } from '@openartifactsai/editor-kit/session';
import { toast } from '@openartifactsai/ui';
import { mountPageChrome } from './chrome/mount.ts';
import type { Desk } from './desk.ts';
import { mountOver } from './over.tsx';
import { openPage } from './page.ts';
import { createPointing } from './pointing.ts';
import { createRemarks } from './remarks.ts';
import { createVersions } from './versions.ts';
import './styles.css';

function mount(container: HTMLElement, scope: string): () => void {
  let stops: (() => void)[] = [];
  let mounted = true;
  const chrome = mountPageChrome(container);
  const place = container.ownerDocument.createElement('div');
  place.className = 'hp-page';
  const over = container.ownerDocument.createElement('div');
  over.className = 'hp-over';
  container.append(place, over);
  void connectHost(['page', 'text', 'comments', 'history', 'links', 'agent', 'proposals'], null).then(({ caps }) => {
    if (!mounted) return;
    if (!caps.page) throw new Error('宿主没有给这份网页。');
    const notify: Desk['notify'] = (message) => void toast.add(message);
    const page = openPage(caps.page, place, chrome.title());
    const comments = createRemarks({ page, scope, notify });
    void comments.start(caps.comments);
    const old = createVersions({ page, notify });
    chrome.connect({ scope, page, pointing: createPointing({ page }), old, comments, caps, notify, goto: async () => false }, old);
    stops = [mountOver(over), () => comments.stop(), page.close];
  });
  return () => {
    mounted = false;
    chrome.destroy();
    for (const stop of stops) stop();
    place.remove();
    over.remove();
  };
}

declare global {
  interface Window {
    codaHtml: { mount: typeof mount };
  }
}

window.codaHtml = { mount };
