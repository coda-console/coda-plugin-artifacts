// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注和一闪的几句，都在这一棵树里。 */
import { Toaster, TooltipProvider } from '@openartifactsai/ui';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

export function mountOver(host: HTMLElement, content: ReactNode): () => void {
  const root = createRoot(host);
  root.render(<StrictMode><TooltipProvider>{content}<Toaster /></TooltipProvider></StrictMode>);
  return () => root.unmount();
}
