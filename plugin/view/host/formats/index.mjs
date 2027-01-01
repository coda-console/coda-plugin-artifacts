// 视图侧的格式说明：外壳按打开的路径取一份，格式各自的事都从它问，外壳和能力层不写死任何一种格式（docs/plan-markdown.md 第 6 节）。
//
// 一份说明（见 board.mjs、markdown.mjs、tune.mjs）只是一张表，不静态引入重的代码；算法、同步核心这些在 connect 里动态载入，打开一种格式不载入另一种的。
// - name、extensions：和模块的适配器（lib/formats/）一致；name 是 /open 的 format；
// - editor：{ page（入口页）, workers（Worker 清单，没有为 null）, global（编辑器挂在 window 上的名字） }，路径相对 view/；
//   那个对象是 { mount(容器, 作用域) → 卸下, history?, comments?, modes?, steps? }，见 shell.mjs 的 setHistory、setComments、setModes、setSteps；
// - capabilities：编辑器拿得到的能力（只给用得对的：文档、参数文件不给 db）；
// - viewOnly（可选）：真，这种文件页面和助手都不写（和模块的适配器有没有 instead 一致，测试核对）：文件出了毛病时说画面还是原来那份，不说先不写进文件；
// - face（可选）：真，白板上的大链接卡看得到这种文件的里面；和模块的适配器有没有 face 一致（测试核对）；
// - pixels（可选）：真，卡面是一张图（图片）：从「文件」那一层放上白板直接是大卡，别的格式放下是小卡；
// - connect(ctx)：接上只有这种格式要的能力，回答 { 能力名: { capability, take(event), close() } }，ctx 为 { id, path, session, target, signal, link, view, comments, write, unsent, reportAs }（见 capabilities/index.mjs 的 connectFile）；
// - proposal?()：有可调面板的格式给：面板里这种格式自己的现成算法、路径判断、归一和说法（见 capabilities/proposals.mjs 的 `format`）；
// - icon：首页列表里的图标，24×24 的一条线（svg path 的 d）；
// - words：{ file（叫法）, one（「这块白板」） }；
// - nameOf(path, title)：栏上的名字；titleOf(event)：快照、change 事件里的标题，和标题无关的事件回答 undefined；
// - typed：人会打的扩展名（小写，含登记的那几个），和适配器的 typed 一致；每种都要有，列不列在「全部文件」里都一样；
// - home（可选）：「全部文件」这一页（files-page.mjs）要的，没有它就不列在那一页，也不列进「最近改过的」：
//   - label（可选）：这一种在那一页上叫什么（切换、段名），不给就是 words.file；
//   - look：一段里怎么摆，'cards'（缩略图）或 'rows'（文字行）；
//   - thumb(data, { small }) → 节点（可选）：画模块给的缩略图（适配器的 home.thumb 或 home.face）；art() → SVG（可选）：没有缩略图的格式固定的小图。都没有就用 icon；
//   - untitled（可选）：这种文件没有标题，名字就是带扩展名的文件名；卡片第二行写它在哪个文件夹；
//   - create（可选）：能在这一页新建（适配器有 home.blank）；sample（可选）：空的时候「看一块示例」那个按钮的字；
//   - adopts（可选）：里面可能是这种内容的别的扩展名，粘贴这样的路径时问模块（适配器的 home.adopt）；
// - spotOfLine(line)（可选）：从外面点开、带着行号的（`文件#L41`），第几行在这种格式里是哪一处（链接里 `#` 之后那样写）；没有它的不管行号；
// - conflictNotice(event)：外部改动盖过没写回的改动时的提示；
// - inspect({ path, documents })：打开时记进 trace 的东西；rendered：诊断里「画出来没有」这一项 { id, label, empty, look(trace) → { ok, detail } }。
import { board } from './board.mjs';
import { html } from './html.mjs';
import { image } from './image.mjs';
import { markdown } from './markdown.mjs';
import { music } from './music.mjs';
import { threeD } from './three-d.mjs';
import { tune } from './tune.mjs';

export const FORMATS = [board, markdown, html, tune, image, threeD, music];

/**
 * 列出来的一行叫什么（「最近改过的」、白板的「文件」、开着的几份、助手指着的、「上次看过的」、旧格子里留着字的）：和「全部文件」同一个名字，
 * 没有标题的格式带扩展名。正开着的这一份（左上角、「正在打开 …」这类一句话里说到的）用 nameOf。`title` 是模块给的，可能还没有。
 */
export function listedName(format, path, title) {
  const file = path.split('/').pop();
  if (!format) return title ?? file;
  return format.home?.untitled ? file : format.nameOf(path, title);
}

/** 路径对应的格式说明，扩展名不分大小写；不认得的回答 undefined。 */
export const formatFor = (path) => FORMATS.find((one) => one.extensions.some((extension) => path.toLowerCase().endsWith(extension)));
