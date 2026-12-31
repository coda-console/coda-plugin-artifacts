// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 连着点撤销，就一直是撤销（重做也是）：撤掉一步，底下常常整个换一条，手指底下就成了别的钮。
 * 离上一下撤销不到半秒、挪开不到 24 点的，落在外框里哪儿都还算点那一颗；现在没有那一颗、或按不了，就当没点。键盘、程序按的不管。
 */
const WITHIN = { ms: 500, px: 24 };
const TWO: readonly string[] = ['undo', 'redo'];

interface Last { id: string; x: number; y: number; t: number }

/** 挂在外框最外一层、捕获的 `click` 上，要排在别的前面。 */
export function sameAgain(root: ParentNode): (event: MouseEvent) => void {
  let last: Last | null = null;
  return (event) => {
    if (event.detail === 0) return;
    const on = event.composedPath().map((node) => (node as Partial<Element>).getAttribute?.('data-id') ?? null).find((id) => id !== null) ?? '';
    const { clientX: x, clientY: y, timeStamp: t } = event; // 按下那一刻，不是轮到办的时候：撤一步要算一会儿，后一下会排着队
    const again = last && t - last.t < WITHIN.ms && Math.hypot(x - last.x, y - last.y) < WITHIN.px ? last.id : null;
    const id = again ?? on;
    last = TWO.includes(id) ? { id, x, y, t } : null;
    if (again === null || again === on) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    [...root.querySelectorAll<HTMLButtonElement>(`button[data-id="${again}"]`)].find((one) => !one.disabled && one.getClientRects().length > 0)?.click();
  };
}
