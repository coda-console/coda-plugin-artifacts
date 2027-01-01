// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/// <reference path="./worker.d.ts" />
/**
 * 图片编辑器的入口：图是一层层叠起来的，画面在这里现合成，用的就是写回文件的那份代码（宿主载入 `lib/image/` 交过来，不打进这个包）。
 *
 * 只认宿主给的能力（`window.openartifacts`），不认模块的路由。对宿主的约定和别的编辑器一样：`mount(容器, 作用域)` 回答同步卸载的函数。
 * 图层只有宿主那一份（`layers`），这里不另存；人做的每一步经 `act` 交出去，当场就看得见。
 */
import { fileFacts, touchLayout, tuckedStore } from '@openartifactsai/editor-kit/chrome/facts';
import { assistantHalves } from '@openartifactsai/editor-kit/chrome/halves';
import { mountChrome } from '@openartifactsai/editor-kit/chrome/mount';
import { connectTalk } from '@openartifactsai/editor-kit/react';
import { createStrips } from '@openartifactsai/editor-kit/ask/react';
import { connectHost } from '@openartifactsai/editor-kit/session';
import { toast } from '@openartifactsai/ui';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { AgentCapability, CommentsCapability, FocusCapability, HistoryCapability, LayerReceipt, LayersCapability, LinksCapability, ProposalsCapability } from '@openartifactsai/runtime';
import { createElement } from 'react';
import { createAreaBar } from './area-bar.ts';
import { createBackstage } from './area-back.ts';
import { createDraft } from './area-draft.ts';
import { createAreaDraw } from './area-draw.ts';
import { connectAreaHands } from './area-hands.ts';
import { createAreaKeep } from './area-keep.ts';
import { createAreaMend } from './area-mend.ts';
import { createAreaStore, unsaved } from './area-store.ts';
import AreaThread from './area-worker.ts?worker&inline';
import { createPictureAsk, type PictureAsk } from './ask.ts';
import { connectBottom } from './bottom.ts';
import { createCamera, type Place } from './camera.ts';
import { connectCrop, type CropScreen } from './crop-screen.ts';
import { createDesk } from './desk.ts';
import { connectFocus, placeIn, type PageFocus } from './focus.ts';
import { createFonts, inkOf } from './fonts.ts';
import { connectHands } from './hands.ts';
import { connectLayers } from './layers.ts';
import { connectVersions, type Versions } from './old-version.ts';
import { createMasks } from './masks.ts';
import { createOutline } from './outline.ts';
import { mountOver } from './over.tsx';
import { createPickAsk, createSeer } from './pick-ask.ts';
import { createPickGate } from './pick-gate.ts';
import { createPicker } from './pick.ts';
import { createPieces } from './pieces.ts';
import { createPlacing } from './place.ts';
import { mountProps } from './props.tsx';
import { createRemarks } from './remarks.ts';
import { createRims } from './rims.ts';
import { RemarksView } from './RemarksView.tsx';
import { connectSelection } from './selection.ts';
import { boundsOf, createSight, FRAME, type Bounds, type Loop, type Point } from './sight.ts';
import { createStage } from './stage.ts';
import { connectStatus } from './status.ts';
import { createThumbs } from './thumbs.ts';
import { connectTune, type Tune } from './tune.ts';
import { createTyping } from './typing.ts';
import { watched } from './watch.ts';
import './styles.css';

/** 同时留着的原图块最多多少点、画好的格子最多几格、眼前用不着的蒙版一共多少格、撤销还拿得回来的圈一共多少字节：iPhone 上内存紧，超了整页会被系统收掉。 */
const KEEPS = { touch: { pixels: 16e6, cells: 200, masks: 24e6, rings: 32e6 }, mouse: { pixels: 64e6, cells: 600, masks: 96e6, rings: 128e6 } };
/** 没放大时，画面离两边多远（iPhone 顶到边）。 */
const SIDE = 12;
/** 助手改过的一层亮多久，毫秒。 */
const FLASH_MS = 1600;

