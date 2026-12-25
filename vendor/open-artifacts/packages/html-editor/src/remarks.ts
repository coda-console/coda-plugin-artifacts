// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 网页上的批注：线程、草稿、列表都是 editor-kit 的（和白板、文档同一套），这里管网页这一侧。 */
import { createComments, localDrafts, type CommentsController } from '@openartifactsai/editor-kit';
import type { Desk } from './desk.ts';
import type { Page } from './page.ts';

export function createRemarks({ page, scope, notify }: { page: Page; scope: string; notify: Desk['notify'] }): CommentsController<string> {
  return createComments<string>({
    notify,
    parse: (anchor) => anchor,
    serialize: (anchor) => anchor,
    label: (anchor) => page.tools.label(page.file().text, anchor),
    canComment: () => true,
    canSendToAgent: () => true,
    noun: '网页',
    wholeArtifact: () => '',
    draftStore: () => localDrafts(scope),
  });
}
