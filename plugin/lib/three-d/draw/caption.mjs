// 图底下那条字：从哪看、哪一刻、橙框是哪件、几件画不准。看一眼只交得回一张图，话都得写在图上。
// 角度和时刻照 view.mjs 的写法写，看的人原样抄回去就是同一眼。
import { draw as text } from '../../image/type.mjs';
import { momentNote, writeArea } from '../view.mjs';

export const HEIGHT = 36;
const FILL = [24, 25, 28], LEFT = 12, BASELINE = 24;
const STYLE = { size: 17, weight: 500, color: '#e8e8ea', align: 'left', line: 1.2 };

/**
 * `view`：{ yaw, pitch, clip?, time?, changed?（view.mjs 的 momentAt 答的） }；`marked`：橙框那一件的路径名（没有为 null）；
 * `inexact`：{ parts: 画面上画不准的有几件, reasons: 原因 }（没有为 null）；`hidden`、`solo`：藏着几件、只画着几件（没有不给）；
 * `empty`：没有能画的东西；`unwritten`：几处改动是还没写进文件的。排最前面：太长时截的是尾巴，这句不能丢。
 */
export function words({ view, marked = null, inexact = null, hidden = 0, solo = 0, empty = false, unwritten = 0 }) {
  const out = [...(unwritten > 0 ? [`预览：有 ${unwritten} 处改动还没写进文件`] : []), `看：${writeArea(view)}`];
  if (view.changed) out.push(momentNote(view.changed));
  if (marked !== null) out.push(`橙框：${marked}`);
  if (hidden > 0) out.push(`藏着 ${hidden} 件`);
  if (solo > 0) out.push(`只画着 ${solo} 件`);
  if (inexact) out.push(`${inexact.parts > 0 ? `${inexact.parts} 件画不准` : '有画不准的'}（${inexact.reasons.join('、')}），打了斜线`);
  if (empty) out.push('里面没有能画的东西');
  return out.join('　');
}

/** 整句放得下 `width` 就照写；放不下把橙框那个名字从中间省掉，再不行整句截尾。 */
function fitted(parts, width) {
  const drawn = (t) => text({ ...STYLE, t });
  const short = (name, keep) => (name.length <= keep ? name : `${name.slice(0, Math.ceil(keep / 2))}…${name.slice(name.length - Math.floor(keep / 2))}`);
  let line = words(parts), made = drawn(line);
  for (let keep = 40; made.w > width - LEFT && parts.marked && keep >= 8; keep -= 8) {
    line = words({ ...parts, marked: short(parts.marked, keep) });
    made = drawn(line);
  }
  while (made.w > width - LEFT && line.length > 8) {
    line = `${line.slice(0, Math.floor(line.length * 0.9) - 1)}…`;
    made = drawn(line);
  }
  return made;
}

/** 在 RGBA 图下面接一条字。→ { width, height, data }。 */
export function captioned({ data, width, height }, parts) {
  const out = new Uint8ClampedArray(width * (height + HEIGHT) * 4);
  out.set(data);
  for (let p = width * height; p < width * (height + HEIGHT); p++) out.set([...FILL, 255], p * 4);
  const made = fitted(parts, width), [x0, y0] = [LEFT + made.at[0], height + BASELINE + made.at[1]];
  for (let y = 0; y < made.h; y++) {
    const to = y0 + y;
    if (to < height || to >= height + HEIGHT) continue;
    for (let x = 0; x < made.w; x++) {
      if (x0 + x < 0 || x0 + x >= width) continue;
      const from = (y * made.w + x) * 4, at = (to * width + x0 + x) * 4, alpha = made.data[from + 3] / 255;
      for (let k = 0; k < 3; k++) out[at + k] += (made.data[from + k] - out[at + k]) * alpha;
    }
  }
  return { width, height: height + HEIGHT, data: out };
}
