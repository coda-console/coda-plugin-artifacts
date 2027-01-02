// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 界面外框的接口（只有类型）：四个地方、盖在内容上的一层、临时的一块、滑动隐藏。规矩见 docs/design.md。
 * 编辑器只交「有什么」，放哪、盖住谁、怎么藏都由外框定。交进来的是数据，变了就把那一项整个重交，`null` 是没有了。
 * 坐标一律是页面坐标（getBoundingClientRect 那一套）。最短用法见 examples.ts。
 *
 * 标记（给照着真产品走一遍的脚本）：`data-opens="<层或块>"` 点了开一层或一块；`data-goto` 点了去内容上的某处；`data-layer="<层>"` 一层的根。
 * 外框自己画的由外框打。编辑器画的（内容上的图钉、滑杆标记，`Mount` 里的条目）自己打前两种。
 */

export interface Rect { x: number; y: number; w: number; h: number }
export interface Watched<T> { get(): T; subscribe(watcher: (value: T) => void): () => void }
/**
 * 往外框给的格子里画东西，回答卸载。格子关掉就卸载。里面去往内容的条目带 data-goto 并调 `chrome.went()`；不许再开菜单。
 * 同一格开着的时候只画一次：停右、停下、弹成小窗之间换，只改格子的位置和大小，不重画，节点也不搬家（里面可能正拖着滑杆、打着字、滚到一半）。
 */
export type Mount = (host: HTMLElement) => () => void;

/** 图标：外框认得的名字；一次性的图标给 24×24 描边 SVG 的内部标记（代码里写死的，不许拼别人的文字）。 */
export type Icon =
  | 'note' | 'text' | 'shape' | 'rect' | 'round' | 'ellipse' | 'diamond' | 'arrow' | 'table' | 'frame' | 'pen' | 'image' | 'file'
  | 'undo' | 'redo' | 'fit' | 'zoom-in' | 'zoom-out' | 'heading' | 'bold' | 'italic' | 'list' | 'link' | 'copy' | 'trash' | 'more' | 'align' | 'tune'
  | 'aa' | 'group' | 'lock' | 'unlock' | { svg: string };

// ---- 条和层里的东西 ----

/** 点了当场办。`goto`：点了是去内容上用或看，同时收掉盖着内容的那一层。没图标的显示字，`text` 让图标和字都显示。 */
export interface Act {
  kind: 'act';
  id: string;
  label: string;
  icon?: Icon;
  text?: boolean;
  /** 页面窄（<640）时只剩图标。 */
  short?: boolean;
  on?: boolean;
  /** 拿在手上的工具（形状、画笔、图片、指一处）：亮着就是正拿着，摆着它的那一条收起、滑动时都不走。光标所在的字是标题、粗体才亮的不是，不标。 */
  tool?: boolean;
  /** 变灰。给一句话的，是为什么现在不能用：写在悬停提示里，也念给读屏。 */
  disabled?: boolean | string;
  /** 快捷键（⌘Z），写在 Mac 的悬停提示里。 */
  keys?: string;
  /** 只给「去内容上」的（选一个形状去画、跳到分区）。当场生效的（换颜色、撤销）不给，层留着。 */
  goto?: boolean;
  /** 贴身卡片开着时按它不算「点旁边」，卡片由它自己收（多选：正写着的那句话要接着加）。 */
  card?: boolean;
  /** 只是一段字，没事可做（看旧版本那一条中间的时间）：不画成按钮。 */
  still?: boolean;
  run(): void;
}
/** 几个里挑一个：预览｜编辑、字号、三支笔。 */
export interface Choice { kind: 'choice'; id: string; label: string; value: string | null; options: { value: string; label: string; icon?: Icon }[]; pick(value: string): void }
export interface Swatches { kind: 'swatches'; id: string; label: string; value: string | null; options: { value: string; label: string; css: string }[]; pick(value: string): void }
export interface Switch { kind: 'switch'; id: string; label: string; on: boolean; disabled?: boolean | string; toggle(): void }
export interface Field { kind: 'field'; id: string; label: string; value: string; placeholder?: string; commit(value: string): void }
export interface Custom { kind: 'custom'; id: string; mount: Mount }

