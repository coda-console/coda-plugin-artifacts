// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」那张卡片的样式。画在批注那一层的影子树里，用它的颜色；跟着卡片走，别的编辑器不带。
 * 手指点的那一种，引着的话和两颗键排在一条 44 高的中线上，整张高矮照旧。上面另有一条「听到哪」「几分几秒」（`.ask-places>button`）时两颗键跟引着的话走：
 * 说一处的靠底对齐，那一条折成几行都齐；说几处的下面还有清单，只能按它 44 高、下空 8 算（47）。
 */
export const ASK_CSS = `
.ask{display:flex;flex-direction:column;box-sizing:border-box;width:428px;max-width:100%;max-height:var(--ca-near-room,340px);padding:8px 12px 12px;color:var(--cds-text-primary);font:13px/20px var(--cds-font-sans);-webkit-user-select:none;user-select:none}
.ask *{box-sizing:border-box}
.ask[data-size=small]{width:320px}
.ask button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ask button>*{pointer-events:none}
.ask button:focus-visible{outline:2px solid var(--cds-fill-accent);outline-offset:1px}
.ask-head{display:flex;align-items:center;gap:2px;flex:none;min-width:0;min-height:28px;margin-right:-6px}
.ask-head>span{flex:none;margin-right:6px;color:var(--cds-text-muted)}
.ask-head>b{min-width:0;overflow:hidden;font-weight:600;text-overflow:ellipsis;white-space:nowrap}
.ask-head>i{flex:1}
.ask-head:has(.ask-places){align-items:flex-start}
.ask-over-line{flex:none;padding-top:4px}
.ask-places{flex:1;min-width:0;margin-right:6px;padding-top:4px}
.ask .ask-link{flex:none;height:28px;padding:0 6px;border:0;border-radius:7px;background:none;color:var(--cds-text-accent)}
.ask-shut{display:flex;flex:none;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:7px;background:none}
.ask-shut svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-linecap:round;stroke-width:1.6}
.ask-big{display:flex;flex:none;gap:6px;padding:2px 0 8px}
.ask .ask-big button{flex:1 1 auto;height:30px;padding:0 10px;border:0;border-radius:8px;background:var(--cds-tint-accent);color:var(--cds-text-accent);font-weight:600;white-space:nowrap}
.ask-list{flex:0 1 auto;min-height:0;margin:0 -4px;padding:0 4px 8px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none}
.ask-list[data-more]{-webkit-mask-image:linear-gradient(#000 calc(100% - 30px),transparent);mask-image:linear-gradient(#000 calc(100% - 30px),transparent)}
.ask-row{display:flex;align-items:flex-start;min-height:28px}
.ask-row>span{flex:none;width:44px;padding-top:4px;color:var(--cds-text-muted);cursor:default}
.ask-row>div{display:flex;flex:1;flex-wrap:wrap;gap:0 6px;min-width:0}
.ask-word{height:28px;padding:0;border:0;background:none;white-space:nowrap}
.ask-word>span{display:block;height:24px;padding:0 9px;border-radius:7px;background:var(--cds-fill-control);line-height:24px}
.ask-word[data-pick]>span{background:none;box-shadow:inset 0 0 0 1px var(--cds-border-strong)}
.ask :is(.ask-word,.ask-big button)[aria-disabled=true]{opacity:.36;cursor:default}
.ask-row .ask-note,.ask-big+.ask-note,.ask-line+.ask-note{flex-basis:100%;margin:0 0 6px}
.ask .ask-more{flex:none;height:26px;padding:0 9px;border:0;border-radius:8px;background:var(--cds-tint-accent);color:var(--cds-text-accent);font-weight:600;white-space:nowrap}
.ask[data-size=small]:not([data-touch]) .ask-head{min-height:32px;padding-bottom:4px}
.ask[data-size=small]:not([data-touch]) .ask-more{margin-right:6px}
.ask-word[aria-pressed=true]>span{background:var(--cds-fill-accent);box-shadow:none;color:var(--cds-on-accent)}
.ask-line{display:flex;flex:none;gap:6px;min-height:34px;padding:0 0 6px;overflow:hidden}
.ask-write{flex:none}
.ask .ask-write [data-cds=CommentComposer]{padding:6px 10px;border:0;border-radius:9px;background:var(--cds-fill-field);box-shadow:inset 0 0 0 1px var(--cds-border-strong)}
.ask .ask-write [data-cds-part=footer]{padding-top:0}
.ask .ask-write textarea{max-height:60px}
.ask[data-dim] .ask-write textarea{-webkit-text-fill-color:transparent;caret-color:var(--cds-text-primary)}
.ask-dim{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.ask-dim>div{color:var(--cds-text-primary);overflow-wrap:break-word;white-space:pre-wrap}
.ask-dim s{color:color-mix(in srgb,var(--cds-text-primary) 36%,transparent);text-decoration:none}
.ask-note{flex:none;margin:6px 0 0;color:var(--cds-text-muted);font-size:12px;line-height:18px}
@media (hover:hover){.ask-link:hover,.ask-shut:hover{background:var(--cds-fill-ghost-hover)}.ask-word:not([aria-disabled]):hover>span{filter:brightness(.95)}.ask-big button:not([aria-disabled]):hover,.ask-more:hover{filter:brightness(.96)}}
.ask[data-touch]{width:100%;padding:4px 16px 8px;font-size:15px;line-height:21px}
.ask[data-touch] .ask-head{min-height:44px;margin-right:-12px}
.ask[data-touch] .ask-link{height:44px;padding:0 8px}
.ask[data-touch] .ask-shut{width:44px;height:44px}
.ask[data-touch] .ask-more{height:44px;padding:0 10px;border:5px solid transparent;border-radius:15px;background-clip:padding-box}
.ask[data-touch] .ask-places{padding-top:0}
.ask[data-touch] .cds-places-top{min-height:44px;align-items:center}
.ask[data-touch] .cds-place-add{height:44px;margin-block:0;padding-block:0}
.ask[data-touch] .ask-places:not(:has(>button)) .cds-places{margin-top:-1px}
.ask[data-touch] .ask-places:has(>button){padding-top:4px}
.ask[data-touch] .ask-places>button~.cds-places-head{margin-top:-9px}
.ask[data-touch] .ask-head:has(.ask-places>button):not(:has(.cds-places)){align-items:flex-end}
.ask[data-touch] .ask-head:has(.ask-places>button):has(.cds-places)>:not(.ask-places){margin-top:47px}
.ask[data-touch] .ask-big{gap:8px;padding:0 0 4px}
.ask[data-touch] .ask-big button{height:44px;padding:0 6px}
.ask[data-touch] .ask-row{min-height:44px}
.ask[data-touch] .ask-row>span{width:50px;padding-top:11px}
.ask[data-touch] .ask-word{min-width:44px;height:44px}
.ask[data-touch] .ask-word>span{height:34px;border-radius:9px;line-height:34px}
.ask[data-touch] .ask-line{min-height:46px;margin:0 -16px;padding:0 0 2px 16px;overflow-x:auto;scrollbar-width:none}
.ask[data-touch] .ask-note{font-size:13px}
.ask[data-touch] .ask-write [data-cds=CommentComposer]{padding:4px 6px 0 12px}
`;

