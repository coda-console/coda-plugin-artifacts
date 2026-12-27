// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 把调整那一块画进界面外框给的格子：`tune/dock.ts` 管开哪一块、什么时候开关，`TuneBlock` 画里头。
 */
import { useCallback, useEffect, useReducer, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Chrome } from '../chrome/index.ts';
import { tuneDock, type DockSource, type TuneDock } from '../tune/dock.ts';
import { TuneBlock } from './TuneBlock.tsx';

export interface TuneDockSource extends DockSource {
  /** 色板的值变成 CSS 颜色。 */
  paint?(value: string): string;
  /** 焦点在控件上时按的键（撤销键要退内容的）。 */
  onKeyDown?(event: ReactKeyboardEvent): void;
  /** 哪块面板的内容画在页面上了；`null`：还没有。 */
  drawn?(id: string | null): void;
}

function View({ dock, source, chrome, onDrawn }: { dock: TuneDock; source: TuneDockSource; chrome: Chrome; onDrawn(id: string | null): void }): ReactNode {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const stop = dock.watch(redraw);
    // 挂上之前变过的也画出来。
    redraw();
    return stop;
  }, [dock]);
  const body = dock.body();
  const panel = body.kind === 'panel' ? body.id : null;
  const hold = useCallback((on: boolean) => { if (panel !== null && dock.current() === panel) dock.hold(on); }, [dock, panel]);
  return (
    <TuneBlock
      body={body}
      paint={source.paint}
      onDrawn={onDrawn}
      onInput={(id, value) => { if (panel !== null && dock.current() === panel) dock.input(id, value); }}
      onPreset={dock.preset}
      onHold={hold}
      onPeek={dock.peek}
      onName={dock.name}
      onTapped={dock.tapped}
      onSeek={dock.seek}
      onAdopt={dock.adopt}
      onReset={dock.reset}
      onRedo={dock.redo}
      onThread={dock.thread}
      onWish={dock.wish}
      onWishText={dock.writeWish}
      onResend={dock.resend}
      onKeyDown={source.onKeyDown}
      onEscape={() => chrome.close()}
    />
  );
}

/** 面板画出来最多等这么多帧。 */
const FRAMES = 20;

/**
 * 接上；回答的 `open` 是打开某一块（角上的标记、选中条那一颗），焦点跟到面板上：按过的那颗标记在批注层里，
 * 焦点留在它上面的话 Esc 到不了外框。
 */
export function connectTuneDock(chrome: Chrome, source: TuneDockSource): TuneDock {
  let drawn: Element | null = null;
  const focus = (left: number): void => {
    const layer = drawn?.querySelector('[data-tune-layer]')?.shadowRoot;
    const panel = layer?.querySelector<HTMLElement>('[data-tune-panel]');
    // 画得慢的时候，人可能已经点进里面的滑杆、输入框：那就不抢，不然刚按的键、刚打的字没处去。
    if (panel) {
      if (!panel.contains(layer?.activeElement ?? null)) panel.focus({ preventScroll: true });
    } else if (left > 0 && chrome.state.get().block === 'tune') requestAnimationFrame(() => focus(left - 1));
  };
  const dock: TuneDock = tuneDock(chrome, source, (host) => {
    drawn = host;
    source.drawn?.(null);
    // 上一回的卸得晚：它说的不算。
    const tell = (id: string | null): void => {
      if (drawn === host) source.drawn?.(id);
    };
    const root = createRoot(host);
    root.render(<View dock={dock} source={source} chrome={chrome} onDrawn={tell} />);
    // 收掉这一下可能正在别处的画图途中：让它画完再卸。
    return () => queueMicrotask(() => root.unmount());
  });
  return {
    ...dock,
    open(id) {
      dock.open(id);
      requestAnimationFrame(() => focus(FRAMES));
    },
  };
}