/** 一层里能放的。没有「再开一层」的那种，两级到此为止。 */
export type Item = Act | Choice | Swatches | Switch | Field | Custom;
export type Rows = Item[][];

/** 点开平铺一层。`press`：开层的同时办一件事（拿起当前的笔）；iPhone 的 ＋ 里点它只办这件事，`unroll` 的则把各行直接铺在 ＋ 里。 */
export interface Opener {
  kind: 'open';
  id: string;
  label: string;
  icon: Icon | { swatch: string };
  /** 同 {@link Act.text}：图标和字都显示。 */
  text?: boolean;
  on?: boolean;
  /** 同 {@link Act.tool}。 */
  tool?: boolean;
  /** 打开时现问。开着的时候，里面办完一件事、或这一条重交了，再问一次照新的画（同一个 id 的 `Custom` 不重画）。 */
  rows(): Rows;
  /** 摆在面上：开层的同时办。iPhone 的 ＋ 里、被收进别的层时：只办这件，不开层。 */
  press?(): void;
  /** 层开着时再点一次：收层，同时办它（放下拿着的工具）。没有就只收层。 */
  dismiss?(): void;
  /** 有它的，点一下只办它、不开层（拿着形状、图片时再点就是放下）。 */
  toggleOff?(): void;
  /** ＋ 里、被收进别的层时不办 `press`，把各行直接铺开。没有 `press`、不 `unroll` 也不 `again` 的，在那两处就用不了。 */
  unroll?: boolean;
  /** ＋ 里、被收进别的层时，点它换成它自己的那一层：盖着内容的还是一层，摆在原来那颗按钮上（从 ＋ 里点的和 ＋ 右边对齐）。 */
  again?: boolean;
  /** 只对贴着选中那一条上的有用：点开的一层往离开选中那样东西的一边开，好看得见它变成什么样。 */
  away?: boolean;
}

/**
 * 摆在面上的一颗。`wide`：只在宽（≥640）处摆。`fold`：不摆面上时收进哪颗的层里（放不下，或 `wide` 而页面不宽），`rank` 小的先收；
 * 不给的放不下时横着滑。收进去的 Opener 照它在 ＋ 里的办法：`unroll` 铺开，否则办 `press`。
 */
export type BarItem = (Act | Opener | Choice) & {
  wide?: boolean;
  fold?: {
    /** 同一条上某个 Opener 的 id。 */
    into: string;
    rank: number;
  };
};
/** 组之间画一道分隔。 */
export type Groups = BarItem[][];

// ---- 各处要交的 ----

/**
 * 底边。`phone`：iPhone 没有这一条，右下放什么：`'add'` 是 ＋（点开是把各组铺成一层），`'more'` 是 ⋯（一样铺开；里面不是往内容上加东西时用），
 * 或单独一颗（文档的「编辑」）。
 */
export interface Bottom {
  groups: Groups;
  phone: 'add' | 'more' | Act;
  /** 「请助手做」：放哪由外框定。Mac 在底边最左，后面一道分隔；iPhone 在左下，和右下那颗一样高、一起藏一起出来，不进 ＋。 */
  ask?: BottomAsk;
}
/** `why`：现在为什么不能用：灰着，点了说这一句。 */
export interface BottomAsk { on: boolean; toggle(): void; why?: string | null }
/**
 * iPhone 上正在做一件事时底下换成的一条（拿着笔；打字时贴着键盘的一排）。不随滑动藏。
 * `both`：Mac 上底边也换成它，不随收起藏。`back`：iPhone 上这条的上方一直留着撤销、重做（开着一层、停着一块时让开）。
 *
 * 怎么收尾，字由外框写，放在这条的末尾，给了哪颗就有哪颗：`done` 是蓝的「完成」，永远最右；`cancel` 是朴素字的「取消」，在它左边。
 *
 * `beside`：iPhone 上和 `back` 同一排、靠右的一条，放做到一半时接着要按的（这时撤销、重做只留图标）；现在还没有的给一组空的（`[[]]`），撤销、重做就一直待在同一处；给 `'ends'` 是把收尾的那两颗挪到这里。
 * 里面都是当场办的，没有再开一层的。Mac 上没有这一排：要放的由编辑器贴着那样东西给（{@link Selection}），收尾的照旧在底边那条最右。
 */
