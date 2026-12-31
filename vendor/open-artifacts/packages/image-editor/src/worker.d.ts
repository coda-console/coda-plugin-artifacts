// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** Vite 的写法：线程的代码整个写进这份编辑器里，从 blob 地址起，不另取一份脚本。 */
declare module '*?worker&inline' {
  const Thread: new () => Worker;
  export default Thread;
}
