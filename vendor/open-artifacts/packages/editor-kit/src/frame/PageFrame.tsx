// 已修改（Coda Artifacts）：新增文件。一份网页放在页面上的样子：能跑就在隔离框里跑，跑起来之前和跑不起来时是替身。从白板的 HtmlView.tsx 搬来。见 vendor/open-artifacts/CHANGES.md。
/**
 * 给它网页的文字、「哪一处」和几样外面定的事，它负责从替身到活的：起跑（`start.ts`）、框和它的口子（`talk.ts`、`boot.ts`）、替身（`still.ts`）、
 * 下面那行小字、停掉以后的样子。
 *
 * - 框是客户端的隔离框：地址由宿主的 `cards` 能力给，内容是文件里的那一份。每跑一次换一个新的框，启动时要给它的写在 `name` 上。
 * - 和框一直说着话：不回话的先藏起来，一直不回就停掉；说得太多、自己跳走的也停掉。看不见页面时不数（浏览器会让框歇着）。
 * - 框里说人点了链接，外面自己也核对一遍人是不是真动过手（`guards.ts` 的 `createOpenGate`）。
 * - 选中、缩放、点按给不给它、键盘还给谁、状态存到哪，都是外面的事。样式在 `frame.css`，类名以 `pf-` 开头。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes } from 'react';
import { RotateCw } from 'lucide-react';
import type { BootGift } from './boot.ts';
import { canRunAgain, createFloodGuard, createHeartbeat, createLeaving, createOpenGate, HEARTBEAT_MS, type StopReason } from './guards.ts';
import { pageKey } from './key.ts';
import { wireKeyboard, type KeyboardHost } from './keyboard.ts';
import { SPEAK_MS, starter, useStarts, type NotRunning } from './start.ts';
import { drawStill, readPage, wireStill, type StaticPage } from './still.ts';
import { isPortOffer, isSaveMessage, readPortMessage, type FrameMessage, type StateMessage } from './talk.ts';

/** 网页自己存的状态（`boardEmbed`），存到哪由外面定。 */
export interface PageState {
  /** 现在存着的，JSON 文字。 */
  value: string | undefined;
  /** 最长几个字。 */
  max: number;
  /** 网页要存；回答收没收。 */
  save(state: string): boolean;
  /** 这一份是不是它自己存出来的（不用再告诉它）。 */
  isOwn(state: string | undefined): boolean;
  /** 还攒着没写的马上写。 */
  flush(): void;
}

/** 和框里另带的那一段说话的一头（给出去的那一份带了 `hand` 才有人听，见 `boot.ts`）。 */
export interface HandHost {
  /** 框跑起来了：`say` 对它说。回答框没了时要做的。 */
  open(say: (message: unknown) => void): () => void;
  /** 它说来的。 */
  hear(message: unknown): void;
}

