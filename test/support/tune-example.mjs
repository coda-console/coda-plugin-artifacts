// 技能 tune 里的例子：参数文件（SKILL.md）和面板的整个入参（references/tweak-panel.md）。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PLUGIN } from './mock-coda.mjs';

export const SKILL_DIR = join(PLUGIN, 'skills', 'tune');
export const skill = await readFile(join(SKILL_DIR, 'SKILL.md'), 'utf8');
export const guide = await readFile(join(SKILL_DIR, 'references', 'tweak-panel.md'), 'utf8');
const firstJson = (text) => JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)[1]);
export const params = firstJson(skill);
export const panel = firstJson(guide);
