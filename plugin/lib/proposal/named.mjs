// 助手交面板时先看它写明要动的东西在不在（docs/runtime.md 第 4.3 节：算法在模块里从不执行，只能照字面认）。纯函数。

/**
 * 算法里照字面写明的编号：`kit.adjust('tone', …)`、`kit.align(['title', 'logo'], …)`；给了 `numbers` 连 `kit.scale(12, …)` 也认。
 * 拼出来的认不出，留给试看时报。`param`：kit 是第几个参数；`first`：头一个参数是编号的那几个方法。
 */
export function namedIn(source, param, first, { numbers = false } = {}) {
  const code = source.replace(/\/\*[^]*?\*\/|\/\/.*/g, '');
  const args = /^[^(]*\(([^)]*)\)/.exec(code)?.[1].split(',') ?? [];
  const kit = args[param]?.trim();
  if (!/^\w+$/.test(kit ?? '')) return [];
  const calls = code.matchAll(new RegExp(`\\b${kit}(?:\\.after\\([^()]*\\))?\\.(?:${first.join('|')})\\(\\s*(\\[[^\\]]*\\]|'[^']*'|"[^"]*"${numbers ? '|\\d+(?=\\s*[,)])' : ''})`, 'g'));
  const one = numbers ? /'([^']*)'|"([^"]*)"|(?<![\w.])(\d+)(?![\w.])/g : /'([^']*)'|"([^"]*)"/g;
  return [...new Set([...calls].flatMap(([, given]) => [...given.matchAll(one)].map(([, a, b, c]) => a ?? b ?? c)))];
}
