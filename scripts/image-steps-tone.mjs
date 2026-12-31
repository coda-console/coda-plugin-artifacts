// 图片测试台里「调颜色」那几步（harness-image.mjs 跑，名字都以 tone- 开头）：真的模块、真的算图进程、真的指针。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodePng } from '../vendor/open-artifacts/packages/image-editor/src/png.ts';

export const toneSteps = ({ DESK, PW, PH, plugin, SESSION, run, until, sleep, shot, layered, visit, settled, patchOf, stored, agent, click, stroke, line, each, page, hold, drawnNow, oneLine, tool, propose, png, IOS, WEBKIT }) => {
  const PANEL = '[data-tune-panel]', NONE = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
  const u = (x, y) => [Math.round(x * PW), Math.round(y * PH)];
  const act = (one) => page().act(one);
  /** 旁边那一栏收起来：开没开会记到下一页，镜头跟着不同，要比画面先都收了。 */
  const shut = async () => {
    await run('(window.__codaArtifacts.chrome.close(), null)');
    await sleep(IOS ? 600 : 200);
    await settled();
  };
  const steps = (id) => run(`(${DESK}.hold({ picked: { id: '${id}', p: null } }), null)`);
  /** 选中一层，翻到「这一层」。 */
  async function open(id) {
    await steps(id);
    // Mac 上那一栏开着就跟着选中的走，这时候条上没有「这一层」那颗。
    const there = () => each(`${PANEL}, .ca-chrome .cc-pop [data-id="props"]`, '() => 1');
    await until('有地方翻过去', async () => (await there()).length > 0);
    if (IOS || !(await each(PANEL, '() => 1')).length) await click('.ca-chrome .cc-pop [data-id="props"]');
    await until('那几组出来了', async () => (await each(`${PANEL} .im-p-part`, '(node) => node.dataset.part')).length >= 3);
    await sleep(IOS ? 400 : 100); // 手机上那一栏滑上来
  }
  /** 一根拨杆此刻在哪：[左, 高, 宽, 圆点]。`part` 是哪一组：两组里都有「浓淡」「明暗」。 */
  const dial = async (part, label) => (await until(`有「${label}」`, () => each(`${PANEL} [data-part="${part}"] .cds-tune-field`, `(node) => { if (node.querySelector('.cds-tune-name').textContent !== '${label}') return null; node.scrollIntoView({ block: 'center' }); const { x, y, width, height } = node.querySelector('.cds-tune-slider').getBoundingClientRect(), dot = node.querySelector('.cds-tune-slider-thumb').getBoundingClientRect(); return [x, y + height / 2, width, dot.x + dot.width / 2]; }`).then((all) => all.find(Boolean))));
  async function slide(part, label, to) {
    const [x, y, w, dot] = await dial(part, label);
    await stroke(IOS ? line([dot, y], [x + w * to, y]) : [[dot, y], [x + w * to, y]]);
  }
  /** 一只手：按下、动、松开分开来。Chrome 里是真的，系统的 WebKit 送不进按着的移动，造同样的事件。 */
  const FAKE = `(type, [x, y], id = 77) => { if (type === 'pointerdown' || id === 1) { let node = document.elementFromPoint(x, y); while (node.shadowRoot?.elementFromPoint(x, y) && node.shadowRoot.elementFromPoint(x, y) !== node) node = node.shadowRoot.elementFromPoint(x, y); window.__dial = node; }
    window.__dial.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, pointerId: id, pointerType: '${IOS ? 'touch' : 'mouse'}', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1 })); return null; }`;
  const fake = (type, at) => run(`(${FAKE})('${type}', ${JSON.stringify(at)})`);
  const touch = (how, at) => act({ type: 'touch', how, points: at ? [at] : [] });
  const hand = WEBKIT ? { down: (at) => fake('pointerdown', at), move: (at) => fake('pointermove', at), up: (at) => fake('pointerup', at), cancel: (at) => fake('pointercancel', at) }
    : IOS ? { down: (at) => touch('touchStart', at), move: (at) => touch('touchMove', at), up: () => touch('touchEnd'), cancel: () => touch('touchCancel') }
      : { down: async ([x, y]) => { await act({ type: 'move', x, y }); await act({ type: 'down', x, y }); }, move: ([x, y]) => act({ type: 'move', x, y, how: 'down' }), up: ([x, y]) => act({ type: 'up', x, y }), cancel: (at) => run(`(${FAKE})('pointercancel', ${JSON.stringify(at)}, 1)`) };
  const trial = () => run(`${DESK}.trial()`);
  const done = async () => { await until('写成了', () => run(`${DESK}.layers.caughtUp()`)); await settled(); };
  const undo = async () => { await run(`(${DESK}.undo(), null)`); await done(); };
  const dots = () => each(`${PANEL} .im-p-dye`, "(node) => [node.dataset.dye, node.getAttribute('aria-checked') === 'true', 'moved' in node.dataset]");
  const dye = async (key) => { // 手机上那一栏要滚，先露出来
    await each(`${PANEL} [data-dye="${key}"]`, "(node) => (node.scrollIntoView({ block: 'center' }), 1)");
    await click(`${PANEL} [data-dye="${key}"]`);
  };
  const layer = (more = {}, looks = {}) => ({ kind: 'adjust', name: '调一调', by: 'agent', place: { in: null, ord: '2' }, adjust: { ...NONE, ...more }, ...looks });
  /** 暗的一块、亮的一块、绿一点的一块。 */
  const SPOTS = [u(0.06, 0.1), u(0.62, 0.4), u(0.1, 0.9)];
  const looks = async () => { const all = []; for (const at of SPOTS) all.push(await patchOf(at)); return all; };
  /** 重新打开一页，画出来的和一直开着的这一页一个点不差。 */
  async function again(name, why) {
    await shut();
    const [seen, size] = [await drawnNow(), await run(`JSON.stringify(${DESK}.camera.get())`)];
    await visit(name);
    await shut();
    await until('镜头一样', async () => (await run(`JSON.stringify(${DESK}.camera.get())`)) === size);
    await settled();
    assert.equal(await drawnNow(), seen, why);
  }

  /** 页面不缩的那一档整张拼出来，和写进文件的一个字节不差；回文件的像素。 */
  async function onFile(name, id, why) {
    await plugin.buffer.flush(id);
    const { w, h, data } = await decodePng(await readFile(png(name)));
    const tiles = Array.from({ length: Math.ceil(h / 1024) }, (_, y) => Array.from({ length: Math.ceil(w / 1024) }, (__, x) => [x, y])).flat();
    const got = Buffer.from(await until(`${why}：料到齐`, () => run(`(() => {
      const texts = ${DESK}.sight.list(${DESK}.docs()).filter(({ kind, hidden }) => !hidden && (kind === 'text' || kind === 'picture'));
      ${DESK}.pieces.want(1, ${JSON.stringify(tiles)});
      if (!${DESK}.layers.caughtUp() || !texts.every((one) => ${DESK}.pieces.held(one)?.n === 1)) return null;
      const all = ${DESK}.stage.look(1, 0, 0, ${w}, ${h});
      if (!all) return null;
      let out = '';
      for (let i = 0; i < all.length; i += 32768) out += String.fromCharCode(...all.subarray(i, i + 32768));
      return btoa(out);
    })()`), 20_000), 'base64');
    assert.equal(got.length, data.length, `${why}：大小`);
    let off = 0;
    for (let i = 0; i < data.length; i += 1) off += got[i] !== data[i];
    assert.equal(off, 0, `${why}：有 ${off} 个数不一样`);
    return Buffer.from(data);
  }

  return [
    {
      id: 'tone-dials', title: '调颜色那一栏：分好四组，拨阴影、点一种颜色拨它的浓淡，都写进文档、画面跟着变；动过的有小点，方向键换颜色；一步一步撤得掉',
      async run() {
        const { name, id } = await layered();
        await agent(id, { tone: layer() });
        await visit(name);
        await open('tone');
        assert.deepEqual(await each(`${PANEL} .im-p-part`, '(node) => [node.dataset.part, ...[...node.querySelectorAll(".cds-tune-name")].map((one) => one.textContent)].join()'), ['light,明暗,对比,阴影,高光', 'color,冷暖,浓淡,鲜艳度', 'dyes,色相,浓淡,明暗']);
        assert.deepEqual((await dots()).map(([, on]) => on), [true, false, false, false, false, false]);
        // 两头的字在拨杆下面，和拨杆两头对齐；六个点在一排、按得到。
        const ends = await each(`${PANEL} .cds-tune-field:has(.cds-tune-ends)`, '(node) => { const [a, b] = [node.querySelector(".cds-tune-slider"), node.querySelector(".cds-tune-ends")].map((one) => one.getBoundingClientRect()); return [[...node.querySelectorAll(".cds-tune-ends span")].map((one) => one.textContent).join(), Math.max(Math.abs(b.left - a.left), Math.abs(b.right - a.right)) < 12 && b.top > a.top]; }');
        assert.deepEqual(ends, ['冷,暖', '淡,浓', '素,鲜', '洋红,黄', '淡,浓', '暗,亮'].map((words) => [words, true]));
        const boxes = await each(`${PANEL} .im-p-dye`, '(node) => { const { y, width, height } = node.getBoundingClientRect(); return [Math.round(y), width >= 28, height]; }');
        assert.ok(new Set(boxes.map(([y]) => y)).size === 1 && boxes.every(([, wide, high]) => wide && high >= (IOS ? 44 : 28)), JSON.stringify(boxes));
        await oneLine('调颜色的几行');
        // 手机上撤销、重做一直贴在底下，内容在它们上面滚。
        if (IOS) assert.deepEqual(await each('.ca-chrome .im-foot button', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [node.textContent, node.contains(document.elementFromPoint(x + width / 2, y + height / 2)) && y + height <= innerHeight]; }'), [['撤销', true], ['重做', true]]);
        await shot('调颜色-刚打开');

        const was = await looks(), start = JSON.stringify((await stored(id)).tone);
        await slide('light', '阴影', 0.9);
        await until('阴影写下了', async () => (await stored(id)).tone.adjust.shadows > 60);
        await settled();
        const lifted = await looks();
        assert.ok(lifted.some((one, i) => one !== was[i]), '画面没动');
        await dye('greens');
        await until('换到绿了', async () => (await dots())[2][1]);
        assert.deepEqual(await each(`${PANEL} [data-part="dyes"] .cds-tune-ends`, '(node) => [...node.children].map((one) => one.textContent).join()'), ['黄,青', '淡,浓', '暗,亮']);
        await slide('dyes', '浓淡', 0.85);
        const { greens } = await until('绿写下了', async () => { const { adjust } = (await stored(id)).tone; return adjust.greens && adjust; });
        assert.ok(greens.hue === 0 && greens.lightness === 0 && greens.saturation > 50, JSON.stringify(greens));
        await until('绿有小点', async () => (await dots()).every(([key, , moved]) => moved === (key === 'greens')));
        await shot('调颜色-绿');
        await again(name, '重新打开画得不一样');
        await open('tone');
        await until('先点中动过的那种', async () => (await dots())[2][1]);
        if (!IOS) {
          await dye('greens');
          for (const [key, at] of [['ArrowRight', 3], ['ArrowLeft', 2], ['ArrowUp', 1], ['ArrowDown', 2]]) {
            await act({ type: 'key', key });
            await until(`${key} 换了颜色`, async () => (await dots())[at][1]);
          }
        }
        // 这一页是新开的，前两步在上一页的栈里：再拨一步，撤掉只退它。
        await slide('light', '高光', 0.2);
        await until('高光写下了', async () => (await stored(id)).tone.adjust.highlights < -40);
        await undo();
        await until('退掉了高光，键也没了', async () => { const { adjust } = (await stored(id)).tone; return !('highlights' in adjust) && adjust.shadows > 60 && adjust; });
        // 拨回 0 就是没拨过：文档一个字不差。
        for (const item of ['adjust.shadows', 'adjust.greens']) await run(`${DESK}.act({ do: 'set', layer: 'tone', set: { '${item}': null } })`);
        await done();
        assert.equal(JSON.stringify((await stored(id)).tone), start);
        assert.deepEqual(await looks(), was);
      },
    },
    {
      id: 'tone-grab', title: '拨到一半：按撤销退掉这一下、上一步还在；按 Esc、系统收走都不要；换颜色先算完；后面再动、再松都不写',
      async run() {
        const { name, id } = await layered();
        await agent(id, { tone: layer() });
        await visit(name);
        await open('tone');
        await slide('light', '明暗', 0.6);
        const kept = JSON.stringify((await until('上一步写下了', async () => { const one = (await stored(id)).tone; return one.adjust.light > 0 && one; })).adjust);
        await done();
        for (const [what, stop] of [
          ['撤销', () => (IOS ? run(`(${DESK}.undo(), null)`) : act({ type: 'key', key: 'z', meta: true }))],
          ['系统收走', (at) => hand.cancel(at)],
          ...(IOS ? [] : [['Esc', () => act({ type: 'key', key: 'Escape' })]]),
        ]) {
          const [x, y, w, dot] = await dial('light', '阴影'), at = (k) => [x + w * k, y];
          await hand.down([dot, y]);
          await hand.move(at(0.6));
          await hand.move(at(0.8));
          await until(`${what}：拨着`, async () => ((await trial())?.set['adjust.shadows'] ?? 0) > 40);
          await stop(at(0.8));
          await until(`${what}：收了`, async () => (await trial()) === null && (await run(`${DESK}.layer('tone').adjust.shadows ?? 0`)) === 0);
          if (what !== '系统收走' || !IOS || WEBKIT) { // 收走了的手指，Chrome 不让它再动
            await hand.move(at(0.9));
            await hand.move(at(0.95));
            await hand.up(at(0.95));
          }
          await done();
          assert.deepEqual([await trial(), JSON.stringify((await stored(id)).tone.adjust), await run(`${DESK}.hand.get().picked?.id`)], [null, kept, 'tone'], what);
          // 撤销是先算一步再撤，重做还拿得回；不要的那几种，重做里没有它。
          assert.equal(await run(`${DESK}.layers.steps().redo !== null`), what === '撤销', `${what}：重做`);
          if (what === '撤销') {
            await run(`(${DESK}.redo(), null)`);
            await until('重做回来了', async () => (await stored(id)).tone.adjust.shadows > 40);
            await undo();
            await run(`(${DESK}.act({ do: 'set', layer: 'tone', set: { opacity: 0.9 } }), null)`);
            await until('改了别的，重做就清空了', async () => (await stored(id)).tone.opacity === 0.9);
            await done();
          }
        }
        // 键盘刚拨的还没算一步，就点了另一种颜色：先写下，写在原来那种颜色上。
        await dye('blues');
        const [x, y, w] = await dial('dyes', '明暗');
        await stroke(IOS ? line([x + w / 2, y], [x + w * 0.3, y]) : [[x + w / 2, y], [x + w * 0.3, y]]);
        await dye('reds');
        await until('写在蓝上', async () => { const { blues, reds } = (await stored(id)).tone.adjust; return blues?.lightness < -20 && reds === undefined; });
        await shot('调颜色-拨到一半以后');
      },
    },
    {
      id: 'tone-cut', title: '裁过、转过的图上再拨，圈了一块再拨：重新打开画得一个点不差，圈外一个点都没动',
      async run() {
        const { name, id } = await layered();
        await agent(id, { tone: layer({ highlights: -30 }) });
        await plugin.buffer.write(id, [{ op: 'set', path: 'frame', data: { box: { at: u(0.2, 0.15), size: u(0.6, 0.6), tilt: 7 }, pose: { turn: 1 }, pad: [20, 20, 20, 20], fill: '#ffffff' } }], { actor: 'agent', session: SESSION });
        await visit(name);
        await open('tone');
        const before = await drawnNow();
        await slide('light', '阴影', 0.95);
        await until('阴影写下了', async () => (await stored(id)).tone.adjust.shadows > 60);
        await settled();
        assert.notEqual(await drawnNow(), before);
        await shot('调颜色-裁过');
        await again(name, '裁过的重新打开不一样');
        await plugin.buffer.write(id, [{ op: 'delete', path: 'frame' }], { actor: 'agent', session: SESSION });
        const { face: { area } } = await stored(id);
        await agent(id, { tone: null, spot: layer({}, { area }) });
        await until('裁剪没了', () => run(`!${DESK}.docs().has('frame') && ${DESK}.layer('spot') !== null`));
        await settled();
        await open('spot');
        assert.deepEqual(await each(`${PANEL} .im-p-part`, '(node) => node.dataset.part'), ['light', 'color', 'dyes', 'area']);
        const [out, inside] = [u(0.1, 0.5), u(0.6, 0.4)], [far, near] = [await patchOf(out), await patchOf(inside)];
        await slide('light', '阴影', 0.95);
        await until('阴影写下了', async () => (await stored(id)).spot.adjust.shadows > 60);
        await settled();
        assert.equal(await patchOf(out), far, '圈外动了');
        assert.notEqual(await patchOf(inside), near, '圈里没动');
        await slide('area', '羽化', 0.5);
        await until('羽化写下了', async () => (await stored(id)).spot.area.feather >= 90);
        await shot('调颜色-圈了一块');
        await again(name, '圈了一块的重新打开不一样');
      },
    },
    {
      id: 'tone-late', title: '底图的料扣着：照没有阴影画，不空、不算画好，拨着也不坏；料到了补上，和没扣过的一个点不差',
      async run() {
        const { name, id } = await layered();
        await agent(id, { tone: layer({ light: 10 }) });
        await visit(name);
        await shut();
        const plain = await drawnNow();
        await agent(id, { tone: layer({ light: 10, shadows: 80 }) });
        await until('画上了', async () => (await run(`${DESK}.stage.settled()`)) && (await drawnNow()) !== plain);
        await settled();
        const right = await drawnNow(), place = await run(`JSON.stringify(${DESK}.camera.get())`);
        const free = hold('/made', '"n":8');
        await visit(name, { image: false, opening: { path: name } });
        await until('编辑器好了', () => run(`Boolean(${DESK}?.stage) && ${DESK}.layers.ready()`));
        await run('(window.__codaArtifacts.chrome.close(), null)');
        await until('照没有阴影画出来了', async () => (await drawnNow()) === plain && (await run(`JSON.stringify(${DESK}.camera.get())`)) === place, 15_000);
        assert.deepEqual(await run(`[${DESK}.stage.shown(), ${DESK}.stage.settled(), ${DESK}.stage.painted(), ${DESK}.stage.look(1, 0, 0, 20, 20)]`), [false, false, true, null]);
        await shot('调颜色-料扣着');
        await open('tone');
        await slide('light', '对比', 0.7);
        await until('别的几样照拨', async () => (await stored(id)).tone.adjust.contrast > 20);
        await until('画面跟着变', async () => (await drawnNow()) !== plain);
        const gone = async (key, was) => { // 料还扣着，画面不会「都画好」，只等写成
          await run(`(${DESK}.undo(), null)`);
          await until(`退掉了 ${key}`, async () => (await run(`${DESK}.layers.caughtUp()`)) && (await stored(id)).tone.adjust[key] === was);
        };
        await gone('contrast', 0);
        await slide('light', '阴影', 0.3); // 拨的正是缺着底图的这一根：写得下，画面照旧是没有阴影的样子
        await until('阴影也拨得动', async () => (await stored(id)).tone.adjust.shadows < 0);
        assert.equal(await run(`${DESK}.stage.settled()`), false);
        await gone('shadows', 80);
        free();
        await settled();
        await run('(window.__codaArtifacts.chrome.close(), null)');
        await until('补上了', async () => (await run(`${DESK}.stage.settled()`)) && (await run(`JSON.stringify(${DESK}.camera.get())`)) === place && (await drawnNow()) === right);
      },
    },
    {
      id: 'tone-file', title: '写回的文件和页面不缩的那一档逐点一样：助手写的四样各一种、七样全开的一圈、裁过又歪着的；面板拨的也是',
      async run() {
        const { name, id } = await layered();
        await visit(name);
        const plain = await onFile(name, id, '没调的');
        let last = plain;
        const hashes = {};
        await tool('read', { file: name }); // 改已有的，要先读过
        const write = async (why, path, data) => {
          const answer = await tool('write', { file: name, writes: [{ op: 'set', path, data, ...(hashes[path] ? { ifMatch: hashes[path] } : {}) }] });
          assert.equal(answer.written, true, `${why}：${JSON.stringify(answer)}`);
          Object.assign(hashes, answer.hashes);
          const now = await onFile(name, id, why);
          assert.notDeepEqual(now, last, `${why}：没有变`);
          last = now;
        };
        const toned = (more, looks) => { const { by: _, ...data } = layer(more, looks); return data; };
        const all = { light: 12, contrast: 15, warm: -10, saturation: 8, shadows: 70, highlights: -60, vibrance: 40, greens: { hue: 10, saturation: 30, lightness: -10 }, blues: { hue: -8, saturation: 40, lightness: 12 } };
        for (const [why, more] of [['阴影', { shadows: 80 }], ['高光', { highlights: -80 }], ['鲜艳度', { vibrance: 70 }], ['一种颜色', { greens: { hue: 20, saturation: 60, lightness: -20 } }]]) await write(why, 'layers/tone', toned(more));
        const { face: { area } } = await stored(id);
        await write('圈着的一层，七样全开', 'layers/tone', toned(all, { area: { ...area, feather: 24 }, opacity: 0.8 }));
        await write('裁过、歪着、加了边', 'frame', { box: { at: u(0.1, 0.1), size: u(0.7, 0.7), tilt: 5 }, pad: [20, 30, 20, 30], fill: '#ffffff' });
        // 面板那条路：拨一颗，采纳。
        const thread = await propose({
          file: name, at: 'tone', say: '暗处你自己拨', title: '暗处看得清',
          controls: [{ id: 'dark', kind: 'slider', label: '暗处', min: 0, max: 100, step: 1, value: 0 }],
          presets: [{ label: '亮一档', inputs: { dark: 35 } }],
          compute: "(inputs, artifact, kit) => kit.adjust('tone', { shadows: inputs.dark, blues: { saturation: -inputs.dark } })",
        });
        await click('button', '亮一档');
        await until('画面上换了', () => run(`${DESK}.layer('tone').adjust.shadows === 35`));
        assert.equal((await stored(id)).tone.adjust.shadows, 70, '还没采纳');
        await until('能采纳', async () => (await each('button', '(node) => node.textContent.trim() === "采纳" && !node.disabled')).includes(true));
        await click('button', '采纳');
        await until('写进去了', async () => { const { shadows, blues } = (await stored(id)).tone.adjust; return shadows === 35 && blues.saturation === -35 && blues.hue === -8; });
        assert.ok(thread);
        assert.notDeepEqual(await onFile(name, id, '面板拨的'), last);
        await shot('调颜色-写回以后');
      },
    },
    {
      id: 'tone-again', title: '拨阴影、松手、写进文件、关掉再开：数还在，画面和文件逐点一样，左上没有「没写进文件」',
      async run() {
        const { name, id } = await layered();
        await agent(id, { tone: layer() });
        await visit(name);
        const was = await onFile(name, id, '拨之前');
        await open('tone');
        await slide('light', '阴影', 0.85);
        const { shadows } = await until('记下了', async () => { const { adjust } = (await stored(id)).tone; return adjust.shadows > 50 && adjust; });
        const pill = () => each('.ca-chrome .cc-tl', '(node) => node.textContent').then((all) => all.join());
        const now = await onFile(name, id, '松手以后');
        assert.notDeepEqual(now, was);
        await until('左上没有没写进去的话', async () => !(await pill()).includes('没写进文件'));
        await shut();
        const seen = await drawnNow();
        await visit(name);
        await shut();
        await until('画面一样', async () => (await drawnNow()) === seen);
        assert.deepEqual(await onFile(name, id, '重新打开'), now);
        await open('tone');
        assert.equal(await run(`${DESK}.layer('tone').adjust.shadows`), shadows);
        const [x, , w, dot] = await dial('light', '阴影');
        assert.ok(Math.abs((dot - x) / w - (shadows + 100) / 200) < 0.03, '拨杆停在原来那里');
      },
    },
  ];
};
