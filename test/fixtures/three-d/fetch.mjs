// 不进仓库的样本：按地址取到 .cache/three-d/，sha256 对不上的不留。用法：node test/fixtures/three-d/fetch.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KHRONOS = (model, file) => `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/${model}/${file}`;
/** 名字 → 地址、sha256、认出几件。 */
export const REMOTE = Object.freeze({
  'tokyo': ['https://raw.githubusercontent.com/mrdoob/three.js/r188/examples/models/gltf/LittlestTokyo.glb', '8375c2aa6808e28ad1cb9c0d43e1513f57ffd7865244bf66bbbd5bb0e907e06d', 56],
  'chess': [KHRONOS('ABeautifulGame', 'glTF-Binary-KTX-ETC1S-Draco/ABeautifulGame.glb'), 'd950162d41e0064be9dfac0c09d80c7a23719a37af37f08cd79385b8af0af0c1', 49],
  'chair-damask': [KHRONOS('ChairDamaskPurplegold', 'glTF-Binary/ChairDamaskPurplegold.glb'), '9862ff753f25ca6738bf5924afbfde01b794fae73db3f94bcd8cdc7cc570d9bb', 10],
  'chair-sheen': [KHRONOS('SheenChair', 'glTF-Binary/SheenChair.glb'), 'f0af2a2b102d28d540236306ae19f8fb36842df76bd38cf76f063f9bd2853399', 4],
  'sunglasses': [KHRONOS('SunglassesKhronos', 'glTF-Binary/SunglassesKhronos.glb'), '25d72dd0869c99f94a3c0d6dfe0707714eca056e531f6ff77e7545719c86ab8c', 8],
  'traffic-cone': [KHRONOS('TrafficCone', 'glTF-Binary/TrafficCone.glb'), '59afb65f620573b8a3ed1b5a5e0d5b55e4d4456c60130a670bb32d2cd7b384d7', 5],
  'plant': [KHRONOS('DiffuseTransmissionPlant', 'glTF-Binary/DiffuseTransmissionPlant.glb'), '1748be8847e24bdd5cb6c5ac2bfd0afe8f11efc4f85091148550555e47c7ee83', 9],
  'coals': [KHRONOS('PotOfCoalsAnimationPointer', 'glTF-Binary/PotOfCoalsAnimationPointer.glb'), 'eb370d1aa20e997cdd67f3be5590b80ab0d2292dda7fa01bd10b6414a182ad5f', 3],
  'scan-chair': ['https://3d-api.si.edu/content/document/3d_package:ff607e3c-3d88-4422-a246-3976aa4839dc/chair-(england),-1750-60-150k-2048-medium.glb', 'e6efcc80071aebfc9612fd2db8e9baec8433a557b53931a645b38545a9cfbb25', 0],
  'scan-chair-big': ['https://3d-api.si.edu/content/document/3d_package:57d30b85-3549-40dc-99c3-255249867462/resources/pergolesi_side_chair-100k-web.glb', 'ad8edbc2bc782357f904371c82d8b671696cf44182be6092b6298ea63274da4a', 0],
});

export const CACHE = new URL('../../../.cache/three-d/', import.meta.url);
/** 取过、对得上的回内容，没有回 null。 */
export function cached(name) {
  const path = new URL(`${name}.glb`, CACHE);
  if (!existsSync(path)) return null;
  const bytes = readFileSync(path);
  return createHash('sha256').update(bytes).digest('hex') === REMOTE[name][1] ? bytes : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(CACHE, { recursive: true });
  let missed = 0;
  for (const [name, [url, sha]] of Object.entries(REMOTE)) {
    if (cached(name)) continue;
    try {
      const answer = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      const bytes = Buffer.from(await answer.arrayBuffer());
      const got = createHash('sha256').update(bytes).digest('hex');
      if (got !== sha) throw new Error(`sha256 对不上：${got}`);
      const path = fileURLToPath(new URL(`${name}.glb`, CACHE));
      writeFileSync(`${path}.part`, bytes);
      renameSync(`${path}.part`, path);
      console.log('取到', name, bytes.length);
    } catch (error) {
      missed += 1;
      console.log('没取到', name, error.message);
    }
  }
  process.exitCode = missed ? 1 : 0;
}
