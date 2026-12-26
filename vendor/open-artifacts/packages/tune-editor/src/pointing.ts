// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 在画面里选：从按下「在画面里选」到点中的那样东西由哪几个参数管。不碰页面，也不认识模块，只看交进来的。
 *
 * 画面答的是从上到下的一叠名字，默认最上面那个；人可以换另一个。那一代画面走了、东西没了，就跟着不算。
 */
import type { LivePart, LiveState } from '@openartifactsai/runtime';

/** 点到了什么。`parts` 空的：那里没有登记过的东西。 */
export interface Found { parts: readonly LivePart[]; at: number }

/** 有没有东西可点：接着的画面里登记过。 */
export const canPick = (live: LiveState | null): boolean => (live?.screens ?? []).some((one) => one.parts.length > 0);
export const picking = (live: LiveState | null, view: string): boolean => live !== null && live.pickingBy === view;

/** 画面那边变了以后还算不算：每一样都还登记着才算，由哪几个参数管照新的。空的那种一直留到下一个动作。 */
export function stillThere(found: Found, live: LiveState | null): Found | null {
  if (!live || live.pages === 0) return null;
  if (found.parts.length === 0) return found;
  const now = new Map(live.screens.flatMap((one) => one.parts.map((part) => [part.name, part] as const)));
  return found.parts.every((part) => now.has(part.name)) ? found : null;
}

export const chosenPart = (found: Found | null): LivePart | null => found?.parts[found.at] ?? null;

/** 点到的归哪几个参数管，在哪一块面板上能调。`panels`：每块有哪些控件、挂在哪几个参数上。 */
export function panelFor(keys: readonly string[], panels: readonly { id: string; controls: readonly string[]; about: readonly string[] }[], current: string | null): string | null {
  const here = panels.find((one) => one.id === current);
  const by = (of: 'controls' | 'about') => [...(here ? [here] : []), ...panels].find((one) => one[of].some((name) => keys.includes(name)))?.id;
  return by('controls') ?? by('about') ?? current;
}
