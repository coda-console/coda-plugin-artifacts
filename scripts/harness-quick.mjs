// 三个测试台加 --quick 时只跑这里写的步骤（项目检查跑的就是这六张清单）。
// 只留主路：坏了用户马上碰到的。编号要和测试台里的一字不差（不按前缀认）；清单里的每一步都要通过，
// 改了名、删了、挪到过滤时够不到的地方，测试台都记成没跑到、退出 1。
// 有的步骤接着前一步留下的画面做，要的前一步也得在清单里；先后以测试台里的为准，和这里写的次序无关。
export const QUICK_STEPS = {
  board: {
    mac: [
      'entry-empty', // 打开并画出内容
      'interaction', // 人拖动一样东西，写进模块
      'edit-create', // 新建便签、写字
      'edit-text', // 改已有的文字
      'file-written', // 上面三处都写进了文件（要前三步）
      'tool-write', // 助手用工具改一处，页面上出现
      'chrome-bar', // 撤销、重做
      'comment-create', // 写一句批注
      'comment-send', // 交给助手（要 comment-create）
      'tool-reply', // 助手的回复出现在页面上（要 comment-create）
      'reconnect-replay', // 断线再连上，断线时的改动补回来
      'look-old', // 看旧版本、回到这一版
      'words-say', // 选几个字说一句，发给助手
      'words-typing', // 前面打字，引着的字跟着走
      'proposal-adopt', // 调整面板拨一下、采纳、写进去，撤销重做
      'focus-put-away', // 助手问得到选着的；指的圈得出来，收得掉
    ],
    ios: [
      'entry-empty', // 打开并画出内容
      'interaction', // 人拖动一样东西，写进模块
      'edit-create', // 新建便签、写字
      'edit-text', // 改已有的文字
      'file-written', // 上面三处都写进了文件（要前三步）
      'tool-write', // 助手用工具改一处，页面上出现
      'chrome-bar', // 撤销、重做
      'comment-create', // 写一句批注
      'comment-send', // 交给助手（要 comment-create）
      'tool-reply', // 助手的回复出现在页面上（要 comment-create）
      'chrome-swipe', // 手指一划四角让开，点空处出来
      'words-say', // 选几个字说一句，发给助手
      'proposal-adopt', // 调整面板拨一下、采纳、写进去，撤销重做
      'focus-put-away', // 助手问得到选着的；指的圈得出来，收得掉
    ],
  },
  markdown: {
    mac: [
      'home', // 首页列出文件，点了就开
      'edit', // 打字落进文件
      'typing', // 人打字时助手改别处，两边都不丢
      'undo', // 撤销、重做
      'remarks', // 选中字写批注，回复、处理
      'remark-agent', // 交给助手，改了、回了，能回到这条之前
      'remark-follow', // 批注跟着字走
      'offline', // 断线接着打字，连上后补齐
      'switch', // 最后几个字没存就换文件，内容不丢
      'click-again', // 从会话里再点一次同一份，打得开
      'carry', // 别的会话里留下的批注和版本，点一下接过来
      'versions', // 版本里回到这一版
      'panel', // 调整面板看效果、采纳、写进文件
      'focus-put-away', // 助手问得到选着的；指的亮得出来，收得掉
    ],
    ios: [
      'home', // 首页列出文件，点了就开
      'edit', // 打字落进文件
      'typing', // 人打字时助手改别处，两边都不丢
      'steps', // 手机那一排的撤销、重做
      'remarks', // 选中字写批注，回复、处理
      'remark-agent', // 交给助手，改了、回了，能回到这条之前
      'chrome-swipe', // 划一下四角让开、不自己回来，点空处出来
      'offline', // 断线接着打字，连上后补齐
      'carry', // 别的会话里留下的批注和版本，点一下接过来
      'versions', // 版本里回到这一版
      'panel', // 调整面板看效果、采纳、写进文件
      'focus-put-away', // 助手问得到选着的；指的亮得出来，收得掉
    ],
  },
  // 网页的步骤各开各的文件，不靠前一步。有的步骤在另一种尺寸上只是空走一遍就算过，清单照尺寸分开列。
  html: {
    mac: [
      'open', // 打开网页，真的跑起来
      'point', // 切到「指一处」，指中一样
      'talk', // 对它说一句，交给助手
      'focus-point', // 助手问得到选着的；指的圈得出来，收得掉
      'tuck', // 收着时收到助手的回复，点开看得见（整套收起、回来）
      'follow', // 助手改了内容，页面换成新的
      'anchors', // 文件连着改，批注还跟着
      'tune-adopt', // 「调整」拨一下、采纳、写进文件
      'files-old', // 看旧版本，回到现在
      'files-restore', // 从旧版本里恢复一样，写进文件
      'three', // 断线时说的那句不丢，连上再交
      'files-held', // 上次卡住的先不跑，点「仍要运行」才跑
      'files-phone', // 看手机版
    ],
    ios: [
      'open', // 打开网页，真的跑起来
      'point', // 切到「指一处」，指中一样
      'talk', // 对它说一句，交给助手
      'focus-point', // 助手问得到选着的；指的圈得出来，收得掉
      'follow', // 助手改了内容，页面换成新的
      'anchors', // 文件连着改，批注还跟着
      'tune-adopt', // 「调整」拨一下、采纳、写进文件
      'files-old', // 看旧版本，回到现在
      'files-restore', // 从旧版本里恢复一样，写进文件
      'three', // 断线时说的那句不丢，连上再交
      'files-held', // 上次卡住的先不跑，点「仍要运行」才跑
      'away', // 划一下四角藏起来，点空处出来
    ],
  },
};
