// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 网页里的链接指着工作目录里的另一份文件：打得开的在本页换过去，名字前出 `‹` 退回来（宿主的 `links`、外框的 `file.back` 管）；换过来时带着 `#…` 的，跑起来以后滚到那一处；开着时又被点到某一处也滚过去。 */
import { LINK_OPEN_FAILED_TITLE, LINK_PLACE_MISSING_MESSAGE, followHref, linkFolder } from '@openartifactsai/editor-kit';
import type { Desk } from './desk.ts';

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export function connectLinks({ page, old, caps: { links }, notify }: Pick<Desk, 'page' | 'old' | 'notify'> & { caps: Pick<Desk['caps'], 'links'> }): () => void {
  const here = (fragment: string): void => {
    const text = page.shown()?.text;
    const at = text === undefined ? null : page.tools.named(text, fragment) ?? page.tools.named(text, decoded(fragment));
    const missing = (): void => notify({ title: LINK_PLACE_MISSING_MESSAGE });
    if (!at) return missing();
    void page.reveal(at as Parameters<typeof page.reveal>[0]).then((ok) => ok || missing());
  };
  const offs = [
    page.on('link', (href) => followHref(href, { links, dir: linkFolder(links), here, say: notify })),
    page.on('failed', ({ message }) => notify({ title: LINK_OPEN_FAILED_TITLE, description: message })),
  ];
  // 开着时又被点到某一处：说的是现在这一份，正看着旧版本的先回来；画面还没换好、正重来的，等它好了再滚。后点的顶掉先点的。
  let wait = (): void => {};
  const again = links?.onArrival?.((place) => {
    wait();
    if (page.old()) old.now();
    const go = (): void => {
      if (!page.shown() || page.old()) return;
      wait();
      here(place);
    };
    wait = page.on('shown', go);
    go();
  });
  if (again) offs.push(again, () => wait());
  const wanted = links?.arrival();
  if (wanted !== undefined) {
    // 只管跑起来的第一下：以后再重来，停在人看着的地方。
    const go = (): void => {
      off();
      here(wanted);
    };
    const off = page.on('shown', go);
    offs.push(off);
    if (page.shown()) go();
  }
  return () => {
    for (const off of offs) off();
  };
}
