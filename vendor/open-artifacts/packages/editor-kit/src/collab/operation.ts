// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 一句新批注、新回复的编号，不和别的重。页面不是安全上下文，没有 `crypto.randomUUID`。 */
export const newCommentOperation = (): string => `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
