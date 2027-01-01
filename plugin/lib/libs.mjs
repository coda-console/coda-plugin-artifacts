// 页面要的脚本里由模块递的（`GET /libs/…`），只递名单上的几份。两类：
// - three/…：第三方库，从装好的依赖里取，不打进安装包。
// - own/<内容哈希前 12 位>/<名字>：安装包里带着、用 brotli 压着的两种脚本（画图的 Mermaid、编辑器的 Worker）。页面解不开这种压法，解开了递。
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, posix } from 'node:path';
import { promisify } from 'node:util';
import { brotliDecompress, gzip } from 'node:zlib';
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
const unpacked = promisify(brotliDecompress);
const SCRIPT = 'text/javascript; charset=utf-8';
const served = new Map(); // `/libs/` 后面那一截 → 压好的那一份

/** three 装在哪。只认位置，不载入它。 */
const home = () => dirname(dirname(createRequire(import.meta.url).resolve('three')));

async function made(path) {
  let bytes = await readFile(join(home(), path));
  if (SCRIPTS.includes(path)) {
    const relative = posix.relative(posix.dirname(path), CORE);
    const to = relative.startsWith('.') ? relative : `./${relative}`;
    bytes = Buffer.from(bytes.toString('utf8').replace(BARE, `$1$2${to}$2`));
  }
  return { bytes: await packed(bytes), type: path.endsWith('.wasm') ? 'application/wasm' : SCRIPT };
}

/** 画图的 Mermaid 解开后的 SHA-256 前 12 位（vendor/mermaid/README.md）。宿主递给编辑器的地址里是同一个（view/host/capabilities/index.mjs）。 */
const MERMAID = '581ed7d74bd9';
const VIEW = new URL('../view/', import.meta.url);
let listed = null;
/** 自家的名单：`<哈希>/<名字>` → 插件里压着的那一份。Worker 的几份照构建写的清单认。 */
const ownList = () => (listed ??= readFile(new URL('editor/workers.json', VIEW), 'utf8').then((text) => new Map([
  [`${MERMAID}/mermaid.js`, new URL('mermaid/mermaid.js.br', VIEW)],
  ...JSON.parse(text).map(({ name, hash }) => [`${hash}/${name}`, new URL(`editor/assets/${name}.br`, VIEW)]),
])).catch((error) => {
  listed = null;
  throw error;
}));

/** 这个地址怎么备出来；名单以外回答 null。地址里的字不拼进任何路径。 */
async function maker(address) {
  if (address.startsWith(ROOT)) {
    const path = address.slice(ROOT.length);
    return SCRIPTS.includes(path) || DECODERS.includes(path) ? () => made(path) : null;
  }
  const file = address.startsWith('own/') ? (await ownList()).get(address.slice('own/'.length)) : undefined;
  return file ? async () => ({ bytes: await packed(await unpacked(await readFile(file))), type: SCRIPT }) : null;
}

const broken = (error) => {
  throw new BufferError('unavailable', `页面要的脚本没装好：${error.code === 'MODULE_NOT_FOUND' || error.code === 'ENOENT' ? '缺文件' : error.message}`);
};

/** `/libs/` 后面那一截 → { bytes（gzip 过的）, type }。名单以外一律没有。 */
export async function libFile(address) {
  const make = await maker(address).catch(broken);
  if (!make) throw new BufferError('not_found', '没有这个地址');
  let one = served.get(address);
  if (!one) served.set(address, one = make());
  return one.catch((error) => {
    served.delete(address);
    broken(error);
  });
}
