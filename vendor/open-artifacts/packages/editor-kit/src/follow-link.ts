// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 点了正文、白板或批注里的链接：按写法认（protocol 的 link-target），本页里的 `#…` 交给编辑器自己滚，别的交给宿主的 links 能力去开。
 * 打不开、要对人说一句的，都用同一条提示。
 */
import { followLink, folderOf, parseLink } from '@openartifactsai/protocol';
import type { LinksCapability } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';

export const LINK_OPEN_FAILED_TITLE = '打不开这个链接';
/** 链接带的那一处（标题、行、元素）没有了。 */
export const LINK_PLACE_MISSING_MESSAGE = '没找到那一处';

export interface LinkPlace {
  links: LinksCapability | null | undefined;
  /** 相对路径从哪个文件夹算起：文档、白板里是开着这个文件的文件夹，批注里是工作目录（空串）。 */
  dir: string;
  /** 滚到开着的文件里的一处（`#` 之后那段）。 */
  here(fragment: string): void;
}

/** 开着的文件所在的文件夹。 */
export const linkFolder = (links: LinksCapability | null | undefined): string => folderOf(links?.path ?? '');

const failed = (description: string): void => {
  toast.add({ title: LINK_OPEN_FAILED_TITLE, description });
};

/** 这个写法在这里点得开吗（网页、Coda 地址、邮箱、本页的一处、工作目录里的相对路径）。 */
export const followable = (href: string, dir: string): boolean => followLink(href, dir) !== undefined;

export function followHref(href: string, { links, dir, here }: LinkPlace): void {
  const parsed = parseLink(href);
  if (parsed?.kind === 'anchor') return here(parsed.fragment);
  const target = followLink(href, dir);
  if (!target) return failed(parsed?.kind === 'file' ? '不在工作目录里。' : '这里打不开这个地址。');
  if (!links) return failed('这里打不开链接。');
  links.open(target).then(
    (done) => {
      if (done?.here !== undefined) here(done.here);
      if (done?.notice !== undefined) toast.add({ title: done.notice });
    },
    (error: unknown) => failed(error instanceof Error ? error.message : String(error)),
  );
}
