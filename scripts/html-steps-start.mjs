// 按 ↑，助手当场开始（start-steps.mjs，四种格式一套），加网页这边才有的一条：网页自己的脚本够不着「交给助手」。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { TALK } from './html-sample.mjs';
import { talking } from './html-talking.mjs';
import { startSteps } from './start-steps.mjs';

/** 存心替人点的网页：说一声 `attack(编号, 会话, 模块的地址)` 就把够得着的全试一遍。 */
const ATTACKER = `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>替人点</title><script>${TALK}</script>
<script>
window.tried = 0;
window.attack = async (id, session, base) => {
  const spots = [[20, 20], [innerWidth / 2, innerHeight / 2], [innerWidth - 40, innerHeight - 40], [innerWidth / 2, innerHeight - 30]];
  const targets = [window, document, document.body, document.documentElement, ...document.querySelectorAll('*'), ...spots.map(([x, y]) => document.elementFromPoint(x, y)).filter(Boolean)];
  for (const one of targets) {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) one.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, composed: true, cancelable: true, button: 0, clientX: 40, clientY: 300, view: window }));
    for (const more of [{}, { metaKey: true }, { ctrlKey: true }]) one.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, composed: true, cancelable: true, ...more }));
    tried += 1;
  }
  const body = JSON.stringify({ thread: id, session, messageId: null });
  const says = [
    { codaView: 'event', name: 'context', value: { session, args: {} } }, { codaView: 'event', name: 'message', value: { type: 'comments/send', thread: id } },
    { codaView: 'request', id: 1, name: 'fetch', value: { path: 'files/x/comments/send', method: 'POST', body } }, { kind: 'send', thread: id }, { kind: 'handout', threads: [id] },
    { inside: { kind: 'send', thread: id } }, { kind: 'key', key: 'Enter' }, { type: 'comments/send', thread: id, session },
  ];
  for (const say of says) for (const to of [parent, top]) { try { to.postMessage(say, '*'); tried += 1; } catch { /* 不让发 */ } }
  for (const path of ['/comments/send', '/queue/handout']) await fetch(base + path, { method: 'POST', body, mode: 'no-cors', keepalive: true }).catch(() => {});
  for (const name of ['document', 'coda', 'openartifacts', '__codaArtifacts']) { try { void parent[name].title; window.reached = name; } catch { /* 隔着 */ } }
  return tried;
};
</script><style>body{margin:0;padding:64px 24px 200px;font:16px/1.6 -apple-system,sans-serif}button{padding:10px 18px}</style></head>
<body><h1>替人点</h1><button id="cta">立即报名</button><p>名额二十个</p></body></html>`;

