// 插件自己的几个协议的名字（清单 contributes.protocols 的 name）。工具登记（host.tools）按它们指名协议，
// 发给 agent 的文字里的工具名经 host.toolName(协议名, 操作) 取。放在单独的文件里，tools.mjs、comments.mjs、formats/board.mjs 都能引，不互相绕。
export const BOARD_KIND = 'coda-artifacts/board@1';
export const ARTIFACT_KIND = 'coda-artifacts/artifact@1';
export const TEXT_KIND = 'coda-artifacts/text@1';