export interface PhoneMode { groups: Groups; done?(): void; cancel?(): void; both?: true; back?: readonly [Act, Act]; beside?: readonly (readonly Act[])[] | 'ends' }
/** 点开是一层的钮要交的两样。 */
export type Opens = Pick<Opener, 'icon' | 'rows'>;
export interface PickingAct { id: string; label: string; disabled: boolean; run(): void; /** 交了的点开是一层（开在这一条上面），不调 `run`。 */ opens?: Opens }
/**
 * 正在一处一处加减时，底下整个换成的一条（两种设备都是），不随收起、滑动藏；选中条这时先收着。
 * `said` 左边一句现在几处，放不下时换成 `short`，再放不下就收紧间距；`go` 是蓝的那颗，永远在最右，意思是「点好了，往下走」。
 */
export interface Picking { said: string; short: string; acts: readonly PickingAct[]; go: PickingAct }
/** 看旧版本：底边整个换成这一条，不随滑动藏。没给 `prev`、`next` 就是灰的。`restoring`：正在写，那一颗写「正在恢复…」、点不动。 */
export interface Review {
  /** 哪一版；`note` 是跟在后面的一小句（「读不出来」），地方窄了收短 `label`，它一直留着。 */
  label: string; note?: string; prev?(): void; next?(): void; leave(): void;
  /** Coda Artifacts: 「和现在比」「回到这一版」；不交的（这种格式还办不到）那一颗不画。 */
  compare?: { on: boolean; disabled?: boolean; toggle(): void }; restore?(): void; restoring?: boolean;
}
/** 贴着选中的那一条。`rect` 每次画时现问；画面动了调 `moved()`。`panel`：这样东西有面板，最前多一颗。`say`：最后的「说一句」。 */
export interface Selection {
  rect(): Rect | null; tools: Groups; panel?(): void; say?(): void;
  /**
   * 这是系统选的字（见 `chrome/words.ts`）。手指的设备上，系统会在这段字旁边放自己的那一条（拷贝、翻译…），页面关不掉它，也不知道它在哪：
   * 所以这一条整个放到屏幕底下，换下原来的东西；底下正是贴着键盘的那一排时，`说一句`、`再指一处` 放进它的最前面。鼠标的设备上不看它。
   */
  words?: boolean;
  /** `说一句` 右边的 `再指一处`：带着选中的这几处接着加减。 */
  again?(): void;
  /** 选中那样自己的批注标记（页面坐标，看得见的那一块）：贴身条不盖住它们。挪了要叫 `moved()`。 */
  marks?(): Rect[];
}
/**
 * 贴着某样东西的线程、留话框：Mac 贴着出，iPhone 从底下升起。算一层；被收掉时调 `closed()`。
 * `anchor()` 回答 null（批注脱开了，或说的是整份）：Mac 停在内容右上、右上那块的下面。东西在屏外时，编辑器先带人过去再调。
 */
export interface Near {
  anchor(): Rect | null; content: Mount; closed(): void;
  /**
   * 一直开着，直到人关掉：点画面、换选别的都不收；Esc、开了别的层、再交来一张照旧收。
   * 它的 `anchor()` 回答 null 时停在底边那条的上面；东西挪到屏外也不跟着藏，停在边上。
   */
  stays?: true;
  /** 现在别重新挑摆在哪一边，跟着那一处挪就行：卡片里刚去掉一行，接着还要点。 */
  holds?(): boolean;
  /** 自己定高度上限（只管 Mac，iPhone 上还是页面的六成）。宽跟着内容。最多能多高写在 `--ca-near-room` 上，内容照它限高、自己滚。 */
  tall?: number;
  /** 不要压住的框，页面坐标，每次摆时现问。只有 `stays` 的看它；iPhone 上从底下升起，躲不开，由编辑器把画面往上让。 */
  avoid?(): readonly Rect[];
}

