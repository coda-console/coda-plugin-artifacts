// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 界面里跟着 {@link Watched} 重画。单放一份：desk.ts 不带 React，单测直接用。 */
import { useSyncExternalStore } from 'react';
import type { Watched } from './desk.ts';

export const useWatched = <S>(one: Watched<S>): S => useSyncExternalStore(one.subscribe, one.get);
