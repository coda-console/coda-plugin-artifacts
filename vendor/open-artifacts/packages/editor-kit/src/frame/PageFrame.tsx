// 已修改（Coda Artifacts）：新增文件。一份网页放在页面上的样子：能跑就在隔离框里跑，跑起来之前和跑不起来时是替身。从白板的 HtmlView.tsx 搬来。见 vendor/open-artifacts/CHANGES.md。
/**
 * 给它网页的文字、「哪一处」和几样外面定的事，它负责从替身到活的：起跑（`start.ts`、`starts.ts`）、框和它的口子（`run.ts`、`boot.ts`）、替身（`still.ts`）、
 * 下面那行小字、停掉以后的样子。
 *
 * - 框是客户端的隔离框：地址由宿主的 `frames` 能力给，内容是文件里的那一份。每跑一次换一个新的框，启动时要给它的写在 `name` 上。
 * - 和框一直说着话：不回话的先藏起来，一直不回就停掉；说得太多、自己跳走的也停掉。看不见页面时不数（浏览器会让框歇着）。
 * - 框里说人点了链接，外面自己也核对一遍人是不是真动过手（`run.ts`）。
 * - 选中、缩放、点按给不给它、键盘还给谁、状态存到哪，都是外面的事。样式在 `frame.css`，类名以 `pf-` 开头。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes } from 'react';
import { RotateCw } from 'lucide-react';
import { canRunAgain, type StopReason } from './guards.ts';
import { pageKey } from './key.ts';
import type { KeyboardHost } from './keyboard.ts';
import { giftFor, runFrame, type FrameRun, type HandHost, type PageState } from './run.ts';
import type { NotRunning } from './start.ts';
import { starter, useStarts } from './starts.ts';
import { drawStill, readPage, wireStill, type StaticPage } from './still.ts';

export interface PageFrameProps {
  /** 网页的全文；另给了 `pageKey` 的可以只有一截，静的样子按它画。 */
  text: string;
  /** 这一份内容的指纹，外面给的（手上的全文是截过的，自己算对不上）。不给就照 `text` 算。 */
  pageKey?: string;
  /** 先别跑，只要静的样子。 */
  wait?: boolean;
  /** 这一次起跑，人点过「仍要运行」吗（上次跑死过也跑）。每次起跑只问一次，问的人那头就算用掉。 */
  forced?(): boolean;
  /** 跑起来了（`up`）、没在跑是为什么；`undefined` 是还在等。变了就说一声。 */
  onHow?: (how: 'up' | NotRunning | undefined) => void;
  title: string;
  /** 画网页的那一块多大（不含外面的缩放），替身按它算。 */
  size: { width: number; height: number };
  /** 「哪一处」：模块据此找到文件里的那一份。每次起跑时现取，里面有什么由宿主的能力和模块认。 */
  at: () => object;
  /** 排在网页自己的样式前面的，替身用；框里的由模块加，两边要一样。 */
  style?: string;
  /** 变了就重画替身（深浅换了）。 */
  scheme?: unknown;
  state?: PageState;
  /** 不给就不管键盘：网页随时能打字，Escape 也归它。 */
  keyboard?: KeyboardHost;
  hand?: HandHost;
  /** 点了网上的链接。 */
  onOpen: (url: string) => void;
  /** 停掉的原因记在外面（离开再回来还是停着的）；`onStop` 之后外面交回 `stopped`，`onAgain` 之后去掉。 */
  stopped?: StopReason;
  onStop: (reason: StopReason) => void;
  onAgain: () => void;
  /** 加在两个按钮上的。 */
  button?: ButtonHTMLAttributes<HTMLButtonElement>;
}

/** 没在跑的时候说的话。 */
export const WHY: Record<NotRunning, string> = {
  held: '上次运行时卡住了，这次先没跑',
  offline: '插件没回应，先没跑',
  unsaved: '还没存上，先没跑',
  empty: '还没跑起来',
  update: '更新 Coda 后，就能在这里运行',
  no: '这里还跑不了脚本',
};
const STOPPED: Record<StopReason, string> = {
  navigated: '它跳去了别的地方。',
  flooded: '它发来的东西太多。',
  silent: '它一直没有回应。',
  keyboard: '它一直抢键盘。',
};
let ids = 0;

