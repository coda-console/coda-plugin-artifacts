// 已修改（Coda Artifacts）：新增文件。把样式当一段字引进来（影子树里用），类型检查认得它。
declare module '*.css?inline' {
  const css: string;
  export default css;
}
