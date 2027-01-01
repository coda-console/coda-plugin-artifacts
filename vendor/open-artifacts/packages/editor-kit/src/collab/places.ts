// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 一句话说着的「一列位置」：至少一处，有先后，最后一处就是刚加上的。各格式怎么答，见 {@link ManyPlaces}。 */

import type { Opens } from '../chrome/index.ts';

/** 列里的一处。`id` 只在这一页里有，加上时给，到它离开这一列为止不变。 */
export interface Place<A> {
  readonly id: string;
  readonly anchor: A;
}

/** 存下来、交出去的样子：头一个锚，和别的几个（没有就不写）。一处不一定就是一个锚，一个锚也不一定只是一处。 */
export interface Spot<A> {
  readonly anchor: A;
  readonly others?: readonly A[] | undefined;
}

/** 底下那一条中间多的一颗（网页的 `大一圈`、文档的 `加上`）。 */
export interface PickAct {
  /** 交了它的这一颗点开是一层（开在底下那一条上面），不调 `run`。 */
  opens?: Opens;
  id: string;
  label: string;
  disabled?: boolean;
  run(): void;
}

/** 一句话能说几处的格式答这几样；整个不答的，一句话说一处，画面照旧。 */
export interface ManyPlaces<A> {
  /** 一句话最多几处。 */
  readonly most: number;
  /** 说着这几处的话，还能不能再指别处。不能的，卡片上不出 `再指一处`。 */
  more(places: readonly A[]): boolean;
  /** 这一处能不能加进这一列。`places` 是列里别的几处；一模一样的已经由共用的挡掉。 */
  takes(place: A, places: readonly A[]): boolean;
  /** 一列写成要存的几个锚。只有两处以上才问；答不出（`undefined`）就不改。不给：一处一个锚。 */
  join?(places: readonly A[]): readonly [A, ...A[]] | undefined;
  /** 存着的一个锚里是哪几处。只看锚本身，不看现在的文件：没载入时也要读得回来。不给：一个锚一处。 */
  split?(stored: A): readonly A[];
  /** 这一处现在的写法，存之前、交之前逐处问（文件改了，位置挪了）。`keeping`：是存下来给下次打开用的，那时没有别的凭据，照眼前跟到的写。 */
  now?(place: A, keeping?: boolean): A;
  /** 这一处已经没了。文件改了以后由格式叫一声 {@link Picks.check}。 */
  gone?(place: A): boolean;
  /** 底下那一条中间放什么。编号别用 `pick-` 开头。 */
  acts?(places: readonly Place<A>[]): readonly PickAct[];
  /** 点 `说一句`、`完成` 之前叫：还有没加上的（手机上正选着的字），这时加上。 */
  settle?(): void;
  /** 几处选着时，除了说一句还有没有别的能做。有：`说一句` `[完成]`；没有：`取消` `[说一句]`。 */
  readonly other: boolean;
  /** 选着的比 `most` 还多时换个说法，算一处（白板整片都选着：这一片）。答不出就跟人说加不下，不开卡片。 */
  whole?(places: readonly A[]): A | undefined;
  /** 加不下时说什么。不给：`框到 20 处，一次最多 12 处`。`count` 是新来的几处。 */
  full?(count: number): string;
  /** 还没说话时选着的几处归格式自己存（白板的选中）。不给：共用的存着（`store` 的 `chosen`）。它变了要叫 `hostPicking` 的 `draw`。 */
  readonly hand?: { read(): readonly Place<A>[]; write(places: readonly Place<A>[]): void };
}

let given = 0;
/** 一页里不重的编号：草稿的、一处的。 */
export const pageId = (kind: 'draft' | 'place'): string => `${kind}-${(given += 1)}`;

export const placeOf = <A>(anchor: A): Place<A> => ({ id: pageId('place'), anchor });

/**
 * 一条批注说着几处：标记钉在 `pin`，别的各画一颗小点在哪。没了的（`spare` 回答 `null`）不画，标记站着的那一处也不画。
 * 照位置认标记站在哪一处，不照先后：头一处没了，标记在下一处上；写着的时候，列里的先后和存着的也不一样。
 * 标记只站着一处：列里头一个坐标和它一样的；别处即使坐标也一样，照样给，画的时候挪到空位上。
 */
export function sparePoints<A, P extends { x: number; y: number }>(places: readonly Place<A>[], pin: P, spare: (anchor: A) => P | null): { id: string; at: P }[] {
  if (places.length < 2) return [];
  let stood = false;
  return places.flatMap(({ id, anchor }) => {
    const at = spare(anchor);
    if (!at) return [];
    if (!stood && at.x === pin.x && at.y === pin.y) {
      stood = true;
      return [];
    }
    return [{ id, at }];
  });
}
