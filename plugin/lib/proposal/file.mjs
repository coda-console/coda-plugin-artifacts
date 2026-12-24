// 试过的那两份文件（方案 JSON 和单独写的 compute 函数）怎么变成一份方案。
// 试跑脚本（lib/try-cli.mjs）和 propose（lib/proposal-files.mjs）都经这里，试的和交的是同一个读法。
// 文件从哪里读、能不能读由调用方管；方案写得对不对、多大，读出来之后走 checkProposal。
import { BufferError } from '../errors.mjs';
import { isPlainObject } from './values.mjs';

// 开头的 BOM 在这里去掉。
function decode(bytes, path, name) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new BufferError('invalid', `${name} 不是 UTF-8 文本：${path}。按 UTF-8 重新写一遍`);
  }
}

/**
 * 读出一份还没核对的方案 { title, controls, compute?, presets? }。
 * `paths`：{ proposal, compute? }；`read(path, name)` 回答文件的字节；`names`：两个文件在出错话里怎么称呼。
 * JSON 里的 file、thread、at、say 是交方案时的参数，不属于方案；compute 文件开头的 export default 去掉。
 */
export async function readProposalFiles(paths, read, names) {
  const text = decode(await read(paths.proposal, names.proposal), paths.proposal, names.proposal);
  let given;
  try {
    given = JSON.parse(text);
  } catch (error) {
    throw new BufferError('invalid', `${names.proposal} ${paths.proposal} 不是合法的 JSON：${error.message}。改好、试跑过再交`);
  }
  if (!isPlainObject(given)) throw new BufferError('invalid', `${names.proposal} ${paths.proposal} 应是一个 JSON 对象 { title, controls, compute?, presets? }`);
  const { file: _file, thread: _thread, at: _at, say: _say, ...proposal } = given;
  if (paths.compute !== undefined) {
    if (proposal.compute !== undefined) throw new BufferError('invalid', `${names.proposal} 里已经有 compute，${names.compute} 就不要再给了`);
    const source = decode(await read(paths.compute, names.compute), paths.compute, names.compute);
    proposal.compute = source.replace(/^[ \t]*export[ \t]+default[ \t]+/m, '');
  }
  return proposal;
}
