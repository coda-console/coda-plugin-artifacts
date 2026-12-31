// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
// 「圈一块」手上那张蒙版的格子：一格几个原图点、能圈到哪、贴着画面边上的怎么算。只有算式，不引别的文件：
// 后台存这一圈时用的要是同一份，合过去以后这里改成引它。
type Spot = readonly [number, number];
/** [左, 上, 右, 下]，都是格子。 */
export type Room = readonly [left: number, top: number, right: number, bottom: number];

/** 照片长边最多分成这么多格。 */
const MOST_ALONG = 4096;
/** 一边最多这么多格；超了的从正中往两头留。 */
const MOST_SIDE = 8192;
/** 离边不到这么近（格）的，往外推这么远。 */
const NEAR = 1;
const OUT = 2;

/** 一格是几乘几个原图点。只看照片多大，裁没裁、圈多大都不管；这一圈头一次变成像素时定，以后一直是它。 */
export const cellOf = (w: number, h: number): number => Math.max(1, Math.ceil(Math.max(w, h) / MOST_ALONG));

/**
 * 能圈到哪（地界）：`points` 是原图上的点（露着的照片那一圈，或者画面的四个角），往外凑成整格。
 * `about`：这一圈的正中，原图上的点；一边超过上限时以它为准两头收，不给就是地界自己的正中。
 */
export function roomOf(points: readonly Spot[], cell: number, about?: Spot): Room {
  const side = (i: 0 | 1): [number, number] => {
    const all = points.map((point) => point[i] / cell);
    // 换过来的数会差在小数末位，差那么一点的不多凑一格。
    const from = Math.floor(Math.min(...all) + 1e-6);
    const to = Math.ceil(Math.max(...all) - 1e-6);
    if (to - from <= MOST_SIDE) return [from + 0, to + 0]; // 去掉 -0
    const middle = about ? about[i] / cell : (from + to) / 2;
    const start = Math.min(to - MOST_SIDE, Math.max(from, Math.round(middle) - MOST_SIDE / 2));
    return [start, start + MOST_SIDE];
  };
  const [left, right] = side(0);
  const [top, bottom] = side(1);
  return [left, top, right, bottom];
}

/** 地界连上这一圈原来占着的框：后来裁小了的，裁掉的那一头一格不变地留着。 */
export const roomWith = (room: Room, box: Room | null): Room => (box ? [Math.min(room[0], box[0]), Math.min(room[1], box[1]), Math.max(room[2], box[2]), Math.max(room[3], box[3])] : room);

/**
 * 离露着的照片的边不到一格的，往外推两格：边多半不在整格上，不推的话最外一圈只盖住半格，调色以后留一条淡线。
 * `shown`：露着的照片，画面上凸的一圈，哪个方向绕都行；`cell`：一格在画面上多大。已经在外面一格以上的不动。
 */
export function pushedOut(point: Spot, shown: readonly Spot[], cell: number): [number, number] {
  let [x, y] = point;
  let twice = 0; // 两倍的面积，带正负：绕的方向
  shown.forEach(([ax, ay], i) => {
    const [bx, by] = shown[(i + 1) % shown.length];
    twice += ax * by - bx * ay;
  });
  const turn = twice < 0 ? -1 : 1;
  shown.forEach(([ax, ay], i) => {
    const [bx, by] = shown[(i + 1) % shown.length];
    const long = Math.hypot(bx - ax, by - ay);
    if (long < 1e-9) return;
    const nx = ((by - ay) / long) * turn; // 朝外
    const ny = (-(bx - ax) / long) * turn;
    const inside = -((x - ax) * nx + (y - ay) * ny);
    if (inside >= NEAR * cell || inside <= -NEAR * cell) return;
    x += nx * OUT * cell;
    y += ny * OUT * cell;
  });
  return [x, y];
}

/** 存的时候的框：收到有东西为止再留两格空的，碰到地界的那一侧不留。 */
export const boxIn = (room: Room, [left, top, right, bottom]: Room): Room => [Math.max(room[0], left - 2), Math.max(room[1], top - 2), Math.min(room[2], right + 2), Math.min(room[3], bottom + 2)];
