// 已修改（Coda Artifacts）：去掉计时器结束时贴纸播放一次动画（sticker party，随白板计时器裁掉）；贴纸的头像名不再查在线成员（多人协作已裁掉）。将白板编辑器文案改为中文。没有上传能力放不了视频：存着的视频只画静图、写明放不了，去掉播放的一套。见 vendor/open-artifacts/CHANGES.md。
/**
 * Views of media elements: pictures (photos in a taped frame, drawings
 * without one), stored videos and stickers.
 *
 * Uploaded files are stored as `/_blob/<id>`, served from the host's root
 * ({@link resolveAssetUrl}); drawings are restyled to the color
 * scheme's pen. A linked picture opens its link from the arrow in its
 * corner, see {@link PassiveLink}. A video stored in a board shows its
 * still picture and says it cannot play: nothing here can serve it.
 */

import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { FACE_STICKER_ART, IMAGE_FRAME_PADDING, imageCropCss, imageDrawingLook, isSvgBase64DataUrl, stickerLabel, type ColorScheme, type ImageElement, type StickerElement } from '@openartifactsai/whiteboard-core';
import { drawnImagePen, drawnImageSrc } from '../export/drawn-svg.ts';
import { isRasterLook } from '../lib/drawing-looks.ts';
import { lookRequestKey, requestDrawingLook, retainDrawingLook, type LookRequest } from '../services/drawing-looks.ts';
import { maybeSession } from '../services/session.ts';
import { useDrawingLooks } from '../state/drawing-looks.ts';
import { useColorScheme } from '../state/theme.ts';
import { StickerGlyph } from '../ui/StickerGlyph.tsx';
import { useIsFeatured } from './hooks.ts';
import { useItemProps } from './item.tsx';
import { boardLinkElement, boardLinkTarget, linkDisplayUrl, resolveAssetUrl } from './links.ts';
import { PassiveLink } from './PassiveLink.tsx';
import { rotationStyle, type ViewStyle } from './style.ts';

/** Whether a picture is a drawing (shown without a frame). */
function isDrawing(src: string): boolean {
  return isSvgBase64DataUrl(src) || src.startsWith('data:image/svg+xml');
}

/** The painting of a drawing in a textured look, if it has one. */
function textureRequest(element: ImageElement, scheme: ColorScheme, scale: number): LookRequest | undefined {
  const look = imageDrawingLook(element);
  if (look === undefined || !isRasterLook(look)) return undefined;
  return { src: element.src, look, scheme, w: element.w, h: element.h, scale };
}

/**
 * The painted look of a drawing in a textured look, once it is ready; asked
 * for only while `view` is in the viewport. While a new painting is on its
 * way (the drawing changed, or the zoom did), the last one of the same look,
 * scheme and size keeps showing. `dropKept` gives that one up when it fails
 * to load.
 */
function usePaintedLook(request: LookRequest | undefined, view: RefObject<HTMLDivElement | null>): { url: string | undefined; dropKept: (url: string) => void } {
  const key = request === undefined ? undefined : lookRequestKey(request).key;
  const painted = useDrawingLooks((state) => (key === undefined ? undefined : state.painted.get(key)));
  const last = useRef<(LookRequest & { key: string }) | undefined>(undefined);
  const [broken, setBroken] = useState<string | undefined>(undefined);
  const previous = last.current;
  const previousKey = request && previous?.look === request.look && previous.scheme === request.scheme &&
    previous.w === request.w && previous.h === request.h ? previous.key : undefined;
  const kept = useDrawingLooks(state => previousKey ? state.painted.get(previousKey) : undefined);
  const fallback = kept === broken ? undefined : kept;
  useLayoutEffect(() => {
    if (painted && key && request) last.current = { ...request, key };
    else if (!previousKey) last.current = undefined;
  }, [key, painted, previousKey]);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const node = view.current;
    if (request === undefined || node === null) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => setInView(entries.some((entry) => entry.isIntersecting)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [request === undefined, view]);
  useLayoutEffect(() => {
    if (inView && previousKey && !painted) return retainDrawingLook(previousKey);
  }, [inView, previousKey, painted]);
  useEffect(() => {
    if (!inView || !request || !key) return;
    const release = retainDrawingLook(key);
    void requestDrawingLook(request);
    return release;
  }, [key, inView]);
  return { url: painted ?? fallback, dropKept: (url) => { if (url === kept) setBroken(url); } };
}

