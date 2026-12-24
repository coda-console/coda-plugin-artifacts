// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 打开着的一份参数文件：把参数、正试着的效果、画面的状态、在看的旧版本合成清单要画的样子，把清单和外框上点的交给各自的能力。
 */
import type { HistoryCapability, LiveCapability, ParamsCapability, ParamValue, ProposalsCapability } from '@openartifactsai/runtime';
import type { Desk, DeskEvent, Wish } from './chrome/editor.ts';
import { createList, type Row, type Sheet } from './list.ts';
import type { OldParams, TuneVersions } from './old-version.ts';
import { tunePanels, type TunePanels } from './panels.ts';
import { statusOf } from './status.ts';

export interface PageCaps {
  params: ParamsCapability;
  live: LiveCapability | null;
  history: HistoryCapability | null;
  proposals: ProposalsCapability | null;
}

export interface OpenPage {
  desk: Omit<Desk, 'subscribe'>;
  /** 面板的模型。调整那一块接上之前，只有测试台用它。 */
  panels: TunePanels | null;
  close(): void;
}

const WAITING = '刚才采纳的还没弄清写进去没有，稍等再撤';
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function openPage(container: HTMLElement, caps: PageCaps, versions: TuneVersions, touch: boolean, tell: (event: DeskEvent) => void): OpenPage {
  const { params, live, history, proposals } = caps;
  const panels = proposals && tunePanels(proposals, params);
  /** 在看的那一版；`content` 为 `null` 是读不出来。 */
  let old: { content: OldParams | null } | null = null;
  let picked: string | null = null;
  /** 带到眼前过的那个改动：同一处只管一次，不和人抢着滚。 */
  let revealed = '';
  let editing = false;
  const say = (text: string): void => tell({ say: text });

  const set = (name: string, value: ParamValue): void => {
    try {
      params.set({ [name]: value });
    } catch (error) {
      say(`没有改成：${said(error)}`);
    }
  };
  const list = createList(container, {
    touch,
    live: async ({ do: what, port }) => {
      await (what === 'allow' ? live?.allow(port) : live?.deny(port))?.catch((error: unknown) => say(said(error)));
    },
    set,
    pick(name) {
      picked = picked === name ? null : name;
      draw();
      tell('facts');
    },
    say,
    editing(on) {
      editing = on;
      tell('facts');
    },
  });

  const nowOf = (name: string): ParamValue | undefined => (params.docs()[`keys/${name}`] as { value: ParamValue } | undefined)?.value;

  function rows(): Row[] {
    if (old) {
      const order = new Map(params.entries().map(([name], i) => [name, i]));
      return [...(old.content ?? [])].map(([name, value]) => ({ name, value })).sort((a, b) => (order.get(a.name) ?? Infinity) - (order.get(b.name) ?? Infinity) || 0);
    }
    const effect = panels?.effect();
    if (!effect) return params.entries().map(([name, value]) => ({ name, value }));
    const at = (name: string): ParamValue | null | undefined => {
      const doc = effect[`keys/${name}`];
      return doc === undefined ? undefined : doc === null ? null : (doc as { value: ParamValue }).value;
    };
    return params.entries().map(([name, value]) => {
      const to = at(name);
      return to === undefined ? { name, value } : { name, value, to };
    });
  }

  function draw(): void {
    const sheet: Sheet = {
      status: old || !live ? null : statusOf(live.state()),
      rows: rows(),
      old: old !== null,
      picked,
      empty: old ? (old.content ? '这一版里没有参数' : versions.viewer.store.getState().error ?? '这一版读不出来') : params.ready() ? '这份文件里还没有参数' : '',
    };
    list.draw(sheet);
    const first = sheet.rows.find((one) => one.to !== undefined)?.name ?? '';
    if (first && first !== revealed) list.reveal(first);
    revealed = first;
  }

  let frame = 0;
  const later = (): void => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  };

  const stops = [
    params.onChange(({ mine, said: words }) => {
      later();
      tell('facts');
      if (mine) tell('changed');
      if (words) say(words);
    }),
    live?.onChange(() => {
      later();
      tell('facts');
    }),
    panels?.onEffect(later),
  ];

  versions.open({
    now: nowOf,
    settle: () => params.settled(),
    set,
    show(content) {
      old = { content };
      picked = null;
      panels?.dismiss();
      draw();
      tell('facts');
    },
    hide() {
      old = null;
      picked = null;
      draw();
      tell('facts');
    },
    say,
  }, history);

  const step = (which: 'undo' | 'redo'): void => {
    if (params[which]() === 'waiting') say(WAITING);
  };
  function send(wish: Wish): void {
    if (wish.do === 'done') return list.finish(true);
    // 改到一半的先写进去：撤销撤的就是它。
    list.finish(true);
    if (wish.do !== 'reload') return step(wish.do);
    void live?.reload().then((pages) => {
      if (pages === 0) say('没有画面接着');
    }, (error: unknown) => say(said(error)));
  }

  // 键盘顶上来时，清单底下多留出它盖住的那一截。
  const page = container.querySelector<HTMLElement>('.tn-page')!;
  const view = window.visualViewport;
  const onKeyboard = (): void => {
    const covered = touch && view && view.scale < 1.02 ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0;
    page.style.setProperty('--tn-keys', `${covered > 80 ? Math.round(covered) : 0}px`);
    const at = list.editing();
    if (at) list.reveal(at);
  };
  view?.addEventListener('resize', onKeyboard);
  const onScroll = (): void => {
    if (picked) tell('moved');
  };
  page.addEventListener('scroll', onScroll, { passive: true });
  const drop = (): void => {
    picked = null;
    draw();
    tell('facts');
  };
  const onKey = (event: KeyboardEvent): void => {
    // 看旧版本时：先放开选中的，再回到现在的。
    if (event.key === 'Escape' && old && !event.defaultPrevented) {
      event.preventDefault();
      if (picked === null) versions.viewer.now();
      else drop();
      return;
    }
    if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey) || old) return;
    // 正在打字的那一格有它自己的撤销；面板里的控件不算打字。
    const at = event.composedPath()[0];
    if (at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && at.type === 'text')) return;
    const key = event.key.toLowerCase();
    const which = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && event.ctrlKey ? 'redo' : null;
    if (!which) return;
    event.preventDefault();
    step(which);
  };
  window.addEventListener('keydown', onKey);
  draw();

  return {
    panels,
    desk: {
      facts: () => (params.ready() ? { undo: params.canUndo() !== false, redo: params.canRedo() !== false, reload: (live?.state()?.pages ?? 0) > 0, editing } : null),
      send,
      picked: () => (old?.content && picked !== null ? { name: picked, same: nowOf(picked) === old.content.get(picked) } : null),
      rect() {
        const box = picked === null ? null : list.rectOf(picked);
        return box && { x: box.x, y: box.y, w: box.width, h: box.height };
      },
      restore() {
        if (picked !== null) void versions.viewer.restorePart(picked);
      },
      settle() {
        const at = list.editing() ?? revealed;
        if (at) list.reveal(at);
      },
    },
    close() {
      cancelAnimationFrame(frame);
      list.destroy();
      view?.removeEventListener('resize', onKeyboard);
      window.removeEventListener('keydown', onKey);
      for (const stop of stops) stop?.();
      versions.close();
      panels?.close();
    },
  };
}
