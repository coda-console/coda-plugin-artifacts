// 手机上这块面板放不放得下：按方案估高度，不碰页面。两种格式的试跑脚本共用，一屏能放多高、面板多宽由格式给。
// 照 TunePanel.tsx 和 comments.css 里手指那一段估（pt）；白板上和十二块真面板的截图差不到 10。

// 同 TunePanel.tsx：一个汉字算 1。
const widthOf = (text) => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) < 0x2e80 ? 0.55 : 1), 0);
const linesOf = (text, each, wide) => Math.max(1, Math.ceil((widthOf(text) * each) / wide));

function choiceHeight({ options, look }, wide) {
  if (look !== 'cards') return 64 + 16 * (Math.max(...options.map((one) => linesOf(one.label, 12, wide / options.length - 12))) - 1);
  // 卡片：都没有说明、名字又短就两个一排。
  if (options.every((one) => !one.note && widthOf(one.label) <= 9)) return 16 + 48 * Math.ceil(options.length / 2);
  return options.reduce((sum, one) => sum + 48 + 16 * (linesOf(one.label, 12, wide - 16) - 1) + 14 * (linesOf(one.note ?? '', 11, wide - 16) - 1), 16);
}
function controlHeight(control, wide) {
  if (control.kind === 'choice') return choiceHeight(control, wide);
  if (control.kind === 'color') return 20 + 46 * Math.ceil(control.swatches.length / 7);
  return { slider: 45, pad: 156, text: 64 }[control.kind] ?? 44;
}
export function panelHeight({ title, controls, presets = [] }, wide) {
  const row = presets.reduce((sum, one) => sum + Math.max(44, widthOf(one.label) * 12 + 18) + 8, 0);
  // 标题和预设放得下就在一行，放不下预设另起。
  const top = widthOf(title) * 12 + row <= wide ? 32 : 20 + 38 * Math.max(1, Math.ceil((row - 8) / wide));
  return 72 + top + controls.reduce((sum, control) => sum + 10 + controlHeight(control, wide), 0);
}

/** 手机上放不下时说一句省哪里；放得下回答 null。`room`：一屏能放的高；`wide`：面板里一行能放的宽。 */
export function tooTall(proposal, { room, wide }) {
  const now = panelHeight(proposal, wide);
  if (now <= room) return null;
  const unnoted = { ...proposal, controls: proposal.controls.map((control) => (control.kind === 'choice' ? { ...control, options: control.options.map(({ note: _note, ...option }) => option) } : control)) };
  const cuts = [['选项说明', now - panelHeight(unnoted, wide)], ['预设', now - panelHeight({ ...proposal, presets: [] }, wide)]]
    .filter(([, by]) => by > 0)
    .map(([what, by]) => `${what}（省约 ${by}）`);
  if (panelHeight({ ...unnoted, presets: [] }, wide) > room) cuts.push(cuts.length > 0 ? '还不够就少一个控件' : '少一个控件');
  return `手机上面板约高 ${now}pt，超过一屏能放的 ${room}，要滚。能省的：${cuts.join('、')}`;
}
