// 一个像素什么颜色。光照照着 three 0.188.0 的 MeshStandardMaterial 写（绒面照 MeshPhysicalMaterial）：
// 一盏平行光加天地光，没有环境贴图、不做色调映射。升 three 的版本要重跑 scripts/three-d-compare.mjs。
import { baryAt, REFS } from './raster.mjs';
import { sample } from './texture.mjs';
import { dfg } from './dfg.mjs';

const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// 取一个像素用的几个临时格子：每个像素新建数组太慢。
const b = [0, 0, 0], bx = [0, 0, 0], by = [0, 0, 0], texel = [0, 0, 0, 0], uv = [0, 0], uvx = [0, 0], uvy = [0, 0];

function uvAt(prim, slot, i0, i1, i2, w, out) {
  const a = prim.uv[slot.uv] ?? prim.uv[0], m = slot.m;
  const u = w[0] * a[i0 * 2] + w[1] * a[i1 * 2] + w[2] * a[i2 * 2], v = w[0] * a[i0 * 2 + 1] + w[1] * a[i1 * 2 + 1] + w[2] * a[i2 * 2 + 1];
  out[0] = m[0] * u + m[1] * v + m[2]; out[1] = m[3] * u + m[4] * v + m[5];
}

// 取当前像素（b / bx / by 已经算好）的一张贴图
function look(prim, slot, i0, i1, i2) {
  if (!prim.uv[0]) return texel.fill(1);
  uvAt(prim, slot, i0, i1, i2, b, uv); uvAt(prim, slot, i0, i1, i2, bx, uvx); uvAt(prim, slot, i0, i1, i2, by, uvy);
  const rho = Math.max((uvx[0] - uv[0]) ** 2 + (uvx[1] - uv[1]) ** 2, (uvy[0] - uv[0]) ** 2 + (uvy[1] - uv[1]) ** 2);
  return sample(slot.tex, slot, uv[0], uv[1], rho, texel);
}

const mix3 = (arr, size, i0, i1, i2, k) => b[0] * arr[i0 * size + k] + b[1] * arr[i1 * size + k] + b[2] * arr[i2 * size + k];

/** 底色和不透明度。镂空的裁掉判定只要这一步。 */
export function base(list, items, t, x, y, out) {
  const r = list.refs, o = t * REFS, it = items[r[o]], prim = it.prim, m = prim.material, i0 = r[o + 1], i1 = r[o + 2], i2 = r[o + 3];
  baryAt(list, t, x + 0.5, y + 0.5, b); baryAt(list, t, x + 1.5, y + 0.5, bx); baryAt(list, t, x + 0.5, y + 1.5, by);
  for (let k = 0; k < 4; k++) out[k] = m.base[k];
  if (m.map) { const s = look(prim, m.map, i0, i1, i2); for (let k = 0; k < 4; k++) out[k] *= s[k]; }
  if (prim.color) for (let k = 0; k < prim.colorSize; k++) out[k] *= mix3(prim.color, prim.colorSize, i0, i1, i2, k);
  return out;
}

// 遮蔽：缝里来回弹的光补回来一点（亮的东西压得轻）
const bounce = (v, albedo) => (v >= 1 ? 1 : Math.max(v, ((v * (2.0404 * albedo - 0.3324) - 4.7951 * albedo + 0.6417) * v + 2.7552 * albedo + 0.6903) * v));

// 多次弹射补回来的那部分
const scattered = (f0, one, ess) => { const avg = f0 + (1 - f0) * 0.047619; return ((one * avg) / (1 - (1 - ess) * avg)) * (1 - ess); };

// 绒面（KHR_materials_sheen）：布料常带，不算的话丝绒椅子会暗一大截
const sheenAlbedo = (rough, nv) => {
  const r2 = rough * rough, inv = 1 / (rough + 0.1);
  return clamp(Math.exp((-1.9362 + 1.0678 * rough + 0.4573 * r2 - 0.8469 * inv) * nv - 0.6014 + 0.5538 * rough - 0.467 * r2 - 0.1255 * inv));
};
const ab = [0, 0], color = [0, 0, 0, 0], C0 = [1, 0, 0], C1 = [0, 1, 0], C2 = [0, 0, 1], u0 = [0, 0], u1 = [0, 0], u2 = [0, 0];

/**
 * 第 `t` 个三角形在像素 (x, y) 上的颜色，写进 `out`：{ color: 线性 RGB, alpha, through: 透射的比例, back: 后面透过来乘多少 }。
 * `view`：{ eye: 眼睛位置, matrix: 视图矩阵 }。
 */
