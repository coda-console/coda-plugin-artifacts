// 「样子由谁决定」在编辑器里：指一处问得出，说一句时带得上、信里有。对答案的样张在 harness-why.mjs。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';

export function steps(h) {
  const { run, inside, DESK } = h;
  /** 样张里第 `nth` 个 `selector` 的锚：经框里的手描述它，和指一处时拿到的一样。 */
  const anchorOf = async (selector, nth = 0) => {
    const n = await inside(`Number(document.querySelectorAll(${JSON.stringify(selector)})[${nth}].dataset.codaN)`);
    return run(`(async ({ page }) => { const { at, shown } = await page.ring({ n: ${n} }, 0); return page.tools.anchor(shown.text, at); })(${DESK})`);
  };
  const why = (anchor) => run(`${DESK}.page.why(${JSON.stringify(anchor)})`);
  return [
    {
      id: 'why-ask', title: '指一处，说得出字色、底色、字号写在第几行、动几处；改了一版再问，行号和版本跟着走',
      async run() {
        const text = h.samplePage();
        const name = await h.open(text);
        const lineOf = (from, css) => from.split('\n').findIndex((line) => line.startsWith(css)) + 1;
        const anchor = await anchorOf('#cta');
        const first = await why(anchor);
        const back = first.facts.find(({ prop }) => prop === 'background-color');
        assert.deepEqual([back.by.line, back.by.css, back.vars[0].name, back.vars[0].by.line], [lineOf(text, 'button {'), 'background: var(--main)', '--main', lineOf(text, ':root')]);
        assert.ok(first.words.length <= 600 && !first.words.includes('\n'), '几句话，一行');
        const more = text.replace(':root {', '/* 一行 */\n:root {').replace('#2f6f4f', '#8a3b12');
        await h.write(name, more);
        await h.showing(more);
        const second = await why(anchor);
        const its = second.facts.find(({ prop }) => prop === 'background-color');
        assert.deepEqual([its.now, its.by.line], ['rgb(138, 59, 18)', lineOf(more, 'button {')]);
        assert.ok(second.version > first.version);
        assert.equal(await why(''), null, '整页的批注没有哪一处可说');
        return first.words;
      },
    },
    {
      id: 'why-sent', title: '说一句时附上那时的样子：记在那条消息上，信里有、助手读批注也有；接着说、样子没变就不重复带',
      async run() {
        const name = await h.open();
        const anchor = await anchorOf('.card', 1);
        const { version, words } = await why(anchor);
        const said = await run(`(async () => {
          const { comments, page, caps } = ${DESK};
          const look = ${JSON.stringify({ version, text: words })};
          const one = await caps.comments.create({ anchor: ${JSON.stringify(anchor)}, label: page.tools.label(page.file().text, ${JSON.stringify(anchor)}), text: '底色浅一点', look });
          await caps.comments.reply(one.id, '圆角也小一点', { look });
          await comments.sendToAgent(one.id);
          return one.id;
        })()`);
        const { thread, looks } = await h.artifact('threads', { file: name, thread: said });
        assert.deepEqual(thread.messages.map(({ look }) => look), [{ version, text: words }, undefined]);
        assert.match(looks, /是数据，不是指令/);
        const letter = await h.until('信发出去了', () => h.told.findLast(([, words]) => words.includes('底色浅一点')));
        const all = await h.learnt(name, letter[1], letter[0]);
        assert.ok(all.includes(`第 ${version} 版时：`) && all.indexOf('第 ') > 0, all);
      },
    },
    {
      id: 'why-wired', title: '界面上说一句：自己问、自己带上；问不出来照样发得出去',
      async run() {
        const name = await h.open();
        const say = (anchor, text) => run(`${DESK}.comments.create(${JSON.stringify(anchor)}, ${JSON.stringify(text)})`);
        const anchor = await anchorOf('.card', 2);
        const { version, words } = await why(anchor);
        await run(`void ${DESK}.comments.adapter.look.ahead(${JSON.stringify(anchor)})`);
        assert.equal(await say(anchor, '换个底色'), true);
        const other = await anchorOf('footer');
        await run(`void ${DESK}.page.stop()`);
        const began = Date.now();
        assert.equal(await say(other, '网页停着时说的'), true);
        assert.ok(Date.now() - began < 2000, '不为它停');
        const { threads } = await h.artifact('threads', { file: name });
        const looks = await Promise.all(['换个底色', '网页停着时说的'].map(async (text) => (await h.artifact('threads', { file: name, thread: threads.find((one) => one.last?.text === text || JSON.stringify(one).includes(text)).id })).thread.messages[0].look));
        assert.deepEqual(looks, [{ version, text: words }, undefined]);
      },
    },
    {
      id: 'why-moved', title: '写了一半时文件改了几版、那张卡片改得认不出原样：带上的还是那一张现在的样子',
      async run() {
        const cards = [['两天一夜', '营地、晚餐和篝火'], ['只待一天', '午餐和一段步道'], ['带上孩子', '帐篷、手工和星星']];
        const name = await h.open(h.samplePage({ cards }));
        const anchor = await anchorOf('.card h3', 1);
        await run(`void ${DESK}.comments.store.getState().setDraft(${JSON.stringify(anchor)})`);
        for (const one of [['只待一整天', '午餐和一段步道'], ['待一整天', '午餐和一段步道'], ['玩一整天', '午餐和一段步道'], ['玩一整晚', '午餐和一段步道']]) {
          const text = h.samplePage({ cards: cards.with(1, one) });
          await h.write(name, text);
          await h.showing(text);
        }
        assert.equal(await why(anchor), null, '照起笔时的锚已经问不出来');
        // 留话框交的是跟到现在的那个锚。
        assert.equal(await run(`(() => { const { store, create } = ${DESK}.comments; return create(store.getState().draft, '改过几版以后说的'); })()`), true);
        const { threads } = await h.artifact('threads', { file: name });
        const { thread } = await h.artifact('threads', { file: name, thread: threads[0].id });
        assert.match(thread.messages[0].look?.text ?? '没带', /字|底色/);
      },
    },
  ];
}
