// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 画面：眼前摆着哪一份模型、从哪看、停在哪一刻。画面上的东西都从这里问「在屏幕的哪儿」。
 * 要动了才画：没人碰、不在播的时候一帧也不画。
 */
import { nearTurn, newEye, type Eye, type Insets, type Turn } from './eye.ts';
import type { ModelCode } from './host.ts';
import { newPaint, type Marks, type Paint } from './paint.ts';
import type { Hit, Libs, Vec3 } from './three.ts';
import type { Part, Recorded, Spot, World } from './world.ts';

/** 点了才转过去，这么久，毫秒；手一碰就停。 */
const GLIDE = 260;
/** 一串点摊成 x y z 连着排的数。 */
const flat = (points: readonly Vec3[]): number[] => points.flatMap((p) => p.toArray());
/** 屏幕坐标：从内容那一块的左上角算。 */
export type At = [x: number, y: number];
/** 看得见、在背面（被挡住）、不在这一版里。 */
export type Sight = 'front' | 'back' | 'hidden' | 'none';

export interface StageHost {
  content: HTMLElement;
  code: ModelCode;
  touch: boolean;
  /** 四边各压着多少。 */
  insets(): Insets;
  /** 画什么线。 */
  marks(world: World): Marks;
  /** 记下来的这一处现在看得见没有（`shown.mjs` 的 `showsIn`）。 */
  shows(said: Recorded): boolean;
  /** 每画一帧：贴着模型走的都跟上。 */
  drew(): void;
  /** 播停、换段、转完了：外框里的再看一遍。 */
  turned(): void;
  /** 画面被系统收走，重画过一次又被收走。 */
  lost(): void;
}

export interface Stage {
  readonly eye: Eye;
  readonly paint: Paint;
  world(): World | null;
  /** 换上一份；角度、时刻都留着。头一份照「刚打开时」摆。 */
  /** `table`：这一份马上要穿上的那张表（旧版本记下的）；不给就是它自己手上的。 */
  show(world: World | null, table?: World['table']): void;
  /** 下一帧画。 */
  soon(): void;
  /** 页面藏起来了：停下，一帧也不画，显卡里的先放掉；露回来再画，自己传回去。 */
  rest(on: boolean): void;
  /** 内容那一块、压着的变了：整个看着的重新放满。 */
  again(): void;
  hitAt(at: At): Hit | null;
  /** 正播着的时候东西在动，手指又粗：没正好点中就在旁边一小圈里找。 */
  hitNear(at: At): Hit | null;
  onScreen(p: Vec3): At;
  /** `said`：记下来的那一处。`spot` 的点是画面自己定的（它没带点）时要另给。 */
  sight(spot: Spot, key: string, said?: Recorded): Sight;
  /** 藏着、露着的换了：下一帧重画，挡没挡重认。 */
  changed(): void;
  /** 别的都当没有，只问这一件画着的那几片（一片都没画就问它全部）：朝着眼睛的那一面上、离眼睛最近的一点。背面的、关在里头的也问得到。 */
  nearest(part: Part): Hit | null;
  /** 这一件在屏幕上占着哪一块；一点都不在眼前是 `null`。 */
  frame(part: Part): [left: number, top: number, right: number, bottom: number] | null;

  /** 看全部：角度不变。 */
  fit(): void;
  lookFrom(yaw: number, pitch: number): void;
  /** 凑近这一件，以后绕着它转着看。 */
  closeTo(part: Part): void;
  go(turn: Turn): void;
  /** 整个看着，没凑近、没挪开。 */
  whole(): boolean;
  /** 直接摆成这样，不转过去：再打开时回到上次停着的地方。 */
  put(turn: Turn): void;
  /** 正自己转过去。 */
  gliding(): boolean;
  /** 人动手了：停下，不再算「整个看着」。 */
  hold(): void;
  zoom(by: number, at?: At): void;
  /** 底下升起来的卡片盖住了说着的那一处：画面往上让。`0` 是放回去。 */
  lift(by: number): void;

  clip(): number;
  time(): number;
  playing(): boolean;
  /** 人碰过时间条没有：没碰过，说一句就不带时刻。 */
  timed(): boolean;
  play(on: boolean): void;
  seek(time: number): void;
  choose(clip: number, time?: number): void;
  stop(): void;
}

