// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 选中条上有哪几颗，每一颗点开的一层里有什么。最后的「说一句」和有面板时最前的一颗由外框摆，这里只说有没有。
 * 宽窄不分两份：只在宽处摆的标 `wide`（窄处它在哪一层里另有一份），放不下时先收的标 `fold`。
 */

import { alignmentUnits, withoutLockedIds } from '@openartifactsai/whiteboard-core';
import type { Act, BarItem, Groups, Opener, Selection } from '@openartifactsai/editor-kit/chrome';
import { barLook, whatIs, type Facts, type Hands, type Look } from './facts.ts';
import { BACKWARD, CELLS, CROP, FORWARD, HIDE, LAYERS, LINE, OPEN, PAUSE, PLAY, SCRUB, UNGROUP } from './icons.ts';
import { canTidy, grouping, looseArrows, moreRows } from './menus.ts';
import { arrowRows, cellRows, colors, edgeRows, keysLabel, listAct, markActs, textAlignChoice, textRows, worded } from './rows.ts';

const list = (...items: (BarItem | undefined | false)[]): BarItem[] => items.filter((item): item is BarItem => item !== undefined && item !== false);

export function selectionTools(facts: Facts, hands: Hands): Omit<Selection, 'rect'> | null {
  const look = barLook(facts);
  if (look === null) return null;
  const { send } = hands;
  const groups = toolsOf(facts, look, hands).filter((group) => group.length > 0);
  if (groups.length === 0) return null;
  const typing = look.mode === 'typing' || look.mode === 'cell';
  return {
    tools: groups,
    ...(facts.panel && look.mode === 'one' ? { panel: () => send({ do: 'panel' }) } : {}),
    ...(facts.say && facts.editable && !typing ? { say: () => send({ do: 'say', at: null }) } : {}),
  };
}