export interface PageFrameProps {
  /** 网页的全文。 */
  text: string;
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
const WHY: Record<NotRunning, string> = {
  held: '上次打开时卡住过，这次先没跑',
  offline: '后台没回应，先没跑',
  unsaved: '还没存上，先没跑',
  empty: '还没跑起来',
  update: '更新 Coda 后，就能在这里运行',
  no: '这里还跑不了脚本',
};
const STOPPED: Record<StopReason, string> = {
  navigated: '内容跳转到了其他页面。',
  flooded: '发出的数据过多。',
  silent: '内容已停止响应。',
  keyboard: '内容持续占用键盘。',
};
/** 框载入完了，口子最多再等这么久，毫秒。 */
const PORT_MS = 500;

let ids = 0;
/** 整个视图共用一个：几张卡片一起要开，也按一个算。 */
const opening = createOpenGate();

export function PageFrame(props: PageFrameProps) {
  const { text, title, size, style, scheme, stopped } = props;
  const [id] = useState(() => `p${++ids}`);
  const page = useMemo(() => readPage(text), [text]);
  const key = useMemo(() => pageKey(text), [text]);
  const heard = useStarts((store) => store.starts.get(id));
  const latest = useRef(props);
  latest.current = props;
  // 第几次的框说话了（up），或者等了一阵还没有；有没有外部文件没加载到。
  const [seen, setSeen] = useState<{ n: number; up: boolean } | null>(null);
  const [missing, setMissing] = useState(0);
  const [empty, setEmpty] = useState(false);
  const off = stopped !== undefined;
  useEffect(() => {
    if (off) return undefined;
    const mine = starter();
    mine.want(id, key, () => latest.current.at());
    return () => mine.drop(id);
  }, [id, key, off]);

  if (stopped !== undefined) return <Stopped reason={stopped} button={props.button} onAgain={props.onAgain} />;
  const said = heard?.key === key ? heard : undefined;
  const run = said?.how === 'go' ? said : undefined;
  const mine = run && seen?.n === run.n ? seen : undefined;
  const up = mine?.up === true;
  const how: NotRunning | undefined = said && said.how !== 'go' ? said.how : !up && (mine || run?.late) ? 'empty' : undefined;
  const why = how && (page.scripted || how === 'held') ? WHY[how] : undefined;
  const outside = up ? (missing === run!.n ? '有外部文件没加载' : undefined) : how && page.outside > 0 ? `有 ${page.outside} 个外部文件没加载` : undefined;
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
        <strong>嵌入内容已停止运行。</strong> {STOPPED[reason]}
        {again ? null : ' 重新打开即可再次运行。'}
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
  /** 框里的网页手里的状态。 */
  const given = useRef(state?.value);
  const [name] = useState(() => {
    const { state, keyboard } = props.current;
    const gift: BootGift = { n, state: state?.value ?? null, max: state?.max ?? 0, keys: keyboard !== undefined };
    return JSON.stringify(gift);
  });
  const port = useRef<MessagePort | null>(null);
  const on = useRef({ onSeen, onMissing, onLoaded, onEmpty });
  on.current = { onSeen, onMissing, onLoaded, onEmpty };

  /** 外面的状态和网页手里的不一样，就告诉它。 */
  const tellState = (): void => {
    const now = props.current.state;
    if (!now || port.current === null || now.value === given.current || now.isOwn(now.value)) return;
    given.current = now.value;
    const message: StateMessage = { boardEmbed: 'state', state: now.value ?? null };
    node.current?.contentWindow?.postMessage(message, '*');
  };

  // A layout effect, so the listeners are in place before the frame's bootstrap can post its port.
  useLayoutEffect(() => {
    const frame = node.current!;
    const flood = createFloodGuard();
    const heartbeat = createHeartbeat();
    let loads = 0;
    let ended = false;
    let speaks = false;
    let closeHand: (() => void) | undefined;
    // 口子没来：替身留着；晚来了照样算。口子来了、载入完了才换上，免得闪一下白。
    let waiting = setTimeout(() => on.current.onSeen(false), SPEAK_MS);
    const up = (): void => {
      clearTimeout(waiting);
      if (ended) return;
      on.current.onLoaded();
      on.current.onSeen(true);
    };
    const tell = (message: FrameMessage): void => {
      if (!ended) port.current?.postMessage(message);
    };
    const stop = (reason: StopReason): void => {
      if (ended) return;
      keyboard?.release();
      ended = true;
      props.current.onStop(reason);
    };
    const keyboard = props.current.keyboard && wireKeyboard(frame, props.current.keyboard, { enter: (yes) => tell({ enter: yes }), stop: () => stop('keyboard') });

    const leaving = createLeaving({ ask: (ping) => tell({ ping }), left: () => stop('navigated') });

    const onPortMessage = (event: MessageEvent): void => {
      if (ended) return;
      if (flood.hit()) return stop('flooded');
      const message = readPortMessage(event.data);
      if (message === undefined) return;
      if (message.kind === 'press') keyboard?.pressed(message.age);
      else if (message.kind === 'key') keyboard?.escaped();
      else if (message.kind === 'open') void (opening.pass() && props.current.onOpen(message.url));
      else if (message.kind === 'missing') on.current.onMissing();
      else if (message.kind === 'inside') props.current.hand?.hear(message.message);
      else if (message.n < 0) leaving.echo(message.n);
      else if (heartbeat.echo(message.n)) setSilent(false);
    };
    const onMessage = (event: MessageEvent): void => {
      if (ended || event.source !== frame.contentWindow) return;
      if (flood.hit()) return stop('flooded');
      if (isPortOffer(event.data, n)) {
        // Only the first offer is the bootstrap's (it runs before the page's code).
        const offered = event.ports[0];
        if (speaks || offered === undefined) return;
        speaks = true;
        port.current = offered;
        offered.onmessage = onPortMessage;
        tellState();
        closeHand = props.current.hand?.open((message) => tell({ inside: message }));
        clearTimeout(waiting);
        if (loads > 0) up();
        else waiting = setTimeout(up, SPEAK_MS);
        return;
      }
      if (isSaveMessage(event.data) && props.current.state?.save(event.data.state)) given.current = event.data.state;
    };
    const onLoad = (): void => {
      loads += 1;
      if (speaks) return loads > 1 ? leaving.loaded() : up();
      clearTimeout(waiting);
      waiting = setTimeout(() => on.current.onEmpty(), PORT_MS);
    };
    const beats = setInterval(() => {
      if (ended || port.current === null) return;
      if (document.visibilityState === 'hidden') return heartbeat.rest();
      const { verdict, ping } = heartbeat.beat();
      if (verdict === 'stop') return stop('silent');
      if (verdict === 'silent') {
        setSilent(true);
        keyboard?.release();
      }
      tell({ ping });
    }, HEARTBEAT_MS);
    const flush = (): void => props.current.state?.flush();

    frame.addEventListener('load', onLoad);
    window.addEventListener('message', onMessage);
    window.addEventListener('pagehide', flush);
    return () => {
      ended = true;
      clearTimeout(waiting);
      clearInterval(beats);
      leaving.close();
      keyboard?.close();
      closeHand?.();
      if (port.current !== null) {
        port.current.onmessage = null;
        port.current.close();
        port.current = null;
      }
      frame.removeEventListener('load', onLoad);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [n, props]);

  useEffect(tellState, [state?.value]);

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
