// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 盖在网页上、要用界面库画的那几样，都在这一棵树里。 */
import { Toaster, TooltipProvider } from '@openartifactsai/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

export function mountOver(host: HTMLElement): () => void {
  const root = createRoot(host);
  root.render(<StrictMode><TooltipProvider><Toaster /></TooltipProvider></StrictMode>);
  return () => root.unmount();
}
