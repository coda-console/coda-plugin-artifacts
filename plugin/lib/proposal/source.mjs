// compute 的源码在装进 Worker 之前过的检查：模块收下方案时（schema.mjs）和视图装入、试跑脚本运行前
// （sandbox.mjs 的 createRunner）用同一份。
// import(…) 是语法，不是全局能力，Worker 里删全局删不到它，所以从源码上拦：整段里不能出现这个词，
// 字符串和注释里的也算（不去猜哪里是代码）。关键字不能用转义拼写；从字符串造代码的路在 Worker 里另外堵掉。
const WORD = /\bimport\b/;

/** 源码能不能用：能用回答 null，不能回答给人看的原因。 */
export function sourceProblem(source) {
  return WORD.test(source) ? '算法里不能用 import，字符串和注释里也别出现这个词' : null;
}
