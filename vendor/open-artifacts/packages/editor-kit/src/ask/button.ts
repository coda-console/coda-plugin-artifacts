// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 底边那一排里「请助手做」的那颗钮：各格式同一颗，都排在自己那一组的末尾。 */
import type { Act, Icon } from '../chrome/index.ts';

// 一个小机器人的头：和批注的气泡、调整的拨杆、圈一块的套索一眼分得开。
const HELPER: Icon = { svg: '<rect x="4.2" y="8" width="15.6" height="11.8" rx="3.6"/><path d="M12 8V4.9M1.9 12.6v2.6M22.1 12.6v2.6M9.2 12.8v1.9M14.8 12.8v1.9"/><circle cx="12" cy="3.7" r="1.2"/>' };

/** `text`：带字，不只是图标；`why`：现在为什么不能用，灰着。 */
export const askButton = ({ on, toggle, text, why }: { on: boolean; toggle(): void; text: boolean; why?: string | null }): Act => ({
  kind: 'act', id: 'ask', label: '请助手做', icon: HELPER, run: toggle, on, text, ...(why ? { disabled: why } : {}),
});
