// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 眼睛：转盘式，头永远朝上。绕着 `target` 转，离它 `dist` 远。角度的意思照 `lib/three-d/view.mjs`：绕 0 是从 +Z 看，往 +X 转是正的；抬高是正的。 */
import type { Camera, Raycaster, Three, Vec3 } from './three.ts';

/** 从哪看：批注里存的就是这个样子。 */
export interface Turn { yaw: number; pitch: number; dist: number; target: [number, number, number] }
export interface Insets { top: number; right: number; bottom: number; left: number }

/** 最多抬到、低到多少：差一点到正上方，再过去头就倒了。 */
const STEEP = 1.55;

export interface Eye {
  readonly camera: Camera;
  /** 画面多大。 */
  w: number; h: number;
  /** 模型的半径：近处远处切在哪、最近最远能到哪，都照它。 */
  big: number;
  /** 上下左右压着的条不算，模型摆在露出来那一块的正中。 */
  shift: [number, number];
  place(): void;
  now(): Turn;
  set(turn: Turn): void;
  turn(dx: number, dy: number): void;
  pan(dx: number, dy: number): void;
  /** 以屏幕上的一点为中心，远近乘上 `by`。 */
  zoom(by: number, x: number, y: number): void;
  /** 这些点全放进来，要对着哪、离多远。 */
  fit(points: readonly Vec3[], insets: Insets, yaw?: number, pitch?: number): Turn;
  toScreen(p: Vec3): [x: number, y: number, z: number];
  ray(x: number, y: number): Raycaster;
}

export function newEye(T: Three, fov: number): Eye {
  const camera = new T.PerspectiveCamera(fov, 1, 0.01, 100);
  const target = new T.Vector3();
  const ray = new T.Raycaster();
  const slope = Math.tan((fov * Math.PI) / 360);
  let [yaw, pitch, dist] = [0, 0, 3];
  /** 目标那么远的地方，屏幕上一个点是多长。 */
  const per = (): number => (2 * dist * slope) / eye.h;
  const sides = (): [Vec3, Vec3] => [new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)];
  const eye: Eye = {
    camera, w: 1, h: 1, big: 1, shift: [0, 0],
    place() {
      const c = Math.cos(pitch);
      camera.position.set(Math.sin(yaw) * c, Math.sin(pitch), Math.cos(yaw) * c).multiplyScalar(dist).add(target);
      camera.aspect = eye.w / eye.h;
      camera.near = Math.max(dist * 0.01, (dist - eye.big * 3) * 0.5);
      camera.far = dist + eye.big * 4;
      camera.setViewOffset(eye.w, eye.h, -eye.shift[0], -eye.shift[1], eye.w, eye.h);
      camera.rotation.set(-pitch, yaw, 0, 'YXZ');
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
    },
    now: () => ({ yaw, pitch, dist, target: target.toArray() }),
    set(to) {
      target.fromArray(to.target);
      ({ yaw, pitch, dist } = to);
      eye.place();
    },
    turn(dx, dy) {
      const k = Math.PI / Math.min(eye.w, eye.h * 1.1, 760);
      yaw -= dx * k;
      pitch = Math.max(-STEEP, Math.min(STEEP, pitch + dy * k));
      eye.place();
    },
    pan(dx, dy) {
      const k = per();
      const [right, up] = sides();
      target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
      eye.place();
    },
    zoom(by, x, y) {
      const to = Math.max(eye.big * 0.02, Math.min(eye.big * 12, dist * by));
      const k = to / dist;
      const one = per();
      const [right, up] = sides();
      target.addScaledVector(right, (x - eye.w / 2 - eye.shift[0]) * one * (1 - k)).addScaledVector(up, -(y - eye.h / 2 - eye.shift[1]) * one * (1 - k));
      dist = to;
      eye.place();
    },
    // 拿一串点反复凑：边上刚好留一点空。
    fit(points, insets, toYaw = yaw, toPitch = pitch) {
      const loose = 1.12;
      const c = new T.Box3().setFromPoints(points).getCenter(new T.Vector3());
      const q = new T.Quaternion().setFromEuler(new T.Euler(-toPitch, toYaw, 0, 'YXZ'));
      const back = q.clone().invert();
      const w = (slope * Math.max(80, eye.w - insets.left - insets.right)) / eye.h / loose;
      const h = (slope * Math.max(80, eye.h - insets.top - insets.bottom)) / eye.h / loose;
      let far = eye.big * 3;
      for (let round = 0; round < 12; round += 1) {
        let [x0, x1, y0, y1] = [9, -9, 9, -9];
        for (const p of points) {
          const v = p.clone().sub(c).applyQuaternion(back);
          const z = Math.max(far * 0.05, far - v.z);
          x0 = Math.min(x0, v.x / z);
          x1 = Math.max(x1, v.x / z);
          y0 = Math.min(y0, v.y / z);
          y1 = Math.max(y1, v.y / z);
        }
        c.add(new T.Vector3(((x0 + x1) / 2) * far, ((y0 + y1) / 2) * far, 0).applyQuaternion(q));
        far *= Math.max((x1 - x0) / 2 / w, (y1 - y0) / 2 / h, 0.2);
      }
      return { target: c.toArray(), yaw: toYaw, pitch: toPitch, dist: Math.max(far, eye.big * 0.06) };
    },
    toScreen(p) {
      const v = p.clone().project(camera);
      return [((v.x + 1) / 2) * eye.w, ((1 - v.y) / 2) * eye.h, v.z];
    },
    ray(x, y) {
      ray.setFromCamera(new T.Vector2((x / eye.w) * 2 - 1, 1 - (y / eye.h) * 2), camera);
      return ray;
    },
  };
  return eye;
}

/** 转过去，走近的那一边。 */
export const nearTurn = (from: number, to: number): number => from + Math.atan2(Math.sin(to - from), Math.cos(to - from));
