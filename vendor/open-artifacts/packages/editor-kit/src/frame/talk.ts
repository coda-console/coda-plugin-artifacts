// 已修改（Coda Artifacts）：新增文件。页面和框里的引导脚本说的话，从白板的 embed.ts 搬来，多了点链接、没加载到、这一次的编号、另带的那一段说的话。见 vendor/open-artifacts/CHANGES.md。

import type { Spot } from './boot.ts';

/** 引导脚本说的第一句（在 `window` 上，附着私有口子）；`n` 是启动时给它的那个编号。 */
export interface PortOffer {
  boardEmbed: 'port';
  n: number;
}

/** 网页要存状态（在 `window` 上，JSON 文字）。 */
export interface SaveMessage {
  boardEmbed: 'save';
  state: string;
}

/** 告诉网页：别人存了新的状态；清掉了是 `null`。 */
export interface StateMessage {
  boardEmbed: 'state';
  state: string | null;
}

/** 引导脚本在私有口子上说的。 */
export type PortMessage =
  /** A trusted press inside the frame, `age` ms old when sent. */
  | { kind: 'press'; age: number }
  /** A trusted Escape inside the frame. */
  | { kind: 'key'; key: 'Escape' }
  /** The answer to heartbeat ping `n`. */
  | { kind: 'echo'; n: number }
  /** 人点了一个网上的链接。 */
  | { kind: 'open'; url: string }
  /** 人点了别的写法的链接（旁边的文件、`mailto:`……），原样；认不认、去哪开由页面定。 */
  | { kind: 'link'; href: string }
  /** 有文件没加载到，到现在一共几个（同一个只算一次，数到 99 为止）。 */
  | { kind: 'missing'; n: number }
  /** 答第 `n` 次问：滚到了哪几处。 */
  | { kind: 'spots'; n: number; spots: Spot[] }
  /** 框里另带的那一段（`boot.ts` 的 HandLine）说的，原样交出去：里面有哪几种由它自己定，加新的不用动这里。 */
  | { kind: 'inside'; message: unknown };

/** 页面在私有口子上说的：第几次心跳；进去了、出来了；第几次问滚到哪了；给另带的那一段的。 */
export type FrameMessage = { ping: number } | { enter: boolean } | { spots: number } | { inside: unknown };

const about = (data: unknown): Record<string, unknown> => (typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {});

/** 这几处原样交给下一次的框，只看形状。 */
const isSpot = (one: unknown): one is Spot => Array.isArray(one) && one.length === 3 && [one[1], one[2]].every((at) => typeof at === 'number' && Number.isFinite(at))
  && Array.isArray(one[0]) && one[0].length < 200 && one[0].every((step) => typeof step === 'number' || typeof step === 'string');

export const isPortOffer = (data: unknown, n: number): data is PortOffer => about(data).boardEmbed === 'port' && about(data).n === n;
export const isSaveMessage = (data: unknown): data is SaveMessage => about(data).boardEmbed === 'save' && typeof about(data).state === 'string';

/** 口子上来的一句；不认得的是 `undefined`。 */
export function readPortMessage(data: unknown): PortMessage | undefined {
  if ('inside' in about(data)) return { kind: 'inside', message: about(data).inside };
  const { kind, age, key, n, url, href } = about(data);
  if (kind === 'press') return { kind, age: typeof age === 'number' && Number.isFinite(age) ? age : Infinity };
  if (kind === 'key' && key === 'Escape') return { kind, key };
  if (kind === 'echo' && typeof n === 'number') return { kind, n };
  if (kind === 'open' && typeof url === 'string' && /^https?:\/\//i.test(url)) return { kind, url };
  if (kind === 'link' && typeof href === 'string' && href !== '' && href.length <= 4096) return { kind, href };
  if (kind === 'missing') return { kind, n: typeof n === 'number' && n > 0 ? n : 1 };
  if (kind === 'spots' && typeof n === 'number') return { kind, n, spots: Array.isArray(about(data).spots) ? (about(data).spots as unknown[]).filter(isSpot).slice(0, 20) : [] };
  return undefined;
}
