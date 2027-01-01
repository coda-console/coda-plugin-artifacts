// 随包的两份大产物（白板代码、HTML 解析器）打完再过一道打包用的那份 Vite 里的 esbuild：只去空白、化简写法，名字不压，
// 报错时调用栈里还认得出函数和类。库模式出 ES 模块时 Vite 不去空白，改 build.minify 省不够。开头的说明在这之后加。
export const SQUEEZED = '// 构建时去了空白。';

export async function squeeze(transformWithEsbuild, code, file) {
  const options = { format: 'esm', target: 'es2022', charset: 'utf8', legalComments: 'inline', minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: false, sourcemap: false };
  return (await transformWithEsbuild(code, file, options)).code;
}
