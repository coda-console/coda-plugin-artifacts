// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边：几路各交自己的一组，按下面的先后合成一条。`指一处` 在外框有自己的地方（`chrome.point`）以前先占一颗，手机上就是右下那一颗。
 */
import type { Act, Chrome, Groups } from '@openartifactsai/editor-kit/chrome';

/** 外框那一路正在写的（build 说明里定了的接口）：有就用，没有先顶着。合进来以后这一段删掉。 */
export interface LaterChrome extends Chrome {
  point?(toggle: { on: boolean; toggle(): void } | null): void;
  notice?(note: { text: string; act?: Act } | null): void;
  motion: Chrome['motion'] & { pressed?(): void };
}

export interface BottomBar {
  /** `name` 这一路交的，`null` 是没有。 */
  put(name: 'look', groups: Groups | null): void;
  point(toggle: { on: boolean; toggle(): void } | null): void;
}

const POINT = { svg: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>' };

export function bottomBar(chrome: LaterChrome): BottomBar {
  let look: Groups | null = null;
  let point: Act | null = null;
  const draw = (): void => {
    const groups: Groups = [...(look ?? []), ...(point ? [[point]] : [])];
    chrome.bottom(groups.length === 0 ? null : { groups, phone: point ?? 'add' });
  };
  return {
    put(_, groups) {
      look = groups;
      draw();
    },
    point(toggle) {
      if (chrome.point) return chrome.point(toggle);
      point = toggle && { kind: 'act', id: 'point', label: '指一处', icon: POINT, text: true, on: toggle.on, goto: true, run: toggle.toggle };
      draw();
    },
  };
}
