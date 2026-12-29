// 一页会藏起来、会露回来（view/host/shown.mjs）。`says`：客户端说的；`turns`：网页自己知道的。
import { createShown } from '../../plugin/view/host/shown.mjs';

export function hide(state = 'visible') {
  const page = new EventTarget();
  const root = { gone: false, toggleAttribute: (_, on) => void (root.gone = on) };
  page.document = Object.assign(new EventTarget(), { visibilityState: state, documentElement: root });
  let said;
  const coda = { on: (_, run) => { said = run; } };
  const shown = createShown(coda, page);
  return {
    page, root, shown, says: (value) => said(value),
    turns: (to) => { page.document.visibilityState = to; page.document.dispatchEvent(new Event('visibilitychange')); },
  };
}
