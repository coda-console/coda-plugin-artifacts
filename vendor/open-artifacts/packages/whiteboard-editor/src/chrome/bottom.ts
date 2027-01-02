// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边：往白板上加东西、撤销重做、看全部。iPhone 上同一套铺在 ＋ 里，拿起画笔时底下换成笔的那一条（`penTools`）。
 * 没有「选择」和「抓手」：不拿工具就是选择，再点一下当前的工具放下它。
 * 用鼠标是拿起工具、去画面上放；用手指点一下就放在眼前的空处（`lib/free-spot.ts`），只有画笔是拿起来画。
 */

import { SHAPE_KIND_LABELS, themedInkColor, type HexColor, type InkColor, type ShapeKind } from '@openartifactsai/whiteboard-core';
import type { Act, BarItem, Bottom, Choice, Groups, Opener, Rows } from '@openartifactsai/editor-kit/chrome';
import { BASIC_SHAPE_KINDS, MORE_SHAPE_KINDS, samePick, toolShortcutKey, type ToolPick } from '../lib/tools.ts';
import type { Facts, Hands } from './facts.ts';
import { ERASER, MANY, shapeIcon } from './icons.ts';
import { inkOptions, keysLabel, rowsOf } from './rows.ts';

const SELECT: ToolPick = { tool: 'select' };

/** 笔的三档粗细，白板上的长度；中是原来的那一种。 */
export const PEN_WIDTHS = [{ width: 2, label: '细' }, { width: 4, label: '中' }, { width: 8, label: '粗' }] as const;

const eraser = (facts: Facts, { send }: Pick<Hands, 'send'>): Act => ({ kind: 'act', id: 'eraser', label: '橡皮', icon: ERASER, on: facts.tool.erasing, run: () => send({ do: 'erase', on: !facts.tool.erasing }) });

/** 粗细和橡皮；墨色一排、加一种颜色、去掉正拿着的那种（别人加的也能去，只是不再摆出来，画过的不变）。拿着橡皮时，点一档粗细、一种颜色就换回笔。 */
function inkRows(facts: Facts, hands: Hands, rub: boolean): Rows {
  const { send, draw } = hands;
  const { ink, width, erasing } = facts.tool;
  const shared = facts.inks.some(({ color }) => color === ink);
  return rowsOf(
    [
      { kind: 'choice', id: 'width', label: '粗细', value: erasing ? null : String(width), options: PEN_WIDTHS.map((one) => ({ value: String(one.width), label: one.label })), pick: (value) => send({ do: 'pen-width', width: Number(value) }) },
      rub && { ...eraser(facts, hands), text: true },
    ],
    [{ kind: 'swatches', id: 'ink', label: '笔迹颜色', value: erasing ? null : ink, options: inkOptions(facts), pick: (color) => send({ do: 'ink', color: color as InkColor }) }],
    [{ kind: 'custom', id: 'mix', mount: draw.mix() }],
    [shared && { kind: 'act', id: 'forget-ink', label: '去掉这种颜色', run: () => send({ do: 'forget-ink', color: ink as HexColor }) }],
  );
}

export function bottomTools(facts: Facts, hands: Hands): Bottom {
  const { send, draw } = hands;
  const view = (id: 'fit' | 'zoom-in' | 'zoom-out', label: string, keys: string): Act => ({ kind: 'act', id, label, icon: id, goto: id === 'fit', keys, run: () => send({ do: id }) });
  const fit = view('fit', '看全部', facts.letterKeys ? '⇧1' : keysLabel(facts, '0', { mod: true }));
  const many: Act = { kind: 'act', id: 'many', label: '多选', icon: MANY, goto: true, card: true, ...(facts.touch ? {} : { text: true, short: true }), run: () => send({ do: 'many' }) };
  // 手指是捏着缩放，不摆缩小、放大。
  const views: BarItem[] = facts.touch ? [fit] : [...(facts.many ? [many] : []), { ...view('zoom-out', '缩小', keysLabel(facts, '−', { mod: true })), wide: true }, fit, { ...view('zoom-in', '放大', keysLabel(facts, '+', { mod: true })), wide: true }];
  if (!facts.editable) return { groups: [views], phone: fit };

  const { tool } = facts;
  const holds = (pick: ToolPick): boolean => samePick(tool, pick);
  const key = (pick: ToolPick): Partial<Act> => {
    const keys = facts.touch ? undefined : toolShortcutKey(pick.tool, facts.letterKeys, pick.kind);
    return keys === undefined ? {} : { keys: keys.replace('shift+', '⇧') };
  };
  const add = (id: string, label: string, icon: Act['icon'], pick: ToolPick): Act => ({
    kind: 'act', id, label, ...(icon !== undefined ? { icon } : {}), on: holds(pick), tool: true, goto: true, ...key(pick),
    run: () => send(facts.touch ? { do: 'put', pick } : { do: 'take', pick: holds(pick) ? SELECT : pick }),
  });
  const shape = (kind: ShapeKind): Act => add(`shape-${kind}`, SHAPE_KIND_LABELS[kind], shapeIcon(kind), { tool: 'shape', kind });
  const holdsShape = tool.tool === 'shape' || tool.tool === 'arrow';
  const holdsPen = tool.tool === 'pen';
  const release = () => send({ do: 'take', pick: SELECT });
  const shapes: Opener = {
    kind: 'open', id: 'shape', label: '形状', icon: 'shape', on: holdsShape, tool: true, unroll: true,
    ...(holdsShape ? { toggleOff: release } : {}),
    rows: () => [[...BASIC_SHAPE_KINDS.map(shape), ...MORE_SHAPE_KINDS.slice(0, 5).map(shape)], [...MORE_SHAPE_KINDS.slice(5).map(shape), add('arrow', '箭头', 'arrow', { tool: 'arrow' })]],
  };
  const pen: Opener = {
    kind: 'open', id: 'pen', label: '画笔', icon: 'pen', on: holdsPen, tool: true, ...(!holdsPen ? { press: () => send({ do: 'take', pick: { tool: 'pen' } }) } : {}), dismiss: release, rows: () => inkRows(facts, hands, true),
  };
  const image: Opener = {
    kind: 'open', id: 'image', label: '图片和贴纸', icon: 'image', on: tool.tool === 'sticker', tool: true, unroll: true,
    ...(tool.tool === 'sticker' ? { toggleOff: release } : {}),
    rows: () => [[{ kind: 'act', id: 'upload', label: '上传图片', icon: 'image', text: true, run: () => send({ do: 'upload' }) }], [{ kind: 'custom', id: 'stickers', mount: draw.stickers() }]],
  };
  const files: Opener = { kind: 'open', id: 'files', label: '文件', icon: 'file', again: true, rows: () => [[{ kind: 'custom', id: 'file-list', mount: draw.files() }]] };
  const into = (rank: number): Pick<BarItem, 'fold'> => ({ fold: { into: 'shape', rank } });
  if (facts.touch) return { groups: phoneAdds(facts, hands, { add, pen, image, files, fit, many }), phone: 'add' };
  const groups: Groups = [
    [
      { ...add('note', '便签', 'note', { tool: 'note' }), ...into(5) }, { ...add('text', '文字', 'text', { tool: 'text' }), ...into(4) }, shapes, pen, { ...image, ...into(1) }, { ...files, ...into(0) },
      { ...add('table', '表格', 'table', { tool: 'table' }), wide: true, ...into(2) }, { ...add('frame', '分区', 'frame', { tool: 'container' }), wide: true, ...into(3) },
    ],
    historyActs(facts, hands),
    views,
  ];
  return { groups, phone: 'add' };
}

