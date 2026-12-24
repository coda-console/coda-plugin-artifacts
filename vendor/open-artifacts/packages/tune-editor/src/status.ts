// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 画面那一行写什么、给哪几颗按钮。只看模块给的状态（docs/module-api.md 第 16 节），几样同时有时按人现在最该知道的排。 */
import type { LiveState } from '@openartifactsai/runtime';

export type StatusKind = 'wait' | 'problem' | 'ask' | 'on' | 'elsewhere' | 'closed' | 'none';
export interface StatusAct { do: 'allow' | 'deny'; port: number; label: string; look: 'solid' | 'soft' | 'plain' }
export interface Status { kind: StatusKind; text: string; acts: StatusAct[] }

const LINK = '点助手回复里的链接';

export function statusOf(live: LiveState | null): Status {
  if (!live) return { kind: 'wait', text: '', acts: [] };
  const { problem, pending, pages, elsewhere, allowed, current } = live;
  if (problem) return { kind: 'problem', text: problem.message, acts: [] };
  const [port] = pending;
  if (port !== undefined) {
    return { kind: 'ask', text: `画面想接上（端口 ${port}）`, acts: [{ do: 'allow', port, label: '允许', look: 'solid' }, { do: 'deny', port, label: '不接', look: 'plain' }] };
  }
  if (pages > 0) return { kind: 'on', text: '画面接上了', acts: [] };
  if (elsewhere) {
    const last = allowed.at(-1);
    // 这份从没点过头，换不过来：还是要从链接进。
    return last === undefined ? { kind: 'elsewhere', text: `画面正接着另一份参数。要换到这份，${LINK}`, acts: [] }
      : { kind: 'elsewhere', text: '画面正接着另一份参数', acts: [{ do: 'allow', port: last, label: '换到这份', look: 'soft' }] };
  }
  if (current !== null) return { kind: 'closed', text: '画面关了。再点一次助手给的链接', acts: [] };
  return { kind: 'none', text: `画面还没打开。${LINK}`, acts: [] };
}
