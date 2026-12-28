// 点链接换过来的那一串，和这一次换过来要到的那一处。换文件会整页重挂，这份放在模块级，只在这一页的生命里。
//
// 换到一个文件时带的 `via`：
// - { kind: 'follow', from: { path, id, name }, fragment? }：点链接换过去。真打开了要去的那个，原来的那个才记进这一串；退回原来的、没换成都不记；
// - { kind: 'back', length }：退回去，这一串截到 `length` 长。退回去打不开也照截：那个文件多半不在了；
// - 没有：人自己换的（名字那一层、全部文件、会话换了文件）。换成了就清掉这一串。
export function createTrail() {
  let entries = [];
  return {
    list: () => entries,
    top: () => entries.at(-1),
    clear() {
      entries = [];
    },
    /** 退 `steps` 层：回答要换到的那一个和换过去时带的 `via`；没有可退的回答 null。 */
    back(steps = 1) {
      if (entries.length === 0) return null;
      const length = Math.max(0, entries.length - Math.max(1, Math.trunc(steps) || 1));
      const { path, id } = entries[length];
      return { path, ...(id ? { id } : {}), via: { kind: 'back', length } };
    },
    /** 页面挂好了、`opened` 是现在开着的文件；`wanted` 是这一次要换到的（打开页面时没有）。回答这一次要到的那一处（只这一次）。 */
    arrived(opened, via, wanted) {
      if (via?.kind === 'back') {
        entries = entries.slice(0, via.length);
      } else if (opened !== wanted) {
        return undefined; // 要去的没打开成（退回原来的），或没有要换的：照旧
      } else if (via?.kind === 'follow') {
        entries = [...entries, via.from];
        return via.fragment;
      } else {
        entries = [];
      }
      return undefined;
    },
  };
}
