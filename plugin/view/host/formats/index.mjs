// 视图侧的格式说明：外壳按打开的路径取一份，格式各自的事都从它问，外壳和能力层不写死任何一种格式（docs/plan-markdown.md 第 6 节）。
//
// 一份说明（见 board.mjs、markdown.mjs、tune.mjs）只是一张表，不静态引入重的代码；算法、同步核心这些在 connect 里动态载入，打开一种格式不载入另一种的。
// - name、extensions：和模块的适配器（lib/formats/）一致；name 是 /open 的 format；
// - editor：{ page（入口页）, workers（Worker 清单，没有为 null）, global（编辑器挂在 window 上的名字） }，路径相对 view/；
//   那个对象是 { mount(容器, 作用域) → 卸下, history?, comments?, modes?, steps? }，见 shell.mjs 的 setHistory、setComments、setModes、setSteps；
// - capabilities：编辑器拿得到的能力（只给用得对的：文档、参数文件不给 db）；
// - connect(ctx)：接上只有这种格式要的能力，回答 { 能力名: { capability, take(event), close(), stream? } }，ctx 为 { id, session, signal, comments, write, reportAs }（见 capabilities/index.mjs 的 connectFile）；
// - proposal?()：有可调面板的格式给：面板里这种格式自己的现成算法、路径判断、归一和说法（见 capabilities/proposals.mjs 的 `format`）；
// - icon：首页列表里的图标，24×24 的一条线（svg path 的 d）；
// - words：{ file（叫法）, one（「这块白板」） }；
// - nameOf(path, title)：栏上的名字；titleOf(event)：快照、change 事件里的标题，和标题无关的事件回答 undefined；
// - conflictNotice(event)：外部改动盖过没写回的改动时的提示；
// - inspect({ path, documents })：打开时记进 trace 的东西；rendered：诊断里「画出来没有」这一项 { id, label, empty, look(trace) → { ok, detail } }。
import { board } from './board.mjs';
import { markdown } from './markdown.mjs';
import { tune } from './tune.mjs';

export const FORMATS = [board, markdown, tune];

/** 路径对应的格式说明；扩展名不认得的回答 undefined。 */
export const formatFor = (path) => FORMATS.find((one) => one.extensions.some((extension) => path.endsWith(extension)));
