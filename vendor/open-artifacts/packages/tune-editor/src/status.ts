// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 画面那一行写什么、给哪几颗按钮。只看模块给的状态（docs/module-api.md 第 18 节），几样同时有时按人现在最该知道的排。 */
import type { LiveState } from '@openartifactsai/runtime';
import type { Found } from './pointing.ts';

export type StatusKind = 'wait' | 'problem' | 'ask' | 'on' | 'behind' | 'elsewhere' | 'closed' | 'none';
export type StatusAct = { label: string; look: 'solid' | 'soft' | 'plain' } & ({ do: 'allow' | 'deny'; port: number } | { do: 'unpick' });
export interface Status {
  kind: StatusKind;
  text: string;
  acts: StatusAct[];
  /** 在画面里点到的，从上到下；写在话的位置上，点另一个就换。 */
  names?: { list: readonly string[]; at: number };
}

export interface StatusExtra {
  /** 这一个视图的编号：别的视图在试的要写明。 */
  view?: string;
  /** 正等着人在画面里点；`cancel`：底边没有「取消」的时候（iPhone）在这里给一颗。 */
  picking?: { cancel: boolean } | null;
  found?: Found | null;
}

const LINK = '点助手回复里的链接';

export function statusOf(live: LiveState | null, { view, picking, found }: StatusExtra = {}): Status {
  if (!live) return { kind: 'wait', text: '', acts: [] };
  const { problem, pending, pages, elsewhere, allowed, current } = live;
  if (problem) return { kind: 'problem', text: problem.message, acts: [] };
  const [port] = pending;
  if (port !== undefined) {
    return { kind: 'ask', text: `画面想接上（端口 ${port}）`, acts: [{ do: 'allow', port, label: '允许', look: 'solid' }, { do: 'deny', port, label: '不接', look: 'plain' }] };
  }
  if (pages > 0) {
    const kind = live.screens.some((one) => one.late || one.failed !== null) ? 'behind' : 'on';
    if (picking) return { kind, text: '在画面里点一下', acts: picking.cancel ? [{ do: 'unpick', label: '取消', look: 'soft' }] : [] };
    if (found && found.parts.length > 0) return { kind, text: '', acts: [], names: { list: found.parts.map((one) => one.name), at: found.at } };
    if (found) return { kind, text: '这里没有登记过的东西', acts: [] };
    if (kind === 'behind') return { kind, text: '画面没跟上', acts: [] };
    return { kind, text: live.trying && live.tryingBy !== view ? '另一处正在试' : '画面接上了', acts: [] };
  }
  if (elsewhere) {
    const last = allowed.at(-1);
    // 这份从没点过头，换不过来：还是要从链接进。
    return last === undefined ? { kind: 'elsewhere', text: `画面正接着另一份参数。要换到这份，${LINK}`, acts: [] }
      : { kind: 'elsewhere', text: '画面正接着另一份参数', acts: [{ do: 'allow', port: last, label: '换到这份', look: 'soft' }] };
  }
  if (current !== null) return { kind: 'closed', text: '画面关了。再点一次助手给的链接', acts: [] };
  return { kind: 'none', text: `画面还没打开。${LINK}`, acts: [] };
}
