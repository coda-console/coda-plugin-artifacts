// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「⋯」、右键和长按的那一层，全部平铺。
 * 不能做的分三种：根本用不上的不出；一看就明白的（已经在最上面）变灰；要解释的（表格只剩一行、还没复制过）照样能按，按了由动作自己说原因。
 */

import { arrowLineStyle, everyArrowEndId, gridArrangeRects, groupBoundsCells, planGroupSelection, planUngroupSelection, reorderElements, stickersOnHosts, type ElementId } from '@openartifactsai/whiteboard-core';
import type { Act, Item, Rows, Switch } from '@openartifactsai/editor-kit/chrome';
import { chosenLook, whatIs, type Cell, type Facts, type Hands, type Look, type Point } from './facts.ts';

import { cellRows, heatSwitches, keysLabel, kindRow, rowsOf } from './rows.ts';

/** 选中的能不能整理成格子（同 `services/actions.ts` 的 `canTidy`）。 */
export function canTidy(facts: Facts, ids: ReadonlySet<ElementId>): boolean {
  const { elements, measures } = facts;
  return gridArrangeRects(groupBoundsCells(elements.filter((element) => ids.has(element.id)), elements, measures).cells, elements, measures).length >= 2;
}

/** 能不能组合、取消组合：已经是一组的只能取消。 */
export function grouping(facts: Facts, look: Look): { group: boolean; ungroup: boolean } {
  const ids = new Set(look.all.map((element) => element.id));
  return { group: !('refused' in planGroupSelection(facts.elements, ids)), ungroup: !('refused' in planUngroupSelection(facts.elements, ids)) };
}

/** 只选了箭头、两头挂着的东西没一起选：复制不出来。 */
export function looseArrows(look: Look): boolean {
  const ids = new Set(look.all.map((element) => element.id));
  return look.all.every((element) => element.type === 'arrow' && !everyArrowEndId(element, (id) => ids.has(id)));
}

/** 已经在最上面、最下面（骑在上面的贴纸跟着一起算）。 */
function arrangeable(facts: Facts, look: Look, to: 'front' | 'back'): boolean {
  const { elements, measures } = facts;
  const ids = new Set(look.all.map((element) => element.id));
  const content = { elements } as Parameters<typeof reorderElements>[0];
  return reorderElements(content, new Set([...ids, ...stickersOnHosts(ids, elements, measures)]), to) !== content;
}

function linkActs(facts: Facts, { send }: Pick<Hands, 'send'>): Act[] {
  return facts.links.map(({ href, label, inBoard }, index) => ({ kind: 'act', id: `open-${index}`, label: `${inBoard ? '前往' : '打开'} ${label}`, goto: inBoard, run: () => send({ do: 'open-link', href }) }));
}

function arrangeActs(facts: Facts, look: Look, { send }: Pick<Hands, 'send'>): Act[] {
  if (look.mode === 'layer')
    return (['front', 'back'] as const).map((to) => ({ kind: 'act', id: to, label: to === 'front' ? '置顶' : '置底', disabled: facts.layer?.[to] !== undefined, run: () => send({ do: 'layer', action: to }) }));
  const key = (to: 'front' | 'back'): string => {
    const bracket = to === 'front' ? ']' : '[';
    return facts.letterKeys ? bracket : keysLabel(facts, bracket, facts.apple ? { mod: true, alt: true } : { mod: true, shift: true });
  };
  return (['front', 'back'] as const).map((to) => ({ kind: 'act', id: to, label: to === 'front' ? '置顶' : '置底', disabled: !arrangeable(facts, look, to), keys: key(to), run: () => send({ do: 'arrange', to }) }));
}

const lockAct = (facts: Facts, look: Look, { send }: Pick<Hands, 'send'>): Act => ({ kind: 'act', id: 'lock', label: look.locked ? '解锁' : '锁定', keys: keysLabel(facts, 'L', { mod: true, shift: true }), run: () => send({ do: 'lock' }) });

function groupActs(facts: Facts, look: Look, { send }: Pick<Hands, 'send'>): Act[] {
  if (look.locked) return [];
  const { group, ungroup } = grouping(facts, look);
  return [
    ...(group ? [{ kind: 'act', id: 'group', label: '组合', keys: keysLabel(facts, 'G', { mod: true }), run: () => send({ do: 'group' }) } as const] : []),
    ...(ungroup ? [{ kind: 'act', id: 'ungroup', label: '取消组合', keys: keysLabel(facts, 'G', { mod: true, shift: true }), run: () => send({ do: 'ungroup' }) } as const] : []),
  ];
}

/** 只有一样时：打开它的链接、改代码。 */
function openRows(facts: Facts, look: Look, hands: Pick<Hands, 'send'>): Item[][] {
  const { one } = look;
  const code: Act | false = one !== undefined && whatIs(one) === 'html' && !look.locked && facts.editable && { kind: 'act', id: 'code', label: '改代码', goto: true, run: () => hands.send({ do: 'edit', id: one.id }) };
  return rowsOf(...linkActs(facts, hands).map((act) => [act]), [code]);
}

/** 指着文件的链接卡：拉大看里面，或收成小卡。选中条和右键是同一颗。 */
export function cardAct(facts: Facts, look: Look, { send }: Pick<Hands, 'send'>): Act | undefined {
  const { one } = look;
  const what = facts.card;
  return one !== undefined && what !== null ? { kind: 'act', id: what, label: what === 'look-inside' ? '看里面' : '收成小卡', run: () => send({ do: what, id: one.id }) } : undefined;
}

const copyLink = (look: Look, { send }: Pick<Hands, 'send'>): Act | undefined => look.one && { kind: 'act', id: 'copy-link', label: '复制链接', run: () => send({ do: 'copy-link', id: look.one!.id }) };

