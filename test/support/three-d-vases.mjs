// 「请助手做」三维那几个词用的屋子：桌上一排没摆齐的花瓶（各一种颜色、有身子有口），一只悬着的杯子，一只碗。圆的有高光，看得出亮还是哑。
import { builder } from '../fixtures/three-d/make.mjs';

/** 一条侧影绕着竖轴转一圈：`line` 是从下往上的 [半径, 高]。 */
function turned(b, line, material, sides = 32) {
  const position = [], normal = [], index = [];
  for (const [n, [r, y]] of line.entries()) {
    const [a, c] = [line[Math.max(0, n - 1)], line[Math.min(line.length - 1, n + 1)]], [out, up] = [c[1] - a[1], a[0] - c[0]], long = Math.hypot(out, up) || 1;
    for (let s = 0; s <= sides; s += 1) {
      const turn = (s / sides) * 2 * Math.PI, [x, z] = [Math.cos(turn), Math.sin(turn)];
      position.push(x * r, y, z * r);
      normal.push((x * out) / long, up / long, (z * out) / long);
      if (n > 0 && s > 0) { const at = n * (sides + 1) + s, under = at - sides - 1; index.push(under - 1, at - 1, at, under - 1, at, under); }
    }
  }
  const edge = (pick) => [0, 1, 2].map((k) => Math.fround(pick(...position.filter((_, i) => i % 3 === k))));
  return {
    attributes: { POSITION: b.accessor(new Float32Array(position), 5126, 'VEC3', { min: edge(Math.min), max: edge(Math.max) }), NORMAL: b.accessor(new Float32Array(normal), 5126, 'VEC3') },
    indices: b.accessor(new Uint16Array(index), 5123, 'SCALAR'), material,
  };
}
const VASE = [[0, 0], [0.05, 0], [0.09, 0.05], [0.1, 0.11], [0.08, 0.18], [0.045, 0.23]], LIP = [[0.045, 0.23], [0.06, 0.26], [0.055, 0.262], [0.04, 0.235]];
const CUP = [[0, 0], [0.045, 0], [0.05, 0.09], [0.046, 0.09], [0.042, 0.006], [0, 0.006]], BOWL = [[0, 0], [0.04, 0], [0.11, 0.07], [0.105, 0.07], [0.036, 0.006], [0, 0.006]];
const TOP = 0.74;

export function vases() {
  const b = builder(), coat = (name, color, rough, metal = 0) => b.json.materials.push({ name, pbrMetallicRoughness: { baseColorFactor: [...color, 1], roughnessFactor: rough, metallicFactor: metal } }) - 1;
  const wood = coat('木', [0.3, 0.16, 0.07], 0.7), gold = coat('描金', [0.6, 0.35, 0.08], 0.4);
  const glazes = [coat('青釉', [0.06, 0.24, 0.3], 0.5), coat('赭釉', [0.4, 0.12, 0.05], 0.8), coat('米釉', [0.55, 0.45, 0.25], 0.65)], white = coat('白瓷', [0.5, 0.5, 0.5], 0.45);
  // 圆盘当桌面：顶上平的。
  const table = b.node({ name: '桌子', mesh: b.mesh([turned(b, [[0, 0], [0.2, 0], [0.05, 0.05], [0.05, 0.69], [0.7, 0.7], [0.7, TOP], [0, TOP]], wood)]) });
  const vase = (n, x, z, glaze) => b.node({ name: `花瓶 ${n}`, translation: [x, TOP, z] }, [b.node({ name: '瓶身', mesh: b.mesh([turned(b, VASE, glaze)]) }), b.node({ name: '瓶口', mesh: b.mesh([turned(b, LIP, gold)]) })]);
  const row = [vase('甲', -0.4, 0.02, glazes[0]), vase('乙', -0.05, -0.05, glazes[1]), vase('丙', 0.42, 0.05, glazes[2])];
  const cup = b.node({ name: '杯子', translation: [0.15, TOP + 0.06, 0.35], mesh: b.mesh([turned(b, CUP, white)]) });
  const bowl = b.node({ name: '碗', translation: [-0.25, TOP, 0.35], mesh: b.mesh([turned(b, BOWL, white)]) });
  b.roots(b.node({ name: '摆台' }, [table, ...row, cup, bowl]));
  return b.bytes();
}