/** `layers`：这份东西由哪几层叠成。右上不摆它的钮，由编辑器自己的钮调 `open`。 */
export type BlockId = 'tune' | 'comments' | 'layers';
/** 临时的一块里的内容。`tabs` 两个起是一排名字，没有或一个就当标题。`avoid`：弹成小窗时别盖住的地方。 */
export interface Block {
  tabs?: { id: string; label: string; done?: boolean; fresh?: boolean }[]; current?: string; pick?(id: string): void; content: Mount; avoid?(): Rect | null;
  /** 说的是眼前这一版（看旧版本时换成那一版的内容）：进旧版本时开着就留着，看旧版本时也打得开。不给的，一开就先回到现在。 */
  old?: boolean;
}
/**
 * 右上两颗上的数。`tune: null` 不摆「调整」（这一页就是面板的格式）。
 * 两样的 `ready`：清单到手没有；`false` 时那一样的数还不是真的，不给就当到手了。两样各等各的：第一次到手的数是起点（那一次不算收着时新来的），
 * 之后有增加才算；到手过又交 `false`（断线重连）照上回的数算。换了文件重新定起点。
 */
export interface Assistant {
  tune: { count: number; fresh: boolean; ready?: boolean } | null;
  /**
   * `count`：开着几条。`replies`：助手一共回了几句，收着时照它说「助手回了一句」；不给就照条数。
   * `latest`：打开助手最后回的那一条（和点它的标记一样），只回了一句时点「看看」用它。开出来了回 `true`；
   * 整份的批注没有气泡可开、找不到那一条回 `false`。不给或回 `false` 就开全部批注。
   */
  comments: { count: number; ready?: boolean; replies?: number; latest?(): boolean };
}

/** 名字那一层里的版本。数据出自宿主的 history，由编辑器连「看那一版」一起交。 */
export interface Versions { rows: { id: string; time: string; who: string; what?: string }[]; current: string | null; view(id: string | null): void }
/** 宿主给的：文件、有没有出事、最近改过的。`open`、`browse` 由宿主去换文件。 */
/** 工作目录里的一份文件。`icon`：它那种格式的图标（24×24 一条描边的 path，和首页同一套）；`big`：放上白板直接是大卡。 */
export interface FileRow { id?: string; name: string; path: string; icon?: string; big?: boolean }

export interface FileFacts {
  name: string; path: string;
  /** 名字旁的一句。`standing`：一直在的（网上的素材没载入、只能看）；不给的是要人办的（没存上、没送到），不跟着滑动藏。 */
  problem?: { text: string; retry?(): void; standing?: boolean }; recent: FileRow[]; open(path: string, id?: string): void; browse(): void;
  /** 能放上白板的几份：开着的别的几份，加上最近改过的。没给就只有 `recent`。 */
  handy?: FileRow[];
  /** 按名字找工作目录里能放上白板的文件；宿主没给就搜不了。 */
  search?(query: string): Promise<FileRow[]>;
  /** 别的会话里留下的批注和版本，等人点一下接过来：版本下面的一行。没有 `go` 就只有字（刚才没接上的原因）；`busy`：正在接，点不动。 */
  carry?: { text: string; go?(): void; busy?: boolean };
  /** 网页自己记住了东西：名字那一层里给一行「清掉」。`busy`：正在清，点不动。 */
  kept?: { go(): void; busy?: boolean };
  /** 开着的几份（多于一份才给），照打开的先后，列在名字那一层的最上面：`icon` 是 24×24 的一条线，`here` 是眼前这份，`dot`：里面有要看的。点一份走 `open`。 */
  opened?: readonly { id: string; name: string; path: string; icon: string; here?: true; dot?: true }[];
  /** 助手在别的几份里指着、人还没看过的，后指的在前，列在名字那一层的最上面：`say` 是助手那句话，没写就是位置的叫法。点一份走 `open`。 */
  pointed?: readonly { id: string; name: string; path: string; say: string }[];
  /** 从名单里去掉一份。 */
  off?(id: string): void;
  /** 没在眼前的那几份里有要看的：名字旁亮一个点。 */
  news?: true;
  /** 点链接换过来的：名字前面放 ‹，回到原来那个。由客户端画返回的（iPhone）不给。 */
  back?: { name: string; go(): void };
}

