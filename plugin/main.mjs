// Coda Artifacts 的模块：登记视图（白板、文档、参数文件共用一个，参数页的浮窗另一个），接收视图的诊断结果写进状态目录（自动存的按启动编号补进同一个文件），登记
// 缓冲层的服务（files：打开文件、快照、改动、事件流、批注、可调面板、发给 agent，见 docs/module-api.md），视图入口的服务（boards：列出和搜索工作目录里的白板、文档，新建白板，找回没提交就归档的），
// 粘贴图片的服务（paste：按路径读工作目录里的图片，Finder 复制的图片在剪贴板里只有路径），传输测试的服务（transport：只在诊断面板点「传输测试」时用），
// 问「算图能不能用」的服务（imaging：只在打开诊断面板时问，问到了才起进程），
// 要点一下才下的大件（lib/models.mjs：有人叫开始才起进程），
// 以及 agent 工具（lib/tools.mjs）：协议 coda-artifacts/artifact@1 读写白板、读的流 look 取图片原图、管批注和版本、给人可调面板，coda-artifacts/text@1 读写 .md、.html。
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardsHandler } from './lib/boards.mjs';
import { createBuffer } from './lib/buffer.mjs';
import { createFaces } from './lib/faces.mjs';
import { focusFor } from './lib/focus.mjs';
import { createComments } from './lib/comments.mjs';
import { saveDiagnostics } from './lib/diagnostics.mjs';
import { imageFormatOn } from './lib/formats/image.mjs';
import { registerFormat } from './lib/formats/index.mjs';
import { musicFormat } from './lib/formats/music.mjs';
import { threeDFormatOn } from './lib/formats/three-d.mjs';
import { createCodaHost } from './lib/host/coda.mjs';
import { imagingHandler } from './lib/image/check.mjs';
import { deskFor } from './lib/image/desk.mjs';
import { deskFor as threeDDeskFor } from './lib/three-d/desk.mjs';
import { createLost } from './lib/lost.mjs';
import { createModels } from './lib/models.mjs';
import { sharedMade } from './lib/matter.mjs';
import { pasteHandler } from './lib/paste.mjs';
import { proposalsFor } from './lib/proposals.mjs';
import { filesHandler } from './lib/service.mjs';
import { transportHandler } from './lib/transport.mjs';
import { createTuning } from './lib/tuning.mjs';
import { registerTools } from './lib/tools.mjs';

/** 「新建示例白板」的模板。 */
const SAMPLE = fileURLToPath(new URL('./fixtures/sample.board.json', import.meta.url));

/** 缓冲层。测试台直接调它的函数接口（docs/module-api.md 第 7 节），不经 HTTP。 */
export let buffer = null;
/** 批注（docs/module-api.md 第 10 节）。测试台读它核对视图里加的批注。 */
export let comments = null;
// 参数文件接画面（lib/tuning.mjs）。
let tuning = null;
let faces = null;
// 图片格式要一张算图的台面，随模块起、随模块关：回答取消登记。
let image = null;
/** 取消三维格式的登记。 */
let model = null;
/** 取消音乐格式的登记。 */
let music = null;
/** 要点一下才下的大件（lib/models.mjs），文件在状态目录的 models/。 */
let models = null;

/**
 * 装配：宿主对象 `coda` → 适配对象 `host`（lib/host/coda.mjs，接口见 lib/host/interface.mjs）→ 传给其余模块，它们只认适配对象。
 * `heartbeatMs`：事件流的心跳间隔，不给就用缓冲层的默认值（10 秒）；测试台注入短值。
 * `handLimit()`：把话交给会话最多等到什么时候（一个到点就中止的信号），不给是 25 秒（lib/comments.mjs）；测试台不真等。
 * `download`：大件下载换几样（lib/models.mjs 的 createModels：从哪下、几份），测试台给本机的假服务器；不给就是真的。
 * `livePort`：参数文件接画面的转发口听哪个端口，不给是固定的 47831；测试给 0 用随机端口。用到时才开。
 */
export async function activate(coda, { heartbeatMs, livePort, handLimit, clock, download } = {}) {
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
  // 参数页弹出去的浮窗（view/float.html）：没有入口，只由参数页打开；它和模块只走服务，没有消息。
  host.views.register('float', { open() {} });
  await image?.(); // 没关就又起来：旧的那份台面不留着
  await models?.close();
  models = createModels({ host, dir: join(host.stateDir, 'models'), ...download });
  // 图片的卡面和三维的小图放同一格，记着的大小只有一份。
  const made = sharedMade(host.stateDir);
  made.sweep().catch(() => {}); // 上回剩下的超了上限的，起来时清一次
  image = withImages(host, models, made);
  await model?.();
  model = withThreeD(host, made);
  music?.();
  music = registerFormat(musicFormat);
  buffer = createBuffer({ host, state: host.stateDir, heartbeatMs });
  comments = createComments({ host, state: host.stateDir, buffer, limit: handLimit, clock });
  // 方案的存储：视图的读取和提交、助手的 propose 用同一份。
  const proposals = proposalsFor(buffer, host.stateDir);
  tuning = createTuning({ buffer, state: host.stateDir, port: livePort });
  faces = createFaces({ host, state: host.stateDir, buffer });
  await host.serve('files', filesHandler(buffer, comments, host.stateDir, { proposals, tuning, faces, models, modelsOf: { image: ['pick'] } }));
  await host.serve('boards', boardsHandler(host, SAMPLE, host.stateDir, { focus: focusFor(buffer, host.stateDir), lost: createLost({ host, state: host.stateDir, buffer }) }));
  await host.serve('paste', pasteHandler(host));
  await host.serve('transport', transportHandler());
  await host.serve('imaging', imagingHandler(host));
  await registerTools(host, { buffer, comments, proposals, tuning });
  await tuning.resume();
  buffer.settleOwed().catch(() => {}); // 不挡着起来
}

/** 登记图片格式，回答取消登记、停掉算图进程的函数。没有图片要算时不起进程。 */
function withImages(host, models, made) {
  const format = imageFormatOn(deskFor(host, { models }), { made }), unregister = registerFormat(format);
  return () => {
    unregister();
    return format.close();
  };
}

/** 登记三维格式，回答取消登记、停掉画图进程的函数。没有 look 时不起进程、不载入三维库。 */
function withThreeD(host, made) {
  const format = threeDFormatOn(threeDDeskFor(host, { note: (said) => console.warn(said) }), { made }), unregister = registerFormat(format);
  return () => {
    unregister();
    return format.close();
  };
}

/** 停模块：转发口关掉，连接断干净（宿主只给两秒，这里不等文件写回：缓冲层有预写日志）。 */
export async function deactivate() {
  faces?.close();
  faces = null;
  await Promise.all([tuning?.close(), image?.(), models?.close(), model?.()]);
  music?.();
  music = null;
  tuning = null;
  image = null;
  model = null;
  models = null;
}
