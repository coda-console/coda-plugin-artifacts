// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 框选：一件（连底下的）整个在框里、而且露着一点才算，收最上面那一件（「整个模型」不收）。
 * 框的时候眼睛不动，所以开始时数一遍就够：各件在屏幕上占着哪一块、露着几个像素。
 */
import type { Stage, At } from './stage.ts';
import type { Part, World } from './world.ts';
import { MODEL } from './host.ts';

/** 露着的像素要多过这么多。 */
const SHOWS = 2;
/** 角标离手指多远、多长。 */
const CORNER = { x: 40, y: 40, arm: 18 };

export interface BoxHost {
  stage: Stage;
  /** 画框的那一层。 */
  layer: HTMLElement;
  /** 现在能不能框。 */
  may(): boolean;
  /** 框到的变了：画面、底下那一行跟着。 */
  changed(): void;
  /** 松手：框到的几件。`add`：接在选着的后面；`near`：框碰着了露着的东西（没框到时说哪一句）。 */
  done(got: readonly Part[], add: boolean, near: boolean): void;
}

export interface Boxing {
  may(): boolean;
  /** 手指按住到点了：在它周围画四个角；`null` 收掉。 */
  arm(at: At | null): void;
  start(from: At, add: boolean): void;
  move(to: At): void;
  /** `commit`：真松手了；不是的话作废。 */
  end(commit: boolean): void;
  /** 正框着时框到的几件，和是不是接在选着的后面；没在框是 `null`。 */
  got(): { parts: readonly Part[]; add: boolean } | null;
}

interface Seen { part: Part; rect: readonly [number, number, number, number]; shows: boolean }

export function newBoxing({ stage, layer, may, changed, done }: BoxHost): Boxing {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'td-frame');
  layer.append(svg);
  let drag: { from: At; add: boolean; list: Seen[]; got: Part[]; near: boolean } | null = null;

  function census(world: World): Seen[] {
    world.pose(stage.time());
    const counts = stage.paint.seen(stage.eye.camera, world.leaves.map((leaf) => leaf.own), stage.eye.w, stage.eye.h);
    const shows = new Set<Part>();
    world.leaves.forEach((leaf, n) => {
      if (counts[n]! <= SHOWS) return;
      for (let part: Part | null = leaf; part && !shows.has(part); part = part.up) shows.add(part);
    });
    return [...shows].filter((part) => part.id !== MODEL).flatMap((part) => {
      const rect = stage.frame(part);
      return rect ? [{ part, rect, shows: true }] : [];
    });
  }

  const draw = (html: string): void => {
    svg.innerHTML = html;
  };

  return {
    may,
    arm(at) {
      if (!at) return draw('');
      const [x, y] = at;
      const { x: dx, y: dy, arm } = CORNER;
      const far = dy - arm;
      draw(`<path class="td-corner" d="M${x - dx} ${y - far}v-${arm}h${arm}M${x + far} ${y - dy}h${arm}v${arm}M${x + dx} ${y + far}v${arm}h-${arm}M${x - far} ${y + dy}h-${arm}v-${arm}"/>`);
    },
    start(from, add) {
      const world = stage.world();
      if (!world) return;
      stage.play(false);
      drag = { from, add, list: census(world), got: [], near: false };
      layer.parentElement?.setAttribute('data-boxing', '');
    },
    move([x, y]) {
      if (!drag) return;
      const [a, b] = drag.from;
      const [x0, y0, x1, y1] = [Math.min(a, x), Math.min(b, y), Math.max(a, x), Math.max(b, y)];
      draw(`<rect class="td-box" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}"/>`);
      const inside = new Set(drag.list.filter(({ rect: [l, t, r, d] }) => l >= x0 && r <= x1 && t >= y0 && d <= y1).map((one) => one.part));
      const covered = (part: Part): boolean => {
        for (let up = part.up; up; up = up.up) if (inside.has(up)) return true;
        return false;
      };
      const got = [...inside].filter((part) => !covered(part));
      drag.near = drag.list.some(({ rect: [l, t, r, d] }) => l < x1 && r > x0 && t < y1 && d > y0);
      if (got.length === drag.got.length && got.every((part, n) => part === drag!.got[n])) return;
      drag.got = got;
      changed();
    },
    end(commit) {
      const was = drag;
      drag = null;
      draw('');
      layer.parentElement?.removeAttribute('data-boxing');
      if (!was) return;
      if (commit) done(was.got, was.add, was.near);
      changed();
    },
    got: () => (drag ? { parts: drag.got, add: drag.add } : null),
  };
}