/**
 * iPhone 的 ＋：最上一排是常用的，带字；形状两排只有图标；贴纸一行横着滑；最下面撤销、重做、看全部。
 * 最上一排六颗、形状一排七个，照那一层最宽 320、每颗至少 44 排的。
 */
function phoneAdds(facts: Facts, hands: Hands, { add, pen, image, files, fit, many }: { many: Act; add(id: string, label: string, icon: Act['icon'], pick: ToolPick): Act; pen: Opener; image: Opener; files: Opener; fit: Act }): Groups {
  const { send } = hands;
  const kinds = [...BASIC_SHAPE_KINDS, ...MORE_SHAPE_KINDS];
  const shapes = kinds.map((kind) => ({ value: kind as string, label: SHAPE_KIND_LABELS[kind], icon: shapeIcon(kind), pick: { tool: 'shape', kind } as ToolPick }));
  const all = [...shapes, { value: 'arrow', label: '箭头', icon: 'arrow' as const, pick: { tool: 'arrow' } as ToolPick }, { value: 'frame', label: '分区', icon: 'frame' as const, pick: { tool: 'container' } as ToolPick }];
  const put = (value: string): void => {
    const found = all.find((one) => one.value === value);
    if (found) send({ do: 'put', pick: found.pick });
  };
  const row = (id: string, from: number, to: number): Choice => ({ kind: 'choice', id, label: '形状', value: null, options: all.slice(from, to).map(({ value, label, icon }) => ({ value, label, icon })), pick: put });
  return [
    [
      add('note', '便签', 'note', { tool: 'note' }), add('text', '文字', 'text', { tool: 'text' }), pen,
      { kind: 'act', id: 'upload', label: '图片', icon: 'image', run: () => send({ do: 'upload' }) }, files, add('table', '表格', 'table', { tool: 'table' }),
      { kind: 'open', id: 'shape', label: '形状', icon: 'shape', unroll: true, rows: () => [[row('shapes', 0, 7)], [row('shapes-more', 7, all.length)]] },
      { ...image, rows: () => [[{ kind: 'custom', id: 'stickers', mount: hands.draw.stickers() }]] },
    ],
    [...historyActs(facts, hands), fit, many],
  ];
}

function historyActs(facts: Facts, { send }: Pick<Hands, 'send'>): Act[] {
  return [
    { kind: 'act', id: 'undo', label: '撤销', icon: 'undo', disabled: !facts.undo, keys: keysLabel(facts, 'Z', { mod: true }), run: () => send({ do: 'undo' }) },
    { kind: 'act', id: 'redo', label: '重做', icon: 'redo', disabled: !facts.redo, keys: keysLabel(facts, 'Z', { mod: true, shift: true }), run: () => send({ do: 'redo' }) },
  ];
}

/** iPhone 上拿着笔时底下的一条：颜色和粗细、橡皮、撤销重做；「完成」由外框摆，按了就是放下笔。没拿着笔是 null。 */
export function penTools(facts: Facts, hands: Hands): { groups: Groups; done(): void } | null {
  if (!facts.touch || !facts.editable || facts.tool.tool !== 'pen') return null;
  return {
    groups: [[{ kind: 'open', id: 'pen-ink', label: '笔的颜色和粗细', icon: { swatch: themedInkColor(facts.tool.ink, facts.scheme) }, rows: () => inkRows(facts, hands, false) }, eraser(facts, hands)], historyActs(facts, hands)],
    done: () => hands.send({ do: 'take', pick: SELECT }),
  };
}
