// 说明书（skills/html/references/tweak-panel.md）里的三个例子，和它们跑在上面的那一页。

export const LANDING = `<!doctype html>
<meta charset="utf-8">
<style>
  :root { --accent: #3b6cf6; --accent-soft: #dbe4fe; --radius: 8px; --ink: #1d2433; }
  body { margin: 0; color: var(--ink); line-height: 1.6; font-family: system-ui, sans-serif; }
  h1 { font-size: 40px; margin: 0 0 16px; line-height: 1.2; }
  h2 { font-size: 24px; margin: 24px 0 8px; }
  .hero { padding: 48px 24px; background: var(--accent-soft); }
  .cards { display: flex; flex-wrap: wrap; gap: 16px; padding: 0 24px 32px; }
  .card { flex: 1 1 200px; padding: 20px; border-radius: var(--radius); font-size: 15px; box-shadow: 0 2px 8px rgba(59, 108, 246, .15); }
  .btn { padding: 10px 18px; border: 0; border-radius: var(--radius); background: var(--accent); color: #fff; font: 600 15px/1.4 system-ui; }
  @media (max-width: 600px) { .hero { padding: 24px 16px; } }
</style>
<section class="hero">
  <h1>三分钟装好</h1>
  <p>下载之后按提示操作即可。</p>
  <button class="btn">立即下载</button>
</section>
<h2 style="padding: 0 24px">常见问题</h2>
<div class="cards">
  <div class="card">支持离线使用。</div>
  <div class="card">数据只存在本机。</div>
</div>
`;

export const SPACE = {
  title: '页面松紧',
  controls: [{ id: 'air', kind: 'slider', label: '松紧', ends: ['紧凑', '疏朗'], min: 0.7, max: 1.6, step: 0.05, value: 1 }],
  compute: `function (inputs, artifact, kit) {
  return kit.merge(
    kit.scale(['padding', 'margin', 'gap'], inputs.air),
    kit.leading(1 + (inputs.air - 1) * 0.6), // 行距跟着动，动得少一点
  );
}`,
  presets: [{ label: '紧凑', inputs: { air: 0.8 } }, { label: '疏朗', inputs: { air: 1.35 } }],
};

export const LIVELY = {
  title: '活泼一点',
  controls: [
    { id: 'mood', kind: 'slider', label: '活泼', ends: ['现在', '很活泼'], min: 0, max: 1, step: 0.05, value: 0 },
    { id: 'voice', kind: 'choice', label: '说法', value: 'now', options: [{ value: 'now', label: '现在的' }, { value: 'casual', label: '口语' }, { value: 'playful', label: '俏皮' }] },
    { id: 'pill', kind: 'toggle', label: '胶囊按钮', value: false },
  ],
  compute: `function (inputs, artifact, kit) {
  const m = inputs.mood;
  const look = kit.merge(
    // 更鲜艳、亮一点，色相不动。m 是 0 时算出来和原来一样，什么都不写。
    kit.recolor((c) => ({ h: c.h, s: c.s + (1 - c.s) * m, l: c.l + 0.06 * m })),
    kit.scale(['border-radius'], 1 + 1.5 * m),
    kit.scale(['font-size'], 1 + 0.2 * m, { in: ['h1', 'h2'] }),
    inputs.voice === 'now' ? [] : kit.wording([ // 语气算不出来，几档的话预先写好
      { now: '三分钟装好', casual: '三分钟就能装好', playful: '泡杯茶的工夫就装好啦' },
      { now: '下载之后按提示操作即可。', casual: '下载完跟着提示点就行。', playful: '下载，然后一路点「好」。' },
    ], inputs.voice),
  );
  // 胶囊要盖过上面缩出来的圆角：接在改完的样子上设。
  return inputs.pill ? kit.after(look).set('.btn', 'border-radius', '999px') : look;
}`,
};

export const ACCENT = {
  title: '主色和圆角',
  controls: [
    { id: 'accent', kind: 'color', label: '主色', value: '#3b6cf6', swatches: [{ value: '#3b6cf6', label: '原样', asIs: true }, { value: '#1f9d6b', label: '绿' }, { value: '#f2b705', label: '黄' }] },
    { id: 'radius', kind: 'slider', label: '圆角', min: 0, max: 24, step: 1, unit: 'px', value: 8 },
    { id: 'size', kind: 'slider', label: '卡片字号', min: 13, max: 20, step: 0.5, unit: 'px', value: 15 },
  ],
  compute: `function (inputs, artifact, kit) {
  const kept = inputs.accent === '#3b6cf6';
  const changes = kit.merge(
    // from 一给，和它同一色系的浅底、阴影跟着换；只想动变量就写 kit.set(':root', '--accent', …)。
    kept ? [] : kit.recolor(inputs.accent, { from: '#3b6cf6' }),
    inputs.radius === 8 ? [] : kit.set(':root', '--radius', inputs.radius + 'px'),
    inputs.size === 15 ? [] : kit.set('.card', 'font-size', inputs.size + 'px'),
  );
  // 换成浅的主色后，按钮上的白字看不清：压到对比度不低于 4.5。
  return kept ? changes : kit.after(changes).legible('.btn');
}`,
};
