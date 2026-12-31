// 走查里点选的那几份大件：本机假服务器，名字、大小和真的一样，内容是凑的。走查一律用它，不碰外网。
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CATALOG } from '../plugin/lib/models.mjs';
import { fileServer, NO_PROXY_ENV, sha256, TUNE } from '../test/support/models-world.mjs';

/** `state`：模块存东西的目录。`ask(方法, 路径)`：直接叫模块，像别的页面按的一样。 */
export async function pickRig({ state, ask }) {
  const undo = [];
  const server = await fileServer({ after: (what) => undo.push(what) });
  const dir = join(state, 'models');
  let rules = [];
  const files = CATALOG.pick.files.map((file, index) => {
    const body = Buffer.alloc(file.size, `点选 ${index} `);
    server.serve(`/${index}`, body);
    server.rule(`/${index}`, () => rules[index]?.shift() ?? {});
    return { ...file, body, sha256: sha256(body), urls: [server.url(`/${index}`)] };
  });
  const size = files.reduce((sum, file) => sum + file.size, 0);
  return {
    server, files, size,
    /** 交给 `activate` 的那几样。 */
    options: { download: { catalog: { pick: { title: CATALOG.pick.title, files: files.map(({ body, ...file }) => file) } }, env: NO_PROXY_ENV, tune: TUNE } },
    post: (what) => ask('POST', `/models/pick/${what}`),
    now: () => ask('GET', '/models/pick'),
    /** 从没下过开始；`how[第几份]` 是往后几次问它怎么答（models-world.mjs 的 rule）。页面要在这以后打开。 */
    async reset(how = []) {
      await this.post('stop');
      rules = how;
      server.held.length = 0;
      for (const name of await readdir(dir).catch(() => [])) await rm(join(dir, name), { force: true });
    },
    /** 下好了的样子。页面要在这以后打开。 */
    async ready() {
      await this.reset();
      await mkdir(dir, { recursive: true });
      for (const file of files) await writeFile(join(dir, file.sha256), file.body);
    },
    /** 等第 `count` 次挂着的那一份。 */
    async held(count = 1) {
      while (server.held.length < count) await new Promise((done) => setTimeout(done, 20));
      return server.held[count - 1];
    },
    close: () => undo.forEach((what) => what()),
  };
}
