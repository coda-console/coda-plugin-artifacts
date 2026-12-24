// 浮窗的窗口（Coda 的 presentation: 'float'）：放哪、多大、哪一块接点按、拖着头部挪。里面画什么不归这里。
// 画的那一头只要在卡片上写 data-float-card、在能拖的那一条上写 data-float-grip；窗口贴哪一边写在 <html data-edge> 上，卡片照它贴。
// - 只有卡片那一块接点按，别处点得到底下的画面；卡片变了大小就重报。卡片还没画出来时一处也不接。
// - 拖：先请客户端跟着手指走（place 的 drag，窗口自己动，不等来回）；老客户端不认（回答里没有 drag），就照手指在屏幕上走了多远自己挪。
import { MARGIN, firstPlace, insetsOf, placeAgain } from './float-place.mjs';

const SLOP = 4; // 挪出这么多才算拖
// 头上那一排名字占得最宽，按住了也能拖；没拖出去的照样是点。
const INTERACTIVE = 'button:not([role="tab"]), input, textarea, select, a, [role="slider"]';

/** `coda`：桥；`kind`：phone 或 mac。回答 { ready }：摆好了；`signal` 中止就不管了。 */
export function floatWindow({ coda, kind, document: doc = document, signal }) {
  const root = doc.documentElement;
  const win = doc.defaultView;
  root.style.setProperty('--float-margin', `${MARGIN[kind]}px`);
  let screens = [];
  let at = null; // 窗口现在在哪（客户端答的）
  let holding = false; // 正拖着：别的都不许挪窗口
  let told = '';
  let card = null;
  const cardBox = () => {
    const box = card?.getBoundingClientRect();
    return box && box.width > 0 ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
  };

  const quiet = (promise) => Promise.resolve(promise).catch((error) => {
    if (!signal.aborted) console.warn(`浮窗没摆好：${error?.message ?? error}`);
  });
  /** 哪一块接点按。样子缩了，接点按的也跟着缩。 */
  function report() {
    const box = cardBox();
    const surfaces = box ? [{ id: 'card', x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) }] : [];
    const now = JSON.stringify(surfaces);
    if (now === told || signal.aborted) return;
    told = now;
    quiet(coda.layout({ surfaces }));
  }

  async function put({ window, edge }) {
    root.dataset.edge = edge;
    at = (await coda.place(window)) ?? window;
    report();
  }

  const resize = new win.ResizeObserver(report);
  const look = new win.MutationObserver(() => {
    const next = doc.querySelector('[data-float-card]');
    if (next !== card) {
      resize.disconnect();
      card = next;
      if (card) resize.observe(card);
    }
    report();
  });
  look.observe(doc.body, { childList: true, subtree: true });

  // ---- 拖 ----

  let press = null; // { id, x, y（在窗口里抓着的点）, sx, sy（在屏幕上）, from（抓住时窗口在哪）, mode }
  let turn = 0;
  let wanted = null;
  let chased = null;
  /** 老客户端：一次只问一个，问完再问最新的。 */
  async function chase() {
    while (wanted) {
      const next = wanted;
      wanted = null;
      at = (await coda.place(next).catch(() => null)) ?? at;
    }
    chased = null;
  }
  const follow = (mine, event) => {
    wanted = { x: mine.from.x + event.screenX - mine.sx, y: mine.from.y + event.screenY - mine.sy };
    chased ??= chase();
  };

  const down = (event) => {
    const grip = event.target.closest?.('[data-float-grip]');
    if (press) up({ pointerId: press.id, type: 'pointercancel' }); // 上一次的松手没传到
    if (!grip || event.button !== 0 || !at || event.composedPath()[0].closest?.(INTERACTIVE)) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, sx: event.screenX, sy: event.screenY, from: at, mode: 'pressed' };
    event.target.setPointerCapture?.(event.pointerId); // 抓在按着的那样东西上（不是整条头）：没拖出去时点的还是它
  };
  const move = (event) => {
    if (press?.id !== event.pointerId) return;
    if (press.mode === 'own') return follow(press, event);
    if (press.mode !== 'pressed' || Math.hypot(event.screenX - press.sx, event.screenY - press.sy) < SLOP) return;
    const mine = press;
    const box = cardBox();
    if (!box) return;
    mine.mode = 'asking';
    mine.drag = `drag-${turn += 1}`;
    holding = true;
    mine.asked = coda.place({ drag: { id: mine.drag, x: mine.x, y: mine.y, width: mine.from.width, height: mine.from.height, insets: insetsOf(mine.from, box) } }).then((answer) => {
      if (answer?.drag === mine.drag) mine.mode = 'client';
      else {
        mine.mode = 'own';
        if (press === mine) follow(mine, event);
      }
    }, () => { mine.mode = 'own'; });
  };
  const up = async (event) => {
    if (press?.id !== event.pointerId) return;
    const mine = press;
    press = null;
    if (mine.mode === 'pressed') return;
    // 拖完松在名字上的那一下不算点。
    const swallow = (click) => { click.stopPropagation(); click.preventDefault(); };
    win.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => win.removeEventListener('click', swallow, { capture: true }), 0);
    await mine.asked;
    if (mine.mode === 'client') at = (await coda.place({ drag: { end: mine.drag } }).catch(() => null)) ?? at;
    else {
      if (event.type !== 'pointercancel') follow(mine, event);
      await chased;
    }
    holding = false;
    await again();
  };
  doc.addEventListener('pointerdown', down);
  doc.addEventListener('pointermove', move);
  doc.addEventListener('pointerup', up);
  doc.addEventListener('pointercancel', up);

  /** 照卡片现在的地方重摆。 */
  async function again() {
    if (holding || signal.aborted || !at || screens.length === 0) return;
    const box = cardBox();
    await quiet(put(box ? placeAgain(screens, at, box, kind) : firstPlace(screens[0].visible, kind)));
  }
  coda.on?.('screens', (now) => {
    if (signal.aborted) return;
    if (Array.isArray(now?.screens) && now.screens.length > 0) screens = now.screens;
    if (now?.frame) at = now.frame;
    again();
  });

  signal.addEventListener('abort', () => {
    resize.disconnect();
    look.disconnect();
    for (const [type, run] of [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up]]) doc.removeEventListener(type, run);
  }, { once: true });

  return {
    ready: (async () => {
      told = '[]';
      await coda.layout({ surfaces: [] });
      screens = await coda.screens();
      const main = screens.find((one) => one.main) ?? screens[0];
      await put(firstPlace(main.visible, kind));
    })(),
  };
}
