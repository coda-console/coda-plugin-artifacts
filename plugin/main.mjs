// Coda Artifacts 的模块：登记视图（白板和文档共用一个），接收视图的诊断结果写进状态目录（自动存的按启动编号补进同一个文件），登记
// 缓冲层的服务（files：打开文件、快照、改动、事件流、批注、可调面板、发给 agent，见 docs/module-api.md），视图入口的服务（boards：列出和搜索工作目录里的白板、文档，新建白板，找回没提交就归档的），
// 粘贴图片的服务（paste：按路径读工作目录里的图片，Finder 复制的图片在剪贴板里只有路径），传输测试的服务（transport：只在诊断面板点「传输测试」时用），
// 以及 agent 工具（lib/tools.mjs）：协议 coda-artifacts/board@1 读写白板、读的流 image 取图片原图，coda-artifacts/artifact@1 管批注和版本、给人可调面板，coda-artifacts/text@1 读写 .md。
import { fileURLToPath } from 'node:url';
import { boardsHandler } from './lib/boards.mjs';
import { createBuffer } from './lib/buffer.mjs';
import { createComments } from './lib/comments.mjs';
import { saveDiagnostics } from './lib/diagnostics.mjs';
import { createCodaHost } from './lib/host/coda.mjs';
import { createLost } from './lib/lost.mjs';
import { pasteHandler } from './lib/paste.mjs';
import { proposalsFor } from './lib/proposals.mjs';
import { filesHandler } from './lib/service.mjs';
import { transportHandler } from './lib/transport.mjs';
import { registerTools } from './lib/tools.mjs';

/** 「新建示例白板」的模板。 */
const SAMPLE = fileURLToPath(new URL('./fixtures/sample.board.json', import.meta.url));

/** 缓冲层。测试台直接调它的函数接口（docs/module-api.md 第 7 节），不经 HTTP。 */
export let buffer = null;
/** 批注（docs/module-api.md 第 10 节）。测试台读它核对视图里加的批注。 */
export let comments = null;

/**
 * 装配：宿主对象 `coda` → 适配对象 `host`（lib/host/coda.mjs，接口见 lib/host/interface.mjs）→ 传给其余模块，它们只认适配对象。
 * `heartbeatMs`：事件流的心跳间隔，不给就用缓冲层的默认值（10 秒）；测试台注入短值。
 */
export async function activate(coda, { heartbeatMs } = {}) {
  const host = createCodaHost(coda);
  host.views.register('board', {
    open(view) {
      // 自动存的报告带这次启动的编号（boot）：同一编号覆盖同一个文件。编号只用来认，不进路径。
      // 依次存：同一编号的前一份还没写完时，后一份要等它定下文件名。
      const autoFiles = new Map();
      let saving = Promise.resolve();
      view.onMessage((message) => {
        if (message?.type !== 'diagnostics') return;
        saving = saving.then(async () => {
          try {
            const boot = typeof message.boot === 'string' ? message.boot : null;
            const file = await saveDiagnostics(host.stateDir, message.report, { file: autoFiles.get(boot) ?? null, auto: boot !== null });
            if (boot) autoFiles.set(boot, file);
            view.postMessage({ type: 'diagnostics-saved', generation: message.generation, file, ...(boot ? { boot } : {}) });
          } catch (error) {
            view.postMessage({ type: 'diagnostics-failed', generation: message.generation, message: String(error?.message ?? error) });
          }
        });
        return saving;
      });
    },
  });
  buffer = createBuffer({ host, state: host.stateDir, heartbeatMs });
  comments = createComments({ host, state: host.stateDir, buffer });
  // 方案的存储：视图的读取和提交、助手的 propose 用同一份。
  const proposals = proposalsFor(buffer, host.stateDir);
  await host.serve('files', filesHandler(buffer, comments, host.stateDir, { proposals }));
  await host.serve('boards', boardsHandler(host, SAMPLE, host.stateDir, { lost: createLost({ host, state: host.stateDir, buffer }) }));
  await host.serve('paste', pasteHandler(host));
  await host.serve('transport', transportHandler());
  await registerTools(host, { buffer, comments, proposals });
}