/* ------------------------------------------------------------------------ */
/* Picture and video                                                        */
/* ------------------------------------------------------------------------ */

/** What a stored video says in place of a play button. */
export const VIDEO_CANNOT_PLAY = '视频放不了';

/** A picture or video, framed and taped unless it is a drawing; optionally linked. */
export const ImageView = memo(function ImageView({ element }: { element: ImageElement }) {
  const scheme = useColorScheme();
  const item = useItemProps(element);
  const plain = isDrawing(element.src);
  const view = useRef<HTMLDivElement>(null);
  const scale = useDrawingLooks((state) => state.scale);
  const { url: painted, dropKept } = usePaintedLook(plain ? textureRequest(element, scheme, scale) : undefined, view);
  const src = painted ?? (plain ? drawnImageSrc(element, drawnImagePen(scheme)) : resolveAssetUrl(element.src));
  const style: ViewStyle = { left: element.x, top: element.y, width: element.w, height: element.h, ...rotationStyle(element), ...(plain ? {} : { padding: IMAGE_FRAME_PADDING }) };
  const crop = element.crop ? (imageCropCss(element.crop) as ViewStyle) : undefined;
  const media = <img src={src} alt="" draggable={false} style={crop} {...(painted !== undefined ? { onError: () => dropKept(painted) } : {})} />;
  const target = element.href !== undefined ? boardLinkTarget(element.href) : undefined;
  return (
    <div
      {...item}
      ref={view}
      className={plain ? 'wb-el wb-image wb-image-plain' : 'wb-el wb-image'}
      style={style}
    >
      <div className="wb-image-clip">
        {media}
        {element.video !== undefined ? <span className="wb-video-none">{VIDEO_CANNOT_PLAY}</span> : null}
      </div>
      {plain ? null : (
        <>
          <span className="wb-tape wb-tape-l" aria-hidden="true" />
          <span className="wb-tape wb-tape-r" aria-hidden="true" />
        </>
      )}
      {target !== undefined ? (
        <PassiveLink href={target} link={element.href} className="wb-image-link" aria-label={boardLinkElement(element.href!) !== undefined ? '前往链接元素' : `打开 ${linkDisplayUrl(target)}`}>
          <span className="wb-image-go" data-wb-opens="" aria-hidden="true">
            <ArrowUpRight size={14} />
          </span>
        </PassiveLink>
      ) : null}
    </div>
  );
});

/* ------------------------------------------------------------------------ */
/* Sticker                                                                  */
/* ------------------------------------------------------------------------ */

/** The name of whoever placed a face sticker: the viewer, or "Someone". */
function faceName(authorId: string | undefined): string {
  if (authorId === undefined) return '其他人';
  const viewer = maybeSession()?.viewer;
  return viewer && viewer.id === authorId ? viewer.name : '其他人';
}

/** A sticker: an emoji, an icon from the catalog, or the face of whoever placed it (a vote). */
export const StickerView = memo(function StickerView({ element }: { element: StickerElement }) {
  const item = useItemProps(element);
  const featured = useIsFeatured(element.id);
  const face = element.art === FACE_STICKER_ART;
  const name = faceName(face ? element.authorId : undefined);
  const size = Math.min(element.w, element.h) * 0.78;
  const style: ViewStyle = { left: element.x, top: element.y, width: element.w, height: element.h, ...rotationStyle(element) };
  return (
    <div
      {...item}
      className="wb-el wb-sticker"
      style={style}
      title={face ? name : stickerLabel(element)}
    >
      <StickerGlyph {...(element.art !== undefined ? { art: element.art } : {})} glyph={element.glyph} {...(face ? { who: { id: element.authorId ?? '', name } } : {})} size={size} />
      {face ? <span className="wb-sr">放置者 {name}</span> : null}
      {face && featured ? (
        <span className="wb-by-chip" data-wb-chrome="" dir="auto" aria-hidden="true">
          {name}
        </span>
      ) : null}
    </div>
  );
});