export function newStage({ three: T }: Libs, host: StageHost): Stage {
  const { content, code, touch } = host;
  const box = document.createElement('div');
  box.className = 'td-stage';
  content.prepend(box);
  const eye = newEye(T, code.view);
  let paint = newPaint(T, code.view.LIGHT, box, lost);
  let world: World | null = null;
  let stopped = false;
  let resting = false;
  let frame = 0;
  let fitted = true;
  let lifted = 0;
  let glide: { from: Turn; to: Turn; since: number } | null = null;
  let [clip, time, playing, timed, beat] = [0, 0, false, false, 0];
  let stale = true;
  /** 这段的叫法连着那一份零件表一起记，画面临时空了也留着。 */
  let playingOf: { table: World['table']; src: string; key: string } | null = null;
  let opened = false;

  /* ---- 画面被系统收走 ---- */

  let losses = 0;
  function lost(): void {
    losses += 1;
    if (losses > 1) return host.lost();
    // 重开一张：对象树还在，几何和贴图再传一遍。
    queueMicrotask(() => {
      if (stopped) return;
      paint.stop();
      try {
        paint = newPaint(T, code.view.LIGHT, box, lost);
      } catch {
        return host.lost();
      }
      toned();
      measure();
      paint.show(world?.root ?? null);
      soon();
    });
  }

  /* ---- 深浅、大小 ---- */

  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const toned = (): void => {
    paint.theme(dark.matches);
    soon();
  };
  function measure(): void {
    eye.w = Math.max(1, content.clientWidth);
    eye.h = Math.max(1, content.clientHeight);
    paint.size(eye.w, eye.h);
  }
  function shift(): void {
    const { top, right, bottom, left } = host.insets();
    eye.shift = [(left - right) / 2, (top - bottom) / 2 - lifted];
  }
  const fitting = (yaw = eye.now().yaw, pitch = eye.now().pitch, part: Part = world!.top): Turn => {
    pose(); // 照此刻的姿势量
    // 看的是露着的那些；全藏着就照全部的量。
    const seen = world!.points(part);
    return code.view.fit([flat(seen.length > 0 ? seen : world!.points(part, true))], { yaw, pitch, w: eye.w, h: eye.h, insets: host.insets(), big: eye.big });
  };

  /* ---- 一帧 ---- */

  function soon(): void {
    if (!stopped && !resting) frame ||= requestAnimationFrame(draw);
  }
  function pose(): void {
    if (!stale) return;
    stale = false;
    world?.pose(time);
  }
  function draw(now: number): void {
    frame = 0;
    if (!world || resting) return;
    const length = world.clips[clip]?.duration ?? 0;
    if (playing && length > 0) {
      time = (time + Math.max(0, now - beat) / 1000) % length;
      beat = now;
      stale = true;
    }
    let arrived = false;
    if (glide) {
      const k = Math.min(1, Math.max(0, now - glide.since) / GLIDE);
      const soft = 1 - (1 - k) ** 3;
      const { from, to } = glide;
      const mix = (a: number, b: number): number => a + (b - a) * soft;
      eye.set({ target: from.target.map((v, n) => mix(v, to.target[n]!)) as Turn['target'], yaw: mix(from.yaw, to.yaw), pitch: mix(from.pitch, to.pitch), dist: from.dist * (to.dist / from.dist) ** soft });
      if (k === 1) {
        glide = null;
        arrived = true;
      }
    }
    pose();
    shift();
    eye.place();
    paint.draw(eye.camera, host.marks(world));
    if (arrived) host.turned();
    host.drew();
    if (playing || glide) soon();
  }

  /* ---- 挡没挡住 ---- */

  const seen = new Map<string, { of: string; is: Sight }>();
  let [checked, cost] = [0, 0];
  const ray = new T.Raycaster();
  /** 转着的时候隔一会儿才重算一次，免得零件多的跟不上手；停下来那一帧一定算。 */
  function sight(spot: Spot, key: string, said: Recorded = spot): Sight {
    if (world?.part(spot.part) && !host.shows(said)) return 'hidden';
    const p = world?.at(spot);
    if (!p) return 'none';
    const of = JSON.stringify([eye.now(), Math.round(time * 100), clip, spot]);
    const known = seen.get(key);
    const moving = playing || glide !== null || content.hasAttribute('data-tug');
    if (known?.of === of || (known && moving && performance.now() - checked < cost * 12)) return known!.is;
    const began = performance.now();
    const from = eye.camera.position;
    const far = p.distanceTo(from);
    ray.set(from, p.clone().sub(from).normalize());
    [ray.near, ray.far] = [0, code.view.reach(far, eye.big)];
    const is = world!.hits(ray).some(({ object }) => ![object.material].flat().some((one) => one.transparent)) ? 'back' : 'front';
    checked = performance.now();
    cost = checked - began;
    if (seen.size > 500) seen.clear();
    seen.set(key, { of, is });
    return is;
  }

  const hitAt = ([x, y]: At): Hit | null => {
    if (!world) return null;
    pose();
    return world.hits(eye.ray(x, y))[0] ?? null;
  };
  function nearest(part: Part): Hit | null {
    if (!world) return null;
    pose();
    const from = eye.camera.position;
    const drawn = part.all.filter((mesh) => mesh.layers.mask !== 0);
    const meshes = drawn.length > 0 ? drawn : part.all;
    const points = world.points(part, drawn.length === 0);
    if (points.length === 0) return null;
    // 全藏着的也要问得到：先露着打这一下。
    const masks = meshes.map((mesh) => mesh.layers.mask);
    for (const mesh of meshes) mesh.layers.mask = 1;
    const done = <T,>(value: T): T => {
      meshes.forEach((mesh, n) => { mesh.layers.mask = masks[n]!; });
      return value;
    };
    const middle = points.reduce((sum, p) => sum.add(p), from.clone().multiplyScalar(0)).multiplyScalar(1 / points.length);
    points.sort((a, b) => a.distanceToSquared(from) - b.distanceToSquared(from));
    const ray = new T.Raycaster();
    // 最靠外的点正在边上，射线容易擦过去：往中间收一点。头几个都打不中就朝中间打。
    for (const p of [...points.slice(0, 6).map((one) => one.clone().multiplyScalar(0.94).add(middle.clone().multiplyScalar(0.06))), middle]) {
      ray.set(from, p.sub(from).normalize());
      const [hit] = ray.intersectObjects(meshes, false);
      if (hit) return done(hit);
    }
    return done(null);
  }
  const go = (to: Turn): void => {
    glide = { from: eye.now(), to: { ...to, yaw: nearTurn(eye.now().yaw, to.yaw) }, since: performance.now() };
    soon();
  };
  const choose = (next: number, at = 0): void => {
    if (!world?.clips[next]) return;
    clip = next;
    playingOf = { table: world.table, src: world.model.src, key: code.view.clipKey(world.model.clips, clip) };
    world.choose(clip);
    seek(at);
  };
  function seek(at: number): void {
    const duration = world?.clips[clip]?.duration ?? 0;
    const long = world?.model.clips[clip]?.long;
    time = long && at === long ? duration : Math.max(0, Math.min(duration, at));
    stale = true;
    soon();
  }

  dark.addEventListener('change', toned);
  const sized = new ResizeObserver(() => {
    measure();
    again();
    // 画布一改大小就空了，当场补上，不闪一下。
    cancelAnimationFrame(frame);
    draw(performance.now());
  });
  function again(): void {
    if (!world) return;
    if (fitted && !glide) {
      shift();
      eye.set(fitting());
    }
    soon();
  }
  measure();
  toned();
  sized.observe(content);

  return {
    eye, sight, nearest, hitAt, soon, again, go, choose,
    changed() {
      seen.clear();
      soon();
    },
    get paint() {
      return paint;
    },
    world: () => world,
    rest(on) {
      if (resting === on) return;
      resting = on;
      if (!on) return soon();
      playing = false;
      cancelAnimationFrame(frame);
      frame = 0;
      world?.rest();
    },
    show(next, table = next?.table) {
      // 放着以后人可能又挪过几件：认段照收走之前最后穿的那张表。
      if (world && playingOf) playingOf.table = world.table;
      const key = next && playingOf && (next.model.src === playingOf.src
        ? playingOf.key : code.view.clipNow(playingOf.table, table!, playingOf.key));
      const kept = next && key !== null ? code.view.clipIndex(next.model.clips, key) : 0;
      if (world !== next) world?.rest();
      world = next;
      seen.clear();
      paint.show(next?.root ?? null);
      if (!next) return;
      if (kept < 0) [playing, time] = [false, 0];
      if (next.clips.length === 0) {
        playingOf = null;
        [clip, time, playing] = [0, 0, false];
      } else choose(Math.max(0, kept), time);
      stale = true;
      pose();
      eye.big = code.view.extent([flat(next.points(next.top))]).radius;
      shift();
      if (!opened) eye.set(fitting(code.view.OPEN.yaw, code.view.OPEN.pitch));
      else if (fitted) eye.set(fitting());
      opened = true;
      soon();
    },
    hitNear(at) {
      const r = touch ? 14 : 5;
      for (const [x, y] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const) {
        const hit = hitAt([at[0] + x * r, at[1] + y * r]);
        if (hit) return hit;
      }
      return null;
    },
    onScreen(p) {
      const [x, y] = eye.toScreen(p);
      return [x, y];
    },
    frame(part) {
      if (!world) return null;
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of world.points(part)) {
        const [x, y, z] = eye.toScreen(p);
        if (z > 1) continue;
        [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
      }
      return x1 >= x0 && y1 >= y0 ? [x0, y0, x1, y1] : null;
    },
    fit() {
      fitted = true;
      if (world) go(fitting());
    },
    lookFrom(yaw, pitch) {
      fitted = true;
      if (world) go(fitting(yaw, pitch));
    },
    closeTo(part) {
      fitted = false;
      go(code.view.closer(fitting(undefined, undefined, part), eye.big));
    },
    whole: () => fitted,
    put(turn) {
      [glide, fitted] = [null, false];
      eye.set(turn);
      soon();
    },
    gliding: () => glide !== null,
    hold() {
      glide = null;
      fitted = false;
    },
    zoom(by, at = [eye.w / 2, eye.h / 2]) {
      glide = null;
      fitted = false;
      eye.zoom(by, ...at);
      soon();
    },
    lift(by) {
      lifted = by === 0 ? 0 : lifted + by;
      soon();
    },
    clip: () => clip, time: () => time, playing: () => playing, timed: () => timed,
    play(on) {
      if (playing === on || !world?.clips[clip]) return;
      playing = on;
      if (on) [timed, beat] = [true, performance.now()];
      host.turned();
      soon();
    },
    seek(at) {
      timed = true;
      seek(at);
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      sized.disconnect();
      dark.removeEventListener('change', toned);
      paint.stop();
      box.remove();
    },
  };
}