export function PageFrame(props: PageFrameProps) {
  const { text, title, size, style, scheme, stopped, wait = false } = props;
  const [id] = useState(() => `p${++ids}`);
  const page = useMemo(() => readPage(text), [text]);
  const own = props.pageKey;
  const key = useMemo(() => own ?? pageKey(text), [own, text]);
  const heard = useStarts((store) => store.starts.get(id));
  const latest = useRef(props);
  latest.current = props;
  // 第几次的框说话了（up），或者等了一阵还没有；有没有外部文件没加载到。
  const [seen, setSeen] = useState<{ n: number; up: boolean } | null>(null);
  const [missing, setMissing] = useState(0);
  const [empty, setEmpty] = useState(false);
  const off = stopped !== undefined;
  useEffect(() => {
    if (off || wait) return undefined;
    const mine = starter();
    mine.want(id, key, () => latest.current.at(), latest.current.forced?.());
    return () => mine.drop(id);
  }, [id, key, off, wait]);

  const said = heard?.key === key ? heard : undefined;
  const run = said?.how === 'go' ? said : undefined;
  const mine = run && seen?.n === run.n ? seen : undefined;
  const up = mine?.up === true;
  const how: NotRunning | undefined = said && said.how !== 'go' ? said.how : !up && (mine || run?.late) ? 'empty' : undefined;
  const now = off ? undefined : up ? 'up' : how;
  useEffect(() => latest.current.onHow?.(now), [now]);

  if (stopped !== undefined) return <Stopped reason={stopped} button={props.button} onAgain={props.onAgain} />;
  // 内容归外面取的（给了 `pageKey`）：对不上是文件刚变，外面会换新的来，不是「还没存上」。
  const why = how && (page.scripted || how === 'held') && !(own !== undefined && how === 'unsaved') ? WHY[how] : undefined;
  const outside = up ? (missing === run!.n ? '有素材没载入' : undefined) : how && page.outside > 0 ? `有 ${page.outside} 样素材没载入` : undefined;
  const words = [why, outside].filter(Boolean).join('，') || undefined;
  return (
    <>
      <div className="pf-body">
        {run ? (
          <Frame
            key={run.n}
            n={run.n}
            url={run.url}
            title={title}
            shown={up}
            props={latest}
            state={props.state}
            onSeen={(now) => setSeen({ n: run.n, up: now })}
            onMissing={() => setMissing(run.n)}
            onLoaded={() => starter().loaded(id)}
            onEmpty={() => starter().empty(id)}
          />
        ) : null}
        {up ? null : <Still page={page} size={size} style={style} scheme={scheme} onDrawn={setEmpty} onOpen={(url) => latest.current.onOpen(url)} />}
      </div>
      {words !== undefined ? (
        <div className="pf-note" role="note" {...(empty && !up ? { 'data-pf-only': '' } : {})}>
          <span>{words}</span>
          {how === 'held' ? (
            <button type="button" {...props.button} className="pf-again" onClick={() => starter().force(id)}>
              仍要运行
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** 替身（见 `still.ts`）。`onDrawn(empty)`：画完了，是不是一个字、一张图都没有。 */
function Still({ page, size: { width, height }, style, scheme, onDrawn, onOpen }: {
  page: StaticPage;
  size: { width: number; height: number };
  style: string | undefined;
  scheme: unknown;
  onDrawn: (empty: boolean) => void;
  onOpen: (url: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const open = useRef(onOpen);
  open.current = onOpen;
  useLayoutEffect(() => {
    if (host.current) onDrawn(drawStill(host.current, page, { width, height }, style).empty);
  }, [page, scheme, width, height, style, onDrawn]);
  useEffect(() => wireStill(host.current!, (url) => open.current(url)), []);
  return <div ref={host} className="pf-still" />;
}

/** 停掉以后。 */
function Stopped({ reason, button, onAgain }: { reason: StopReason; button: PageFrameProps['button']; onAgain: () => void }) {
  const again = canRunAgain(reason);
  return (
    <div className="pf-stopped" role="note">
      <div>
        <strong>网页卡片先停下了。</strong> {STOPPED[reason]}
        {again ? null : ' 重新打开这份文件，它会再运行。'}
      </div>
      {again ? (
        <button type="button" {...button} className="pf-again" onClick={onAgain}>
          <RotateCw size={14} aria-hidden="true" />
          重新运行
        </button>
      ) : null}
    </div>
  );
}

/** 一次运行的那个框。换一次就是新的一个，所以里面的事都从挂上到撤下，不管中途换地址。 */
function Frame({ n, url, title, shown, props, state, onSeen, onMissing, onLoaded, onEmpty }: {
  n: number;
  url: string;
  title: string;
  /** 跑起来了，看得见。 */
  shown: boolean;
  props: { readonly current: PageFrameProps };
  state: PageState | undefined;
  /** 跑起来了（true），或者等了一阵没动静（false）。 */
  onSeen: (up: boolean) => void;
  onMissing: () => void;
  /** 载入完了，也说话了。 */
  onLoaded: () => void;
  /** 载入完了，一句话也没有。 */
  onEmpty: () => void;
}) {
  const node = useRef<HTMLIFrameElement>(null);
  const [silent, setSilent] = useState(false);
  const [name] = useState(() => giftFor({ n, state: props.current.state, keyboard: props.current.keyboard !== undefined }));
  const run = useRef<FrameRun | null>(null);
  const on = useRef({ onSeen, onMissing, onLoaded, onEmpty });
  on.current = { onSeen, onMissing, onLoaded, onEmpty };

  // A layout effect, so the listeners are in place before the frame's bootstrap can post its port.
  useLayoutEffect(() => {
    const mine = runFrame(node.current!, {
      n,
      state: () => props.current.state,
      keyboard: props.current.keyboard,
      hand: () => props.current.hand,
      on: {
        up() {
          on.current.onLoaded();
          on.current.onSeen(true);
        },
        quiet: () => on.current.onSeen(false),
        empty: () => on.current.onEmpty(),
        missing: () => on.current.onMissing(),
        silent: setSilent,
        stop: (reason) => props.current.onStop(reason),
        open: (url) => props.current.onOpen(url),
      },
    });
    run.current = mine;
    return () => mine.close();
  }, [n, props]);

  useEffect(() => run.current?.tellState(), [state?.value]);

  return (
    <iframe
      ref={node}
      className="pf-frame"
      title={title}
      name={name}
      src={url}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      inert={silent || !shown}
      {...(shown ? {} : { 'data-pf-starting': '' })}
      {...(silent ? { 'data-pf-silent': '' } : {})}
    />
  );
}
