// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边：几路各交自己的一组，按下面的先后合成一条。`指一处` 是其中普通的一颗，手机上就是右下那一颗。
 */
import type { Act, BottomAsk, Chrome, Groups } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';

export interface BottomBar {
  /** `name` 这一路交的，`null` 是没有。 */
  put(name: 'look', groups: Groups | null): void;
  /** `card`：「请助手做」的卡片开着，按它不收卡片；平常的留话框还是再按一下就收（字留着）。 */
  point(toggle: { on: boolean; card: boolean; toggle(): void } | null): void;
  /** 「请助手做」：放哪由外框定。 */
  ask(ask: BottomAsk | null): void;
}

const POINT = { svg: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>' };

export function bottomBar(chrome: Chrome): BottomBar {
  let look: Groups | null = null;
  let point: Act | null = null;
  let asking: BottomAsk | null = null;
  const draw = (): void => {
    const groups: Groups = [...(look ?? []), ...(point ? [[point]] : [])];
    // 手机上左下那颗跟着右下那颗走：右下什么都没有时不摆。
    const alone = groups.length === 0 && (touchLayout() || !asking);
    chrome.bottom(alone ? null : { groups, phone: point ?? 'add', ...(asking ? { ask: asking } : {}) });
  };
  return {
    put(_, groups) {
      look = groups;
      draw();
    },
    point(toggle) {
      point = toggle && { kind: 'act', id: 'point', label: '指一处', icon: POINT, text: true, on: toggle.on, tool: true, goto: true, card: toggle.card, run: toggle.toggle };
      draw();
    },
    ask(next) {
      asking = next;
      draw();
    },
  };
}