interface Caps { layers: LayersCapability; comments: CommentsCapability | null; agent: AgentCapability | null; links: LinksCapability | null; history: HistoryCapability | null; proposals: ProposalsCapability | null; focus: FocusCapability | null }

function open(content: HTMLElement, scope: string, chrome: Chrome, touch: boolean, caps: Caps): () => void {
  const { layers } = caps;
  const put = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string, into: HTMLElement): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    node.className = name;
    into.append(node);
    return node;
  };
  const stage = put('div', 'im-stage', content);
  const paper = put('div', 'im-paper', stage);
  const canvas = put('canvas', 'im-canvas', stage);
  const over = put('div', 'im-over', content);
  over.innerHTML = '<svg aria-hidden="true"></svg>';
  const marks = put('div', 'im-over', content);
  const blank = put('p', 'im-blank', content);
  blank.hidden = true;

  const room = (): { w: number; h: number; top: number; bottom: number; side: number } => {
    const { top, bottom } = chrome.layout.get().covered;
    const cropping = crop?.room();
    if (cropping) return { w: content.clientWidth, h: content.clientHeight, ...cropping };
    // 圈着的时候四边留出抓把手的地方，也离开系统从边上划的手势；底下那两条不压住画。
    if (touch && desk.hand.get().tool === 'area') return { w: content.clientWidth, h: content.clientHeight, top: top + 10, bottom: Math.max(64, bottom) + 60, side: 28 };
    return { w: content.clientWidth, h: content.clientHeight, top, bottom: Math.max(bottom, ask?.covers() ?? 0), side: touch ? 0 : SIDE };
  };
  let ask: PictureAsk | null = null;
  let crop: CropScreen | null = null;
  const keeps = touch ? KEEPS.touch : KEEPS.mouse;
  const failed = (message: string): void => {
    chrome.hint(message);
    later(false); // 不会来了的也不用再等：画面就是这样了
  };
  const pieces = createPieces({
    layers, budget: keeps.pixels,
    arrived() {
      picture.arrived();
      later(true);
    },
    failed,
  });
  const masks = createMasks({
    layers, budget: keeps.masks,
    arrived() {
      picture.arrived();
      later(true);
    },
  });
  const sight = createSight(layers.code, pieces, inkOf, masks.of);
  const camera = createCamera({
    room, near: () => crop?.crop.near() ?? null,
    paper() {
      const all = crop?.crop.extent();
      return all ? { x: all[0], y: all[1], w: all[2] - all[0], h: all[3] - all[1] } : desk.plane();
    },
  });
  const desk = createDesk({ layers, sight, camera, touch, say: (text) => chrome.hint(text), changed() {
    chrome.changed();
    strips.touched();
  } });
  const picture = createStage({ canvas, paper, code: layers.code, pieces, masks, sight, camera, most: keeps.cells, first: () => later(false), drew: () => later(false), failed });

  const frames = watched({ n: 0 });
  const backstage = createBackstage(() => new AreaThread());
  const rims = createRims({ sight, camera, masks, backstage, changed: () => later(false) });
  const fonts = createFonts(layers, () => later(false));
  const typing = createTyping({ desk, content, before: over, stage: picture, pieces, fonts, changed: () => show(), again: () => later(false), top: () => room().top });
  const remarks = createRemarks({ scope, desk, rims, caps, openPanel: (id) => tune?.open(id), preview: (n) => versions?.open(n), notify: (message) => void toast.add(message) });
  const asking = ask = createPictureAsk({ desk, chrome, content, remarks, typing: typing.on, top: () => room().top });
  const strips = createStrips(asking, { panel: remarks.panelOf, taken: remarks.taken, openPanel: (id) => tune?.open(id), touch, back: remarks.back });
  const LEVEL = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
  let versions: Versions | null = null;
  let tune: Tune | null = null;
  let focus: PageFocus | null = null;
  /** 页面藏着没有，宿主说的（plugin/view/host/shown.mjs）。 */
  const away = (): boolean => document.documentElement.hasAttribute('data-ca-away');
  const pick = (id: string): void => {
    desk.hold({ picked: { id, p: null } });
    block.props();
  };
  /** 照片上面加一层调色；人已经加过的，接着用那一层。 */
  function tone(): void {
    desk.settle();
    const had = [...sight.list(desk.docs())].reverse().find((layer) => layer.kind === 'adjust' && !layer.area && layer.by === 'person' && (layer.adjust as { type?: string }).type === 'tone');
    const id = had?.id ?? desk.newId('tone');
    if (!had) void desk.act({ do: 'add', layer: id, after: 'photo', data: { kind: 'adjust', name: desk.named('照片调色'), adjust: LEVEL } });
    pick(id);
  }
  /** 只调圈着的这一块。羽化照它的大小，10 到 40。 */
  function spot(area: Loop): { id: string; done: Promise<LayerReceipt | null> } {
    desk.hold({});
    redraw[0]!(); // 底边先换回来：不然调整面板先垫着那一条打开，下一帧再掉下去
    const [w, h] = area.type === 'pixels' ? [area.box[2], area.box[3]] : (([l, t, r, b]) => [r - l, b - t])(boundsOf(area.points)) as [number, number];
    const feather = Math.min(40, Math.max(10, Math.round(Math.min(w, h) / 80) * 10));
    const id = desk.newId('spot');
    const done = desk.act({ do: 'add', layer: id, data: { kind: 'adjust', name: desk.named('圈的一块'), adjust: LEVEL, area: { ...area, feather } } });
    pick(id);
    return { id, done };
  }
  const placing = createPlacing({ desk, content, before: over, chrome, pieces, stage: picture, free: () => asking.store.getState().full === null, again: () => later(false) });
  const thumbs = createThumbs(layers.code, pieces, masks);
  const stayed = caps.focus?.stayed?.();
  const block = connectLayers({ chrome, desk, thumb: thumbs.of, was: typeof stayed?.layers === 'boolean' ? stayed.layers : null, mount: (host, below) => mountProps(host, {
    desk, frames, below, tone, pressing: chrome.motion.hold, whole: () => uncut(),
    mending: (layer) => (mend.now()?.layer === layer ? { on: draft.ring()?.invert ?? false, flip: () => draft.turn(draft.invert) } : null),
  }) });
  const halves = assistantHalves(chrome);
  const pins = (): { x: number; y: number; w: number; h: number }[] => [...marks.querySelector('[data-comment-layer]')?.shadowRoot?.querySelectorAll('[data-comment-pin]') ?? []].map((pin) => {
    const { x, y, width: w, height: h } = pin.getBoundingClientRect();
    return { x, y, w, h };
  });
  // 图放好以后画布会换一张：现问。
  const cut = crop = connectCrop({
    chrome, desk, content, stage, over, frames, block, asking, pieces, canvas: () => stage.querySelector('.im-canvas')!, small: picture.small, core: layers.code.core, putAway: remarks.putAway,
    key: (event) => hands.key(event),
  });
  /* ---- 圈一块 ---- */

  const gate = createPickGate({ desk, chrome, content, links: caps.links, cropping: () => cut.crop.on(), changed: () => later(true) });
  const see = createSeer(desk, gate);
  const draft = createDraft({
    desk, backstage, pick: createPicker({ gate, ask: createPickAsk(desk), say: desk.say }),
    outer: (way) => desk.arrive({ do: way }).then((receipt) => receipt !== null),
    passed(ring) {
      if (!asking.store.getState().away) return false;
      // 从「请助手做」来圈的：圈好就回去接着说。认出来的先交上去，那会儿手上还是它才接
      const loop = store.save(ring);
      if (!(loop instanceof Promise)) {
        desk.hold({ area: loop });
        return true;
      }
      const came = desk.awaiting('圈的一块');
      void loop.then((area) => {
        if (desk.hand.get().ring === ring) desk.hold({ area });
      }, (error: unknown) => {
        if (desk.hand.get().ring === ring) desk.say(unsaved(error, '圈没存上，再圈一次试试'));
      }).finally(came);
      return false;
    },
    changed: () => later(true),
  });
  const store = createAreaStore({ desk, backstage, masks, rims });
  /** 圈拿到手上：手机上开着的那一块收起来。 */
  const taking = (): void => {
    if (touch) chrome.close();
  };
  const mend = createAreaMend({
    desk, draft, store, masks, changed: () => later(true),
    declined: (what, from, left, mended) => keep.declined(what, from, left, mended),
    taking() {
      remarks.dismiss();
      taking();
    },
  });
  const keep = createAreaKeep({ desk, draft, store, spot, say: remarks.say, mending: () => mend.now() !== null, cropping: cut.crop.on, taken: taking, changed: () => later(true), budget: keeps.rings });
  function uncut(): void {
    mend.cancel();
    keep.whole();
  }
  desk.onRing({
    back: (way) => keep.back(way) || draft.back(way),
    steps() {
      const { undo, redo } = draft.steps();
      return { undo: undo || keep.putting(), redo, only: mend.now() !== null, again: draft.untouched() };
    },
    waits: keep.waits, leave: mend.leave,
  });
  const ringHands = connectAreaHands({
    draft, desk, chrome, content, stage, began: () => void remarks.dismiss(), later: () => later(false), card: gate.escape,
    escape() {
      if (!mend.now()) return false;
      mend.cancel();
      return true;
    },
  });
  const ringDraw = createAreaDraw({ draft, hands: ringHands, bare: () => mend.now()?.photo === false, desk, content, over, canvas: () => stage.querySelector('.im-canvas')! });
  const ringBar = createAreaBar({ draft, hands: ringHands, desk, content, pins, keep, mend, gate });
  /** 拿着「圈一块」没有；正拖着没有。 */
  let circling = false;
  let pulling = false;
  /** 刚拿起、刚放下：手机上底下换了一条，四边留的地方也变了，等都换好再滑过去，不跳两下。 */
  let sliding = false;
  const redraw = [connectBottom({ chrome, desk, content, layers: block.toggle, pick: placing.pick, typing, crop: cut, ask: { on: () => asking.store.getState().full !== null, toggle: asking.toggle }, ring: ringBar.bar }), block.draw, connectSelection({ chrome, desk, content, pins, say: remarks.say, typing: typing.on, panel: (layer) => tune?.about(layer) ?? null, tune: (id) => tune?.open(id), props: block.props, propsShown: block.propsShown, crop: cut.enter, tone, keep: { use: keep.use, whole: uncut }, mend, ring: ringBar.near }), connectStatus(chrome, layers, caps.links, keep.flat)];
  const outline = createOutline(over.querySelector('svg')!, desk, rims, () => mend.now() !== null, remarks.talking, typing.box, () => [
    { ids: versions?.differs() ?? [], look: 'im-differs' }, { ids: tune?.panels.lit() ?? [], look: 'im-lit' }, { ids: versions?.viewing() ? [] : [...fresh.keys()], look: 'im-fresh' },
  ]);

  /* ---- 什么时候重画 ---- */

  let frame = 0;
  let whole = false;
  /** 下一帧：描边和标记跟着画面走；`all` 是图层、手上的、像素变了，外框里的也再看一遍。 */
  function later(all: boolean): void {
    whole ||= all;
    frame ||= requestAnimationFrame((now) => {
      frame = 0;
      frames.set({ n: frames.get().n + 1 });
      typing.tick();
      placing.tick();
      outline();
      ringHands.tick(now);
      ringDraw.draw();
      gate.tick();
      if (pulling !== (ringHands.tugging() !== null)) {
        pulling = !pulling;
        whole = true; // 贴着圈的那一条，拖着时收起来
      }
      cut.draw();
      if (late) again();
      const wrong = versions?.blank() ?? null;
      blank.hidden = wrong === null;
      stage.hidden = wrong !== null;
      if (blank.textContent !== wrong) blank.textContent = wrong;
      focus?.moved();
      asking.tick();
      sliding = touch && circling !== (desk.hand.get().tool === 'area') && camera.get().fitted;
      circling = desk.hand.get().tool === 'area';
      if (whole) {
        for (const draw of redraw) draw();
        see();
      }
      else chrome.moved();
      if (sliding) camera.glide();
      sliding = false;
      whole = false;
    });
  }
  /** 眼前那一张上的一块在页面的哪儿，滚出去的也说。 */
  const onPage = (box: Bounds): { x: number; y: number; w: number; h: number } => {
    const { x, y } = content.getBoundingClientRect();
    const [left, top, right, bottom] = camera.boxToScreen(box);
    return { x: x + left, y: y + top, w: right - left, h: bottom - top };
  };
  const rectOf = (anchor: string): ReturnType<typeof onPage> | null => {
    const box = remarks.boxOf(anchor);
    return box && onPage(box);
  };
  /** 「请助手做」的卡片要让开的：说的那样东西、看得见的标记。 */
  function avoid(): { x: number; y: number; w: number; h: number }[] {
    const { picked, area } = desk.hand.get();
    const plane = desk.plane();
    const ring = area && !area.invert ? sight.loop(desk.docs(), area) : null;
    const box = ring ? boundsOf(ring) : area ? sight.box(desk.docs(), 'photo') : picked ? sight.box(desk.docs(), picked.id) : null;
    // 描边和四个角露在外面一点，也别压着。
    const around = ({ x, y, w, h }: ReturnType<typeof onPage>): ReturnType<typeof onPage> => ({ x: x - 8, y: y - 8, w: w + 16, h: h + 16 });
    return [...(box ? [around(onPage(box))] : plane ? [onPage([0, 0, plane.w, plane.h])] : []), ...pins()];
  }
  /** 助手刚改过的几层，描着亮一下。 */
  const fresh = new Map<string, ReturnType<typeof setTimeout>>();
  const flash = (ids: readonly string[]): void => {
    for (const id of ids) {
      clearTimeout(fresh.get(id));
      fresh.set(id, setTimeout(() => {
        fresh.delete(id);
        later(false);
      }, FLASH_MS));
    }
    later(false);
  };

  /* ---- 旧版本、调整、焦点 ---- */

  if (caps.history) versions = connectVersions({
    chrome, desk, history: caps.history,
    entered() {
      chrome.hint(''); // 说的都是现在怎么改
      remarks.putAway();
      if (chrome.state.get().block !== 'layers') chrome.open('layers');
    },
    redraw: () => later(true),
  });
  if (caps.proposals && caps.comments) tune = connectTune({
    scope, chrome: halves.tune, desk, host: caps.proposals, capability: caps.comments, comments: remarks.comments, layerOf: remarks.layerOf,
    rectOf(layer) {
      const box = sight.box(desk.docs(), layer);
      return box && onPage(box);
    },
    content,
    reveal(ids) {
      const boxes = ids.map((id) => sight.box(desk.docs(), id)).filter((box) => box !== null);
      if (boxes.length === 0 || camera.get().fitted) return;
      const [l, t, r, b] = boundsOf(boxes.flatMap(([left, top, right, bottom]) => [[left, top], [right, bottom]] as Point[]));
      const { w, h, top, bottom } = room();
      const [near, far] = [camera.fromScreen([0, top]), camera.fromScreen([w, h - bottom])];
      if (l >= near[0] && t >= near[1] && r <= far[0] && b <= far[1]) return;
      camera.center([(l + r) / 2, (t + b) / 2]);
    },
    redraw: later,
    leave: () => void versions?.leave(),
  });
  if (caps.focus) focus = connectFocus({
    desk, focus: caps.focus, content, layer: put('div', 'im-over', content), placeOf: remarks.placeOf,
    old: () => versions?.n() ?? null, blank: () => versions?.blank() ?? (picture.painted() || away() ? null : '图还没画出来'), painted: picture.painted, away,
    shown: () => (versions?.drawn() ?? true) && picture.shown(), fresh: (one) => pieces.fresh(picture.facts().n, one), trying: () => tune?.panels.trying() ?? null, typing: typing.box, onPage,
    stay() {
      if (size === '' || !(versions?.drawn() ?? true)) return null;
      const n = versions?.n() ?? null;
      const layers = block.turned();
      return { ...(n === null ? {} : { old: n }), ...staysOnPaper(), ...(layers === null ? {} : { layers }) };
    },
  });

  /** 停在哪，照原图记：下次打开裁法变了，还认得是照片的哪一点。换不过去、已经裁掉的，当没停过。 */
  function staysOnPaper(): Partial<Place> {
    const at = camera.stays();
    const on = at && sight.onPaper(desk.docs(), [at.x, at.y]);
    return on ? { x: on[0], y: on[1], zoom: at!.zoom } : {};
  }
  function backTo({ x, y, zoom }: Place): Place | null {
    const { w, h } = desk.plane()!;
    const on = sight.onPlane(desk.docs(), [x, y]);
    // 没裁过的不看在不在里面：底下盖着一块时，正中本来就可能对着边外。
    return on && (!desk.docs().has('frame') || (on[0] >= 0 && on[1] >= 0 && on[0] <= w && on[1] <= h)) ? { x: on[0], y: on[1], zoom } : null;
  }
  /** 选中的是一层调色：人就要拨它了。 */
  function toning(): string | null {
    const { picked } = desk.hand.get();
    return picked && (desk.layer(picked.id)?.adjust as { type?: string } | undefined)?.type === 'tone' ? picked.id : null;
  }
  let size = '';
  // 上次停在哪。看着旧版本的，那一版画出来才算到了：它可能和现在的不一样大、裁得不一样。
  const place = placeIn(stayed);
  let returning = typeof stayed?.old === 'number' && versions !== null;
  function show(): void {
    // 裁着的那一屏该不该离场先问：没有底图的那一会儿也要问到。
    if (cut.check() || !layers.ready() || !desk.paper()) return;
    const { w, h, map } = desk.plane()!;
    const now = JSON.stringify([w, h, map]);
    masks.keep(desk.docs());
    picture.show(desk.docs(), { held: (desk.trial()?.held ?? false) || desk.trial()?.id === FRAME, hidden: typing.hidden(), bare: cut.crop.on(), near: toning() });
    // 裁着的、刚裁完的，镜头它摆。
    const followed = cut.crop.follow();
    const { picked } = desk.hand.get();
    const words = picked && desk.layer(picked.id)?.text;
    if (words) fonts.need(words.t); // 选中了就先取字体：双击进去就是对的样子
    if (size !== now) {
      const first = size === '';
      size = now;
      const at = place && (first || returning) ? backTo(place) : null;
      if (at) camera.put(at);
      else if (!followed) camera.fit();
      if (first && returning) void versions!.again(stayed!.old as number).finally(() => {
        returning = false;
        later(false);
      });
    }
    later(true);
  }
  let covered = '';
  let late = false;
  /** 四边压住的、窗口的大小变了：重新摆。手正按着框就等松开，不然框从手底下跑掉。 */
  function again(): void {
    late = cut.crop.on() && cut.crop.live();
    if (!late) camera.again();
  }
  const hands = connectHands({ desk, chrome, content, stage, typing, crop: { on: cut.crop.on, hands: cut.hands }, ring: ringHands, turn: asking.turnTo, dismiss: () => remarks.dismiss() || (focus?.dismiss() ?? false), leave: () => versions?.leave() ?? false });
  let opened = chrome.state.get().block;
  const stops = [
    desk.onChange(show),
    camera.subscribe(() => later(false)),
    remarks.talk.subscribe(() => later(true)),
    strips.store.subscribe(() => later(true)),
    asking.store.subscribe(() => later(true)),
    connectTalk(halves.talk, remarks.talk),
    hands.stop, ringHands.stop, ringDraw.stop, mend.stop, keep.stop, draft.stop, gate.stop, rims.stop, backstage.stop, cut.crop.state.subscribe(() => later(true)),
    chrome.state.subscribe(({ block: now }) => {
      if (now !== opened && now !== null && now !== 'layers') mend.leave(); // 改着圈去开别的一块，算完成
      opened = now;
      later(true);
    }),
    chrome.layout.subscribe((layout) => {
      const now = JSON.stringify([layout.covered.top, layout.covered.bottom, layout.wide]);
      if (now !== covered && !sliding) again();
      covered = now;
      later(true);
    }),
    mountOver(marks, createElement(RemarksView, { remarks, desk, frames, chrome, ask: asking, strips, rectOf, avoid, pins, // 圈着的时候标记也让开：压在边线上，挡着拖。
      trying: () => cut.crop.on() || desk.hand.get().tool === 'area' || tune?.panels.trying() != null, typing: typing.hidden, room })),
    layers.onChange(({ agent }) => {
      if (agent) flash(agent.filter((path) => path.startsWith('layers/')).map((path) => path.slice(7)));
    }),
    () => focus?.stop(), () => tune?.stop(), () => versions?.stop(),
    strips.stop, asking.stop, remarks.stop, cut.stop, desk.stop, typing.stop, placing.stop, picture.stop, pieces.stop, masks.stop, block.stop, thumbs.stop, fonts.stop,
  ];
  strips.start();
  // 这份文件要换掉了，宿主等手上的交完：把打着的、拨着的算完。
  const { defaultView } = content.ownerDocument;
  defaultView!.addEventListener('openartifacts:finish', desk.finish);
  // 藏起来、露回来：画布放掉、再画。圈当场收掉，露回来重新画满一会儿才算人看过。
  const turned = (): void => {
    picture.rest(away());
    focus?.moved();
    later(true);
  };
  defaultView!.addEventListener('openartifacts:away', turned);
  stops.push(() => defaultView!.removeEventListener('openartifacts:finish', desk.finish), () => defaultView!.removeEventListener('openartifacts:away', turned));
  const seen = new ResizeObserver(() => {
    picture.resize();
    again();
    later(true);
  });
  seen.observe(content);
  const trace = (window as unknown as { __codaArtifacts?: { desk?: unknown } }).__codaArtifacts;
  if (trace) trace.desk = { ...desk, stage: picture, pieces, masks, remarks, typing, versions, tune, ask, strips, crop: cut.crop, ring: { ...draft, mend, keep, rims, tugging: ringHands.tugging, where: backstage.where } }; // 测试台用
  turned();
  show();
  return () => {
    cancelAnimationFrame(frame);
    seen.disconnect();
    for (const stop of stops) stop();
    if (trace) delete trace.desk;
    for (const timer of fresh.values()) clearTimeout(timer);
    for (const node of [...content.querySelectorAll(':scope > :is(.im-stage, .im-over, .im-blank)')]) node.remove();
  };
}