export function shade(list, items, t, x, y, view, light, out) {
  const r = list.refs, o = t * REFS, it = items[r[o]], prim = it.prim, m = prim.material, i0 = r[o + 1], i1 = r[o + 2], i2 = r[o + 3], front = r[o + 4];
  base(list, items, t, x, y, color);
  out.alpha = m.mode === 'BLEND' ? clamp(color[3]) : 1;
  out.through = 0;
  if (m.unlit) { for (let k = 0; k < 3; k++) out.color[k] = color[k]; return out; }

  // 法线
  const p = it.position;
  const P0 = mix3(p, 3, i0, i1, i2, 0), P1 = mix3(p, 3, i0, i1, i2, 1), P2 = mix3(p, 3, i0, i1, i2, 2);
  let vx = view.eye[0] - P0, vy = view.eye[1] - P1, vz = view.eye[2] - P2;
  const far = Math.hypot(vx, vy, vz);
  vx /= far;
  vy /= far;
  vz /= far;
  let nx, ny, nz, turn = 0;
  const e1x = p[i1 * 3] - p[i0 * 3], e1y = p[i1 * 3 + 1] - p[i0 * 3 + 1], e1z = p[i1 * 3 + 2] - p[i0 * 3 + 2];
  const e2x = p[i2 * 3] - p[i0 * 3], e2y = p[i2 * 3 + 1] - p[i0 * 3 + 1], e2z = p[i2 * 3 + 2] - p[i0 * 3 + 2];
  const fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
  if (it.normal) {
    nx = mix3(it.normal, 3, i0, i1, i2, 0); ny = mix3(it.normal, 3, i0, i1, i2, 1); nz = mix3(it.normal, 3, i0, i1, i2, 2);
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    // 法线在一个像素里转得越快，高光摊得越开（three 的做法，防闪）
    for (const w of [bx, by]) {
      let X = w[0] * it.normal[i0 * 3] + w[1] * it.normal[i1 * 3] + w[2] * it.normal[i2 * 3], Y = w[0] * it.normal[i0 * 3 + 1] + w[1] * it.normal[i1 * 3 + 1] + w[2] * it.normal[i2 * 3 + 1], Z = w[0] * it.normal[i0 * 3 + 2] + w[1] * it.normal[i1 * 3 + 2] + w[2] * it.normal[i2 * 3 + 2];
      const k = 1 / (Math.hypot(X, Y, Z) || 1), v = view.matrix;
      X = X * k - nx; Y = Y * k - ny; Z = Z * k - nz;
      turn = Math.max(turn, Math.abs(v[0] * X + v[4] * Y + v[8] * Z), Math.abs(v[1] * X + v[5] * Y + v[9] * Z), Math.abs(v[2] * X + v[6] * Y + v[10] * Z));
    }
  } else {
    const l = Math.hypot(fx, fy, fz) || 1, s = (fx * vx + fy * vy + fz * vz < 0) === Boolean(front) ? -1 : 1;
    nx = (s * fx) / l; ny = (s * fy) / l; nz = (s * fz) / l;
  }
  if (m.normal && prim.uv[0]) {
    const s = look(prim, m.normal, i0, i1, i2);
    const mx = (2 * s[0] - 1) * m.normalScale, my = -(2 * s[1] - 1) * m.normalScale, mz = 2 * s[2] - 1;
    uvAt(prim, m.normal, i0, i1, i2, C0, u0); uvAt(prim, m.normal, i0, i1, i2, C1, u1); uvAt(prim, m.normal, i0, i1, i2, C2, u2);
    const du1 = u1[0] - u0[0], dv1 = u1[1] - u0[1], du2 = u2[0] - u0[0], dv2 = u2[1] - u0[1];
    const side = fx * nx + fy * ny + fz * nz < 0 ? -1 : 1;
    const ax = e2y * nz - e2z * ny, ay = e2z * nx - e2x * nz, az = e2x * ny - e2y * nx; // e2 × N
    const cx = ny * e1z - nz * e1y, cy = nz * e1x - nx * e1z, cz = nx * e1y - ny * e1x; // N × e1
    const Tx = ax * du1 + cx * du2, Ty = ay * du1 + cy * du2, Tz = az * du1 + cz * du2;
    const Bx = ax * dv1 + cx * dv2, By = ay * dv1 + cy * dv2, Bz = az * dv1 + cz * dv2;
    const len = Math.max(Tx * Tx + Ty * Ty + Tz * Tz, Bx * Bx + By * By + Bz * Bz), k = len > 0 ? side / Math.sqrt(len) : 0;
    const X = (Tx * mx + Bx * my) * k + nx * mz, Y = (Ty * mx + By * my) * k + ny * mz, Z = (Tz * mx + Bz * my) * k + nz * mz, l = Math.hypot(X, Y, Z) || 1;
    nx = X / l; ny = Y / l; nz = Z / l;
  }
  if (!front) { nx = -nx; ny = -ny; nz = -nz; }

  let metal = m.metal, rough = m.rough, ao = 1;
  if (m.mr) { const s = look(prim, m.mr, i0, i1, i2); rough *= s[1]; metal *= s[2]; }
  if (m.ao) ao = 1 + m.aoStrength * (look(prim, m.ao, i0, i1, i2)[0] - 1);
  const em = [m.emissive[0], m.emissive[1], m.emissive[2]];
  if (m.glow) { const s = look(prim, m.glow, i0, i1, i2); em[0] *= s[0]; em[1] *= s[1]; em[2] *= s[2]; }
  rough = Math.min(1, Math.max(0.045, rough) + turn); metal = clamp(metal);

  const [lx, ly, lz] = light.dir;
  const nv = clamp(nx * vx + ny * vy + nz * vz), nl = clamp(nx * lx + ny * ly + nz * lz);
  let hx = lx + vx, hy = ly + vy, hz = lz + vz; const hl = Math.hypot(hx, hy, hz) || 1; hx /= hl; hy /= hl; hz /= hl;
  const nh = clamp(nx * hx + ny * hy + nz * hz), vh = clamp(vx * hx + vy * hy + vz * hz);
  const fres = 2 ** ((-5.55473 * vh - 6.98316) * vh), a2 = rough ** 4;
  const d = a2 / (Math.PI * (nh * nh * (a2 - 1) + 1) ** 2);
  const vis = 0.5 / Math.max(nl * Math.sqrt(nv * nv * (1 - a2) + a2) + nv * Math.sqrt(nl * nl * (1 - a2) + a2), 1e-6);
  dfg(rough, nv, ab);
  const ess = ab[0] + ab[1], sky = 0.5 * ny + 0.5;
  const through = m.transmission * (1 - metal);
  out.through = through;
  // 绒面的那一层：直射、天地光各加一份，底下的相应让出来
  let sc = null, sheenDirect = 0, keepDirect = 1, sheenAmbient = 0, keepAmbient = 1;
  if (m.sheen) {
    sc = [m.sheen.color[0], m.sheen.color[1], m.sheen.color[2]];
    let sr = m.sheen.rough;
    if (m.sheen.map) { const s = look(prim, m.sheen.map, i0, i1, i2); sc[0] *= s[0]; sc[1] *= s[1]; sc[2] *= s[2]; }
    if (m.sheen.roughMap) sr *= look(prim, m.sheen.roughMap, i0, i1, i2)[3];
    sr = Math.max(0.0001, Math.min(1, sr));
    const inv = 1 / (sr * sr), D = ((2 + inv) * Math.max(1 - nh * nh, 0.0078125) ** (inv / 2)) / (2 * Math.PI), V = clamp(1 / (4 * (nl + nv - nl * nv)));
    const av = sheenAlbedo(sr, nv), al = sheenAlbedo(sr, nl), most = Math.max(...sc);
    sheenDirect = D * V; keepDirect = 1 - most * Math.max(av, al);
    sheenAmbient = av / Math.PI; keepAmbient = 1 - most * av;
  }
  // 反射方向朝天多少：糙的偏向法线，越糙天地交界越虚
  const toward = rough ** 4, rx = (2 * nv * nx - vx) * (1 - toward) + nx * toward, ry = (2 * nv * ny - vy) * (1 - toward) + ny * toward, rz = (2 * nv * nz - vz) * (1 - toward) + nz * toward;
  const up = ry / (Math.hypot(rx, ry, rz) || 1), spread = (2 * rough * rough) / (1 + rough * rough), above = clamp(up / Math.max(2 * Math.sqrt(up * up + spread * spread * (1 - up * up)), 2e-4) + 0.5);
  const keepAmbientSpec = keepAmbient;
  for (let k = 0; k < 3; k++) {
    const f0 = m.f0[k], f90 = m.f90 + (1 - m.f90) * metal, f0c = f0 + (color[k] - f0) * metal, dif = color[k] * (1 - metal);
    const comp = 1 + f0c * (1 / ess - 1);
    let spec = nl * light.color[k] * (f0c * (1 - fres) + f90 * fres) * vis * d * comp * keepDirect;
    const diffDirect = (nl * light.color[k] * dif * (1 - (f0 * (1 - fres) + m.f90 * fres))) / Math.PI;
    // 天地光：漫反射一份；照 three，再按「天是亮的一半、地是暗的一半」反射一份（金属全靠它）
    const irr = light.ground[k] + (light.sky[k] - light.ground[k]) * sky;
    const one = f0 * ab[0] + m.f90 * ab[1], multi = scattered(f0, one, ess);
    const metalOne = color[k] * ab[0] + m.f90 * ab[1], metalMulti = scattered(color[k], metalOne, ess);
    const diffAmbient = ((irr * dif * (1 - one - multi)) / Math.PI) * bounce(ao, dif);
    const radiance = (light.ground[k] + (light.sky[k] - light.ground[k]) * above) / Math.PI;
    spec += radiance * ((one + multi) * (1 - metal) + (metalOne + metalMulti) * metal) * keepAmbientSpec * (ao < 1 ? bounce(clamp((nv + ao) ** (2 ** (-16 * rough - 1)) - 1 + ao), f0c) : 1);
    const diffuse = diffDirect * keepDirect + diffAmbient * keepAmbient;
    out.color[k] = diffuse + spec + em[k];
    if (sc) out.color[k] += sc[k] * (nl * light.color[k] * sheenDirect + irr * sheenAmbient * ao);
    if (through) { out.color[k] -= diffuse * through; out.back[k] = through * color[k]; }
  }
  return out;
}
