// 网页的「调整」：开面板、拖着看、采纳、角上的小标记。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { samplePage } from './html-sample.mjs';
import { talking } from './html-talking.mjs';
import { barsBeside } from './chrome-steps.mjs';

const PANEL = {
  title: '卡片样子',
  controls: [{ id: 'round', kind: 'slider', label: '圆角', min: 0, max: 40, step: 1, unit: 'px', value: 16 }],
  compute: `function (inputs, artifact, kit) { return kit.set('.card', 'border-radius', inputs.round + 'px'); }`,
  start: `function (artifact, kit) { return { round: kit.number('.card', 'border-radius') }; }`,
};
const BUTTON = '.ca-chrome .cc-tr [data-id="tune"]';
const SHUT = '.ca-chrome [data-id="close-block"]';

export function steps(h) {
  const { run, inside, until, DESK } = h;
  const { store, pointAt, choose, WORDS } = talking(h);
  const dock = () => run('window.__codaArtifacts.chrome.layout.get().dock');
  /** 贴身条上的几颗，按先后。 */
  const bar = () => h.each('.ca-chrome [data-id="panel"], .ca-chrome [data-id="say"]', '(node) => node.dataset.id');
  /** 网页里卡片现在的圆角，px。 */
  const round = () => inside("parseFloat(getComputedStyle(document.querySelector('.card')).borderTopLeftRadius)");
  const panelOpen = () => run(`Boolean(document.querySelector('.ca-chrome [data-block="tune"]')?.getClientRects().length)`);
  /** 写一页，助手给一块面板。回答文件名。 */
  async function offered() {
    const name = await h.open();
    await h.artifact('propose', { file: name, at: '立即报名', say: '拖一下看看', ...PANEL });
    await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
    return name;
  }
  async function openPanel() {
    await h.click(BUTTON);
    await until('面板开了', panelOpen);
  }
  /** 滑块点到 part（0～1）处。 */
  async function slideTo(part) {
    const track = await until('滑块停稳', async () => {
      const look = () => h.each('.cds-tune-slider-track', '(node) => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, width: r.width }; }');
      const [one, two] = [await look(), (await h.sleep(60), await look())];
      return one.length > 0 && JSON.stringify(one) === JSON.stringify(two) && two[0];
    });
    await h.press(track.x + 1 + (track.width - 2) * part, track.y);
  }
  /** 一页，面板在报名那一段上，滚到它。回答文件名。 */
  async function joinPanel() {
    const name = await h.open();
    await h.artifact('propose', { file: name, at: '名额二十个', ...PANEL });
    await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
    await inside("void document.getElementById('join').scrollIntoView({ block: 'center', behavior: 'instant' })");
    return name;
  }
  /** 小滑杆画在那一段写着字的地方的右上角（链接是最后几个字）。网页占满整页，框里的位置就是页面的。 */
  const corner = async () => {
    const [right, top] = await inside("[document.getElementById('map').getBoundingClientRect().right, document.querySelector('#join p').getBoundingClientRect().top]");
    return [Math.min(right + 17, h.width - (h.IOS ? 22 : 12)), top + 1];
  };
  /** 按一下角上，过一会儿面板没开。 */
  async function noMark(why) {
    await h.sleep(300);
    await h.press(...(await corner()));
    await h.sleep(300);
    assert.equal(await panelOpen(), false, why);
  }
  const eyeShut = () => run(`${DESK}.eye.get().hidden`);
  async function setEye(shut) {
    if ((await eyeShut()) !== shut) await h.click('.ca-chrome [data-id="marks"]');
    await until(shut ? '眼睛闭上了' : '眼睛睁开了', async () => (await eyeShut()) === shut);
  }
  /** 贴身条出来了以后，上面有没有那一颗滑杆。 */
  const slider = async (want, why) => {
    const said = async () => (await h.each('.ca-chrome button', '(node) => node.innerText')).includes('说一句');
    const count = async () => (await h.each('.ca-chrome [data-id="panel"]')).length;
    await until('贴身条出来了', said);
    if (want) return until(why, async () => (await count()) === 1);
    await h.sleep(600); // 「没有」要等一等才算数
    assert.deepEqual([await said(), await count()], [true, 0], why); // 条还在，只是没有那一颗
  };
  /** 按条上那一颗，看开的是哪一块，再收起来。 */
  async function opens(title) {
    await h.click('.ca-chrome [data-id="panel"]');
    await until('开了一块', panelOpen);
    await until(`开的是「${title}」`, async () => (await h.each('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"][aria-selected="true"]')).join().includes(title));
    await h.click(h.IOS ? BUTTON : SHUT); // Mac 上在指的时候右上让开了
    await until('收起来了', async () => !(await panelOpen()));
  }
  const drawn = async () => (await h.each('.cds-tune-slider-track')).length > 0;
  /** 网页那块地方底边在哪；面板说的那一段（在网页里，框占满页面的上面，位置就是页面的）。 */
  const low = () => run("document.querySelector('.hp-page').getBoundingClientRect().bottom - window.__codaArtifacts.chrome.layout.get().covered.bottom");
  const quote = () => inside("(() => { const { top, bottom } = document.querySelector('#join p').getBoundingClientRect(); return { top, bottom }; })()");
  const frames = (n) => run(`new Promise((done) => { let left = ${n}; const next = () => ((left -= 1) > 0 ? requestAnimationFrame(next) : done(true)); requestAnimationFrame(next); })`);
  /**
   * 块先只有标题，里头晚画出来：标题时露着的那一段被后来的内容盖住。不从点按里打开（点按里 React 当场画完），把 React 排活用的那一条
   * 消息扣住，数够帧再放行。`meanwhile`：扣着的时候人做什么。回答放行前那一段在哪。
   */
  async function lateBlock(full, meanwhile) {
    await inside(`void scrollBy({ top: document.querySelector('#join p').getBoundingClientRect().bottom - ${full + 20}, behavior: 'instant' })`);
    await h.sleep(300);
    const before = await quote();
    await run(`(() => {
      const post = MessagePort.prototype.postMessage, held = [];
      MessagePort.prototype.postMessage = function (...args) { args[0] === null ? held.push(() => post.apply(this, args)) : post.apply(this, args); };
      window.__late = () => { MessagePort.prototype.postMessage = post; for (const go of held.splice(0)) go(); };
      window.__codaArtifacts.chrome.open('tune');
    })()`);
    try {
      await until('那一块开了', panelOpen);
      await frames(40);
      const bare = { drawn: await drawn(), low: await low(), ...(await quote()) };
      assert.ok(!bare.drawn && before.bottom > full && before.bottom <= bare.low, `场面没摆出来：整块画出来露到 ${full}，那一段在 ${before.top}～${before.bottom}，${JSON.stringify(bare)}`);
      assert.ok(Math.abs(bare.top - before.top) < 1, `只有标题时那一段露着，却挪了：${before.top} → ${bare.top}`);
      await meanwhile?.();
    } finally {
      await run('window.__late()');
    }
    await until('晚画的内容画出来了', drawn);
    return before;
  }
  /** 面板说的那一段整个露着。回答露到哪；没露着是 null。 */
  const showsQuote = async () => {
    const [now, bottom] = [await quote(), await low()];
    return now.top >= 0 && now.bottom <= bottom ? { ...now, low: bottom } : null;
  };
  return [
    {
      id: 'tune-late', title: '里头的内容画得晚：先只有标题时露着的那一段，画出来盖住了再带过去；这中间人在网页里按过就不带',
      async run() {
        await joinPanel();
        await openPanel();
        await until('画出来了', drawn);
        await frames(20);
        const full = await low();
        const shut = async () => {
          await h.click(h.IOS ? BUTTON : SHUT);
          await until('收起来了', async () => !(await panelOpen()));
          await frames(10);
        };
        await shut();
        const before = await lateBlock(full);
        let now;
        await until('', async () => {
          now = await quote();
          return now.top >= 0 && now.bottom <= (await low()) && now.top < before.top - 10;
        }).catch(async () => {
          await h.shot('晚画的没带过去');
          throw new Error(`内容晚画，那一段被盖住没带过去：${before.top} → ${now?.top}，露到 ${await low()}`);
        });
        await h.shot('晚画的带过去了');
        await shut();
        const stayed = await lateBlock(full, async () => {
          await h.press(6, 200);
          await h.sleep(200);
        });
        await frames(40);
        const last = await quote();
        assert.ok(Math.abs(last.top - stayed.top) < 1, `人按过了还带：${stayed.top} → ${last.top}`);
        return `${Math.round(before.top)} → ${Math.round(now.top)}，露到 ${Math.round(full)}`;
      },
    },
    {
      id: 'tune-source', title: '拨着控件点「来自批注：…」：那一段滚到眼前、闪一下，不用先采纳',
      async run() {
        const name = await joinPanel();
        const text = await h.disk(name);
        await openPanel();
        await slideTo(0.9);
        await until('卡片变了', async () => (await round()) > 30);
        await inside("void scrollTo({ top: 0, behavior: 'instant' })");
        await until('那一段滚走了', async () => !(await showsQuote()));
        await h.click('.cds-tune-from');
        // 旧的毛病是等满 8 秒也不滚：这里的时限要比它短。
        await until('那一处闪一下', () => run("(__rig.sent.marks?.marks ?? []).some((mark) => mark.tone === 'flash')"), 5000);
        await h.shot('拨着点来自批注');
        // 面板还开着的（地方够宽），画面就该还是试着的那一份：这才是要试的场面。窄的点下去就收了面板，换 --size=1200x800 试。
        const [stays, tried] = [await panelOpen(), await run(`${DESK}.page.shown().trial`)];
        if (stays) assert.ok(tried, '面板开着，画面却不是试着的那一份');
        const now = await until('那一段到了眼前', showsQuote, 5000);
        assert.equal(await h.disk(name), text, '文件没动');
        return `停在 ${Math.round(now.top)}～${Math.round(now.bottom)}，露到 ${Math.round(now.low)}；面板${stays ? '还开着，画面是试着的' : '点下去就收了'}`;
      },
    },
    {
      id: 'tune-bars', title: '顶上要一直挂着的那一条只占内容那一半：右边开着调整面板时到它的左沿为止，两边都点得到',
      async run() {
        await offered();
        return barsBeside({ ...h, ev: run, shot: () => h.shot('顶上那一条和调整') }, { open: openPanel, shut: () => h.click(SHUT) });
      },
    },
    {
      id: 'tune-past', title: '正看着旧版本时点「调整」：等现在的那一份换上来再带，要调的在眼前',
      async run() {
        const name = await h.open();
        const first = await h.disk(name);
        // 多出高高的一段：编号错开，网页要整页重来，要调的那一段也远远地在下面。
        await h.agent(name, '<section id="plan">', '<div style="height: 1800px"><p>路线</p><p>装备</p><p>天气</p></div>\n<section id="plan">');
        await h.showing(await h.disk(name));
        await h.artifact('propose', { file: name, at: '名额二十个', ...PANEL });
        await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
        const versions = () => run(`${DESK}.caps.history.list({ scope: 'all' }).then((all) => all.versions.map((one) => one.n).sort((a, b) => a - b))`);
        const [oldest] = await until('有两版', async () => { const all = await versions(); return all.length > 1 && all; }, 15_000);
        await run(`${DESK}.old.show(${oldest})`);
        await h.showing(first);
        await frames(30); // 看旧版本自己也会走到第一处不同，等它走完
        await inside("void scrollTo({ top: 0, behavior: 'instant' })");
        // 整页重来要的内容先扣着，数够帧再放行：那时外框早让好了地方，画面还是旧版本。
        let release;
        const gate = new Promise((done) => { release = done; });
        h.net.before = async () => (await gate, null);
        try {
          await run('void delete __rig.sent.reveal');
          await openPanel();
          await until('画出来了', drawn);
          await frames(60);
          const [old, asked] = await run(`[${DESK}.page.shown()?.text === ${JSON.stringify(first)}, __rig.sent.reveal ?? null]`);
          assert.ok(old, '场面没摆出来：画面已经不是旧版本');
          await h.shot('旧版本上点开调整');
          assert.equal(asked, null, '对着旧版本就叫它滚了');
        } finally {
          h.net.before = async () => null;
          release();
        }
        await h.showing(await h.disk(name));
        const now = await until('要调的在眼前', showsQuote, 5000);
        await h.shot('从旧版本过来带到了');
        return `停在 ${Math.round(now.top)}～${Math.round(now.bottom)}，露到 ${Math.round(now.low)}`;
      },
    },
    {
      id: 'tune-past-late', title: '正看着旧版本时点「调整」，网页的内容又到得晚：带到要调的那一段以后，内容到齐也不被拉回原来滚到的地方',
      async run() {
        const LATE = "<script>setTimeout(() => { const more = document.createElement('div'); more.id = 'more'; more.style.height = '3000px'; document.body.append(more); }, 1500)</script>";
        const name = await h.open(samplePage({ more: LATE }));
        const first = await h.disk(name);
        await h.agent(name, '<section id="plan">', '<p>路线</p>\n<section id="plan">'); // 编号错开，网页要整页重来
        await h.showing(await h.disk(name));
        await h.artifact('propose', { file: name, at: '名额二十个', ...PANEL });
        await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
        const more = () => inside("Boolean(document.querySelector('#more'))");
        await run(`${DESK}.caps.history.list({ scope: 'all' }).then((all) => ${DESK}.old.show(Math.min(...all.versions.map((one) => one.n))))`);
        await h.showing(first);
        await until('旧版本的内容到齐', more);
        await frames(30);
        await inside("void scrollTo({ top: 2600, behavior: 'instant' })");
        await until('旧版本滚到了底下', () => inside('scrollY > 1500'));
        await openPanel();
        await h.showing(await h.disk(name));
        await until('要调的在眼前', showsQuote, 5000);
        assert.equal(await more(), false, '场面没摆出来：带到以前内容就到齐了');
        await until('内容到齐', more);
        await frames(60);
        const now = await showsQuote();
        assert.ok(now, `被拉走了：现在滚在 ${await inside('scrollY')}`);
        return `停在 ${Math.round(now.top)}～${Math.round(now.bottom)}`;
      },
    },
    {
      id: 'tune-drag', title: '开面板拖着看：卡片当场变圆，文件不动，网页不重来、点过的还在',
      async run() {
        const name = await offered();
        const text = await h.disk(name);
        await inside('void (window.mine = 1)');
        await openPanel();
        await slideTo(0.9);
        const now = await until('卡片变了', async () => { const px = await round(); return px > 30 && px; });
        assert.equal(await inside('window.mine'), 1, '网页重来过');
        assert.equal(await h.disk(name), text);
        // 停右边以后网页不到 640 宽就停下面：面板宽 280。
        const side = h.width - 280 >= 640 ? 'right' : 'bottom';
        assert.equal(await dock(), side, '面板停的那一边');
        await h.shot(side === 'right' ? '拖着停右边' : '拖着停下面');
        await slideTo(0.4);
        await until('接着跟着变', async () => (await round()) === 16);
        return `圆角 16 → ${now} → 16`;
      },
    },
    {
      id: 'tune-outline', title: '描出动了哪几处：停在选项上（iPhone 点一下）、停在名字上；描的是框里现在选中的那几样；移开、到点就收，网页不重来',
      async run() {
        const name = await h.open();
        const text = await h.disk(name);
        await h.artifact('propose', { file: name, at: '立即报名', say: '试试', title: '卡片样子', controls: [
          { id: 'round', kind: 'choice', label: '圆角', options: ['16px', '30px'].map((value) => ({ value, label: value })), value: '16px' },
          { id: 'main', kind: 'choice', label: '主色', options: [{ value: '#2f6f4f', label: '绿' }, { value: '#7a3b00', label: '棕' }], value: '#2f6f4f' },
        ], compute: `(inputs, artifact, kit) => [kit.set('.card', 'border-radius', inputs.round), kit.set(':root', '--main', inputs.main)]` });
        await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
        await inside('void (window.mine = 1)');
        await openPanel();
        /** 叫框里描的：颜色那一类，和按编号找回来是哪一样。 */
        const rings = async () => {
          const marks = await run("(__rig.sent.marks?.marks ?? []).filter((mark) => mark.tone?.startsWith('tuned')).map((mark) => [mark.tone, mark.at.n])");
          return Promise.all(marks.map(async ([tone, n]) => [tone, await inside(`(() => { const el = document.querySelector('[data-coda-n="${n}"]'); return el && (el.id || el.className || el.localName + ' ' + el.textContent); })()`)]));
        };
        const go = async (selector, label) => {
          if (h.IOS) return h.click(selector, label);
          const spot = await until(`找到「${label}」`, async () => (await h.each(selector, '(node) => { const r = node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, text: node.textContent }; }')).find((one) => one.text.includes(label)));
          return h.act({ type: 'move', x: spot.x, y: spot.y });
        };
        const shows = async (what, wanted) => {
          let now;
          await until(what, async () => JSON.stringify(now = await rings()) === JSON.stringify(wanted), 5000).catch(() => { throw new Error(`${what}：${JSON.stringify(now)}`); });
        };
        const flash = h.IOS ? '-flash' : '';
        const cards = (tone) => [0, 1, 2].map(() => [`${tone}${flash}`, 'card']);
        await go('.cds-tune-segment', '30px');
        await shows('描三张卡片', cards('tuned-changed'));
        assert.equal(await round(), 30, '画面先变了');
        await h.shot('描三张卡片');
        if (h.IOS) await shows('到点收了', []);
        await go('.cds-tune-segment', '棕');
        await shows('变量：描用到它的', [[`tuned-changed${flash}`, 'b 松果营地'], [`tuned-changed${flash}`, 'cta']]);
        if (h.IOS) await shows('到点收了', []);
        await go('.cds-tune-name', '圆角');
        await shows('名字管着三张卡片', cards('tuned-governed'));
        await h.shot('名字管着三张卡片');
        if (!h.IOS) await h.act({ type: 'move', x: 5, y: 5 });
        await shows('收了', []);
        assert.deepEqual([await inside('window.mine'), await h.disk(name)], [1, text], '网页没重来，文件没动');
      },
    },
    {
      id: 'tune-trouble', title: '拨完当场提醒：页面比屏幕宽了、有字被切掉了各说一句，点「看看」露出来描一下；放回去就没；本来就切着的不说',
      async run() {
        const name = await h.open();
        await h.artifact('propose', { file: name, at: '立即报名', say: '试试', title: '卡片大小', controls: [
          { id: 'wide', kind: 'choice', label: '宽', options: [{ value: 'auto', label: '原样' }, { value: '1800px', label: '很宽' }], value: 'auto' },
          { id: 'low', kind: 'choice', label: '高', options: [{ value: 'none', label: '不限' }, { value: '30px', label: '压扁' }], value: 'none' },
        ], compute: `(inputs, artifact, kit) => [
          ...(inputs.wide === 'auto' ? [] : [kit.set('.card', 'width', inputs.wide)]),
          ...(inputs.low === 'none' ? [] : [kit.set('.card', 'height', inputs.low), kit.set('.card', 'overflow', 'hidden')]),
        ].flat()` });
        await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
        await inside('void (window.mine = 1)');
        await openPanel();
        const line = async () => (await h.each('.cds-tune-trouble', '(node) => node.querySelector("span")?.textContent ?? ""')).join('');
        const says = async (wanted) => {
          let now;
          await until(wanted || '没有提醒', async () => (now = await line()) === wanted, 5000).catch(() => { throw new Error(`「${wanted}」：${now}`); });
        };
        const ringed = () => run("(__rig.sent.marks?.marks ?? []).filter((mark) => mark.tone === 'tuned-changed-flash').map((mark) => mark.at.n)");
        const classOf = (n) => inside(`document.querySelector('[data-coda-n="${n}"]')?.className`);
        await h.click('.cds-tune-segment', '很宽');
        await says('这样拨，页面比屏幕宽了');
        await h.shot('页面比屏幕宽了');
        await h.click('.cds-tune-link', '看看');
        const [n] = await until('描一下', async () => { const at = await ringed(); return at.length > 0 && at; });
        assert.equal(await classOf(n), 'card');
        await h.click('.cds-tune-segment', '原样');
        await says('');
        await h.click('.cds-tune-segment', '压扁');
        await until('字被切掉了', async () => (await line()).startsWith('这样拨，有字被切掉了'));
        await h.click('.cds-tune-segment', '不限');
        await says('');
        assert.equal(await inside('window.mine'), 1, '网页没重来');
      },
    },
    {
      id: 'tune-adopt', title: '采纳：写进去的就是看到的那一份，画面不重来',
      async run() {
        const name = await offered();
        await inside('void (window.mine = 1)');
        await openPanel();
        await slideTo(0.9);
        const px = await until('卡片变了', async () => { const px = await round(); return px > 30 && px; });
        await h.click('.cds-tune-button', '采纳'); // 面板画在影子树里
        await until('写进去了', async () => (await h.disk(name)).includes(`border-radius: ${px}px`));
        await h.showing(await h.disk(name));
        assert.deepEqual(await inside('[window.mine, parseFloat(getComputedStyle(document.querySelector(".card")).borderTopLeftRadius)]'), [1, px]);
        await h.shot('采纳以后');
      },
    },
    {
      id: 'tune-race', title: '点了「采纳」、还没交出去，助手先改了同一条声明：不盖它，说一句，画面照新的重算，再点一次才写',
      async run() {
        const name = await offered();
        await openPanel();
        await until('画出来了', drawn);
        const theirs = (await h.disk(name)).replace('border-radius: 16px', 'border-radius: 20px'); // 助手写完先进模块，过一会儿才落到文件
        const commits = () => h.net.paths.filter((path) => path.endsWith('/commit')).length;
        const words = () => h.each('.cds-tune-button', '(node) => node.disabled ? null : node.innerText');
        const already = commits();
        // 网页里没有人自己没存完的字，交之前等的是画面跟上：扣住叫画面换的那几句（只等 2 秒，助手得在这之内写完）。
        await run(`(() => {
          const post = MessagePort.prototype.postMessage, held = [];
          MessagePort.prototype.postMessage = function (...args) { args[0]?.inside?.kind === 'patch' ? held.push(() => post.apply(this, args)) : post.apply(this, args); };
          window.__patches = { count: () => held.length, go: () => { MessagePort.prototype.postMessage = post; for (const go of held.splice(0)) go(); } };
        })()`);
        try {
          await slideTo(0.9);
          await until('画面还没跟上，「采纳」点得了', async () => (await run('window.__patches.count()')) > 0 && (await words()).includes('采纳'));
          await h.click('.cds-tune-button', '采纳');
          await h.agent(name, 'border-radius: 16px', 'border-radius: 20px');
          await until('这一页听到了', () => run(`${DESK}.page.file().text === ${JSON.stringify(theirs)}`));
          assert.deepEqual([await round(), commits() - already], [16, 0], '场面没摆出来：还没放行就换了画面，或者交出去了');
        } finally {
          await run('window.__patches.go()');
        }
        await until('说网页刚变了', async () => (await h.each('.cds-tune-block-note')).join().includes('网页刚变了，效果已经重画，再看一眼'));
        const px = await until('照新的重画了，又点得了', async () => { const px = await round(); return px > 30 && (await words()).includes('采纳') && px; });
        await until('文件里是助手写的那一份', async () => (await h.disk(name)) === theirs);
        assert.equal(commits() - already, 0, '盖掉了助手的');
        await h.shot('助手先改了同一处');
        await h.click('.cds-tune-button', '采纳');
        await until('再点一次写进去了', async () => (await h.disk(name)) === theirs.replace('border-radius: 20px', `border-radius: ${px}px`));
        assert.equal(commits() - already, 1);
      },
    },
    {
      id: 'tune-mark', title: '眼睛闭着：指的时候能调的那一样角上有小滑杆，点它开那一块；平时没有',
      async run() {
        await joinPanel();
        await setEye(true);
        await noMark('眼睛闭着、没在指，那儿没有标记');
        await h.click('.ca-chrome [data-id="point"]');
        await until('在指了', () => run(`${DESK}.pointing.get().on`));
        const spot = await corner();
        await h.sleep(300);
        await h.shot('角上的标记');
        await h.press(...spot);
        await until('点标记开了那一块', panelOpen);
      },
    },
    {
      id: 'tune-eye', title: '角上的小滑杆跟着眼睛：睁着看得见、点得开；闭上就没有；整页的面板角上什么都不画',
      async run() {
        const name = await joinPanel();
        await setEye(true);
        await noMark('眼睛闭着，角上没有滑杆');
        const drawn = () => run('(__rig.sent.marks?.marks ?? []).map((mark) => mark.look)');
        try {
          await setEye(false);
          await h.sleep(300);
          await h.shot('睁着眼的角上');
          await h.press(...(await corner()));
          await until('点标记开了那一块', panelOpen);
          await h.click(BUTTON);
          await until('收起来了', async () => !(await panelOpen()));
          // 管整个网页的面板：眼睛开着、正在指，角上的气泡和滑杆都不画；从右上的「调整」进
          const whole = await h.open();
          await h.artifact('propose', { file: whole, at: '<body>', ...PANEL });
          await until('右上有「调整」', () => run(`Boolean(document.querySelector('${BUTTON}')?.getClientRects().length)`));
          await h.sleep(600);
          assert.deepEqual([await eyeShut(), await drawn(), await h.each('.ca-chrome [data-id="marks"]')], [false, [], []], '整页的面板：眼睛开着也什么都不画，眼睛那一颗也不用摆');
          await h.click('.ca-chrome [data-id="point"]');
          await until('在指了', () => run(`${DESK}.pointing.get().on`));
          await h.sleep(600);
          assert.deepEqual(await drawn(), [], '指的时候也不画');
          await h.shot('整页的面板不画角标');
          await h.click('.ca-chrome [data-id="point"]');
          await openPanel();
          await h.click(BUTTON);
          await until('收起来了', async () => !(await panelOpen()));
        } finally {
          await h.go(name); // 整页那一份没有眼睛可点
          await setEye(true);
        }
        await inside("void document.getElementById('join').scrollIntoView({ block: 'center', behavior: 'instant' })");
        await noMark('眼睛又闭上，滑杆跟着没了');
      },
    },
    {
      id: 'tune-nest', title: '选中的和面板管的套着就给滑杆：外面一圈、里面一块都算，整页的不算；挪出去了就没有',
      async run() {
        const name = await h.open();
        const card = '<div class="card"><h3>两天一夜</h3><p>营地、晚餐和篝火</p></div>';
        for (const [title, at] of [['整页', '<body>'], ['报名', '名额二十个'], ['卡片', card], ['步道', '午餐和一段步道']]) await h.artifact('propose', { file: name, at, ...PANEL, title });
        await until('四块都到了', () => run(`document.querySelector('${BUTTON} .cc-count')?.textContent === '4'`));
        const bigger = () => h.click('.ca-chrome [data-id="bigger"]');
        await pointAt();
        await choose('#join h2', 0, WORDS);
        await slider(false, '旁边的标题：整页的面板不算套着它');
        await bigger();
        await slider(true, '大一圈到整节，里面有一块');
        await opens('报名');
        await choose('#map', 0);
        await slider(true, '链接在那一段里');
        await opens('报名');
        await choose('.card p', 0, WORDS);
        await slider(true, '卡片里的一段字');
        await opens('卡片');
        await choose('.card h3', 1, WORDS);
        await slider(false, '另一张卡片的标题，和谁都不套着');
        await bigger();
        await slider(true, '大一圈到卡片，里面有一块');
        await h.shot('套着的也有滑杆');
        await opens('步道');
        // 助手把那段字挪出了卡片：还选着卡片，滑杆没了
        const text = await h.disk(name);
        const next = text.replace('<p>午餐和一段步道</p></div>', '</div>').replace('<section id="plan">', '<p>午餐和一段步道</p>\n<section id="plan">');
        assert.notEqual(next, text);
        await h.write(name, next);
        await h.showing(next);
        await slider(false, '挪出去了，滑杆跟着没了');
      },
    },
    {
      id: 'tune-bar', title: '选中归某块面板管的一样，贴身条最前面是一颗滑杆（面板后到也出得来）；批注里的小卡片也开得了',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('#join p', 0, WORDS);
        await until('条出来了', async () => (await bar()).length > 0 || (await h.each('.ca-chrome button', '(node) => node.innerText')).includes('说一句'));
        assert.equal((await h.each('.ca-chrome [data-id="panel"]')).length, 0, '没有面板的一样没有滑杆');
        await h.artifact('propose', { file: name, at: '名额二十个', say: '拖一下看看', ...PANEL });
        await until('滑杆出来了', async () => (await h.each('.ca-chrome [data-id="panel"]')).length === 1);
        await h.shot('贴着的条');
        // 助手改了那几个字：条上那一颗还在、开的还是这一块
        const next = (await h.disk(name)).replace('名额二十个', '名额三十个');
        await h.write(name, next);
        await h.showing(next);
        await h.sleep(600);
        await until('滑杆还在', async () => (await h.each('.ca-chrome [data-id="panel"]')).length === 1);
        await h.click('.ca-chrome [data-id="panel"]');
        await until('开了那一块', panelOpen);
        await h.click(h.IOS ? BUTTON : SHUT);
        await until('收起来了', async () => !(await panelOpen()));
        if ((await run(`${DESK}.pointing.get().on`))) await h.click('.ca-chrome [data-id="point"]');
        await run(`${store}.setActive(${store}.threads[0].id)`);
        await until('批注里有小卡片', async () => (await h.each('[data-comment-panel]')).length === 1);
        await h.click('[data-comment-panel]');
        await until('点小卡片开了那一块', panelOpen);
      },
    },
    {
      id: 'tune-two', title: '两块面板：切过去，上一块的效果收掉、拨到的还记着',
      async run() {
        const name = await h.open();
        await h.artifact('propose', { file: name, at: '立即报名', ...PANEL });
        await h.artifact('propose', { file: name, at: '名额二十个', ...PANEL, title: '另一块' });
        await until('两块都到了', () => run(`document.querySelector('${BUTTON} .cc-count')?.textContent === '2'`));
        await openPanel();
        const tabs = () => h.each('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]');
        await until('两页', async () => (await tabs()).length === 2);
        await slideTo(0.9);
        const px = await until('卡片变了', async () => { const px = await round(); return px > 30 && px; });
        const other = (await run(`[...document.querySelectorAll('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]')].find((one) => one.getAttribute('aria-selected') !== 'true').textContent`));
        await h.click('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]', other);
        await until('上一块的效果收掉', async () => (await round()) === 16);
        const first = (await run(`[...document.querySelectorAll('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]')].find((one) => one.getAttribute('aria-selected') !== 'true').textContent`));
        await h.click('.ca-chrome [data-block="tune"] .cc-tabs [role="tab"]', first);
        await until('回来还是拨到的那一档', async () => (await round()) === px);
      },
    },
    {
      id: 'tune-wish', title: '没有面板时写一句想怎么调：发给助手，附注里说人想要一块面板',
      async run() {
        const name = await h.open();
        const before = h.told.length;
        await h.click(BUTTON);
        await h.click('.cds-tune-wish');
        await h.type('卡片疏一点');
        await h.click('.cds-tune-button', '发送');
        await until('交到了', () => h.told.length > before);
        const [session, words] = h.told.at(-1);
        assert.match(await h.learnt(name, words, session), /人想要一块能自己调的面板/);
      },
    },
    {
      id: 'tune-wish-once', title: '想怎么调的那句写下了、回答丢了：字还在，再点一次还是那一条，信只有一封',
      async run() {
        const name = await h.open();
        await h.click(BUTTON);
        await h.click('.cds-tune-wish');
        await h.type('卡片密一点');
        const count = async () => (await h.artifact('threads', { file: name })).threads.length;
        const told = h.told.length;
        h.net.lose = /\/comments\/create$/;
        await h.click('.cds-tune-button', '发送');
        await until('说没发出去', async () => (await h.each('.cds-tune-problem')).includes('没发出去，再试一次'));
        assert.deepEqual([h.net.lose, h.told.length, await count()], [null, told, 1]);
        await h.click('.cds-tune-button', '发送');
        await until('交到了', () => h.told.length > told);
        await until('框空了', async () => (await h.each('.cds-tune-wish', '(node) => node.value'))[0] === '');
        assert.deepEqual([h.told.length, await count()], [told + 1, 1]);
      },
    },
  ];
}
