// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底中一闪的一句：刚才手势做了什么、可以回到哪、现在缩放到多少。画它的是界面外框（`chrome/tools.ts` 接上）；没人画的时候就不说。
 * 地方只有一处。缩放的百分比最不要紧：能点的那句还在时不顶掉它。
 */

type Show = (text: string, run?: () => void) => void;

let show: Show | null = null;
/** 能点的那句留到什么时候（和外框的 `HINT_MS` 一样长）。 */
let actionUntil = 0;
const ACTION_MS = 2000;

const now = (): number => performance.now();

export function onHint(next: Show): () => void {
  show = next;
  actionUntil = 0;
  return () => {
    if (show === next) show = null;
  };
}

export function hint(text: string, run?: () => void): void {
  actionUntil = run === undefined ? 0 : now() + ACTION_MS;
  show?.(text, run);
}

/** 不要紧的一句：能点的那句还在就算了。 */
export function hintQuietly(text: string, run?: () => void): void {
  if (now() >= actionUntil) show?.(text, run);
}
