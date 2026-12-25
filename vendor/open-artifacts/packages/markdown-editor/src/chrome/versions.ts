// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 名字那一层里的版本、看旧版本时的底边：都由公用控制器说，画那一版在 old-version.ts、old-view.ts。 */
import { connectVersionViewer } from '@openartifactsai/editor-kit';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { DocEditor } from './editor.ts';

export const connectVersions = (chrome: Chrome, { versions }: DocEditor): (() => void) => connectVersionViewer(chrome, versions);
