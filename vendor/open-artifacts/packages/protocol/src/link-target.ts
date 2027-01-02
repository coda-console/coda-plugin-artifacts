// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 链接写成什么样、去哪一类、相对路径按字面拼出来是哪个文件。白板内核（模块里也跑它）、白板编辑器、文档预览、批注气泡都用这一份。
 * 纯函数，不碰页面和文件系统，没有依赖（单测直接引这个文件）。
 *
 * 分两步：`parseLink` 只看写法，不用知道从哪个文件算起；`followLink` 再按出发的文件夹把相对路径拼出来。
 * 存进白板的是人写的原样，不是拼出来的。文件在不在、在不在工作目录里（解开链接后）由模块答。
 */

/** 按写法认出的链接。`file` 的 path 是写的那个相对路径（百分号编码解开了，`.`、`..` 还在），fragment 是 `#` 之后的原样。 */
export type LinkTarget =
  | { kind: 'web'; url: string }
  | { kind: 'coda'; url: string }
  | { kind: 'mail'; url: string; address: string }
  | { kind: 'anchor'; fragment: string }
  | { kind: 'file'; path: string; fragment?: string };

/** 拼好了路径、能去开的链接：`file` 的 path 相对工作目录，没有 `.`、`..`。 */
export type ResolvedLink = LinkTarget;

/** 写得再长就不认了。 */
export const MAX_LINK_CHARS = 2048;

/** 我们自己打得开的扩展名（和视图的格式说明一致，测试核对）。 */
export const OPENABLE_EXTENSIONS = ['.board.json', '.md', '.html', '.htm', '.tune', '.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.glb', '.dawproject', '.mp3', '.wav', '.m4a'] as const;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** 控制字符、看不见的格式字符、换行的分隔符。 */
const UNSEEN = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const SPACE = /\s/u;

const decoded = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
};