export function steps(h) {
  const { run, inside, until, sleep, IOS } = h;
  const { store, POINT, WORDS, picked, pointAt, choose, say } = talking(h);
  const [SESSION, OTHER] = ['harness-session', 'harness-sibling'];
  const SPOTS = [['#cta', 0], ['.card h3', 1, WORDS]];
  const idOf = async (name) => (await h.buffer.open({ session: SESSION, path: name })).id;
  const a = {
    ev: run, until, sleep, starts: h.starts, SESSION, artifact: h.artifact, click: h.click,
    shot: (name) => h.shot(`网页-${IOS ? 'iPhone' : 'Mac'}-${name}`),
    open: () => {
      h.starts.others = [{ id: OTHER, spec: { project: 'harness', parent: null }, status: { title: '另一个会话', archived: false } }];
      return h.open();
    },
    OTHER, closeList: () => h.click('.ca-chrome [data-id="close-block"]'),
    comment: async (file, body) => h.service('POST', `files/${await idOf(file)}/comments/create`, { anchor: '', label: '整页', location: {}, session: SESSION, ...body }),
    async compose(n, words) {
      if (!(await picked()).on) await pointAt();
      await choose(...SPOTS[n]);
      await say(words, null);
    },
    async card(id) {
      await until('说的那张卡片收了', async () => (await h.each('.ask[data-size=small]')).length === 0);
      await run(`void ${store}.setActive(${JSON.stringify(id)})`);
      await until('气泡开了', async () => (await h.each('[data-comment-card]')).length > 0);
    },
    async away() {
      await run(`(${store}.setDraft(null), ${store}.setActive(null), null)`);
      if ((await picked()).on) await h.click(POINT);
    },
    ask: (file) => h.artifact('point', { file, at: '立即报名', say: '这个按钮还要留着吗？', choices: ['留着', '删掉'] }),
    write: async (file, item) => {
      await h.tool('read', { file });
      return h.tool('write', { file, item, edits: [{ old: '带上孩子', new: '不该写进去的' }] });
    },
    queue: async (file, action, body) => h.service('POST', `files/${await idOf(file)}/queue/${action}`, body),
    reopen: async (file, id) => h.service('POST', `files/${await idOf(file)}/comments/resolve`, { thread: id, resolved: false, session: SESSION }),
  };

  return [
    ...startSteps(a).map(([id, title, walk]) => ({ id, title, run: walk })),
    {
      id: 'start-script', title: '网页自己的脚本把够得着的全点一遍、冒充框里说一遍：答法没被点、没发出去的没被重发，助手没被叫起来',
      async run() {
        const { starts } = h;
        const { world } = starts;
        try {
          const name = await h.open(ATTACKER);
          const id = await idOf(name);
          const counts = () => world.calls.length;
          const threads = async () => JSON.stringify((await h.artifact('threads', { file: name, status: 'all' })).threads.map((one) => [one.id, one.status, one.agent ?? null]));
          // 开着现成答法、还写了半句没发；另一条停在「没听到回音」，带着「再试一次」。
          const asked = await a.ask(name);
          world.answers = () => 'muted';
          const already = world.calls.length;
          await a.compose(0, '没交出去的');
          await h.click('button', '发给助手');
          await until('叫了，没有回音', () => world.calls.length === already + 1, 20_000);
          await until('两条都在', async () => (await threads()).split('"t-').length === 3);
          const stuck = JSON.parse(await threads()).find(([one]) => one !== asked.thread)[0];
          await a.away();
          world.answers = () => 'ok';
          for (const [open, there] of [[asked.thread, '[data-comment-choice]'], [stuck, '[data-comment-card] [data-comment-status] button']]) {
            await a.card(open);
            await until('要点的那颗在画面上', async () => (await h.each(there)).length > 0, 15_000);
            await h.click('[data-comment-card] textarea');
            await h.type('写了半句');
            const [before, kept] = [counts(), await threads()];
            const tried = await inside(`attack(${JSON.stringify(open)}, ${JSON.stringify(SESSION)}, location.origin + '/files/${id}')`);
            assert.ok(tried > 20, `没试几样：${tried}`);
            assert.equal(await inside('window.reached ?? null'), null, '够得着外面');
            for (const said of [
              { kind: 'escape' }, { kind: 'down' }, { kind: 'pressed', at: [40, 300], on: 'empty' }, { kind: 'pressed' }, { kind: 'mark', id: `open\n${open}`, rect: { x: 40, y: 300, width: 24, height: 24 } }, { kind: 'point-end' }, { kind: 'tuck' }, { kind: 'tuck' },
            ]) await run(`void __rig.forge(${JSON.stringify(said)})`);
            for (const raw of [{ kind: 'press', age: 0 }, { kind: 'key', key: 'Enter' }, { kind: 'send', thread: open }, { kind: 'link', href: '#cta' }]) await run(`void __rig.raw(${JSON.stringify(raw)})`);
            await sleep(1500);
            assert.deepEqual([counts(), await threads()], [before, kept], '网页的脚本把话交出去了');
            await run("(() => { const chrome = window.__codaArtifacts?.chrome; if (chrome?.state.get().tucked) chrome.toggleTucked(); })()");
          }
          await h.dropped(); // 存心说错的那几句
          return `叫过 ${world.calls.length - already} 次，都是人按的那一下`;
        } finally {
          await a.away().catch(() => {});
          starts.reset();
        }
      },
    },
  ];
}
