// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 从 `dir`（工作目录里的一个文件夹）指到 `path`（相对工作目录）的链接写法。纯函数。 */
export function relativeHref(dir: string, path: string): string {
  const from = dir.split('/').filter((part) => part !== '');
  const to = path.split('/');
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same += 1;
  const text = [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/');
  const stored = text.replace(/[\s()[\]`*#?%]/gu, (char) => (char.charCodeAt(0) < 128 ? `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(char)));
  return stored.split('/')[0]!.includes(':') ? `./${stored}` : stored;
}
