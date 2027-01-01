// 页面要的第三方库，由模块从装好的依赖里递（`GET /libs/…`），不打进安装包。只递名单上的几份。
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, posix } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { BufferError } from './errors.mjs';

export const THREE = '0.188.0';
const CORE = 'build/three.module.js';
const LOADERS = 'examples/jsm/';
/** 脚本：三维页面载入的几份，和它们自己引的。 */
export const SCRIPTS = Object.freeze([CORE, 'build/three.core.js', ...[
  'loaders/GLTFLoader.js', 'loaders/DRACOLoader.js', 'loaders/KTX2Loader.js',
  'utils/BufferGeometryUtils.js', 'utils/SkeletonUtils.js', 'utils/WorkerPool.js',
  'libs/ktx-parse.module.js', 'libs/zstddec.module.js', 'libs/meshopt_decoder.module.js', 'math/ColorSpaces.js',
].map((one) => LOADERS + one)]);
/** 解码器：文件里用到了压缩几何、压缩花纹才取。 */
export const DECODERS = Object.freeze([
  'libs/draco/gltf/draco_wasm_wrapper.js', 'libs/draco/gltf/draco_decoder.wasm',
  'libs/basis/basis_transcoder.js', 'libs/basis/basis_transcoder.wasm',
].map((one) => LOADERS + one));

const ROOT = `three/${THREE}/`;
// 页面认不得裸名 `three`：换成照那份脚本自己的位置写的相对地址，别的一字不动。
const BARE = /(\bfrom\s*)(['"])three\2/g;
const packed = promisify(gzip);
const served = new Map(); // 路径 → 压好的那一份

/** three 装在哪。只认位置，不载入它。 */
const home = () => dirname(dirname(createRequire(import.meta.url).resolve('three')));

async function made(path) {
  let bytes = await readFile(join(home(), path));
  if (SCRIPTS.includes(path)) {
    const relative = posix.relative(posix.dirname(path), CORE);
    const to = relative.startsWith('.') ? relative : `./${relative}`;
    bytes = Buffer.from(bytes.toString('utf8').replace(BARE, `$1$2${to}$2`));
  }
  return { bytes: await packed(bytes), type: path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8' };
}

/** `/libs/` 后面那一截 → { bytes（gzip 过的）, type }。名单以外一律没有。 */
export async function libFile(address) {
  const path = address.startsWith(ROOT) ? address.slice(ROOT.length) : null;
  if (path === null || !(SCRIPTS.includes(path) || DECODERS.includes(path))) throw new BufferError('not_found', '没有这个地址');
  let one = served.get(path);
  if (!one) served.set(path, one = made(path));
  return one.catch((error) => {
    served.delete(path);
    throw new BufferError('unavailable', `三维的库没装好：${error.code === 'MODULE_NOT_FOUND' || error.code === 'ENOENT' ? '缺文件' : error.message}`);
  });
}
