// 问「样子由谁决定」的两个脚本（harness-why.mjs 手写样张，why-rulers.mjs 两把尺）共用的：整页打开一份网页（page-rig.mjs），经真的能力去问，也能在网页里算一句。
import { chrome, webkit } from './inside-browsers.mjs';
import { startPageRig } from './page-rig.mjs';

const TALK = "<script>addEventListener('message', ({ data, source }) => { if (data && data.run) Promise.resolve().then(() => (0, eval)(data.code)).then((value) => source.postMessage({ ran: data.run, value }, '*'), (error) => source.postMessage({ ran: data.run, value: { broken: String(error && error.stack || error) } }, '*')); });</script>";
/** 网页里：一个元素怎么指给手（inside-talk.ts 的 Target）。没有编号的给从最近有编号的一层往下的路。 */
export const TARGET = `((el) => {
  const once = (one) => one.dataset && one.dataset.codaN !== undefined && document.querySelectorAll('[data-coda-n="' + one.dataset.codaN + '"]').length === 1;
  if (once(el)) return { n: Number(el.dataset.codaN) };
  const trail = [];
  let at = el;
  for (; at && !once(at); ) {
    const parent = at.parentNode;
    const same = [...parent.children].filter((one) => one.localName === at.localName);
    trail.unshift([at.localName, same.indexOf(at), same.length]);
    if (parent instanceof ShadowRoot) trail.unshift(['#', 0, 1]);
    at = parent instanceof ShadowRoot ? parent.host : parent.nodeType === 1 ? parent : null;
  }
  return { n: at ? Number(at.dataset.codaN) : -1, trail, words: (el.innerText ?? el.textContent).replace(/\\s+/g, ' ').trim().slice(0, 120) };
})`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** `folder`：网页所在的文件夹；`size`：窗口。回答 { rig, page, run, inside, until, steady, slow, open, why, close }。 */
export async function startWhy({ folder, webkit: system = false, size = { width: 1000, height: 800 } }) {
  const slow = { name: null, ms: 0 }; // 名字以它结尾的文件晚这么久才给
  const rig = await startPageRig({
    workspace: folder,
    async before(path, read) {
      if (slow.name && path.endsWith(slow.name)) await sleep(slow.ms);
      if (!path.endsWith('/index.html')) return null;
      const got = await read(path);
      return got.status === 200 ? new Response((await got.text()) + TALK, { headers: got.headers }) : got;
    },
  });
  const browser = await (system ? webkit(size) : chrome(size)).catch(async (error) => {
    await rig.close();
    throw error;
  });
  let page = null;
  let calls = 0;
  async function run(code, ms = 30_000) {
    const n = ++calls;
    await page.evaluate(`void (async () => { try { window.r${n} = JSON.stringify({ value: await (async () => (${code}))() }); } catch (error) { window.r${n} = JSON.stringify({ error: String(error?.stack ?? error) }); } })()`);
    for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
      const said = await page.evaluate(`window.r${n} ?? ''`);
      if (!said) continue;
      await page.evaluate(`void delete window.r${n}`);
      const { value, error } = JSON.parse(said);
      if (error) throw new Error(error);
      return value;
    }
    throw new Error(`${ms / 1000} 秒没答：${code.slice(0, 300)}`);
  }
  async function inside(code) {
    const value = await run(`rig.inside(${JSON.stringify(code)})`);
    if (value?.broken) throw new Error(`网页里：${value.broken}`);
    if (value === '没答') throw new Error(`网页没答：${code.slice(0, 200)}`);
    return value;
  }
  async function until(what, check, ms = 10_000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
      const got = await check();
      if (got) return got;
    }
    throw new Error(`没等到：${what}；${JSON.stringify(await run('({ state: rig.view.state(), errors: rig.errors })'))}`);
  }
  const steady = () => until('在跑、是该有的那一份', () => run("rig.view.state().how === 'running' && !rig.view.state().behind"));
  return {
    rig, run, inside, until, steady, slow,
    page: () => page,
    async open(name) {
      const id = await rig.open(name);
      await page?.close();
      page = await browser.open(rig.address(id));
      await until('页面好了', () => page.evaluate('Boolean(window.rig?.ready)'));
      await steady();
      await inside('new Promise((done) => (document.readyState === "complete" ? done() : addEventListener("load", () => done())))');
      return id;
    },
    /** 问 `selector`（网页里算出一个元素的式子也行，以 document 开头）的 `props`。 */
    async why(selector, props) {
      const at = await inside(`(${TARGET})(${selector.startsWith('document') ? selector : `document.querySelector(${JSON.stringify(selector)})`})`);
      return run(`rig.view.why(() => (${JSON.stringify(at)}), ${JSON.stringify(props)})`);
    },
    async close() {
      await browser.close();
      await rig.close();
    },
  };
}
