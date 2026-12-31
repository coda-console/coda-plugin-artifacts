// 后台画图的镜头：把一个角度和远近摆成画图用的两个矩阵。角度、放得下要离多远、近处远处切在哪都问 ../view.mjs，
// 页面的眼睛问的是同一份——人看到什么，这里画出什么。
import { axesOf, FOV, planes } from '../view.mjs';
import { dot, multiply, perspective } from './math.mjs';

/** `turn` 摆出来的镜头 → { view, proj, eye: 眼睛在哪 }。`big`：整个模型的半径；`aspect`：宽比高。 */
export function cameraOf({ yaw, pitch, dist, target }, { big, aspect }) {
  const { right, up, back } = axesOf(yaw, pitch), eye = target.map((v, k) => v + back[k] * dist);
  const view = [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, eye), -dot(up, eye), -dot(back, eye), 1];
  const [near, far] = planes(dist, big);
  return { view, proj: perspective(FOV, aspect, near, far), eye };
}

/** 世界里的 `p` 落在 `w`×`h` 画面的哪儿 → [x, y]；画面外、近处远处之外回 null。 */
export function project({ view, proj }, p, w, h) {
  const m = multiply(proj, view), [x, y, z, deep] = [0, 1, 2, 3].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
  if (!(Math.abs(x) <= deep && Math.abs(y) <= deep && Math.abs(z) <= deep)) return null;
  return [((x / deep + 1) / 2) * w, ((1 - y / deep) / 2) * h];
}
