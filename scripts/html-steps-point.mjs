// 指一处、留话、标记、全部批注（vendor 的 html-editor：pointing.ts、remarks.ts、spot.ts）。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { sameComposer } from './composer-shape.mjs';
import { talking } from './html-talking.mjs';
import { foot, strip } from './words-page.mjs';

export function steps(h) {
  const { run, inside, until, click, touch, sleep, DESK, IOS, WEBKIT } = h;
  const { store, WORDS, POINT, picked, pointAt, choose, field, say, threads, saved, card, notes, pressMark, openId, fromStrip, seenDone } = talking(h);
  const cardBox = () => h.each('[data-comment-card]', '(n) => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }').then((all) => all[0] ?? null);

  return [
    {
      id: 'point', title: '指一处：打开以前点按归网页；打开以后网页收不到，指中就描上；Esc 先放下，再还回去',
      async run() {
        await h.open();
        const said = () => inside("document.getElementById('cta').textContent");
        await pointAt();
        assert.equal(await run("document.querySelector('.hp-page').hasAttribute('data-pointing')"), true, '四周那圈边');
        await h.shot('在指');
        await choose('#cta');
        assert.equal(await said(), '立即报名', '按钮没被按下');
        assert.deepEqual(await picked(), { on: true, picked: { up: 0, more: true, words: null, label: '按钮「立即报名」' } });
        await until('贴着它的条', async () => (await h.each('[data-id="bigger"], [data-id="smaller"], [data-id="say"]')).join() === '大一圈,说一句');
        const spot = await run(`${DESK}.page.selected()`);
        const button = await h.spotOf('#cta');
        assert.ok(Math.abs(spot.x - button.left) < 2 && Math.abs(spot.width - button.width) < 2, '描的就是这颗按钮');
        await choose('.card h3', 1, WORDS);
        assert.equal((await picked()).picked.label, '标题「只待一天」', '接着指下一处，不用再点一次');
        await h.key('Escape');
        await until('放下了', async () => (await picked()).picked === null);
        assert.equal((await picked()).on, true);
        await h.key('Escape');
        await until('还给网页了', async () => !(await picked()).on);
        assert.equal(await run("document.querySelector('.hp-page').hasAttribute('data-pointing')"), false);
        await touch('#cta');
        await until('又是在用网页', async () => (await said()) === '已经报名');
        // 开着的层：点在网页里也算点旁边，在用、在指都一样。
        const layer = () => run("document.querySelectorAll('.ca-chrome [data-layer]').length");
        for (const on of IOS ? [false, true] : [false]) { // Mac 上在指的时候左上让开了
          await click('.ca-chrome [data-opens="name"]');
          await until('名字那一层开着', async () => (await layer()) === 1);
          // 前面几步开过的都列在名单里，那一层就高了：只留眼前这份。
          await run("document.querySelectorAll('.ca-chrome .cc-opened:not(:has([aria-current])) .cc-off').forEach((one) => one.click())");
          await until('名单收起来了', async () => (await run("document.querySelectorAll('.ca-chrome .cc-opened').length")) === 0);
          await (on ? choose('.card p', 2, WORDS) : touch('.card p', 2, WORDS)); // 左上那一层盖不到的地方
          await until('收掉了', async () => (await layer()) === 0);
          if (IOS && !on) await pointAt();
        }
        if (!IOS) await pointAt();
        await click(POINT);
        assert.equal((await picked()).on, false, '再点那颗也是还回去');
      },
    },
    {
      id: 'rings', title: '大一圈、小一圈：描的跟着换，到整页为止；Mac 上点过网页以后上下键照样管用',
      async run() {
        await h.open();
        await pointAt();
        await choose('.card p', 0, WORDS);
        const up = () => run(`${DESK}.pointing.get().picked.up`);
        await click('.ca-chrome button', '大一圈');
        await until('一圈', async () => (await up()) === 1);
        const outer = await h.spotOf('.card', 0);
        await until('描着那张卡片', async () => { const one = await run(`${DESK}.page.selected()`); return one && Math.abs(one.width - outer.width) < 2; });
        await click('.ca-chrome button', '小一圈');
        await until('回到原来那一样', async () => (await up()) === 0 && (await picked()).picked.label === '段落「营地、晚餐和篝火」');
        if (!IOS) {
          for (let i = 0; i < 6; i += 1) await h.key('ArrowUp');
          await until('到整页了', async () => { const { picked: one } = await picked(); return !one.more && one.label === '整页'; });
          await h.key('ArrowDown');
          await until('退回一圈', async () => (await picked()).picked.more);
        }
      },
    },
    {
      id: 'talk', title: '留一句：标题说得出是哪一处，留完还在指；交出去小条说着它，做完看过才画标记；标记平时藏着，点得开；全部批注里点一条带人过去',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('.card h3', 2, WORDS);
        await click('.ca-chrome button', '说一句');
        await until('留话框', async () => (await field()) === '');
        assert.match((await card()).join(), /标题「带上孩子」/);
        const same = (state) => sameComposer(run, `网页 ${IOS ? 'iPhone' : WEBKIT ? 'WebKit' : 'Mac'} ${state}`);
        await same('空的');
        await h.type('这里写几岁能来');
        await same('写了字');
        await h.shot('留话');
        const before = h.told.length;
        await click('button', '发给助手');
        const [one] = await saved(1);
        assert.deepEqual([one.text, one.where, one.sure], ['这里写几岁能来', '标题「带上孩子」', 'exact']);
        await until('助手收到了', () => h.told.length > before);
        assert.deepEqual([await openId(), await picked()], [null, { on: true, picked: null }], '不停在刚写的那条上，还在指');
        await fromStrip(one.id);
        await seenDone(name, one.id, '写上了。');
        await until('气泡挂上了', () => run("window.__codaArtifacts.chrome.state.get().layer === 'near'"));
        await pressMark('.card h3', 2);
        await until('点标记收起', async () => (await openId()) === null);
        await pressMark('.card h3', 2);
        await until('标记点得开', async () => (await openId()) === one.id);
        await until('气泡里是那句话', async () => /这里写几岁能来/.test((await card()).join()));
        // 开着时点它自己的标记是收起（等气泡挂上再点：早了没有层可收，点按自己就收了）。
        await until('气泡挂上了', () => run("window.__codaArtifacts.chrome.state.get().layer === 'near'"));
        await pressMark('.card h3', 2);
        await until('点开着的那条自己的标记：收起', async () => (await openId()) === null);
        await pressMark('.card h3', 2);
        await until('再点又开', async () => (await openId()) === one.id);
        await h.key('Escape');
        await until('先收气泡', async () => (await openId()) === null && (await picked()).on);
        await h.key('Escape');
        await until('再不指', async () => !(await picked()).on);
        await pressMark('.card h3', 2);
        await sleep(200);
        assert.equal(await openId(), null, '不在指，标记默认藏着');
        await click('.ca-chrome button', '显示批注标记');
        await pressMark('.card h3', 2);
        await until('眼睛睁开就看得见', async () => (await openId()) === one.id);
        if (!IOS) {
          await h.key('Escape');
          await until('不在指，Esc 也收得了气泡', async () => (await openId()) === null);
          await pressMark('.card h3', 2);
          await until('再打开', async () => (await openId()) === one.id);
        }
        await until('气泡挂上了', () => run("window.__codaArtifacts.chrome.state.get().layer === 'near'")); // 开着那一条比画出来早几帧，太早点旁边会落空
        await touch('.card p', 0);
        await until('点网页的别处也收', async () => (await openId()) === null);
        await click('.ca-chrome button', '批注标记');
        await inside("void scrollTo({ top: 0, behavior: 'instant' })");
        await click('.ca-chrome [data-id="comments"]');
        await until('全部批注', async () => (await h.each('[data-comment-row]')).length === 1);
        assert.deepEqual(await h.each('[data-comment-row] .cds-talk-row-where'), ['标题「带上孩子」']);
        await h.shot('全部批注');
        await inside("void scrollTo({ top: 9999, behavior: 'instant' })");
        await click('[data-comment-row]');
        await until('开着那一条', async () => (await openId()) === one.id && (await card()).length > 0);
        await until('带到眼前了', () => inside("(() => { const r = document.querySelectorAll('.card h3')[2].getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()"));
        await run(`void ${store}.setListOpen(false)`);
      },
    },
    {
      id: 'blank', title: '空处：落一个点，说是哪一节的；标记画在同样的比例处，那里来了东西就点不着原来的空处',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('#join', 0, { fx: 0.7, fy: 0.75 });
        assert.equal((await picked()).picked.label, '「报名」这一节的空白处');
        await sleep(200);
        await h.shot('空处');
        await say('这里放一张地图');
        const [one] = await saved(1);
        assert.equal(one.where, '「报名」这一节的空白处');
        const press = async () => {
          const spot = await h.spotOf('#join');
          await sleep(200);
          await h.press(spot.left + spot.width * 0.7, spot.top + spot.height * 0.75);
        };
        await press();
        await until('标记就在那一点上', async () => (await openId()) === one.id);
        await h.key('Escape');
        await until('只收气泡', async () => (await openId()) === null);
        assert.equal((await picked()).on, true, '一下只放一样');
        await inside("void (document.getElementById('join').style.height = '700px')");
        await press();
        await until('高了一倍，还在同样的比例处', async () => (await openId()) === one.id);
        await h.key('Escape');
        await h.agent(name, '名额二十个，满了就不再收。', '名额三十个，满了就不再收。');
        await until('改了别的字，还说得准', async () => (await threads())[0].sure === 'exact');
      },
    },
    {
      id: 'words', title: '几个字：先点中那一段再在它的字上拖着选（手指长按），贴着它们说一句；叫那几个字，中间隔着标签也不露出来',
      async run() {
        await h.open();
        await pointAt();
        const at = await h.spotOf('header p b');
        if (IOS) await h.act({ type: 'hold', x: at.x, y: at.y });
        else await choose('header p', 0, WORDS); // 没点中过的，拖一下是框选
        if (!IOS) await h.act({ type: 'drag', x: at.left - 30, y: at.y, toX: at.left + at.width + 14, toY: at.y });
        await until('选上了几个字', async () => (await picked()).picked?.words, 5000).catch((error) => { if (!IOS) throw error; });
        const { picked: few } = await picked();
        if (IOS && !few) return '无头的 Chrome 长按不出系统的选字，只在真机上看得到';
        assert.match(few.words, IOS ? /./ : /周日下午回/);
        assert.ok(!few.label.includes('<') && few.label.includes('下午'), few.label);
        const spot = await until('贴着那几个字', () => run("(() => { const at = document.querySelector('.ca-chrome [data-id=\"say\"]')?.getBoundingClientRect(); return at?.width ? { x: at.x, y: at.y } : null; })()"));
        assert.ok(Math.abs(spot.y - at.y) < 120 && spot.x > at.left - 220 && spot.x < at.left + 260, `${JSON.stringify([spot, at])}`);
        await h.shot('几个字');
        await say('改成傍晚');
        const [one] = await saved(1);
        assert.equal(one.where, few.label);
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        await until('开着那一条', async () => (await card()).length === 1);
        await choose('h1', 0, WORDS);
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        await until('又开着那一条', async () => (await card()).length === 1);
        await choose('h1', 0, WORDS); // 开了那一条，手上选着的就放下了：重新点中，才从它的字上拖着选
        const head = await h.spotOf('h1');
        await h.act({ type: 'drag', x: head.left + 4, y: head.y, toX: head.left + 90, toY: head.y });
        await until('又选了几个字，气泡收着', async () => (await picked()).picked?.words && (await openId()) === null);
      },
    },
    ...(!IOS ? [] : [{
      // 手指长按选的字，框里现在不报给外面（那只手把手指的事件都拦下了，听不到「人刚碰过」）；报得来的是触控板拖着选的。先这么选上，两头再由这里改。
      id: 'words-press', title: '手指的设备上网页里选着字：条在屏幕底下，改两头不挪；按下去以后系统先放掉选区再松手，说一句、再指一处照样是那几个字；放下了底边原样回来',
      async run() {
        const bad = [];
        const words = (from, to) => inside(`(() => { const p = document.querySelector('header p'), text = document.createTreeWalker(p, 4), at = (n) => { text.currentNode = p; for (let one; (one = text.nextNode()); n -= one.length) if (n <= one.length) return [one, n]; }; getSelection().setBaseAndExtent(...at(${from}), ...at(${to})); return String(getSelection()); })()`);
        const told = (some) => until(`外面知道选着「${some}」`, async () => { const { picked: now } = await picked(); if (now?.words !== some.replace(/\s+/g, ' ').trim()) throw new Error(JSON.stringify(now)); return true; });
        for (const id of ['say', 'again']) {
          await h.open();
          await pointAt();
          const before = await run(foot);
          await choose('header p', 0, WORDS);
          assert.equal((await run(strip())).low, false, '点一下指中的，照旧贴着');
          const row = await h.spotOf('header p');
          const drag = async () => {
            await h.act({ type: 'drag', x: row.left + 3, y: row.top + 12, toX: row.left + 90, toY: row.top + 12 });
            await until('选上了几个字', async () => (await picked()).picked?.words);
          };
          await drag();
          await inside('getSelection().removeAllRanges()');
          await until('放下了底边原样回来', async () => (await run(foot)) === before);
          await choose('header p', 0, WORDS);
          await drag();
          await told(await words(0, 6));
          const on = await until(`${id} 在`, () => run(strip(id)));
          if (!on.low) bad.push(`${id}：贴着字，在 ${on.box[1]}`);
          for (const [from, to] of [[0, 9], [3, 9], [9, 2]]) {
            await told(await words(from, to));
            const now = await run(strip(id));
            if (String(now?.box) !== String(on.box)) bad.push(`${id}：改两头时从 ${on.box} 到 ${now?.box}`);
          }
          if (id === 'say') await h.shot('words-html');
          const [some, stood, at] = [(await picked()).picked.words, await run(foot), await run(strip(id))];
          if (!at) { bad.push(`${id}：改过两头就没有了`); continue; }
          await h.act({ type: 'touch', how: 'touchStart', points: [[at.x, at.y]] });
          await inside('getSelection().removeAllRanges()');
          await sleep(400); // 框里停住 0.2 秒才说
          if (at.low && (await run(foot)) !== stood) bad.push(`${id}：按着的时候底下换了，${stood} 到 ${await run(foot)}`);
          await h.act({ type: 'touch', how: 'touchEnd', points: [] });
          const got = id === 'say' ? async () => (await card()).join() : async () => (await run(`${DESK}.comments.picks.places().map(({ anchor }) => ${DESK}.page.tools.label(${DESK}.page.file().text, anchor)).join()`));
          await until(`${id} 办了`, async () => (await got()).includes(some), 3000).catch(async () => bad.push(`${id}：要的是「${some}」，办的是「${await got()}」`));
          await h.key('Escape');
          await h.key('Escape');
        }
        assert.deepEqual(bad, []);
      },
    }]),
    {
      id: 'few', title: '点开几个字的批注：描的是那几个字，不是整段；跟着滚、跟着改；字换掉了跟到换上的，删掉了描整段，都说「可能是这一处」',
      async run() {
        const name = await h.open();
        const change = async (from, to) => {
          const next = (await run(file)).replace(from, to);
          await h.write(name, next);
          await h.showing(next);
        };
        const WANT = '一条小溪。周六上午到，周日下午回';
        const file = `${DESK}.page.file().text`;
        // 选字各处不一样（无头的 Chrome 长按不出来），这里直接留在那几个字上；选出来的那条由 words 一步看。
        const n = Number(await inside("document.querySelector('header p').getAttribute('data-coda-n')"));
        await run(`(async (d) => { const { at } = await d.page.ring({ n: ${n} }, 0); await d.comments.create(d.page.tools.words(${file}, at, { text: ${JSON.stringify(WANT)}, before: '松林和', after: '。' }), '这句短一点'); })(${DESK})`);
        const [one] = await saved(1);
        assert.equal(one.where, `「${WANT}」`);
        /** 这几个字在网页里占多大；整段占多大。 */
        const area = (words) => inside(`(() => { const p = document.querySelector('header p'); const all = []; for (const walk = document.createTreeWalker(p, 4); walk.nextNode();) for (let i = 0; i < walk.currentNode.length; i += 1) all.push([walk.currentNode, i]); const from = p.textContent.indexOf(${JSON.stringify(words)}); if (from < 0) return null; const range = document.createRange(); range.setStart(...all[from]); const [node, i] = all[from + ${words.length} - 1]; range.setEnd(node, i + 1); const { x, y, width, height } = range.getBoundingClientRect(); return { x, y, width, height, all: p.getBoundingClientRect().height, rows: new Set([...range.getClientRects()].map((one) => Math.round(one.bottom / 8))).size }; })()`);
        const drawn = () => run(`${DESK}.page.selected()`);
        const base = await run("(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())");
        const onWords = (words) => until(`描在「${words}」上`, async () => {
          const [got, want] = [await drawn(), await area(words)];
          return got && want && Math.abs(got.x - base.x - want.x) < 2 && Math.abs(got.y - base.y - want.y) < 2 && Math.abs(got.width - want.width) < 2 && Math.abs(got.height - want.height) < 2;
        });
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        await onWords(WANT);
        if (IOS) assert.ok((await area(WANT)).rows > 1, '手机上这几个字跨行');
        await until('气泡开着', async () => (await card()).length === 1);
        await h.shot('描着几个字');
        await inside('scrollBy(0, 30)');
        await onWords(WANT);
        await change('周日<b>下午</b>回', '周日<b>傍晚</b>回');
        await onWords(WANT.replace('下午', '傍晚'));
        await change('一条小溪。周六上午到，周日<b>傍晚</b>回', '还有别的');
        await onWords('还有别的。'); // 换掉的那半句自己带着句号，比出来的把后面的句号也算上
        const unsure = async () => /likely|guess/.test((await threads())[0].sure);
        await until('整个换掉的，说可能是换上的那几个字', unsure);
        await change('松林和还有别的', '松林');
        await until('描整段', async () => { const [got, tall] = [await drawn(), await inside("document.querySelector('header p').getBoundingClientRect().height")]; return got && Math.abs(got.height - tall) < 2; });
        assert.ok(await unsure(), '还是说可能是');
      },
    },
    {
      id: 'few-mark', title: '几个字的标记在字的右上，不盖后面的字，点得开；贴着的条出来时让开它',
      async run() {
        await h.open();
        const n = Number(await inside("document.querySelector('#join p').getAttribute('data-coda-n')"));
        const text = '名额二十个，';
        await run(`(async (d) => { const { at } = await d.page.ring({ n: ${n} }, 0); await d.comments.create(d.page.tools.words(d.page.file().text, at, { text: ${JSON.stringify(text)}, before: '', after: '满了' }), '改成三十个'); })(${DESK})`);
        const [one] = await saved(1);
        await run(`void ${store}.setActive(null)`);
        await pointAt(); // 在指的时候标记总画着
        /** 这几个字、后面一个字在页面上占哪。 */
        const at = async (from, to) => {
          const got = await inside(`(() => { const r = document.createRange(), t = document.querySelector('#join p').firstChild; r.setStart(t, ${from}); r.setEnd(t, ${to}); const { x, y, width, height } = r.getBoundingClientRect(); return { x, y, width, height }; })()`);
          const { x, y } = await run("(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())");
          return { ...got, x: got.x + x, y: got.y + y };
        };
        await inside("void document.querySelector('#join').scrollIntoView({ block: 'center', behavior: 'instant' })");
        await sleep(200);
        await h.shot('几个字的标记');
        const [words, next] = [await at(0, 6), await at(6, 7)];
        const size = IOS ? 26 : 24;
        const pin = { x: words.x + words.width + 13 - size / 2, y: words.y - 14 - size / 2, width: size, height: size }; // inside-pins.ts 的 ABOVE
        const apart = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        assert.ok(apart(pin, next), '不盖后面那个字');
        await choose('#join p', 0, IOS ? { fx: 0.5, fy: 0.5 } : WORDS);
        const bar = await until('贴着的条', () => run("(() => { const bar = document.querySelector('.ca-chrome .cc-pop'); if (!bar || bar.hidden) return null; const { x, y, width, height } = bar.getBoundingClientRect(); return { x, y, width, height }; })()"));
        await until('条让开了标记', async () => {
          const now = await run("(({ x, y, width, height }) => ({ x, y, width, height }))(document.querySelector('.ca-chrome .cc-pop').getBoundingClientRect())");
          if (apart(now, pin)) return true;
          throw new Error(JSON.stringify([now, pin, bar]));
        }, 2000);
        await h.shot('条让开标记');
        await h.press(pin.x + size / 2, pin.y + size / 2);
        await until('点标记开了那一条', async () => (await openId()) === one.id);
      },
    },
    {
      id: 'few-far', title: '几个字在一屏多高的一块底下：从全部批注点开，滚到的是那几个字，描着、气泡贴着',
      async run() {
        const long = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 行写点别的`).join('<br>');
        await h.open(h.samplePage({ more: `<div id="long" style="padding:24px">${long}<br>就是<b>底下</b>这几个字</div><div style="height:700px"></div>` }));
        const n = Number(await inside("document.getElementById('long').getAttribute('data-coda-n')"));
        await run(`(async (d) => { const { at } = await d.page.ring({ n: ${n} }, 0); await d.comments.create(d.page.tools.words(${DESK}.page.file().text, at, { text: '底下这几个字', before: '就是', after: '' }), '说清楚点'); })(${DESK})`);
        await saved(1);
        await click('.ca-chrome [data-id="comments"]');
        await click('[data-comment-row]');
        const where = () => inside("(() => { const range = document.createRange(); const b = document.querySelector('#long b'); range.setStart(b.firstChild, 0); range.setEnd(b.nextSibling, b.nextSibling.length); const { x, y, width, height } = range.getBoundingClientRect(); return { x, y, width, height, tall: innerHeight }; })()");
        await until('那几个字看得见、描着', async () => {
          const [got, want, base] = [await run(`${DESK}.page.selected()`), await where(), await run("(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())")];
          return got && want.y > 0 && want.y + want.height < want.tall && Math.abs(got.y - base.y - want.y) < 2 && Math.abs(got.width - want.width) < 2;
        });
        await until('气泡开着', async () => (await card()).length === 1);
        await until('气泡没盖住那几个字', async () => {
          const [box, spot] = [await cardBox(), await run(`${DESK}.page.selected()`)];
          if (spot && (spot.y + spot.height <= box.y + 1 || spot.y >= box.y + box.h - 1)) return true;
          throw new Error(JSON.stringify([box, spot]));
        });
        await h.shot('底下的几个字');
      },
    },
    {
      id: 'bottom', title: '网页最底下的几个字：滚到头还被从底下升起的留话框盖着，整页往上挪到露出来，关掉一个像素不差地回去；Mac 不挪；挪着的时候点哪里就是哪里',
      async run() {
        await h.open(h.samplePage({ more: '<div style="height:900px"></div><div id="pinned" style="position:fixed;right:0;bottom:0;width:60px;height:20px"></div>' }));
        const n = Number(await inside("document.querySelector('footer').getAttribute('data-coda-n')"));
        await run(`(async (d) => { const { at } = await d.page.ring({ n: ${n} }, 0); await d.comments.create(d.page.tools.words(d.page.file().text, at, { text: '周末开放', before: '松果营地，', after: '。' }), '写上几月'); })(${DESK})`);
        const [one] = await saved(1);
        await run(`void ${store}.setActive(null)`);
        const place = () => run("(() => { const node = document.querySelector('.hp-page'); const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height, lift: node.style.transform }; })()");
        /** 网页自己看得见的：滚到哪、一屏多高、固定在底边的在哪、那几个字在哪。 */
        const own = () => inside("(() => { const range = document.createRange(), text = document.querySelector('footer').firstChild; range.setStart(text, 5); range.setEnd(text, 9); const { x, y, width, height } = range.getBoundingClientRect(); return { scrollY, tall: innerHeight, end: document.scrollingElement.scrollHeight - innerHeight, pinned: document.getElementById('pinned').getBoundingClientRect().y, words: { x, y, width, height } }; })()");
        await inside('scrollTo(0, 1e6)');
        await sleep(200);
        const [flat, before] = [await place(), await own()];
        assert.ok(Math.abs(before.scrollY - before.end) <= 1 && before.end > 0, `真的滚到头了：${JSON.stringify(before)}`);
        /** 那几个字露在留话框上面，外面算的位置和框里量的一样。 */
        const above = (what) => until(what, async () => {
          const [box, now, mine, said] = [await cardBox(), await place(), await own(), await run(`${DESK}.page.selected()`)];
          const words = { top: now.y + mine.words.y, bottom: now.y + mine.words.y + mine.words.height };
          const why = JSON.stringify([box, now, mine, said]);
          if (!box || !said || words.bottom > box.y + 1 || words.top < 0) throw new Error(why);
          if (Math.abs(said.y - words.top) > 1.5 || Math.abs(said.x - now.x - mine.words.x) > 1.5) throw new Error(`位置对不上：${why}`);
          return { box, now, mine, words };
        }, 4000);
        const rests = (what) => until(what, async () => { const now = await place(); if (JSON.stringify(now) === JSON.stringify(flat)) return true; throw new Error(JSON.stringify([now, flat])); }, 2000);
        const same = (now) => assert.deepEqual(now, before, '网页自己什么都没变');
        const openIt = async () => {
          await run(`void ${store}.setActive('${one.id}')`);
          await until('留话框开着', async () => (await card()).length === 1);
        };
        await openIt();
        if (!IOS) {
          await sleep(500);
          assert.deepEqual(await place(), flat, 'Mac 上不挪');
          // 挪了以后点按、位置照样对：这里没有从底下升起的留话框，直接叫它挪。
          await run(`void ${store}.setActive(null)`);
          assert.equal(await run(`${DESK}.page.lift(160)`), 160);
        } else {
          const { box, now, mine, words } = await above('露在留话框上面');
          await sleep(250);
          await h.shot('最底下的几个字');
          same(mine);
          assert.ok(now.lift !== '' && now.y < flat.y, '是整页挪的');
          assert.ok(now.y + now.height >= box.y - 1, '网页的底边没离开留话框');
          assert.ok(box.y - words.bottom < 40, '只挪够用的');
          // 卡片长高了再让一点，矮了还回去。
          await h.each('[data-comment-card]', "(n) => n.style.setProperty('padding-top', '90px')");
          const more = await until('再让一点', async () => { const next = await above('还露着'); return next.now.y < now.y - 40 && next; });
          assert.ok(more.box.y < box.y - 40);
          await h.each('[data-comment-card]', "(n) => n.style.removeProperty('padding-top')");
          await until('还回去', async () => Math.abs((await place()).y - now.y) < 1.5);
          await above('照样露着');
          // 关掉
          await run(`void ${store}.setActive(null)`);
          await rests('关掉就回去');
          same(await own());
          // 换到上面的一处就回去。
          await run(`(async (d) => { const { at } = await d.page.ring({ n: ${Number(await inside("document.querySelector('h1').getAttribute('data-coda-n')"))} }, 0); await d.comments.create(d.page.tools.anchor(d.page.file().text, at), '标题短一点'); })(${DESK})`);
          const other = (await saved(2)).find((it) => it.id !== one.id);
          await run(`void ${store}.setActive(null)`);
          await inside('scrollTo(0, 1e6)');
          await openIt();
          await above('又露着');
          await run(`void ${store}.setActive('${other.id}')`);
          await rests('换到别的批注就回去');
          await inside('scrollTo(0, 1e6)');
          await openIt();
          await above('回来又露着');
          // 转屏：照新的留话框重新摆，不留着原来那一段。
          await h.act({ type: 'size', x: h.height, y: h.width });
          await until('躺下了', () => run(`innerWidth === ${h.height}`));
          await sleep(400);
          const lying = await above('躺着也露着');
          assert.ok(lying.box.y - lying.words.bottom < 40, '躺着也只挪够用的');
          await h.act({ type: 'size', x: h.width, y: h.height });
          await until('立起来了', () => run(`innerWidth === ${h.width}`));
          await sleep(400);
          await above('立起来还露着');
        }
        // 挪着：再滚一下，位置照样对；点哪里就是哪里。
        await inside('scrollBy(0, -80)');
        await until('滚了以后位置对得上', async () => {
          const [now, mine, said] = [await place(), await own(), await run(`${DESK}.page.onPage({ x: 0, y: 0, width: 0, height: 0 })`)];
          return Math.abs(said.y - now.y) < 1 && Math.abs(mine.scrollY - before.scrollY + 80) <= 1 && now.lift !== '';
        });
        await touch('#cta');
        await until('点中的是那颗按钮', async () => (await inside("document.getElementById('cta').textContent")) === '已经报名');
        if (!IOS) await run(`${DESK}.page.lift(0)`);
        await rests('一个像素不差地回去');
      },
    },
    {
      id: 'drawn', title: '脚本画出来的：照样指得中、留得下，气泡里另起一行说助手怎么找',
      async run() {
        await h.open();
        await pointAt();
        await choose('#list li', 1, WORDS);
        await say('改到五点', null);
        await until('说助手怎么找', async () => (await notes()).join() === '这是脚本画出来的，助手会照这几个字去找');
        await click('button', '先记下');
        const [one] = await saved(1);
        assert.equal(one.where, '列表项「周六 16:00 搭帐篷」');
        await pressMark('#list li', 1);
        await until('点得开，也说着', async () => (await openId()) === one.id && (await notes()).join() === '这是脚本画出来的，助手会照这几个字去找');
        await h.shot('脚本画的');
      },
    },
  ];
}
