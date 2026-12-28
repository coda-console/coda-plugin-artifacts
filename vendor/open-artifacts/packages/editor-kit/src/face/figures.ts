// 已修改（Coda Artifacts）：新增文件。卡片里的文档，写成源码的图画出来。见到图才载入这一份。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档卡先照旧画出来，图那几段是源码；一整块板共用这一个，等人停手、卡片自己都画完了，再一张卡一张卡地画图，画好一张换上一张。
 * 画不出来的留着源码。只看：不接鼠标，点不了哪一格（整页打开才能）。放不下的整张缩小，不横着滑：白板自己放得大。
 *
 * 画之前记的账和整页打开的是同一本（paper/rounds.ts）：在哪边卡死过，另一边也先不画。
 */
import { DRAWERS, type Block } from '../paper/index.ts';
import { createRounds, type Job, type Ledger } from '../paper/rounds.ts';
import { keyOf, put, shown, take, type Shown } from '../paper/shelf.ts';
import { pageClock } from '../frame/start.ts';

export interface CardFigures {
  /** 把 `host`（放这份文档的那一层）里的这几段画成图。回答收掉时叫的。 */
  draw(host: HTMLElement, blocks: readonly Block[], dark: boolean): () => void;
  end(): void;
}

const HELD = '上次画到一半没画完，打开文档再画';
/** 画不出来的记着多少张：移开又回来不用再试。 */
const FAILED = 40;

interface Slot {
  block: Block;
  key: string;
  view: HTMLElement;
  shown: Shown | null;
}

/** `ledger`：记账的，和网页共用一个；`busy`：人正在拖、在缩放，或者还有卡片等着画。 */
export function createCardFigures(ledger: Ledger, busy: () => boolean): CardFigures {
  const rounds = createRounds({ ledger, busy, clock: pageClock });
  const failed = new Set<string>();
  const make = (name: string): HTMLElement => Object.assign(document.createElement('div'), { className: name });
  const fit = ({ shown, view }: Slot): void => {
    if (view.clientWidth > 0) shown?.figure.fit(view.clientWidth, 0);
  };
  const wear = (slot: Slot, one: Shown): void => {
    const pre = slot.block.element.querySelector('pre')!;
    slot.shown = one;
    slot.view.append(one.figure.element);
    pre.hidden = true;
    pre.after(slot.view);
    fit(slot);
  };
  window.addEventListener('openartifacts:leaving', rounds.leave);

  return {
    draw(host, blocks, dark) {
      const slots = blocks.map((block): Slot => ({ block, key: keyOf(block.fence!.lang, block.fence!.code, dark), view: make('md-figure-view'), shown: null }));
      let closed = false;
      let drop: (() => void) | undefined;
      const jobOf = (slot: Slot, n: number): Job => {
        const { lang, code } = slot.block.fence!;
        const drawer = DRAWERS[lang]!;
        return {
          code,
          far: () => n,
          load: () => drawer().then((one) => one.load()).then(() => {}, () => {}),
          async draw() {
            const made = await drawer().then((one) => one.draw(code, dark)).catch(() => null); // 脚本没取到：下回再试
            if (!made) return;
            if ('element' in made) {
              const one = shown(made, slot.key);
              return closed ? put(one) : wear(slot, one);
            }
            failed.add(slot.key);
            if (failed.size > FAILED) failed.delete(failed.values().next().value!);
          },
          held() {
            const said = make('md-figure-say');
            said.textContent = HELD;
            slot.block.element.prepend(said);
          },
        };
      };
      // 头一回叫是放进页面、排好版、还没露出来的时候，原来那一层也刚收掉：画好的当场换上，不闪一下源码。以后是卡片拉宽拉窄了。
      let first = true;
      const resized = new ResizeObserver(() => {
        if (!first) return slots.forEach(fit);
        first = false;
        for (const slot of slots) {
          const old = take(slot.key);
          if (old) wear(slot, old);
        }
        const rest = slots.filter((slot) => !slot.shown && !failed.has(slot.key));
        if (rest.length > 0) drop = rounds.add(rest.map(jobOf));
      });
      resized.observe(host);
      return () => {
        closed = true;
        resized.disconnect();
        drop?.();
        for (const slot of slots) if (slot.shown) put(slot.shown);
      };
    },
    end() {
      window.removeEventListener('openartifacts:leaving', rounds.leave);
      rounds.end();
    },
  };
}
