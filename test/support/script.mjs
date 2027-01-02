// 跑一个脚本，回答 { code, stdout, stderr }。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const scriptIn = (cwd) => (path, ...args) =>
  promisify(execFile)(process.execPath, [path, ...args], { cwd }).then(
    (out) => ({ code: 0, ...out }),
    (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }),
  );
export const script = scriptIn(undefined);
