// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看手机版：网页收成手机那么宽、居中，两边是中性的底；再点一次回来。只是换了宽度，网页没重来，指、标记、留话照常（位置由 `page.ts` 重报）。
 * 页面不够宽（<640）时没有这一颗，也不收窄；记着的还在，拖宽了接着是手机版。按文件记在这台设备上。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { BottomBar } from './chrome/bottom.ts';
import type { Desk } from './desk.ts';

export const PHONE = 390;
const keyOf = (scope: string): string => `coda-artifacts-html-phone:${scope}`;

function kept(scope: string): boolean {
  try {
    return localStorage.getItem(keyOf(scope)) === '1';
  } catch {
    return false;
  }
}
function keep(scope: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(keyOf(scope), '1');
    else localStorage.removeItem(keyOf(scope));
  } catch {
    // 记不住就只管这一次
  }
}

export function connectLook(chrome: Pick<Chrome, 'layout'>, bar: Pick<BottomBar, 'put'>, { page, scope }: Pick<Desk, 'page' | 'scope'>): () => void {
  let on = kept(scope);
  let drawn = '';
  const draw = (): void => {
    const { wide } = chrome.layout.get();
    const now = `${wide} ${on}`;
    if (now === drawn) return;
    drawn = now;
    page.place.style.maxWidth = wide && on ? `${PHONE}px` : '';
    page.place.parentElement?.toggleAttribute('data-phone', wide && on);
    bar.put('look', wide ? [[{ kind: 'act', id: 'phone', label: '看手机版', text: true, on, run: toggle }]] : null);
  };
  function toggle(): void {
    on = !on;
    keep(scope, on);
    draw();
  }
  draw();
  const stop = chrome.layout.subscribe(draw);
  return () => {
    stop();
    page.place.style.maxWidth = '';
    page.place.parentElement?.removeAttribute('data-phone');
    bar.put('look', null);
  };
}
