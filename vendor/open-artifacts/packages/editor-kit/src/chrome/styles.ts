// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 外框的样式。跟着外框一起插进页面、一起拿走（两个编辑器各自的样式表是按 media 开关的，不能放那里）。
 * 颜色跟宿主的主题变量，没有时按系统深浅取。尺寸见 docs/design.md「尺寸」。
 */
export const CHROME_CSS = `
.ca-chrome {
  --cc-raised: var(--coda-card, #fff);
  --cc-ground: var(--coda-background, #f6f6f7);
  --cc-fg: var(--coda-foreground, #1d1d1f);
  --cc-dim: var(--coda-secondary, #66666b);
  --cc-line: var(--coda-separator, rgba(0, 0, 0, 0.1));
  --cc-fill: var(--coda-hover, rgba(0, 0, 0, 0.055));
  --cc-accent: var(--coda-accent, #007aff);
  --cc-warn: var(--coda-red, #b84d00);
  --cc-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.14), 0 3px 10px rgba(0, 0, 0, 0.09);
  --cc-handle: rgba(29, 29, 31, 0.38);
  --cc-handle-ring: rgba(255, 255, 255, 0.72);
  --cc-h: 28px;
  --cc-right: 0px;
  --cc-side: 0px;
  position: fixed;
  inset: 0;
  z-index: 35;
  overflow: hidden;
  pointer-events: none;
  color: var(--cc-fg);
  font: var(--coda-font-size, 13px) / 1.3 -apple-system, BlinkMacSystemFont, 'PingFang SC', system-ui, sans-serif;
  text-align: left;
  -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .ca-chrome {
    --cc-raised: var(--coda-card, #2c2c2e);
    --cc-ground: var(--coda-background, #1e1e1e);
    --cc-fg: var(--coda-foreground, #ececee);
    --cc-dim: var(--coda-secondary, #a3a3a8);
    --cc-line: var(--coda-separator, rgba(255, 255, 255, 0.12));
    --cc-fill: var(--coda-hover, rgba(255, 255, 255, 0.09));
    --cc-accent: var(--coda-accent, #0a84ff);
    --cc-warn: var(--coda-red, #ff9f0a);
    --cc-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.16), 0 3px 10px rgba(0, 0, 0, 0.4);
    --cc-handle: rgba(255, 255, 255, 0.48);
    --cc-handle-ring: rgba(0, 0, 0, 0.52);
  }
}
.ca-chrome.cc-touch { --cc-h: 44px; font-size: 15px; }
.ca-chrome *, .ca-chrome *::before, .ca-chrome *::after { box-sizing: border-box; }
.ca-chrome [hidden] { display: none !important; }
/* 按下、松手的目标总是按钮自己：正按着的时候换掉里面的字（条数变了），松手照样算点了一下。 */
.ca-chrome button > * { pointer-events: none; }
.cc-probe { position: absolute; width: 0; height: 0; visibility: hidden; padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px); }

.cc-float { position: absolute; display: flex; align-items: center; width: max-content; background: var(--cc-raised); box-shadow: var(--cc-shadow); border-radius: 12px; pointer-events: auto; }
.cc-chip { height: 28px; border-radius: 7px; top: calc(8px + env(safe-area-inset-top, 0px)); --cc-h: 28px; transition: opacity 0.15s; }
.cc-touch .cc-chip { height: 32px; --cc-h: 32px; }
.cc-touch .cc-chip .cc-b { min-width: 44px; }
.cc-touch .cc-chip .cc-b::after { content: ''; position: absolute; inset: -6px 0; }
.cc-tl { left: calc(8px + env(safe-area-inset-left, 0px)); }
.cc-tr { right: calc(8px + var(--cc-right) + env(safe-area-inset-right, 0px)); }
.cc-bar { left: calc((100% - var(--cc-right)) / 2); transform: translateX(-50%); bottom: calc(12px + env(safe-area-inset-bottom, 0px)); height: 40px; max-width: calc(100% - var(--cc-right) - 16px); padding: 0 6px; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
.cc-touch .cc-bar { height: 44px; padding: 0 4px; bottom: max(16px, env(safe-area-inset-bottom, 0px)); }
/* 看旧版本、一处一处加减而地方不够：间距收紧，右边那几颗不用滑就看得到。 */
.cc-bar.cc-tight { padding: 0 3px; }
.cc-bar.cc-tight .cc-b.cc-t { padding: 0 5px; }
.cc-bar.cc-tight .cc-sep { margin: 0 1px; }
/* 看旧版本时最窄的手机上还不够：字也收小。 */
.cc-bar.cc-tightest { font-size: 13px; }
.cc-bar.cc-tightest .cc-b.cc-t { padding: 0 3px; }
/* 手指点的按钮不缩小：两颗箭头往中间那行字上叠一点。 */
.cc-touch .cc-bar.cc-tight [data-id="prev"] { margin-right: -8px; }
.cc-touch .cc-bar.cc-tight [data-id="next"] { margin-left: -8px; }
.cc-bar .cc-b.cc-t.cc-two { flex-direction: column; gap: 0; padding: 0 1px; white-space: pre; font-size: 11px; line-height: 14px; }
.cc-bar .cc-b.cc-t.cc-two.cc-many { line-height: 10px; }
.cc-bar::-webkit-scrollbar { display: none; }
.cc-bar > * { flex: none; }
/* 渐隐是贴在两头的两块，不占地方；后面没有了就看不见。 */
.cc-bar::before, .cc-bar::after, .cc-pop::before, .cc-pop::after, .cc-tabs::before, .cc-tabs::after { content: ''; position: sticky; z-index: 1; flex: none; align-self: stretch; width: 28px; margin: 0; opacity: 0; pointer-events: none; transition: opacity 0.12s; }
.cc-bar::before, .cc-pop::before { left: -6px; margin-right: -28px; background: linear-gradient(to right, var(--cc-raised) 25%, transparent); }
.cc-bar::after, .cc-pop::after { right: -6px; margin-left: -28px; background: linear-gradient(to left, var(--cc-raised) 25%, transparent); }
.cc-bar.cc-more-l::before, .cc-bar.cc-more-r::after, .cc-pop.cc-more-l::before, .cc-pop.cc-more-r::after, .cc-tabs.cc-more-l::before, .cc-tabs.cc-more-r::after { opacity: 1; }
.cc-plus { right: calc(16px + var(--cc-right) + env(safe-area-inset-right, 0px)); bottom: max(16px, env(safe-area-inset-bottom, 0px)); border-radius: 22px; transition: opacity 0.15s; }
.cc-plus .cc-b { border-radius: 22px; }
.cc-plus .cc-b.cc-t { padding: 0 16px; font-weight: 600; }
.cc-ask { left: calc(16px + env(safe-area-inset-left, 0px)); bottom: max(16px, env(safe-area-inset-bottom, 0px)); border-radius: 22px; transition: opacity 0.15s; }
.cc-ask .cc-b { border-radius: 22px; }
.cc-ask .cc-b.cc-t { padding: 0 14px 0 12px; font-weight: 600; }
.cc-undo { top: auto; left: calc(16px + env(safe-area-inset-left, 0px)); }
/* 左下有「请助手做」：排在它右边，和它一样高。 */
.cc-touch .cc-undo.cc-next { --cc-h: 44px; height: 44px; bottom: max(16px, env(safe-area-inset-bottom, 0px)); border-radius: 22px; }
.cc-touch .cc-undo.cc-next .cc-b { border-radius: 22px; }
.cc-touch .cc-undo.cc-next .cc-b::after { content: none; }
.cc-pop { height: 40px; padding: 0 6px; max-width: calc(100% - 16px); overflow-x: auto; scrollbar-width: none; }
.cc-pop > * { flex: none; }
/* 按着 ⇧ 加选：条让开，点得到它压着的东西。 */
.cc-pop { transition: opacity 0.1s; }
.cc-pop.cc-aside { opacity: 0.22; pointer-events: none; }
.cc-touch .cc-pop { height: 44px; padding: 0 4px; }
/* 和撤销、重做同一排、靠右的一条：和那两颗、和底下那条的中线都对得上，见 mount.ts 的 drawBeside。 */
.cc-touch .cc-beside { right: calc(8px + env(safe-area-inset-right, 0px)); height: 44px; padding: 0 4px; transition: opacity 0.14s; }
.cc-beside > * { flex: none; }
/* 四周留一圈白，按得到的还是整条那么高。 */
.cc-touch .cc-beside .cc-solid { margin-right: -4px; border: 4px solid transparent; border-radius: 11px; background-clip: padding-box; }
/* 还放不下：钮不再至少 44 宽，几颗都看得全。 */
.cc-touch .cc-bar.cc-snug { padding: 0 2px; }
.cc-touch .cc-bar.cc-snug .cc-b { min-width: 0; padding: 0 5px; }
.cc-touch .cc-bar.cc-snug [data-id="cancel"] { min-width: var(--cc-h); }
.cc-touch .cc-bar.cc-snug .cc-sep { margin: 0 1px; }
.cc-touch .cc-beside.cc-snug .cc-b { min-width: 0; padding: 0 6px; }
.cc-touch .cc-beside.cc-snug .cc-sep { margin: 0 1px; }
/* 收窄了还放不下：退出的那颗钉在右头，别的在它左边滑，挨着它的半颗渐隐。 */
.cc-touch .cc-bar.cc-pin { scroll-padding-right: 56px; }
.cc-touch .cc-bar.cc-pin [data-id="cancel"] { position: sticky; right: 0; z-index: 2; border-radius: 0; background: var(--cc-raised); box-shadow: 4px 0 0 var(--cc-raised); }
.cc-touch .cc-bar.cc-pin [data-id="cancel"]::before { content: ''; position: absolute; top: 0; bottom: 0; right: 100%; width: 20px; background: linear-gradient(to left, var(--cc-raised) 25%, transparent); opacity: 0; pointer-events: none; }
.cc-touch .cc-bar.cc-pin.cc-more-r [data-id="cancel"]::before { opacity: 1; }
.cc-touch .cc-bar.cc-pin.cc-more-r::after { opacity: 0; }
/* 手正拖着内容上的一样东西：都让开，不接手。 */
.cc-touch.cc-grab :is(.cc-bar, .cc-undo, .cc-beside, .cc-tl, .cc-tr) { opacity: 0; pointer-events: none; transition: opacity 0.14s; }
.cc-grab .cc-pop { opacity: 0; pointer-events: none; }
/* 放不下时收紧间距（按钮不缩小）：打字那一条最后的「说一句」不用滑就看得到。 */
.cc-pop.cc-tight { padding: 0 2px; }
.cc-touch .cc-pop.cc-tight { padding: 0 2px; }
.cc-pop.cc-tight .cc-sep { margin: 0; }
.cc-pop.cc-tight .cc-b.cc-t { padding: 0 3px; }
.cc-hint { top: auto; left: calc((100% - var(--cc-right)) / 2); transform: translateX(-50%); bottom: calc(max(60px, var(--cc-under, 0px) + 8px) + env(safe-area-inset-bottom, 0px)); padding: 0 4px; }
/* 长的那一句放不下时换行，不两头出屏。 */
.cc-hint, .cc-touch .cc-chip.cc-hint { height: auto; min-height: 28px; max-width: calc(100% - var(--cc-right) - 16px); }
.cc-hint.cc-chip .cc-b.cc-t { flex-shrink: 1; min-width: 0; height: auto; min-height: var(--cc-h, 28px); padding-block: 4px; line-height: 18px; white-space: normal; }
/* 底边上方一直留着的那一句：和一闪的那句同一处，放不下时换行。 */
.cc-notice, .cc-touch .cc-chip.cc-notice { top: auto; left: calc((100% - var(--cc-right)) / 2); transform: translateX(-50%); bottom: calc(max(60px, var(--cc-under, 0px) + 8px) + env(safe-area-inset-bottom, 0px)); height: auto; min-height: 28px; max-width: calc(100% - var(--cc-right) - 16px); gap: 4px; padding: 0 4px; }
.cc-touch .cc-chip.cc-notice { bottom: calc(max(68px, var(--cc-under, 0px) + 8px) + env(safe-area-inset-bottom, 0px)); min-height: 32px; }
.cc-notice > .cc-text { min-width: 0; padding: 4px 6px; color: var(--cc-warn); white-space: normal; overflow-wrap: anywhere; }
.cc-notice .cc-b { color: var(--cc-accent); }
.cc-away .cc-tl:not(.cc-stay), .cc-away .cc-tr, .cc-away .cc-plus:not(.cc-stay), .cc-away .cc-ask:not(.cc-stay), .cc-away .cc-notice { opacity: 0; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .ca-chrome .cc-chip, .ca-chrome .cc-plus, .ca-chrome .cc-ask { transition: none; } }

/* 收起。Mac：左上、右上淡出往上让，底边那条缩进正中的细条，只挪画，不让 covered 跟着变。iPhone 上按了和划了一样藏（.cc-away）。 */
.ca-chrome:not(.cc-touch) .cc-tl, .ca-chrome:not(.cc-touch) .cc-tr, .ca-chrome:not(.cc-touch) .cc-bar { transition: opacity 0.18s, transform 0.18s ease, visibility 0s; }
.ca-chrome .cc-tucked { visibility: hidden; opacity: 0; pointer-events: none; transition: opacity 0.18s, transform 0.18s ease, visibility 0s linear 0.18s; }
.ca-chrome .cc-tl.cc-tucked, .ca-chrome .cc-tr.cc-tucked { transform: translateY(-6px); }
.ca-chrome .cc-bar { transform-origin: 50% 100%; }
.ca-chrome .cc-bar.cc-tucked { transform: translate(-50%, 9px) scale(0.3, 0.12); }
.cc-end { display: flex; align-items: center; flex: none; }
.cc-end-sep { flex: none; width: 1px; height: 16px; margin: 0 4px; background: var(--cc-line); }
.cc-b.cc-t.cc-tuck { color: var(--cc-dim); }
.cc-plus .cc-b.cc-t.cc-tuck { padding: 0 12px; }
.cc-plus .cc-end-sep { height: 20px; margin: 0; }
@media (hover: hover) { .cc-b.cc-t.cc-tuck:hover { color: var(--cc-fg); } }
/* 细条：36×4，离最底 5，自己带一圈对比色；点得到 72×24。鼠标移上去、键盘走到，就地变成「展开」那一颗。 */
.cc-strip, .cc-news { position: absolute; left: calc((100% - var(--cc-right)) / 2); transform: translateX(-50%); margin: 0; border: 0; color: var(--cc-fg); font: inherit; white-space: nowrap; cursor: pointer; pointer-events: auto; }
.cc-strip { bottom: calc(var(--cc-under, 0px) + env(safe-area-inset-bottom, 0px)); display: flex; align-items: flex-end; justify-content: center; width: 72px; height: 24px; padding: 0 0 5px; background: none; animation: cc-come 0.18s ease-out; }
.cc-strip-line { width: 36px; height: 4px; border-radius: 2px; background: var(--cc-handle); box-shadow: 0 0 0 1px var(--cc-handle-ring), 0 1px 4px rgba(0, 0, 0, 0.18); transition: opacity 0.14s, transform 0.14s; }
.cc-strip-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--cc-accent); }
.cc-strip > .cc-strip-dot { position: absolute; left: calc(50% + 24px); bottom: 4px; box-shadow: 0 0 0 1.5px var(--cc-raised); }
.cc-strip-pill { position: absolute; bottom: 8px; left: 50%; transform: translate(-50%, 4px) scale(0.94); display: flex; align-items: center; gap: 5px; height: 28px; padding: 0 11px 0 9px; border-radius: 14px; background: var(--cc-raised); box-shadow: var(--cc-shadow); font-size: 12px; font-weight: 500; opacity: 0; pointer-events: none; transition: opacity 0.16s, transform 0.16s ease; }
.cc-strip-pill kbd { margin-left: 2px; color: var(--cc-dim); font: inherit; font-size: 11px; }
.cc-strip:focus-visible { outline: none; }
.cc-strip:focus-visible > .cc-strip-line { opacity: 0; transform: scaleX(0.7); }
.cc-strip:focus-visible > .cc-strip-pill { opacity: 1; transform: translateX(-50%); pointer-events: auto; outline: 2px solid var(--cc-accent); outline-offset: 2px; }
@media (hover: hover) {
  .cc-strip:hover > .cc-strip-line { opacity: 0; transform: scaleX(0.7); }
  .cc-strip:hover > .cc-strip-pill { opacity: 1; transform: translateX(-50%); pointer-events: auto; }
  .cc-strip:hover > .cc-strip-dot { opacity: 0; }
}
/* 收着时来了新东西：细条原地变成这一句。 */
.cc-news { bottom: calc(var(--cc-under, 0px) + 10px + env(safe-area-inset-bottom, 0px)); display: flex; align-items: center; gap: 7px; height: 28px; max-width: calc(100% - var(--cc-right) - 16px); padding: 0 12px 0 10px; border-radius: 14px; background: var(--cc-raised); box-shadow: var(--cc-shadow); font-size: 12.5px; font-weight: 500; animation: cc-rise 0.18s ease; }
.cc-news.cc-over { bottom: calc(var(--cc-under, 0px) + 60px + env(safe-area-inset-bottom, 0px)); }
.cc-news > .cc-strip-dot { width: 7px; height: 7px; }
.cc-news-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.cc-news-go { flex: none; margin-left: 2px; color: var(--cc-accent); font-weight: 600; }
.cc-news:focus-visible { outline: 2px solid var(--cc-accent); outline-offset: 2px; }
@keyframes cc-come { from { opacity: 0; } }
@keyframes cc-rise { from { opacity: 0; transform: translate(-50%, 8px); } }
@media (prefers-reduced-motion: reduce) { .ca-chrome .cc-tl, .ca-chrome .cc-tr, .ca-chrome .cc-bar, .ca-chrome .cc-plus, .ca-chrome .cc-tucked, .ca-chrome .cc-strip-line, .ca-chrome .cc-strip-pill, .ca-chrome .cc-notice { transition: none; } .ca-chrome .cc-strip, .ca-chrome .cc-news { animation: none; } }

.cc-b { position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 4px; flex: none; height: var(--cc-h); min-width: var(--cc-h); padding: 0; margin: 0; border: 0; border-radius: 7px; background: none; color: inherit; font: inherit; font-weight: 450; white-space: nowrap; cursor: pointer; -webkit-tap-highlight-color: transparent; }
/* 只是一段字：没有悬停底色和手形；点按落到它下面，两头的箭头往它上面叠的那一截归箭头。 */
.cc-b.cc-still { cursor: default; pointer-events: none; }
.cc-b.cc-t { padding: 0 8px; }
/* 触屏上点完悬停不走，灰底看着像选中：悬停的样子只给真有指针的。 */
@media (hover: hover) { .cc-b:hover:not(:disabled) { background: var(--cc-fill); } }
.cc-b.cc-on { background: color-mix(in srgb, var(--cc-accent) 14%, transparent); color: var(--cc-accent); }
.cc-b:disabled, .cc-b[aria-disabled='true'] { opacity: 0.4; cursor: default; }
.cc-b:focus-visible, .cc-field input:focus-visible { outline: 2px solid var(--cc-accent); outline-offset: -2px; }
.cc-b.cc-solid { background: var(--cc-accent); color: #fff; padding: 0 12px; font-weight: 600; }
@media (hover: hover) { .cc-b.cc-solid:hover:not(:disabled) { background: color-mix(in srgb, var(--cc-accent) 84%, #000); } }
.cc-icon { width: 18px; height: 18px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.333; stroke-linecap: round; stroke-linejoin: round; }
.cc-icon-24 { stroke-width: 1.8; }
.cc-swatch { width: 18px; height: 18px; flex: none; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(127, 127, 127, 0.5); }
.cc-swatches .cc-on .cc-swatch { outline: 2px solid var(--cc-accent); outline-offset: 2px; }
.cc-sep { width: 1px; height: 16px; margin: 0 4px; background: var(--cc-line); flex: none; }
.cc-seg { display: flex; flex: none; background: var(--cc-fill); border-radius: 7px; }
.cc-seg .cc-b { flex: 1; color: var(--cc-dim); }
.cc-seg .cc-b.cc-on { background: var(--cc-raised); color: var(--cc-fg); box-shadow: var(--cc-shadow); }
.cc-swatches { display: flex; flex-wrap: wrap; }
.cc-count { font-style: normal; font-variant-numeric: tabular-nums; }
.cc-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--cc-accent); flex: none; }
.cc-back .cc-icon { margin: 0 -2px; }
.cc-back:not([hidden]) + .cc-name { padding-left: 2px; }
.cc-name { flex: 0 1 auto; min-width: 0; max-width: 44vw; padding: 0 7px; font-weight: 600; }
.cc-name .cc-text { display: flex; min-width: 0; }
/* 先省中间；中间省完了还挤，尾巴也省。 */
.cc-name .cc-lead { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
.cc-name .cc-tail { flex: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
.cc-name .cc-icon { margin: 0 -4px 0 -4px; color: var(--cc-dim); }
.cc-problem { display: flex; align-items: center; min-width: 0; padding-left: 4px; color: var(--cc-warn); white-space: nowrap; }
/* 没有按钮跟着的那一句（只能看），右边别贴着框。 */
.cc-problem:has(> [hidden]) { padding-right: 6px; }
/* 挤的时候那句话省略，「再试一次」（四个字）总在框里。 */
.cc-problem:not(:has(> [hidden])) { min-width: calc(var(--cc-h) + 64px); }
.cc-problem .cc-text { max-width: 30vw; overflow: hidden; text-overflow: ellipsis; }
.cc-problem .cc-b { color: var(--cc-fg); padding: 0 6px; }
/* 手机窄，两样都摆不下时名字先缩（全名在点开的那一层里），不挤出事的那句和「再试一次」。 */
.cc-touch .cc-name:has(~ .cc-problem:not([hidden])) { flex-shrink: 1000; min-width: 60px; }
.cc-problem .cc-b.cc-what { flex: 0 1 auto; min-width: 0; padding: 0; color: inherit; }
/* 最窄的手机：四个字排不下，折成两行（一行放得下两个字）。 */
@media (max-width: 350px) {
  .cc-touch .cc-problem:not(:has(> [hidden])) { min-width: calc(var(--cc-h) + 44px); }
  .cc-touch .cc-problem .cc-b:not(.cc-what) { width: 44px; white-space: normal; font-size: 12px; line-height: 14px; }
}
/* 不到 350 宽还差 8 点，「再试一次」会顶到右上那几颗下面：从名字和那句话之间的空白里省。再缩名字，就一个字都看不见了。 */
@media (max-width: 349px) {
  .cc-touch .cc-name:has(~ .cc-problem:not([hidden])) { min-width: 56px; padding-right: 3px; }
  .cc-touch .cc-problem { padding-left: 0; }
  .cc-touch .cc-problem:not(:has(> [hidden])) { min-width: calc(var(--cc-h) + 40px); }
}
.ca-chrome .cc-chip.cc-whole { top: calc(14px + var(--cc-h) + env(safe-area-inset-top, 0px)); left: calc(8px + env(safe-area-inset-left, 0px)); height: auto; max-width: min(360px, calc(100% - var(--cc-right) - 16px)); padding: 8px 10px; color: var(--cc-warn); white-space: normal; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
.cc-recent { justify-content: flex-start; gap: 8px; padding: 0 10px; }
.cc-recent .cc-text { overflow: hidden; text-overflow: ellipsis; }
.cc-recent .cc-icon { color: var(--cc-dim); }
.cc-recent small { color: var(--cc-dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
/* 助手在别的几份里指着的：一份一行，话长就折行。 */
.cc-lead.cc-b { justify-content: flex-start; align-items: flex-start; gap: 8px; height: auto; min-height: var(--cc-h); padding: 6px 10px; line-height: 1.4; text-align: left; white-space: normal; }
.cc-lead .cc-text { min-width: 0; overflow-wrap: anywhere; white-space: normal; }
.cc-lead .cc-dot { flex: none; width: 6px; height: 6px; margin-top: .5em; }
.cc-lead + .cc-head { margin-top: 4px; border-top: 1px solid var(--cc-line); }
/* 开着的几份：一行右边一颗 ×。 */
.cc-opened { display: flex; align-items: center; gap: 2px; min-width: 0; }
.cc-opened .cc-recent { flex: 1 1 auto; min-width: 0; }
.cc-opened .cc-recent > .cc-icon { width: 15px; height: 15px; color: var(--cc-dim); }
.cc-opened .cc-recent > .cc-icon:last-child { margin-left: auto; color: var(--cc-accent); }
.cc-off { color: var(--cc-dim); }
.cc-off .cc-icon { width: 13px; height: 13px; }
.cc-name .cc-dot, .cc-opened .cc-dot { width: 6px; height: 6px; }
.cc-opened + .cc-head { margin-top: 4px; border-top: 1px solid var(--cc-line); }

.cc-layer { flex-direction: column; align-items: stretch; gap: 2px; padding: 4px; min-width: 176px; max-width: min(320px, calc(100% - 16px)); overflow: auto; overscroll-behavior: contain; z-index: 2; }
.cc-layer > * { flex: none; }
.cc-row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
.cc-layer .cc-row.cc-one > .cc-b { flex: 1; justify-content: flex-start; padding: 0 10px; }
.cc-row > .cc-seg, .cc-row > .cc-field, .cc-row > .cc-custom { flex: 1; }
.cc-layer[data-layer="add"] .cc-b.cc-t { flex-direction: column; gap: 0; min-width: 50px; font-size: 12px; }
.cc-switch { justify-content: space-between; gap: 12px; }
.cc-track { position: relative; width: 26px; height: 16px; border-radius: 8px; background: var(--cc-line); flex: none; }
.cc-track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); }
.cc-switch[aria-checked="true"] .cc-track { background: var(--cc-accent); }
.cc-switch[aria-checked="true"] .cc-track::after { left: 12px; }
.cc-field { display: flex; align-items: center; gap: 8px; height: var(--cc-h); padding: 0 8px; }
.cc-field input { flex: 1; min-width: 0; height: 24px; border: 1px solid var(--cc-line); border-radius: 7px; background: none; color: inherit; font: inherit; padding: 0 8px; }
.cc-touch .cc-field input { height: 32px; font-size: 16px; }
.cc-head { padding: 6px 10px 4px; min-width: 0; }
.cc-head b { display: block; font-weight: 600; overflow-wrap: anywhere; }
.cc-head small { display: block; font-size: 11px; color: var(--cc-dim); overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
.cc-touch .cc-head small { font-size: 12px; }
.cc-section { margin: 0; padding: 6px 10px 2px; font-size: 11px; font-weight: 500; color: var(--cc-dim); border-top: 1px solid var(--cc-line); }
.cc-layer > .cc-section:first-child { padding-top: 4px; border-top: 0; }
.cc-versions { display: flex; flex-direction: column; max-height: calc(var(--cc-h) * 4.5); overflow: auto; overscroll-behavior: contain; }
.cc-versions .cc-b { flex: none; justify-content: flex-start; gap: 8px; padding: 0 10px; }
.cc-versions small { color: var(--cc-dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
.cc-touch .cc-recent small, .cc-touch .cc-versions small { font-size: 12px; }
.cc-carry { flex-wrap: nowrap; gap: 4px; padding: 4px 0 4px 10px; border-top: 1px solid var(--cc-line); }
.cc-carry .cc-say { flex: 1; min-width: 0; font-size: 12px; line-height: 16px; color: var(--cc-dim); }
.cc-carry .cc-say:last-child { padding-right: 10px; }
.cc-forget { border-top: 1px solid var(--cc-line); }
.cc-carry .cc-b { flex: none; padding: 0 10px; color: var(--cc-accent); }

.cc-near { flex-direction: column; align-items: stretch; width: min(288px, calc(100% - 16px)); max-height: 60%; overflow: auto; z-index: 1; }
.cc-near.cc-tall { width: max-content; max-width: calc(100% - 16px); }
.cc-touch .cc-near { left: 0; right: 0; bottom: 0; width: auto; max-width: none; border-radius: 12px 12px 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); }

.cc-block { position: absolute; display: flex; flex-direction: column; min-height: 0; background: var(--cc-raised); pointer-events: auto; }
.cc-dock-right { top: 0; bottom: 0; right: var(--cc-side); width: 280px; border-left: 1px solid var(--cc-line); padding-top: env(safe-area-inset-top, 0px); padding-bottom: env(safe-area-inset-bottom, 0px); }
.cc-dock-bottom { left: 0; right: var(--cc-side); border-top: 1px solid var(--cc-line); box-shadow: 0 -3px 10px rgba(0, 0, 0, 0.05); }
.cc-dock-float { width: 280px; max-height: 60%; border-radius: 12px; box-shadow: var(--cc-shadow); overflow: hidden; }
.cc-dock-float .cc-block-head { cursor: move; touch-action: none; }
.cc-block-head { display: flex; flex: none; align-items: center; gap: 4px; padding: 4px 4px 0 16px; font-weight: 600; white-space: nowrap; }
.cc-tabs { display: flex; flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; margin-left: -8px; }
.cc-tabs .cc-b { color: var(--cc-dim); }
.cc-tabs .cc-b[aria-selected="true"] { color: var(--cc-fg); background: var(--cc-fill); }
.cc-tabs::before { left: 0; margin-right: -28px; background: linear-gradient(to right, var(--cc-raised) 25%, transparent); }
.cc-tabs::after { right: 0; margin-left: -28px; background: linear-gradient(to left, var(--cc-raised) 25%, transparent); }
.cc-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.cc-block-host { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.cc-block-body { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; }
.cc-side { position: absolute; top: 0; right: 0; bottom: 0; overflow: auto; background: var(--cc-ground); border-left: 1px solid var(--cc-line); pointer-events: auto; }
`;
