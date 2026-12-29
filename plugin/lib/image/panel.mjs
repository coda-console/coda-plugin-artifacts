// 助手交面板时，先看它写明要动的几层在不在（docs/runtime.md 第 4.3 节：算法在模块里从不执行，只能照字面认）。
const FIRST = 'get|set|spots|box|bounds|adjust|recolor|fade|show|moveBy|align|spread'; // kit 里头一个参数是层的

/** 算法里照字面写明的层：`kit.adjust('tone', …)`、`kit.align(['title', 'logo'], …)`。拼出来的编号认不出，留给试看时报。 */
export function layersNamed(source, param) {
  const code = source.replace(/\/\*[^]*?\*\/|\/\/.*/g, '');
  const args = /^[^(]*\(([^)]*)\)/.exec(code)?.[1].split(',') ?? [];
  const kit = args[param]?.trim();
  if (!/^\w+$/.test(kit ?? '')) return [];
  const calls = code.matchAll(new RegExp(`\\b${kit}(?:\\.after\\([^()]*\\))?\\.(?:${FIRST})\\(\\s*(\\[[^\\]]*\\]|'[^']*'|"[^"]*")`, 'g'));
  return [...new Set([...calls].flatMap(([, first]) => [...first.matchAll(/'([^']*)'|"([^"]*)"/g)].map(([, one, two]) => one ?? two)))];
}

/** 面板要动的层里现在没有的：回答给助手看的一句；都在是 undefined。`paths`：现在有哪些文档。 */
export function panelLacks({ compute, start }, paths) {
  const ids = [...paths].filter((path) => path.startsWith('layers/')).map((path) => path.slice(7));
  const lacking = [...new Set([...layersNamed(compute ?? '', 2), ...layersNamed(start ?? '', 1)])].filter((id) => !ids.includes(id));
  return lacking.length > 0 ? `面板要动的图层不在：${lacking.join('、')}。现在有：${ids.join('、')}。面板只能调已有的层，没有就先用 write 加好再交` : undefined;
}
