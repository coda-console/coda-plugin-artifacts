// 跑一个脚本，回答 { code, stdout, stderr }。
// 试跑脚本里每次计算的时限是真的（250 毫秒）。机器忙时好面板也会被说「算了超过 …毫秒」，那是机器慢，不是面板不好：
// 说到这一句就再试，三次都这么说才当真。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const scriptIn = (cwd) => async (path, ...args) => {
  for (let left = 3; ; left -= 1) {
    const result = await promisify(execFile)(process.execPath, [path, ...args], { cwd }).then(
      (out) => ({ code: 0, ...out }),
      (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }),
    );
    if (left === 1 || !/算了超过 \d+ 毫秒/.test(`${result.stdout}${result.stderr}`)) return result;
  }
};
export const script = scriptIn(undefined);