/** 选中条的「⋯」。图里选中一层时，只有这一层的置顶、置底。 */
export function moreRows(facts: Facts, look: Look, hands: Hands): Rows {
  if (look.mode === 'layer') return rowsOf(...arrangeActs(facts, look, hands).map((act) => [act]));
  // 链接卡的「打开」就摆在条上，这里不再有一条。
  const links = look.one?.type === 'link' ? [] : facts.links;
  return rowsOf(
    ...openRows({ ...facts, links }, look, hands),
    kindRow(look, hands),
    ...[...arrangeActs(facts, look, hands), lockAct(facts, look, hands), ...groupActs(facts, look, hands), copyLink(look, hands)].map((act) => [act]),
  );
}

/** 在选中的东西上右键、长按。`cell`：指着表格的哪一格；`at`：指着白板上哪里。 */
export function itemMenu(facts: Facts, hands: Hands, at: Point | null, cell: Cell | null): Rows {
  const look = chosenLook(facts);
  if (look === null) return [];
  const { send, draw } = hands;
  const act = (id: 'cut' | 'copy' | 'duplicate', label: string, key: string): Act => ({ kind: 'act', id, label, keys: keysLabel(facts, key, { mod: true }), run: () => send({ do: id }) });
  const copy = act('copy', '复制', 'C');
  const zoom: Act = { kind: 'act', id: 'zoom-selection', label: '放大到选中的', goto: true, ...(facts.letterKeys ? { keys: '⇧2' } : {}), run: () => send({ do: 'zoom-selection' }) };
  if (!facts.editable) return rowsOf(...openRows(facts, look, hands), [copy], [copyLink(look, hands)], [zoom]);
  const paste: Act = { kind: 'act', id: 'paste', label: '粘贴', keys: keysLabel(facts, 'V', { mod: true }), disabled: facts.noPaste ?? false, run: () => send({ do: 'paste', at }) };
  const duplicate = act('duplicate', '副本', 'D');
  const layers: Item | undefined = facts.layered || look.mode === 'layer' ? { kind: 'custom', id: 'layer-list', mount: draw.layers(at) } : undefined;
  if (look.locked) return rowsOf(...openRows(facts, look, hands), [lockAct(facts, look, hands)], [copy, paste, duplicate], [copyLink(look, hands)], [zoom]);
  if (look.mode === 'layer') {
    const hide: Act = { kind: 'act', id: 'hide', label: '隐藏', disabled: facts.layer?.hide !== undefined, run: () => send({ do: 'layer', action: 'hide' }) };
    return rowsOf([layers], ...[...arrangeActs(facts, look, hands), hide, lockAct(facts, look, hands), copyLink(look, hands), zoom].map((item) => [item]));
  }
  const { one } = look;
  const ids = new Set(look.all.map((element) => element.id));
  const inCell = cell !== null && one?.id === cell.table;
  return rowsOf(
    ...openRows(facts, look, hands),
    [cardAct(facts, look, hands)],
    [inCell && facts.say && { kind: 'act', id: 'say', label: '在这里说一句', goto: true, run: () => send({ do: 'say', at: null, cell }) }],
    [one?.type === 'container' && { kind: 'act', id: 'rename', label: one.text.trim() === '' ? '加标题' : '改名', goto: true, run: () => send({ do: 'edit', id: one.id }) }],
    kindRow(look, hands),
    ...(inCell ? [...cellRows(cell, hands), heatSwitches(facts, cell, hands)] : []),
    [layers],
    [act('cut', '剪切', 'X'), copy, paste, duplicate],
    ...[...arrangeActs(facts, look, hands), lockAct(facts, look, hands), ...groupActs(facts, look, hands)].map((item) => [item]),
    [look.mode === 'many' && canTidy(facts, ids) && { kind: 'act', id: 'tidy', label: '整理排列', run: () => send({ do: 'tidy' }) }],
    [copyLink(look, hands)],
    [zoom],
    [{ kind: 'act', id: 'delete', label: '删除', keys: facts.apple ? '⌫' : 'Delete', run: () => send({ do: 'delete' }) }],
  );
}

/** 在空白处右键、长按。 */
export function boardMenu(facts: Facts, { send }: Pick<Hands, 'send'>, at: Point | null): Rows {
  const flowing = facts.elements.some((element) => element.type === 'arrow' && arrowLineStyle(element) === 'flowing');
  const setting = (what: 'letterKeys' | 'wheelZooms' | 'animateLines', label: string): Switch => ({ kind: 'switch', id: what, label, on: facts[what], toggle: () => send({ do: 'set', what, on: !facts[what] }) });
  return rowsOf(
    [facts.editable && facts.say && { kind: 'act', id: 'say', label: '在这里说一句', goto: true, run: () => send({ do: 'say', at }) }],
    [facts.editable && { kind: 'act', id: 'paste', label: '粘贴', keys: keysLabel(facts, 'V', { mod: true }), disabled: facts.noPaste ?? false, run: () => send({ do: 'paste', at }) }],
    [facts.elements.length > 0 && { kind: 'act', id: 'select-all', label: '全选', keys: keysLabel(facts, 'A', { mod: true }), run: () => send({ do: 'select-all' }) }],
    ...facts.sections.map(({ id, title }) => [{ kind: 'act', id: `go-${id}`, label: `去「${title}」`, goto: true, run: () => send({ do: 'go', id }) } as const]),
    [!facts.touch && setting('letterKeys', '单键快捷键')],
    [!facts.touch && setting('wheelZooms', '滚动时缩放')],
    [flowing && setting('animateLines', '线条动画')],
  );
}
