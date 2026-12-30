// 手机上系统选着字的时候：按钮在屏幕底下，选着就一直在；按下去以后系统先放掉选区，说的还是那一段。
// 由 harness-markdown.mjs 跑，只走 iPhone 的尺寸。页面里跑的几段在 words-page.mjs。
import assert from 'node:assert/strict';
import { ENDS, ENDS_SOURCE, OUTSIDE, choose, clear, foot, strip, watch, watched } from './words-page.mjs';
import { PLAN } from './markdown-steps-several.mjs';
import { WIDTHS } from './picking-bar.mjs';

export function wordsSteps(h) {
  const { check, ev, until, sleep, click, cards, each, shot, open, mode, frames, agent, viewVersion, IOS, fold, onDisk, writeFile, at } = h;
  if (!IOS) return;
  const PREVIEW = '.md-preview .md-body';
  const SOURCE = '.md-source .cm-content';
  const touch = (type, spot) => h.frame.call('Input.dispatchTouchEvent', { type, touchPoints: spot ? [{ x: spot.x, y: spot.y }] : [] });
  const scroller = (editing) => (editing ? '.md-source .cm-scroller' : '.md-preview');
  const place = (editing) => ev(`(() => { const one = document.querySelector('${scroller(editing)}'); const { top, height } = one.getBoundingClientRect(); return [top, height, one.scrollTop].join(); })()`);
  /** 说一句的那张卡片上写着引的哪几个字。 */
  const quoted = async () => (await cards())[0] ?? '';
  const flat = (words) => words.replace(/\s+/g, '');

  for (const editing of [false, true]) {
    const root = editing ? SOURCE : PREVIEW;
    check(editing ? 'words-ends-source' : 'words-ends', `${editing ? '编辑' : '预览'}里拖着两头改了十几次：底下那一条一直在、一动不动，说的是最后选着的；放下以后底边原样回来`, async () => {
      await open(PLAN, { editing, shown: null });
      if (editing) await ev(`document.querySelector('${SOURCE}').focus()`);
      await frames(4);
      const [before, stood] = [await ev(foot), await place(editing)];
      const bad = [];
      let first = null;
      const look = async (what) => {
        await frames(4);
        const now = await ev(strip());
        first ??= now;
        if (!now) bad.push(`${what}：没有了`);
        else if (!now.low) bad.push(`${what}：贴着字，在 ${now.box[1]}`);
        else if (String(now.box) !== String(first.box)) bad.push(`${what}：挪了，${first.box} 到 ${now.box}`);
        if ((await place(editing)) !== stood) bad.push(`${what}：正文动了`);
        if (what === '超过一屏') assert.ok(await ev('getSelection().getRangeAt(0).getBoundingClientRect().height > innerHeight'), '没有选到一屏');
      };
      for (const [what, from, to] of (editing ? ENDS_SOURCE : [...ENDS, ...OUTSIDE])) {
        await ev(choose(root, from, to));
        await look(what);
        if (what === '几个字') await ev(watch());
      }
      const seen = await ev(watched);
      if (seen.length !== 1) bad.push(`中间换过几种样子：${seen.join(' ')}`);
      await ev(clear(editing));
      await until('放下了', async () => (await ev(strip())) === null);
      assert.equal(await ev(foot), before, '放下以后底边不是原来的样子');
      if (!editing) { // 整段都在正文外面：一个字都没选着
        await ev(`(() => { const out = document.createElement('p'); out.id = 'outside'; out.textContent = '正文外面的字'; document.querySelector('.md-page').append(out); const range = document.createRange(); range.selectNodeContents(out); getSelection().removeAllRanges(); getSelection().addRange(range); return true; })()`);
        await sleep(500);
        assert.deepEqual([await ev('String(getSelection())'), await ev(strip()), await ev(foot)], ['正文外面的字', null, before], '正文外面的字也算选着了');
        await ev(`(document.getElementById('outside').remove(), true)`);
      }
      await ev(choose(root, ['炉子大家公用', 0], ['炉子大家公用', 2]));
      await look('空一下又回来');
      // 系统接过去选字，页面收不到松手。
      await ev(`document.querySelector('${root} > *').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerType: 'touch' })), true`);
      await ev(choose(root, ['炉子大家公用', 0], ['炉子大家公用', 4]));
      await look('没来松手');
      // 选区变了的那一声也没来：自己隔一会儿看得到。
      await ev(choose(root, ['炉子大家公用', 0], ['炉子大家公用', 6], { quiet: true }));
      await sleep(500);
      await look('没来选区变了');
      await shot(editing ? 'words-source' : 'words-preview');
      if (bad.length === 0) {
        await click('.ca-chrome .cc-bar [data-id="say"]');
        await until('说的是最后选着的', async () => flat(await quoted()).includes('「炉子大家公用」'));
        await fold();
      }
      assert.deepEqual(bad, []);
      return first.ids.join('、');
    });
  }

  check('words-press', '按下去以后系统先把选着的字放掉，再松手：复制、说一句、再指一处照样是那一段，预览和编辑各一遍', async () => {
    const bad = [];
    for (const editing of [false, true]) for (const id of editing ? ['say', 'again'] : ['copy', 'say', 'again']) {
      const what = `${editing ? '编辑' : '预览'}「${id}」`;
      await open(PLAN, { editing, shown: null });
      if (editing) await ev(`document.querySelector('${SOURCE}').focus()`);
      await ev(`window.copied = null, document.addEventListener('copy', () => { window.copied = String(getSelection()); }), true`);
      await ev(choose(editing ? SOURCE : PREVIEW, ['周六早上出发', 0], ['周六早上出发', 6]));
      const on = await until(`${what}在`, () => ev(strip(id)));
      await frames(12); // 刚换上来的那一会儿
      const [stood, focused] = [await ev(foot), await ev('document.activeElement.className')];
      await touch('touchStart', on);
      await ev(clear(editing));
      await frames(4);
      const held = await ev(foot);
      await touch('touchEnd');
      await frames(6);
      if (on.low && held !== stood) bad.push(`${what}：按着的时候底下换了，${stood} 到 ${held}`);
      const got = id === 'copy' ? () => ev('window.copied')
        : id === 'say' ? quoted
          : async () => ((await each('.ca-chrome [data-id="picked"]')).join().startsWith('已选 1 处') ? (await ev(`[...CSS.highlights.get('md-quoted') ?? [], ...document.querySelectorAll('.md-quoted')].map((one) => one.textContent ?? String(one)).join('')`)) : '');
      const words = await until(what, async () => { const now = await got(); return now?.includes('周六早上出发') && now; }).catch(async () => `「${(await got()) ?? ''}」`);
      if (!words.includes('周六早上出发')) bad.push(`${what}：办的是${words}`);
      if (editing && id === 'say' && !focused.includes('cm-content')) bad.push(`${what}：按之前焦点就不在正文`);
      if (id === 'again') await click('.ca-chrome [data-id="pick-cancel"]').catch(() => {});
    }
    assert.deepEqual(bad, []);
  });

  check('words-adding', '一处一处加减时选着字：一选着就有「加上」，拖着不收；换成「去掉」那一条不左右跳；按下去选区没了照样加上那一段', async () => {
    await open(PLAN, { editing: false, shown: null });
    await ev(choose(PREVIEW, ['周六早上出发', 0], ['周六早上出发', 6]));
    const again = await until('有再指一处', () => ev(strip('again')));
    await h.frame.click(again.x, again.y);
    await until('在加减', async () => (await each('.ca-chrome [data-id="picked"]')).length === 1);
    await sleep(450);
    const bad = [];
    await ev(choose(PREVIEW, ['自己带水', 0], ['自己带水', 2]));
    await frames(4);
    if (!(await ev(strip('add-words')))) bad.push('一选着没有「加上」');
    await until('有「加上」', () => ev(strip('add-words')));
    await ev(watch('add-words'));
    for (const [, from, to] of [...ENDS, ...OUTSIDE]) {
      await ev(choose(PREVIEW, from, to));
      await frames(3);
    }
    // 和列里的一模一样：写着「去掉」。
    await ev(choose(PREVIEW, ['周六早上出发', 0], ['周六早上出发', 6]));
    await until('写着「去掉」', async () => (await each('.ca-chrome [data-id="add-words"]')).join() === '去掉');
    await ev(choose(PREVIEW, ['炉子大家公用', 0], ['炉子大家公用', 6]));
    await until('写着「加上」', async () => (await each('.ca-chrome [data-id="add-words"]')).join() === '加上');
    const seen = await ev(watched);
    if (seen.length !== 1) bad.push(`拖着的时候换过几种样子：${seen.join(' ')}`);
    const on = await ev(strip('add-words'));
    await touch('touchStart', on);
    await ev(clear());
    await frames(4);
    if (!(await ev(strip('add-words')))) bad.push('按着的时候「加上」没了');
    await touch('touchEnd');
    await until('两处', async () => (await each('.ca-chrome [data-id="picked"]')).join().startsWith('已选 2 处'));
    await frames(4);
    assert.equal(await ev(strip('add-words')), null, '加上了，那一颗还在');
    assert.deepEqual(bad, []);
    await click('.ca-chrome [data-id="pick-cancel"]');
  });

  check('words-row', '编辑着：选着字时那一排最前面多出「说一句」「再指一处」，放下就去掉；焦点一直在正文，光标、选区不丢；粗体改的是选着的', async () => {
    const name = await open(PLAN, { shown: null });
    await ev(`document.querySelector('${SOURCE}').focus()`);
    await ev(choose(SOURCE, ['炉子大家公用', 2], ['炉子大家公用', 2]));
    await frames(4);
    const row = () => each('.ca-chrome .cc-bar[data-mode="phone"] [data-id]', '(node) => node.dataset.id');
    const plain = await row();
    const focused = () => ev(`document.activeElement?.classList.contains('cm-content')`);
    for (let n = 0; n < 4; n += 1) {
      const words = await ev(choose(SOURCE, ['炉子大家公用', n], ['炉子大家公用', 6]));
      await until('多出两颗', async () => (await row()).slice(0, 2).join() === 'say,again');
      assert.deepEqual([await focused(), await ev('String(getSelection())')], [true, words]);
      assert.equal((await row()).at(-1), 'done');
      await ev(clear(true));
      await until('去掉了', async () => (await row()).join() === plain.join());
      assert.equal(await focused(), true, '焦点丢了');
      await h.frame.type('甲');
      await until('接着打在光标那里', () => ev(`document.querySelector('${SOURCE}').textContent.includes('炉子大家公用${'甲'.repeat(n + 1)}')`));
    }
    await ev(choose(SOURCE, ['自己带水', 0], ['自己带水', 4]));
    await until('多出两颗', async () => (await row())[0] === 'say');
    const bold = await ev(strip('bold')) ?? await ev(strip('heading'));
    await touch('touchStart', bold);
    await ev(clear(true));
    await frames(3);
    await touch('touchEnd');
    if (await ev(`Boolean(document.querySelector('.ca-chrome [data-layer="heading"]'))`)) await click('.ca-chrome [data-layer="heading"] [data-id="bold"]');
    await until('粗的是选着的那几个字', async () => (await onDisk(name)).includes('**自己带水**和睡袋'));
    return plain.join('、');
  });

  check('words-fit', '选着字时底下那一条在 320、375、390、430 宽都整颗整颗露着，编辑着的「完成」也在', async () => {
    const bad = [];
    const { width, height } = h.DEVICE;
    const size = async (wide) => { await h.page.call('Emulation.setDeviceMetricsOverride', { width: wide, height, deviceScaleFactor: 0, mobile: false }); await sleep(300); };
    try {
      for (const editing of [false, true]) {
        await open(PLAN, { editing, shown: null });
        for (const wide of WIDTHS) {
          await size(wide);
          await ev(choose(editing ? SOURCE : PREVIEW, ['周六早上出发', 0], ['周六早上出发', 6]));
          await until('有说一句', () => ev(strip()));
          await frames(4);
          const cut = await ev(`(() => { const bar = document.querySelector('.ca-chrome .cc-bar:not([hidden])'), at = bar.getBoundingClientRect(); return [...bar.querySelectorAll('[data-id]')].filter((one) => { const r = one.getBoundingClientRect(); return r.width > 0 && (r.left < Math.max(at.left, 0) - 0.5 || r.right > Math.min(at.right, innerWidth) + 0.5); }).map((one) => one.dataset.id).join(); })()`);
          if (cut) bad.push(`${editing ? '编辑' : '预览'}，${wide} 宽：${cut} 露不全`);
          if (editing && !(await ev(strip('done')))) bad.push(`${wide} 宽：没有「完成」`);
          if (wide === 320) await shot(`words-320-${editing ? 'source' : 'preview'}`);
          await ev(clear(editing));
          await until('放下了', async () => (await ev(strip())) === null);
          if (editing && !(await ev(strip('undo')))) bad.push(`${wide} 宽：字放下了，撤销没回来`);
        }
      }
    } finally {
      await size(width);
    }
    assert.deepEqual(bad, []);
  });

  check('words-old', '看旧版本时选着字：「恢复这一段」换到底下，拖两头都在；按下去选区没了照样恢复；要确认的那两颗也在底下；放下以后贴着那几段', async () => {
    const old = '# 安排\n\n周五开会讨论计划\n\n中间一段。\n\n结束\n';
    const name = await open(old);
    await agent(name, '周五开会讨论计划', '采购已付款');
    await mode('预览');
    await viewVersion(-1);
    const OLD = '.md-old .md-body';
    const before = await ev(foot);
    const bad = [];
    for (const [what, from, to] of [['几个字', ['周五开会', 0], ['周五开会', 2]], ['长一点', ['周五开会', 0], ['中间一段', 3]], ['缩回来', ['周五开会', 0], ['周五开会', 4]]]) {
      if (what === '长一点') await ev(`document.querySelector('${OLD} p').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerType: 'touch' })), true`);
      await ev(choose(OLD, from, to));
      await frames(4);
      const now = await ev(strip('restore-part'));
      if (!now?.low) bad.push(`${what}：${now ? '贴着字' : '没有'}`);
    }
    await shot('words-old');
    const on = await until('有「恢复这一段」', () => ev(strip('restore-part')));
    await touch('touchStart', on);
    await ev(clear());
    await frames(4);
    if (!(await ev(strip('restore-part')))?.low) bad.push('按着的时候换了');
    await touch('touchEnd');
    const keep = await until('要确认', () => ev(strip('restore-keep')));
    if (!keep.low) bad.push('确认的两颗不在底下');
    await shot('words-old-choice');
    await h.frame.click(keep.x, keep.y);
    await until('两段都留了', async () => (await onDisk(name)).includes('周五开会讨论计划\n\n采购已付款'));
    await ev(clear());
    await until('底边原样回来', async () => (await ev(foot)) === before);
    const left = await ev(strip('restore-part'));
    assert.equal(left?.low, false, '那几段还选着，该贴着它们');
    assert.deepEqual(bad, []);
  });

  check('words-old-source', '看旧版本的源码样子时选着字：「恢复这一段」一样在底下，按下去选区没了照样恢复', async () => {
    const old = '# 安排\n\n周五开会讨论计划\n\n结束\n';
    const name = await open(old);
    await agent(name, '周五开会讨论计划', '周六开会讨论计划');
    await viewVersion(-1);
    const OLD = '.md-old .cm-content';
    await until('旧的源码在', () => ev(`Boolean(document.querySelector('${OLD}'))`));
    await ev(choose(OLD, ['周五开会', 0], ['周五开会', 4]));
    const on = await until('有「恢复这一段」', () => ev(strip('restore-part')));
    assert.equal(on.low, true, '贴着字');
    await touch('touchStart', on);
    await ev(clear());
    await frames(4);
    assert.equal((await ev(strip('restore-part')))?.low, true, '按着的时候换了');
    await touch('touchEnd');
    await until('恢复了', async () => (await onDisk(name)) === old);
  });

  check('words-together', '选着字的时候别人改了正文：说的还是那几个字', async () => {
    const name = await open(PLAN, { editing: false, shown: null });
    await ev(choose(PREVIEW, ['炉子大家公用', 0], ['炉子大家公用', 6]));
    const on = await until('有说一句', () => ev(strip()));
    await touch('touchStart', on);
    await writeFile(at(name), PLAN.replace('# 周末露营', '# 周末露营\n\n先看这一句，再看下面的。'));
    await until('预览换了', () => ev(`document.querySelector('.md-preview').textContent.includes('先看这一句')`));
    await touch('touchCancel');
    await ev(choose(PREVIEW, ['炉子大家公用', 0], ['炉子大家公用', 6]));
    const next = await until('又有了', () => ev(strip()));
    await h.frame.click(next.x, next.y);
    await until('还是那几个字', async () => flat(await quoted()).includes('「炉子大家公用」'));
    await fold();
  });
}
