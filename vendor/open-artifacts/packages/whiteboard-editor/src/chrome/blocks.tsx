// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 外框没有现成样子、要自己画的几块：贴纸、贴链接、加一种颜色、视频的进度、图层列表。
 * 每一块只画自己那一格，不开菜单、不管放在哪；要用的数据和点了怎么办都从参数进来，所以挂在一个空 div 上就能看。
 */

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Mount } from '@openartifactsai/editor-kit/chrome';
import { FACE_STICKER_ART, type DrawingLayer, type ElementId, type HexColor } from '@openartifactsai/whiteboard-core';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { drawnImagePen } from '../export/drawn-svg.ts';
import { LAYER_MESSAGES, layerLabel } from '../lib/layer-picking.ts';
import type { LayeredDrawing } from '../services/drawing-layers.ts';
import { useRecentStickers } from '../state/recent-stickers.ts';
import { useColorScheme } from '../state/theme.ts';
import type { StickerChoice } from '../state/tool.ts';
import { StickerGlyph } from '../ui/StickerGlyph.tsx';
import { PACK_CELLS, StickerPicker, catalogCell, findStickers, type Cell } from '../ui/StickerPicker.tsx';
import { VideoControls } from '../ui/VideoControls.tsx';
import { thumbFor } from './layer-thumb.tsx';
import './tools.css';

/**
 * 把一块变成外框要的 `Mount`。挂上就画好：晚一拍才变高，会把那一层里别的按钮从手指底下顶走。
 * `later`：外框先挂再放进页面，要拿焦点的那一块得等放进去以后再画。
 */
export const block = (draw: () => ReactNode, later = false): Mount => (host) => {
  const root = createRoot(host);
  if (later) root.render(draw());
  else flushSync(() => root.render(draw()));
  return () => root.unmount();
};

/* ---- 贴纸 ---- */

export interface StickerBoxProps {
  /** iPhone：一行横着滑；Mac 是带分类的一格一格。 */
  strip: boolean;
  /** 自己的头像，给投票用；不知道是谁就没有。 */
  me?: { id: string; name: string };
  onPick(choice: StickerChoice): void;
}

/** 横滑一次先画几个，快滑到头再接着画：两套一共五百多个。 */
const STRIP_STEP = 40;

export function StickerBox({ strip, me, onPick }: StickerBoxProps) {
  return strip ? <StickerStrip me={me} onPick={onPick} /> : <StickerPicker onPick={onPick} {...(me ? { me } : {})} />;
}

function StickerStrip({ me, onPick }: { me: StickerBoxProps['me']; onPick: StickerBoxProps['onPick'] }) {
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(STRIP_STEP);
  const row = useRef<HTMLDivElement>(null);
  // 只读一次：打开着的时候最近用过的不换位置。
  const [recent] = useState(() => useRecentStickers.getState().arts.filter((art) => art !== FACE_STICKER_ART));
  const wanted = query.trim().toLowerCase();
  const cells = useMemo<Cell[]>(() => {
    if (wanted !== '') return findStickers(wanted);
    const first = recent.map(catalogCell);
    const used = new Set(recent);
    return [...first, ...[...PACK_CELLS.icons, ...PACK_CELLS.emoji].filter((cell) => !used.has(cell.key))];
  }, [wanted, recent]);
  const pick = (choice: StickerChoice): void => {
    if (choice.art !== undefined && choice.art !== FACE_STICKER_ART) useRecentStickers.getState().use(choice.art);
    onPick(choice);
  };
  return (
    <div className="wb-tools-stickers">
      <input
        className="wb-tools-field" type="search" role="searchbox" placeholder="搜索贴纸" aria-label="搜索贴纸" autoComplete="off" maxLength={40} value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setCount(STRIP_STEP);
          row.current?.scrollTo({ left: 0 });
        }}
      />
      <div
        ref={row} className="wb-tools-strip" role="group" aria-label="贴纸"
        onScroll={({ currentTarget: at }) => {
          if (at.scrollLeft + at.clientWidth * 2 > at.scrollWidth) setCount((shown) => Math.min(cells.length, shown + STRIP_STEP));
        }}
      >
        {wanted === '' && me ? <StickerButton title="用头像投票" choice={{ art: FACE_STICKER_ART }} me={me} onPick={pick} /> : null}
        {cells.slice(0, count).map((cell) => (
          <StickerButton key={cell.key} title={cell.title} choice={cell.choice} onPick={pick} />
        ))}
        {cells.length === 0 ? <p className="wb-tools-note" role="status">没有匹配的贴纸</p> : null}
      </div>
    </div>
  );
}

function StickerButton({ title, choice, me, onPick }: { title: string; choice: StickerChoice; me?: StickerBoxProps['me']; onPick(choice: StickerChoice): void }) {
  return (
    <button type="button" className="wb-tools-cell" data-goto="" aria-label={`贴纸 · ${title}`} onClick={() => onPick(choice)}>
      <StickerGlyph art={choice.art} glyph={choice.glyph} who={me} size={28} />
    </button>
  );
}

/* ---- 贴链接 ---- */

