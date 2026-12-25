// 框里那只手（vendor/open-artifacts/packages/editor-kit/src/frame/inside.ts 和它引的几个文件）拼成一段脚本文字，给测试台用：不用装构建工具。
// 正式的那一份由 build-board-core.mjs 打包、压缩；测试台给 HAND=<文件> 就测那一份。
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

const FRAME = new URL('../vendor/open-artifacts/packages/editor-kit/src/frame/', import.meta.url);

/** 一段算出来是函数的脚本文字，手收 `{ say, listen }`；另给文件和名字的，是用到才送进去的那几段。每个文件各在自己的一层函数里，和模块一样互不串名字。 */
export async function handScript(file = 'inside.ts', name = 'inside') {
  if (process.env.HAND && name === 'inside') return (await readFile(process.env.HAND, 'utf8')).trim();
  const parts = [];
  const names = new Map();
  async function add(file) {
    if (names.has(file)) return names.get(file);
    const name = `m${names.size}`;
    names.set(file, name);
    let code = stripTypeScriptTypes(await readFile(new URL(file, FRAME), 'utf8')).replace(/^import type .*$/gm, '');
    for (const [whole, list, from] of [...code.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'\.\/([^']+)';/gm)]) {
      const wanted = list.split(',').map((one) => one.trim()).filter(Boolean).map((one) => one.replace(/\s+as\s+/, ': '));
      code = code.replace(whole, `const { ${wanted.join(', ')} } = ${await add(from)};`);
    }
    if (/^import\s/m.test(code)) throw new Error(`${file} 引了别的地方的东西`);
    const given = [...code.matchAll(/^export (?:const|function) (\w+)/gm)].map(([, one]) => one);
    parts.push(`const ${name} = (() => {\n${code.replace(/^export /gm, '')}\nreturn { ${given.join(', ')} };\n})();`);
    return name;
  }
  const top = await add(file);
  return `(() => {\n'use strict';\n${parts.join('\n')}\nreturn ${top}.${name};\n})()`;
}
