// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 白板的多选接在批注的 `picks` 上：开没开着、加减的是哪一列都由它认，这里把结果写进 `tools/many.ts` 给画布看。 */
import { toast } from '@openartifactsai/ui';
import { LEAST_WORDS } from '@openartifactsai/editor-kit';
import { expandSelectionToGroups, type ElementId } from '@openartifactsai/whiteboard-core';
import { boardElements } from '../services/actions.ts';
import { cancelBoardGesture } from '../canvas/surface.ts';
import { announce } from '../services/announce.ts';
import { useBoard } from '../state/board.ts';
import { lookingBack, useLookingBack } from '../state/looking-back.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { connectManyDesk, manyIds, useMany, type ManyDesk } from '../tools/many.ts';
import { placeOn, wholeIds } from './board-places.ts';
import { boardComments, useComments } from './comments.ts';

const counted = (what: string): void => announce(`${what}，一共 ${manyIds().length} 处`);

const desk: ManyDesk = {
  start(fresh) {
    const picks = boardComments.picks!;
    if (lookingBack() || useComments.getState().adding) return;
    const { tool, pick } = useTool.getState();
    if (tool !== 'select') pick({ tool: 'select' });
    // 正写着的那句话还能再加就给它加，不然先放在原处。
    if (!fresh && picks.begin()) return;
    if (useComments.getState().open) useComments.getState().setDraft(null);
    picks.begin();
  },
  add(ids) {
    if (ids.length === 0) return;
    const how = boardComments.picks!.add(ids.map(placeOn));
    // 加不下的由 `picks` 说；写不进去的在这里说，不声不响就成了「点了没反应」。
    if (how === 'refused') toast.add({ title: '这几样加不进去' });
    if (how === 'added') counted('加上了');
  },
  toggle(id) {
    const picks = boardComments.picks!;
    const ids = [...expandSelectionToGroups(boardElements(), new Set([id]), new Set())];
    const places = picks.places();
    const on = (one: ElementId) => places.find(({ anchor }) => wholeIds(anchor)?.[0] === one);
    if (!ids.every(on)) return desk.add(ids);
    if (picks.fromCard() && ids.length === places.length) return void toast.add({ title: LEAST_WORDS });
    for (const one of ids) picks.drop(on(one)!.id);
    counted('去掉了');
  },
};

/** 拿起别的工具、进批注模式、看旧版本，都不再加减；反过来，一开始加减，批注模式就让开。回答停掉的函数。 */
export function connectMany(): () => void {
  const leave = (): void => boardComments.picks?.done();
  const follow = (): void => {
    const { adding, open } = useComments.getState();
    const { on, said } = useMany.getState();
    const ids = open?.places.flatMap((one) => wholeIds(one.anchor) ?? []) ?? [];
    const next = ids.length === 0 ? null : said && String(said) === String(ids) ? said : ids;
    if (on === adding && next === said) return;
    // 正拖着的框是给那一列加的：不再加减了，它当场作废，松手什么也不做。Esc 先归 `hostPicking`，画布自己听不到。
    if (on && !adding) cancelBoardGesture();
    useMany.setState({ on: adding, said: next, ...(on === adding ? {} : { framed: [], focus: null }) });
    if (on || !adding) return;
    const { edit, setCropping, pickLayer, clear } = useSelection.getState();
    edit(null);
    setCropping(null);
    pickLayer(null);
    // 加减的是那句话说的几样，原来选中的不留着，免得以为也算。
    if (open) clear();
    // 两种状态不同时开着，不管加减从哪儿开始。放在最后：这时 `adding` 已经是真的，写着的那句话才不会跟着批注模式收走。
    const { commentMode, setCommentMode } = useTool.getState();
    if (commentMode) setCommentMode(false);
  };
  // 说着的、没写完的几样里有没了的：去掉，跟人说一声。
  const check = (): void => { if (useBoard.getState().revealed) boardComments.picks?.check(); };
  follow();
  const stops = [
    connectManyDesk(desk),
    useTool.subscribe((now) => { if (now.tool !== 'select' || now.commentMode) leave(); }),
    useLookingBack.subscribe((now) => { if (now.on) leave(); }),
    useComments.subscribe(follow),
    useComments.subscribe((state, before) => { if (state.available !== before.available) check(); }),
    useBoard.subscribe((state, before) => { if (state.byId !== before.byId || state.revealed !== before.revealed) check(); }),
  ];
  return () => {
    for (const stop of stops) stop();
    useMany.setState({ on: false, said: null, framed: [], focus: null });
  };
}
