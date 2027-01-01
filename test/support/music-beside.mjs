// 缓冲层递给格式的那只手，照一个目录摆出来：工程放在 `dir` 里，登记在 `root` 底下。
import { realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { besideOf } from '../../plugin/lib/files.mjs';

export const besideIn = (dir, root = dir) => besideOf({ checkout: realpathSync(root), path: join(relative(root, dir), 'song.dawproject') });
