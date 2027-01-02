// 由 scripts/build-board-core.mjs 从 vendor/open-artifacts/ 打包，不要手改。源码起点是 Open Artifacts 0.26.3（提交 d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954），
// 之后由 Coda Artifacts 直接修改，改动见同目录的 CHANGES.md。Open Artifacts 以 Apache-2.0 许可发布（Copyright 2026 Jim Liu 宝玉），见同目录的 LICENSE、NOTICE。
const MAX_LINK_CHARS = 2048;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const UNSEEN = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const SPACE = /\s/u;
const decoded = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return void 0;
  }
};
function webLink(url) {
  if (SPACE.test(url) || !/^https?:\/\/[^/?#]/i.test(url)) return void 0;
  try {
    const parsed = new URL(url);
    return parsed.hostname !== "" && parsed.username === "" && parsed.password === "" ? { kind: "web", url } : void 0;
  } catch {
    return void 0;
  }
}
function mailLink(url) {
  const address = decoded(url.slice("mailto:".length).split("?")[0]);
  if (address === void 0 || !/^[^\s@]+@[^\s@]+$/u.test(address) || UNSEEN.test(address)) return void 0;
  return { kind: "mail", url, address };
}
function fileLink(text) {
  if (text.startsWith("/") || text.includes("\\")) return void 0;
  const cut = text.search(/[?#]/);
  const written = cut < 0 ? text : text.slice(0, cut);
  if (written === "") return void 0;
  const segments = [];
  for (const part of written.split("/")) {
    if (part === "." || part === ".." || part === "") {
      segments.push(part);
      continue;
    }
    const name = decoded(part);
    if (name === void 0 || name === "." || name === ".." || /[/\\]/.test(name) || UNSEEN.test(name)) return void 0;
    segments.push(name);
  }
  const hash = text.indexOf("#");
  const fragment = hash < 0 ? "" : text.slice(hash + 1);
  return { kind: "file", path: segments.join("/"), ...fragment === "" ? {} : { fragment } };
}
function parseLink(href) {
  if (typeof href !== "string") return void 0;
  const text = href.trim();
  if (text === "" || text.length > MAX_LINK_CHARS || UNSEEN.test(text)) return void 0;
  if (text.startsWith("#")) return text.length > 1 ? { kind: "anchor", fragment: text.slice(1) } : void 0;
  if (/^https?:/i.test(text)) return webLink(text);
  if (/^coda:/i.test(text)) return /^coda:\/\/[a-z][a-z0-9-]*\/[^\s]+$/i.test(text) ? { kind: "coda", url: text } : void 0;
  if (/^mailto:/i.test(text)) return mailLink(text);
  return SCHEME.test(text) ? void 0 : fileLink(text);
}
function resolveLinkPath(dir, path) {
  const parts = dir.split("/").filter((part) => part !== "" && part !== ".");
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === void 0) return void 0;
  }
  return parts.length === 0 ? void 0 : `${dir.startsWith("/") ? "/" : ""}${parts.join("/")}`;
}
function followLink(href, dir) {
  const target = parseLink(href);
  if (target?.kind !== "file") return target;
  const path = resolveLinkPath(dir, target.path);
  return path === void 0 ? void 0 : { ...target, path };
}
function codaLinkLabel(url) {
  const kind = /^coda:\/\/([^/]+)/i.exec(url)?.[1]?.toLowerCase();
  return kind === "threads" || kind === "sessions" ? "Coda 会话" : kind === "workflow-runs" ? "Coda 流程" : "Coda 链接";
}
function describeLink(target) {
  switch (target.kind) {
    case "web":
      return target.url;
    case "coda":
      return codaLinkLabel(target.url);
    case "mail":
      return target.address;
    case "anchor":
      return `#${decoded(target.fragment) ?? target.fragment}`;
    case "file":
      return target.path + (target.fragment === void 0 ? "" : `#${decoded(target.fragment) ?? target.fragment}`);
  }
}
function trimUrl(url) {
  let unbalanced = url.split(")").length - url.split("(").length;
  let end = url.length;
  for (; ; ) {
    const c = url[end - 1];
    if (end > 0 && /[?!.,:;*_~'"]/.test(c ?? "")) end--;
    else if (c === ")" && unbalanced > 0) {
      end--;
      unbalanced--;
    } else return url.slice(0, end);
  }
}
const WRITTEN_LINK = /^\[([^\]\n]*)\]\((?:<([^>\n]*)>|(\S+?))(?:[ \t]+"[^"\n]*")?\)$/;
const BARE_LINK = /^(?:https?|coda):\/\//i;
const BARE_END = /[\u2013\u2014\u2018\u2019\u201c\u201d\u2026\u3000-\u303f\uff00-\uff65]/u;
const URL_TEXT = /(?:[a-z][a-z0-9+.-]{0,31}:\/\/|www\.)[^\s<]+/giu;
const LINK = /!?\[[^\]\n]{0,300}\]\((?:<[^>\n]{0,1000}>|[^\s()]{1,1000}(?:\([^\s()]{0,200}\)[^\s()]{0,200}){0,8})(?:[ \t]+"[^"\n]{0,300}")?\)/g;
function linkRanges(text) {
  const ranges = /* @__PURE__ */ new Map();
  for (const m of text.matchAll(LINK)) ranges.set(m.index, m.index + m[0].length);
  for (const m of text.matchAll(URL_TEXT)) {
    if (m.index !== 0 && /[A-Za-z0-9]/.test(text[m.index - 1] ?? "")) continue;
    ranges.set(m.index, Math.max(m.index + trimUrl(m[0]).length, ranges.get(m.index) ?? 0));
  }
  return ranges;
}
function hrefsIn(text) {
  const plain = text.replace(/(`+)[^`][\s\S]*?\1/g, (code) => " ".repeat(code.length));
  return [...linkRanges(plain)].sort(([a], [b]) => a - b).flatMap(([from, to]) => {
    const written = WRITTEN_LINK.exec(plain.slice(from, to));
    return written ? [written[2] ?? written[3]] : [];
  });
}
function unlinked(text) {
  let out = "";
  let at = 0;
  for (const [from, to] of [...linkRanges(text)].sort(([a], [b]) => a - b)) {
    const link = from < at ? void 0 : commentLink(text.slice(from, to));
    if (!link) continue;
    out += text.slice(at, from) + link.words;
    at = from + link.raw.length;
  }
  return out + text.slice(at);
}
function commentLink(found) {
  let href = found;
  let words = found;
  let raw = found;
  const written = WRITTEN_LINK.exec(found);
  if (written) {
    words = written[1];
    href = written[2] ?? written[3];
  } else {
    if (!BARE_LINK.test(found)) return void 0;
    const end = found.search(BARE_END);
    href = words = raw = trimUrl(end < 0 ? found : found.slice(0, end));
  }
  const target = followLink(href, "");
  return target && { words: words || href, href, title: describeLink(target), raw };
}
export {
  commentLink,
  hrefsIn,
  linkRanges,
  trimUrl,
  unlinked
};
