// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 画在网页上的几样长什么样：描边、空处的点、批注标记。画在框里（editor-kit 的 frame/inside.ts），认的名字见那边；页面自己的样式管不到那里，
 * 颜色写死：网页的底色我们不知道，深浅都要看得见，所以边外面垫一圈浅色。
 */
import { MAYBE_MARK } from '@openartifactsai/editor-kit';
import { TICK } from '@openartifactsai/editor-kit/frame/pins';

const ACCENT = '#2563eb';
/** 机器人头，16×16。 */
const BOT = 'M7 1h2v2h3a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3zM4.7 7a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0-2.2 0zM9.1 7a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0-2.2 0z';

export const SKIN = `
.ring{outline:2px solid ${ACCENT};outline-offset:3px;border-radius:4px;box-shadow:0 0 0 6px rgba(255,255,255,.35)}
.ring[data-tone~=multi]::after{content:"";position:absolute;right:${-10 - TICK.x}px;top:${TICK.y - 10}px;width:20px;height:20px;border-radius:50%;background:${ACCENT} url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='m5.500 10.400 3 3 6-6.600' fill='none' stroke='%23fff' stroke-width='2.200' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/20px;box-shadow:0 0 0 2px #fff}
.ring[data-tone~=fresh]{outline-width:3.5px}
.ring[data-tone~=near]{visibility:hidden}
.ring.empty[data-tone~=multi]::after{display:none}
.ring.few{outline:none;box-shadow:none}
.ring.few>i{outline:1.5px solid ${ACCENT};outline-offset:.5px;border-radius:3px}
.ring.hover{outline:1.5px solid ${ACCENT};opacity:.6;box-shadow:none}
.ring.empty{outline:1.5px dashed ${ACCENT};outline-offset:-4px;box-shadow:none}
.ring .spot::after{content:"";position:absolute;left:-6px;top:-6px;width:12px;height:12px;border-radius:50%;background:${ACCENT};box-shadow:0 0 0 2px #fff}
.ring[data-tone~=multi] .spot::after{left:-10px;top:-10px;width:20px;height:20px;border-radius:50%;background:${ACCENT} url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='m5.500 10.400 3 3 6-6.600' fill='none' stroke='%23fff' stroke-width='2.200' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/20px;box-shadow:0 0 0 2px #fff}
.ring.taken .spot::after{background:#fff;box-shadow:inset 0 0 0 2px ${ACCENT}}
.ring[data-tone=flash]{animation:flash 1.3s ease-out forwards}
.ring.few[data-tone=flash]{animation:none}
.ring.few[data-tone=flash]>i{animation:flash 1.3s ease-out forwards}
@keyframes flash{0%,60%{background:rgba(37,99,235,.18)}100%{background:rgba(37,99,235,0);outline-color:transparent}}
.mark>.dot{display:grid;place-items:center;width:24px;height:24px;box-sizing:border-box;border-radius:0 50% 50% 50%;background:#fff;color:#24241f;font:500 12px/1 -apple-system,"PingFang SC",sans-serif;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 2px 6px rgba(0,0,0,.22)}
.mark.few>.dot{border-radius:50% 50% 50% 0}
.mark[data-tone~=agent]>.dot::before{content:"";width:16px;height:16px;background:#c15f3c;clip-path:path(evenodd,"${BOT}")}
.mark[data-tone~=ask]>.dot::before{content:"?";width:20px;height:20px;border-radius:50%;clip-path:none;background:#9333ea;color:#fff;font:700 13px/20px -apple-system,"PingFang SC",sans-serif;text-align:center}
.mark[data-tone~=draft]>.dot{background:${ACCENT}}
.mark[data-tone~=resolved]>.dot{opacity:.6}
.mark[data-tone~=unsure]>.dot,.mark.taken>.dot{background:${MAYBE_MARK.background};color:transparent;box-shadow:${MAYBE_MARK.boxShadow}}
.mark[data-tone~=unsure]>.dot::before,.mark.taken>.dot::before{visibility:hidden}
.mark[data-tone~=spare]>.dot{width:12px;height:12px;margin:6px;border-radius:50%;box-shadow:0 0 0 1px rgba(0,0,0,.14),0 1px 4px rgba(0,0,0,.28)}
.mark[data-tone~=spare]>.dot::before{content:"";width:6px;height:6px;border-radius:50%;clip-path:none;background:#24241f}
.mark[data-tone~=spare][data-tone~=agent]>.dot::before{background:#c15f3c}
.mark[data-tone~=aside]{pointer-events:none}
.mark[data-tone~=open]>.dot{outline:2px solid ${ACCENT};outline-offset:1px}
@media(pointer:coarse){.mark>.dot{width:26px;height:26px}}
@media(prefers-reduced-motion:reduce){.ring[data-tone=flash],.ring.few[data-tone=flash]>i{animation-timing-function:steps(1)}}
`;
