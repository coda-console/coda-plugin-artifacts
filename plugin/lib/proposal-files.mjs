// propose 的另一种给法（docs/module-api.md 第 15 节）：读工作目录里试过的那份文件，即试跑脚本的 方案.json 和 --compute 函数.js。
// 这里只管能读哪些文件：要在会话工作目录之内，不能大得离谱。读出来怎么变成方案在 lib/proposal/file.mjs，和脚本是同一份；
// 方案写得对不对、多大，和直接给的走同一个 checkProposal。
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { BufferError } from './errors.mjs';
import { inside } from './files.mjs';
import { readProposalFiles } from './proposal/file.mjs';
import { LIMITS } from './proposal/schema.mjs';

// 只挡大得离谱的文件（确切的上限由 checkProposal 核对）：缩进和 \uXXXX 转义会让文件比方案本身大几倍。
const MAX_FILE_BYTES = 4 * LIMITS.proposalBytes;

async function readBytes(checkout, path, field) {
  if (typeof path !== 'string' || !path) throw new BufferError('invalid', `${field} 要给出文件路径`);
  let real;
  try {
    real = await realpath(isAbsolute(path) ? path : join(checkout, path));
  } catch {
    throw new BufferError('not_found', `${field} 指的文件不存在：${path}（相对路径从会话工作目录算起）`);
  }
  if (!inside(checkout, real)) throw new BufferError('outside_workspace', `${field} 不在会话的工作目录之内：${path}。把它放进工作目录再交`);
  try {
    const info = await stat(real);
    if (!info.isFile()) throw new BufferError('not_found', `${field} 不是文件：${path}`);
    if (info.size > MAX_FILE_BYTES) throw new BufferError('too_large', `${field} 太大：${path} 有 ${info.size} 字节，最大 ${MAX_FILE_BYTES}`);
    return await readFile(real);
  } catch (error) {
    if (error instanceof BufferError) throw error;
    throw new BufferError('unavailable', `${field} 读不出来（${error.code ?? error.message}）：${path}`);
  }
}

/** 按路径读出一份还没核对的方案 { title, controls, compute?, start?, presets? }。`checkout` 是会话工作目录的真实路径。 */
export function readProposal(checkout, { proposalFile, computeFile, startFile }) {
  const paths = { proposal: proposalFile, compute: computeFile, start: startFile };
  return readProposalFiles(paths, (path, field) => readBytes(checkout, path, field), { proposal: 'proposalFile', compute: 'computeFile', start: 'startFile' });
}