function mount(container: HTMLElement, scope: string): () => void {
  let close = (): void => {};
  let mounted = true;
  container.tabIndex = -1;
  const editable = watched({ on: true });
  const file = fileFacts({ get: () => editable.get().on, subscribe: (watcher) => editable.subscribe(({ on }) => watcher(on)) });
  const touch = touchLayout();
  const chrome = mountChrome({ page: container.ownerDocument.body, content: container, surface: 'canvas', file, touch, tucked: tuckedStore() });
  const trace = (window as unknown as { __codaArtifacts?: { chrome?: unknown } }).__codaArtifacts;
  if (trace) trace.chrome = chrome;
  void connectHost(['layers', 'comments', 'links', 'agent', 'history', 'proposals', 'focus'], null).then(({ caps }) => {
    if (!mounted) return;
    const { layers } = caps;
    if (!layers) throw new Error('宿主没有给这张图。');
    const tell = (): void => editable.set({ on: !layers.ready() || layers.readOnly() === null });
    const off = layers.onChange(tell);
    tell();
    const shut = open(container, scope, chrome, touch, { ...caps, layers });
    close = () => {
      off();
      shut();
    };
  });
  return () => {
    mounted = false;
    close();
    chrome.destroy();
    file.stop();
    if (trace) delete trace.chrome;
  };
}

declare global {
  interface Window {
    codaImage: { mount: typeof mount };
  }
}

window.codaImage = { mount };