function toolsOf(facts: Facts, look: Look, hands: Hands): Groups {
  const { send, draw } = hands;
  const painted = colors(facts, look, hands);
  // `rows()` 是打开那一刻才问的；这里拿的是交这一条时的快照，内容一变条就整个重交。
  const color: Opener | undefined = painted && { kind: 'open', id: 'color', label: '颜色', icon: painted.icon, rows: () => painted.rows };
  const text: Opener | undefined = worded(look).length > 0 ? { kind: 'open', id: 'text', label: '文字', icon: 'aa', rows: () => textRows(facts, look, hands) } : undefined;
  const line: Opener | undefined = arrowRows(look, hands).length > 0 ? { kind: 'open', id: 'line', label: '线条', icon: LINE.solid, rows: () => arrowRows(look, hands) } : undefined;
  const remove: Act = { kind: 'act', id: 'delete', label: '删除', icon: 'trash', keys: facts.apple ? '⌫' : 'Delete', run: () => send({ do: 'delete' }) };
  const unlock: Act = { kind: 'act', id: 'lock', label: '解锁', icon: 'unlock', text: true, keys: keysLabel(facts, 'L', { mod: true, shift: true }), run: () => send({ do: 'lock' }) };

  if (look.mode === 'watch') return [videoTools(facts, look, hands)];

  if (look.mode === 'typing' || look.mode === 'cell') {
    const link: Opener = { kind: 'open', id: 'link', label: '链接', icon: 'link', on: facts.typed?.link === true, rows: () => [[{ kind: 'custom', id: 'link-box', mount: draw.link('typed') }]] };
    const cell = look.cell;
    return [
      list(...markActs(facts, look, hands), listAct(facts, look, hands), (facts.typed?.canMark ?? true) && link),
      list(text, color, cell && { kind: 'open', id: 'cells', label: '行列', icon: CELLS, rows: () => cellRows(cell, hands) }),
    ];
  }

  if (look.mode === 'layer') {
    const no = facts.layer ?? {};
    return [
      [
        { kind: 'open', id: 'layers', label: '图层', icon: LAYERS, rows: () => [[{ kind: 'custom', id: 'layer-list', mount: draw.layers(null) }]] },
        { kind: 'act', id: 'forward', label: '上移一层', icon: FORWARD, disabled: no.forward !== undefined, run: () => send({ do: 'layer', action: 'forward' }) },
        { kind: 'act', id: 'backward', label: '下移一层', icon: BACKWARD, disabled: no.backward !== undefined, run: () => send({ do: 'layer', action: 'backward' }) },
        { kind: 'act', id: 'hide', label: '隐藏', icon: HIDE, disabled: no.hide !== undefined, run: () => send({ do: 'layer', action: 'hide' }) },
        more(facts, look, hands),
      ],
    ];
  }

  if (look.mode === 'many') {
    if (look.locked) return [[unlock]];
    const { group, ungroup } = grouping(facts, look);
    const free = withoutLockedIds(facts.elements, new Set(look.all.map((element) => element.id)));
    const tidy = canTidy(facts, free);
    const alignable = alignmentUnits(facts.elements, free, facts.measures).length > 1;
    return [
      list(
        color,
        text,
        line,
        (alignable || tidy) && { kind: 'open', id: 'edges', label: '对齐', icon: 'align', rows: () => edgeRows(facts, tidy, hands) },
        group
          ? { kind: 'act', id: 'group', label: '组合', icon: 'group', keys: keysLabel(facts, 'G', { mod: true }), run: () => send({ do: 'group' }) }
          : ungroup && { kind: 'act', id: 'ungroup', label: '取消组合', icon: UNGROUP, keys: keysLabel(facts, 'G', { mod: true, shift: true }), run: () => send({ do: 'ungroup' }) },
        remove,
      ),
    ];
  }

  const one = look.one!;
  const what = whatIs(one);
  const [firstLink] = facts.links;
  const open: Act | undefined = what === 'link' && firstLink !== undefined ? { kind: 'act', id: 'open', label: firstLink.inBoard ? '前往' : '打开', icon: OPEN, text: true, goto: firstLink.inBoard, run: () => send({ do: 'open-link', href: firstLink.href }) } : undefined;
  if (look.locked) return [list(...(what === 'video' ? videoTools(facts, look, hands) : []), open, unlock)];

  const align = worded(look);
  return [
    list(
      ...(what === 'video' ? videoTools(facts, look, hands) : []),
      open,
      color,
      text,
      line,
      what === 'image' && { kind: 'act', id: 'crop', label: '裁剪', icon: CROP, goto: true, run: () => send({ do: 'crop', id: one.id }) },
      facts.layered && { kind: 'open', id: 'layers', label: '图层', icon: LAYERS, rows: () => [[{ kind: 'custom', id: 'layer-list', mount: draw.layers(null) }]] },
      // 视频存不下链接（规整时会丢掉），所以只有图片有。
      what === 'image' && one.type === 'image' && { kind: 'open', id: 'link', label: '链接', icon: 'link', on: one.href !== undefined, unroll: true, fold: { into: 'more', rank: 2 }, rows: () => [[{ kind: 'custom', id: 'link-box', mount: draw.link('image') }]] },
      what === 'section' && { kind: 'act', id: 'rename', label: one.type === 'container' && one.text.trim() === '' ? '加标题' : '改名', goto: true, run: () => send({ do: 'edit', id: one.id }) },
      ...markActs(facts, look, hands).filter((act) => act.id === 'bold').map((act) => ({ ...act, wide: true })),
      align.length > 0 && { kind: 'open', id: 'align', label: '对齐', icon: 'align', wide: true, rows: () => [[textAlignChoice(align, hands)]] },
      { kind: 'act', id: 'lock', label: '锁定', icon: 'lock', wide: true, keys: keysLabel(facts, 'L', { mod: true, shift: true }), run: () => send({ do: 'lock' }) },
      !looseArrows(look) && { kind: 'act', id: 'duplicate', label: '副本', icon: 'copy', fold: { into: 'more', rank: 1 }, keys: keysLabel(facts, 'D', { mod: true }), run: () => send({ do: 'duplicate' }) },
      remove,
      more(facts, look, hands),
    ),
  ];
}

const more = (facts: Facts, look: Look, hands: Hands): Opener => ({ kind: 'open', id: 'more', label: '更多', icon: 'more', rows: () => moreRows(facts, look, hands) });

function videoTools(facts: Facts, look: Look, { send, draw }: Hands): BarItem[] {
  const { id } = look.one!;
  const playing = facts.playing === id;
  return [
    { kind: 'act', id: 'play', label: playing ? '暂停' : '播放', icon: playing ? PAUSE : PLAY, run: () => send({ do: 'play', id }) },
    { kind: 'open', id: 'scrub', label: '进度和声音', icon: SCRUB, rows: () => [[{ kind: 'custom', id: 'scrub-box', mount: draw.scrub(id) }]] },
  ];
}

