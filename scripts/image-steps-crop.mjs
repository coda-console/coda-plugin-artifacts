// 图片测试台里裁剪那几步（harness-image.mjs 跑，名字都以 crop- 开头）：真的模块、真的算图进程。
import assert from 'node:assert/strict';

export const cropSteps = ({ DESK, PW, PH, plugin, SESSION, run, until, shot, layered, visit, settled, patchOf, onPage }) => {
  const u = (x, y) => [Math.round(x * PW), Math.round(y * PH)];
  /** 别处写下的裁法（助手、另一台设备）。`null` 是还原。 */
  const cut = (id, data) => plugin.buffer.write(id, [data ? { op: 'set', path: 'frame', data } : { op: 'delete', path: 'frame' }], { actor: 'agent', session: SESSION });
  /** 眼前那张画布上，页面坐标的一点什么颜色。 */
  const colorAt = async ([x, y]) => run(`(() => { const c = document.querySelector('.im-canvas'), box = c.getBoundingClientRect(), k = c.width / box.width; return [...c.getContext('2d').getImageData(Math.round((${x} - box.x) * k), Math.round((${y} - box.y) * k), 1, 1).data]; })()`);
  const plane = () => run(`(() => { const { w, h } = ${DESK}.plane(); return [w, h]; })()`);
  return [
    {
      id: 'crop-seen', title: '裁过的图照成品画：照片一点不差，边上是底色，角是切掉的；换裁法那一下不空',
      async run() {
        const { name, id } = await layered();
        await visit(name);
        const [x, y] = u(0.2, 0.2);
        const [w, h] = [Math.round(PW * 0.6), Math.round(PH * 0.6)];
        const was = await patchOf([x + 200, y + 200]);
        const edge = Math.round(PW * 0.08);
        await cut(id, { box: { at: [x, y], size: [w, h], tilt: 0 }, pad: [edge, edge, edge, edge], fill: '#204060', round: 20 });
        await until('换成裁过的', async () => (await plane()).join() === [w + 2 * edge, h + 2 * edge].join());
        await settled();
        assert.equal(await patchOf([edge + 200, edge + 200]), was, '裁过以后照片那一块变了');
        const [border, corner, photo] = [await colorAt(await onPage([edge / 2, h / 2 + edge])), await colorAt(await onPage([2, 2])), await colorAt(await onPage([edge + w / 2, edge + h / 2]))];
        assert.deepEqual([border, corner[3], photo[3]], [[0x20, 0x40, 0x60, 255], 0, 255]);
        await shot('裁过-加边圆角');
        // 换成歪的：从换的那一刻起，照片那一块每一帧都有东西。
        await run(`(() => { const c = document.querySelector('.im-canvas'); window.__empty = 0; window.__frames = 0; const look = () => { if (!window.__watch) return; const now = document.querySelector('.im-canvas'), { data } = now.getContext('2d').getImageData(now.width >> 1, now.height >> 1, 1, 1); window.__frames += 1; window.__empty += data[3] === 0; requestAnimationFrame(look); }; window.__watch = true; requestAnimationFrame(look); return null; })()`);
        await cut(id, { box: { at: [x, y], size: [w, h], tilt: 8 }, pose: { turn: 1 }, fill: 'blur' });
        await until('换成歪的', async () => (await plane()).join() === [h, w].join());
        await settled();
        const [frames, empty] = await run('(window.__watch = false, [window.__frames, window.__empty])');
        assert.ok(frames > 3 && empty === 0, `${frames} 帧里空了 ${empty} 帧`);
        await shot('裁过-歪着转了一下');
        await cut(id, null);
        await until('还原', async () => (await plane()).join() === [PW, PH].join());
        await settled();
        assert.equal(await patchOf([x + 200, y + 200]), was);
        return `${frames} 帧，一帧没空`;
      },
    },
  ];
};