// ---- 外框本身 ----

export interface ChromeOptions {
  /**
   * 整页。宽窄（≥640）只按它的宽度分，让位不改它，所以停右边不会让页面变「窄」。`Layout.wide`、`BarItem.wide` 说的都是它。
   */
  page: HTMLElement;
  /**
   * 内容元素（编辑器的挂载容器）：让位就是改它的右边和下边。编辑器画的一切都要在它里面，按它的大小排：
   * 编辑器自己样式里的断点（页边距等）跟它的宽度走（容器查询），不跟视口。
   */
  content: HTMLElement;
  /** 滑动隐藏怎么看出来（手指划过了都由外框看）：`canvas` 点到空处由编辑器叫 `motion.tapped()`；`scroll` 点空处也由外框看；`manual` 外框看不到手指，全靠 `motion`（跨框的网页）。 */
  surface: 'canvas' | 'scroll' | 'manual';
  file: Watched<FileFacts>;
  /** 临时的一块停下面时最多占页面高的几成，和平常的不一样才给（参数页的「调整」六成：打开就是来拖的）。 */
  share?: Partial<Record<BlockId, number>>;
  /** 是不是 iPhone 的摆法（手指、没有底边、会滑动隐藏）。 */
  touch: boolean;
  /**
   * 「调整」头上那颗改成弹到页面外面去（参数页的浮窗），窄的、iPhone 上也有。回答弹出去没有：弹出去了这一块就收起；
   * 没有，宽的时候照旧弹成页内的小窗，窄的时候底中说一句。
   */
  popOut?(): Promise<boolean>;
  /** 调整停右边以后，内容至少要留多宽；留不出就停下面。全部批注不受它管。 */
  tuneKeeps?: number;
  /**
   * 人是不是把左上、右上、底边整套收起了（只有 Mac 能收，iPhone 上不读不写），记在哪由宿主管：`get` 要当场答得出（画第一帧就照它），
   * 人收起、展开时叫 `set`；网页自己让开的不叫。不给就只记在内存里。
   */
  tucked?: {
    get(): boolean; set(next: boolean): void;
    /** iPhone 第一次按「收起」时问：这台设备还没说过「点空白处就回来」就回答真，并记下说过了。 */
    hint?(): boolean;
  };
}


/** `add`：是从 ＋ 那一层里点出来的（{@link Opener.again}）。 */
export type Layer = 'name' | 'add' | 'near' | 'menu' | { tool: string; add?: true };
/** 现在开着什么。同时最多一层、一块。 */
/** `away`：iPhone 上藏着。`tucked`：Mac 上整套收着；正在指的编辑器看到它变成收着就把指放下。 */
export interface ChromeState { layer: Layer | null; block: BlockId | null; popped: boolean; reviewing: boolean; away: boolean; tucked: boolean }
/**
 * `covered`：浮着的东西压住内容元素的四边各多少（「看全部」、正文留白用它）。内容元素大小变了以后不替编辑器挪画面：
 * 订这一项的要自己把正在弄的那样东西、光标挪进看得见的地方。
 * 内容元素改完大小才叫；靠 ResizeObserver 记尺寸的（白板的相机）晚一帧才知道，挪画面放到下一帧。
 */
export interface Layout { wide: boolean; dock: 'none' | 'right' | 'bottom' | 'float'; covered: { top: number; right: number; bottom: number; left: number } }

/**
 * 外框画的按钮不抢焦点（正在打的字、键盘都留着），根上带 `data-wb-chrome`。
 * Esc：有层或块开着时外框先收最上面的一样并吃掉这一下；没有才轮到编辑器。点旁边：收掉层，这一下照样落到内容上（选中、放光标），
 * 手机上收层的那一点点的是空处时，藏着的四角也跟着出来。
 */