export interface LinkBoxProps {
  /** 现在的链接；没有是空的。 */
  href: string;
  /** 这块白板上有标题的分区，能直接连过去。图片也能连。 */
  sections: readonly { id: ElementId; title: string; href: string }[];
  /** 打开就把光标放进来（单独一层时；和字号摆在一起时不放）。 */
  focus: boolean;
  /** 换成这个链接，`null` 是移除。回答出了什么问题，好了是空的。 */
  onSet(href: string | null): string;
}

export function LinkBox({ href, sections, focus, onSet }: LinkBoxProps) {
  const [now, setNow] = useState(href);
  const [draft, setDraft] = useState(href);
  const [bad, setBad] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const why = useId();
  useEffect(() => {
    if (!focus) return;
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, [focus]);
  const set = (next: string | null): void => {
    const text = next?.trim() ?? '';
    if (text === now) return;
    // 清空再回车就是移除。
    const problem = onSet(text === '' ? null : text);
    setBad(problem);
    if (problem === '') {
      setNow(text);
      setDraft(text);
    }
  };
  return (
    // 不用 <form>：视图的沙箱不让表单提交，提交的事件根本不来。
    <div className="wb-tools-link" role="group" aria-label="链接">
      <div className="wb-tools-row">
        <input
          ref={field} className="wb-tools-field" type="text" inputMode="url" enterKeyHint="done" autoComplete="off" autoCapitalize="off" spellCheck={false}
          placeholder="贴一个链接" aria-label="链接地址" aria-invalid={bad !== '' || undefined} aria-describedby={bad === '' ? undefined : why} value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setBad('');
          }}
          // 拼音选字的回车不是提交。
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (!isComposingKey(event.nativeEvent)) set(draft);
          }}
        />
        {draft.trim() !== now ? <button type="button" className="wb-tools-button" data-main="" onClick={() => set(draft)}>{draft.trim() === '' ? '移除' : '好'}</button> : now !== '' ? <button type="button" className="wb-tools-button" onClick={() => set(null)}>移除</button> : null}
      </div>
      {bad !== '' ? <p className="wb-tools-note" id={why} role="status">{bad}</p> : null}
      {sections.length > 0 ? (
        <div className="wb-tools-list" role="group" aria-label="连到分区">
          <p className="wb-tools-note">连到分区</p>
          {sections.map((section) => (
            <button key={section.id} type="button" className="wb-tools-line" aria-pressed={now === section.href} onClick={() => set(section.href)}>
              <span dir="auto">{section.title}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ---- 加一种颜色 ---- */

export function MixBox({ onAdd }: { onAdd(color: HexColor): void }) {
  const field = useRef<HTMLInputElement>(null);
  const add = useRef(onAdd);
  add.current = onAdd;
  useEffect(() => {
    const input = field.current!;
    // 选定了才加。React 的 onChange 是拖一下报一次，会把一路经过的颜色全加进大家共用的那一排。
    const picked = (): void => add.current(input.value.toLowerCase() as HexColor);
    input.addEventListener('change', picked);
    return () => input.removeEventListener('change', picked);
  }, []);
  return (
    <label className="wb-tools-line">
      <span className="wb-tools-wheel" aria-hidden="true" />
      <span>加一种颜色</span>
      <input ref={field} type="color" defaultValue="#e5484d" />
    </label>
  );
}

/* ---- 视频 ---- */

export function ScrubBox({ id }: { id: ElementId }) {
  return (
    <div className="wb-tools-row wb-tools-video">
      <VideoControls id={id} side="top" />
    </div>
  );
}

/* ---- 图层 ---- */

export interface LayerListProps {
  drawing: LayeredDrawing;
  /** 指着的那一点上的几层，最上面的在前；不是右键进来的就是空的。 */
  under: readonly DrawingLayer[];
  /** 现在选中的那一层（`n`）。 */
  picked: number | undefined;
  onPick(layer: DrawingLayer): void;
}

export function LayerList({ drawing, under, picked, onPick }: LayerListProps) {
  const pen = drawnImagePen(useColorScheme());
  const line = (layer: DrawingLayer): ReactNode => (
    <button key={`${layer.n}:${layer.id}`} type="button" className="wb-tools-line" data-goto={layer.hidden ? undefined : ''} data-hidden={layer.hidden || undefined} aria-pressed={layer.n === picked} onClick={() => onPick(layer)}>
      <span className="wb-tools-thumb" aria-hidden="true">{layer.hidden ? null : thumbFor(drawing, layer, pen)}</span>
      <span dir="auto">{layerLabel(layer.name)}</span>
      {layer.hidden ? <small>{LAYER_MESSAGES.show}</small> : null}
    </button>
  );
  return (
    <div className="wb-tools-list wb-tools-layers">
      {under.length > 0 ? (
        <div role="group" aria-label="这里的图层">
          <p className="wb-tools-note">这里的图层</p>
          {under.map(line)}
        </div>
      ) : null}
      <div role="group" aria-label={LAYER_MESSAGES.all}>
        {under.length > 0 ? <p className="wb-tools-note">{LAYER_MESSAGES.all}</p> : null}
        {drawing.listed.toReversed().map(line)}
      </div>
    </div>
  );
}
