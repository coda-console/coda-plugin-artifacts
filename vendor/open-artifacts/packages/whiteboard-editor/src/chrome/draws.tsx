// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * `blocks.tsx` 里自己画的几块接上白板：给它们数据、点了怎么办。
 */

import { useState } from 'react';
import type { Chrome, Mount } from '@openartifactsai/editor-kit/chrome';
import { elementAnchor, hitSlop, type ElementId } from '@openartifactsai/whiteboard-core';
import { visibleLinkHref } from '../elements/rich-text.ts';
import { LAYERS_UNDER_POINTER } from '../lib/layer-picking.ts';
import { NOT_A_LINK_MESSAGE, setImageLink } from '../services/actions.ts';
import { chooseLayer, layeredDrawing, layersAt, usePickedLayer } from '../services/drawing-layers.ts';
import { titledSections } from '../services/navigation.ts';
import { maybeSession } from '../services/session.ts';
import { grabLink, linkLabel } from '../services/text-format.ts';
import { linkSelectionText } from '../services/text-marks.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { mixInk, putFile, putSticker } from './act.ts';
import { FileList } from './file-list.tsx';
import { LayerList, LinkBox, MixBox, StickerBox, block } from './blocks.tsx';
import type { Draws, Point } from './facts.ts';
import { Looks } from './looks.tsx';
import { wholeTextLink } from './read.ts';

const sections = (): { id: ElementId; title: string; href: string }[] =>
  titledSections(useBoard.getState().board.content.elements).map((section) => ({ id: section.id, title: section.text.trim(), href: elementAnchor(section.id) }));

const only = (): ElementId | undefined => {
  const { ids } = useSelection.getState();
  return ids.length === 1 ? ids[0] : undefined;
};

const wholeText: Mount = block(() => (
  <LinkBox href={visibleLinkHref(wholeTextLink(only()))} sections={sections()} focus={false} onSet={(href) => linkSelectionText(href, linkLabel)} />
));

function imageLink(host: HTMLElement): () => void {
  const id = only();
  const image = id === undefined ? undefined : useBoard.getState().byId.get(id);
  if (id === undefined || image?.type !== 'image') return () => undefined;
  const before = image.href;
  return block(() => (
    <LinkBox
      href={visibleLinkHref(before ?? '')} sections={sections()} focus={false}
      // 没改成分两种：地址不对，或和原来一样。
      onSet={(href) => (setImageLink(id, href) || href === null || sameHref(id, href) ? '' : NOT_A_LINK_MESSAGE)}
    />
  ))(host);
}

const sameHref = (id: ElementId, href: string): boolean => {
  const image = useBoard.getState().byId.get(id);
  return image?.type === 'image' && image.href !== undefined && visibleLinkHref(image.href) === visibleLinkHref(href);
};

/** 正在打的字：要在输入框拿到焦点之前把选区抓住，所以挂上那一刻就抓。关掉时还没办，就把光标放回字上。 */
function typedLink(done: () => void): Mount {
  return (host) => {
    const grab = grabLink();
    if (grab === null) return () => undefined;
    const unmount = block(() => (
      <LinkBox
        href={grab.href} sections={sections()} focus
        onSet={(href) => {
          const problem = grab.set(href);
          if (problem === '') done();
          return problem;
        }}
      />
    ), true)(host);
    return () => {
      // 焦点还在这一格里才放回去；点了别处的，照点的走。
      grab.drop(host.contains(document.activeElement) || document.activeElement === document.body);
      unmount();
    };
  };
}

function Layers({ id, at, went }: { id: ElementId; at: Point | null; went(): void }) {
  const drawing = layeredDrawing(useBoard((state) => state.byId.get(id)));
  const picked = usePickedLayer();
  // 指着哪几层只在打开时看一次：点一层、挪一层以后，这几行不换位置。
  const [under] = useState(() => (drawing !== undefined && at !== null ? layersAt(drawing, at, hitSlop('mouse', useCamera.getState().camera.zoom)).slice(0, LAYERS_UNDER_POINTER).map((layer) => layer.n) : []));
  if (drawing === undefined) return null;
  return (
    <LayerList
      drawing={drawing} under={under.flatMap((n) => drawing.listed.filter((layer) => layer.n === n))} picked={picked?.layer.n}
      onPick={(layer) => {
        // 藏着的点一下是显示它，列表留着；看得见的是选中它。
        if (chooseLayer(layer, drawing.element) && !layer.hidden) went();
      }}
    />
  );
}

export function createDraws(chrome: Chrome, touch: boolean): Draws {
  const went = (): void => chrome.went();
  
  const mounts = new Map<string, Mount>();
  /** 里面晚一步才画出来、又变高了的，那一层照新的大小重新摆。 */
  const sized = (mount: Mount): Mount => (host) => {
    const unmount = mount(host);
    const observer = new ResizeObserver(() => chrome.moved());
    observer.observe(host);
    return () => {
      observer.disconnect();
      unmount();
    };
  };
  /** 同一块每次给同一个函数。 */
  const once = (key: string, make: () => Mount): Mount => {
    const kept = mounts.get(key);
    if (kept) return kept;
    const made = sized(make());
    mounts.set(key, made);
    return made;
  };
  return {
    link: (on) => once(`link-${on}`, () => (on === 'typed' ? typedLink(() => chrome.close()) : on === 'image' ? imageLink : wholeText)),
    stickers: () =>
      once('stickers', () => (host) => {
        const viewer = maybeSession()?.viewer;
        return block(() => (
          <StickerBox
            strip={touch} {...(viewer ? { me: { id: viewer.id, name: viewer.name } } : {})}
            onPick={(choice) => {
              if (touch) {
                went();
                putSticker(choice);
              } else {
                useTool.getState().armSticker(choice);
                went();
              }
            }}
          />
        ))(host);
      }),
    files: () => once('files', () => block(() => <FileList touch={touch} onPick={(path, name) => {
      went();
      putFile(path, name);
    }} />)),
    mix: () => once('mix', () => block(() => <MixBox onAdd={mixInk} />)),
    looks: () => sized((host) => {
      const id = only();
      return id === undefined ? () => undefined : block(() => <Looks id={id} />)(host);
    }),
    layers: (at) => sized((host) => {
      const id = only();
      return id === undefined ? () => undefined : block(() => <Layers id={id} at={at} went={went} />)(host);
    }),
  };
}