/** 小条和助手指出来的几处。 */
export const STRIP_CSS = `
.ask-over{--ask-agent:#9333ea;position:absolute;inset:0;color:var(--cds-text-primary);font:13px/18px var(--cds-font-sans);-webkit-user-select:none;user-select:none}
:where([data-mode=dark]) .ask-over{--ask-agent:#c084fc}
.ask-over *{box-sizing:border-box}
.ask-over button{margin:0;border:0;font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ask-over button>*{pointer-events:none}
.ask-over button:focus-visible{outline:2px solid var(--cds-fill-accent);outline-offset:1px}
.ask-over[data-yields] .ask-strip{visibility:hidden}
.ask-strip{position:absolute;display:flex;flex-wrap:wrap;align-items:center;gap:2px;width:max-content;min-height:36px;padding:3px 5px 3px 4px;border-radius:11px;background:var(--cds-surface-popover);box-shadow:var(--cds-shadow-panel);pointer-events:auto}
.ask-say{flex:1 1 auto;min-width:0;padding:5px 7px;border-radius:8px;background:none;text-align:left}
.ask-say b{font-weight:600}
.ask-say i{display:inline-block;width:7px;height:7px;margin:0 7px 1px 1px;border-radius:50%;background:var(--ask-agent)}
.ask-acts{display:flex;flex:none;gap:2px;margin-left:auto}
.ask-acts button{min-height:28px;padding:0 8px;border-radius:8px;background:none;color:var(--cds-text-accent);font-weight:500;white-space:nowrap}
.ask-acts button[data-act=back]{color:var(--cds-text-muted);font-weight:400}
.ask-acts button:disabled{opacity:.5}
@media (hover:hover){.ask-strip button:hover{background:var(--cds-fill-ghost-hover)}}
.ask-strip[data-line]{flex-wrap:nowrap}
.ask-strip[data-line] .ask-say{display:flex;align-items:center;white-space:nowrap}
.ask-strip[data-line] .ask-say>:not(span){flex:none}
.ask-strip[data-line] .ask-say span{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.ask-see>i{position:absolute;border:2px dashed var(--ask-agent);border-radius:8px;box-shadow:0 0 0 1px rgb(255 255 255/.6)}
.ask-see button{position:absolute;max-width:240px;padding:4px 9px;border-radius:9px;background:#9333ea;color:#fff;font-size:12px;font-weight:500;line-height:17px;text-align:left;pointer-events:auto}
.ask-over[data-touch] .ask-strip{border-radius:13px;font-size:15px;line-height:20px}
.ask-over[data-touch] .ask-say{min-height:44px;padding:8px 10px}
.ask-over[data-touch] .ask-acts button{min-height:44px;padding:0 11px}
.ask-over[data-touch] .ask-see button{max-width:220px;min-height:44px;border:4px solid transparent;border-radius:13px;background-clip:padding-box;font-size:14px;line-height:19px}
`;