function webLink(url: string): LinkTarget | undefined {
  if (SPACE.test(url) || !/^https?:\/\/[^/?#]/i.test(url)) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.hostname !== '' && parsed.username === '' && parsed.password === '' ? { kind: 'web', url } : undefined;
  } catch {
    return undefined;
  }
}

function mailLink(url: string): LinkTarget | undefined {
  const address = decoded(url.slice('mailto:'.length).split('?')[0]!);
  if (address === undefined || !/^[^\s@]+@[^\s@]+$/u.test(address) || UNSEEN.test(address)) return undefined;
  return { kind: 'mail', url, address };
}

function fileLink(text: string): LinkTarget | undefined {
  if (text.startsWith('/') || text.includes('\\')) return undefined;
  const cut = text.search(/[?#]/);
  const written = cut < 0 ? text : text.slice(0, cut);
  if (written === '') return undefined;
  const segments: string[] = [];
  for (const part of written.split('/')) {
    if (part === '.' || part === '..' || part === '') {
      segments.push(part);
      continue;
    }
    // 编码出来的 `.`、`..`、分隔符不认：写法和走法对不上。
    const name = decoded(part);
    if (name === undefined || name === '.' || name === '..' || /[/\\]/.test(name) || UNSEEN.test(name)) return undefined;
    segments.push(name);
  }
  const hash = text.indexOf('#');
  const fragment = hash < 0 ? '' : text.slice(hash + 1);
  return { kind: 'file', path: segments.join('/'), ...(fragment === '' ? {} : { fragment }) };
}

/** 这个写法是哪一类链接；不认的（`javascript:`、`data:`、`file:`、`/` 开头、别的协议、带账号密码的网址……）回答 undefined。 */
export function parseLink(href: unknown): LinkTarget | undefined {
  if (typeof href !== 'string') return undefined;
  const text = href.trim();
  if (text === '' || text.length > MAX_LINK_CHARS || UNSEEN.test(text)) return undefined;
  if (text.startsWith('#')) return text.length > 1 ? { kind: 'anchor', fragment: text.slice(1) } : undefined;
  if (/^https?:/i.test(text)) return webLink(text);
  if (/^coda:/i.test(text)) return /^coda:\/\/[a-z][a-z0-9-]*\/[^\s]+$/i.test(text) ? { kind: 'coda', url: text } : undefined;
  if (/^mailto:/i.test(text)) return mailLink(text);
  return SCHEME.test(text) ? undefined : fileLink(text);
}

/** `path`（相对工作目录）所在的文件夹，工作目录自己是空串。 */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/**
 * 从文件夹 `dir`（相对工作目录）按字面走 `path`：走出工作目录、或走回工作目录自己，回答 undefined。
 * `dir` 是绝对路径的（上传目录里的文件），拼出来的还是绝对路径；出没出它那个目录由模块判。
 */
export function resolveLinkPath(dir: string, path: string): string | undefined {
  const parts = dir.split('/').filter((part) => part !== '' && part !== '.');
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.pop() === undefined) return undefined;
  }
  return parts.length === 0 ? undefined : `${dir.startsWith('/') ? '/' : ''}${parts.join('/')}`;
}

/** 能去开的链接：相对路径从文件夹 `dir` 算起（批注里给空串，就是工作目录）。不认的、走出工作目录的回答 undefined。 */
export function followLink(href: unknown, dir: string): ResolvedLink | undefined {
  const target = parseLink(href);
  if (target?.kind !== 'file') return target;
  const path = resolveLinkPath(dir, target.path);
  return path === undefined ? undefined : { ...target, path };
}

/** `coda://` 链接叫什么。 */
export function codaLinkLabel(url: string): string {
  const kind = /^coda:\/\/([^/]+)/i.exec(url)?.[1]?.toLowerCase();
  return kind === 'threads' || kind === 'sessions' ? 'Coda 会话' : kind === 'workflow-runs' ? 'Coda 流程' : 'Coda 链接';
}

/** 停上去、卡片里写的去处：文件写路径（连 `#…`），`coda://` 写是什么，邮箱写地址，网页写网址，本页的写 `#…`。 */
export function describeLink(target: LinkTarget): string {
  switch (target.kind) {
    case 'web': return target.url;
    case 'coda': return codaLinkLabel(target.url);
    case 'mail': return target.address;
    case 'anchor': return `#${decoded(target.fragment) ?? target.fragment}`;
    case 'file': return target.path + (target.fragment === undefined ? '' : `#${decoded(target.fragment) ?? target.fragment}`);
  }
}

/** 没起名字的链接卡叫什么：文件叫文件名，别的同 {@link describeLink}。 */
export const linkName = (target: LinkTarget): string =>
  target.kind === 'file' ? (target.path.split('/').filter((part) => part !== '' && part !== '.' && part !== '..').at(-1) ?? target.path) : describeLink(target);

/**
 * 链接框里人手打的字是不是一个文件：`./`、`../` 开头，或结尾是打得开的扩展名、且只有一段或第一段里没有点（`docs/plan.md`、`readme.md`）。
 * 是就回答存下来的写法（空格和会弄坏 Markdown 的字符编了码），不是（`example.com/a`，照网页补 `https://`）回答 undefined。
 */
export function typedFileLink(input: string): string | undefined {
  const text = input.trim();
  if (SCHEME.test(text) || text.startsWith('#')) return undefined;
  const written = text.split(/[?#]/)[0]!;
  const openable = OPENABLE_EXTENSIONS.some((extension) => written.length > extension.length && written.endsWith(extension));
  const first = written.split('/')[0]!;
  if (!/^\.\.?\//.test(text) && !(openable && (!written.includes('/') || !first.includes('.')))) return undefined;
  const stored = text.replace(/[\s()[\]`*]/gu, (char) => (char.charCodeAt(0) < 128 ? `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(char)));
  return parseLink(stored)?.kind === 'file' ? stored : undefined;
}

/** 标题在 `#…` 里的写法，和资源管理器一样：小写，去标点，空白换连字符，保留中英文和数字。 */
export function headingSlug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

/** 按先后给一篇里的标题编号：重名的加 `-1`、`-2`；标点组成、编不出的是空串。 */
export function headingIds(titles: readonly string[]): string[] {
  const taken = new Set<string>();
  /** 重名的数到几了：用过的只多不少，不用每次从 1 找起。 */
  const reached = new Map<string, number>();
  return titles.map((title) => {
    const base = headingSlug(title);
    if (base === '') return '';
    let id = base;
    if (taken.has(id)) {
      let n = reached.get(base) ?? 1;
      while (taken.has((id = `${base}-${n}`))) n += 1;
      reached.set(base, n + 1);
    }
    taken.add(id);
    return id;
  });
}

/** `#…` 指的是哪个标题（和 {@link headingIds} 的编号对）。 */
export const fragmentSlug = (fragment: string): string => headingSlug(decoded(fragment) ?? fragment);

/** `#L12`（`#12`、`#L12-20`）指的是第几行；读法和客户端一样。 */
export function fragmentLine(fragment: string): number | undefined {
  const found = /^L?([1-9][0-9]*)(?:[C:,][0-9]+)?(?:-L?[0-9]+(?:[C:,][0-9]+)?)?$/.exec(fragment);
  return found ? Number(found[1]) : undefined;
}