export interface Chrome {
  bottom(bar: Bottom | null): void;
  phoneMode(bar: PhoneMode | null): void;
  /** 刚换上来的头 0.4 秒不接鼠标、手指的点按（键盘照算）：连点两下的第二下不会又退出来。 */
  picking(bar: Picking | null): void;
  review(bar: Review | null): void;
  /**
   * Coda Artifacts: 编辑器在底边条上面自己又摆着一条（时间条、选中条上面那行字）：它的上沿离窗口底边多少像素。
   * 底中一闪的那句和常驻那一句让到它上面；0 是没摆。
   */
  raise(top: number): void;
  selection(bar: Selection | null): void;
  /** 按着 ⇧ 加选时选中条变淡、点得穿过去（见 `chrome/shift.ts`）。 */
  selectionAside(on: boolean): void;
  /** 选中条、贴着出的框所指的东西在画面上动了。可以每帧调。 */
  moved(): void;
  /** 贴着出一张；别人放着的先收掉，并叫它的 `closed()`。回答只收自己这一张的函数，已经换成别人的就不动。 */
  near(float: Near): () => void;
  /** 右键、长按：在那一点平铺一层。里面办完一件事还开着的，再问一次 `rows()`。 */
  menu(at: { x: number; y: number }, rows: () => Rows): void;
  assistant(counts: Assistant): void;
  /** 底边上方一直留着的一句，可以带一颗按钮。iPhone 上跟着滑动藏。底中一闪的那句（`hint`）来了，摆在它上面。 */
  notice(note: { text: string; act?: Act } | null): void;
  block(id: BlockId, block: Block | null): void;
  /** 常驻在右边的一列（图片的图层和属性）；有它时临时的一块停下面。 */
  side(panel: { width: number; content: Mount } | null): void;
  versions(list: Versions | null): void;
  /** 右上那颗眼睛：`on` 是标记看得见。内容上没有可藏的标记又没藏着时交 null；看旧版本时外框自己不摆。 */
  marks(toggle: { on: boolean; toggle(): void } | null): void;
  /** 打开一块（角上的标记、批注里的面板卡片）；再开同一块不关。 */
  open(block: BlockId, tab?: string): void;
  /** 收最上面的一样（层，再是块）。回答收了没有。Esc、点旁边外框自己会办。 */
  close(): boolean;
  /** 自定义内容里刚带人去了内容上的某处：收掉当时开着的层；窄的时候连块也收。到了还要开线程的，先调这个再调 `near`。 */
  went(): void;
  /** iPhone：刚改了东西（左下出撤销，几秒后淡；交了 {@link Bottom.ask} 的排在它右边，只留图标，放不下两颗时只出一颗）。撤销、重做取底边里 id 为 `undo`、`redo` 的两颗。 */
  changed(): void;
  /** 底中一闪的一句（缩放以后的「45% · 看全部」）。空串：正闪着的收掉。 */
  hint(text: string, run?: () => void): void;
  /**
   * 人在怎么用内容。iPhone 上：`swiped` 手指划过了 8px，四角藏起来；`tapped` 点了一下空处，藏着的一起出来；`hold` 正拖着别处的滑杆。
   * Mac 上：`aside` 正在指的时候左上、右上让开，底边留着；放下回到之前的样子。叫在另一种设备上什么也不做。
   * 两种设备上：`grab` 手正在内容上拖着一样东西（拖一条边、一个角）。浮在内容上的几条都淡出、不接手，松手当场回来：iPhone 上四角和底下的，Mac 上只有贴着选中的。
   * 和 `hold` 不一样：藏着没藏着（`state.away`）、压住多少（`covered`）都不变，画面不会因为它挪一下。
   */
  motion: { swiped(): void; tapped(): void; hold(held: boolean): void; aside(on: boolean): void; grab(on: boolean): void };
  /** Mac 上收和放（和 ⌘\ 一样）：焦点在别的框里（网页）时，那一头按的键由编辑器转到这里。iPhone 上什么也不做。 */
  toggleTucked(): void;
  state: Watched<ChromeState>;
  layout: Watched<Layout>;
  destroy(): void;
}

export type MountChrome = (options: ChromeOptions) => Chrome;
