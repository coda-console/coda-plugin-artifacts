// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
// 试验页用：把 three 的几个文件从装好的包里递给页面。产品里由模块递，规矩一样：只递名单上的，只把裸名 `three` 换成相对地址，别的一个字不动。
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

export const VERSION = '0.188.0';
const CORE = 'build/three.module.js';
/** 一打开就要的：十二份脚本，最深四层，页面一起开始取。 */
export const SCRIPTS = Object.freeze([
  CORE, 'build/three.core.js',
  ...['loaders/GLTFLoader.js', 'loaders/DRACOLoader.js', 'loaders/KTX2Loader.js', 'utils/BufferGeometryUtils.js', 'utils/SkeletonUtils.js', 'utils/WorkerPool.js',
    'libs/ktx-parse.module.js', 'libs/zstddec.module.js', 'libs/meshopt_decoder.module.js', 'math/ColorSpaces.js'].map((name) => `examples/jsm/${name}`),
]);
/** 文件里用到才取的解码器。 */
export const DECODERS = Object.freeze(['draco/gltf/draco_wasm_wrapper.js', 'draco/gltf/draco_decoder.wasm', 'basis/basis_transcoder.js', 'basis/basis_transcoder.wasm'].map((name) => `examples/jsm/libs/${name}`));

const BARE = /(\bfrom\s*)(['"])three\2/g;

/** 名单上的一份 → { body, type }；不在名单上回 null。`root` 是装好的 three 那个目录。 */
export async function libFile(root, path) {
  if (!SCRIPTS.includes(path) && !DECODERS.includes(path)) return null;
  const bytes = await readFile(join(root, path));
  if (path.endsWith('.wasm')) return { body: bytes, type: 'application/wasm' };
  if (!SCRIPTS.includes(path)) return { body: bytes, type: 'text/javascript; charset=utf-8' };
  const near = posix.relative(posix.dirname(path), CORE);
  const text = bytes.toString('utf8').replace(BARE, (_, from, quote) => `${from}${quote}${near.startsWith('.') ? near : `./${near}`}${quote}`);
  return { body: Buffer.from(text), type: 'text/javascript; charset=utf-8' };
}
