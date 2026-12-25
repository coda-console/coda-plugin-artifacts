// 视图这一侧的错误。错误码一张表在插件目录的 lib/errors.mjs（模块也用它），视图按相对路径载入。
export { ERRORS } from '../../lib/errors.mjs';

/** 自己拼的、没有错误码的一句话抛出来：打上记号，诊断报告照写原话（report-words.mjs）。不加错误码：有些地方按错误码决定要不要重试。 */
export const said = (message) => Object.assign(new Error(message), { ours: true });

// 能力方法失败时的错误，形状同 OA 的 ArtifactError（runtime/src/capabilities.ts）：编辑器按 code 判断；conflict 另带 paths（每个不符的文档的 path、expected、actual）。
export class ArtifactError extends Error {
  constructor(code, message, paths) {
    super(message);
    this.name = 'ArtifactError';
    this.code = code;
    if (paths) this.paths = paths;
  }
}

/** 把模块经接口回的错误换成能力方法的错误：话和「没料到」的记号都带过去。 */
export const rewrap = (code, error) => Object.assign(new ArtifactError(code, error.message, error.paths), error.unexpected ? { unexpected: true } : {});
