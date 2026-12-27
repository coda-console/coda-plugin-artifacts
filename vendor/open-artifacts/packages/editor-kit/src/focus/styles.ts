// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 助手指着的几处的样式，跟着那一层一起插进页面、一起拿走。紫色是助手的（文档里助手刚改过的行也是它），和选中的蓝分得开。 */
export const POINTED_CSS = `
.ca-pointed { --ca-point: #9333ea; position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.ca-point-edges { z-index: 2; padding: env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px); }
.ca-pointed.ca-loose { inset: auto; top: 0; left: 0; width: 0; height: 0; overflow: visible; }
@media (prefers-color-scheme: dark) { .ca-pointed { --ca-point: #c084fc; } }
.ca-pointed [hidden] { display: none !important; }
.ca-pointed > * { position: absolute; top: 0; left: 0; box-sizing: border-box; animation: ca-point-in 0.16s ease-out; }
.ca-point-ring { border: 2px solid var(--ca-point); border-radius: 10px; box-shadow: 0 0 0 4px color-mix(in srgb, var(--ca-point) 22%, transparent); }
.ca-point-say {
  width: max-content; max-width: 340px; padding: 4px 9px; border: 0; border-radius: 8px;
  margin: 0; background: #9333ea; color: #fff; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  font: 500 12px/1.45 -apple-system, BlinkMacSystemFont, 'PingFang SC', system-ui, sans-serif;
  text-align: left; white-space: normal; overflow-wrap: anywhere; user-select: none; -webkit-user-select: none; -webkit-font-smoothing: antialiased;
}
.ca-point-from { margin-right: 6px; opacity: 0.82; }
button.ca-point-say { pointer-events: auto; cursor: pointer; }
button.ca-point-say:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
.ca-point-edge { border-radius: 999px; padding: 4px 12px; }
@media (pointer: coarse) {
  .ca-point-say { max-width: 300px; font-size: 13px; padding: 5px 10px; }
  .ca-point-edge { padding: 7px 14px; }
  button.ca-point-say::after { content: ''; position: absolute; inset: -8px; }
}
@keyframes ca-point-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .ca-pointed > * { animation: none; } }
`;
