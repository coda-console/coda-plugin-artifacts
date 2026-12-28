// 四种编辑器一次构建、共用几块（build/bundle.mjs）以后要守住的：在同一页里换来换去，每一种和单独打开时一样；哪个文件头一次没取到，人再点一次就好。由 harness-html.mjs 跑。
// 两步都不只看网页，所以换文件、等画好用自己的办法（h.go 只认网页的编辑器）。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { differ } from './picture.mjs';

const VIEW = new URL('../plugin/view/', import.meta.url);
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export function steps(h) {
  const { run, until, sleep, DESK } = h;
  const TURNS = 40;
  const SLACK = 8; // 同一画面两次截图，文字边缘会差 1 到 3
  // 每种格式一份：编辑器的目录、内容、画好了没有（在页里算）。
  const KINDS = {
    'mix.board.json': { editor: 'editor', drawn: "Boolean(document.querySelector('[data-element-id], .wb-element, #root canvas, #root svg'))", text: () => readFile(fileURLToPath(new URL('../fixtures/sample.board.json', VIEW)), 'utf8') },
    'mix.md': { editor: 'editor-markdown', drawn: "Boolean(document.querySelector('.md-preview h1, .cm-content .cm-line'))", text: async () => '# 三季度\n\n一段**要紧**的话。\n\n- 甲\n- 乙\n\n| 列 | 数 |\n| --- | --- |\n| 一 | 1 |\n' },
    'mix.html': { editor: 'editor-html', drawn: `${DESK}?.page.state()?.how === 'running'`, text: async () => h.samplePage() },
    'mix.tune': { editor: 'editor-tune', drawn: "document.body.innerText.includes('gravity')", text: async () => `${JSON.stringify({ gravity: 1800, coyote: 0.1, shake: 2, music: '夜里' }, null, 2)}\n` },
  };
  const NAMES = Object.keys(KINDS);
  const at = (name) => `document.querySelector('.ca-path')?.textContent === ${JSON.stringify(name)}`;
  const ready = (name) => `(${at(name)} && document.querySelector('.ca-status')?.textContent === '已保存' && ${KINDS[name].drawn})`;
  const send = (name) => run(`void __rig.go(${JSON.stringify({ session: 'harness-session', args: { path: name } })})`);
  const drawn = (name) => until(`${name} 画好了`, () => run(ready(name)), 20_000);
  const turn = async (name) => { await send(name); await drawn(name); };
  const lay = async () => { for (const name of NAMES) await h.write(name, await KINDS[name].text()); };
  // 光标一闪一闪，不比它。
  const still = () => run("void (() => { if (document.getElementById('no-caret')) return; const style = document.createElement('style'); style.id = 'no-caret'; style.textContent = '* { caret-color: transparent !important } .cm-cursorLayer { visibility: hidden !important }'; document.head.append(style); })()");
  const LAST = "fetch('coda-view://service/boards/last', { method: 'POST', body: JSON.stringify({ session: 'harness-session' }) }).then((answer) => answer.json())";
  const picture = async () => readFile(await h.shot('mixed-now'));

  return [
    {
      id: 'load-mixed',
      title: `四种格式在同一页里来回换 ${TURNS} 次，途中开着名字、批注列表、提示条就换走：每次停稳都和单独打开时一样`,
      run: async () => {
        const seed = Number(process.env.SEED ?? Date.now() % 1_000_000);
        const next = random(seed);
        const pick = (list) => list[Math.floor(next() * list.length)];
        await lay();
        const alone = {};
        for (const name of NAMES) {
          await h.visit(name, { wait: false, ready: ready(name) });
          await still();
          // 停稳：隔半秒两张一样。
          alone[name] = await until(`${name} 停稳`, async () => { const one = await picture(); await sleep(500); return !differ(one, await picture(), SLACK) && one; }, 15_000);
          await writeFile(join(h.work, 'shots', `mixed-alone-${name}.png`), alone[name]);
        }
        const trail = [];
        const did = {}; // 每一种开着就换走的真做了几次
        let now = NAMES.at(-1);
        try {
          for (let n = 0; n < TURNS; n += 1) {
            const mess = pick(['什么都不开', '名字', '批注', '没等停稳', now.endsWith('.html') ? '提示' : '名字']); // 提示条从网页的编辑器手里发
            did[mess] = (did[mess] ?? 0) + 1;
            if (mess === '名字') await h.click('.ca-chrome [data-opens="name"]');
            if (mess === '批注') await h.click('.ca-chrome [data-id="comments"]');
            if (mess === '提示') await run(`${DESK}.notify({ title: '换走以后不该还在' })`);
            if (!h.IOS) await h.act({ type: 'move', x: h.width / 2, y: 20 }); // 鼠标停在哪一颗上，那一颗会亮：放到最上面中间，哪种格式那里都空着
            const others = NAMES.filter((name) => name !== now);
            if (mess === '没等停稳') {
              const passing = pick(others);
              trail.push(`(${passing})`);
              await send(passing);
              await sleep(Math.floor(next() * 120));
              if (next() < 0.5) others.push(now); // 走到一半又回来
            }
            now = pick(others.filter((name) => trail.at(-1) !== `(${name})`));
            trail.push(`${mess}→${now}`);
            await turn(now);
            await until(`${now} 和单独打开时一样`, async () => { const off = differ(alone[now], await picture(), SLACK); if (off) throw new Error(JSON.stringify(off)); return true; }, 4000);
          }
        } catch (error) {
          throw new Error(`SEED=${seed} ${trail.join(' ')}\n${error.message}`);
        }
        return `SEED=${seed}，${Object.entries(did).map(([what, times]) => `${what} ${times} 次`).join('、')}`;
      },
    },
    {
      id: 'load-broken',
      title: '编辑器的哪个文件头一次没取到：停在「重新载入」；再点开一份，入口页、样式在同一页里取到，脚本整页重新载入一次，都打得开',
      run: async () => {
        await lay();
        const bar = "[...document.querySelectorAll('#ca-reload button')].filter((one) => !one.hidden).map((one) => one.textContent).join()";
        const began = () => run('performance.timeOrigin');
        const shared = (await readFile(new URL('editor-markdown/index.html', VIEW), 'utf8')).match(/shared\/[\w.-]+\.js/g);
        assert.ok(shared.length > 1);
        const cases = [
          ['入口页', /\/view\/editor-markdown\/index\.html$/, false],
          ['样式', /\/view\/editor-markdown\/assets\/.*\.css$/, false],
          ['自己的脚本', /\/view\/editor-markdown\/assets\/.*\.js$/, true],
          ['共用的一块', new RegExp(`/view/${shared.at(-1).replaceAll('.', '\\.')}$`), true],
        ];
        for (const [what, part, reloads] of cases) {
          // 没说开哪一份，照「上次打开」开：参数页不取这几个文件，先停在它上面。
          await h.visit('mix.tune', { wait: false, ready: ready('mix.tune') });
          await until('记下了上次打开', async () => (await run(LAST))?.path === 'mix.tune');
          await h.visit(null, { wait: false, ready: ready('mix.tune') });
          h.net.broken = part;
          const first = await began();
          await send('mix.md');
          const said = await until(`${what}没取到，写明了`, async () => (await run(bar)).includes('重新载入') && run('document.body.innerText'));
          h.net.broken = null;
          assert.ok(!said.includes('三季度'), `${what}没取到，正文却出来了`);
          await send('mix.html');
          // 脚本没取到过：整页重新载入一次，开的还是刚点的这一份。
          await until(`${what}：再点一份打得开`, async () => (await run(ready('mix.html'))), 30_000);
          assert.equal((await began()) !== first, reloads, `${what}：${reloads ? '该整页重新载入' : '不该重新载入'}`);
          const second = await began();
          await turn('mix.md');
          await turn('mix.board.json');
          assert.equal(await began(), second, `${what}：好了以后又重新载入了`);
        }
        return cases.map(([what]) => what).join('、');
      },
    },
  ];
}
